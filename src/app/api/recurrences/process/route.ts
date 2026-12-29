import { getCurrentUser, json, route } from "@/lib/api";
import { processDueRecurrences } from "@/lib/recurrences/service";

export const dynamic = "force-dynamic";

export const POST = route(async () => {
  const user = await getCurrentUser();
  const result = await processDueRecurrences(user.id, new Date());
  return json(result);
});
