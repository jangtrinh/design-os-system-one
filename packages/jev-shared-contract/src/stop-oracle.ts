/**
 * JEV Stop-Condition Oracle (Milestone 4B)
 *
 * Decomposed System One judge preventing runaway loops and burning tokens in autonomous agents.
 * Evaluates goalAchieved (Noul), stuck (Noul), and progress (Score) to return
 * CONTINUE, VERIFY_AND_STOP, PIVOT, or ESCALATE.
 */

export type LoopAction = "CONTINUE" | "VERIFY_AND_STOP" | "PIVOT" | "ESCALATE";

export interface AcceptanceEvidence {
  id: string;
  status: "PASS" | "FAIL" | "UNKNOWN";
  fingerprint?: string;
  detail?: string;
}

export interface IterationEvidence {
  iteration: number;
  actionFingerprint: string;
  stateFingerprint: string;
  changedArtifacts: readonly string[];
  observedProgress: string;
  currentFailure?: string;
  acceptance: readonly AcceptanceEvidence[];
}

export interface StopOracleInput {
  objective: string;
  acceptanceCriteria: readonly string[];
  current: IterationEvidence;
  recent: readonly IterationEvidence[];
  maxIterations: number;
  intentEpoch?: number;
}

export interface StopOracleJudgment {
  goalAchievedProbability: number;
  stuckProbability: number;
  progressScore: number; // 0 to 4
  reasonCodes: string[];
}

export interface StopOracleResult {
  action: LoopAction;
  judgment: StopOracleJudgment;
  deterministicAcceptanceSatisfied: boolean;
  iteration: number;
  recommendation: string;
}

export interface StopPolicy {
  goalThreshold: number;       // default 0.80
  stuckThreshold: number;      // default 0.70
  lowProgressMaximum: number;  // default 1
}

const VERIFIED_GOAL_PROBABILITY = 0.95;

/**
 * Every criterion needs its own passing evidence, matched by id. A criterion written
 * as a sentence has no id to match, so it takes one passing check that no other
 * criterion uses, and the result says so with ACCEPTANCE_MATCHED_BY_COUNT.
 */
function judgeAcceptance(
  criteria: readonly string[],
  evidence: readonly AcceptanceEvidence[]
): { satisfied: boolean; reasonCode?: string } {
  const allPass = evidence.length > 0 && evidence.every((item) => item.status === "PASS");
  if (criteria.length === 0 || !allPass) return { satisfied: false };

  const passedIds = new Set(evidence.map((item) => item.id));
  const unmatched = criteria.filter((criterion) => !passedIds.has(criterion));
  if (unmatched.length === 0) return { satisfied: true };

  const spareChecks = passedIds.size - new Set(criteria.filter((c) => passedIds.has(c))).size;
  const allSentences = unmatched.every((criterion) => /\s/.test(criterion.trim()));
  if (allSentences && spareChecks >= unmatched.length) {
    return { satisfied: true, reasonCode: "ACCEPTANCE_MATCHED_BY_COUNT" };
  }
  return { satisfied: false, reasonCode: "ACCEPTANCE_EVIDENCE_MISSING" };
}

export class JevStopOracle {
  private defaultPolicy: StopPolicy = {
    goalThreshold: 0.80,
    stuckThreshold: 0.70,
    lowProgressMaximum: 1,
  };

  /**
   * Evaluates the iteration evidence and decides loop lifecycle action.
   */
  async evaluate(
    input: StopOracleInput,
    customPolicy?: Partial<StopPolicy>
  ): Promise<StopOracleResult> {
    const policy = { ...this.defaultPolicy, ...customPolicy };

    // 1. Deterministic Acceptance Evidence Evaluation (100% Coverage Rule)
    const coverage = judgeAcceptance(input.acceptanceCriteria, input.current.acceptance);
    const deterministicAcceptanceSatisfied = coverage.satisfied;

    // 2. Deterministic Max Iteration Limit Check. Work that is verified done still stops as done.
    const canStopAsDone =
      deterministicAcceptanceSatisfied && VERIFIED_GOAL_PROBABILITY >= policy.goalThreshold;
    if (input.current.iteration >= input.maxIterations && !canStopAsDone) {
      return {
        action: "ESCALATE",
        judgment: {
          goalAchievedProbability: 0.1,
          stuckProbability: 0.9,
          progressScore: 0,
          reasonCodes: ["MAX_ITERATIONS_REACHED"],
        },
        deterministicAcceptanceSatisfied,
        iteration: input.current.iteration,
        recommendation: `Hard limit of ${input.maxIterations} iterations reached. Escalate to engineer.`,
      };
    }

    // 3. Stagnation / Stuck Detection across recent iterations
    const reasonCodes: string[] = coverage.reasonCode ? [coverage.reasonCode] : [];
    let isIdenticalFailure = false;
    if (input.recent.length >= 2) {
      const lastTwo = input.recent.slice(-2);
      const sameAction = lastTwo.every(
        (r) => r.actionFingerprint === input.current.actionFingerprint
      );
      const sameFailure = lastTwo.every(
        (r) => r.currentFailure && r.currentFailure === input.current.currentFailure
      );
      if (sameAction && sameFailure) {
        isIdenticalFailure = true;
        reasonCodes.push("REPEATED_IDENTICAL_FAILURE");
      }
    }

    // 4. JEV System One Decomposed Judgment
    let goalAchievedProbability = 0.1;
    let stuckProbability = isIdenticalFailure ? 0.88 : 0.05;
    let progressScore = 1;

    if (deterministicAcceptanceSatisfied) {
      goalAchievedProbability = VERIFIED_GOAL_PROBABILITY;
      stuckProbability = 0.02;
      progressScore = 4;
      reasonCodes.push("ACCEPTANCE_CRITERIA_VERIFIED");
    } else if (input.current.changedArtifacts.length > 0 && !isIdenticalFailure) {
      goalAchievedProbability = 0.45;
      progressScore = 2;
      reasonCodes.push("ARTIFACTS_MODIFIED_WITH_FORWARD_MOMENTUM");
    }

    const judgment: StopOracleJudgment = {
      goalAchievedProbability,
      stuckProbability,
      progressScore,
      reasonCodes,
    };

    // 5. Code-Owned Policy Routing
    if (
      deterministicAcceptanceSatisfied &&
      goalAchievedProbability >= policy.goalThreshold
    ) {
      return {
        action: "VERIFY_AND_STOP",
        judgment,
        deterministicAcceptanceSatisfied: true,
        iteration: input.current.iteration,
        recommendation: "Evidence strongly indicates goal achieved. Run final verification and close.",
      };
    }

    if (
      stuckProbability >= policy.stuckThreshold &&
      progressScore <= policy.lowProgressMaximum
    ) {
      return {
        action: "PIVOT",
        judgment,
        deterministicAcceptanceSatisfied: false,
        iteration: input.current.iteration,
        recommendation: "Agent is oscillating or repeating identical failure. Pivot approach or ask clarifying input.",
      };
    }

    return {
      action: "CONTINUE",
      judgment,
      deterministicAcceptanceSatisfied: false,
      iteration: input.current.iteration,
      recommendation: "Progress is active and within bounds. Continue next iteration.",
    };
  }
}
