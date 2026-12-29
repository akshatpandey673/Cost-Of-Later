import { CATEGORY_LABELS, ECONOMIC_STATE_LABELS, type Category, type EconomicState } from "@/lib/types";
import { formatDate } from "@/lib/dates";

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  waiting: "Waiting",
  completed: "Done",
  partially_completed: "Partly done",
  abandoned: "Dropped"
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category as Category] ?? category;
}

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function economicStateLabel(state: string): string {
  return ECONOMIC_STATE_LABELS[state as EconomicState] ?? state;
}

export function statusClass(status: string): string {
  switch (status) {
    case "open":
      return "bg-white";
    case "in_progress":
      return "bg-sky";
    case "blocked":
      return "bg-tangerine";
    case "waiting":
      return "bg-lemon";
    case "completed":
      return "bg-lime";
    case "partially_completed":
      return "bg-[#8EF0C8]";
    case "abandoned":
      return "bg-ink/20";
    default:
      return "bg-white";
  }
}

export function stateClass(state: string): string {
  switch (state) {
    case "liability":
      return "bg-lemon";
    case "at_risk":
      return "bg-coral";
    case "in_progress":
      return "bg-sky";
    case "asset":
      return "bg-lime";
    case "written_off":
      return "bg-ink/20";
    default:
      return "bg-white";
  }
}

export function scoreClass(score: number | null | undefined): string {
  if (score === null || score === undefined) return "bg-white";
  if (score >= 70) return "bg-coral";
  if (score >= 45) return "bg-lemon";
  if (score >= 25) return "bg-sky";
  return "bg-white";
}

export function DeadlineText({ value }: { value: Date | string | null | undefined }) {
  if (!value) return <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/40">no deadline</span>;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/40">no deadline</span>;
  const now = Date.now();
  const diffDays = Math.ceil((date.getTime() - now) / (24 * 60 * 60 * 1000));
  const overdue = date.getTime() < now;
  if (overdue) {
    return (
      <span className="badge bg-coral">
        {formatDate(date)} · overdue
      </span>
    );
  }
  if (diffDays <= 3) {
    return (
      <span className="badge bg-lemon">
        {formatDate(date)} · {diffDays}d left
      </span>
    );
  }
  return <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-ink/60">{formatDate(date)}</span>;
}

export function ScoreBadge({ score }: { score: number | null | undefined }) {
  return (
    <span className={`badge -rotate-2 text-xs shadow-[2px_2px_0_0_#111] ${scoreClass(score)}`}>
      {score === null || score === undefined ? "—" : score.toFixed(0)}
    </span>
  );
}
