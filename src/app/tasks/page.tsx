import Link from "next/link";
import { ensureDefaultUser } from "@/lib/auth";
import { listTasks, type TaskListFilters } from "@/lib/tasks/service";
import { getSettings } from "@/lib/settings";
import { TaskCreateForm } from "@/components/TaskCreateForm";
import { DeadlineText, ScoreBadge, categoryLabel, statusClass, statusLabel } from "@/components/labels";
import { Scribble, Star } from "@/components/doodles";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function TasksPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const statusRaw = first(sp.status);
  const q = first(sp.q);
  const status = statusRaw === "closed" || statusRaw === "all" ? statusRaw : "open";
  const filters: TaskListFilters = { status, q: q || undefined, sort: "score" };
  const user = await ensureDefaultUser();
  const [{ items, counts }] = await Promise.all([listTasks(user.id, filters), getSettings(user.id)]);

  const tabs: { key: string; label: string; count: number }[] = [
    { key: "open", label: "Open", count: counts.active ?? 0 },
    { key: "closed", label: "Done", count: (counts.completed ?? 0) + (counts.partially_completed ?? 0) + (counts.abandoned ?? 0) },
    { key: "all", label: "All", count: counts.total ?? 0 }
  ];

  return (
    <div className="space-y-8 pb-4">
      <div>
        <h1 className="page-title relative inline-block">
          All tasks
          <Scribble className="absolute -bottom-2 left-0 h-3 w-24 text-lemon" />
        </h1>
        <p className="mt-3 -rotate-1 font-hand text-xl text-ink/60">everything you&apos;re carrying</p>
      </div>

      <section className="card relative">
        <span className="tape -top-3 right-10 rotate-2" aria-hidden="true" />
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <h2 className="section-title mb-0">Add a task</h2>
          <span className="font-hand text-lg leading-none text-ink/60">talk or type</span>
        </div>
        <TaskCreateForm compact />
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={`/tasks?status=${tab.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              className={`border-[3px] border-ink px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wide transition-all duration-100 ${
                status === tab.key
                  ? "translate-x-[2px] translate-y-[2px] bg-ink text-paper shadow-none"
                  : "bg-white shadow-brutal-sm hover:-translate-y-0.5 hover:bg-lemon hover:shadow-brutal"
              }`}
            >
              {tab.label} ({tab.count})
            </Link>
          ))}

          <form method="get" className="ml-auto flex min-w-[220px] flex-1 gap-2 sm:flex-none">
            <input type="hidden" name="status" value={status} />
            <input name="q" defaultValue={q ?? ""} className="field-input min-w-0 flex-1 sm:w-44 sm:flex-none" placeholder="Search tasks" aria-label="Search tasks" />
            <button type="submit" className="btn-secondary shrink-0 px-3 py-2 text-xs">
              Find
            </button>
          </form>
        </div>

        {items.length === 0 ? (
          <div className="border-[3px] border-dashed border-ink bg-white/80 p-8 text-center shadow-brutal-sm">
            <Star className="mx-auto h-10 w-10 -rotate-6 text-bubble" />
            <p className="mt-2 font-display text-lg uppercase">Nothing here</p>
            <p className="mt-1 text-sm font-medium text-ink/60">
              {q ? "No task matches that search." : "Add a task above and get it off your mind."}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <li key={item.id}>
                <Link href={`/tasks/${item.id}`} className="task-row-link flex items-center gap-3">
                  <span className={`h-9 w-2.5 shrink-0 border-2 border-ink ${statusClass(item.status)}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold leading-tight">{item.title}</span>
                      <span className={`badge ${statusClass(item.status)}`}>{statusLabel(item.status)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink/60">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wide">{categoryLabel(item.category)}</span>
                      <DeadlineText value={item.deadline} />
                    </div>
                  </div>
                  {item.metrics ? <ScoreBadge score={item.metrics.score} /> : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
