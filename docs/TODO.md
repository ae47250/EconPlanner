# EconPlanner to-do list

The owner's list of work not done yet. Add an item when it comes up; remove it when it is done and merged.
Last updated: Dec 16, 2026.

## Status: ChatGPT plugin and Hanover Guide work (Dec 16, 2026)

### Done
- **Plan card for generate_plans (PR #156, merged Dec 15).** EconPlanner's server draws both plans in one fixed layout with the Open in EconPlanner button. Live test in ChatGPT passed.
- **EconPlanner-plugin v0.6.5 (ChatGPT) uses course_options and edit_plan.** Live swap test passed (ECO 321 to BUSN 323).
- **Plugin parity round (PR #158).** Tools `edit_plan` and `course_options`, website setup choices in `generate_plans`.
- **Plugin round 3 (PR #159, merged Dec 16).** No-plan reasons, saved-plan viewing, refused-edit and setup parity, course-choice wording, fuller card advice, host-neutral links.
- **Card address follows the card (PR #160, merged Dec 16).** ChatGPT now shows the new card after every change.
- **Hanover Guide EconPlanner door (HanoverGuide PR #14, merged Dec 16).** Chat on the left, EconPlanner's own card on the right. Live test passed.
- **Form round (PR #163 and HanoverGuide PR #16, merged Dec 16).** open_planner start form, move_course removed, the Guide door opens on EconPlanner's form. Live tests passed in ChatGPT and the Guide. Duplicate local folder ~/Documents/ChatGPT/EconPLANNER is gone.
- **HCplanner door standardised (HanoverGuide PR #17, HCplanner PR #64, merged Dec 16).** The Guide no longer restyles HCplanner's form or checks a fingerprint. Plan-key messages say truthfully whether a key was dropped or never existed. Live test passed.
- **Big red waiting banner (PR #167 and HanoverGuide PR #18, merged Dec 16).** "Building your plan…" and the Guide's waiting lines show in large white letters on red. Changed the same evening to dark green (owner: red was too much), with the waiting words on the button only: PR #174 and HanoverGuide PR #24.
- **Guide door layout (HanoverGuide PR #18, merged Dec 16).** Wider results panel, no intro screen flashing on reload. Live.
- **Course facts tool `course_info` (PR #168, merged and live Dec 16).** Gives a course's catalogue description (with PDF page), its 2026-27 instructors from the schedule and its 2025-26 instructors from the registrar file, for every course in the major, including MAT 113, 121, 217, PSY 217 and BUSN 323. MAT 131 is not listed for the major in the 2026-27 catalogue. ECO 461 title fixed to "Senior Seminar: Econometrics". Live Guide test passed (ECO 321: description and Hamzeh A. Jaradat, Winter 2027). ChatGPT tools refreshed.
- **2026-27 schedule corrected from the Registrar's file (Dec 16, this PR).** MAT 217 Winter K and L, MAT 121 Fall A seats, PSY 217 Fall A added. New check `tests/schedule-matches-hcplanner.test.js` fails when a major course's 2026-27 section is missing or has other days or times than HCplanner's schedule (built from the Registrar file). Course patterns for both years: `reviews/Econ-course-patterns-2025-27.md` in the Econplanner Project.
- **Fewer Vercel builds (Dec 16).** All three apps skip the build when a change touches only docs or .md files.
- **Vercel builds only `main` (Dec 16).** `vercel.json` in all three apps (`git.deploymentEnabled`): work branches no longer get a preview build. 52 of 89 builds in one day were previews, which is how the 100-a-day free limit was reached. No test uses a preview link.
- **Plan card round (PR #174, live Dec 16).** The card (ChatGPT and the Guide's right panel) now separates school years with a heading and a line, draws each course in its own box with a line between the two plans, and has no purple difference bars. "Change my year or courses" returns to the start form with the earlier answers kept. Under "More courses" the courses are grouped as on the website (Required Economics foundations, Mathematics and statistics, Finance, Other Economics courses), with BUSN 323 in the list. On the website, "Regenerate this plan" is now "Undo all my changes to this plan" (same answers always gave the same plan, so the old name looked dead). The saved Major Declaration Form's tab title is "Major Declaration Form". Checked live in the Guide door: year headings, boxes, and the form coming back with Sophomore, ECO 113 and ECO 114 still ticked.
- **Guide door round (HanoverGuide PR #24, live Dec 16).** Heading "Plan your Economics major"; the name is "EconPlanner" everywhere (no "EconPlanner Live"); a question that names a course is put to the planner before any refusal ("Tell me about PSY 217." now answered live). Both doors: 50 questions per chat, a chat lasts 30 minutes from its last reply (it used to end 30 minutes after its first message), and any stop (limit, ended chat, wait a minute) shows as a yellow box under the Send button with the reason, with the typed message kept in the box.
- **Comparison rule and time-out message (HanoverGuide PR #26, live Dec 16).** From a live demo in the HCplanner door: "Which minor adds the fewest across all Hanover minors?" first got a two-minor answer that did not say so, then ran into the two-minute limit with "could not finish". Now the chat compares at most three options per reply, names them, says the rest are not compared yet and asks which to try next (checked live: 17 seconds, three minors named, panel matched). A reply that passes two minutes says so and says what works. The real fix, one call that ranks every minor, is HCplanner to-do row RM.

- **Explore round (Dec 16, this PR, HanoverGuide and HCplanner PRs of the same day).** From the review `reviews/Planner-explore-finalize-handoff-review-2026-12-16.md` in the Econplanner Project and the owner's decisions:
  - **The plan PDF is never stored.** The PDF service returns the file and keeps nothing (`storeResult: false`).
  - **Registrar's Major Declaration Form.** The plan screen has "Save Major Declaration Form". The Registrar's own fillable form (`public/forms/`, the same file as HCplanner's) is filled in the browser: Major, Bachelor of Arts, required courses, electives, ECO 461 on the Culminating Experience line, the cognate, credit, term and the instructor where the 2026-27 schedule names one. A slot with no course chosen is listed by slot name and term. Name, ID number, advisor, signatures and dates stay empty and typeable. Nothing is stored. Check: `tests/major-declaration-form.test.js`.
  - **Chat rules.** Guide doors: tool calls run in order, the chat keeps the planner's earlier answers and notes, gives no pick of its own, says which option the panel shows, and points to the other door for what its own door cannot plan. HCplanner: alternatives are planned one at a time. Chat limit: 50 questions in both doors (25 until HanoverGuide PR #24).
  - **Standing chat test list:** `docs/chat-test-list.md`.

### Waiting
- **Live at the end of Dec 16:** EconPlanner main `fb2af17`, Hanover Guide main `ac98204`, HCplanner main `4b243cb`. No open pull request in EconPlanner or the Guide; HCplanner has #73 (study abroad and early graduation, the other chat's). ChatGPT's EconPlanner connector tools were refreshed after PR #174. Checked on the live EconPlanner site earlier the same day: the plan PDF comes back with no stored-report number, the Save Major Declaration Form button is on every plan card, course_info gives meeting days and times.
- **Chat test list run live in both Guide doors, Dec 16** (`docs/chat-test-list.md`, with "Are you sure?" and "Is that all?" after every answer). EconPlanner door: E1 to E5, E6 (ECO 214) and E7 passed; "Tell me about PSY 217." failed at first and passes since HanoverGuide PR #24. HCplanner door: H1, H2, H4, H5, H6, H7 passed; H3 partly (the first answer said no free courses and one overload term, the planner says minus one and two terms; the chat corrected itself after asking the planner again). No answer was taken back without a new planner answer. Not run: the advisor questions A1 to A6, and the whole list inside ChatGPT.
- **Live demo in the HCplanner door, Dec 16 night (entered from the Guide's front page, fictional Economics student).** Passed: build a plan (10 s), Mathematics or Business minor (14 s, matched the panel), Economics and Political Science double major (13 s), who teaches ECO 114 and when (4 s, all four sections match the Registrar's 2026-27 file), an off-topic question (refused), study abroad ("HCplanner can't plan that yet", points to EconPlanner). Failed, then fixed in HanoverGuide PR #26: the all-minors question above.

### To do
- **On-screen plan rule (as in the HCplanner door, Dec 18, 2026):** the Guide fills in the plan on screen for ordinary edits; an earlier plan-N only when the student asks to go back or compare.
- **Chat rules inside ChatGPT.** EconPlanner's server instructions may only state facts (a test forbids reply wording), so the no-pick and which-option-is-shown rules live in the Guide. For ChatGPT they go into the plugin's skill through Plugin Creator. ChatGPT's own behaviour with comparisons has not been examined.
- **Four more status sentences sit in `app/page.js`** (Major Declaration Form: filling, saved, and two not-saved reasons). Move with the others listed under "Follow-ups found Dec 5, 2026".
- **Major Declaration Form, later:** a term for courses already taken (the app does not know it, so the form says "Completed", "AP credit" or "Transfer credit" and the student types the term), a second-major copy, and other majors (HCplanner item AE, which also waits on the minor form).
- **Possible slip to check:** in the swap test the chat said BUSN 323 cannot go in May "because ECO 321 isn't offered then". Compare with the planner's own reason.
- **Major Declaration Form, from the Dec 16 blind review, not built:** (1) open the saved form once in Adobe Acrobat and type a name (checked only in Chrome's PDF viewer); (2) for years with no published schedule the form prints the planned term as a plain term, and ECO 213 and ECO 214 can each land in Fall 2027 on different students' forms although only one runs then; (3) three titles differ slightly from the catalogue's wording (ECO 257, MAT 113, "Spring/May" for Spring Term).
- **Hanover Guide, small:** at the limit the EconPlanner door's page line still reads "Trial limit reached. Start a new conversation." (`career_page.py`) while the server's reason says 50 questions and New chat.
- **Found in the Dec 16 review, not built:** the HCplanner door passes a failed plan call to its panel, and the Guide has no route for a comparison whose second call fails.
- **Not seen live yet (covered by automated tests only):** the yellow stop box at the 50-question limit, and the new two-minute time-out sentence.
- **HCplanner door, from the Dec 16 demo:** asked about all minors, the chat compares the first three alphabetically (Anthropology, Archaeology, Art History), not the ones closest to the major; fixed properly by HCplanner row RM. Not checked: with 2 years of high-school Spanish the plan still starts at SPA 115 (the chat says to take the placement test).
- **Website, small:** "Regenerate all plans" at the top has the same looks-dead problem the per-plan button had. "Undo all my changes to this plan" shows on a plan with no changes, because a browser test presses it there.
- **Vercel limit:** HCplanner's open branch `codex/ep2` (PR #73) still gets preview builds until it is updated from `main`. A docs-only merge to `main` still creates a cancelled deployment record; whether those count toward the 100 a day is not checked.
- **Branches:** Claude's session cannot delete GitHub branches. After each merge the owner gets one delete command per branch. EconPlanner deletes merged branches by itself; the Guide and HCplanner do not (GitHub setting "Automatically delete head branches" would end this).
- **Test course_info in a ChatGPT chat** (ask for a course's description and instructor).
- **Owner decision: ECO 222 every May or every other May.** It ran in May 2027 only of the last two years. Claude's recommendation: every other year (next May 2029) until a third year of schedules exists.
- **One shared schedule file for EconPlanner and HCplanner** (later). Today each app keeps its own copy; the new check catches drift.
- **Career Advisor door** (one shared interview file).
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

- **Kept on purpose (owner, Dec 16, 2026): the stored-PDF path in `lib/pdf-creation-client.js` and its tests.** The app asks the PDF service to store nothing, so this branch is not reached today. The owner may switch storage back on later. Do not remove it in a clean-up.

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
