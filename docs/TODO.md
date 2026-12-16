# EconPlanner to-do list

## Done
- Plan card for generate_plans (PR #156)

## In progress
- Plugin parity: website plan edits, course options and plan setup (`codex/plugin-parity`, this PR).

## Waiting
- Hanover Guide second door that runs EconPlanner-plugin itself (parked by owner)

## To do
- Switch the Hanover Guide's EconPlanner door from move_course to edit_plan, then delete move_course and its tests
- Plan card: a term missing from the middle of only one plan is drawn at the bottom of the card instead of in date order (seen only with synthetic data)

The owner's list of work not done yet. Add an item when it comes up; remove it when it is done and merged.
Last updated: Dec 15, 2026.

## Status: ChatGPT plugin and Hanover Guide work (Dec 15, 2026)

### Done
- **Plan card for generate_plans (PR #156, merged Dec 15).** EconPlanner's server draws both plans in one fixed layout with the Open in EconPlanner button. Live test in ChatGPT passed: waiting line, card, button opens the plans on the website, short summary below the card.
- **EconPlanner-plugin v0.6.4** (ChatGPT): tells ChatGPT not to retype the schedule or link under the card. EconPlanner MCP Connector tools refreshed after the deploy.

### In progress
- **Plugin parity round (Codex, branch `codex/plugin-parity`).** Goal: the ChatGPT plugin does everything the website does, in words. New tool `edit_plan` (move, swap, add, remove a course; card after every change), new tool `course_options` (where a course can go, what can replace it, with the website's reasons), website setup choices added to `generate_plans` (custom graduation year, schedule already set, room for other courses, transfer and AP credit), plus one AGENTS.md line on the card's own wording. `move_course` stays for now because the Hanover Guide calls it.

### Waiting (start after the parity round merges)
- **ChatGPT plugin:** refresh the connector's tools, then one Plugin Creator edit so EconPlanner-plugin uses `course_options` and `edit_plan`.
- **Hanover Guide round (one Codex prompt, repo ae47250/HanoverGuide):** (1) the EconPlanner door's right-hand panel shows EconPlanner's own card, the way the HCplanner door shows HCplanner's screen; (2) the door switches from `move_course` to `edit_plan` and `course_options`; (3) keep the door's start screen (year and course buttons); (4) the HCplanner door sends on Enter like the other doors.
- **Then delete `move_course` and its tests** here, once nothing calls it.
- **Hanover Guide second door that runs EconPlanner-plugin itself:** parked by the owner.

### To do
- **Delete the old branch `codex/interactive-plan-card`** (commit a99810a, built on code from before PR #51; never merged). Owner to confirm.
- **Plan card:** a term missing from the middle of only one plan is drawn at the bottom of the card instead of in date order (seen only with synthetic data).
- **Course-title matching for typed course names** (parked; needs an owner decision on how strict the matching is).
- **Overload approval in chat:** left out of the parity round because it needs the student's academic probation status, which is personal information. Owner decides whether the plugin may ask for it.

## Ranked: what to do next (Dec 6, 2026)

Most important first. Ranking is Claude's judgement, weighing harm to real students and deadlines.

1. **A real advisee tries "Take a different course" before Winter registration** (outside the code; time-bound).
2. **Registrar petition rule, part 2: build a plan with the petition when no plan fits otherwise.** With both ECO 321 and BUSN 323, ECO 321 counts as Finance and BUSN 323 counts as an Economics elective only if the Student Academic Assistance Committee approves a petition. Part 1 (a note offering the petition) is PR #155. Part 2, owner decision Dec 6, 2026: when no plan fits without it, build the plan counting BUSN 323 as a petitioned elective, plus an overload if needed, both marked as needing approval. Example: sample student 5 (senior) would get a May 2027 plan. A full session of planner work (Claude's estimate). Details under "Planned, not started".
3. **Add the 2027-28 course schedule when it comes out (end of February 2027)**, then re-run the next-year comparison (details under Test plan, step 3).
4. **Student session kit** (think-aloud sessions on the wording). Only students can tell whether the sentences are understood.
5. **Check whether slow plans are still slow** (Nov 25: up to about 31 s). The no-plan PDF now also re-runs the planner for two later years when the student is out of time (measured about 3-10 s extra).
6. **Show the "a plan fits if you graduate in ..." line on the screen too.** It is in the PDF only (PR #153). Small.
7. **Test plan step 2: one check per owner decision**, then the scheduled run every two weeks (build before summer 2027).
8. **Move the last 58 or so sentences out of `app/page.js` and split the intake screen.** No change students see; makes later wording edits safe.
9. **Independent checker skips some checks when a transfer course is unconfirmed.** No student affected today.
10. **Unused-code decisions** (proof-of-completion fields, 54 lines; library code used only by tests, 88 lines).
11. **Test plan steps 4 and 5** (chains of plan edits; bug-planting run). Optional.
12. **At the next catalog release: change BUSN 323's catalog title to "Investments"** (owner decision Nov 30; the 2025-26 catalog record still says "Business Finance").
13. **Small:** the PDF writes school years as "2026–27", the screen as "2026/2027"; the "One Year Early" box could in theory list two causes.

## Planned, not started

- **Registrar petition rule, part 2 (how to build it).** Allow BUSN 323 in an elective slot only when ECO 321 fills Finance (requirement data `conditionalCourses`, `lib/planning/requirementAllocation.js`). Run that second search only when the first finds no plan. Checklist marker and "Needs confirmation" status for the petition. Same rule in the independent checker (`tests/oracle/`). Tests for a student it helps and one it must not touch.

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

## Carried from earlier notes (not re-checked on Dec 1, 2026; confirm each is still open before working on it)

- Some possible plans are slow to generate (measured Nov 25 on older code: sophomore targeting 2028 about 31 s, junior targeting 2028 about 15 s). Look into speeding this up.
- From GPT's PR #84 review: (a) make the fast "Not possible" answer explain itself from the rule's finding; (b) one shared "finish the plan" step instead of two copies; (c) optional: build export menus only for the selected plan.

## Known small gap

- The "One Year Early" box could in theory list two causes. Checked Dec 1, 2026: 0 of 102 boxes did. Left alone on purpose.
