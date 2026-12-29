import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ensureDefaultUser, type CurrentUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { captureDocument, captureText, captureVoice, draftFromDocument, extractedTaskToDraft } from "@/lib/capture/service";
import { extractedTaskSchema } from "@/lib/sarvam/schemas";
import type { DocumentExtraction } from "@/lib/sarvam/document";
import { chatCompletion, FIXED_NOW, jsonResponse, parseJsonBody, sarvamExtractionPayload, stubFetch } from "./helpers";

function enableSarvam(): void {
  process.env.SARVAM_API_KEY = "test-key";
  process.env.SARVAM_ENABLE_LLM = "true";
  process.env.SARVAM_ENABLE_PRISM = "true";
  process.env.SARVAM_ENABLE_SPEECH = "true";
  process.env.SARVAM_ENABLE_DOCUMENT_AI = "true";
  process.env.SARVAM_ENABLE_TTS = "true";
  process.env.SARVAM_MAX_ATTEMPTS = "3";
  process.env.SARVAM_RETRY_BASE_MS = "0";
  process.env.SARVAM_DOC_POLL_INTERVAL_MS = "0";
}

async function expectAppError(promise: Promise<unknown>, code: string, status: number): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).status).toBe(status);
    return error as AppError;
  }
  throw new Error(`Expected AppError ${code} but the call resolved`);
}

function extractedPayload() {
  return extractedTaskSchema.parse(sarvamExtractionPayload().tasks[0]);
}

function makeExtraction(overrides: Partial<DocumentExtraction> = {}): DocumentExtraction {
  return {
    documentType: null,
    issuer: null,
    referenceNumber: null,
    amountDueMajor: null,
    currency: null,
    issueDate: null,
    dueDate: null,
    lateFeeMajor: null,
    penaltyTerms: null,
    actionRequired: null,
    keyDetails: [],
    summary: null,
    fieldConfidence: {},
    overallConfidence: null,
    ...overrides
  };
}

describe("Extraction to task draft mapping", () => {
  it("maps an extracted task into a draft with financial valuation defaults", () => {
    const notes: string[] = [];
    const draft = extractedTaskToDraft(extractedPayload(), notes);

    expect(notes).toEqual([]);
    expect(draft).toMatchObject({
      title: "Pay electricity bill",
      description: "Settle the electricity bill before the due date.",
      category: "finance_bills",
      deadline: "2026-01-15",
      estimatedMinutes: 10,
      urgencyOverride: 4,
      importance: 5,
      delayingHasCost: true,
      decision: "continue"
    });
    expect(draft.blockers).toBeUndefined();
    expect(draft.dependenciesNote).toBeUndefined();
    expect(draft.potentialOutcomes).toEqual(["Avoid late fee"]);

    expect(draft.valuation).toBeDefined();
    const v = draft.valuation!;
    expect(v.confirmedPenaltyMinor).toBe(20_000);
    expect(v.potentialLossMinor).toBe(100_000);
    expect(v.lossProbability).toBe(0.5);
    expect(v.confirmedBenefitMinor).toBe(0);
    expect(v.potentialBenefitMinor).toBe(0);
    expect(v.successProbability).toBe(0);
    expect(v.completionCostMoneyMinor).toBe(0);
    expect(v.confidence).toBe(0.85);
    expect(v.assumptions).toHaveLength(2);
    expect(v.assumptions![0]).toBe("Amounts are in rupees.");
    expect(v.assumptions![1]).toContain("Probabilities default to 50%");
  });

  it("lowers the loss probability to 0.2 when delay is stated to have no real cost", () => {
    const base = extractedPayload();
    const draft = extractedTaskToDraft(
      {
        ...base,
        delayHasRealCost: "no",
        financial: { ...base.financial, potentialLossMajor: 1000 }
      },
      []
    );
    expect(draft.delayingHasCost).toBe(false);
    expect(draft.valuation!.lossProbability).toBe(0.2);
  });

  it("defaults loss probability to 0.5 when delay cost is unknown and assigns 0.5 success probability to potential benefits", () => {
    const base = extractedPayload();
    const draft = extractedTaskToDraft(
      {
        ...base,
        delayHasRealCost: "unknown",
        financial: { ...base.financial, potentialLossMajor: 1000, potentialBenefitMajor: 500 }
      },
      []
    );
    expect(draft.delayingHasCost).toBeNull();
    expect(draft.valuation!.lossProbability).toBe(0.5);
    expect(draft.valuation!.potentialBenefitMinor).toBe(50_000);
    expect(draft.valuation!.successProbability).toBe(0.5);

    const benefitOnly = extractedTaskToDraft(
      {
        ...base,
        delayHasRealCost: "unknown",
        financial: { ...base.financial, potentialLossMajor: null, potentialBenefitMajor: 500 }
      },
      []
    );
    expect(benefitOnly.valuation!.lossProbability).toBe(0);
    expect(benefitOnly.valuation!.successProbability).toBe(0.5);
  });

  it("omits valuation when the extraction reports no financial component", () => {
    const base = extractedPayload();
    const draft = extractedTaskToDraft(
      {
        ...base,
        financial: { ...base.financial, hasFinancialComponent: false, confirmedPenaltyMajor: 200 }
      },
      []
    );
    expect(draft.valuation).toBeUndefined();
  });

  it("drops an unparseable deadline and records a note", () => {
    const notes: string[] = [];
    const draft = extractedTaskToDraft({ ...extractedPayload(), title: "Call bank", deadline: "sometime next week" }, notes);
    expect(draft.deadline).toBeNull();
    expect(notes).toEqual(['Dropped unparseable deadline "sometime next week" for "Call bank".']);
  });
});

