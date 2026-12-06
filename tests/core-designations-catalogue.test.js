import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildDegreeDesignationInformation } from "../lib/planning/degree-designations.js";

// User problem: ECO 161 was missing from the app's Hanover Core list because the list was typed by hand.
// This compares the app's Economics Core list with the catalogue's own course descriptions, so a missing
// or extra course, or a Core area the app does not know, fails the test.
const catalogue = await readFile(new URL("../data/raw/hanover/catalog/2026-2027/economics-course-descriptions.md", import.meta.url), "utf8");
const policy = JSON.parse(await readFile(new URL("../policy/rules/planning-flexibility.json", import.meta.url), "utf8"))
  .generalDegreeDesignationInformation.designations;

function catalogueAreas() {
  const areas = {};
  for (const line of catalogue.split("\n").filter(text => /^ECO \d{3} /.test(text))) {
    const course = line.slice(0, 7);
    // Every sentence that mentions satisfying something must be a wording this test understands.
    for (const sentence of line.split(/(?<=\.)\s+/).filter(text => /satisf/i.test(text))) {
      const core = sentence.match(/^(?:Partially )?[Ss]atisfies (?:the )?([A-Z0-9]{2,3}) (?:Knowledge|Skills) in the Hanover Core\.$/);
      if (core) (areas[core[1]] ||= new Set()).add(course);
      else assert.match(sentence, /^(?:Partially )?[Ss]atisfies (?:the )?[A-Z0-9]{2,3} (?:CCR|ACE)\.$/, `Unrecognized Core wording: ${sentence}`);
    }
  }
  return Object.fromEntries(Object.entries(areas).map(([area, courses]) => [area, [...courses].sort()]));
}

test("the app's Economics Core list matches the 2026-27 catalogue course by course", () => {
  const fromCatalogue = catalogueAreas();
  const fromApp = Object.fromEntries(Object.entries(policy).map(([area, rule]) => [area, [...rule.courses].sort()]));
  assert.deepEqual(fromApp, fromCatalogue);
  assert.deepEqual(fromCatalogue.HS, ["ECO 113", "ECO 114", "ECO 161"]);
});

test("ECO 234 shows one SM and QL line in both Core versions", () => {
  for (const entryCatalogYear of ["2026-2027", "2025-2026"]) {
    const information = buildDegreeDesignationInformation({
      student: { courses: [{ code: "ECO 234", status: "completed" }] }, plan: {}, planningContext: { entryCatalogYear }
    });
    assert.deepEqual(information.items.map(item => [item.code, item.detail]), [["SM-QL",
      "ECO 234 partially counts toward Science and Mathematics (SM) and counts toward Quantitative Literacy (QL)."]], entryCatalogYear);
  }
});
