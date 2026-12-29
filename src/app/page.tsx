import Link from "next/link";
import { ensureDefaultUser } from "@/lib/auth";
import { getRankedTasksWithRecords } from "@/lib/priority";
import { getLedger } from "@/lib/economics/ledger";
import { deliverDueReminders } from "@/lib/reminders";
import { formatMoney } from "@/lib/money";
import { TaskCreateForm } from "@/components/TaskCreateForm";
import { DeadlineText, ScoreBadge } from "@/components/labels";
import { Scribble, Sparkle, Star } from "@/components/doodles";

export const dynamic = "force-dynamic";

const RANK_COLORS = ["bg-lemon", "bg-sky", "bg-bubble", "bg-lime", "bg-tangerine"];

export default async function DashboardPage() {
  const user = await ensureDefaultUser();
  const now = new Date();
  const { ranked, rowsById } = await getRankedTasksWithRecords(user.id, now);
  const ledger = await getLedger(user.id, now);
  await deliverDueReminders(user.id, now);

  const top = ranked.slice(0, 5).map((item) => ({ item, row: rowsById.get(item.taskId) }));
  const hour = now.getUTCHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-8 pb-4">
      <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
        <div>
          <p className="flex flex-wrap items-center gap-2 font-hand text-2xl text-ink/80">
            <span className="-rotate-2">{greeting}, {user.name}</span>
            <Sparkle className="h-5 w-5 rotate-12 text-bubble" />
          </p>
          <h1 className="page-title mt-2">
            Stop waiting.
            <br />
            Start{" "}
            <span className="relative inline-block">
              doing.
              <Scribble className="absolute -bottom-1.5 left-0 h-3 w-full text-bubble" />
            </span>
          </h1>
        </div>

        <div className="flex flex-wrap gap-4 sm:gap-5 lg:justify-end">
          <div className="flex min-w-[136px] -rotate-2 flex-col border-[3px] border-ink bg-sky p-3 shadow-brutal">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">Open tasks</span>
            <span className="mt-1 font-display text-3xl leading-none">{ledger.counts.open}</span>
          </div>
          <div className="flex min-w-[180px] rotate-1 flex-col border-[3px] border-ink bg-coral p-3 shadow-brutal">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">Waiting costs · 7 days</span>
            <span className="mt-1 font-display text-2xl leading-none">{formatMoney(ledger.laterTax.totalMinor, ledger.currency)}</span>
          </div>
        </div>
      </section>

      <div className="grid items-start gap-7 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="card relative">
          <span className="tape -top-3 left-8 -rotate-2" aria-hidden="true" />
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <h2 className="section-title mb-0">Brain dump</h2>
            <span className="font-hand text-lg leading-none text-ink/60">type it or say it</span>
          </div>
          <TaskCreateForm compact />
        </section>

        <section aria-labelledby="next-up-heading">
          <div className="mb-4 flex items-end justify-between gap-2">
            <h2 id="next-up-heading" className="font-display text-lg uppercase leading-none tracking-tight">
              Next up
            </h2>
            {top.length > 0 && (
              <Link href="/tasks" className="btn-ghost">
                all tasks →
              </Link>
            )}
          </div>

          {top.length === 0 ? (
            <div className="border-[3px] border-dashed border-ink bg-white/80 p-6 text-center shadow-brutal-sm">
              <Star className="mx-auto h-10 w-10 rotate-6 text-bubble" />
              <p className="mt-2 font-display text-lg uppercase">All clear</p>
              <p className="mx-auto mt-1 max-w-xs text-sm font-medium text-ink/60">
                Nothing open right now. Add something on the left and it will show up here.
              </p>
            </div>
          ) : (
            <ol className="space-y-3">
              {top.map(({ item, row }, index) => (
                <li key={item.taskId}>
                  <Link href={`/tasks/${item.taskId}`} className="task-row-link flex items-center gap-3">
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center border-[3px] border-ink font-display text-lg shadow-brutal-sm ${
                        RANK_COLORS[index % RANK_COLORS.length]
                      } ${index % 2 === 0 ? "-rotate-3" : "rotate-2"}`}
                    >
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-bold leading-tight">{item.title}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink/60">
                        <DeadlineText value={row?.deadline ?? null} />
                        {item.estimatedMinutes !== null && (
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wide">{item.estimatedMinutes} min</span>
                        )}
                      </div>
                    </div>
                    <ScoreBadge score={item.score} />
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
