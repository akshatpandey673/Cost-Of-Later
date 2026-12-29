import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { simulateDelay } from "@/lib/economics/engine";
import { delaySimulationSchema } from "@/lib/schemas";
import { getTaskDetail } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(delaySimulationSchema, await readJson(request));
  const now = new Date();
  const task = await getTaskDetail(user.id, id, now);
  const simulation = simulateDelay(task.valuationInput, body.delayDays, { now, deadline: task.deadline });
  return json({
    taskId: task.id,
    title: task.title,
    delayDays: body.delayDays,
    simulation,
    now: now.toISOString()
  });
});
