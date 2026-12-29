import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { getSarvamConfig, requireService } from "@/lib/sarvam/config";
import { getSarvamStatus } from "@/lib/sarvam/status";
import { sarvamRequest } from "@/lib/sarvam/client";
import { llmExtractTasks, llmNarrateBrief } from "@/lib/sarvam/llm";
import { prismAssessTask, type PrismTaskState } from "@/lib/sarvam/prism";
import { transcribeAudio } from "@/lib/sarvam/speech";
import { splitTextForTts, synthesizeSpeech, TTS_MAX_CHARS_PER_REQUEST } from "@/lib/sarvam/tts";
import { normalizeDocumentExtraction, extractDocumentFields } from "@/lib/sarvam/document";
import {
  authHeaders,
  chatCompletion,
  headerFrom,
  jsonResponse,
  parseJsonBody,
  sarvamExtractionPayload,
  stubFetch
} from "./helpers";

function enableSarvam(key = "test-key"): void {
  process.env.SARVAM_API_KEY = key;
  process.env.SARVAM_ENABLE_LLM = "true";
  process.env.SARVAM_ENABLE_PRISM = "true";
  process.env.SARVAM_ENABLE_SPEECH = "true";
  process.env.SARVAM_ENABLE_DOCUMENT_AI = "true";
  process.env.SARVAM_ENABLE_TTS = "true";
  process.env.SARVAM_MAX_ATTEMPTS = "3";
  process.env.SARVAM_RETRY_BASE_MS = "0";
  process.env.SARVAM_DOC_POLL_INTERVAL_MS = "0";
}

async function expectAppError(promise: Promise<unknown>, code: string, status?: number): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe(code);
    if (status !== undefined) expect(appError.status).toBe(status);
    return appError;
  }
  throw new Error(`Expected AppError ${code} but the call resolved`);
}

describe("Sarvam configuration and status", () => {
  it("reports not_configured for every service when the API key is empty", () => {
    process.env.SARVAM_API_KEY = "";
    const status = getSarvamStatus();
    expect(status.apiKeyConfigured).toBe(false);
    expect(status.services).toHaveLength(5);
    for (const service of status.services) {
      expect(service.status).toBe("not_configured");
      expect(service.available).toBe(false);
      expect(service.apiKeyPresent).toBe(false);
      expect(service.reason).toContain("SARVAM_API_KEY");
    }
    expect(status.services.map((s) => s.service)).toEqual(["llm", "prism", "speech", "documentAi", "tts"]);
  });

  it("reports ready services with the configured model when the key is present", () => {
    enableSarvam();
    const status = getSarvamStatus();
    expect(status.apiKeyConfigured).toBe(true);
    for (const service of status.services) {
      expect(service.status).toBe("ready");
      expect(service.available).toBe(true);
    }
    const llm = status.services.find((s) => s.service === "llm")!;
    expect(llm.model).toBe("sarvam-105b");
    expect(llm.flagName).toBe("SARVAM_ENABLE_LLM");
  });

  it("reports disabled services when the feature flag is false, even with a key", () => {
    enableSarvam();
    process.env.SARVAM_ENABLE_TTS = "false";
    const tts = getSarvamStatus().services.find((s) => s.service === "tts")!;
    expect(tts.status).toBe("disabled");
    expect(tts.available).toBe(false);
    expect(tts.reason).toContain("SARVAM_ENABLE_TTS");
    expect(() => requireService("tts")).toThrowError(/disabled/);
  });

  it("requireService throws SARVAM_NOT_CONFIGURED when the key is missing", () => {
    process.env.SARVAM_API_KEY = "";
    let thrown: unknown;
    try {
      requireService("llm");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AppError);
    expect((thrown as AppError).code).toBe("SARVAM_NOT_CONFIGURED");
    expect((thrown as AppError).status).toBe(503);
    expect(getSarvamConfig().llmModel).toBe("sarvam-105b");
  });
});

