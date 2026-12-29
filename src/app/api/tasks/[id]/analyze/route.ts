import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { analysisRequestSchema } from "@/lib/schemas";
import { analyzeTask } from "@/lib/analysis/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(analysisRequestSchema, await readJson(request));
  const analysis = await analyzeTask(user.id, id, body);
  return json({ analysis });
});
