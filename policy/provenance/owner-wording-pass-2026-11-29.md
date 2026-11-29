# Owner decision 2026-11-29: whole-wording pass over what students read

Owner request: the rules and prerequisite checks work; the words shown to students do not. Cut repeats, say each thing once, use plain words. Two blind readers (one reading as a first-time student, one as a skeptical last-year student) read 12 of the 50 panel students; the owner approved the list below ("GO").

| # | Change | Where it lives |
|---|---|---|
| 1 | The grid no longer shows "Seat availability not confirmed" on every row. The "Before you register" note says it once. The status line no longer repeats "Check seats and future schedules before you register." | `app/components/planCourseHelpers.js`, `lib/planning/plan-display.js` |
| 2 | One future-schedule sentence ("Courses in future years"). Removed: the checklist "Future schedules can change…" line, "A past schedule does not guarantee…", the "Past Fall/Winter/May schedules included…" code lists, and "Future offering unconfirmed." on electives. | `lib/planning/plan-notes.js`, `lib/planning/plan-presentation.js`, `policy/messages/en-US.json` (`plan.futureYears`) |
| 3 | "Previously offered in…" is shown only for courses in terms without a published schedule. On the screen, ECO 461 keeps only its grid note. | `lib/planning/plan-notes.js`, `app/components/PlanComparisonScreen.js` |
| 4 | Status said once. Removed "Each plan's status below says what it needs." | `app/components/PlanComparisonScreen.js` |
| 5 | A ready plan has no second status sentence. "Ask your advisor to review the notes below before relying on this plan." removed. | `lib/planning/plan-display.js` |
| 6 | Removed "This plan puts a different number of courses in each year than the usual … plan." (the rule result stays in the plan data). "Spreads the required classes…" is not shown when two or fewer terms hold courses. | `lib/planning/economics.js`, `app/components/PlanComparisonScreen.js` |
| 7 | "Published schedules" lists only the courses the student plans (a term with an elective still to pick keeps every Economics course). | `lib/planning/plan-notes.js` |
| 8 | Plainer wording: status label "Plan meets the major rules"; the HS sentence; the ECO 213/214 order sentence; "If you passed it, mark it Completed. If not, ask your advisor."; the tuition sentence says "courses in that period"; the overload sentence; the term label no longer repeats the year ("2026/2027 Fall"). | `lib/planning/plan-display.js`, `lib/planning/degree-designations.js`, `policy/messages/en-US.json` |
| 10 | When graduating one year early is not possible, the two target boxes are not shown; the "You cannot finish by…" sentence and the course count stay. | `app/components/PlanComparisonScreen.js` |

Not done in this change (owner told):
- #9 (put the petition sentence first; make the PDF "For your advisor" list every ask): reorders notes and would add a repeat in the PDF. Separate change if wanted.
- The AP/transfer credit checklist rows keep "Confirm with your advisor that it counts." The panel check (`scripts/panel/lint.mjs`) has a rule tied to that exact sentence; changing it needs the owner's OK to edit the check.
