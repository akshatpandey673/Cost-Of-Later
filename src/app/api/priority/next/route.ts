import { getCurrentUser, json, route } from "@/lib/api";
import { getBestNextTask } from "@/lib/priority";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await getCurrentUser();
  const now = new Date();
  const task = await getBestNextTask(user.id, now);
  return json({ task, now: now.toISOString() });
});
