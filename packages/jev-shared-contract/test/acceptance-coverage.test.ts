import { test } from "node:test";
import assert from "node:assert/strict";
import { AcceptanceEvidence, JevStopOracle } from "../src/index.js";

const CRITERIA = ["build_passes", "e2e_tests_pass"];
const pass = (id: string): AcceptanceEvidence => ({ id, status: "PASS" });

function evaluate(acceptanceCriteria: string[], acceptance: AcceptanceEvidence[], iteration = 1) {
  return new JevStopOracle().evaluate({
    objective: "Deploy and test service",
    acceptanceCriteria,
    current: {
      iteration,
      actionFingerprint: "act",
      stateFingerprint: "state",
      changedArtifacts: [],
      observedProgress: "",
      acceptance,
    },
    recent: [],
    maxIterations: 5,
  });
}

test("an unrelated passing check does not stand in for a criterion that never ran", async () => {
  const result = await evaluate(CRITERIA, [pass("build_passes"), pass("lint")]);
  assert.equal(result.deterministicAcceptanceSatisfied, false);
  assert.equal(result.action, "CONTINUE");
  assert.ok(result.judgment.reasonCodes.includes("ACCEPTANCE_EVIDENCE_MISSING"));
});

test("the same evidence reported twice covers one criterion", async () => {
  const named = await evaluate(CRITERIA, [pass("build_passes"), pass("build_passes")]);
  assert.equal(named.deterministicAcceptanceSatisfied, false);
  const unnamed = await evaluate(["All builds pass", "All e2e tests pass"], [pass("ci"), pass("ci")]);
  assert.equal(unnamed.deterministicAcceptanceSatisfied, false);
});

test("full coverage by id stops, in any order and with extra passing checks", async () => {
  const result = await evaluate(CRITERIA, [pass("lint"), pass("e2e_tests_pass"), pass("build_passes")]);
  assert.equal(result.action, "VERIFY_AND_STOP");
  assert.ok(!result.judgment.reasonCodes.includes("ACCEPTANCE_MATCHED_BY_COUNT"));
});

test("matching by count is still accepted but says so", async () => {
  const result = await evaluate(["All auth tests pass"], [pass("auth_test")]);
  assert.equal(result.action, "VERIFY_AND_STOP");
  assert.ok(result.judgment.reasonCodes.includes("ACCEPTANCE_MATCHED_BY_COUNT"));
});

test("work finished on the last allowed iteration is reported as finished", async () => {
  const done = await evaluate(CRITERIA, CRITERIA.map(pass), 5);
  assert.equal(done.action, "VERIFY_AND_STOP");
  assert.equal(done.deterministicAcceptanceSatisfied, true);

  const notDone = await evaluate(CRITERIA, [pass("build_passes")], 5);
  assert.equal(notDone.action, "ESCALATE");
  assert.deepEqual(notDone.judgment.reasonCodes, ["MAX_ITERATIONS_REACHED"]);
});
