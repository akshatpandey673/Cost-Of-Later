import { getCurrentUser, json, route } from "@/lib/api";
import { getRankedTasksWithRecords } from "@/lib/priority";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await getCurrentUser();
  const now = new Date();
  const { ranked, rowsById } = await getRankedTasksWithRecords(user.id, now);
  const tasks = ranked.map((item) => {
    const row = rowsById.get(item.taskId);
    return {
      ...item,
      description: row?.description ?? "",
      economicState: row?.economicState ?? null,
      aiSummary: row?.aiSummary ?? null,
      isIllustrative: row?.isIllustrative ?? false
    };
  });
  return json({ now: now.toISOString(), count: tasks.length, tasks });
});
