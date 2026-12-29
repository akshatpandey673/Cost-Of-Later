import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { overrideSchema } from "@/lib/schemas";
import { clearPriorityOverride, setPriorityOverride } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(overrideSchema, await readJson(request));
  const task = await setPriorityOverride(user.id, id, body);
  return json({ task });
});

export const DELETE = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const task = await clearPriorityOverride(user.id, id);
  return json({ task });
});
