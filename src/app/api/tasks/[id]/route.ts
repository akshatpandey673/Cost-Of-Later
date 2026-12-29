import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { taskUpdateSchema } from "@/lib/schemas";
import { deleteTask, getTaskDetail, updateTask } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const GET = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const task = await getTaskDetail(user.id, id);
  return json({ task, now: new Date().toISOString() });
});

export const PATCH = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(taskUpdateSchema, await readJson(request));
  const task = await updateTask(user.id, id, body);
  return json({ task });
});

export const DELETE = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  await deleteTask(user.id, id);
  return json({ ok: true });
});
