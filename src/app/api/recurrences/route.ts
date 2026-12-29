import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { recurrenceCreateSchema } from "@/lib/schemas";
import { createRecurrence, listRecurrences, processDueRecurrences } from "@/lib/recurrences/service";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await getCurrentUser();
  const now = new Date();
  const processed = await processDueRecurrences(user.id, now);
  const recurrences = await listRecurrences(user.id);
  return json({ recurrences, processed, now: now.toISOString() });
});

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(recurrenceCreateSchema, await readJson(request));
  const result = await createRecurrence(user.id, body);
  return json(result, 201);
});
