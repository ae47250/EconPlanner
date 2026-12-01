import messages from "../../policy/messages/en-US.json" with { type: "json" };
import { displayMessage } from "../planning/student-language.js";
import catalog2023 from "../../policy/catalogs/economics-2023-2024.json" with { type: "json" };
import catalog2024 from "../../policy/catalogs/economics-2024-2025.json" with { type: "json" };
import catalog2025 from "../../policy/catalogs/economics-2025-2026.json" with { type: "json" };
import { compareCatalogPolicyRecords } from "./compare.js";

const CATALOGS = new Map([catalog2023, catalog2024, catalog2025].map(record => [record.catalogYear, record]));

function relevantCatalogYear({ majorDeclarationCatalogYear, entryCatalogYear } = {}) {
  return /^\d{4}-\d{4}$/.test(majorDeclarationCatalogYear || "")
    ? majorDeclarationCatalogYear : entryCatalogYear;
}

export function replacesLegacyCatalogNotice(context) {
  const year = relevantCatalogYear(context);
  return year === "2025-2026" || year === "2026-2027" || CATALOGS.has(year);
}

// Finance courses that a student on an older catalog can count only by petition
// (they were added to the Finance choices in a later catalog). Empty for current catalogs.
export function financeCoursesNeedingPetition(context = {}) {
  const catalogYear = relevantCatalogYear(context);
  if (!catalogYear || catalogYear >= catalog2025.catalogYear) return new Set();
  const earlier = CATALOGS.get(catalogYear);
  if (!earlier) return new Set();
  return new Set(compareCatalogPolicyRecords(earlier, catalog2025).findings
    .filter(item => item.family === "MONEY_FINANCE" && item.direction === "MORE_FLEXIBLE")
    .flatMap(item => item.affected || []));
}

export function planningRequirementsNote(context = {}, plan = null) {
  const catalogYear = relevantCatalogYear(context);
  if (!catalogYear || catalogYear >= catalog2025.catalogYear) return null;
  const earlier = CATALOGS.get(catalogYear);
  if (!earlier) return null;

  const findings = compareCatalogPolicyRecords(earlier, catalog2025).findings;
  // Each course the current catalog added, with the requirement it fills and what the older catalog lists for it.
  const REQUIREMENTS = {
    STATISTICS: { name: "Statistics", listed: earlier.requirements.statisticsOptions },
    MONEY_FINANCE: { name: "Finance", listed: earlier.requirements.moneyFinanceOptions }
  };
  const added = findings
    .filter(item => REQUIREMENTS[item.family] && item.direction === "MORE_FLEXIBLE")
    .flatMap(item => (item.affected || []).map(code => ({ code, ...REQUIREMENTS[item.family] })))
    .sort((a, b) => a.code.localeCompare(b.code));
  const counted = new Set((plan?.validation?.requirementAllocation?.assignments || []).map(item => item.code));
  const usedOptions = plan ? added.filter(item => counted.has(item.code)) : added;
  const shortYear = catalogYear.replace(/-20/, "–");
  const details = [];
  if (usedOptions.length) {
    // Say what the older catalog lists and why this course needs an exception, then how to ask for one.
    const sentences = usedOptions.map(item => displayMessage(messages.messages, plan ? "catalog.exceptionNeeded" : "catalog.exceptionMayNeed", {
      shortYear, listed: item.listed.join(" or "), requirement: item.name, course: item.code
    }));
    const ask = plan
      ? displayMessage(messages.messages, "catalog.petitionAsk")
      : displayMessage(messages.messages, "catalog.petitionAskIfUsed", { pronoun: usedOptions.length === 1 ? "it" : "either" });
    details.push([...sentences, ask].join(" "));
  }
  if (findings.some(item => item.code === "ECONOMICS_COMPREHENSIVE_EVALUATION_CHANGED"
    && earlier.nonCourseMilestones.some(milestone => milestone.id === "ECONOMICS-COMPREHENSIVE-EVALUATION" && milestone.status === "REQUIRED"))) {
    details.push(displayMessage(messages.messages, "catalog.comprehensiveEvaluation", { shortYear }));
  }
  // When the note says a course needs an exception, the sentence "This plan uses the current requirements" would
  // contradict it, so it is left out. It stays alone when there is nothing to file or ask about.
  const needsException = usedOptions.length > 0;
  return {
    heading: needsException ? "" : "This plan uses the current Economics major requirements.",
    details
  };
}

// True when this plan's catalog note asks the student to file a petition.
export function planNeedsPetition(plan) {
  return Boolean(planningRequirementsNote(plan?.planningContext || {}, plan)?.details?.some(detail => /petition/i.test(detail)));
}
