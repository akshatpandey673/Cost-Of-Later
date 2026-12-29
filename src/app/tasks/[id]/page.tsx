import { notFound } from "next/navigation";
import { ensureDefaultUser } from "@/lib/auth";
import { getTaskDetail } from "@/lib/tasks/service";
import { getRankedTasks } from "@/lib/priority";
import { AppError } from "@/lib/errors";
import { TaskDetailClient } from "@/components/TaskDetailClient";

export const dynamic = "force-dynamic";

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await ensureDefaultUser();
  let task;
  try {
    task = await getTaskDetail(user.id, id);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
  const rankedTasks = await getRankedTasks(user.id);
  const ranked = rankedTasks.find((item) => item.taskId === task.id) ?? null;

  return <TaskDetailClient task={task} ranked={ranked} />;
}
