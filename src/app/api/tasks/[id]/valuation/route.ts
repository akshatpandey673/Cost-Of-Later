import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { valuationPatchSchema } from "@/lib/schemas";
import { getTaskDetail, updateValuation } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const GET = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const task = await getTaskDetail(user.id, id);
  return json({
    taskId: task.id,
    currentValuation: task.currentValuation,
    valuationInput: task.valuationInput,
    assumptions: task.assumptionsList,
    derived: task.derived,
    history: task.valuations,
    now: new Date().toISOString()
  });
});

export const PUT = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(valuationPatchSchema, await readJson(request));
  const task = await updateValuation(user.id, id, body);
  return json({ task });
});
