export const CATEGORIES = [
  "everyday_life",
  "finance_bills",
  "health_fitness",
  "study_learning",
  "career",
  "relationships",
  "home",
  "business_professional",
  "other"
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  everyday_life: "Everyday life",
  finance_bills: "Finance & bills",
  health_fitness: "Health & fitness",
  study_learning: "Study & learning",
  career: "Career",
  relationships: "Relationships",
  home: "Home",
  business_professional: "Business & professional",
  other: "Other"
};

export const STATUSES = [
  "open",
  "in_progress",
  "blocked",
  "waiting",
  "completed",
  "partially_completed",
  "abandoned"
] as const;
export type TaskStatus = (typeof STATUSES)[number];

export const ECONOMIC_STATES = ["liability", "at_risk", "in_progress", "asset", "written_off"] as const;
export type EconomicState = (typeof ECONOMIC_STATES)[number];

export const ECONOMIC_STATE_LABELS: Record<EconomicState, string> = {
  liability: "Liability",
  at_risk: "At risk",
  in_progress: "In progress",
  asset: "Asset / completed",
  written_off: "Written off"
};

export const COMPLETION_OUTCOMES = [
  "completed",
  "partially_completed",
  "blocked",
  "rescheduled",
  "waiting",
  "abandoned"
] as const;
export type CompletionOutcome = (typeof COMPLETION_OUTCOMES)[number];

export const ENERGY_LEVELS = ["low", "medium", "high"] as const;
export type EnergyLevel = (typeof ENERGY_LEVELS)[number];

export const DELIVERABLE_TYPES = [
  "email",
  "message",
  "checklist",
  "outline",
  "assignment_structure",
  "application_draft",
  "shopping_list",
  "schedule",
  "project_plan",
  "other"
] as const;
export type DeliverableType = (typeof DELIVERABLE_TYPES)[number];

export const DELIVERABLE_TYPE_LABELS: Record<DeliverableType, string> = {
  email: "Email",
  message: "Message",
  checklist: "Checklist",
  outline: "Study outline",
  assignment_structure: "Assignment structure",
  application_draft: "Application draft",
  shopping_list: "Shopping list",
  schedule: "Schedule",
  project_plan: "Project plan",
  other: "Other"
};

export const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly", "yearly"] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const TASK_SOURCES = ["manual", "text", "voice", "document", "seed", "recurrence", "local"] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

export const OPEN_STATUSES: TaskStatus[] = ["open", "in_progress", "blocked", "waiting"];
export const CLOSED_STATUSES: TaskStatus[] = ["completed", "partially_completed", "abandoned"];

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}
