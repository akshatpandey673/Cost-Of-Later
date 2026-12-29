import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { captureTextSchema } from "@/lib/schemas";
import { captureText } from "@/lib/capture/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(captureTextSchema, await readJson(request));
  const result = await captureText(user.id, { text: body.text, persist: body.persist });
  return json(result, result.persist ? 201 : 200);
});
