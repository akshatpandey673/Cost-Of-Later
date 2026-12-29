import type { DeliverableType } from "@/lib/types";
import type { PlanStep } from "@/lib/sarvam/schemas";

export interface LocalPlanInput {
  title: string;
  description?: string;
  category?: string;
  estimatedMinutes?: number | null;
  deadline?: Date | string | null;
}

export interface GeneratedLocalPlan {
  summary: string;
  firstAction: string;
  steps: PlanStep[];
  totalMinutes: number;
  source: "local";
}

type PlanKind =
  | "bill"
  | "cleaning"
  | "home_repair"
  | "assignment"
  | "study"
  | "client"
  | "career"
  | "relationship"
  | "health"
  | "business"
  | "generic";

const KEYWORDS: { kind: PlanKind; words: string[] }[] = [
  { kind: "bill", words: ["bill", "pay", "payment", "invoice", "renewal", "renew", "fee", "tax", "subscription", "premium", "emi", "electricity", "water", "gas", "rent"] },
  { kind: "cleaning", words: ["clean", "cleaning", "tidy", "declutter", "laundry", "dishes", "organize", "organise", "vacuum", "mop", "sweep", "wardrobe", "fridge"] },
  { kind: "home_repair", words: ["repair", "fix", "plumber", "electrician", "maintenance", "leak", "paint", "install", "service the"] },
  { kind: "assignment", words: ["assignment", "homework", "project report", "dbms", "submission", "submit", "lab report", "thesis", "paper", "essay", "presentation"] },
  { kind: "study", words: ["study", "revise", "revision", "exam", "read", "course", "learn", "practice", "prepare for", "syllabus", "notes"] },
  { kind: "client", words: ["follow up", "follow-up", "followup", "client", "lead", "prospect", "customer", "proposal", "quote", "check in with"] },
  { kind: "career", words: ["job", "apply", "application", "resume", "cv", "interview", "portfolio", "linkedin", "career", "internship", "role"] },
  { kind: "relationship", words: ["call", "mom", "mother", "dad", "father", "parents", "family", "friend", "partner", "birthday", "anniversary", "visit", "catch up"] },
  { kind: "health", words: ["exercise", "workout", "gym", "run", "walk", "yoga", "doctor", "medicine", "dentist", "sleep", "diet", "health", "checkup"] },
  { kind: "business", words: ["business", "startup", "launch", "validate", "mvp", "pitch", "landing page", "website", "marketing", "sales", "revenue", "vendor"] },
  { kind: "cleaning", words: ["room", "kitchen", "closet", "desk", "house"] }
];

export function classifyPlanKind(input: LocalPlanInput): PlanKind {
  const text = `${input.title} ${input.description ?? ""}`.toLowerCase();
  for (const entry of KEYWORDS) {
    if (entry.words.some((word) => text.includes(word))) {
      // A client invoice follow-up is a client task, not a bill payment.
      if (entry.kind === "bill" && /(client|follow.?up|customer|lead)/.test(text)) return "client";
      return entry.kind;
    }
  }
  const category = input.category ?? "other";
  if (category === "finance_bills") return "bill";
  if (category === "home") return "cleaning";
  if (category === "study_learning") return "study";
  if (category === "career") return "career";
  if (category === "relationships") return "relationship";
  if (category === "health_fitness") return "health";
  if (category === "business_professional") return "business";
  if (category === "everyday_life") return "generic";
  return "generic";
}

interface RawStep {
  title: string;
  detail: string;
  minutes: number;
}

