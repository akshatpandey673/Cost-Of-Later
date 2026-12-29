import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { reminderUpdateSchema } from "@/lib/schemas";
import { deleteReminder, updateReminder } from "@/lib/reminders";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const PATCH = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(reminderUpdateSchema, await readJson(request));
  const reminder = await updateReminder(user.id, id, body);
  return json({ reminder });
});

export const DELETE = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  await deleteReminder(user.id, id);
  return json({ ok: true });
});
