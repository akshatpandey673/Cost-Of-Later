import { getCurrentUser, json, route } from "@/lib/api";
import { getInsights } from "@/lib/insights/service";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await getCurrentUser();
  const insights = await getInsights(user.id, new Date());
  return json({ insights });
});
