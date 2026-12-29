import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { parseDeadline } from "@/lib/dates";
import { toMinor } from "@/lib/money";
import { safeJsonStringify } from "@/lib/json";
import { llmExtractTasks, currentLlmModel } from "@/lib/sarvam/llm";
import { transcribeAudio } from "@/lib/sarvam/speech";
import { extractDocumentFields, type DocumentExtraction } from "@/lib/sarvam/document";
import { requireService } from "@/lib/sarvam/config";
import type { ExtractedTask } from "@/lib/sarvam/schemas";
import { createTask, type CreateTaskInput, type TaskDetailResult } from "@/lib/tasks/service";
import type { Category } from "@/lib/types";

export interface CaptureTaskSummary {
  id: string;
  title: string;
  category: string;
  status: string;
  economicState: string;
  deadline: Date | null;
}

export interface CaptureResult {
  source: string;
  model: string;
  inputHash: string;
  persist: boolean;
  drafts: CreateTaskInput[];
  tasks: CaptureTaskSummary[];
  notes: string[];
  createdAt: string;
}

export interface VoiceCaptureResult extends CaptureResult {
  transcript: string;
  languageCode: string | null;
  languageProbability: number | null;
}

export interface DocumentCaptureResult {
  source: string;
  model: string;
  jobId: string;
  inputHash: string;
  persist: boolean;
  fileName: string;
  evidenceId: string;
  extraction: DocumentExtraction;
  draft: CreateTaskInput;
  tasks: CaptureTaskSummary[];
  notes: string[];
  createdAt: string;
}

