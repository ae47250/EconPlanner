import { resolvePlanningContext, buildPlanningSlots } from "../../lib/planning/horizon.js";
import { termLoadRule } from "../../lib/policy/term-load.js";
import { updateStudyAbroadReservation } from "../../lib/planning/study-abroad.js";

const sorted = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, "en-US", { numeric: true }));

// Turns one panel profile (tests/panel/students.json) into the student record the planner receives.
// Shared by the panel run and the panel oracle audit so both build identical students.
export function expandCodes(profile, data) {
  const base = profile.set ? data.courseSets[profile.set] : [];
  return sorted([...(base || []), ...(profile.courses || [])]);
}

export function prepareProfile(profile, data, policyBundle) {
  const planDate = profile.planDate || "2026-11-22";
  const courses = expandCodes(profile, data).map(code => {
    const status = (profile.now || []).includes(code) ? "in_progress"
      : (profile.transfer || []).includes(code) ? "transfer" : "completed";
    return {
      code,
      title: code,
      status,
      units: "1",
      grade: "",
      source: (profile.ap || []).includes(code) ? "ap_credit"
        : (profile.transfer || []).includes(code) ? "transfer_credit" : "manual_code",
      notes: ""
    };
  });
  const student = {
    displayName: `Panel Student ${profile.id}`,
    academicStanding: profile.standing,
    planningPace: profile.pace || "standard",
    planCreationDate: planDate,
    planCreationDateEdited: true,
    isTransferStudent: Boolean(profile.transferStudent),
    customGraduationEnabled: Boolean(profile.customYear),
    customExpectedGraduationYear: profile.customYear ? String(profile.customYear) : "",
    transferExpectedGraduationYear: profile.transferYear ? String(profile.transferYear) : "",
    transferEntryAcademicYear: profile.entryYear ? String(profile.entryYear) : "",
    expectedGraduationTerm: "",
    courses,
    reservedCourseUnits: {},
    termLoadOverrides: {},
    reservationMemory: {},
    scheduleSetByTerm: {},
    studyAbroadTerm: "",
    studyAbroadMayOverlap: false,
    studyAbroadDestination: "",
    studyAbroadAdvisingNote: "",
    advisorApprovals: ""
  };
  const context = resolvePlanningContext(student);
  const slots = buildPlanningSlots(context);
  if (profile.reserveWinter) student.reservedCourseUnits["winter-2027"] = Number(profile.reserveWinter);
  if (profile.reserveAll === "max") {
    for (const slot of slots) {
      const rule = termLoadRule(policyBundle, { termKey: slot.termKey });
      student.reservedCourseUnits[slot.id] = Number(rule?.effect?.normalCourseUnits ?? rule?.effect?.maxTotalCourses ?? 0);
    }
  }
  if (profile.overload) {
    const overloadTerm = String(profile.overload).toLowerCase().replace(/^(\d{4})-(winter|fall)$/, (_, year, term) => `${term}-${year}`);
    student.termLoadOverrides[overloadTerm] = {
      advisorApproval: "APPROVED",
      academicProbationStatus: "NOT_ON_ACADEMIC_PROBATION"
    };
  }
  if (profile.scheduleSet) {
    const current = slots.find(slot => slot.isCurrent || slot.status === "CURRENT") || slots[0];
    if (current) student.scheduleSetByTerm[current.id] = true;
  }
  if (profile.abroad) {
    const abroadTerm = String(profile.abroad).toLowerCase()
      .replace(/^(\d{4})-(fall|winter|spring)$/, (_, year, term) => `${term}-${year}`);
    Object.assign(student, updateStudyAbroadReservation(student, abroadTerm, profile.abroadMay, slots));
  }
  return student;
}
