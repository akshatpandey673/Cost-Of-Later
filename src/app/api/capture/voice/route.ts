import { getCurrentUser, json, route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { captureVoice } from "@/lib/capture/service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const AUDIO_EXTENSIONS = [".webm", ".wav", ".mp3", ".m4a", ".ogg", ".mp4", ".mpeg", ".mpga", ".flac", ".aac"];

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Send the recording as multipart/form-data with a 'file' field.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Upload an audio recording in the 'file' field.");
  if (file.size === 0) throw badRequest("The uploaded audio file is empty.");
  if (file.size > MAX_AUDIO_BYTES) throw badRequest("Audio file is too large. Keep recordings under 15 MB (about 30 seconds).");

  const lowerName = (file.name || "audio.webm").toLowerCase();
  const looksAudio = file.type.startsWith("audio/") || file.type === "video/webm" || AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!looksAudio) {
    throw badRequest("Unsupported file type. Upload an audio recording such as WebM, WAV, MP3 or M4A.");
  }

  const persistRaw = form.get("persist");
  const persist = persistRaw === "true" || persistRaw === "1";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await captureVoice(user.id, {
    data: bytes,
    filename: file.name || "audio.webm",
    mimeType: file.type || undefined,
    persist
  });
  return json(result, persist ? 201 : 200);
});
