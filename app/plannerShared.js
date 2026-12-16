"use client";

import { COURSE_PREREQUISITES } from "../lib/planning/course-prerequisites.js";
import { studentTermLabel } from "../lib/planning/student-language.js";
import { buildPlanningSlots } from "../lib/planning/horizon.js";
import { economicsResultFromReport } from "../lib/planning/uiState.js";
import { planReadinessLabel } from "../lib/planning/plan-display.js";
import economicsCourseData from "../data/normalized/economics/courses.json";

const COURSE_CATALOG = economicsCourseData.courses || [];


function isTaken(course) {
  return course.status === "completed" || course.status === "transfer";
}

function courseTitle(code) {
  return COURSE_CATALOG.find(course => course.code === code)?.title || code;
}

function economicsResult(report) {
  return economicsResultFromReport(report);
}

function planCourseIdentity(course) {
  return course.requirementId || `${course.course}-${course.source || "course"}`;
}

function formatAcademicYear(value) {
  return value ? String(value).replace("-", "/") : "Academic year";
}

function planningSlotsLabel(slotId, planningContext) {
  const label = buildPlanningSlots(planningContext).find(slot => slot.id === slotId)?.label;
  return label ? studentTermLabel(label) : null;
}

function compactPlanCourse(course) {
  if (course.course === "ECO elective" && course.minimumLevel >= 200) return "ECO elective (200+)";
  return course.section ? `${course.course}-${course.section}` : course.course;
}

export { COURSE_CATALOG, COURSE_PREREQUISITES, isTaken, courseTitle, economicsResult, planCourseIdentity, planningSlotsLabel, compactPlanCourse, planReadinessLabel, formatAcademicYear };
