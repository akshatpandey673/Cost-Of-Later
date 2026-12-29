import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { planRequestSchema } from "@/lib/schemas";
import { generatePlan } from "@/lib/analysis/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(planRequestSchema, await readJson(request));
  const plan = await generatePlan(user.id, id, { engine: body.engine });
  return json({ plan });
});
