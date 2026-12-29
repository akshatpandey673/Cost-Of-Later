import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { outcomeSchema } from "@/lib/schemas";
import { recordOutcome } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(outcomeSchema, await readJson(request));
  const task = await recordOutcome(user.id, id, body);
  return json({ task });
});
