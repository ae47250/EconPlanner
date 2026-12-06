import { normalizeStudentCourses } from "../requirements/normalize.js";
import { loadPlanningFlexibilityPolicy } from "../catalog/policy-releases.js";

function designationPolicy() {
  return loadPlanningFlexibilityPolicy().policy.generalDegreeDesignationInformation;
}

function sorted(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function joinedCourses(courses) {
  if (courses.length < 2) return courses[0] || "";
  if (courses.length === 2) return `${courses[0]} and ${courses[1]}`;
  return `${courses.slice(0, -1).join(", ")}, and ${courses.at(-1)}`;
}

function relevantCourseStates(student = {}, plan = {}) {
  const completed = new Set();
  const inProgress = new Set();
  for (const course of normalizeStudentCourses(student.courses)) {
    if (["completed", "transfer"].includes(course.status)) completed.add(course.code);
    if (course.status === "in_progress") inProgress.add(course.code);
  }
  const planned = new Set((plan.terms || []).flatMap(term => (
    (term.courses || []).map(course => course.course || course.code)
  )).filter(code => !completed.has(code) && !inProgress.has(code)));
  return { completed, inProgress, planned };
}

function designation(code, status, courses, detail) {
  return {
    code,
    status,
    courses,
    detail,
    message: `${code} ${detail}`,
    requirementGroup: "Areas of Competency and Engagement (ACEs)",
    informationalOnly: true,
    feasibilityImpact: "NONE",
    readinessImpact: "NONE",
    advisorActionStatus: "INFORMATION_ONLY"
  };
}

function hsDesignation(states, policy) {
  const hsCourses = new Set(policy.designations.HS.courses);
  const completed = sorted([...states.completed].filter(code => hsCourses.has(code)));
  const inProgress = sorted([...states.inProgress].filter(code => hsCourses.has(code)));
  const planned = sorted([...states.planned].filter(code => hsCourses.has(code)));
  if (!completed.length && !inProgress.length && !planned.length) return null;

  const detail = hsDetail({ completed, inProgress, planned });
  return designation(
    "HS",
    completed.length ? "PARTLY_SATISFIED" : inProgress.length ? "IN_PROGRESS_PARTIAL" : "PLANNED_PARTIAL",
    { completed, inProgress, planned },
    detail
  );
}

function hsDetail({ completed, inProgress, planned }) {
  const courses = sorted([...completed, ...inProgress, ...planned]);
  if (!courses.length) return "";
  return courses.length > 1
    ? `${joinedCourses(courses)} each meet the Historical and Social Perspectives (HS) requirement, but only one counts. Take your second HS course outside Economics.`
    : `${courses[0]} can count toward Historical and Social Perspectives (HS)${completed.length ? "" : " once completed"}. Take your second HS course outside Economics.`;
}

function w2Designation(states, { courseCode = "ECO 461" } = {}) {
  const status = states.completed.has(courseCode) ? "SATISFIED"
    : states.inProgress.has(courseCode) ? "IN_PROGRESS"
      : states.planned.has(courseCode) ? "PLANNED" : null;
  if (!status) return null;
  return designation("W2", status, {
    completed: status === "SATISFIED" ? [courseCode] : [],
    inProgress: status === "IN_PROGRESS" ? [courseCode] : [],
    planned: status === "PLANNED" ? [courseCode] : []
  }, `${courseCode} also counts toward your Writing 2 (W2) requirement.`);
}

// A course that partly counts toward Science and Mathematics and fully toward Quantitative Literacy (ECO 234).
function smQlDesignation(states, policy) {
  // Shown only for a course taken or being taken (owner decision 2026-12-05).
  const courses = (policy.designations.SM?.courses || []).filter(code => policy.designations.QL?.courses?.includes(code));
  const courseCode = courses.find(code => states.completed.has(code) || states.inProgress.has(code));
  if (!courseCode) return null;
  const done = states.completed.has(courseCode);
  return designation("SM-QL", done ? "SATISFIED" : "IN_PROGRESS",
    { completed: done ? [courseCode] : [], inProgress: done ? [] : [courseCode], planned: [] },
    `${courseCode} partially counts toward Science and Mathematics (SM) and counts toward Quantitative Literacy (QL).`);
}

export function buildDegreeDesignationInformation({ student = {}, plan = {}, planningContext = null } = {}) {
  const policy = designationPolicy();
  // The year the student started at Hanover decides which Core applies. The computed planning year wins over a typed one.
  const generalDegreeCatalogYear = String(planningContext?.entryCatalogYear || student.entryCatalogYear || "").trim() || null;
  const evidenceAvailable = policy.generalDegreeCatalogYearsWithEvidence.includes(generalDegreeCatalogYear);
  if (!evidenceAvailable) {
    return {
      schemaVersion: "econplanner-degree-designations-v1",
      generalDegreeCatalogYear,
      economicsMajorCatalogYear: planningContext?.catalogApplicability?.appliedMajorCatalogYear || null,
      evidenceStatus: "UNAVAILABLE_FOR_APPLICABLE_GENERAL_DEGREE_CATALOG",
      informationalOnly: true,
      items: []
    };
  }

  const states = relevantCourseStates(student, plan);
  if (generalDegreeCatalogYear === policy.hanoverCore?.catalogYear) {
    // One course list for both Core versions: the Economics HS and W2 courses are the same in both catalogs.
    const items = [hsDesignation(states, policy), w2Designation(states, { courseCode: policy.designations.W2.courses[0] }), smQlDesignation(states, policy)].filter(Boolean)
      .map(item => ({ ...item, requirementGroup: policy.hanoverCore.name }));
    return { schemaVersion: "econplanner-degree-designations-v1", generalDegreeCatalogYear,
      economicsMajorCatalogYear: planningContext?.catalogApplicability?.appliedMajorCatalogYear || null,
      evidenceStatus: "SUPPORTED", curriculum: "HANOVER_CORE", terminology: { core: policy.hanoverCore.name },
      sourceRefs: policy.hanoverCore.sourceRefs, informationalOnly: true, items };
  }
  return {
    schemaVersion: "econplanner-degree-designations-v1",
    generalDegreeCatalogYear,
    economicsMajorCatalogYear: planningContext?.catalogApplicability?.appliedMajorCatalogYear || null,
    evidenceStatus: "SUPPORTED",
    terminology: policy.terminology,
    sourceRefs: policy.sourceRefs,
    informationalOnly: true,
    items: [hsDesignation(states, policy), w2Designation(states, { courseCode: policy.designations.W2.courses[0] }), smQlDesignation(states, policy)].filter(Boolean)
  };
}
