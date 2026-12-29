import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sarvamRequest } from "@/lib/sarvam/client";
import { requireService } from "@/lib/sarvam/config";

const ttsResponseSchema = z.object({
  request_id: z.string().optional(),
  audios: z.array(z.string().min(1)).min(1)
});

export interface SynthesizeSpeechInput {
  text: string;
  languageCode?: string;
  speaker?: string;
}

export interface SynthesizedSpeech {
  audios: string[];
  mimeType: "audio/wav";
  languageCode: string;
  speaker: string;
  model: string;
  chunks: number;
}

export const TTS_MAX_CHARS_PER_REQUEST = 2400;

/** Splits long text on sentence/word boundaries so each chunk fits Bulbul's 2,500 character limit. */
export function splitTextForTts(text: string, maxChars: number = TTS_MAX_CHARS_PER_REQUEST): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [clean];
  let current = "";
  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) continue;
    if (s.length > maxChars) {
      pushCurrent();
      let rest = s;
      while (rest.length > maxChars) {
        let cut = rest.lastIndexOf(" ", maxChars);
        if (cut < maxChars * 0.5) cut = maxChars;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) current = rest;
      continue;
    }
    if ((current + " " + s).trim().length > maxChars) {
      pushCurrent();
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  pushCurrent();
  return chunks;
}

/**
 * Bulbul v4 Flash text-to-speech REST API: POST /text-to-speech.
 * Returns base64 WAV audio. Long text is split into sequential requests.
 */
export async function synthesizeSpeech(input: SynthesizeSpeechInput): Promise<SynthesizedSpeech> {
  const config = requireService("tts");
  const chunks = splitTextForTts(input.text);
  if (chunks.length === 0) {
    throw new AppError(400, "BAD_REQUEST", "Text to speak is empty.");
  }
  if (chunks.length > 4) {
    throw new AppError(400, "BAD_REQUEST", "Text is too long to speak in one go. Keep spoken text under about 9,000 characters.");
  }
  const languageCode = input.languageCode || config.ttsLanguage;
  const speaker = input.speaker || config.ttsSpeaker;
  const audios: string[] = [];

  for (const chunk of chunks) {
    const raw = await sarvamRequest({
      service: "tts",
      path: "/text-to-speech",
      method: "POST",
      body: {
        text: chunk,
        language_code: languageCode,
        model: config.ttsModel,
        speaker,
        output_audio_codec: "wav",
        speech_sample_rate: 22050,
        enable_preprocessing: true
      }
    });
    const parsed = ttsResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Bulbul returned a text-to-speech response without base64 audio.", {
        details: parsed.error.issues.slice(0, 5)
      });
    }
    audios.push(parsed.data.audios[0]);
  }

  return {
    audios,
    mimeType: "audio/wav",
    languageCode,
    speaker,
    model: config.ttsModel,
    chunks: chunks.length
  };
}
