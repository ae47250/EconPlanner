// Works out the edits a student can make to a plan: which courses can move where, what each move needs,
// and what replacing a course would do. Moved out of lib/planning/economics.js (split, 2026-12-04).
import { scheduledAfterCompletedMarker } from "./historical-prerequisites.js";
import { extraCourseChoices } from "./extra-courses.js";
import { buildEconomicsPlanNotes, courseOfferingInformation } from "./plan-notes.js";
import { canonicalTerm, canonicalTermId, courseTermEligibility, evaluateTermLoad } from "../decision-engine/placement.js";
import { selectedPlanContext } from "./horizon.js";
import { runtimePolicyBundle } from "../policy/compat-normalized.js";
import { termLoadMessage, termLoadTuitionAdvisories } from "../policy/term-load.js";
import { buildMajorRequirementsChecklist, buildPlanConditions, checklistMarkerForAdvisorAction } from "./plan-presentation.js";
import { blockedDependentCourse } from "./student-language.js";
import { seatStatusPresentation } from "./seat-status.js";
import { scheduleOfferings } from "./scheduleProvider.js";
import { evaluatePlanPrerequisites } from "./prerequisiteEvaluator.js";
import { applyEconomicsPlanEdit, economicsReplacementCandidates } from "./termSolver.js";
import { planSlotsFor } from "./economicsBasics.js";
import { validateGeneratedPlan } from "./planValidation.js";
import { validatePlanSet } from "./planComparison.js";
import { buildFeasibilityDetails, classifyFeasibility } from "./searchDiagnostics.js";

function planCourseId(course) {
  return course.requirementId || `${course.course}-${course.source || "course"}`;
}

function choiceTermLabel(term) {
  return `${term.academicYear || ""} ${term.displayTerm || term.term}`.replaceAll("Spring/May", "May").trim();
}

function summarizeChoiceGroups(options, status) {
  const grouped = new Map();
  for (const option of options.filter(item => item.status === status)) {
    const key = option.message || "This choice needs further confirmation.";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(option.label);
  }
  return [...grouped.entries()].map(([reason, terms]) => `${terms.join(", ")}: ${reason}`);
}

function destinationCondition(course, validation, destination, policyBundle) {
  const details = [];
  const source = course?.source;
  if (source === "historical-pattern") {
    details.push(course.studentHistoricalOfferingMessage
      || `This ${course.course} placement follows an approved historical tendency, which does not guarantee an annual offering.`);
  } else if (["verified-offering", "summer-last-resort"].includes(source)) {
    // Exact schedule evidence already identifies this placement.
  } else if (source === "requirement-placeholder") {
    details.push("This elective placeholder does not identify a course or a confirmed term yet.");
  } else if (source === "term-to-confirm") {
    details.push("This term still needs confirmation against the published schedule.");
  } else {
    const coursePatterns = Object.values(policyBundle?.indexes?.offeringPatternsById || {}).filter(pattern => (
      [pattern.course].flat().includes(course?.course)
    ));
    const termKey = canonicalTerm(destination?.termKey || destination?.canonicalTerm || destination?.term);
    const pattern = coursePatterns.find(item => item.approvedRecurringTerms?.length
      || item.projectionPolicy?.normalTerms?.length);
    const approvedTerms = [...new Set((pattern?.approvedRecurringTerms || []).map(canonicalTerm))];
    const usualTerms = [...new Set((approvedTerms.length
      ? approvedTerms
      : pattern?.projectionPolicy?.normalTerms || []).map(canonicalTerm))];
    const termNames = keys => keys.map(key => ({ FALL: "Fall", WINTER: "Winter", MAY: "May", SUMMER: "Summer" }[key] || key)).join(" and ");
    const strictRecurringTerms = pattern?.projectionPolicy?.unpublishedTermEligibility === "APPROVED_RECURRING_TERMS_ONLY";
    if (pattern && approvedTerms.includes(termKey)) {
      details.push(`${course.course} is projected in its approved recurring ${termNames(usualTerms)} term${usualTerms.length === 1 ? "" : "s"}; the future schedule is unpublished, and this does not guarantee an annual offering.`);
    } else if (pattern && usualTerms.length && usualTerms.includes(termKey)) {
      details.push(`The recorded normal projection terms for ${course.course} are ${termNames(usualTerms)}; the future schedule is unpublished and annual availability is not guaranteed.`);
    } else if (pattern && usualTerms.length && !strictRecurringTerms) {
      details.push(`The recorded usual projection terms for ${course.course} are ${termNames(usualTerms)}. ${termNames([termKey])} remains eligible as a planning projection because this pattern has no binding exclusion for that term; confirm after the schedule is published.`);
    } else if (["projected-offering", "catalog-statement", "recurring-rule-unconfirmed"].includes(source)) {
      details.push("Projected placement; the exact schedule has not been published and may change.");
    }
  }
  for (const approval of course?.approvalRequired || []) {
    if (approval.message) details.push(approval.message);
    else details.push(`${approval.authority || "Advisor"} approval is required${approval.prerequisite ? ` for concurrent ${approval.prerequisite}` : ""}.`);
  }
  for (const condition of validation?.conditions || []) {
    if (condition.reasonCode?.startsWith("TERM_OVERLOAD") && condition.affectedObject?.termId !== canonicalTermId(destination)) continue;
    const message = condition.message || condition.question;
    if (message) details.push(message);
  }
  if (validation?.approved === false && !details.length) {
    details.push("This choice remains subject to the plan conditions shown in the advising information.");
  }
  return [...new Set(details)];
}

