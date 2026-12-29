import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { deliverableUpdateSchema } from "@/lib/schemas";
import { deleteDeliverable, updateDeliverable } from "@/lib/analysis/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const PATCH = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(deliverableUpdateSchema, await readJson(request));
  const deliverable = await updateDeliverable(user.id, id, body);
  return json({ deliverable });
});

export const DELETE = route<Params>(async (_request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  await deleteDeliverable(user.id, id);
  return json({ ok: true });
});
