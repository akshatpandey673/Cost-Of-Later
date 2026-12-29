import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { abandonSchema } from "@/lib/schemas";
import { abandonTask } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(abandonSchema, await readJson(request));
  const task = await abandonTask(user.id, id, body);
  return json({ task });
});
