# EconPlanner to-do list

The owner's list of work not done yet. Add an item when it comes up; remove it when it is done and merged.
Last updated: Dec 3, 2026.

## Planned, not started

- **Student session kit.** A script, five fictional student cards and a note sheet for 20-minute "think aloud" sessions with five Economics students. Purpose: find out whether students understand the sentences on the screen, which no automated test can check. The cards should reach the tricky screens: "Not possible", the petition note, "Taking now", and changing a plan. Afterward, each wording problem found becomes a fix. Decided Dec 1, 2026: not now, later.

- **Finance sentence on no-plan screens: owner decision needed.** The sentence "Finance and the other required courses do not fit by {term}. Bring this page to your advisor." (`infeasibility.financeUnmet`) shows whenever Finance is not done and no other reason was found (`lib/planning/noPlanResult.js`). The app never checks that Finance is really the problem. On the "could not finish checking" screen it sits next to "This does not mean a plan is impossible," which contradicts it. Options: (a) show it only when Finance is proven to be the blocker, or (b) drop it from that screen. Found by the blind review of PR #121.

- **Test plan, steps 2 to 5** (full plan: `reviews/EconPlanner-test-plan-2026-12-01.md` in the Econplanner Project; step 1 done in PR #121):
  - **Step 2: one check per owner decision.** Each decision in `policy/provenance/owner-*.md` that can be checked from the screen or the plan becomes one rule, run on every panel and generated student. A failure is a defect or a question for the owner, never a loosened test.
  - **Step 3: next school year, plus a run every two weeks.** Partly done Dec 3, 2026: the generated students also run on four dates in 2027-28 and two in 2028-29 (576 students, `tests/panel/panel-next-year-sweep.test.js`), and 56 students follow a plan for a year and plan again (`panel-follow-plan.test.js`). Still to do:
    - **Owner review:** 16 students who get a plan this year get none at the same point next year, and 8 lose a plan option. The list and causes are in `docs/next-year-outcome-changes.md`. Approve each as intended or mark it a defect; then add a check that fails when a student's answer gets worse a year later unless the owner approved it.
    - **Owner decision:** how June and July plan dates should work. The app treats June to August as summer and plans from the coming Fall; the tests start the school year on Aug 1. The AI tester asked the same question (Jul 31 and Aug 1, 2027 both gave a May 2028 target).
    - Two common-sense checks: finishing one more course, or choosing a later graduation year, never takes away every plan.
    - A scheduled GitHub run every two weeks, on the 1st and 15th of each month (free: the repo is public and uses standard runners), that builds plans with that day's real date and sends one test request to the live site; GitHub emails the owner only on a failure. Build before summer 2027.
  - **Step 4: chains of plan edits.** Random sequences of 5 to 20 moves, swaps, adds and undos (fast-check model-based testing). After every step the Oracle checks the plan, Undo restores the exact earlier plan, and screen and PDF agree.
  - **Step 5 (optional): bug-planting run.** StrykerJS plants small deliberate errors in the no-plan and plan-note code to see which ones no test catches. Run once in Claude's workspace, not in GitHub.

## Outside the code

- A real advisee tries "Take a different course" before Winter registration.
- Re-send the full test prompt to GPT, asking it to do only the parts marked "not done" (not yet confirmed as done).

## Carried from earlier notes (not re-checked on Dec 1, 2026; confirm each is still open before working on it)

- Some possible plans are slow to generate (measured Nov 25 on older code: sophomore targeting 2028 about 31 s, junior targeting 2028 about 15 s). Look into speeding this up.
- From GPT's PR #84 review: (a) make the fast "Not possible" answer explain itself from the rule's finding; (b) one shared "finish the plan" step instead of two copies; (c) optional: build export menus only for the selected plan.
- Correct the BUSN 323 catalog title to "Investments". Needs a new catalog release because released catalogs are locked.

## Known small gap

- The "One Year Early" box could in theory list two causes. Checked Dec 1, 2026: 0 of 102 boxes did. Left alone on purpose.
