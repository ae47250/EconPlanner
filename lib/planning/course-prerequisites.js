import economicsCourseData from "../../data/normalized/economics/courses.json" with { type: "json" };

export const COURSE_PREREQUISITES = Object.fromEntries((economicsCourseData.courses || [])
  .filter(course => (course.prerequisites?.all || []).length || (course.prerequisites?.any || []).length)
  .map(course => [course.code, course.prerequisites]));
