import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { bulkCreateSchema } from "@/lib/schemas";
import { createTasksFromDrafts } from "@/lib/tasks/service";

export const dynamic = "force-dynamic";

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(bulkCreateSchema, await readJson(request));
  const source = body.source ?? "manual";
  const tasks = await createTasksFromDrafts(user.id, body.tasks, { source });
  return json(
    {
      tasks: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        category: task.category,
        status: task.status,
        economicState: task.economicState,
        deadline: task.deadline
      }))
    },
    201
  );
});
