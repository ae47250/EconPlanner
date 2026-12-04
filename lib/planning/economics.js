import { financeCoursesNeedingPetition } from "../catalog/planning-requirements-note.js";
import { resolvePlanningContext } from "./horizon.js";
import { runtimeEconomicsSchedule, runtimePolicyBundle } from "../policy/compat-normalized.js";
import { normalizeEconomicsSchedule } from "./scheduleProvider.js";
import { solveEconomicsTermPlan, TERM_SOLVER_NODE_LIMIT, TERM_SOLVER_SOLUTION_BUDGET } from "./termSolver.js";
export { exploreAnnualTargets as explorePreferredYearTargets } from "./distribution.js";
import { EARLY_GRADUATION_VARIANT, PLAN_VARIANTS, annualCourseCounts, distributionDesignLabel, isEconomicCourse, normalizedAcademicYear, planSlotsFor, remainingRequirements } from "./economicsBasics.js";
import { semanticPlanSignature } from "./planComparison.js";
import { SEARCH_INCOMPLETE_MESSAGE, candidatePoolSummary, combineSearchDiagnostics, roundDiagnosticDuration, solverDiagnostic } from "./searchDiagnostics.js";
import { CANDIDATE_POOL_LIMIT, ECONOMICS_LOAD_PREFERENCE, FINAL_VALIDATOR_RESCUE_BUDGET_SHARE, NORMAL_RELAXED_RESCUE_BUDGET_SHARE, ONLY_REMAINING_CAPSTONE_PLACEMENT, PREFERRED_SEARCH_BUDGET_SHARE, assessStrategyEligibility, buildDistribution, canonicalPlanningRuleSummaries, compareStrategyCandidates, completedCourseSet, diagnosticsNow, exploreFirstRequirementPriority, financePreferenceRank, finishGeneratedPlan, materializeSolverCandidate, offsetSolutionDiscovery, planSafetyMetrics, planSignature, plannerTrackedYearLoad, strategyScore, withCatalogApplicability } from "./planBuildSteps.js";