function basePlan(kind: PlanKind, input: LocalPlanInput): { summary: string; steps: RawStep[] } {
  const shortTitle = input.title.length > 80 ? `${input.title.slice(0, 77)}...` : input.title;
  switch (kind) {
    case "bill":
      return {
        summary: `A short financial admin sequence to settle "${shortTitle}" before any late fee or service interruption.`,
        steps: [
          { title: "Open the bill and confirm the amount", detail: "Find the bill or notice. Note the exact amount due, due date and reference number.", minutes: 3 },
          { title: "Check the deadline and payment details", detail: "Confirm whether any late fee applies and which payment method (UPI, bank transfer, card, cash) is accepted.", minutes: 3 },
          { title: "Make the payment", detail: "Pay the bill using your preferred method. Do not share OTPs or card PINs with anyone.", minutes: 5 },
          { title: "Save the receipt as evidence", detail: "Download or photograph the receipt and attach it to this task as evidence.", minutes: 2 },
          { title: "Set up a reminder or recurrence", detail: "If this bill repeats every month, create a recurring task so the next due date is visible early.", minutes: 2 }
        ]
      };
    case "cleaning":
      return {
        summary: `A 15-minute reset for "${shortTitle}". Work in one pass; stop when the timer ends.`,
        steps: [
          { title: "Clear the obvious clutter (3 min)", detail: "Pick up items that are out of place and put each one back where it belongs, or in one 'to sort' pile.", minutes: 3 },
          { title: "Wipe surfaces (4 min)", detail: "Clear the main surfaces (desk, table, counter) and wipe them with a cloth.", minutes: 4 },
          { title: "Handle the floor (4 min)", detail: "Sweep, vacuum or fold/straighten the largest visible area.", minutes: 4 },
          { title: "Finish one small detail (4 min)", detail: "Choose one finishing touch: bin, dishes, bed, or the 'to sort' pile. Then stop.", minutes: 4 }
        ]
      };
    case "home_repair":
      return {
        summary: `Diagnose first, then arrange or complete the repair for "${shortTitle}" without extra trips.`,
        steps: [
          { title: "Photograph the problem", detail: "Take a clear photo and note when it started and what you have already tried.", minutes: 5 },
          { title: "Identify what is needed", detail: "Work out whether this needs a professional, a spare part, or a simple fix you can do yourself.", minutes: 10 },
          { title: "Book or buy", detail: "Call the service person or order the part. Note the cost, date and time.", minutes: 10 },
          { title: "Confirm and follow up", detail: "Put the appointment or delivery date on your calendar and follow up if it does not happen.", minutes: 5 }
        ]
      };
    case "assignment":
      return {
        summary: `Break "${shortTitle}" into a clear structure, draft the first section, then finish before the deadline.`,
        steps: [
          { title: "Re-read the brief and list requirements", detail: "Write the question, required sections, word/page limit, format and submission method in your own words.", minutes: 10 },
          { title: "Build a skeleton outline", detail: "List section headings and 2-3 bullet points under each. Mark the sources you still need.", minutes: 15 },
          { title: "Draft the first substantial section", detail: "Start with the section you understand best. Write rough notes first; do not edit while drafting.", minutes: 30 },
          { title: "Complete the remaining sections", detail: "Write the rest of the sections using the outline. Keep quotes and citations as you go.", minutes: 35 },
          { title: "Revise against the brief", detail: "Check every requirement, fix flow and formatting, and proofread once.", minutes: 20 },
          { title: "Submit and save proof", detail: "Submit through the required channel, save the confirmation screenshot or receipt as evidence.", minutes: 10 }
        ]
      };
    case "study":
      return {
        summary: `An active-recall study block for "${shortTitle}" rather than passive re-reading.`,
        steps: [
          { title: "Write the exact scope", detail: "List the chapters, topics or questions you will cover in this session. Keep it to what fits the available time.", minutes: 5 },
          { title: "Skim and map", detail: "Skim headings and summaries, then write 5-8 questions you should be able to answer.", minutes: 10 },
          { title: "Study in focused blocks", detail: "Work in 25-minute blocks with a short break. After each block, close the book and write what you remember.", minutes: 40 },
          { title: "Test yourself", detail: "Answer the questions from memory, then check and mark what was wrong.", minutes: 15 },
          { title: "Schedule the next review", detail: "Note the two or three things to revisit tomorrow and add a short follow-up task.", minutes: 5 }
        ]
      };
    case "client":
      return {
        summary: `A ready-to-edit follow-up sequence for "${shortTitle}". Personalise the bracketed parts before sending.`,
        steps: [
          { title: "Read the last conversation", detail: "Check what was last promised, by whom, and the client's main concern.", minutes: 5 },
          { title: "Send a short, specific follow-up", detail: "Use the draft email deliverable: reference the last conversation, restate the next step, and ask one clear question.", minutes: 8 },
          { title: "Give a gentle deadline", detail: "Offer a concrete next step and time, for example a 15-minute call this week.", minutes: 2 },
          { title: "Log the follow-up and set the next date", detail: "Record when you sent it and schedule a second touch 3-5 working days later if there is no reply.", minutes: 5 }
        ]
      };
    case "career":
      return {
        summary: `A complete application pass for "${shortTitle}". Prepare once, apply, then log it for follow-up.`,
        steps: [
          { title: "Check eligibility and deadlines", detail: "Confirm the role requirements, application deadline, and exactly what documents are required.", minutes: 10 },
          { title: "Update your resume for this role", detail: "Move the most relevant experience to the top and mirror the role's key words honestly.", minutes: 25 },
          { title: "Write a short tailored cover note", detail: "Use the application draft deliverable: who you are, why this role, one relevant example, and a clear closing line.", minutes: 20 },
          { title: "Apply and upload documents", detail: "Fill the application form, upload the right file versions, and check for typos.", minutes: 15 },
          { title: "Save proof and follow-up date", detail: "Save the confirmation email, add the role to your tracker, and set a follow-up date 5-7 days later.", minutes: 5 }
        ]
      };
    case "relationship":
      return {
        summary: `A simple, genuine plan for "${shortTitle}" with no financial value assumed. The value is the relationship itself.`,
        steps: [
          { title: "Pick a calm time", detail: "Choose a time when both of you are likely to be free and not rushed.", minutes: 2 },
          { title: "Start with the opener", detail: "Use the message opener deliverable or a simple: 'I was thinking about you and wanted to hear how you are doing.'", minutes: 3 },
          { title: "Call or meet", detail: "Listen more than you talk. Ask one follow-up question about something they care about.", minutes: 20 },
          { title: "Note one thing to follow up on", detail: "Write down something they mentioned so you can ask about it next time.", minutes: 5 }
        ]
      };
    case "health":
      return {
        summary: `A low-friction start for "${shortTitle}". Consistency matters more than intensity today.`,
        steps: [
          { title: "Prepare what you need", detail: "Clothes, shoes, water, medicine or appointment details: put them ready now.", minutes: 3 },
          { title: "Do a 5-minute warm-up", detail: "Start with movement you can do easily. The goal is only to begin.", minutes: 5 },
          { title: "Complete the main session or call", detail: "Follow your planned routine or attend the appointment. Stop if you feel unwell and seek advice if needed.", minutes: 25 },
          { title: "Log it and plan the next one", detail: "Record what you did, how it felt, and schedule the next session.", minutes: 5 }
        ]
      };
    case "business":
      return {
        summary: `A concrete validation step for "${shortTitle}" that produces evidence instead of more planning.`,
        steps: [
          { title: "Write the riskiest assumption", detail: "Finish this sentence: 'This only works if ...'. Pick the single assumption you are least sure about.", minutes: 10 },
          { title: "Design the smallest test", detail: "Decide what you will show or ask, to whom, and what result would count as a signal.", minutes: 15 },
          { title: "Run the experiment", detail: "Talk to 3-5 potential users or clients, or publish the simple test page. Record what they actually say or do.", minutes: 40 },
          { title: "Review the evidence", detail: "Write what supported the idea, what contradicted it, and one decision: continue, change or stop.", minutes: 15 },
          { title: "Choose the next step", detail: "If the signal is positive, define the next experiment. If not, write off or re-scope without guilt.", minutes: 10 }
        ]
      };
    default:
      return {
        summary: `A simple do-get-done sequence for "${shortTitle}".`,
        steps: [
          { title: "Define what 'done' looks like", detail: "Write one sentence describing the finished result.", minutes: 3 },
          { title: "Gather what you need", detail: "Collect the details, documents, tools or contact information required.", minutes: 7 },
          { title: "Do the main work", detail: "Set a timer and work on the task itself. Ignore nice-to-haves until the core is done.", minutes: 20 },
          { title: "Check and record the outcome", detail: "Confirm it is done, save any proof, and mark the outcome in LATER.", minutes: 5 }
        ]
      };
  }
}

