import { getCurrentUser, json, route, type RouteContext } from "@/lib/api";
import { reopenTask } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const task = await reopenTask(user.id, id);
  return json({ task });
});
