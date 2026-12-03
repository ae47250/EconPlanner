import { readFile } from "node:fs/promises";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { runSweep, sweepTests } from "../helpers/generated-students.js";

// The same 4 x 4 x 6 students as panel-core-sweep.test.js, on six dates after this school year:
// the first day of the 2027-28 year (Aug 1, 2027), its Fall, Winter and May terms, and Fall 2028.
// The app uses today's date, so this is what students see next year and the year after, when no
// schedule is published yet. 4 x 6 x 4 x 6 = 576 students. June and July dates are not generated
// (see expectedHorizon in tests/helpers/generated-students.js).
// Limit: the Independent Oracle knows only the 2026-27 published schedule, so for these years it checks
// the rules (prerequisites, terms, loads, requirements) but not which courses are offered.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const results = await runSweep(["2027-08-01", "2027-11-22", "2028-01-12", "2028-04-28", "2028-08-25", "2028-11-22"], data, runtimePolicyBundle());
sweepTests(results, { expected: 576, minGraded: 400, outcomesFile: new URL("./generated-outcomes-next-year.json", import.meta.url) });
