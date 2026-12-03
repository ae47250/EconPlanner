import { readFile } from "node:fs/promises";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { runSweep, sweepTests } from "../helpers/generated-students.js";

// The same 4 x 4 x 6 students as panel-core-sweep.test.js, on four dates in 2027-28 (Aug 1 and Nov 22, 2027;
// Jan 12 and Apr 28, 2028) and two in 2028-29 (Aug 25 and Nov 22, 2028): 4 x 6 x 4 x 6 = 576 students.
// The app uses today's date, so this is what students see when no schedule or college calendar is loaded
// for those years. Without a calendar the app goes by the month: June to August is summer (so Aug 1 and
// Aug 25 plan from the coming Fall) and April counts as May term (lib/planning/horizon.js).
// June and July dates are not generated: the test's own year rule (expectedHorizon) starts the school year
// in August, and the owner has not yet decided how summer dates should work.
// The recorded outcomes include answers that are worse than the same student gets this year; they are
// listed for the owner in docs/next-year-outcome-changes.md.
// Limit: the Independent Oracle knows only the 2026-27 published schedule, so for these years it checks
// the rules (prerequisites, terms, loads, requirements) but not which courses are offered.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const results = await runSweep(["2027-08-01", "2027-11-22", "2028-01-12", "2028-04-28", "2028-08-25", "2028-11-22"], data, runtimePolicyBundle());
sweepTests(results, { expected: 576, minGraded: 400, outcomesFile: new URL("./generated-outcomes-next-year.json", import.meta.url) });
