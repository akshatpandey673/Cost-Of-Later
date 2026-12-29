import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { taskCreateSchema } from "@/lib/schemas";
import { createTask, listTasks, type TaskListFilters } from "@/lib/tasks/service";
import { STATUSES, type TaskStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

function parseStatusFilter(raw: string | null): TaskListFilters["status"] | undefined {
  if (!raw) return undefined;
  if (raw === "open" || raw === "closed" || raw === "all") return raw;
  if ((STATUSES as readonly string[]).includes(raw)) return raw as TaskStatus;
  throw badRequest(`Invalid status filter "${raw}". Use open, closed, all, or one of: ${STATUSES.join(", ")}.`);
}

export const GET = route(async (request) => {
  const user = await getCurrentUser();
  const sp = request.nextUrl.searchParams;
  const sortRaw = sp.get("sort");
  const sort: TaskListFilters["sort"] =
    sortRaw === "deadline" || sortRaw === "created" || sortRaw === "updated" || sortRaw === "score" ? sortRaw : "score";
  const filters: TaskListFilters = {
    status: parseStatusFilter(sp.get("status")),
    category: sp.get("category") ?? undefined,
    q: sp.get("q") ?? undefined,
    sort
  };
  const result = await listTasks(user.id, filters);
  return json({ ...result, now: new Date().toISOString() });
});

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(taskCreateSchema, await readJson(request));
  const task = await createTask(user.id, body);
  return json({ task }, 201);
});
