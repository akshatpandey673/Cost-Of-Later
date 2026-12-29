import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sarvamRequest } from "@/lib/sarvam/client";
import { requireService } from "@/lib/sarvam/config";

const transcriptionResponseSchema = z.object({
  request_id: z.string().optional(),
  transcript: z.string(),
  language_code: z.string().nullable().optional(),
  language_probability: z.number().nullable().optional()
});

export type SpeechMode = "transcribe" | "translate" | "verbatim" | "translit" | "codemix";

export interface TranscribeInput {
  data: Uint8Array;
  filename: string;
  mimeType?: string;
}

export interface TranscriptionResult {
  transcript: string;
  languageCode: string | null;
  languageProbability: number | null;
  model: string;
}

/**
 * Saaras v4 speech-to-text REST API: POST /speech-to-text (multipart/form-data).
 * REST accepts clips up to 30 seconds. Language is auto-detected so Hindi,
 * English and Hinglish are all supported. Use mode "translate" to get English
 * text from Hindi/Hinglish speech.
 */
export async function transcribeAudio(input: TranscribeInput, mode: SpeechMode = "transcribe"): Promise<TranscriptionResult> {
  const config = requireService("speech");
  if (!input.data || input.data.byteLength === 0) {
    throw new AppError(400, "BAD_REQUEST", "Audio file is empty.");
  }
  const form = new FormData();
  const bytes = new Uint8Array(input.data);
  const blob = new Blob([bytes], { type: input.mimeType || "application/octet-stream" });
  form.append("file", blob, input.filename || "audio.webm");
  form.append("model", config.speechModel);
  form.append("mode", mode);

  const raw = await sarvamRequest({ service: "speech", path: "/speech-to-text", method: "POST", body: form });
  const parsed = transcriptionResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Saaras returned a transcription response without a transcript field.", {
      details: parsed.error.issues.slice(0, 5)
    });
  }
  const transcript = parsed.data.transcript.trim();
  if (!transcript) {
    throw new AppError(422, "SARVAM_INVALID_RESPONSE", "Saaras returned an empty transcript. Check that the recording contains clear speech and is 30 seconds or shorter.");
  }
  return {
    transcript,
    languageCode: parsed.data.language_code ?? null,
    languageProbability: parsed.data.language_probability ?? null,
    model: config.speechModel
  };
}