describe("Text capture (Sarvam LLM extraction)", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
    enableSarvam();
  });

  it("returns editable drafts and logs the AI analysis without creating tasks when persist is false", async () => {
    const fetchMock = stubFetch(() => jsonResponse(chatCompletion(JSON.stringify(sarvamExtractionPayload()))));
    const text = "electricity bill 200 late fee due Friday";
    const result = await captureText(user.id, { text }, FIXED_NOW);

    expect(result.source).toBe("sarvam-llm");
    expect(result.model).toBe("sarvam-105b");
    expect(result.persist).toBe(false);
    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0].title).toBe("Pay electricity bill");
    expect(result.drafts[0].valuation?.confirmedPenaltyMinor).toBe(20_000);
    expect(result.tasks).toEqual([]);
    expect(result.createdAt).toBe(FIXED_NOW.toISOString());
    expect(result.inputHash).toMatch(/^[0-9a-f]{64}$/);

    expect(await prisma.task.count()).toBe(0);
    const analyses = await prisma.aIAnalysis.findMany();
    expect(analyses).toHaveLength(1);
    expect(analyses[0].kind).toBe("capture_text");
    expect(analyses[0].taskId).toBeNull();
    expect(analyses[0].status).toBe("ok");
    expect(analyses[0].model).toBe("sarvam-105b");
    expect(analyses[0].inputHash).toBe(result.inputHash);
    expect(analyses[0].inputExcerpt).toContain(text);
    const output = JSON.parse(analyses[0].outputJson ?? "null") as { drafts: unknown[]; raw: unknown };
    expect(output.drafts).toHaveLength(1);
    expect(output.raw).toBeTruthy();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = parseJsonBody(fetchMock.mock.calls[0][1]);
    const messages = body.messages as { role: string; content: string }[];
    expect(messages[1].content).toContain(text);
    expect(messages[1].content).toContain(FIXED_NOW.toISOString());
  });

  it("persists tasks with source text when persist is true", async () => {
    stubFetch(() => jsonResponse(chatCompletion(JSON.stringify(sarvamExtractionPayload()))));
    const result = await captureText(user.id, { text: "pay the electricity bill before Friday", persist: true }, FIXED_NOW);

    expect(result.persist).toBe(true);
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]).toMatchObject({
      title: "Pay electricity bill",
      category: "finance_bills",
      status: "open",
      economicState: "at_risk"
    });

    const stored = await prisma.task.findUniqueOrThrow({
      where: { id: result.tasks[0].id },
      include: { valuations: true, events: true, reminders: true }
    });
    expect(stored.source).toBe("text");
    expect(stored.valuations[0].confirmedPenaltyMinor).toBe(20_000);
    expect(stored.valuations[0].source).toBe("user");
    expect(JSON.parse(stored.valuations[0].assumptions ?? "[]")).toHaveLength(2);
    expect(stored.events.some((e) => e.type === "created" && e.actor === "system" && e.message === "Task created from text capture")).toBe(true);
    expect(stored.reminders.some((r) => r.type === "deadline")).toBe(true);
  });

  it("fails with SARVAM_NOT_CONFIGURED when the API key is absent, without calling fetch or saving anything", async () => {
    process.env.SARVAM_API_KEY = "";
    const fetchMock = stubFetch(() => jsonResponse({}));
    await expectAppError(captureText(user.id, { text: "anything" }, FIXED_NOW), "SARVAM_NOT_CONFIGURED", 503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prisma.task.count()).toBe(0);
    expect(await prisma.aIAnalysis.count()).toBe(0);
  });

  it("propagates an invalid model response as SARVAM_INVALID_RESPONSE", async () => {
    stubFetch(() => jsonResponse(chatCompletion(JSON.stringify({ tasks: [] }))));
    await expectAppError(captureText(user.id, { text: "anything" }, FIXED_NOW), "SARVAM_INVALID_RESPONSE", 502);
    expect(await prisma.aIAnalysis.count()).toBe(0);
  });
});

