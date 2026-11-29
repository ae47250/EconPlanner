import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createGeneratedPlannerSession,
  GENERATED_PLANNER_SESSION_VERSION,
  migratePlannerInputState,
  PLANNER_INPUT_STATE_VERSION,
  PLANNER_VIEWS,
  plannerViewFromSearch,
  replaceEconomicsPlan,
  restoreGeneratedPlannerSession
} from "../lib/planning/uiState.js";

const fingerprint = "sha256:current-policy-and-schedule";

function sampleReport() {
  const plans = ["balanced", "explore-first", "one-year-early"].map((id, index) => ({
    id,
    label: ["Balanced", "Explore the Major", "One Year Early"][index],
    terms: [{ term: "Fall", courses: [{ course: `ECO ${index + 1}` }] }]
  }));
  return {
    plannerFingerprint: fingerprint,
    programs: [{
      program: { name: "Economics" },
      economicsPlan: plans[0],
      economicsPlans: plans,
      economicsPlanValidation: { valid: true }
    }]
  };
}

test("comparison badges use the policy-backed generated plan label", async () => {
  // The label moved to lib/planning/plan-display.js so the screen and the PDF share it (2026-11-26).
  const source = await readFile(new URL("../lib/planning/plan-display.js", import.meta.url), "utf8");
  assert.match(source, /function planReadinessLabel\(plan\)/);
  assert.match(source, /readiness === "STUDENT_READY"[\s\S]*"Plan meets the major rules"/);
  assert.doesNotMatch(source, /"explore-first":\s*"Explore/);
});

test("saved senior One Year Early selections migrate without losing other answers", () => {
  assert.equal(PLANNER_INPUT_STATE_VERSION, 8);
  for (const academicStanding of ["senior"]) {
    const saved = {
      academicStanding,
      planningPace: "one_year_early",
      planCreationDate: "2026-07-30",
      courses: [{ code: "ECO 113", status: "completed" }]
    };
    const migrated = migratePlannerInputState(saved);

    assert.equal(migrated.formData.planningPace, "standard");
    assert.equal(migrated.formData.academicStanding, academicStanding);
    assert.deepEqual(migrated.formData.courses, saved.courses);
    assert.equal(migrated.notices.length, 1);
    assert.equal(migrated.notices[0].code, "SAVED_ONE_YEAR_EARLY_NORMALIZED_TO_STANDARD");
    assert.match(migrated.notices[0].message, /kept your saved answers/i);
  }
});

test("saved freshman through junior One Year Early selections remain selected", () => {
  for (const academicStanding of ["freshman", "sophomore", "junior"]) {
    const saved = { academicStanding, planningPace: "one_year_early", courses: [] };
    const migrated = migratePlannerInputState(saved);
    assert.equal(migrated.formData, saved);
    assert.deepEqual(migrated.notices, []);
  }
});

test("generated planner session restores the exact selected plan for matching inputs", () => {
  const report = sampleReport();
  const saved = createGeneratedPlannerSession({
    report,
    inputSignature: "student-input-v1",
    selectedPlanId: "explore-first",
    view: PLANNER_VIEWS.PLAN
  });

  const restored = restoreGeneratedPlannerSession(JSON.stringify(saved), "student-input-v1", fingerprint);

  assert.deepEqual(restored.report, report);
  assert.equal(restored.selectedPlanId, "explore-first");
  assert.equal(restored.view, PLANNER_VIEWS.COMPARE);
});

test("generated planner session restores an explicit zero-plan comparison result", () => {
  const report = {
    plannerFingerprint: fingerprint,
    programs: [{
      program: { name: "Economics" },
      economicsPlan: null,
      economicsPlans: [],
      economicsPlanningGaps: [],
      economicsCandidateOutcomes: [],
      economicsPlanResult: { category: "INFEASIBLE_PROVEN", reason: "COUNT_CAPACITY" }
    }]
  };
  const saved = createGeneratedPlannerSession({
    report,
    inputSignature: "zero-plan-input",
    selectedPlanId: "",
    view: PLANNER_VIEWS.COMPARE
  });

  const restored = restoreGeneratedPlannerSession(saved, "zero-plan-input", fingerprint);
  assert.equal(restored.report, report);
  assert.equal(restored.selectedPlanId, "");
  assert.equal(restored.view, PLANNER_VIEWS.COMPARE);
});

test("generated planner session restores an input-blocked result", () => {
  const inputBlock = {
    plannerFingerprint: fingerprint,
    code: "INVALID_CUSTOM_GRADUATION_INPUT",
    economicsPlanResult: {
      category: "INPUT_BLOCKED",
      questions: [{field: "customExpectedGraduationYear", prompt: "When do you expect to graduate?"}]
    }
  };
  const saved = createGeneratedPlannerSession({
    inputBlock,
    inputSignature: "blocked-input",
    selectedPlanId: "",
    view: PLANNER_VIEWS.COMPARE
  });

  const restored = restoreGeneratedPlannerSession(saved, "blocked-input", fingerprint);
  assert.equal(restored.report, null);
  assert.deepEqual(restored.inputBlock, inputBlock);
  assert.equal(restored.view, PLANNER_VIEWS.COMPARE);
});

test("generated planner session is rejected after an earlier answer changes", () => {
  const saved = createGeneratedPlannerSession({
    report: sampleReport(),
    inputSignature: "before-change",
    selectedPlanId: "balanced",
    view: PLANNER_VIEWS.COMPARE
  });

  assert.equal(restoreGeneratedPlannerSession(saved, "after-change", fingerprint), null);
});

test("generated planner sessions from before offering-aware moves regenerate", () => {
  const saved = createGeneratedPlannerSession({
    report: sampleReport(),
    inputSignature: "student-input-v1",
    selectedPlanId: "balanced",
    view: PLANNER_VIEWS.COMPARE
  });

  assert.equal(GENERATED_PLANNER_SESSION_VERSION, 10);
  assert.equal(restoreGeneratedPlannerSession({ ...saved, schemaVersion: 8 }, "student-input-v1", fingerprint), null);
  assert.equal(restoreGeneratedPlannerSession({ ...saved, schemaVersion: 4 }, "student-input-v1", fingerprint), null);
});

test("replacing one generated plan leaves the other plan objects untouched", () => {
  const report = sampleReport();
  const originalPlans = report.programs[0].economicsPlans;
  const replacement = { ...originalPlans[1], terms: [] };
  const nextReport = replaceEconomicsPlan(
    report,
    "explore-first",
    replacement,
    { valid: false, uniquePlanCount: 3 }
  );
  const nextPlans = nextReport.programs[0].economicsPlans;

  assert.notEqual(nextReport, report);
  assert.equal(nextPlans[0], originalPlans[0]);
  assert.equal(nextPlans[1], replacement);
  assert.equal(nextPlans[2], originalPlans[2]);
  assert.equal(nextReport.programs[0].economicsPlan, originalPlans[0]);
  assert.equal(nextReport.programs[0].economicsPlanValidation.valid, false);
});

test("planner view query accepts only supported generated-plan views", () => {
  assert.equal(plannerViewFromSearch("?view=compare"), PLANNER_VIEWS.COMPARE);
  assert.equal(plannerViewFromSearch("?view=plan&plan=one-year-early"), PLANNER_VIEWS.COMPARE);
  assert.equal(plannerViewFromSearch("?view=unknown"), PLANNER_VIEWS.INPUT);
});


test("saved plans require matching available policy fingerprints and matching embedded results", () => {
  const report = sampleReport();
  const saved = createGeneratedPlannerSession({ report, inputSignature: "answers", selectedPlanId: "balanced", view: PLANNER_VIEWS.PLAN });
  for (const active of [null, undefined, "", "sha256:changed-schedule"]) {
    assert.equal(restoreGeneratedPlannerSession(saved, "answers", active), null);
  }
  assert.equal(restoreGeneratedPlannerSession({ ...saved, plannerFingerprint: undefined }, "answers", fingerprint), null);
  assert.equal(restoreGeneratedPlannerSession({ ...saved, report: { ...report, plannerFingerprint: undefined } }, "answers", fingerprint), null);
  assert.equal(restoreGeneratedPlannerSession(saved, "answers", fingerprint).report, report);
});

test("restored undo must belong to the same report and input context", () => {
  const saved = createGeneratedPlannerSession({ report: sampleReport(), inputSignature: "answers", reportContextId: "report-1",
    selectedPlanId: "balanced", view: PLANNER_VIEWS.PLAN,
    planEditUndo: { reportContextId: "report-1", inputSignature: "answers", planId: "balanced", plan: { id: "balanced" } }
  });
  assert.deepEqual(restoreGeneratedPlannerSession(saved, "answers", fingerprint).planEditUndo, saved.planEditUndo);
  for (const change of [{ reportContextId: "older-report" }, { inputSignature: "older-answers" }]) {
    const altered = { ...saved, planEditUndo: { ...saved.planEditUndo, ...change } };
    assert.equal(restoreGeneratedPlannerSession(altered, "answers", fingerprint).planEditUndo, null);
  }
});
