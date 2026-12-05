// Builds the set of Economics plans a student sees: one plan per eligible strategy, then checks,
// ranks and labels them. Moved out of lib/planning/economics.js (split, 2026-12-04).
import { seniorStandingTimingBlockers } from "./completion-blockers.js";
import { unmarkedPrerequisites } from "./historical-prerequisites.js";
import { buildEarlyGraduationContext, buildPlanningSlots, resolvePlanningContext } from "./horizon.js";
import { isPlanningStrategyEligible } from "./strategyEligibility.js";
import { runtimePolicyBundle } from "../policy/compat-normalized.js";
import { displayMessage, studentTermLabel } from "./student-language.js";
import { TERM_SOLVER_NODE_LIMIT, TERM_SOLVER_SOLUTION_BUDGET } from "./termSolver.js";
import { EARLY_GRADUATION_VARIANT, PLAN_VARIANTS } from "./economicsBasics.js";
import { semanticPlanSignature, validatePlanSet } from "./planComparison.js";
import { FEASIBILITY_STATUS, SEARCH_INCOMPLETE_MESSAGE, roundDiagnosticDuration } from "./searchDiagnostics.js";
import { annotateEconomicsPlanChoices } from "./planChoices.js";
import { buildEconomicsTermPlan } from "./economics.js";
import { capstoneYearIndex, compareEconomicsPlans, diagnosticsNow, planSafetyMetrics, plannerTrackedYearLoad, withCatalogApplicability } from "./planBuildSteps.js";

function uniquePlanningGaps(items = [], requirements = []) {
  const byKey = new Map();
  const requirementsById = new Map(requirements.map(item => [item.id, item]));
  const assignmentReason = "The required courses do not fit in the terms in your plan.";
  const hasGroupedAssignment = items.some(item => item?.reason === assignmentReason);
  for (const item of items) {
    const normalized = typeof item === "string"
      ? { code: "PLAN_VALIDATION", message: item }
      : item;
    if (hasGroupedAssignment && typeof item === "string" && / remains unscheduled\.$/.test(item)) continue;
    if (normalized.reason === assignmentReason) {
      const target = normalized.targetTerm || "your graduation target";
      if (normalized.individuallyBlocked === false) {
        byKey.set(`${normalized.requirementId}:${target}`, { ...normalized, studentVisible: false });
        continue;
      }
      const key = `NO_COMPLETE_ASSIGNMENT:${target}`;
      const grouped = byKey.get(key) || { code: "NO_COMPLETE_ASSIGNMENT", targetTerm: target, requirementIds: [], message: assignmentReason };
      if (!grouped.requirementIds.includes(normalized.requirementId)) grouped.requirementIds.push(normalized.requirementId);
      const electives = grouped.requirementIds.filter(id => /^eco-elective-\d+$/.test(id));
      const names = grouped.requirementIds.filter(id => !/^eco-elective-\d+$/.test(id)).map(id => {
        const requirement = requirementsById.get(id);
        const options = requirement?.options || [];
        const family = ({ cognate: "Math", statistics: "Statistics", finance: "Finance" })[id];
        return family && options.length ? `${family} (${options.join(" or ")})` : requirement?.label || id;
      });
      if (electives.length) names.push(`${electives.length} Economics elective${electives.length === 1 ? "" : "s"}`);
      grouped.message = `These requirements did not fit by ${studentTermLabel(target)}: ${names.join(", ")}.`;
      byKey.set(key, grouped);
      continue;
    }
    const key = `${normalized.requirementId || normalized.code || ""}:${normalized.course || ""}:${normalized.reason || normalized.message || ""}`;
    byKey.set(key, normalized);
  }
  const gaps = [...byKey.values()];
  return gaps.some(item => item.code === "NO_COMPLETE_ASSIGNMENT")
    ? gaps.filter(item => item.code !== "FEWER_THAN_EXPECTED_VALID_PLANS")
    : gaps;
}

