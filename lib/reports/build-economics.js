import { applyHanoverOnlyCourseRule } from "../planning/hanover-only-courses.js";
import { availableCatalogYears, loadCatalog } from "../catalog/load.js";
import { CATALOG_APPLICABILITY_STATUS, resolveCatalogApplicability } from "../catalog/applicability.js";
import { mapStudentToProgram } from "../assignment/solve.js";
import { analyzeFeasibility } from "../planning/feasibility.js";
import { buildEconomicsTermPlans } from "../planning/planSet.js";
import { annotateEconomicsPlanChoices } from "../planning/planChoices.js";
import { validateGeneratedPlan } from "../planning/planValidation.js";
import { PlanningInputError, validatePlanningInputs, selectedPlanContext, resolvePlanningContext } from "../planning/horizon.js";
import { buildEconomicsReport } from "./economics.js";
import { finishCheckedPlan } from "../planning/finish-checked-plan.js";
import { outOfTime } from "../planning/no-plan-presentation.js";

export async function buildEconomicsReportFromStudent(student = {}, preparedDate, selectedPlan = null, selectedPlans = [], { probe = false } = {}) {
  const inputValidation = validatePlanningInputs(student);
  const preparedValidation = validatePlanningInputs({ planCreationDate: preparedDate });
  const issues = [...inputValidation.issues, ...preparedValidation.issues.map(issue => ({ ...issue, field: "preparedDate" }))];
  if (issues.length) throw new PlanningInputError(issues);
  const catalogYears = await availableCatalogYears();
  const effectivePreparedDate = preparedDate || new Date().toISOString().slice(0, 10);
  const effectiveStudent = applyHanoverOnlyCourseRule(student.planCreationDate
    ? student
    : { ...student, planCreationDate: effectivePreparedDate });
  const planningContext = resolvePlanningContext(effectiveStudent);
  if (planningContext.isTransferStudent && !planningContext.transferValidation.valid) {
    throw new Error(planningContext.transferValidation.errors[0]);
  }
  if (!planningContext.planningValidation.valid) {
    throw new Error(planningContext.planningValidation.errors[0]);
  }
  const planningStudent = {
    ...effectiveStudent,
    expectedGraduationTerm: planningContext.expectedGraduationTerm
  };
  const requestedCatalogYear = planningContext.submittedMajorDeclarationCatalogYear
    || (!student.planCreationDate && student.entryCatalogYear
      ? String(student.entryCatalogYear).trim()
      : planningContext?.entryCatalogYear || String(effectiveStudent.entryCatalogYear || "").trim());
  const catalogApplicability = resolveCatalogApplicability({
    majorDeclarationCatalogYear: planningContext.submittedMajorDeclarationCatalogYear,
    entryCatalogYear: planningContext.entryCatalogYear,
    currentCatalogYear: planningContext.currentCatalogYear,
    availableCatalogYears: catalogYears
  });
  if (!catalogApplicability.appliedMajorCatalogYear) {
    throw new Error(`Economics report requires an authoritative published catalog snapshot at or before ${requestedCatalogYear || "the requested year"}.`);
  }
  const catalogResolution = {
    requestedCatalogYear,
    selectedCatalogYear: catalogApplicability.appliedMajorCatalogYear,
    catalogResolutionStatus: catalogApplicability.status === CATALOG_APPLICABILITY_STATUS.OWNER_DESIGNATED_MATCH
      ? "owner_designated_matches_incoming"
      : "owner_designated_flexible_requirements"
  };

  const catalog = await loadCatalog(catalogResolution.selectedCatalogYear);
  const authoritativePlanningContext = {...planningContext, catalogApplicability};
  const program = catalog.programs.find(item => item.id === "economics");
  const variant = catalog.variants.find(item => item.programId === "economics") || { id: "economics-base", programId: "economics", label: "Economics" };
  const mapping = mapStudentToProgram(
    { ...program, ...variant },
    catalog.requirementsByProgram.get("economics"),
    planningStudent,
    {policyBundle: catalog.policyBundle, catalogApplicability}
  );
  const feasibility = analyzeFeasibility({
    student: planningStudent,
    mapping,
    prerequisites: catalog.prerequisitesByProgram.get("economics"),
    policyBundle: catalog.policyBundle
  });
  const enrichedMapping = {
    ...mapping,
    missingPrerequisites: feasibility.missingPrerequisites,
    minimumRegularTerms: feasibility.minimumRegularTerms
  };
  let planBundle = null;
  let economicsPlan = null;
  if (selectedPlan) {
    const selectedContext = selectedPlanContext(authoritativePlanningContext, selectedPlan);
    if (!selectedContext) {
      throw new Error("The selected Economics plan no longer passes server validation.");
    }
    const validation = validateGeneratedPlan(selectedPlan, {
      student: planningStudent,
      mapping: enrichedMapping,
      collectDiagnostics: true,
      schedule: catalog.economicsSchedule,
      prerequisites: catalog.prerequisitesByProgram.get("economics"),
      context: selectedContext,
      policyBundle: catalog.policyBundle,
      enforcePlanIntegrity: true
    });
    if (!validation.valid) {
      throw new Error("The selected Economics plan no longer passes server validation.");
    }
    economicsPlan = {
      ...selectedPlan,
      validation,
      planningContext: selectedContext,
      warnings: validation.warnings,
      search: null,
      solverFailure: null,
      feasibility: null
    };
    economicsPlan.degreeRequirementInformation = validation.degreeRequirementInformation;
    economicsPlan.studentNotices = validation.studentNotices;
    economicsPlan.advisorNotifications = validation.advisorNotifications;
    finishCheckedPlan(economicsPlan, { validation, student: planningStudent,
      prerequisites: catalog.prerequisitesByProgram.get("economics"), policyBundle: catalog.policyBundle, search: null });
    economicsPlan.feasibility.search = null;
  } else {
    planBundle = buildEconomicsTermPlans({
      student: planningStudent,
      mapping: enrichedMapping,
      collectDiagnostics: true,
      schedule: catalog.economicsSchedule,
      prerequisites: catalog.prerequisitesByProgram.get("economics"),
      courseCatalog: catalog.economicsCourses,
      policyBundle: catalog.policyBundle,
      planningContext: authoritativePlanningContext,
      catalogApplicability,
      // Same re-check as the live route, so the PDF shows the same no-plan result as the screen.
      remapStudent: changedStudent => {
        const changedMapping = mapStudentToProgram({ ...program, ...variant }, catalog.requirementsByProgram.get("economics"),
          changedStudent, { policyBundle: catalog.policyBundle, catalogApplicability });
        const changedFeasibility = analyzeFeasibility({ student: changedStudent, mapping: changedMapping,
          prerequisites: catalog.prerequisitesByProgram.get("economics"), policyBundle: catalog.policyBundle });
        return { ...changedMapping, missingPrerequisites: changedFeasibility.missingPrerequisites, minimumRegularTerms: changedFeasibility.minimumRegularTerms };
      }
    });
    economicsPlan = planBundle.plans[0] || null;
  }
  if (!economicsPlan) {
    const report = buildEconomicsReport({student: planningStudent, mapping: enrichedMapping, schedule: catalog.economicsSchedule, economicsPlan: null, planBundle, courseCatalog: catalog.economicsCourses, policyBundle: catalog.policyBundle, preparedDate: effectivePreparedDate});
    // When the student is out of time, try the next two graduation years so they see which one works.
    // A missing mark, room the student can free, an unfinished search or a missing schedule are not about time.
    const searchable = !probe && !planningContext.isTransferStudent && outOfTime(report.economicsPlanResult);
    return searchable ? { ...report, laterGraduation: await laterGraduationThatFits(student, preparedDate, planningContext) } : report;
  }
  if (selectedPlan) {
    const comparisonPlans = (Array.isArray(selectedPlans) ? selectedPlans : [])
      .filter(plan => plan.id !== economicsPlan.id)
      .map(plan => {
        const peerContext = selectedPlanContext(authoritativePlanningContext, plan);
        if (!peerContext) return { ...plan, validation: { valid: false, errors: ["The comparison plan is no longer eligible."] } };
        return {
          ...plan,
          planningContext: peerContext,
          validation: validateGeneratedPlan(plan, {
            student: planningStudent,
            mapping: enrichedMapping,
            schedule: catalog.economicsSchedule,
            prerequisites: catalog.prerequisitesByProgram.get("economics"),
            context: peerContext,
            policyBundle: catalog.policyBundle,
            enforcePlanIntegrity: true
          })
        };
      });
    // Only the exported plan's edit menus are used; the others are still checked as peers.
    const choicePlans = annotateEconomicsPlanChoices({
      plans: [...comparisonPlans, economicsPlan],
      annotatePlanIds: [economicsPlan.id],
      student: planningStudent,
      mapping: enrichedMapping,
      collectDiagnostics: true,
      schedule: catalog.economicsSchedule,
      prerequisites: catalog.prerequisitesByProgram.get("economics"),
      courseCatalog: catalog.economicsCourses,
      context: authoritativePlanningContext,
      policyBundle: catalog.policyBundle
    });
    economicsPlan = choicePlans.find(plan => plan.id === economicsPlan.id) || economicsPlan;
  }
  const advisorAttention = [...new Map((economicsPlan.advisorNotifications || []).map(notice => [
    notice.code,
    {
      ...notice,
      findings: notice.materialDifferences || [],
      advisorNotice: notice
    }
  ])).values()];

  // The screen header names the one-year-early target only when that plan exists; the PDF does the same.
  const offeredPlans = [...(Array.isArray(selectedPlans) ? selectedPlans : []), ...(planBundle?.plans || []), economicsPlan];
  const earlyGraduationTarget = offeredPlans.find(plan => plan?.id === "one-year-early")?.planningContext?.expectedGraduationTerm || null;
  return buildEconomicsReport({
    earlyGraduationTarget,
    policyBundle: catalog.policyBundle,
    courseCatalog: catalog.economicsCourses,
    student: planningStudent,
    mapping: enrichedMapping,
    schedule: catalog.economicsSchedule,
    economicsPlan,
    planBundle,
    catalog: {
      requestedCatalogYear,
      selectedCatalogYear: catalogResolution.selectedCatalogYear,
      catalogResolutionStatus: catalogResolution.catalogResolutionStatus,
      catalogApplicability,
      advisorAttention
    },
    preparedDate: effectivePreparedDate
  });
}

async function laterGraduationThatFits(student, preparedDate, planningContext) {
  const standardYear = Number(String(planningContext.expectedGraduationTerm || "").match(/\d{4}/)?.[0]);
  if (!Number.isInteger(standardYear)) return null;
  let lastTried = null;
  for (const year of [standardYear + 1, standardYear + 2]) {
    try {
      const probe = await buildEconomicsReportFromStudent({ ...student, planningPace: "standard",
        customGraduationEnabled: true, customExpectedGraduationYear: year }, preparedDate, null, [], { probe: true });
      if (probe.selectedPlan) return { fits: true, term: `May ${year}` };
      lastTried = year;
    } catch {
      break; // A year past the planner's limit is not offered.
    }
  }
  return lastTried ? { fits: false, term: `May ${lastTried}` } : null;
}
