import { z } from "zod";
import { AppError } from "@/lib/errors";
import { sarvamRequest } from "@/lib/sarvam/client";
import { requireService } from "@/lib/sarvam/config";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/types";

const noulAnswerSchema = z.object({
  type: z.literal("noul"),
  noul: z.number().min(0).max(1)
});

const choiceAnswerSchema = z.object({
  type: z.literal("choice"),
  choice: z.string(),
  confidence: z.number().min(0).max(1).optional(),
  probabilities: z.record(z.string(), z.number()).optional()
});

const scoreAnswerSchema = z.object({
  type: z.literal("score"),
  score: z.number(),
  confidence: z.number().min(0).max(1).optional(),
  legend: z.record(z.string(), z.string()).optional(),
  probabilities: z.record(z.string(), z.number()).optional()
});

const prismResponseSchema = z.object({
  model: z.string().optional(),
  answers: z.record(z.string(), z.union([noulAnswerSchema, choiceAnswerSchema, scoreAnswerSchema])),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional()
    })
    .optional()
});

export type PrismQuestion =
  | { type: "noul"; instructions?: string; criteria?: { true: string; false: string } }
  | { type: "choice"; instructions?: string; criteria: Record<string, string> }
  | { type: "score"; instructions?: string; criteria: string[] };

export interface PrismAnswerNoul {
  type: "noul";
  noul: number;
}
export interface PrismAnswerChoice {
  type: "choice";
  choice: string;
  confidence?: number;
  probabilities?: Record<string, number>;
}
export interface PrismAnswerScore {
  type: "score";
  score: number;
  confidence?: number;
  legend?: Record<string, string>;
  probabilities?: Record<string, number>;
}
export type PrismAnswer = PrismAnswerNoul | PrismAnswerChoice | PrismAnswerScore;

export interface PrismDecideResult {
  model: string;
  answers: Record<string, PrismAnswer>;
  tokensIn?: number;
}

/**
 * Sarvam Prism Decisions API: POST /v2/systemone.
 * Sends typed questions and returns calibrated probabilities / choices / scores.
 */
export async function prismDecide(state: unknown, questions: Record<string, PrismQuestion>): Promise<PrismDecideResult> {
  const config = requireService("prism");
  const raw = await sarvamRequest({
    service: "prism",
    path: "/v2/systemone",
    method: "POST",
    body: { model: config.prismModel, state, questions }
  });
  const parsed = prismResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(502, "SARVAM_INVALID_RESPONSE", "Sarvam Prism returned a response that did not match the expected answers shape.", {
      details: parsed.error.issues.slice(0, 5)
    });
  }
  for (const [id, question] of Object.entries(questions)) {
    const answer = parsed.data.answers[id];
    if (!answer) {
      throw new AppError(502, "SARVAM_INVALID_RESPONSE", `Sarvam Prism did not answer question "${id}".`);
    }
    if (answer.type !== question.type) {
      throw new AppError(502, "SARVAM_INVALID_RESPONSE", `Sarvam Prism answered "${id}" with type "${answer.type}" instead of "${question.type}".`);
    }
    if (answer.type === "choice") {
      if (!question.criteria || !(answer.choice in question.criteria)) {
        throw new AppError(502, "SARVAM_INVALID_RESPONSE", `Sarvam Prism chose an option outside the allowed criteria for "${id}".`);
      }
    }
  }
  return {
    model: parsed.data.model ?? config.prismModel,
    answers: parsed.data.answers as Record<string, PrismAnswer>,
    tokensIn: parsed.data.usage?.input_tokens
  };
}

export interface PrismTaskState {
  title: string;
  description: string;
  category: string;
  deadline: string | null;
  estimatedMinutes: number | null;
  blockers: string[];
  missingInfo: string[];
  potentialOutcomes: string[];
  dependencies: string[];
  financial: {
    confirmedPenaltyMajor: number | null;
    potentialLossMajor: number | null;
    potentialBenefitMajor: number | null;
  };
  dependentTasks: string[];
  evidenceExcerpt?: string;
  now: string;
}

export interface PrismTaskAssessment {
  model: string;
  tokensIn?: number;
  category: {
    choice: Category;
    confidence?: number;
    probabilities?: Record<string, number>;
  };
  timeSensitivity: {
    score: number;
    maxLevel: number;
    confidence?: number;
    probabilities?: Record<string, number>;
  };
  actionableProbability: number;
  delayHasCostProbability: number;
  lossProbability: number;
  upsideProbability: number;
  unlocksOthersProbability: number;
  shouldContinue: {
    choice: "continue" | "reconsider" | "abandon";
    confidence?: number;
    probabilities?: Record<string, number>;
  };
}

