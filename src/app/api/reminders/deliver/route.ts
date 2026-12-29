import { getCurrentUser, json, route } from "@/lib/api";
import { deliverDueReminders } from "@/lib/reminders";

export const dynamic = "force-dynamic";

export const POST = route(async () => {
  const user = await getCurrentUser();
  const delivered = await deliverDueReminders(user.id, new Date());
  return json({
    delivered: delivered.map((r) => ({
      id: r.id,
      message: r.message,
      remindAt: r.remindAt,
      taskId: r.taskId,
      type: r.type
    }))
  });
});
