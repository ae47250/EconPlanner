# Fixes from the December 2, 2026 AI tester report

Authority: the owner's December 1, 2026 decision that a no-plan screen states one cause and does not repeat the same advice (`owner-no-plan-wording-2026-12-01.md`), the owner's November 26-27 wording decision ("May", not "Spring/May", wherever students read a term), and the owner forwarding the tester report on December 2, 2026.

1. Advisor advice appeared twice on no-plan screens. The course-count screen said "Review your graduation timeline and show this screen to your advisor." above a cause that ends "Choose a later graduation year or talk with your advisor." The elective-shortfall screen said "Review the details below with your advisor." above a cause that ends "so ask your advisor." Now, when the cause already tells the student to see an advisor, the cause is the main message under the heading, so the advice appears once. When the cause gives no advisor advice (for example panel students 37 and 38), the general advisor sentence stays, so no advice is lost. Panel students 33, 34, 35, 40, 41, 43, 45, 51, 52 each lose that one repeated line; no other screen text changed.
2. The schedule-adjustment controls said "Spring/May 2028". They now say "May 2028".
3. The "Room for other courses" summary could show an internal label such as "winter-2027: 2" for a term no longer in the plan. Such stale entries are now left out of the summary, and the summary row is hidden when only stale entries remain. They never affected the plan (the planner reads room only for terms in the plan).
4. Course search showed "1 courses". It now says "1 course".

Check: both generated-student sweeps now fail if a no-plan screen says "advisor" more than once (`advisorMentions` in `tests/helpers/generated-students.js`). On the old wording the check fails in both sweeps; with the fix, none.
