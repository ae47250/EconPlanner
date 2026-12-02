# Owner decision applied: one cause on the elective no-plan screen — December 1, 2026

Authority: the owner's December 1, 2026 decision that a "Not possible" screen shows one cause (`owner-no-plan-wording-2026-12-01.md`, item 1), and the owner's "go" on the test plan in the session dated 2026-12-01.

Finding: 8 of the 74 no-plan screens among the 384 generated students (`tests/panel/panel-core-sweep.test.js`) showed two causes. Example: junior, plan date 2027-04-28, standard pace, ECO 113, ECO 114, MAT 113 and ECO 213 completed. The screen said "Finance and the other required courses do not fit by your graduation target. Bring this page to your advisor." and also "You need 1 more Economics elective than the usual schedule offers to finish by May 2028. ..." Finance was not the cause: with ECO 321 or BUSN 323 marked done there is still no plan, and with one more elective marked done there is a plan.

Change: when the shortfall is an elective in a year with no published schedule, only the elective sentence shows (`lib/planning/noPlanResult.js`). The Finance sentence still appears in other cases, unchanged in wording, and now comes from `policy/messages/en-US.json` (`infeasibility.financeUnmet`) instead of the code.

Check: both generated-student sweeps now fail if any no-plan screen shows more than one cause (`noPlanCauseLines` in `tests/helpers/generated-students.js`).
