import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { deliverableRequestSchema } from "@/lib/schemas";
import { generateDeliverable } from "@/lib/analysis/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(deliverableRequestSchema, await readJson(request));
  const deliverable = await generateDeliverable(user.id, id, {
    type: body.type,
    instructions: body.instructions,
    engine: body.engine
  });
  return json({ deliverable }, 201);
});