// When an edit would leave a later course without its prerequisite, can that later course move to a term after
// both its own term and the edit's destination? ECO 461 needs a later Winter with senior standing, which only a
// fifth-year plan has (owner decision 2026-11-27).
function dependentCanMoveLater(plan, outcome, destinationId, policyBundle) {
  if (outcome?.status !== "BLOCKED") return {};
  const dependent = blockedDependentCourse(outcome.message)?.course;
  const terms = plan?.terms || [];
  const at = terms.findIndex(term => (term.courses || []).some(course => course.course === dependent));
  if (!dependent || at < 0) return {};
  const after = Math.max(at, terms.findIndex(term => (term.slotId || term.term) === destinationId));
  return { dependentCanMoveLater: terms.slice(after + 1).some(term => courseTermEligibility({ course: dependent }, term, policyBundle).allowed
    && (dependent !== "ECO 461" || term.absoluteStandingIndex >= 3)) };
}

function testPlanEdit({ plan, plans, edit, destination, student, mapping, schedule, prerequisites, courseCatalog, policyBundle, context }) {
  const currentCourse = edit.type === "add-extra" ? { course: edit.course, extra: true } : plan.terms.flatMap(term => term.courses || []).find(course => planCourseId(course) === edit.courseId);
  if (!currentCourse) return { status: "BLOCKED", reasonCodes: [], message: "The course is no longer in this plan. Regenerate the plan." };
  if (currentCourse.fixedInProgress) return { status: "BLOCKED", reasonCodes: [], message: "A course already in progress cannot be moved or replaced." };
  const nextCourseCode = edit.type === "option"
    ? currentCourse.alternativeOptions?.find(option => option.id === edit.optionId)?.course
    : edit.type === "replace-move" ? edit.replacementCourse : currentCourse.course;
  const authoritativeSlots = new Map(planSlotsFor(student, context, mapping, [], policyBundle).map(slot => [slot.id, slot]));
  const authoritativeSlot = authoritativeSlots.get(destination.slotId);
  const modeledCourses = (destination.courses || []).filter(course => planCourseId(course) !== edit.courseId);
  modeledCourses.push({ ...currentCourse, course: nextCourseCode });
  const modeledTerm = { ...destination, courses: modeledCourses, reservedCourseUnits: authoritativeSlot?.reservedCourseUnits || 0, termLoadEvidence: authoritativeSlot?.termLoadEvidence || null };
  const loadDecision = evaluateTermLoad(modeledTerm, {}, policyBundle, {traceId: "move-load"});
  const loadMessage = termLoadMessage(loadDecision, policyBundle);
  const tuition = termLoadTuitionAdvisories((plan.terms || []).map(term => term.slotId === destination.slotId ? modeledTerm : { ...term, reservedCourseUnits: authoritativeSlots.get(term.slotId)?.reservedCourseUnits || 0, termLoadEvidence: authoritativeSlots.get(term.slotId)?.termLoadEvidence || null, courses: (term.courses || []).filter(course => planCourseId(course) !== edit.courseId) }), policyBundle);
  const loadDetails = { loadDecision, tuitionAdvisories: tuition };
  const blocked = (message, ruleId = null, sourceRefs = [], reasonCodes = []) => ({status: "BLOCKED", ...loadDetails,
    reasonCodes, reasonTerm: destination.term,
    message: [...new Set([message, loadMessage, ...tuition.map(item => item.message)].filter(Boolean))].join(" "),
    ruleId, sourceRefs: [...new Set([...sourceRefs, ...loadDecision.sourceRefs])]
  });
  const termEligibility = courseTermEligibility({ course: nextCourseCode }, destination, policyBundle);
  if (!termEligibility.allowed) {
    const pattern = policyBundle.indexes.offeringPatternsById?.[termEligibility.ruleId];
    return { ...blocked(termEligibility.message || `${nextCourseCode} is not eligible in this term.`, termEligibility.ruleId, termEligibility.sourceRefs || [], [termEligibility.reasonCode].filter(Boolean)),
      reasonCourse: nextCourseCode,
      ...(pattern?.approvedRecurringTerms ? { reasonRecurringTerms: pattern.approvedRecurringTerms } : {}) };
  }

  try {
    const edited = applyEconomicsPlanEdit({
      plan,
      edit,
      student,
      mapping,
      schedule,
      prerequisites,
      courseCatalog,
      policyBundle,
      refreshAlternatives: false
    });
    const validation = validateGeneratedPlan(edited, {
      student,
      mapping,
      schedule,
      prerequisites,
      context,
      policyBundle,
      enforcePlanIntegrity: true
    });
    if (!validation.valid) {
      const outcome = blocked(validation.errors.join(" ") || "This change does not pass complete plan validation.", null, [], validation.errorCodes);
      const failures = validation.policyDecision.decisions.filter(decision => ["BLOCK", "UNKNOWN"].includes(decision.status));
      if (failures.length && failures.every(decision => decision.reasonCode === "TERM_OVERLOAD_EVIDENCE_REQUIRED")) outcome.status = "REVIEW_REQUIRED";
      return outcome;
    }
    edited.validation = validation;
    const resultingPlans = (plans.length ? plans : [plan]).map(item => item.id === edited.id ? edited : item);
    const planSetValidation = validatePlanSet(resultingPlans);
    if (!planSetValidation.valid) return {
      status: "BLOCKED",
      reasonCodes: [],
      message: planSetValidation.errors[0] || "This change would make the displayed plan comparison invalid.",
      ruleId: null,
      sourceRefs: []
    };
    const placedCourse = edited.terms.flatMap(term => term.courses || []).find(course => edit.type === "add-extra" ? course.extra && course.course === edit.course : planCourseId(course) === edit.courseId);
    const conditions = destinationCondition(placedCourse, validation, destination, policyBundle);
    // Moving a prerequisite can create an approval on its dependent course.
    const requiredApprovals = (validation.requiredApprovals || []).filter(approval =>
      approval.course === placedCourse?.course || approval.prerequisite === placedCourse?.course);
    conditions.push(...requiredApprovals.map(approval => approval.message).filter(Boolean));
    if (loadDecision.status === "CONDITIONAL") conditions.push(loadMessage);
    conditions.push(...tuition.map(item => item.message));
    return {
      ...loadDetails,
      status: conditions.length ? "CONDITIONAL" : "ALLOWED",
      requiredApprovals,
      reasonCodes: [],
      message: [...new Set([loadMessage, ...conditions].filter(Boolean))].join(" ") || (placedCourse?.source === "verified-offering"
        ? "Verified schedule section; complete plan checks pass."
        : "Complete plan checks pass."),
      ruleId: termEligibility.ruleId || null,
      sourceRefs: termEligibility.sourceRefs || []
    };
  } catch (error) {
    return { ...blocked(error.message || "This change does not pass complete plan validation.", null, [], error.errorCodes || []),
      ...(error.conflictingCourses?.length ? { conflictingCourses: error.conflictingCourses } : {}) };
  }
}

