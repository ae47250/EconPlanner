import { planningRequirementsNote, replacesLegacyCatalogNotice } from "../catalog/planning-requirements-note.js";

export const CATALOG_PETITION_PROMPT = "Ask your advisor whether a catalog petition is needed.";

function isFlattenedPlanNotice(notice) {
  return String(notice?.code || "").startsWith("PLAN_")
    || ["Graduation planning assumption", "Graduation plan advisor review"].includes(notice?.title);
}

// The advice the website lists under "Things to keep in mind". The website and the ChatGPT plugin both use it.
export function planAdvice(plan, advisorAttention = []) {
  const conditions = (plan?.planConditions || []).filter(item => item.kind !== "unmet"
    || !plan?.majorRequirementsChecklist?.unmetRequirements?.some(row => row.id === item.requirementId));
  const messages = new Set(conditions.flatMap(item => [item.message, ...(item.sourceMessages || [])]));
  const coveredNotices = new Set(conditions.flatMap(item => item.noticeCodes || []));
  const notices = advisorAttention.filter(item => !isFlattenedPlanNotice(item)
    && !["FUTURE_SCHEDULE_PROJECTION_NOTICE", "ACCELERATED_PLAN_SENIOR_STANDING_ASSUMED"].includes(item.code)
    && !coveredNotices.has(item.code) && !messages.has(item.message)
    && (!replacesLegacyCatalogNotice(plan?.planningContext)
      || !["FLEXIBLE_MAJOR_REQUIREMENTS_SAC_PETITION_NOTICE", "FLEXIBLE_MAJOR_REQUIREMENTS_INCOMING_YEAR_UNKNOWN"].includes(item.code)));
  const catalogNote = plan ? planningRequirementsNote(plan.planningContext, plan) : null;
  return {
    catalogNote,
    // The heading alone tells the student nothing to check; with petition or evaluation text it needs the advisor.
    catalogNoteNeedsAdvisor: Boolean(catalogNote?.details?.length),
    prerequisites: conditions.filter(item => item.kind === "prerequisite"),
    beforeRegister: conditions.filter(item => ["seat", "registration"].includes(item.kind)),
    otherConditions: conditions.filter(item => !["prerequisite", "seat", "registration"].includes(item.kind)),
    notices
  };
}

// The same advice as plain sentences, grouped under the website's headings.
export function planAdviceText(plan, advisorAttention = []) {
  const advice = planAdvice(plan, advisorAttention);
  return {
    note: advice.catalogNote && !advice.catalogNoteNeedsAdvisor ? advice.catalogNote.heading : null,
    classesToFinishFirst: advice.prerequisites.map(item => item.message),
    beforeYouRegister: advice.beforeRegister.map(item => item.message),
    checkWithYourAdvisor: [
      ...advice.otherConditions.map(item => item.message),
      ...(advice.catalogNoteNeedsAdvisor ? [[advice.catalogNote.heading, ...advice.catalogNote.details].filter(Boolean).join(" ")] : []),
      ...advice.notices.map(item => item.code === "FLEXIBLE_MAJOR_REQUIREMENTS_SAC_PETITION_NOTICE"
        ? `${CATALOG_PETITION_PROMPT} ${item.message}` : item.message)
    ]
  };
}