describe("Sarvam HTTP client", () => {
  beforeEach(() => enableSarvam());

  it("sends the api-subscription-key header and parses JSON", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ ok: true }));
    const result = await sarvamRequest({ service: "llm", path: "/ping", method: "GET" });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/ping");
    expect(init?.method).toBe("GET");
    expect(headerFrom(init, "api-subscription-key")).toBe("test-key");
  });

  it("retries 429 responses with bounded backoff and then succeeds", async () => {
    let calls = 0;
    const fetchMock = stubFetch(() => {
      calls += 1;
      if (calls === 1) return jsonResponse({ error: { message: "Too many requests", code: "rate_limit" } }, 429, { "retry-after": "0" });
      return jsonResponse(chatCompletion(JSON.stringify({ narration: "ok" })));
    });
    const result = await llmNarrateBrief({ any: "facts" });
    expect(result.data.narration).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry authentication errors and surfaces the upstream message", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ error: { message: "Invalid API key" } }, 401));
    const error = await expectAppError(
      sarvamRequest({ service: "llm", path: "/v2/chat/completions", method: "POST", body: { ping: true } }),
      "SARVAM_API_ERROR",
      502
    );
    expect(error.message).toContain("authentication failed");
    expect(error.message).toContain("Invalid API key");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the account credit balance is exhausted", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ error: { message: "Insufficient balance" } }, 402));
    const error = await expectAppError(sarvamRequest({ service: "prism", path: "/v2/systemone", method: "POST", body: {} }), "SARVAM_API_ERROR", 502);
    expect(error.message).toContain("credit balance is exhausted");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("raises SARVAM_RATE_LIMITED after exhausting retries on persistent 429", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ error: "slow down" }, 429));
    await expectAppError(sarvamRequest({ service: "llm", path: "/v2/chat/completions", method: "POST", body: {} }), "SARVAM_RATE_LIMITED", 503);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects a non-JSON success body as SARVAM_INVALID_RESPONSE", async () => {
    stubFetch(() => new Response("<html>ok</html>", { status: 200 }));
    await expectAppError(sarvamRequest({ service: "llm", path: "/v2/chat/completions", method: "POST", body: {} }), "SARVAM_INVALID_RESPONSE", 502);
  });
});

