// EconPlanner's 2026-27 schedule must match HCplanner's, which is built from the Registrar's
// 2026-27 schedule file (owner ruling 2026-12-16: the Registrar file decides conflicts).
// Catches a section that is missing or has the wrong days or times, as PSY 217 and MAT 217 L were.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const HCPLANNER_SCHEDULE = "https://raw.githubusercontent.com/ae47250/HCplanner/main/data/2026-27/schedule.json";
const DAY = { MON: "M", TUE: "T", WED: "W", THU: "R", FRI: "F" };
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
// Fall 2026 ECO 114 C also meets Tuesday 9:00-12:00; EconPlanner stores one meeting per section
// (policy/provenance/owner-registrar-csv-2026-2027-2026-12-16.md).
const ONE_OF_SEVERAL_MEETINGS = new Set(["FALL ECO 114 C"]);

const readJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));

export function scheduleDifferences(econSchedule, majorCourses, hcSections) {
  const econ = new Map();
  for (const term of econSchedule.terms) {
    for (const section of term.sections) {
      const key = `${term.canonicalTerm} ${section.course} ${section.sectionId.split("-").at(-1)}`;
      const meeting = section.meeting;
      econ.set(key, [meeting.days.map(day => DAY[day]).join(""), minutes(meeting.startTime), minutes(meeting.endTime)].join(" "));
    }
  }
  const hc = new Map();
  for (const course of new Set([...majorCourses, ...[...econ.keys()].map(key => key.split(" ").slice(1, 3).join(" "))])) {
    for (const section of hcSections[course] || []) {
      hc.set(`${section.term} ${course} ${section.sec}`, section.meet.map(meet => meet.join(" ")));
    }
  }
  const differences = [];
  for (const [key, meetings] of hc) {
    if (!econ.has(key)) differences.push(`${key}: missing from EconPlanner`);
    else if (meetings.length > 1 && !ONE_OF_SEVERAL_MEETINGS.has(key)) differences.push(`${key}: Registrar lists ${meetings.length} meetings`);
    else if (!meetings.includes(econ.get(key))) differences.push(`${key}: EconPlanner ${econ.get(key)}, Registrar ${meetings.join(" + ")}`);
  }
  for (const key of econ.keys()) if (!hc.has(key)) differences.push(`${key}: not on the Registrar schedule`);
  return differences;
}

test("every 2026-27 section of a major course matches the Registrar schedule in HCplanner", async () => {
  const econSchedule = await readJson("../policy/schedules/2026-2027.json");
  const majorCourses = Object.keys((await readJson("../data/normalized/economics/course-info.json")).courses);
  const response = await fetch(HCPLANNER_SCHEDULE);
  assert.equal(response.status, 200, `could not read ${HCPLANNER_SCHEDULE}`);
  const hcSchedule = await response.json();
  assert.deepEqual(scheduleDifferences(econSchedule, majorCourses, hcSchedule.sections), []);
});