const categoryCriteria: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((category) => [category, CATEGORY_LABELS[category as Category]])
);

export async function prismAssessTask(state: PrismTaskState): Promise<PrismTaskAssessment> {
  const questions: Record<string, PrismQuestion> = {
    category: {
      type: "choice",
      instructions: "Which category best describes this responsibility?",
      criteria: categoryCriteria
    },
    time_sensitivity: {
      type: "score",
      instructions: "How time-sensitive is this task, based on the stated deadline and consequences of waiting?",
      criteria: ["not time-sensitive", "slightly time-sensitive", "moderately time-sensitive", "highly time-sensitive", "critical / already urgent"]
    },
    actionable_now: {
      type: "noul",
      instructions: "Can the user take a concrete next action on this task right now without waiting for new information or another person?",
      criteria: {
        true: "A concrete next action can be started immediately",
        false: "It is blocked, waiting on someone, or missing essential information"
      }
    },
    delay_has_cost: {
      type: "noul",
      instructions: "Would delaying this task by a week cause a real, measurable loss, penalty or deterioration?",
      criteria: {
        true: "Waiting a week has a real cost or causes deterioration",
        false: "Waiting a week has no material cost"
      }
    },
    loss_likely: {
      type: "noul",
      instructions: "If this task is not completed before its deadline or within a week, is a financial loss or penalty likely? Base this only on the stated facts and amounts; do not assume penalties that are not mentioned.",
      criteria: {
        true: "A financial loss or penalty is likely if not completed",
        false: "No financial loss or penalty is likely"
      }
    },
    upside_likely: {
      type: "noul",
      instructions: "If the user completes this task, is a positive outcome likely (money earned or saved, time recovered, an opportunity, or a meaningful non-financial result)?",
      criteria: {
        true: "Completion is likely to produce a real positive outcome",
        false: "Completion is unlikely to produce a meaningful positive outcome"
      }
    },
    unlocks_others: {
      type: "noul",
      instructions: "Does completing this task unblock or enable other tasks or outcomes?",
      criteria: {
        true: "Completion unlocks other work or opportunities",
        false: "Completion does not unlock anything else"
      }
    },
    should_continue: {
      type: "choice",
      instructions: "Based only on the facts, should the user continue with this task, reconsider it, or abandon it?",
      criteria: {
        continue: "Worth doing; the user should continue",
        reconsider: "Unclear value, stale, or needs re-scoping before continuing",
        abandon: "No longer worthwhile; the user should consider writing it off"
      }
    }
  };

  const result = await prismDecide(state, questions);
  const categoryAnswer = result.answers.category;
  const timeAnswer = result.answers.time_sensitivity;
  const actionableAnswer = result.answers.actionable_now;
  const delayAnswer = result.answers.delay_has_cost;
  const lossAnswer = result.answers.loss_likely;
  const upsideAnswer = result.answers.upside_likely;
  const unlockAnswer = result.answers.unlocks_others;
  const continueAnswer = result.answers.should_continue;

  const saying = (a: PrismAnswer | undefined): number => (a && a.type === "noul" ? a.noul : 0);

  const categoryChoice = categoryAnswer.type === "choice" ? (categoryAnswer.choice as Category) : "other";
  const continueChoice = continueAnswer.type === "choice" ? continueAnswer.choice : "continue";

  return {
    model: result.model,
    tokensIn: result.tokensIn,
    category: {
      choice: (CATEGORIES as readonly string[]).includes(categoryChoice) ? categoryChoice : "other",
      confidence: categoryAnswer.type === "choice" ? categoryAnswer.confidence : undefined,
      probabilities: categoryAnswer.type === "choice" ? categoryAnswer.probabilities : undefined
    },
    timeSensitivity: {
      score: timeAnswer.type === "score" ? timeAnswer.score : 0,
      maxLevel: 4,
      confidence: timeAnswer.type === "score" ? timeAnswer.confidence : undefined,
      probabilities: timeAnswer.type === "score" ? timeAnswer.probabilities : undefined
    },
    actionableProbability: saying(actionableAnswer),
    delayHasCostProbability: saying(delayAnswer),
    lossProbability: saying(lossAnswer),
    upsideProbability: saying(upsideAnswer),
    unlocksOthersProbability: saying(unlockAnswer),
    shouldContinue: {
      choice: continueChoice === "abandon" || continueChoice === "reconsider" ? continueChoice : "continue",
      confidence: continueAnswer.type === "choice" ? continueAnswer.confidence : undefined,
      probabilities: continueAnswer.type === "choice" ? continueAnswer.probabilities : undefined
    }
  };
}
