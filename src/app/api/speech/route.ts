import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { speechRequestSchema } from "@/lib/schemas";
import { synthesizeSpeech } from "@/lib/sarvam/tts";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(speechRequestSchema, await readJson(request));
  const settings = await getSettings(user.id);
  const speech = await synthesizeSpeech({
    text: body.text,
    languageCode: body.languageCode ?? settings.ttsLanguageCode,
    speaker: settings.ttsSpeaker ?? undefined
  });
  return json({
    audios: speech.audios,
    mimeType: speech.mimeType,
    languageCode: speech.languageCode,
    speaker: speech.speaker,
    model: speech.model,
    chunks: speech.chunks
  });
});
