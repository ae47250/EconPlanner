// One status label for a result with no plan, shared by the screen and the PDF so they never disagree.
// Saved room the student can reduce is the student's own change, not an advisor matter.
export function noPlanStatusLabel(result = {}) {
  if (result?.category === "INPUT_BLOCKED" || result?.reason === "UNMARKED_PREREQUISITE") return "Needs one more detail";
  if (result?.category === "INFEASIBLE_PROVEN") return "Not possible";
  if (result?.reason === "RESERVED_ROOM_BLOCKS_PLAN") return "Change your answers";
  if (["MISSING_OFFERING", "TERM_OVERLOAD_EVIDENCE_REQUIRED"].includes(result?.reason) || result?.category === "SEARCH_INCOMPLETE") return "More information needed";
  return "Needs advisor attention";
}

export function noPlanPresentation(category, reason, evidence = {}, coursePrerequisites = {}) {
  const attempts = Array.isArray(evidence?.searchAttempts) ? evidence.searchAttempts : [];
  const gaps = Array.isArray(evidence?.planningGaps) ? evidence.planningGaps : [];
  const prerequisiteGap = gaps.flatMap(gap => gaps
    .filter(dependent => coursePrerequisites[dependent.course]?.all?.includes(gap.course))
    .map(dependent => ({ prerequisite: gap, dependent })))
    .find(({ prerequisite }) => attempts.length > 0
      && attempts.every(attempt => attempt.complete && !attempt.solutionFound && attempt.emptyDomains?.includes(prerequisite.requirementId)));

  if (category === "INPUT_BLOCKED") {
    return {
      title: "We need one more detail before we can build your plan.",
      message: "Review the question below. Your previous answers are still saved.",
      action: "Review my answers"
    };
  }
  if (reason === "UNMARKED_PREREQUISITE") {
    return {
      statesCause: true,
      title: evidence?.blockingReasons?.find(item => item.code === reason)?.question || "Did you already take these courses?",
      message: evidence?.blockingReasons?.find(item => item.code === reason)?.message || "",
      action: "Review your courses",
      actionTarget: "courses"
    };
  }
  if (category === "SEARCH_INCOMPLETE") {
    return {
      title: "We could not finish checking every possible plan.",
      message: "This does not mean a plan is impossible. Review your answers or ask an advisor to help check the remaining possibilities.",
      action: "Review my answers"
    };
  }
  if (reason === "CAPSTONE_SENIOR_STANDING_NO_ELIGIBLE_WINTER") {
    return {
      statesCause: true,
      title: "ECO 461 cannot fit before this graduation target without senior standing.",
      message: evidence?.blockingReasons?.find(item => item.code === reason)?.message
        || "ECO 461 requires senior standing in Winter. Choose a later graduation year or talk with your advisor.",
      action: "Review graduation timeline",
      actionTarget: "timeline"
    };
  }
  if (reason === "MISSING_OFFERING") {
    return {
      title: "We need more course schedule information for your graduation target.",
      message: "This does not mean you cannot finish. Ask your advisor which required classes will be offered.",
      action: "Review my answers"
    };
  }
  if (reason === "TERM_OVERLOAD_EVIDENCE_REQUIRED") {
    return {
      statesCause: true,
      title: "More information needed to check a course overload.",
      message: evidence?.message || "A plan may need more than the normal course limit. You need advisor approval and must not be on academic probation.",
      action: "Review my answers"
    };
  }
  if (reason === "RESERVED_ROOM_BLOCKS_PLAN") {
    return {
      statesCause: true,
      title: evidence?.abroadTerms?.length
        ? "No plan fits with these study-abroad terms."
        : "No plan fits with the room saved for other courses.",
      message: evidence?.message || "Save room for fewer other courses, then try again.",
      action: evidence?.abroadTerms?.length ? "Review your choices" : "Save less room",
      actionTarget: "other-courses-reserved"
    };
  }
  if (category === "INFEASIBLE_PROVEN") {
    if (reason === "EMPTY_DOMAIN" && prerequisiteGap) {
      return {
        statesCause: true,
        title: `${prerequisiteGap.prerequisite.course} is a prerequisite for ${prerequisiteGap.dependent.course} and could not be placed first.`,
        message: "Review your course history and graduation target with your academic advisor.",
        action: "Review graduation timeline",
        actionTarget: "timeline"
      };
    }
    return {
      statesCause: Boolean(causeWithAdvice(evidence)),
      title: "Your remaining classes do not fit before this graduation target.",
      // Owner decision 2026-12-01: the advice is not repeated. The cause sentence already ends
      // with "Choose a later graduation year or talk with your advisor."
      message: causeWithAdvice(evidence) || "Review your graduation timeline and show this screen to your advisor.",
      action: "Review graduation timeline",
      actionTarget: "timeline"
    };
  }
  return {
    statesCause: Boolean(causeWithAdvice(evidence)),
    title: "We can’t show a full plan yet.",
    // When the screen lists a cause, show it here instead of a second "advisor" sentence.
    message: causeWithAdvice(evidence) || "Review the details below with your advisor.",
    action: "Review my answers"
  };
}

// The cause sentence, when it already tells the student to see an advisor. Using it as the main
// message keeps the advice once; a cause with no advice keeps the general advisor sentence.
function causeWithAdvice(evidence) {
  const cause = evidence?.message || evidence?.blockingReasons?.find(item => item.message)?.message;
  return cause && /\badvisor\b/i.test(cause) ? cause : null;
}

// The student has run out of time (not a missing answer, room they can free, an unfinished search or a
// missing schedule), so a later graduation year is the useful advice.
export function outOfTime(result = {}) {
  return result?.category === "INFEASIBLE_PROVEN"
    || (result?.reason === "RESERVED_ROOM_BLOCKS_PLAN" && Boolean(result?.evidence?.abroadTerms?.length));
}