function scaleSteps(steps: RawStep[], targetMinutes: number | null | undefined): PlanStep[] {
  const baseTotal = steps.reduce((sum, s) => sum + s.minutes, 0);
  let factor = 1;
  if (targetMinutes && targetMinutes > 0 && baseTotal > 0) {
    factor = targetMinutes / baseTotal;
  }
  const scaled: PlanStep[] = steps.map((step) => ({
    title: step.title.replace(/\s*\(\d+\s*min\)$/i, ""),
    detail: step.detail,
    minutes: Math.max(1, Math.round(step.minutes * factor))
  }));
  // Put the rounding remainder on the largest step so the total matches the user's estimate.
  if (targetMinutes && targetMinutes > 0 && scaled.length > 0) {
    const diff = targetMinutes - scaled.reduce((sum, s) => sum + s.minutes, 0);
    if (diff !== 0) {
      let largest = 0;
      for (let i = 1; i < scaled.length; i += 1) if (scaled[i].minutes > scaled[largest].minutes) largest = i;
      scaled[largest].minutes = Math.max(1, scaled[largest].minutes + diff);
    }
  }
  return scaled;
}

export function localActionPlan(input: LocalPlanInput): GeneratedLocalPlan {
  const kind = classifyPlanKind(input);
  const base = basePlan(kind, input);
  const steps = scaleSteps(base.steps, input.estimatedMinutes);
  const totalMinutes = steps.reduce((sum, step) => sum + step.minutes, 0);
  const first = steps[0];
  return {
    summary: base.summary,
    firstAction: `${first.title}: ${first.detail}`,
    steps,
    totalMinutes,
    source: "local"
  };
}

