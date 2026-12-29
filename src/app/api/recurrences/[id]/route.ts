import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { recurrenceUpdateSchema } from "@/lib/schemas";
import { deleteRecurrence, getRecurrence, updateRecurrence } from "@/lib/recurrences/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const GET = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const recurrence = await getRecurrence(user.id, id);
  return json({ recurrence });
});

export const PATCH = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(recurrenceUpdateSchema, await readJson(request));
  const recurrence = await updateRecurrence(user.id, id, body);
  return json({ recurrence });
});

export const DELETE = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  await deleteRecurrence(user.id, id);
  return json({ ok: true });
});