describe("Sarvam LLM (105B structured outputs)", () => {
  beforeEach(() => enableSarvam());

  it("extracts tasks via chat completions with a strict json_schema response format", async () => {
    const payload = sarvamExtractionPayload();
    const fetchMock = stubFetch(() => jsonResponse(chatCompletion(JSON.stringify(payload))));
    const now = new Date("2026-01-10T09:00:00.000Z");
    const result = await llmExtractTasks("electricity bill 200 late fee due Friday", now);

    expect(result.data.tasks).toHaveLength(1);
    expect(result.data.tasks[0].title).toBe("Pay electricity bill");
    expect(result.data.tasks[0].financial.confirmedPenaltyMajor).toBe(200);
    expect(result.model).toBe("sarvam-105b");
    expect(result.tokensIn).toBe(120);
    expect(result.tokensOut).toBe(45);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/v2/chat/completions");
    expect(init?.method).toBe("POST");
    expect(headerFrom(init, "api-subscription-key")).toBe("test-key");
    const body = parseJsonBody(init);
    expect(body.model).toBe("sarvam-105b");
    expect(body.reasoning_effort).toBeNull();
    const format = body.response_format as { type: string; json_schema: { name: string; strict: boolean; schema: unknown } };
    expect(format.type).toBe("json_schema");
    expect(format.json_schema.name).toBe("later_task_extraction");
    expect(format.json_schema.strict).toBe(true);
    expect(format.json_schema.schema).toBeTruthy();
    const messages = body.messages as { role: string; content: string }[];
    expect(messages[0].role).toBe("system");
    expect(messages[1].content).toContain("electricity bill 200 late fee due Friday");
    expect(messages[1].content).toContain("2026-01-10T09:00:00.000Z");
  });

  it("uses auth headers in the expected shape helper", () => {
    expect(authHeaders()).toEqual({ "api-subscription-key": "test-key" });
  });

  it("rejects invalid JSON content as SARVAM_INVALID_RESPONSE", async () => {
    stubFetch(() => jsonResponse(chatCompletion("Sorry, I cannot answer in JSON.")));
    const error = await expectAppError(llmNarrateBrief({ facts: true }), "SARVAM_INVALID_RESPONSE", 502);
    expect(error.message).toContain("not valid JSON");
  });

  it("rejects content that does not match the required schema", async () => {
    stubFetch(() => jsonResponse(chatCompletion(JSON.stringify({ narration: "" }))));
    await expectAppError(llmNarrateBrief({ facts: true }), "SARVAM_INVALID_RESPONSE", 502);
  });

  it("rejects reasoning-only or empty responses", async () => {
    stubFetch(() =>
      jsonResponse({
        choices: [{ index: 0, message: { role: "assistant", content: null, reasoning_content: "thinking..." }, finish_reason: "length" }]
      })
    );
    const error = await expectAppError(llmNarrateBrief({ facts: true }), "SARVAM_INVALID_RESPONSE", 502);
    expect(error.message).toContain("reasoning content");
  });

  it("accepts JSON wrapped in markdown fences", async () => {
    stubFetch(() => jsonResponse(chatCompletion('```json\n{"narration":"Two things matter today."}\n```')));
    const result = await llmNarrateBrief({ facts: true });
    expect(result.data.narration).toBe("Two things matter today.");
  });

  it("fails clearly before calling fetch when the service is not configured", async () => {
    process.env.SARVAM_API_KEY = "";
    const fetchMock = stubFetch(() => jsonResponse({}));
    await expectAppError(llmNarrateBrief({ facts: true }), "SARVAM_NOT_CONFIGURED", 503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Sarvam Prism (structured decisions)", () => {
  beforeEach(() => enableSarvam());

  const state: PrismTaskState = {
    title: "Pay electricity bill",
    description: "Avoid the late fee.",
    category: "finance_bills",
    deadline: "2026-01-15T23:59:59.999Z",
    estimatedMinutes: 10,
    blockers: [],
    missingInfo: [],
    potentialOutcomes: ["Avoid late fee"],
    dependencies: [],
    financial: { confirmedPenaltyMajor: 200, potentialLossMajor: 1000, potentialBenefitMajor: null },
    dependentTasks: [],
    now: "2026-01-10T09:00:00.000Z"
  };

  function prismResponse(overrides: Record<string, unknown> = {}) {
    return {
      model: "sarvam-prism",
      answers: {
        category: { type: "choice", choice: "finance_bills", confidence: 0.92, probabilities: { finance_bills: 0.92 } },
        time_sensitivity: { type: "score", score: 4, confidence: 0.8 },
        actionable_now: { type: "noul", noul: 0.9 },
        delay_has_cost: { type: "noul", noul: 0.8 },
        loss_likely: { type: "noul", noul: 0.6 },
        upside_likely: { type: "noul", noul: 0.3 },
        unlocks_others: { type: "noul", noul: 0.2 },
        should_continue: { type: "choice", choice: "reconsider", confidence: 0.6 },
        ...overrides
      },
      usage: { input_tokens: 300, output_tokens: 20 }
    };
  }

  it("sends typed questions to /v2/systemone and normalises the answers", async () => {
    const fetchMock = stubFetch(() => jsonResponse(prismResponse()));
    const assessment = await prismAssessTask(state);

    expect(assessment.model).toBe("sarvam-prism");
    expect(assessment.tokensIn).toBe(300);
    expect(assessment.category.choice).toBe("finance_bills");
    expect(assessment.category.confidence).toBe(0.92);
    expect(assessment.timeSensitivity.score).toBe(4);
    expect(assessment.timeSensitivity.maxLevel).toBe(4);
    expect(assessment.actionableProbability).toBe(0.9);
    expect(assessment.delayHasCostProbability).toBe(0.8);
    expect(assessment.lossProbability).toBe(0.6);
    expect(assessment.upsideProbability).toBe(0.3);
    expect(assessment.unlocksOthersProbability).toBe(0.2);
    expect(assessment.shouldContinue.choice).toBe("reconsider");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/v2/systemone");
    const body = parseJsonBody(init);
    expect(body.model).toBe("sarvam-prism");
    expect(body.state).toEqual(state);
    const questions = body.questions as Record<string, { type: string; criteria?: unknown }>;
    expect(Object.keys(questions).sort()).toEqual(
      ["actionable_now", "category", "delay_has_cost", "loss_likely", "should_continue", "time_sensitivity", "unlocks_others", "upside_likely"].sort()
    );
    expect(questions.category.type).toBe("choice");
    expect(questions.should_continue.criteria).toEqual({
      continue: expect.any(String),
      reconsider: expect.any(String),
      abandon: expect.any(String)
    });
  });

  it("rejects a choice outside the allowed criteria", async () => {
    stubFetch(() => jsonResponse(prismResponse({ category: { type: "choice", choice: "astrology" } })));
    const error = await expectAppError(prismAssessTask(state), "SARVAM_INVALID_RESPONSE", 502);
    expect(error.message).toContain("category");
  });

  it("rejects an answer with the wrong type or a missing answer", async () => {
    stubFetch(() => jsonResponse(prismResponse({ actionable_now: { type: "score", score: 3 } })));
    await expectAppError(prismAssessTask(state), "SARVAM_INVALID_RESPONSE", 502);

    stubFetch(() => {
      const response = prismResponse();
      delete (response.answers as Record<string, unknown>).loss_likely;
      return jsonResponse(response);
    });
    await expectAppError(prismAssessTask(state), "SARVAM_INVALID_RESPONSE", 502);
  });
});

describe("Sarvam speech (Saaras v4) and speech synthesis (Bulbul v4 Flash)", () => {
  beforeEach(() => enableSarvam());

  it("transcribes audio as multipart with model saaras:v4 and auto language detection", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ request_id: "r1", transcript: " Kal subah bill bhar dena ", language_code: "hi-IN", language_probability: 0.97 })
    );
    const result = await transcribeAudio({ data: new Uint8Array([1, 2, 3, 4]), filename: "note.webm", mimeType: "audio/webm" }, "transcribe");
    expect(result.transcript).toBe("Kal subah bill bhar dena");
    expect(result.languageCode).toBe("hi-IN");
    expect(result.languageProbability).toBe(0.97);
    expect(result.model).toBe("saaras:v4");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/speech-to-text");
    expect(init?.method).toBe("POST");
    expect(headerFrom(init, "api-subscription-key")).toBe("test-key");
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect(form.get("model")).toBe("saaras:v4");
    expect(form.get("mode")).toBe("transcribe");
    expect(form.get("file")).toBeTruthy();

    const translateMock = stubFetch(() =>
      jsonResponse({ request_id: "r2", transcript: "Pay the bill tomorrow morning", language_code: "hi-IN", language_probability: 0.96 })
    );
    const translated = await transcribeAudio({ data: new Uint8Array([5, 6]), filename: "hindi.wav", mimeType: "audio/wav" }, "translate");
    expect(translated.transcript).toBe("Pay the bill tomorrow morning");
    expect(translated.languageCode).toBe("hi-IN");
    const translateForm = translateMock.mock.calls[0][1]?.body as FormData;
    expect(translateForm.get("mode")).toBe("translate");
    expect(translateForm.get("file")).toBeTruthy();
  });

  it("rejects empty transcripts and empty audio", async () => {
    stubFetch(() => jsonResponse({ transcript: "   " }));
    const error = await expectAppError(transcribeAudio({ data: new Uint8Array([9]), filename: "a.wav" }), "SARVAM_INVALID_RESPONSE", 422);
    expect(error.message).toContain("empty transcript");

    await expectAppError(transcribeAudio({ data: new Uint8Array([]), filename: "a.wav" }), "BAD_REQUEST", 400);
  });

  it("splits long text on sentence boundaries for TTS", () => {
    const chunks = splitTextForTts("Sentence one. Sentence two. Sentence three.", 20);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join(" ")).toBe("Sentence one. Sentence two. Sentence three.");
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(20);
    expect(splitTextForTts("   ")).toEqual([]);
    expect(splitTextForTts("Short text.")).toEqual(["Short text."]);
    expect(splitTextForTts("x".repeat(10), 5).every((c) => c.length <= 5)).toBe(true);
  });

  it("synthesises multi-chunk speech with the configured model, default speaker and language", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ request_id: "tts1", audios: ["UklGRg=="] }));
    const text = "This is the first part of the brief. This is the second part of the brief.";
    const result = await synthesizeSpeech({ text });
    expect(result.audios).toHaveLength(1);
    expect(result.chunks).toBe(1);
    expect(result.mimeType).toBe("audio/wav");
    expect(result.languageCode).toBe("en-IN");
    expect(result.speaker).toBe("shubh_enhi_ads");
    expect(result.model).toBe("bulbul:v4-flash");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.sarvam.ai/text-to-speech");
    const body = parseJsonBody(init);
    expect(body.text).toBe(text);
    expect(body.model).toBe("bulbul:v4-flash");
    expect(body.speaker).toBe("shubh_enhi_ads");
    expect(body.language_code).toBe("en-IN");
    expect(body.output_audio_codec).toBe("wav");
    expect(body.text as string).toHaveLength(text.length);
    expect(TTS_MAX_CHARS_PER_REQUEST).toBeLessThan(2500);

    // Long text is split into multiple requests.
    const longText = Array.from({ length: 300 }, (_, i) => `Sentence number ${i + 1} is here.`).join(" ");
    const longMock = stubFetch(() => jsonResponse({ audios: ["QUJD"] }));
    const longResult = await synthesizeSpeech({ text: longText, languageCode: "hi-IN", speaker: "custom_voice" });
    expect(longResult.chunks).toBeGreaterThan(1);
    expect(longMock).toHaveBeenCalledTimes(longResult.chunks);
    expect(longResult.audios).toHaveLength(longResult.chunks);
    for (const call of longMock.mock.calls) {
      const body = parseJsonBody(call[1]);
      expect(body.speaker).toBe("custom_voice");
      expect(body.language_code).toBe("hi-IN");
      expect((body.text as string).length).toBeLessThanOrEqual(TTS_MAX_CHARS_PER_REQUEST);
    }
  });

  it("rejects TTS responses without audio", async () => {
    stubFetch(() => jsonResponse({ audios: [] }));
    await expectAppError(synthesizeSpeech({ text: "Hello" }), "SARVAM_INVALID_RESPONSE", 502);
  });
});

