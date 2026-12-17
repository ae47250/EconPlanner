import courseData from "../../data/normalized/economics/courses.json" with { type: "json" };
import requirements from "../../data/normalized/economics/requirements.json" with { type: "json" };
import catalog2023 from "../../policy/catalogs/economics-2023-2024.json" with { type: "json" };
import catalog2024 from "../../policy/catalogs/economics-2024-2025.json" with { type: "json" };
import catalog2025 from "../../policy/catalogs/economics-2025-2026.json" with { type: "json" };

export const SELECTABLE_COURSE_CATALOG = courseData.courses.filter(course => course.studentSelectable !== false);
export const STANDING_CHOICES = ["freshman", "sophomore", "junior", "senior"]
  .map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
export const DEFAULT_CATALOG_YEAR = "";
export const CATALOG_YEAR_CHOICES = [catalog2023, catalog2024, catalog2025]
  .map(({ catalogYear }) => ({ value: catalogYear, label: catalogYear }));
export const FIRST_SHOWN_CODES = ["ECO 113", "ECO 114", "MAT 113", "MAT 121"];

// The start form's courses in the website's sections and order. FIRST_SHOWN_CODES show at once, the rest under "More courses".
const options = id => requirements.requirementSlots.find(slot => slot.id === id)?.options || [];
const level = code => Math.floor(Number(code.match(/\d{3}/)?.[0] || 0) / 100);
const sections = [["Required Economics foundations", ["ECO 113", "ECO 114", "ECO 213", "ECO 214"]],
  ["Mathematics and statistics", [...options("cognate"), ...options("statistics")]], ["Finance", options("finance")]];
const sectioned = new Set(sections.flatMap(([, codes]) => codes));
sections.push(["Other Economics courses", SELECTABLE_COURSE_CATALOG.map(course => course.code).filter(code => !sectioned.has(code))
  .sort((a, b) => level(a) - level(b) || a.localeCompare(b))]);
export const START_FORM_COURSES = sections.flatMap(([section, codes]) => codes
  .map(code => SELECTABLE_COURSE_CATALOG.find(course => course.code === code)).filter(Boolean)
  .map(({ code, title }) => ({ code, title, section, first: FIRST_SHOWN_CODES.includes(code) })));
