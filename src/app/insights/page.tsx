import Link from "next/link";
import { ensureDefaultUser } from "@/lib/auth";
import { getInsights } from "@/lib/insights/service";
import { Scribble, Sparkle, Star } from "@/components/doodles";

export const dynamic = "force-dynamic";

export default async function InsightsPage() {
  const user = await ensureDefaultUser();
  const insights = await getInsights(user.id);

  return (
    <div className="space-y-7 pb-4">
      <div>
        <h1 className="page-title relative inline-block">
          Insights
          <Scribble className="absolute -bottom-2 left-0 h-3 w-28 text-sky" />
        </h1>
        <p className="mt-3 -rotate-1 font-hand text-xl text-ink/60">patterns in what you put off</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="border-[3px] border-ink bg-lemon p-4 shadow-brutal sm:-rotate-1">
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">Waiting costs · 7 days</p>
          <p className="mt-2 font-display text-2xl leading-none">{insights.laterTax.totalFormatted}</p>
        </div>
        <div className="border-[3px] border-ink bg-sky p-4 shadow-brutal sm:rotate-1">
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">At risk right now</p>
          <p className="mt-2 font-display text-2xl leading-none">{insights.currentExposure.totalFormatted}</p>
        </div>
        <div className="border-[3px] border-ink bg-lime p-4 shadow-brutal sm:-rotate-1">
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/70">Value completed · 30 days</p>
          <p className="mt-2 font-display text-2xl leading-none">{insights.completionDividend.moneyFormatted}</p>
        </div>
      </div>

      <div className="grid items-start gap-6 md:grid-cols-2">
        <section className="relative border-[3px] border-ink bg-white p-4 shadow-brutal sm:p-5 md:-rotate-1">
          <span className="tape -top-3 left-6 -rotate-3" aria-hidden="true" />
          <h2 className="section-title">
            Maybe drop these
            <Star className="h-5 w-5 rotate-12 text-bubble" />
          </h2>
          {insights.writeOffCandidates.length === 0 ? (
            <div className="py-4 text-center">
              <Star className="mx-auto h-8 w-8 -rotate-12 text-ink/25" />
              <p className="mt-2 text-sm font-medium text-ink/60">Nothing looks worth abandoning.</p>
            </div>
          ) : (
            <ul className="divide-y-2 divide-dashed divide-ink/20">
              {insights.writeOffCandidates.map((item) => (
                <li key={item.taskId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                  <Link href={`/tasks/${item.taskId}`} className="squiggle-link text-sm">
                    {item.title}
                  </Link>
                  <span className="badge bg-coral shadow-[2px_2px_0_0_#111]">costs {item.abandonVsNowFormatted}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card relative md:rotate-1">
          <span className="tape -top-3 right-8 rotate-2" aria-hidden="true" />
          <h2 className="section-title">
            Postponed most
            <Sparkle className="h-5 w-5 -rotate-12 text-bubble" />
          </h2>
          {insights.frequentlyPostponed.length === 0 ? (
            <div className="py-4 text-center">
              <Sparkle className="mx-auto h-8 w-8 rotate-12 text-ink/25" />
              <p className="mt-2 text-sm font-medium text-ink/60">Nothing has been postponed yet.</p>
            </div>
          ) : (
            <ul className="divide-y-2 divide-dashed divide-ink/20">
              {insights.frequentlyPostponed.slice(0, 5).map((item) => (
                <li key={item.taskId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                  <Link href={`/tasks/${item.taskId}`} className="squiggle-link text-sm">
                    {item.title}
                  </Link>
                  <span className="badge bg-lemon shadow-[2px_2px_0_0_#111]">postponed {item.postponeCount}×</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