export function buildEconomicsTermPlan({
  student = {},
  mapping,
  schedule: _schedule,
  prerequisites = {},
  courseCatalog = [],
  planningContext = null,
  planVariant = PLAN_VARIANTS[0],
  allowConcurrentMath = false,
  planningMode = "standard",
  nodeLimit = TERM_SOLVER_NODE_LIMIT,
  candidateLimit = CANDIDATE_POOL_LIMIT,
  solutionBudget = TERM_SOLVER_SOLUTION_BUDGET,
  strategyBaseline = null,
  metricsDiagnostics = null,
  diagnosticContext = null,
  policyBundle = runtimePolicyBundle()
}) {
  const baseContext = planningContext || (student.planCreationDate ? resolvePlanningContext(student) : null);
  const context = baseContext ? withCatalogApplicability(baseContext, student, policyBundle) : null;
  if (context?.isTransferStudent && !context.transferValidation.valid) return null;
  const effectiveStrategyBaseline = planVariant.strategy === "explore-first" && !strategyBaseline
    ? buildEconomicsTermPlan({
        student,
        mapping,
        schedule: _schedule,
        prerequisites,
        courseCatalog,
        planningContext: context,
        planVariant: PLAN_VARIANTS.find(variant => variant.strategy === planVariant.eligibility?.baselineStrategyId),
        allowConcurrentMath,
        planningMode,
        nodeLimit,
        candidateLimit,
        solutionBudget,
        policyBundle
      })
    : strategyBaseline;
  const normalizedSchedule = normalizeEconomicsSchedule(runtimeEconomicsSchedule());
  const slots = planSlotsFor(student, context, mapping, courseCatalog, policyBundle).map(slot => ({
    ...slot,
    academicYear: slot.academicYear || normalizedAcademicYear(normalizedSchedule?.academicYear)
  }));
  const unresolvedItems = remainingRequirements(mapping);
  const distribution = buildDistribution(unresolvedItems.length, context, planVariant, slots, effectiveStrategyBaseline);
  const requirementPriority = exploreFirstRequirementPriority(student, planVariant, context);
  const searchLimit = Math.max(1, Number(nodeLimit) || TERM_SOLVER_NODE_LIMIT);
  const preferredSearchLimit = Math.max(1, Math.min(
    searchLimit,
    Math.floor(searchLimit * PREFERRED_SEARCH_BUDGET_SHARE)
  ));
  const solverSolutionBudget = Math.max(1, Math.min(
    TERM_SOLVER_SOLUTION_BUDGET,
    Number(solutionBudget) || TERM_SOLVER_SOLUTION_BUDGET
  ));
  const runSearch = (stage, input) => {
    const startedAt = diagnosticsNow();
    const result = solveEconomicsTermPlan(input);
    Object.defineProperty(result.search, "durationMs", {
      value: roundDiagnosticDuration(diagnosticsNow() - startedAt),
      enumerable: false,
      configurable: true
    });
    if (metricsDiagnostics?.searchAttempts) {
      metricsDiagnostics.searchAttempts.push(solverDiagnostic(result, {
        ...(diagnosticContext || {}),
        strategyId: planVariant.id,
        strategyLabel: planVariant.label,
        strategy: planVariant.strategy,
        planningMode,
        allowConcurrentMath,
        approvalMode: allowConcurrentMath ? "DOCUMENTED_CONCURRENCY_ALLOWED" : "STRICT_PREREQUISITES",
        concurrencyMode: allowConcurrentMath ? "ALLOW_APPROVED_CONCURRENCY" : "NO_CONCURRENCY",
        innerSearchStage: stage
      }, diagnosticsNow() - startedAt));
    }
    return result;
  };
  const loadPreferenceSearch = ECONOMICS_LOAD_PREFERENCE?.aboveMaximumOnlyWhenNoValidPlanWithinPreferenceMeetsTarget
    ? runSearch("economics-load-preference", {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        courseCatalog,
        slots,
        context,
        distribution,
        planVariant,
        planningMode,
        allowConcurrentMath,
        policyBundle,
        requireAnnualCoverage: false,
        requireTargetDistribution: false,
        preferredEconomicsCourseLimit: Number(ECONOMICS_LOAD_PREFERENCE.preferredMaximumPerTerm || 2),
        nodeLimit: searchLimit,
        solutionBudget: solverSolutionBudget,
        ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
      }) : null;
  const completedBeforePlan = completedCourseSet(student);
  const onlyReadyCapstoneRemains = ONLY_REMAINING_CAPSTONE_PLACEMENT?.earliestEligibleWinter
    && context?.effectiveStanding === "senior"
    && unresolvedItems.length === 1
    && unresolvedItems[0].requirementId === "eco-461"
    && ["ECO 213", "ECO 214"].every(code => completedBeforePlan.has(code))
    && ["ECO 257", "MAT 217", "PSY 217"].some(code => completedBeforePlan.has(code));
  const distributionSearch = !onlyReadyCapstoneRemains || !loadPreferenceSearch?.solution ? runSearch("preferred-distribution", {
    student,
    mapping,
    schedule: normalizedSchedule,
    prerequisites,
    courseCatalog,
    slots,
    context,
    distribution,
    planVariant,
    planningMode,
    allowConcurrentMath,
    policyBundle,
    requireAnnualCoverage: true,
    requireTargetDistribution: true,
    nodeLimit: preferredSearchLimit,
    solutionBudget: solverSolutionBudget,
    ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
  }) : null;
  const withinEconomicsPreference = entry => (entry.plan.terms || []).every(term =>
    (term.courses || []).filter(course => isEconomicCourse(course.course)).length
      <= Number(ECONOMICS_LOAD_PREFERENCE?.preferredMaximumPerTerm || 2));
  const preferredSolutions = (distributionSearch?.solutions || []).filter(withinEconomicsPreference);
  const loadHasPreferredFinance = (loadPreferenceSearch?.solutions || []).some(item =>
    financePreferenceRank(item.plan, student) === 0);
  // owner-eco321-petition-2026-11-26: when every on-target plan uses a finance course this student's
  // catalog accepts only by petition, and a plan with a confirmed ECO 321 exists, let the ranking
  // compare them (ECO 321 then comes before yearly fit).
  const petitionCourses = financeCoursesNeedingPetition(context || {});
  const onTargetNeedsPetition = petitionCourses.size > 0 && preferredSolutions.length > 0
    && preferredSolutions.every(item => financePreferenceRank(item.plan, student) !== 0
      && (item.plan.terms || []).some(term => (term.courses || []).some(course =>
        course.requirementId === "finance" && petitionCourses.has(course.course))));
  const financeBeforeYearlyFit = planVariant.strategy === "one-year-early" || onTargetNeedsPetition;
  const preferredSearch = loadPreferenceSearch?.solution
    ? preferredSolutions.length && (!financeBeforeYearlyFit || !loadHasPreferredFinance)
      ? { ...distributionSearch, solution: preferredSolutions[0].plan, solutions: preferredSolutions }
      : loadPreferenceSearch
    : distributionSearch;
  let selectedSearch = preferredSearch;
  let preferredDistributionException = null;
  let annualDistributionException = null;
  if (!preferredSearch.solution) {
    const rescueReason = preferredSearch.search.complete === false
      ? "NORMAL_SEARCH_INCOMPLETE_WITHOUT_INCUMBENT"
      : "NORMAL_SEARCH_ZERO_SOLUTIONS";
    const preferredNodes = Number(preferredSearch.search.nodesVisited || 0);
    const normalRelaxedLimit = Math.max(1, Math.min(
      searchLimit - preferredNodes,
      Math.floor(searchLimit * NORMAL_RELAXED_RESCUE_BUDGET_SHARE)
    ));
    const normalRelaxedRaw = runSearch("soft-preference-rescue", {
      student,
      mapping,
      schedule: normalizedSchedule,
      prerequisites,
      courseCatalog,
      slots,
      context,
      distribution,
      planVariant,
      planningMode,
      allowConcurrentMath,
      policyBundle,
      requireAnnualCoverage: false,
      requireTargetDistribution: false,
      nodeLimit: normalRelaxedLimit,
      solutionBudget: solverSolutionBudget,
      searchStrategy: "normal",
      ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
    });
    const normalRelaxedSearch = offsetSolutionDiscovery(
      normalRelaxedRaw,
      preferredNodes,
      preferredSearch.search.durationMs
    );
    selectedSearch = {
      ...normalRelaxedSearch,
      search: combineSearchDiagnostics(
        preferredSearch,
        normalRelaxedSearch,
        preferredNodes + normalRelaxedLimit,
        { innerSearchStage: "preferred-distribution", annualCoverageRequired: true, preferredDistributionRequired: true },
        {
          innerSearchStage: "soft-preference-rescue",
          annualCoverageRequired: false,
          preferredDistributionRequired: false,
          rescue: true,
          rescueReason,
          searchStrategy: "normal",
          softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
        }
      )
    };
    if (normalRelaxedSearch.search.complete) {
      selectedSearch.search.complete = true;
      selectedSearch.search.rescueExhaustiveForRelaxedSuperset = true;
    }
    selectedSearch.search.rescueTriggered = true;
    if (!normalRelaxedSearch.solution && normalRelaxedSearch.search.complete === false) {
      const priorNodes = preferredNodes + Number(normalRelaxedSearch.search.nodesVisited || 0);
      const priorDurationMs = Number(preferredSearch.search.durationMs || 0) + Number(normalRelaxedSearch.search.durationMs || 0);
      const rescueLimit = Math.max(1, searchLimit - priorNodes);
      const rescueRaw = runSearch("same-solver-rescue", {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        courseCatalog,
        slots,
        context,
        distribution,
        planVariant,
        planningMode,
        allowConcurrentMath,
        policyBundle,
        requireAnnualCoverage: false,
        requireTargetDistribution: false,
        nodeLimit: rescueLimit,
        solutionBudget: solverSolutionBudget,
        searchStrategy: "rescue",
        ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
      });
      const rescueSearch = offsetSolutionDiscovery(rescueRaw, priorNodes, priorDurationMs);
      selectedSearch = {
        ...rescueSearch,
        search: combineSearchDiagnostics(
          selectedSearch,
          rescueSearch,
          searchLimit,
          {},
          {
            innerSearchStage: "same-solver-rescue",
            annualCoverageRequired: false,
            preferredDistributionRequired: false,
            rescue: true,
            rescueReason,
            searchStrategy: "rescue",
            softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
          }
        )
      };
      if (rescueSearch.search.complete) {
        selectedSearch.search.complete = true;
        selectedSearch.search.rescueExhaustiveForRelaxedSuperset = true;
      }
      selectedSearch.search.rescueTriggered = true;
    }
    if (selectedSearch.solution) {
      const actualYearCounts = annualCourseCounts(selectedSearch.solution, distribution.targetYearCounts);
      const allowedAnnualDistance = distribution.targetYearCounts.reduce((sum, target, yearIndex) => (
        sum + Math.abs(target - actualYearCounts[yearIndex])
      ), 0);
      preferredDistributionException = {
        code: "PREFERRED_DISTRIBUTION_EXCEPTION",
        allowedAnnualDistance,
        targetYearCounts: [...distribution.targetYearCounts],
        actualYearCounts,
        message: preferredSearch.search.complete
          ? `The exact ${distributionDesignLabel(distribution.strategy)} yearly distribution is not feasible under the current prerequisite and offering sequence. This plan uses a validated alternative distribution.`
          : `This validated plan uses an alternative to the preferred ${distributionDesignLabel(distribution.strategy)} yearly distribution because the preference is nonblocking.`
      };
      annualDistributionException = {
        code: "ANNUAL_DISTRIBUTION_EXCEPTION",
        message: "This validated plan uses an alternative to the nonblocking annual-distribution preference."
      };
    }
  }
  if (selectedSearch === loadPreferenceSearch) {
    const actualYearCounts = annualCourseCounts(selectedSearch.solution, distribution.targetYearCounts);
    const allowedAnnualDistance = distribution.targetYearCounts.reduce((sum, target, yearIndex) => (
      sum + Math.abs(target - actualYearCounts[yearIndex])
    ), 0);
    if (allowedAnnualDistance > 0 && !(onlyReadyCapstoneRemains && ONLY_REMAINING_CAPSTONE_PLACEMENT.spreadExceptionNote === false)) {
      preferredDistributionException = {
        code: "PREFERRED_DISTRIBUTION_EXCEPTION",
        allowedAnnualDistance,
        targetYearCounts: [...distribution.targetYearCounts],
        actualYearCounts,
        message: "This plan changes the usual yearly spread to keep at most two Economics courses per term."
      };
      annualDistributionException = {
        code: "ANNUAL_DISTRIBUTION_EXCEPTION",
        message: "This plan changes the usual yearly spread to keep at most two Economics courses per term."
      };
    }
  }
  selectedSearch.search.limit = searchLimit;

  const solutionTerms = selectedSearch.solution?.terms || slots.map(slot => ({
    slotId: slot.id,
    term: slot.label,
    displayTerm: slot.displayTerm || slot.termKey,
    academicYear: slot.academicYear || normalizedAcademicYear(normalizedSchedule?.academicYear),
    termKey: slot.termKey,
    scheduleTerm: slot.scheduleTerm,
    yearIndex: slot.yearIndex,
    absoluteStandingIndex: slot.absoluteStandingIndex,
    seniorStandingBasis: slot.seniorStandingBasis,
    isCurrentTerm: Boolean(slot.isCurrentTerm),
    inProgressPrerequisitesAvailable: slot.inProgressPrerequisitesAvailable,
    isSummer: slot.isSummer,
    courses: [...(slot.fixedCourses || [])]
  })).filter(term => !term.isSummer);
  const placedRequirementIds = new Set(solutionTerms.flatMap(term => term.courses.map(course => course.requirementId)));
  const unscheduled = selectedSearch.solution ? [] : unresolvedItems
    .filter(item => !placedRequirementIds.has(item.requirementId))
    .map(item => ({
      requirementId: item.requirementId,
      label: item.label,
      course: (item.options || []).join(" / ") || item.label,
      targetTerm: context?.expectedGraduationTerm || "your graduation target",
      reason: selectedSearch.failure === "SEARCH_INCOMPLETE"
        ? SEARCH_INCOMPLETE_MESSAGE
        : "The required courses do not fit in the terms in your plan.",
      individuallyBlocked: !selectedSearch.domains?.get(item.requirementId)?.length
    }));
  const actualYearCounts = distribution.targetYearCounts.map((targetCount, yearIndex) => ({
    yearIndex,
    targetCount,
    actualCount: solutionTerms.filter(term => term.yearIndex === yearIndex)
      .reduce((sum, term) => sum + term.courses.length, 0)
  }));
  const actualTermCounts = Object.fromEntries(Object.keys(distribution.targetTermCounts).map(slotId => [
    slotId,
    {
      targetCount: distribution.targetTermCounts[slotId],
      actualCount: solutionTerms.find(term => term.slotId === slotId)?.courses.length || 0
    }
  ]));
  const advisorChecks = solutionTerms.flatMap(term => term.courses.flatMap(course => (
    course.approvalRequired || []
  ).map(approval => ({ course: course.course, term: term.term, reason: approval.message }))));
  if (selectedSearch.failure === "SEARCH_INCOMPLETE") advisorChecks.push({
    course: "Plan search",
    term: null,
    reason: SEARCH_INCOMPLETE_MESSAGE
  });
  const summerFallbacks = solutionTerms.flatMap(term => term.courses
    .filter(course => course.source === "summer-last-resort")
    .map(course => ({
      course: course.course,
      term: term.term,
      reason: "Regular-term placement was not sufficient under the current prerequisites and schedule."
    })));
  const plan = {
    id: planVariant.id,
    label: planVariant.label,
    description: planningMode === "graduation_priority"
      ? "Graduation-priority pacing permits a heavier Economics load only when it is needed to reach the selected graduation term."
      : planVariant.description,
    academicYear: normalizedSchedule?.academicYear || null,
    isEarlyGraduation: Boolean(context?.earlyGraduation),
    isExtendedGraduation: Boolean(context?.extendedGraduation),
    planningMode,
    planningContext: context,
    distribution: { ...distribution, actualYearCounts, actualTermCounts },
    preferredDistributionException,
    terms: solutionTerms,
    unscheduled,
    advisorChecks,
    summerFallbacks,
    annualDistributionException,
    solverMetrics: selectedSearch.metrics,
    solverFailure: selectedSearch.failure,
    search: {
      ...selectedSearch.search,
      failure: selectedSearch.failure,
      solutionFound: Boolean(selectedSearch.solution)
    },
    rules: canonicalPlanningRuleSummaries()
  };
  finishGeneratedPlan(plan, {
    student, mapping, schedule: normalizedSchedule, prerequisites, context, policyBundle, advisorChecks,
    reachedSearchLimit: Boolean(selectedSearch.search.terminationReason === "NODE_LIMIT" && selectedSearch.solution),
    scheduleVerifiedOn: normalizedSchedule?.provider?.verifiedOn || null
  });

  let rawSolutions = selectedSearch.solutions?.length
    ? selectedSearch.solutions
    : selectedSearch.solution
      ? [{
          plan: selectedSearch.solution,
          metrics: selectedSearch.metrics || {},
          signature: planSignature(plan)
        }]
      : [];
  let materialized = rawSolutions.map(solution => materializeSolverCandidate(plan, solution, {
    student,
    mapping,
    schedule: normalizedSchedule,
    prerequisites,
    context,
    policyBundle
  }));
  if (rawSolutions.length > 0 && !materialized.some(candidate => candidate.validation.valid)) {
    const priorNodes = Number(selectedSearch.search?.nodesVisited || 0);
    const priorDurationMs = Number(selectedSearch.search?.durationMs || 0);
    const remainingNodeBudget = Math.max(0, searchLimit - priorNodes);
    const finalValidatorRescueLimit = Math.min(
      remainingNodeBudget,
      Math.max(1, Math.floor(searchLimit * FINAL_VALIDATOR_RESCUE_BUDGET_SHARE))
    );
    if (finalValidatorRescueLimit > 0) {
    const finalValidatorRescueRaw = runSearch("final-validator-rescue", {
      student,
      mapping,
      schedule: normalizedSchedule,
      prerequisites,
      courseCatalog,
      slots,
      context,
      distribution,
      planVariant,
      planningMode,
      allowConcurrentMath,
      policyBundle,
      requireAnnualCoverage: false,
      requireTargetDistribution: false,
      nodeLimit: finalValidatorRescueLimit,
      solutionBudget: solverSolutionBudget,
      excludedSolutionSignatures: rawSolutions.map(solution => solution.signature).filter(Boolean),
      searchStrategy: "rescue",
      ...(requirementPriority ? { requirementPriority, prioritizeEarlyRequirements: true } : {})
    });
    const finalValidatorRescue = offsetSolutionDiscovery(
      finalValidatorRescueRaw,
      priorNodes,
      priorDurationMs
    );
    selectedSearch.search = combineSearchDiagnostics(
      selectedSearch,
      finalValidatorRescue,
      priorNodes + finalValidatorRescueLimit,
      {},
      {
        innerSearchStage: "final-validator-rescue",
        annualCoverageRequired: false,
        preferredDistributionRequired: false,
        rescue: true,
        rescueReason: "NORMAL_SEARCH_FINAL_VALIDATOR_ZERO",
        searchStrategy: "rescue",
        softConstraintsRelaxed: ["PREFERRED_DISTRIBUTION", "ANNUAL_COVERAGE"]
      }
    );
    selectedSearch.search.rescueTriggered = true;
    selectedSearch.search.finalValidatorZeroRescue = true;
    const rescueSolutions = finalValidatorRescue.solutions || [];
    rawSolutions = [...rawSolutions, ...rescueSolutions];
    materialized = [
      ...materialized,
      ...rescueSolutions.map(solution => materializeSolverCandidate(plan, solution, {
        student,
        mapping,
        schedule: normalizedSchedule,
        prerequisites,
        context,
        policyBundle
      }))
    ];
    }
  }
  const finalExact = new Map();
  let finalExactDuplicatesRemoved = 0;
  for (const candidate of materialized) {
    if (!candidate.validation.valid) continue;
    const signature = planSignature(candidate);
    if (finalExact.has(signature)) {
      finalExactDuplicatesRemoved += 1;
      continue;
    }
    finalExact.set(signature, candidate);
  }
  const finalValid = [...finalExact.values()];
  const rejected = materialized.filter(candidate => !candidate.validation.valid);
  const strategyIneligibleReasons = {};
  const eligibleFinalValid = finalValid.filter(candidate => {
    const assessment = assessStrategyEligibility(candidate, planVariant, effectiveStrategyBaseline);
    candidate.strategyEligibility = assessment;
    if (!assessment.eligible) {
      strategyIneligibleReasons[assessment.reason] = Number(strategyIneligibleReasons[assessment.reason] || 0) + 1;
    }
    return assessment.eligible;
  });
  const semanticGroups = new Map();
  let semanticDuplicatesRemoved = 0;
  for (const candidate of eligibleFinalValid) {
    const signature = semanticPlanSignature(candidate);
    const existing = semanticGroups.get(signature);
    if (!existing) {
      semanticGroups.set(signature, candidate);
      continue;
    }
    semanticDuplicatesRemoved += 1;
    if (compareStrategyCandidates(candidate, existing, { planVariant, student, prerequisites }) < 0) {
      semanticGroups.set(signature, candidate);
    }
  }
  const rankedCandidates = [...semanticGroups.values()]
    .sort((left, right) => compareStrategyCandidates(left, right, { planVariant, student, prerequisites }))
    .slice(0, Math.max(1, Number(candidateLimit) || CANDIDATE_POOL_LIMIT));
  const candidatePool = candidatePoolSummary(
    selectedSearch.search,
    finalValid,
    eligibleFinalValid,
    rankedCandidates,
    rejected,
    finalExactDuplicatesRemoved,
    semanticDuplicatesRemoved,
    strategyIneligibleReasons
  );
  for (const [index, candidate] of rankedCandidates.entries()) {
    candidate.candidateRank = index + 1;
    candidate.strategyScore = strategyScore(candidate, { planVariant, student, prerequisites });
    candidate.safetyScore = planSafetyMetrics(candidate);
    candidate.candidatePool = candidatePool;
    candidate.search = {
      ...candidate.search,
      ...selectedSearch.search,
      firstFinalValidatorPlanNode: candidatePool.firstFinalValidatorPlanNode,
      incumbentPreservedAtLimit: candidatePool.incumbentPreservedAtLimit
    };
    Object.defineProperty(candidate.search, "timeToFirstFinalValidatorPlanMs", {
      value: candidatePool.timeToFirstFinalValidatorPlanMs,
      enumerable: false,
      configurable: true
    });
    if (candidate.feasibility) candidate.feasibility.search = candidate.search;
  }
  const selected = rankedCandidates[0] || plan;
  selected.strategyEligibility = rankedCandidates[0]?.strategyEligibility || {
    eligible: planVariant.strategy !== "explore-first",
    reason: Object.keys(strategyIneligibleReasons).sort()[0] || null,
    baselineFirstYearLoad: effectiveStrategyBaseline ? plannerTrackedYearLoad(effectiveStrategyBaseline, 0) : null,
    candidateFirstYearLoad: planVariant.strategy === "explore-first" ? plannerTrackedYearLoad(plan, 0) : null
  };
  selected.candidatePool = candidatePool;
  Object.defineProperty(selected, "_candidateReserve", {
    value: rankedCandidates,
    enumerable: false,
    configurable: true
  });
  return selected;
}

export {
  EARLY_GRADUATION_VARIANT,
  PLAN_VARIANTS,
  compareStrategyCandidates as compareCp5ReferenceCandidates,
  materializeSolverCandidate as materializeCp5ReferenceCandidate,
  planSignature as exactPlanSignature
};
