import { getCurrentUser, json, parseBody, readJson, route, type RouteContext } from "@/lib/api";
import { manualEvidenceSchema } from "@/lib/schemas";
import { addManualEvidence } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

type Params = { id: string };

export const POST = route<Params>(async (request, context: RouteContext<Params>) => {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const body = parseBody(manualEvidenceSchema, await readJson(request));
  const task = await addManualEvidence(user.id, id, body);
  return json({ task }, 201);
});
