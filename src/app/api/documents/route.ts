import { getCurrentUser, json, route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { captureDocument } from "@/lib/capture/service";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const DOCUMENT_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp"];
const DOCUMENT_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp", "image/tiff", "image/bmp"]);

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Send the document as multipart/form-data with a 'file' field.");
  }
  const file = form.get("file") ?? form.get("document");
  if (!(file instanceof File)) throw badRequest("Upload a document (PDF or image) in the 'file' field.");
  if (file.size === 0) throw badRequest("The uploaded document is empty.");
  if (file.size > MAX_DOCUMENT_BYTES) throw badRequest("Document is too large. Keep uploads under 20 MB.");

  const lowerName = (file.name || "document.pdf").toLowerCase();
  const looksDocument = DOCUMENT_MIME.has(file.type) || DOCUMENT_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!looksDocument) {
    throw badRequest("Unsupported document type. Upload a PDF or an image (PNG, JPG, WEBP, TIFF).");
  }

  const persistRaw = form.get("persist");
  const persist = persistRaw === "true" || persistRaw === "1";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await captureDocument(user.id, {
    data: bytes,
    filename: file.name || "document.pdf",
    mimeType: file.type || undefined,
    persist
  });
  return json(result, persist ? 201 : 200);
});