export function buildEconomicsTermPlans(args) {
  const policyBundle = args.policyBundle || runtimePolicyBundle();
  const metricsDiagnostics = args.collectDiagnostics ? {
    schemaVersion: 1,
    strategyAttempts: [],
    searchAttempts: []
  } : null;
  const baseContext = args.planningContext || resolvePlanningContext(args.student || {});
  const context = withCatalogApplicability(baseContext, args.student || {}, policyBundle, args.catalogApplicability);
  if ((context.isTransferStudent && !context.transferValidation.valid)
    || (context.customGraduationEnabled && !context.customGraduationValidation.valid)
    || !context.planningValidation?.valid) {
    return {
      context,
      plans: [],
      candidateOutcomes: [],
      convergences: [],
      planningGaps: [],
      ...(metricsDiagnostics ? {
        metricsDiagnostics: {
          ...metricsDiagnostics,
          invalidInput: {
            code: context.isTransferStudent && !context.transferValidation.valid
              ? "INVALID_TRANSFER_CONTEXT"
              : context.customGraduationEnabled && !context.customGraduationValidation.valid
                ? "INVALID_CUSTOM_GRADUATION_CONTEXT"
              : "INVALID_PLANNING_CONTEXT",
            errors: [
              ...(context.transferValidation?.errors || []),
              ...(context.customGraduationValidation?.errors || []),
              ...(context.planningValidation?.errors || [])
            ]
          }
        }
      } : {})
    };
  }
  const planningContext = args.student?.planCreationDate ? context : null;
  // When a rule already proves that no plan can exist (ECO 461 needs senior standing in a Winter
  // term, and every Winter term before the target blocks it), skip the full search. The search
  // could only confirm the same result, and for some targets it takes over a minute.
  const provenBeforeSearch = planningContext && args.mapping
    ? seniorStandingTimingBlockers(args.mapping, planningContext, policyBundle) : [];
  if (provenBeforeSearch.length) {
    return {
      context,
      plans: [],
      candidateOutcomes: [],
      convergences: [],
      planningGaps: [],
      ...(metricsDiagnostics ? {
        metricsDiagnostics: {
          ...metricsDiagnostics,
          provenBeforeSearch: provenBeforeSearch.map(item => item.code),
          strategyAttempts: []
        }
      } : {})
    };
  }
  const earlyContext = planningContext?.earlyComparisonRequested && !planningContext.isTransferStudent
    && isPlanningStrategyEligible(EARLY_GRADUATION_VARIANT.id, planningContext.effectiveStanding)
    ? withCatalogApplicability(buildEarlyGraduationContext(planningContext), args.student || {}, policyBundle, args.catalogApplicability)
    : null;
  const standing = planningContext?.effectiveStanding || String(args.student?.academicStanding || "freshman").toLowerCase();

  function buildCandidate(candidateContext, variant, graduationPriorityEligible, contextKind, strategyBaseline = null) {
    const attempts = [];
    function runCandidateAttempt(mode, allowConcurrentMath) {
      const startedAt = diagnosticsNow();
      const plan = buildEconomicsTermPlan({
        ...args,
        planningContext: candidateContext,
        planVariant: variant,
        planningMode: mode,
        allowConcurrentMath,
        policyBundle,
        metricsDiagnostics,
        diagnosticContext: { contextKind },
        strategyBaseline
      });
      if (metricsDiagnostics) {
        const pool = plan?.candidatePool || null;
        const search = plan?.search || {};
        metricsDiagnostics.strategyAttempts.push({
          contextKind,
          strategyId: variant.id,
          strategyLabel: variant.label,
          strategy: variant.strategy,
          planningMode: mode,
          allowConcurrentMath,
          approvalMode: allowConcurrentMath ? "DOCUMENTED_CONCURRENCY_ALLOWED" : "STRICT_PREREQUISITES",
          concurrencyMode: allowConcurrentMath ? "ALLOW_APPROVED_CONCURRENCY" : "NO_CONCURRENCY",
          attempted: true,
          durationMs: roundDiagnosticDuration(diagnosticsNow() - startedAt),
          complete: Boolean(search.complete),
          exhaustive: Boolean(search.complete),
          terminationReason: search.terminationReason || (search.complete ? "EXHAUSTED" : null),
          failure: plan?.solverFailure || search.failure || null,
          solutionFound: Boolean(search.solutionFound),
          validationValid: Boolean(plan?.validation?.valid),
          validationErrors: plan?.validation?.errors || [],
          nodesVisited: Number(search.nodesVisited || 0),
          nodeLimit: Number(search.limit || TERM_SOLVER_NODE_LIMIT),
          perInvocationSolutionLimit: Number(search.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
          rawSolutionsByStage: (search.attempts?.length ? search.attempts : [search]).map(attempt => ({
            stage: attempt.innerSearchStage || attempt.searchStrategy || "preferred-distribution",
            solutionLimit: Number(attempt.solutionLimit || TERM_SOLVER_SOLUTION_BUDGET),
            rawSolutionsEncountered: Number(attempt.validSolutionCount || 0),
            terminationReason: attempt.terminationReason || (attempt.complete ? "EXHAUSTED" : null)
          })),
          totalRawSolutionsAcrossAttemptChain: Number(pool?.totalRawSolutionsAcrossAttemptChain || search.validSolutionCount || 0),
          completeSchedulesExamined: Number(pool?.completeSchedulesExamined || search.completeSchedulesExamined || 0),
          prerequisiteValidSchedules: Number(pool?.prerequisiteValidSchedules || search.prerequisiteValidSchedules || 0),
          finalValidSchedules: Number(pool?.finalValidSchedules || 0),
          eligibleFinalValidSchedules: Number(pool?.eligibleFinalValidSchedules || 0),
          validatorRejectedSchedules: Number(pool?.validatorRejectedSchedules || 0),
          validatorRejectionReasons: pool?.validatorRejectionReasons || {},
          exactDuplicatesRemoved: Number(pool?.exactDuplicatesRemoved || search.exactDuplicatesRemoved || 0),
          semanticDuplicatesRemoved: Number(pool?.semanticDuplicatesRemoved || 0),
          strategyIneligibleSchedules: Number(pool?.strategyIneligibleSchedules || 0),
          strategyIneligibleReasons: pool?.strategyIneligibleReasons || {},
          retainedDistinctSchedules: Number(pool?.retainedDistinctSchedules || 0),
          candidatePoolSize: Number(pool?.retainedDistinctSchedules || 0),
          firstSolutionNode: search.firstSolutionNode ?? null,
          firstFinalValidatorPlanNode: pool?.firstFinalValidatorPlanNode ?? null,
          timeToFirstFinalValidatorPlanMs: pool?.timeToFirstFinalValidatorPlanMs ?? null,
          finalValidCandidatesAfterFirst: Math.max(0, Number(pool?.finalValidSchedules || 0) - 1),
          firstIncumbentSignature: pool?.firstIncumbentSignature || null,
          incumbentPreservedAtLimit: Boolean(pool?.incumbentPreservedAtLimit),
          rescueTriggered: Boolean(search.rescueTriggered),
          finalValidatorZeroRescue: Boolean(search.finalValidatorZeroRescue),
          rescueAttempts: (search.attempts || []).filter(attempt => attempt.rescue).length,
          rescueSucceeded: Boolean(search.rescueTriggered && Number(pool?.finalValidSchedules || 0) > 0)
        });
      }
      return plan;
    }
    for (const mode of ["standard", ...(graduationPriorityEligible ? ["graduation_priority"] : [])]) {
      // policy/provenance/owner-approval-decisions-2026-11-24.md#Decision-3: try without approval pairings first.
      let plan = runCandidateAttempt(mode, false);
      attempts.push(plan);
      const strictReserve = plan?._candidateReserve || [];
      if (strictReserve.length) {
        return { variant, selected: strictReserve[0], reserve: strictReserve, attempts };
      }
      if (plan?.search?.complete === false) {
        return { variant, selected: plan || null, reserve: [], attempts };
      }
      if (!plan?.validation?.valid) {
        plan = runCandidateAttempt(mode, true);
        attempts.push(plan);
      }
      const approvalReserve = plan?._candidateReserve || [];
      if (approvalReserve.length) return { variant, selected: approvalReserve[0], reserve: approvalReserve, attempts };
      if (plan?.search?.complete === false) return { variant, selected: plan || null, reserve: [], attempts };
    }
    return { variant, selected: attempts.at(-1) || null, reserve: [], attempts };
  }

  function fallbackIsSafe(topCandidate, alternative) {
    if (!topCandidate || !alternative) return false;
    if (topCandidate.feasibilityStatus !== alternative.feasibilityStatus) return false;
    const top = planSafetyMetrics(topCandidate);
    const next = planSafetyMetrics(alternative);
    return capstoneYearIndex(alternative) <= capstoneYearIndex(topCandidate)
      && next.approvalWeight <= top.approvalWeight
      && next.conditionCount <= top.conditionCount
      && next.maxEco <= top.maxEco
      && next.loadSquares <= top.loadSquares;
  }

  function selectDistinctRepresentative(result, owners, convergences) {
    const selectableCandidates = result.reserve.length
      ? result.reserve
      : (result.selected?.validation?.valid ? [result.selected] : []);
    const top = selectableCandidates[0] || null;
    for (const candidate of selectableCandidates) {
      const signature = semanticPlanSignature(candidate);
      if (owners.has(signature)) continue;
      if (candidate !== top && !fallbackIsSafe(top, candidate)) continue;
      candidate.selectionReason = candidate === top ? "TOP_RANKED" : "NEXT_DISTINCT_RESERVE";
      owners.set(signature, candidate);
      return { ...result, selected: candidate };
    }

    if (top) {
      const samePlan = selectableCandidates.find(candidate => owners.has(semanticPlanSignature(candidate)));
      const kept = samePlan ? owners.get(semanticPlanSignature(samePlan)) : null;
      if (kept) {
        convergences.push({
          code: "PLANS_CONVERGED",
          keptPlanId: kept.id,
          keptLabel: kept.label,
          convergedPlanId: result.variant.id,
          convergedLabel: result.variant.label,
          message: `${kept.label} and ${result.variant.label} produce the same validated schedule because no meaningful distinct alternative remains.`
        });
      }
    }
    return { ...result, selected: null };
  }

  const graduationPriorityEligible = Boolean(
    planningContext && (planningContext.remainingYears <= 2 || standing === "senior")
  );
  const normalVariants = PLAN_VARIANTS.filter(variant => isPlanningStrategyEligible(variant.id, standing));
  const normalContextKind = planningContext?.extendedGraduation
    ? "extended-graduation-horizon"
    : planningContext?.customGraduationEnabled
      ? "custom-graduation-horizon"
    : planningContext?.isTransferStudent && planningContext?.earlyGraduation
      ? "compressed-transfer-horizon"
      : "standard-horizon";
  const balancedVariant = normalVariants.find(variant => variant.strategy === "balanced");
  const exploreVariant = normalVariants.find(variant => variant.strategy === "explore-first");
  const balancedCandidateResult = buildCandidate(
    planningContext,
    balancedVariant,
    graduationPriorityEligible,
    normalContextKind
  );
  const balancedBaseline = balancedCandidateResult.reserve[0]
    || (balancedCandidateResult.selected?.validation?.valid ? balancedCandidateResult.selected : null);
  let exploreCandidateResult = null;
  if (exploreVariant) {
    if (!balancedBaseline) {
      const balancedIncomplete = balancedCandidateResult.selected?.search?.complete === false;
      exploreCandidateResult = {
        variant: exploreVariant,
        selected: null,
        reserve: [],
        attempts: [],
        strategySuppression: balancedIncomplete
          ? {
              code: "SEARCH_INCOMPLETE",
              message: "The Balanced search stopped before a valid baseline was established, so Explore the Major could not be evaluated."
            }
          : {
              code: "EXPLORE_BASELINE_UNAVAILABLE",
              message: "Explore the Major requires a valid Balanced plan with the same fixed graduation term."
            }
      };
    } else if (plannerTrackedYearLoad(balancedBaseline, 0) === 0 || Number(planningContext?.remainingYears || 0) <= 1) {
      exploreCandidateResult = {
        variant: exploreVariant,
        selected: null,
        reserve: [],
        attempts: [],
        strategySuppression: {
          code: "EXPLORE_NO_LIGHTER_FIRST_YEAR",
          message: "The selected Balanced plan already has no planner-tracked work in the first planned year, so no lighter Explore the Major plan is possible."
        }
      };
    } else {
      exploreCandidateResult = buildCandidate(
        planningContext,
        exploreVariant,
        graduationPriorityEligible,
        normalContextKind,
        balancedBaseline
      );
    }
  }
  const normalCandidateResults = [balancedCandidateResult, ...(exploreCandidateResult ? [exploreCandidateResult] : [])];
  const earlyCandidateResult = earlyContext
    ? buildCandidate(earlyContext, EARLY_GRADUATION_VARIANT, true, "early-graduation-horizon")
    : null;
  const candidateResults = [
    ...normalCandidateResults,
    ...(earlyCandidateResult ? [earlyCandidateResult] : [])
  ];
  const semanticOwners = new Map();
  const convergences = [];
  const selectedResults = candidateResults.map(result => (
    result.reserve.length || result.selected?.validation?.valid
      ? selectDistinctRepresentative(result, semanticOwners, convergences)
      : result
  ));
  const normalSelectedCandidates = selectedResults
    .filter(result => result.variant.strategy !== "one-year-early")
    .map(result => result.selected)
    .filter(plan => plan?.validation?.valid);
  const earlySelectedCandidate = selectedResults
    .filter(result => result.variant.strategy === "one-year-early")
    .map(result => result.selected)
    .find(plan => plan?.validation?.valid) || null;
  const earliestNormalCapstoneYearIndex = normalSelectedCandidates.length
    ? Math.min(...normalSelectedCandidates.map(capstoneYearIndex))
    : Number.POSITIVE_INFINITY;
  const distinctCandidates = normalSelectedCandidates
    .filter(plan => capstoneYearIndex(plan) <= earliestNormalCapstoneYearIndex)
    .sort(compareEconomicsPlans);
  const normalDisplayLimit = ["freshman", "sophomore"].includes(standing) ? 2 : 1;
  const plans = [
    ...distinctCandidates.slice(0, normalDisplayLimit),
    ...(earlySelectedCandidate ? [earlySelectedCandidate] : [])
  ];

  const displayedIds = new Set(plans.map(plan => plan.id));
  const convergenceById = new Map(convergences.map(item => [item.convergedPlanId, item]));
  const candidateOutcomes = selectedResults.map(result => {
    const plan = result.selected || result.attempts.at(-1) || null;
    const displayed = Boolean(plan && displayedIds.has(plan.id));
    const substitute = result.selected?.selectionReason === "NEXT_DISTINCT_RESERVE";
    const pool = plan?.candidatePool || null;
    let suppressionReason = null;
    if (result.strategySuppression) suppressionReason = result.strategySuppression;
    else if (!result.reserve.length && plan?.search?.complete === false) suppressionReason = {
      code: "SEARCH_INCOMPLETE",
      message: plan?.strategyEligibility?.eligible === false
        ? "No qualifying Explore the Major incumbent was found before the deterministic search limit. This does not prove that no qualifying plan exists."
        : SEARCH_INCOMPLETE_MESSAGE
    };
    else if (!plan?.validation?.valid) suppressionReason = {
      code: plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? "SEARCH_INCOMPLETE" : "NOT_FEASIBLE",
      message: plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE
        ? SEARCH_INCOMPLETE_MESSAGE
        : plan?.unscheduled?.[0]?.reason || plan?.validation?.errors?.[0] || "The candidate does not satisfy the planning rules."
    };
    else if (!result.reserve.length && plan?.strategyEligibility?.eligible === false) suppressionReason = {
      code: plan.strategyEligibility.reason === "EXPLORE_NOT_LIGHTER_THAN_BALANCED"
        ? "EXPLORE_NO_LIGHTER_PLAN"
        : "EXPLORE_NO_VALID_DISTINCT_PLAN",
      message: plan.strategyEligibility.reason === "EXPLORE_NOT_LIGHTER_THAN_BALANCED"
        ? "The exhaustive bounded search found no final-valid plan with a lighter first planned year than Balanced."
        : "The exhaustive bounded search found no final-valid lighter plan that was materially distinct from Balanced."
    };
    else if (!result.selected && convergenceById.has(result.variant.id)) suppressionReason = {
      code: "SEMANTIC_CONVERGENCE",
      message: convergenceById.get(result.variant.id).message
    };
    else if (!displayed && result.variant.strategy !== "one-year-early" && plan?.validation?.valid && capstoneYearIndex(plan) > earliestNormalCapstoneYearIndex) suppressionReason = {
      code: "LATER_CAPSTONE_FALLBACK_NOT_NEEDED",
      message: "This alternative places ECO 461 in a later senior Winter even though an earlier eligible senior Winter is feasible."
    };
    else if (!displayed) suppressionReason = {
      code: standing === "senior" ? "LOWER_SENIOR_RANK" : "DISPLAY_LIMIT",
      message: standing === "senior"
        ? "A safer or more balanced completion schedule ranked higher."
        : "A higher-ranked distinct plan fills the standing-specific display limit."
    };
    return {
      id: result.variant.id,
      label: result.variant.label,
      status: plan?.feasibilityStatus || FEASIBILITY_STATUS.NOT_FEASIBLE,
      displayed,
      selectedCandidateRank: result.selected?.candidateRank || null,
      reserveCandidatesAvailable: result.selected?.candidateRank
        ? Math.max(0, result.reserve.length - result.selected.candidateRank)
        : result.reserve.length,
      candidatePool: pool,
      substitutionReason: substitute ? "NEXT_DISTINCT_RESERVE" : null,
      suppressionReason,
      reasons: displayed || plan?.validation?.valid
        ? (substitute
            ? [{ code: "NEXT_DISTINCT_RESERVE", message: `${result.variant.label} uses its next-best distinct validated schedule.` }]
            : (suppressionReason ? [suppressionReason] : []))
        : uniquePlanningGaps([
            ...(plan?.unscheduled || []),
            ...(plan?.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? [] : (plan?.validation?.errors || []))
          ], args.mapping?.requirements || [])
    };
  });
  const expectedPlanCount = normalDisplayLimit + (earlyContext ? 1 : 0);
  const planSetValidation = validatePlanSet(plans);
  const allAttemptedPlans = selectedResults.map(result => result.selected || result.attempts.at(-1)).filter(Boolean);
  const hasIncompleteSearch = allAttemptedPlans.some(plan => plan.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE);
  const planningGaps = uniquePlanningGaps([
    ...(plans.length ? [] : allAttemptedPlans.flatMap(plan => plan.unscheduled || [])),
    ...(plans.length ? [] : allAttemptedPlans.flatMap(plan => (
      plan.feasibilityStatus === FEASIBILITY_STATUS.SEARCH_INCOMPLETE ? [] : (plan.validation?.errors || [])
    ))),
    ...convergences,
    ...(plans.length < expectedPlanCount ? [{
      code: "FEWER_THAN_EXPECTED_VALID_PLANS",
      message: plans.length
        ? displayMessage(policyBundle.messages, "noPlan.onlyOne")
        : hasIncompleteSearch
          ? SEARCH_INCOMPLETE_MESSAGE
          : displayMessage(policyBundle.messages, "noPlan.noneFits")
    }] : [])
  ], args.mapping?.requirements || []).filter(item => item.code !== "FEWER_THAN_EXPECTED_VALID_PLANS"
    || !candidateOutcomes.some(outcome => outcome.reasons?.some(reason => reason.code === "NO_COMPLETE_ASSIGNMENT")));
  const plansWithChoices = annotateEconomicsPlanChoices({
    plans,
    student: args.student || {},
    mapping: args.mapping,
    schedule: args.schedule,
    prerequisites: args.prerequisites || {},
    courseCatalog: args.courseCatalog || [],
    context: planningContext,
    policyBundle
  });
  if (!plansWithChoices.length && metricsDiagnostics && !args._approvedOverloadDiagnostic) {
    const diagnosticStudent = { ...(args.student || {}), termLoadOverrides: { ...(args.student?.termLoadOverrides || {}) } };
    for (const slot of buildPlanningSlots(planningContext).filter(item => !item.isSummer && item.newCoursesAllowed !== false)) {
      const existing = diagnosticStudent.termLoadOverrides[slot.id] || {};
      if (existing.advisorApproval === "NOT_APPROVED" || existing.academicProbationStatus === "ON_ACADEMIC_PROBATION") continue;
      diagnosticStudent.termLoadOverrides[slot.id] = {
        ...existing,
        advisorApproval: "APPROVED",
        academicProbationStatus: "NOT_ON_ACADEMIC_PROBATION"
      };
    }
    const approvedCeilingSearch = buildEconomicsTermPlans({ ...args, student: diagnosticStudent, _approvedOverloadDiagnostic: true, _markedPrerequisiteDiagnostic: true });
    metricsDiagnostics.approvedOverloadSearchFoundPlan = approvedCeilingSearch.plans.length > 0;
  }
  if (!plansWithChoices.length && metricsDiagnostics && !args._withoutReservationDiagnostic
    && Object.values(args.student?.reservedCourseUnits || {}).some(value => Number(value) > 0)) {
    const reservationFreeStudent = { ...(args.student || {}), reservedCourseUnits: {} };
    const reservationFreeSearch = buildEconomicsTermPlans({ ...args, student: reservationFreeStudent, _withoutReservationDiagnostic: true, _markedPrerequisiteDiagnostic: true });
    metricsDiagnostics.reservedRoomSearchFoundPlan = reservationFreeSearch.plans.length > 0;
  }
  // owner-unmarked-prerequisite-2026-11-26: when no plan fits and a marked course has an unmarked
  // prerequisite, plan again with that prerequisite counted as done. The no-plan message asks the student
  // to mark it only when this second search finds a plan.
  if (!plansWithChoices.length && metricsDiagnostics && !args._markedPrerequisiteDiagnostic && typeof args.remapStudent === "function") {
    const unmarked = unmarkedPrerequisites(args.student?.courses || [], policyBundle?.rules || []);
    if (unmarked.length) {
      const added = [...new Set(unmarked.map(item => item.gap.options[0]))];
      const markedStudent = { ...(args.student || {}), courses: [...(args.student?.courses || []), ...added.map(code => ({ code, status: "completed" }))] };
      const markedSearch = buildEconomicsTermPlans({ ...args, student: markedStudent, mapping: args.remapStudent(markedStudent),
        _markedPrerequisiteDiagnostic: true, _approvedOverloadDiagnostic: true, _withoutReservationDiagnostic: true });
      metricsDiagnostics.markedPrerequisiteSearchFoundPlan = markedSearch.plans.length > 0;
    }
  }
  return {
    context: planningContext,
    earlyGraduationContext: earlyContext,
    plans: plansWithChoices,
    candidateOutcomes,
    convergences,
    planningGaps,
    planSetValidation: { ...planSetValidation, displayedPlanCount: plans.length },
    ...(metricsDiagnostics ? { metricsDiagnostics } : {})
  };
}