describe("Sarvam Document AI", () => {
  beforeEach(() => enableSarvam());

  const extractionResult = {
    document_type: "electricity bill",
    issuer: "State Power Board",
    reference_number: "BILL-2026-0042",
    amount_due: "₹2,450.50",
    currency: "INR",
    issue_date: "2026-01-02",
    due_date: "2026-01-20",
    late_fee: 250,
    penalty_terms: "A late fee of Rs 250 applies after the due date.",
    action_required: "Pay the bill before 20 January 2026.",
    key_details: ["Consumer number 12345", "Units consumed: 210"],
    summary: "Electricity bill of Rs 2,450.50 due on 20 January 2026 with a Rs 250 late fee."
  };

  it("submits a job, polls status, fetches results and normalises fields and confidence", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url.endsWith("/doc-ai/v1/job/extract")) return jsonResponse({ job_id: "job-123", status: "queued", run_id: "run-1" });
      if (url.endsWith("/doc-ai/v1/job/job-123/status")) return jsonResponse({ status: "completed" });
      if (url.endsWith("/doc-ai/v1/job/job-123/results?format=json")) {
        return jsonResponse({
          status: "completed",
          result: extractionResult,
          annotations: {
            amount_due: { confidence: 0.92 },
            due_date: { confidence: 0.8 },
            issuer: { confidence: 0.98 }
          }
        });
      }
      return jsonResponse({ error: "unexpected url" }, 404);
    });

    const result = await extractDocumentFields({
      data: new Uint8Array([37, 80, 68, 70]),
      filename: "bill.pdf",
      mimeType: "application/pdf",
      now: () => 0
    });

    expect(result.jobId).toBe("job-123");
    expect(result.status).toBe("completed");
    expect(result.model).toBe("sarvam-vision-v1");
    expect(result.fields.documentType).toBe("electricity bill");
    expect(result.fields.issuer).toBe("State Power Board");
    expect(result.fields.referenceNumber).toBe("BILL-2026-0042");
    expect(result.fields.amountDueMajor).toBeCloseTo(2450.5, 5);
    expect(result.fields.currency).toBe("INR");
    expect(result.fields.issueDate).toBe("2026-01-02");
    expect(result.fields.dueDate).toBe("2026-01-20");
    expect(result.fields.lateFeeMajor).toBe(250);
    expect(result.fields.actionRequired).toContain("Pay the bill");
    expect(result.fields.keyDetails).toEqual(["Consumer number 12345", "Units consumed: 210"]);
    expect(result.fields.fieldConfidence).toEqual({ amount_due: 0.92, due_date: 0.8, issuer: 0.98 });
    // mean of confidences for fields with a value: (0.92 + 0.8 + 0.98) / 3 = 0.9
    expect(result.fields.overallConfidence).toBe(0.9);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [createUrl, createInit] = fetchMock.mock.calls[0];
    expect(createUrl).toBe("https://api.sarvam.ai/doc-ai/v1/job/extract");
    expect(createInit?.method).toBe("POST");
    expect(headerFrom(createInit, "api-subscription-key")).toBe("test-key");
    expect(headerFrom(createInit, "idempotency-key")).toBeTruthy();
    const form = createInit?.body as FormData;
    expect(form.get("model")).toBe("sarvam-vision-v1");
    expect(form.get("language")).toBe("en-IN");
    expect(form.get("output_format")).toBe("json");
    expect(form.get("mode")).toBe("basic");
    expect(form.get("file")).toBeTruthy();
    expect(String(form.get("schema"))).toContain("document_type");

    const [statusUrl, statusInit] = fetchMock.mock.calls[1];
    expect(statusUrl).toBe("https://api.sarvam.ai/doc-ai/v1/job/job-123/status");
    expect(statusInit?.method).toBe("GET");
  });

  it("reports a failed document job as SARVAM_API_ERROR", async () => {
    stubFetch((url) => {
      if (url.endsWith("/extract")) return jsonResponse({ job_id: "job-9", status: "queued" });
      if (url.endsWith("/status")) return jsonResponse({ status: "failed" });
      return jsonResponse({}, 404);
    });
    const error = await expectAppError(
      extractDocumentFields({ data: new Uint8Array([1]), filename: "blurred.png", now: () => 0 }),
      "SARVAM_API_ERROR",
      502
    );
    expect(error.message).toContain("failed");
  });

  it("rejects a job creation response without job_id", async () => {
    stubFetch(() => jsonResponse({ status: "queued" }));
    await expectAppError(extractDocumentFields({ data: new Uint8Array([1]), filename: "x.pdf" }), "SARVAM_INVALID_RESPONSE", 502);
  });

  it("normalises sparse extraction results to nulls and empty lists", () => {
    const fields = normalizeDocumentExtraction({});
    expect(fields).toEqual({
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
      overallConfidence: null
    });
  });
});
