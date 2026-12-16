import courseData from "../../data/normalized/economics/courses.json" with { type: "json" };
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