/**
 * Rebuild planning controls by simulating each available edit through the same
 * edit function, complete validator, and plan-set check used by the API.
 */
export function annotateEconomicsPlanChoices({
  plans = [],
  student = {},
  mapping,
  schedule,
  prerequisites = {},
  courseCatalog = [],
  context = null,
  annotatePlanIds = null,
  policyBundle = runtimePolicyBundle()
} = {}) {
  return plans.map(plan => {
    // Keep every peer in edit/plan-set validation, but rebuild controls only for
    // the requested response. Generation continues to annotate the whole set.
    if (annotatePlanIds && !annotatePlanIds.includes(plan.id)) return plan;
    const planContext = selectedPlanContext(context, plan);
    const updatedPlan = structuredClone(plan);
    if (updatedPlan.validation) for (const key of ["conditions", "advisorActions", "readinessStatus", "planDisposition", "advisorActionRequired", "degreeRequirementInformation"]) {
      updatedPlan[key] = updatedPlan.validation[key];
    }
    const currentApprovals = updatedPlan.validation?.requiredApprovals || [];
    // Revalidation owns approvals; saved presentation fields are never authority.
    updatedPlan.advisorChecks = (updatedPlan.advisorChecks || []).filter(item => !/concurrent|approval/i.test(item.reason || ""));
    updatedPlan.studentMessages = (updatedPlan.studentMessages || []).filter(message => !/concurrent/i.test(message)
      || currentApprovals.some(item => item.message === message));
    for (const term of updatedPlan.terms || []) for (const course of term.courses || []) {
      const courseApprovals = currentApprovals.filter(item => item.course === course.course && item.term === term.term);
      if (courseApprovals.length) course.approvalRequired = courseApprovals;
      else delete course.approvalRequired;
      course.planningMarkers = [];
      if (course.course === "ECO 461") course.capstoneTimingDisplay = policyBundle.planningAdvice.display.capstone;
      // In a same-term pairing only the course that needs the approval carries the tag, not the prerequisite
      // beside it (owner decisions 2026-11-28 for ECO 461, 2026-12-03 for MAT 113/121 with ECO 213/214).
      if (currentApprovals.some(item => item.term === term.term && item.course === course.course)) course.planningMarkers.push("Approval required");
      if (course.course === "ECO 461" && planContext?.acceleratedPlanAssumesSeniorStanding) course.planningMarkers.push("Confirm senior standing");
      for (const action of updatedPlan.advisorActions || []) {
        if (action.affectedObject?.course !== course.course) continue;
        const marker = checklistMarkerForAdvisorAction(action, { student, policyBundle });
        if (!course.planningMarkers.includes(marker)) course.planningMarkers.push(marker);
      }
      const historyMarker = scheduledAfterCompletedMarker(course.course, student.courses || [], policyBundle.rules || [], policyBundle.messages);
      if (historyMarker) course.planningMarkers.push(historyMarker);
      const exact = scheduleOfferings(schedule, term, course.course).find(section => section.section === course.section);
      course.seatStatusDisplay = seatStatusPresentation(exact?.availability, {
        verified: Boolean(exact && course.section), referenceDate: student.planCreationDate || planContext?.planCreationDate
      });
      const fromTermId = term.slotId || term.term;
      const courseId = planCourseId(course);
      const currentOptionId = course.selectedOptionId || null;
      const moveOptions = (updatedPlan.terms || []).map(destination => {
        const destinationId = destination.slotId || destination.term;
        const label = choiceTermLabel(destination);
        if (destinationId === fromTermId) return {
          id: destinationId, label, status: "CURRENT", message: "Currently selected term.", ruleId: null, sourceRefs: []
        };
        const outcome = testPlanEdit({
          plan: updatedPlan,
          plans,
          edit: { type: "move", fromTermId, toTermId: destinationId, courseId },
          destination,
          student, mapping, schedule, prerequisites, courseCatalog, policyBundle, context: planContext
        });
        return { id: destinationId, label, ...outcome, ...dependentCanMoveLater(updatedPlan, outcome, destinationId, policyBundle) };
      });
      course.offeringInformation = courseOfferingInformation(course, policyBundle);
      course.replacementDestinationOptions = (updatedPlan.terms || []).flatMap(destination =>
        economicsReplacementCandidates({ course, destination, mapping, schedule, courseCatalog, policyBundle, plan: updatedPlan })
          .filter(option => option.course !== course.course)
          .map(option => {
            const toTermId = destination.slotId || destination.term;
            const outcome = testPlanEdit({ plan: updatedPlan, plans,
              edit: { type: "replace-move", fromTermId, toTermId, courseId, replacementCourse: option.course },
              destination, student, mapping, schedule, prerequisites, courseCatalog, policyBundle, context: planContext });
            return { id: `${toTermId}:${option.course}`, toTermId, course: option.course,
              label: choiceTermLabel(destination), title: option.title, minimumLevel: option.minimumLevel || null,
              ...outcome, ...dependentCanMoveLater(updatedPlan, outcome, toTermId, policyBundle) };
          }));
      course.moveDestinationOptions = moveOptions;
      course.moveDestinationIds = moveOptions
        .filter(option => ["CURRENT", "ALLOWED", "CONDITIONAL"].includes(option.status))
        .map(option => option.id);
      const usableMoves = moveOptions.filter(option => ["ALLOWED", "CONDITIONAL"].includes(option.status));
      const blockedMoves = moveOptions.filter(option => option.status === "BLOCKED");
      course.moveNoAlternativeNotice = usableMoves.length ? null : {
        studentMessage: `No other term currently passes complete plan checks for ${course.course} in this plan. ${[...summarizeChoiceGroups(blockedMoves, "BLOCKED"), ...summarizeChoiceGroups(moveOptions, "REVIEW_REQUIRED")].join(" ")}`.trim(),
        advisorMessage: `No other term currently passes complete plan checks for ${course.course} in this plan. ${[...summarizeChoiceGroups(blockedMoves, "BLOCKED"), ...summarizeChoiceGroups(moveOptions, "REVIEW_REQUIRED")].join(" ")}`.trim()
      };

      if (Array.isArray(course.alternativeOptions)) {
        course.alternativeOptions = course.alternativeOptions.map(option => {
          if (option.id === currentOptionId || option.course === course.course) {
            return { ...option, status: "CURRENT", message: "Currently selected course." };
          }
          const outcome = testPlanEdit({
            plan: updatedPlan,
            plans,
            edit: { type: "option", fromTermId, courseId, optionId: option.id },
            destination: term,
            student, mapping, schedule, prerequisites, courseCatalog, policyBundle, context: planContext
          });
          return { ...option, ...outcome };
        });
        const selectableReplacements = course.alternativeOptions.filter(option => option.status === "ALLOWED" || option.status === "CONDITIONAL");
        const blockedReplacements = course.alternativeOptions.filter(option => option.status === "BLOCKED");
        course.replacementNotice = selectableReplacements.some(option => option.course !== course.course) ? null : {
          studentMessage: `No alternate replacement for ${course.course} currently passes complete plan checks. ${summarizeChoiceGroups(blockedReplacements, "BLOCKED").join(" ")}`.trim(),
          advisorMessage: `No alternate replacement for ${course.course} currently passes complete plan checks. ${summarizeChoiceGroups(blockedReplacements, "BLOCKED").join(" ")}`.trim()
        };
      }

      const conditionalMoves = summarizeChoiceGroups(moveOptions, "CONDITIONAL");
      const blockedMoveGroups = summarizeChoiceGroups(moveOptions, "BLOCKED");
      const replacementDetails = (course.alternativeOptions || [])
        .filter(option => ["CONDITIONAL", "BLOCKED"].includes(option.status))
        .map(option => `${option.course}: ${option.message}`);
      const guidanceParts = [
        course.moveNoAlternativeNotice?.studentMessage,
        conditionalMoves.length ? `Conditional move choices: ${conditionalMoves.join(" ")}` : "",
        blockedMoveGroups.length && usableMoves.length ? `Unavailable move choices: ${blockedMoveGroups.join(" ")}` : "",
        course.replacementNotice?.studentMessage,
        replacementDetails.length && !course.replacementNotice ? `Replacement choices: ${[...new Set(replacementDetails)].join(" ")}` : ""
      ].filter(Boolean);
      course.moveGuidance = guidanceParts.length ? {
        studentMessage: guidanceParts.join(" "),
        advisorMessage: guidanceParts.join(" ")
      } : null;
    }
    for (const term of updatedPlan.terms || []) {
      const choices = extraCourseChoices({plan:updatedPlan,term,student,policyBundle,courseCatalog});
      const eligibleAtTerm = candidate => {
        const probe = structuredClone(updatedPlan);
        probe.terms.find(row => row.slotId === term.slotId).courses.push({course:candidate.course});
        const assessment = evaluatePlanPrerequisites({plan:probe,student,prerequisites,requireRecordedApprovals:false,policyBundle});
        return assessment.valid && !assessment.reviewFindings.some(item => item.subject?.course === candidate.course);
      };
      term.extraCourseHistory = choices.history.filter(eligibleAtTerm);
      term.extraCourseOptions = choices.candidates.filter(eligibleAtTerm).map(candidate => ({...candidate,
        ...testPlanEdit({plan:updatedPlan,plans,edit:{type:"add-extra",course:candidate.course,toTermId:term.slotId},
          destination:term,student,mapping,schedule,prerequisites,courseCatalog,policyBundle,context:planContext})
      }));
    }
    updatedPlan.advisorNotifications = (updatedPlan.advisorNotifications || [])
      .filter(notice => !String(notice.code || "").startsWith("PLAN_EDIT_OPTIONS_"));
    const noticeMessages = new Set((updatedPlan.studentNotices || []).map(notice => notice.message));
    const messages = [...new Set([...(updatedPlan.warnings || []), ...(updatedPlan.studentMessages || []),
      ...(updatedPlan.feasibility?.warnings || [])].filter(message => !noticeMessages.has(message)
        && !/projected placement/i.test(message)))];
    updatedPlan.planningDetailMessages = messages.filter(message => /depends on successful completion|^Seat availability for /i.test(message));
    updatedPlan.displayWarnings = messages.filter(message => !updatedPlan.planningDetailMessages.includes(message));
    if (updatedPlan.planningDetailMessages.some(message => /depends on successful completion/i.test(message))) {
      updatedPlan.displayWarnings.push(policyBundle.planningAdvice.display.prerequisiteCompletion);
    }
    if (updatedPlan.planningDetailMessages.some(message => /^Seat availability for /i.test(message))) {
      updatedPlan.displayWarnings.push(policyBundle.planningAdvice.display.seatConfirmation);
    }
    updatedPlan.displayWarnings.sort((left, right) => left.localeCompare(right));
    updatedPlan.planNotes = buildEconomicsPlanNotes({ plan: updatedPlan, student, mapping, policyBundle, courseCatalog });
    updatedPlan.feasibilityStatus = classifyFeasibility(updatedPlan, student);
    const searchEvidenceCleared = updatedPlan.search === null && updatedPlan.feasibility?.search === null;
    updatedPlan.feasibility = buildFeasibilityDetails(updatedPlan, student, updatedPlan.feasibility?.search || null);
    if (searchEvidenceCleared) updatedPlan.feasibility.search = null;
    updatedPlan.majorRequirementsChecklist = buildMajorRequirementsChecklist({ plan: updatedPlan, mapping, student, policyBundle });
    updatedPlan.planConditions = buildPlanConditions({ plan: updatedPlan, mapping, policyBundle, student, schedule });
    return updatedPlan;
  });
}