describe("Voice capture (Saaras v4 transcription + LLM extraction)", () => {
  let user: CurrentUser;
  beforeEach(async () => {
    user = await ensureDefaultUser();
    enableSarvam();
  });

  function stubVoiceFlow(transcript = "Pay the electricity bill tomorrow morning, there is a 200 late fee") {
    return stubFetch((url) => {
      if (url.endsWith("/speech-to-text")) {
        return jsonResponse({ request_id: "stt-1", transcript, language_code: "hi-IN", language_probability: 0.97 });
      }
      if (url.endsWith("/v2/chat/completions")) {
        return jsonResponse(chatCompletion(JSON.stringify(sarvamExtractionPayload())));
      }
      return jsonResponse({ error: "unexpected" }, 404);
    });
  }

  it("transcribes audio, extracts drafts, and stores both analysis rows", async () => {
    const fetchMock = stubVoiceFlow();
    const result = await captureVoice(user.id, { data: new Uint8Array([1, 2, 3, 4]), filename: "note.webm", mimeType: "audio/webm" }, FIXED_NOW);

    expect(result.source).toBe("sarvam-voice");
    expect(result.transcript).toBe("Pay the electricity bill tomorrow morning, there is a 200 late fee");
    expect(result.languageCode).toBe("hi-IN");
    expect(result.languageProbability).toBe(0.97);
    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0].title).toBe("Pay electricity bill");
    expect(result.tasks).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const sttBody = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(sttBody.get("mode")).toBe("translate");
    const llmBody = parseJsonBody(fetchMock.mock.calls[1][1]);
    const messages = llmBody.messages as { role: string; content: string }[];
    expect(messages[1].content).toContain("Pay the electricity bill tomorrow morning");

    const analyses = await prisma.aIAnalysis.findMany({ orderBy: { createdAt: "asc" } });
    expect(analyses.map((a) => a.kind).sort()).toEqual(["capture_voice", "speech_transcription"]);
    const transcription = analyses.find((a) => a.kind === "speech_transcription")!;
    expect(transcription.model).toBe("saaras:v4");
    expect(JSON.parse(transcription.outputJson ?? "null")).toMatchObject({ transcript: result.transcript, languageCode: "hi-IN" });
    expect(await prisma.task.count()).toBe(0);
  });

  it("persists a voice-sourced task when requested", async () => {
    stubVoiceFlow();
    const result = await captureVoice(
      user.id,
      { data: new Uint8Array([9, 8, 7]), filename: "voice.wav", persist: true },
      FIXED_NOW
    );
    expect(result.tasks).toHaveLength(1);
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: result.tasks[0].id } });
    expect(stored.source).toBe("voice");
    expect((await prisma.aIAnalysis.count({ where: { kind: "capture_voice" } }))).toBe(1);
  });

  it("refuses to run when the speech service is disabled", async () => {
    process.env.SARVAM_ENABLE_SPEECH = "false";
    const fetchMock = stubVoiceFlow();
    const error = await expectAppError(
      captureVoice(user.id, { data: new Uint8Array([1]), filename: "a.wav" }, FIXED_NOW),
      "SARVAM_DISABLED",
      503
    );
    expect(error.message).toContain("SARVAM_ENABLE_SPEECH");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Document capture (Sarvam Document AI)", () => {
  let user: CurrentUser;
  const extractionResult = {
    document_type: "electricity bill",
    issuer: "State Power Board",
    reference_number: "BILL-1",
    amount_due: "₹2,450.50",
    currency: "INR",
    issue_date: "2026-01-02",
    due_date: "2026-01-20",
    late_fee: 250,
    penalty_terms: "A late fee of Rs 250 applies after the due date.",
    action_required: "Pay before 20 January 2026.",
    key_details: ["Consumer number 12345"],
    summary: "Electricity bill due 20 January."
  };

  function stubDocumentFlow() {
    return stubFetch((url) => {
      if (url.endsWith("/doc-ai/v1/job/extract")) return jsonResponse({ job_id: "job-123", status: "queued" });
      if (url.endsWith("/doc-ai/v1/job/job-123/status")) return jsonResponse({ status: "completed" });
      if (url.endsWith("/doc-ai/v1/job/job-123/results?format=json")) {
        return jsonResponse({
          status: "completed",
          result: extractionResult,
          annotations: { amount_due: { confidence: 0.94 }, due_date: { confidence: 0.86 } }
        });
      }
      return jsonResponse({ error: "unexpected" }, 404);
    });
  }

  beforeEach(async () => {
    user = await ensureDefaultUser();
    enableSarvam();
  });

  it("extracts document fields, stores evidence and analysis, and returns an editable draft without creating a task", async () => {
    const fetchMock = stubDocumentFlow();
    const data = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
    const result = await captureDocument(user.id, { data, filename: "bill.pdf", mimeType: "application/pdf" }, FIXED_NOW);

    expect(result.source).toBe("sarvam-document-ai");
    expect(result.model).toBe("sarvam-vision-v1");
    expect(result.jobId).toBe("job-123");
    expect(result.persist).toBe(false);
    expect(result.fileName).toBe("bill.pdf");
    expect(result.tasks).toEqual([]);
    expect(result.evidenceId).toBeTruthy();
    expect(result.extraction.amountDueMajor).toBeCloseTo(2450.5, 5);
    expect(result.extraction.overallConfidence).toBeCloseTo(0.9, 5);
    expect(result.notes).toEqual([]);

    const draft = result.draft;
    expect(draft.title).toBe("Electricity bill from State Power Board (BILL-1)");
    expect(draft.category).toBe("finance_bills");
    expect(draft.deadline).toBe("2026-01-20");
    expect(draft.estimatedMinutes).toBe(15);
    expect(draft.evidenceId).toBe(result.evidenceId);
    expect(draft.delayingHasCost).toBe(true);
    expect(draft.description).toContain("Amount due: 2450.5 INR");
    expect(draft.description).toContain("Late fee: 250 INR");
    expect(draft.description).toContain("Pay before 20 January 2026.");
    expect(draft.valuation).toMatchObject({
      currency: "INR",
      completionCostMoneyMinor: 245_050,
      confirmedPenaltyMinor: 25_000,
      confidence: 0.9
    });
    expect(draft.valuation!.assumptions).toHaveLength(1);
    expect(draft.valuation!.assumptions![0]).toContain("Sarvam Document AI");

    const evidence = await prisma.evidence.findUniqueOrThrow({ where: { id: result.evidenceId } });
    expect(evidence).toMatchObject({
      kind: "document",
      source: "sarvam_document_ai",
      status: "extracted",
      taskId: null,
      filename: "bill.pdf",
      mimeType: "application/pdf",
      sizeBytes: data.byteLength
    });
    expect(evidence.contentText).toBe("Electricity bill due 20 January.\nConsumer number 12345");
    const extracted = JSON.parse(evidence.extractedJson ?? "{}") as { jobId: string; model: string; fields: { amountDueMajor: number } };
    expect(extracted.jobId).toBe("job-123");
    expect(extracted.model).toBe("sarvam-vision-v1");
    expect(extracted.fields.amountDueMajor).toBeCloseTo(2450.5, 5);

    const analyses = await prisma.aIAnalysis.findMany();
    expect(analyses).toHaveLength(1);
    expect(analyses[0]).toMatchObject({ kind: "document_extraction", model: "sarvam-vision-v1", taskId: null, status: "ok" });
    expect(JSON.parse(analyses[0].outputJson ?? "null")).toMatchObject({ jobId: "job-123" });

    expect(await prisma.task.count()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("creates a document-sourced task linked to the stored evidence when persist is true", async () => {
    stubDocumentFlow();
    const result = await captureDocument(user.id, { data: new Uint8Array([1, 2]), filename: "bill.pdf", persist: true }, FIXED_NOW);

    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0]).toMatchObject({ title: "Electricity bill from State Power Board (BILL-1)", category: "finance_bills", status: "open" });

    const stored = await prisma.task.findUniqueOrThrow({ where: { id: result.tasks[0].id }, include: { valuations: true, evidence: true } });
    expect(stored.source).toBe("document");
    expect(stored.valuations[0].completionCostMoneyMinor).toBe(245_050);
    expect(stored.valuations[0].confirmedPenaltyMinor).toBe(25_000);
    expect(stored.evidence).toHaveLength(1);
    expect(stored.evidence[0].id).toBe(result.evidenceId);
    expect(stored.evidence[0].taskId).toBe(stored.id);
  });

  it("fails with SARVAM_DISABLED when Document AI is disabled", async () => {
    process.env.SARVAM_ENABLE_DOCUMENT_AI = "false";
    const fetchMock = stubDocumentFlow();
    await expectAppError(
      captureDocument(user.id, { data: new Uint8Array([1]), filename: "bill.pdf" }, FIXED_NOW),
      "SARVAM_DISABLED",
      503
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prisma.evidence.count()).toBe(0);
  });

  it("draftFromDocument derives category, title, deadline handling, and optional financials deterministically", () => {
    // Non-financial letter from an issuer with an unparseable due date and action that is not a payment.
    const notes: string[] = [];
    const letter = draftFromDocument(
      makeExtraction({
        documentType: "letter",
        issuer: "Municipal Office",
        dueDate: "early next month",
        actionRequired: "Attend the hearing",
        keyDetails: ["Ward 12"]
      }),
      "ev-1",
      notes
    );
    expect(letter.title).toBe("Letter from Municipal Office");
    expect(letter.category).toBe("other");
    expect(letter.deadline).toBeNull();
    expect(letter.delayingHasCost).toBeNull();
    expect(letter.valuation).toBeUndefined();
    expect(letter.evidenceId).toBe("ev-1");
    expect(letter.description).toContain("Action required: Attend the hearing");
    expect(notes).toEqual(['Dropped unparseable due date "early next month".']);

    // Payment action makes it a finance task even if the document type is generic.
    const bill = draftFromDocument(
      makeExtraction({ documentType: "letter", actionRequired: "Pay the fee before 31 January", amountDueMajor: 500 }),
      "ev-2",
      []
    );
    expect(bill.category).toBe("finance_bills");
    expect(bill.title).toBe("Letter");
    expect(bill.valuation).toMatchObject({ completionCostMoneyMinor: 50_000, confirmedPenaltyMinor: 0 });

    // Late fee only: still financial and delay has cost.
    const lateFeeOnly = draftFromDocument(makeExtraction({ documentType: "receipt", lateFeeMajor: 75 }), "ev-3", []);
    expect(lateFeeOnly.category).toBe("finance_bills");
    expect(lateFeeOnly.delayingHasCost).toBe(true);
    expect(lateFeeOnly.valuation).toMatchObject({ confirmedPenaltyMinor: 7_500, completionCostMoneyMinor: 0 });

    // Title fallbacks.
    expect(draftFromDocument(makeExtraction({ actionRequired: "Renew the licence" }), "ev-4", []).title).toBe("Renew the licence");
    expect(draftFromDocument(makeExtraction(), "ev-5", []).title).toBe("Review document");
    expect(draftFromDocument(makeExtraction({ issuer: "State Bank" }), "ev-6", []).title).toBe("Document from State Bank");

    // Long reference numbers are not appended to the title.
    const longRef = "R".repeat(165);
    expect(draftFromDocument(makeExtraction({ documentType: "invoice", referenceNumber: longRef }), "ev-7", []).title).toBe("Invoice");

    // Sparse financial document with unknown currency falls back to no currency override and default confidence.
    const sparse = draftFromDocument(makeExtraction({ amountDueMajor: 100 }), "ev-8", []);
    expect(sparse.valuation).toMatchObject({ completionCostMoneyMinor: 10_000, confidence: 0.5 });
    expect(sparse.valuation!.currency).toBeUndefined();
    expect(sparse.description).toContain("Amount due: 100");
  });
});
