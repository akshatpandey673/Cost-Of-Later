import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { reminderCreateSchema } from "@/lib/schemas";
import { createReminder, listReminders } from "@/lib/reminders";

export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const user = await getCurrentUser();
  const sp = request.nextUrl.searchParams;
  const status = sp.get("status") ?? undefined;
  const taskId = sp.get("taskId") ?? undefined;
  const reminders = await listReminders(user.id, { status, taskId });
  return json({ reminders });
});

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(reminderCreateSchema, await readJson(request));
  const reminder = await createReminder(user.id, body);
  return json({ reminder }, 201);
});
