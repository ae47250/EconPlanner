import { readFile } from "node:fs/promises";
import { runtimePolicyBundle } from "../../lib/policy/compat-normalized.js";
import { runSweep, sweepTests } from "../helpers/generated-students.js";

// Every combination of the four answers that interact most (standing, plan date, graduation pace,
// courses done): 4 x 4 x 4 x 6 = 384 generated students, each checked automatically. All-pairs testing
// (panel-pairwise.test.js) covers the other answers; NIST finds most failures involve one or two answers
// but some need three or more, so the core four are tried in full. Dates are in the 2026-27 school year;
// panel-next-year-sweep.test.js runs the same students in 2027-28 and 2028-29.
const data = JSON.parse(await readFile(new URL("./students.json", import.meta.url), "utf8"));
const results = await runSweep(["2026-08-25", "2026-11-22", "2027-01-12", "2027-04-28"], data, runtimePolicyBundle());
sweepTests(results, { expected: 384, minGraded: 300, outcomesFile: new URL("./generated-outcomes-core.json", import.meta.url) });
