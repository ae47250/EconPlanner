# EconPlanner to-do list

The owner's list of work not done yet. Add an item when it comes up; remove it when it is done and merged.
Last updated: Dec 5, 2026.

## Planned, not started

- **Student session kit.** A script, five fictional student cards and a note sheet for 20-minute "think aloud" sessions with five Economics students. Purpose: find out whether students understand the sentences on the screen, which no automated test can check. The cards should reach the tricky screens: "Not possible", the petition note, "Taking now", and changing a plan. Afterward, each wording problem found becomes a fix. Decided Dec 1, 2026: not now, later.

- **Finish splitting the intake screen (`app/page.js`).** Step 3 of item F4 in the Nov 23 bloat review, never done. The file went from 4,691 to 2,055 lines, but one function, `Page` (line 322 to the end, about 1,730 lines), still does six jobs: holding the student's answers, asking the server for plans, plan edits and undo, the PDF download, restoring a saved session, and drawing the course form and layout. Move one job at a time into its own file, as the planning file was split on Dec 4, 2026 (PRs #128-#133). It will not reduce total lines and students see no change. Basis: React's guide says a component should ideally be concerned with one thing (react.dev/learn/thinking-in-react); there is no line limit. Risk: this code runs in the browser, so only the 15 browser test files cover it, not the generated students. Decided Dec 4, 2026: on the list, not urgent.

- **Test plan, steps 2 to 5** (full plan: `reviews/EconPlanner-test-plan-2026-12-01.md` in the Econplanner Project; step 1 done in PR #121):
  - **Step 2: one check per owner decision.** Each decision in `policy/provenance/owner-*.md` that can be checked from the screen or the plan becomes one rule, run on every panel and generated student. A failure is a defect or a question for the owner, never a loosened test.
  - **Step 3: next school year, plus a run every two weeks.** Partly done Dec 3, 2026: the generated students also run on four dates in 2027-28 and two in 2028-29 (576 students, `tests/panel/panel-next-year-sweep.test.js`), and 56 students follow a plan for a year and plan again (`panel-follow-plan.test.js`). Still to do:
    - **Next-year changes, waiting for the 2027-28 course schedule (expected end of February 2027).** Dec 4, 2026: the owner decided the app should cope better, so the 2027-28 college calendar went in (Hanover's published dates; drop/add is the first week of classes, and the first two days of May term, per the owner). That fixed 12 of the 24 students who did worse a year later. The other 12 (all on Aug 1, 2027) come from the missing 2027-28 course schedule; list in `docs/next-year-outcome-changes.md`. When the schedule is added, re-run the comparison, then add a check that fails when a student's answer gets worse a year later.
    - **Add the 2028-29 college calendar** when Hanover publishes it. No dates for 2028-29 are guessed.
    - Two common-sense checks: finishing one more course, or choosing a later graduation year, never takes away every plan.
    - A scheduled GitHub run every two weeks, on the 1st and 15th of each month (free: the repo is public and uses standard runners), that builds plans with that day's real date and sends one test request to the live site; GitHub emails the owner only on a failure. Build before summer 2027.
  - **Step 4: chains of plan edits.** Random sequences of 5 to 20 moves, swaps, adds and undos (fast-check model-based testing). After every step the Oracle checks the plan, Undo restores the exact earlier plan, and screen and PDF agree.
  - **Step 5 (optional): bug-planting run.** StrykerJS plants small deliberate errors in the no-plan and plan-note code to see which ones no test catches. Run once in Claude's workspace, not in GitHub.

## Unused-code items needing an owner decision (from the Dec 4, 2026 code measurement)

- **Proof-of-completion details on course records (about 54 lines, estimate).** Code in `lib/decision-engine/student-facts.js` (lines about 70-97) and `lib/decision-engine/student-history.js` (about 8-16, 65-68, 109-125) handles course records that carry proof-of-completion fields such as `completionEvidence`. The app and the ChatGPT plugin never send those fields, so this code never ran in any test or student run. The policy rules list `completionEvidence` as a required input (`policy/rules/terms-load-graduation.json`, lines 722 and 1030), so removing the code means a policy decision first.
- **Library code used only by tests (88 lines).** `lib/schedule/annual.js` (41 lines, used only by `tests/economics-schedule.test.js`), `lib/policy/equivalency-scope.js` (38 lines, only `tests/cp5a-plan-coverage.test.js`) and `lib/decision-engine/index.js` (pass-through file used only by 4 tests). The app never uses them. They can go only if the tests that use them go or are rewritten.

## Follow-ups found Dec 5, 2026

- **About 58 more student sentences are written straight into `app/page.js`** (estimate from a text search by the PR #152 reviewer; for example the intake questions and help text around lines 293-296, 479-541, 1067-1106, 1738-1972). PR #152 moved the seven edit-result and error sentences only. Moving the rest into `policy/messages/en-US.json` changes nothing students see; it makes wording edits safe. Best done together with the intake-screen split above, since it touches the same code.
- **Independent checker stops at a requirement question.** `auditExternalEconomicsPlanWithPrerequisites` (`tests/oracle/audit-external-plan.js` about lines 389-392) skips the prerequisite and schedule checks when a requirement question is open (for example an unconfirmed transfer equivalency). Tried and reverted in PR #152: continuing turned an unconfirmed PSY 217 transfer into a false "ECO 461 missing prerequisite" defect (core profile TR-THREE-YEAR-PROVISIONAL-EQUIVALENCY). A correct fix must count a pending equivalency claim as evidence for prerequisites (the requirement question already keeps the plan from being called valid) and needs a test case where a requirement question comes with a requirement allocation. No real student is affected today.

## Outside the code

- A real advisee tries "Take a different course" before Winter registration.
- Re-send the full test prompt to GPT, asking it to do only the parts marked "not done" (not yet confirmed as done).

## Carried from earlier notes (not re-checked on Dec 1, 2026; confirm each is still open before working on it)

- Some possible plans are slow to generate (measured Nov 25 on older code: sophomore targeting 2028 about 31 s, junior targeting 2028 about 15 s). Look into speeding this up.
- From GPT's PR #84 review: (a) make the fast "Not possible" answer explain itself from the rule's finding; (b) one shared "finish the plan" step instead of two copies; (c) optional: build export menus only for the selected plan.
- Correct the BUSN 323 catalog title to "Investments". Needs a new catalog release because released catalogs are locked.

## Known small gap

- The "One Year Early" box could in theory list two causes. Checked Dec 1, 2026: 0 of 102 boxes did. Left alone on purpose.