function hashText(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function minorFromMajor(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return toMinor(Math.max(0, value));
}

function validDeadlineString(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return parseDeadline(trimmed) ? trimmed : null;
}

function summarizeTasks(results: TaskDetailResult[]): CaptureTaskSummary[] {
  return results.map((task) => ({
    id: task.id,
    title: task.title,
    category: task.category,
    status: task.status,
    economicState: task.economicState,
    deadline: task.deadline
  }));
}

/* -------------------------------------------------------------------------- */
/* Text / voice extraction (Sarvam LLM)                                       */
/* -------------------------------------------------------------------------- */

export function extractedTaskToDraft(extracted: ExtractedTask, notes: string[]): CreateTaskInput {
  const deadline = validDeadlineString(extracted.deadline);
  if (extracted.deadline && !deadline) {
    notes.push(`Dropped unparseable deadline "${extracted.deadline}" for "${extracted.title}".`);
  }

  const draft: CreateTaskInput = {
    title: extracted.title,
    description: extracted.description ?? undefined,
    category: extracted.category,
    deadline,
    estimatedMinutes: extracted.estimatedMinutes,
    urgencyOverride: extracted.urgency,
    importance: extracted.importance,
    delayingHasCost: extracted.delayHasRealCost === "yes" ? true : extracted.delayHasRealCost === "no" ? false : null,
    decision: extracted.shouldContinue,
    blockers: extracted.blockers.length ? extracted.blockers : undefined,
    missingInfo: extracted.missingInfo.length ? extracted.missingInfo : undefined,
    potentialOutcomes: extracted.potentialOutcomes.length ? extracted.potentialOutcomes : undefined,
    dependenciesNote: extracted.dependencies.length ? extracted.dependencies : undefined
  };

  const fin = extracted.financial;
  if (fin.hasFinancialComponent) {
    const hasPotentialLoss = minorFromMajor(fin.potentialLossMajor) > 0;
    const hasPotentialBenefit = minorFromMajor(fin.potentialBenefitMajor) > 0;
    const lossProb = hasPotentialLoss ? (extracted.delayHasRealCost === "no" ? 0.2 : 0.5) : 0;
    const successProb = hasPotentialBenefit ? 0.5 : 0;
    const assumptions = [
      ...extracted.assumptions,
      "Financial fields were extracted from captured text by Sarvam. Probabilities default to 50% where a potential loss or benefit was mentioned; verify and edit them."
    ];
    draft.valuation = {
      confirmedPenaltyMinor: minorFromMajor(fin.confirmedPenaltyMajor),
      potentialLossMinor: minorFromMajor(fin.potentialLossMajor),
      lossProbability: lossProb,
      confirmedBenefitMinor: minorFromMajor(fin.confirmedBenefitMajor),
      potentialBenefitMinor: minorFromMajor(fin.potentialBenefitMajor),
      successProbability: successProb,
      completionCostMoneyMinor: minorFromMajor(fin.completionCostMajor),
      confidence: extracted.confidence,
      assumptions
    };
  }

  return draft;
}

async function extractAndMaybePersist(params: {
  userId: string;
  text: string;
  persist: boolean;
  source: "text" | "voice";
  now: Date;
  kind: "capture_text" | "capture_voice";
  inputHash: string;
}): Promise<CaptureResult> {
  const { userId, text, persist, source, now, kind, inputHash } = params;
  const extracted = await llmExtractTasks(text, now);
  const notes: string[] = [];
  const drafts = extracted.data.tasks.map((task) => extractedTaskToDraft(task, notes));

  await prisma.aIAnalysis.create({
    data: {
      userId,
      taskId: null,
      kind,
      model: extracted.model,
      inputHash,
      inputExcerpt: text.slice(0, 1000),
      outputJson: safeJsonStringify({ drafts, raw: extracted.data }),
      status: "ok",
      tokensIn: extracted.tokensIn ?? null,
      tokensOut: extracted.tokensOut ?? null
    }
  });

  const tasks: TaskDetailResult[] = [];
  if (persist) {
    for (const draft of drafts) {
      tasks.push(await createTask(userId, draft, { source, now }));
    }
  }

  return {
    source: `sarvam-${params.source === "voice" ? "voice" : "llm"}`,
    model: extracted.model,
    inputHash,
    persist,
    drafts,
    tasks: summarizeTasks(tasks),
    notes,
    createdAt: now.toISOString()
  };
}

export async function captureText(
  userId: string,
  input: { text: string; persist?: boolean },
  now: Date = new Date()
): Promise<CaptureResult> {
  requireService("llm");
  const text = input.text.trim();
  const model = currentLlmModel();
  const inputHash = hashText({ kind: "capture_text", promptVersion: 1, model, text });
  return extractAndMaybePersist({
    userId,
    text,
    persist: input.persist ?? false,
    source: "text",
    now,
    kind: "capture_text",
    inputHash
  });
}

export async function captureVoice(
  userId: string,
  input: { data: Uint8Array; filename: string; mimeType?: string; persist?: boolean },
  now: Date = new Date()
): Promise<VoiceCaptureResult> {
  requireService("speech");
  requireService("llm");

  const audioHash = createHash("sha256").update(Buffer.from(input.data)).digest("hex");
  // Saaras translate mode auto-detects the spoken language and returns English, so Hindi/Hinglish audio works seamlessly.
  const transcription = await transcribeAudio({ data: input.data, filename: input.filename, mimeType: input.mimeType }, "translate");
  const model = currentLlmModel();
  const inputHash = hashText({ kind: "capture_voice", promptVersion: 1, model, audioHash });

  await prisma.aIAnalysis.create({
    data: {
      userId,
      taskId: null,
      kind: "speech_transcription",
      model: transcription.model,
      inputHash,
      inputExcerpt: transcription.transcript.slice(0, 1000),
      outputJson: safeJsonStringify({
        transcript: transcription.transcript,
        languageCode: transcription.languageCode,
        languageProbability: transcription.languageProbability
      }),
      status: "ok"
    }
  });

  const result = await extractAndMaybePersist({
    userId,
    text: transcription.transcript,
    persist: input.persist ?? false,
    source: "voice",
    now,
    kind: "capture_voice",
    inputHash
  });

  return {
    ...result,
    transcript: transcription.transcript,
    languageCode: transcription.languageCode,
    languageProbability: transcription.languageProbability
  };
}

/* -------------------------------------------------------------------------- */
/* Document capture (Sarvam Document AI + deterministic mapping)              */
/* -------------------------------------------------------------------------- */

function capitalizeFirst(text: string): string {
  return text.length ? text[0].toUpperCase() + text.slice(1) : text;
}

function categoryFromDocument(fields: DocumentExtraction): Category {
  const type = (fields.documentType ?? "").toLowerCase();
  const action = (fields.actionRequired ?? "").toLowerCase();
  if (/(bill|invoice|receipt|statement|notice|tax|premium|renewal|fee|challan)/.test(type)) return "finance_bills";
  if (/(pay|payment|due|fee|bill|premium)/.test(action)) return "finance_bills";
  return "other";
}

function titleFromDocument(fields: DocumentExtraction): string {
  const type = (fields.documentType ?? "").trim();
  const issuer = (fields.issuer ?? "").trim();
  const reference = (fields.referenceNumber ?? "").trim();
  let title = "";
  if (type) {
    title = `${capitalizeFirst(type)}${issuer ? ` from ${issuer}` : ""}`;
  } else if (issuer) {
    title = `Document from ${issuer}`;
  } else if (fields.actionRequired) {
    title = fields.actionRequired;
  } else {
    title = "Review document";
  }
  if (reference && title.length + reference.length < 170) title += ` (${reference})`;
  return title.slice(0, 200);
}

function descriptionFromDocument(fields: DocumentExtraction): string {
  const lines: string[] = [];
  if (fields.summary) lines.push(fields.summary);
  if (fields.actionRequired) lines.push(`Action required: ${fields.actionRequired}`);
  if (fields.referenceNumber) lines.push(`Reference: ${fields.referenceNumber}`);
  if (fields.issueDate) lines.push(`Issued: ${fields.issueDate}`);
  if (fields.dueDate) lines.push(`Due: ${fields.dueDate}`);
  if (fields.amountDueMajor !== null) lines.push(`Amount due: ${fields.amountDueMajor} ${fields.currency ?? ""}`.trim());
  if (fields.lateFeeMajor !== null) lines.push(`Late fee: ${fields.lateFeeMajor} ${fields.currency ?? ""}`.trim());
  if (fields.penaltyTerms) lines.push(`Penalty terms: ${fields.penaltyTerms}`);
  if (fields.keyDetails.length) lines.push(`Key details:\n- ${fields.keyDetails.join("\n- ")}`);
  return lines.join("\n").slice(0, 5000);
}

export function draftFromDocument(fields: DocumentExtraction, evidenceId: string, notes: string[]): CreateTaskInput {
  const due = fields.dueDate ? validDeadlineString(fields.dueDate) : null;
  if (fields.dueDate && !due) notes.push(`Dropped unparseable due date "${fields.dueDate}".`);

  const amountDue = fields.amountDueMajor;
  const lateFee = fields.lateFeeMajor;
  const hasFinancial = (amountDue !== null && amountDue > 0) || (lateFee !== null && lateFee > 0);
  const assumptions = [
    "Amounts and dates were extracted from the uploaded document by Sarvam Document AI. Verify them against the original document."
  ];

  const draft: CreateTaskInput = {
    title: titleFromDocument(fields),
    description: descriptionFromDocument(fields) || undefined,
    category: categoryFromDocument(fields),
    deadline: due,
    estimatedMinutes: 15,
    evidenceId,
    delayingHasCost: lateFee !== null && lateFee > 0 ? true : null
  };

  if (hasFinancial) {
    draft.valuation = {
      ...(fields.currency ? { currency: fields.currency.slice(0, 8) } : {}),
      completionCostMoneyMinor: minorFromMajor(amountDue),
      confirmedPenaltyMinor: minorFromMajor(lateFee),
      confidence: fields.overallConfidence ?? 0.5,
      assumptions
    };
  }

  return draft;
}

export async function captureDocument(
  userId: string,
  input: { data: Uint8Array; filename: string; mimeType?: string; persist?: boolean },
  now: Date = new Date()
): Promise<DocumentCaptureResult> {
  requireService("documentAi");
  const persist = input.persist ?? false;
  const notes: string[] = [];

  const extractionResult = await extractDocumentFields({
    data: input.data,
    filename: input.filename,
    mimeType: input.mimeType
  });
  const fields = extractionResult.fields;
  const inputHash = hashText({
    kind: "document",
    promptVersion: 1,
    schemaVersion: 1,
    model: extractionResult.model,
    bytes: createHash("sha256").update(Buffer.from(input.data)).digest("hex")
  });

  const contentText = [fields.summary, ...fields.keyDetails].filter(Boolean).join("\n") || null;
  const evidence = await prisma.evidence.create({
    data: {
      userId,
      kind: "document",
      title: input.filename || "Uploaded document",
      filename: input.filename || null,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.data.byteLength,
      contentText,
      extractedJson: safeJsonStringify({
        fields,
        jobId: extractionResult.jobId,
        status: extractionResult.status,
        model: extractionResult.model,
        language: extractionResult.language,
        rawResult: extractionResult.rawResult,
        annotations: extractionResult.annotations
      }),
      source: "sarvam_document_ai",
      status: "extracted"
    }
  });

  const draft = draftFromDocument(fields, evidence.id, notes);

  await prisma.aIAnalysis.create({
    data: {
      userId,
      taskId: null,
      kind: "document_extraction",
      model: extractionResult.model,
      inputHash,
      inputExcerpt: input.filename.slice(0, 200),
      outputJson: safeJsonStringify({ jobId: extractionResult.jobId, fields, draft }),
      status: "ok"
    }
  });

  const tasks: TaskDetailResult[] = [];
  if (persist) {
    tasks.push(await createTask(userId, draft, { source: "document", now }));
  }

  return {
    source: "sarvam-document-ai",
    model: extractionResult.model,
    jobId: extractionResult.jobId,
    inputHash,
    persist,
    fileName: input.filename,
    evidenceId: evidence.id,
    extraction: fields,
    draft,
    tasks: summarizeTasks(tasks),
    notes,
    createdAt: now.toISOString()
  };
}