/** A very small next action that can fit in a 10-minute window. */
export function localFirstAction(input: LocalPlanInput): { action: string; minutes: number } {
  const plan = localActionPlan({ ...input, estimatedMinutes: null });
  const first = plan.steps[0] ?? { title: "Write the next physical action", detail: "Open the task and note the very next step.", minutes: 5 };
  return { action: `${first.title}. ${first.detail}`, minutes: Math.min(10, first.minutes) };
}

export function tenMinuteSteps(input: LocalPlanInput): { title: string; detail: string; minutes: number }[] {
  const plan = localActionPlan({ ...input, estimatedMinutes: null });
  const result: { title: string; detail: string; minutes: number }[] = [];
  let used = 0;
  for (const step of plan.steps) {
    if (used >= 10) break;
    result.push({ title: step.title, detail: step.detail, minutes: Math.min(step.minutes, 10 - used) });
    used += step.minutes;
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Local deliverable templates                                                */
/* -------------------------------------------------------------------------- */

export interface LocalDeliverableInput {
  type: DeliverableType;
  taskTitle: string;
  taskDescription?: string;
  category?: string;
  deadline?: Date | string | null;
  instructions?: string;
}

function detailLine(input: LocalDeliverableInput): string {
  const desc = (input.taskDescription ?? "").trim();
  return desc ? `\nContext from your task notes: ${desc}\n` : "";
}

export function localDeliverableTemplate(input: LocalDeliverableInput): { title: string; content: string } {
  const title = input.taskTitle;
  const plan = localActionPlan({ title, description: input.taskDescription, category: input.category });
  const checklist = plan.steps.map((step) => `- [ ] ${step.title} (${step.minutes} min) - ${step.detail}`).join("\n");

  switch (input.type) {
    case "email":
      return {
        title: `Draft email: ${title}`,
        content: `Subject: ${title}

Hi [name / team],

I hope you are doing well. I am following up about ${title}.

[Add one or two specific sentences: what was last discussed, what you have completed, or what you need from them.]

Could you please [clear request] by [proposed date]? I am happy to [call / share more details / adjust].

Thank you,
[Your name]
[Your phone / email]${detailLine(input)}
-- Edit the bracketed parts before sending.`
      };
    case "message":
      return {
        title: `Draft message: ${title}`,
        content: `Hi [name], this is [your name].

I wanted to reach out about ${title}. [One sentence about why you are messaging.]

[One clear question or next step.]

Let me know what works for you.${detailLine(input)}`
      };
    case "checklist":
      return {
        title: `Checklist: ${title}`,
        content: `# ${title}

${checklist}

Notes:
${input.taskDescription?.trim() || "[Add any details you need]"}`
      };
    case "outline":
      return {
        title: `Study outline: ${title}`,
        content: `# Study outline: ${title}

## What I need to be able to do
- [ ] Explain the main concept in my own words
- [ ] Solve or answer one example without notes
- [ ] List the three most common mistakes

## 1. Core idea
- Key definition:
- Why it matters:

## 2. Key points
- Point 1:
- Point 2:
- Point 3:

## 3. Examples and practice
- Worked example:
- Practice question 1:
- Practice question 2:

## 4. Recall check (close the book)
1.
2.
3.

## 5. Still unclear -> ask or look up
- `
      };
    case "assignment_structure":
      return {
        title: `Assignment structure: ${title}`,
        content: `# ${title}

## 1. Title page
- Title, name, roll number, course, date

## 2. Problem statement / question
- Restate the assignment question in your own words.

## 3. Introduction and objective
- Brief background and what this submission will cover.

## 4. Approach / methodology
- Method, tools, data or sources used.

## 5. Main body / analysis
- Section A:
- Section B:
- Section C:

## 6. Results or findings
- What you found, with tables/figures if required.

## 7. Discussion / limitations
- What it means and what could be improved.

## 8. Conclusion
- Two or three sentences answering the original question.

## 9. References
- Follow the citation format required by your course.

## Pre-submission check
${checklist}`
      };
    case "application_draft":
      return {
        title: `Application draft: ${title}`,
        content: `Subject: Application for ${title}

Dear [Hiring Manager / Sir or Madam],

I am writing to apply for the ${title} role at [company name], which I saw on [where you found it].

I have [number] years of experience in [relevant field/skill]. In my current role at [current company or institution], I [one concrete result you delivered with a number if possible]. This experience fits your requirement for [key requirement from the job description].

I am particularly interested in [company name] because [one specific, honest reason].

My resume is attached. I would welcome the chance to discuss how I can contribute.

Sincerely,
[Your name]
[Phone] | [Email] | [LinkedIn / portfolio link]

Before sending:
- [ ] Resume file renamed clearly and attached
- [ ] Role title and company name checked against the posting
- [ ] Spelling and dates verified
- [ ] Submitted before the deadline`
      };
    case "shopping_list":
      return {
        title: `Shopping list: ${title}`,
        content: `# Shopping list: ${title}

${(input.taskDescription ?? "")
  .split(/\n|,|;/)
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => `- [ ] ${item}`)
  .join("\n") || "- [ ] [item 1]\n- [ ] [item 2]\n- [ ] [item 3]"}

Budget: [your budget]
Where: [shop / online]`
      };
    case "schedule":
      return {
        title: `Schedule: ${title}`,
        content: `# Schedule: ${title}

Estimated total: ${plan.totalMinutes} minutes

${plan.steps.map((step, index) => `${index + 1}. ${step.title} (${step.minutes} min)\n   ${step.detail}`).join("\n")}

Suggested slot: [date] at [time]
Fallback slot: [date] at [time]

If time runs short, do step 1 only and schedule the rest.`
      };
    case "project_plan":
      return {
        title: `Project plan: ${title}`,
        content: `# Project plan: ${title}

## Goal
[One sentence describing the result you want.]

## Riskiest assumption
This works only if: [assumption]

## Smallest validation experiment
- What: [what you will build / ask / show]
- Who: [3-5 target people or customers]
- Success signal: [what must happen to continue]
- Timebox: [days]

## Steps
${plan.steps.map((step) => `- [ ] ${step.title} (${step.minutes} min) - ${step.detail}`).join("\n")}

## Risks and blockers
- [Risk or blocker]
- [Risk or blocker]

## Decision rule
Continue if: [evidence]
Change approach if: [evidence]
Stop if: [evidence]`
      };
    default:
      return {
        title: `Notes: ${title}`,
        content: `# ${title}

${input.taskDescription?.trim() || "[Describe the task]"}

## Next steps
${plan.steps.map((step, i) => `${i + 1}. ${step.title} (${step.minutes} min)`).join("\n")}`
      };
  }
}
