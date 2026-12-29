import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { reminderCreateSchema } from "@/lib/schemas";
import { createReminder } from "@/lib/reminders";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(reminderCreateSchema, await readJson(request));
  const reminder = await createReminder(user.id, body, id);
  return json({ reminder }, 201);
});
