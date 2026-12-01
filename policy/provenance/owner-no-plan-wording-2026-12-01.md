# Owner decisions: no-plan wording and Taking now courses — December 1, 2026

Authority: project owner and Economics Department domain expert, explicit answers in the session dated 2026-12-01. Effective from 2026-12-01 with no end date.

## 1. One cause on a "Not possible" screen

Finding: an AI tester entered a freshman targeting May 2027 (plan date 2026-10-17, BUSN 323, ECO 113 and ECO 114 completed). The screen listed three causes, each proving no plan fits, and repeated "offered only in Winter", "choose a later graduation year" and "advisor".

Decision (option A): when several causes each prove no plan fits, show only the most basic one: the course count first, then a required course with no offering, then ECO 461 timing. Implemented in `lib/planning/noPlanResult.js`. Panel student 51 is this case.

## 2. No terms left

Finding: generated test students (a senior planning in April 2027 for May 2027) saw "You have 12 required courses left and 0 terms left by May 2027. Even with a full course load each term, they cannot all fit."

Decision: when no terms are left, the sentence is "You have {requiredCourses} required courses left and no terms left before {term}. Choose a later graduation year or talk with your advisor." (`infeasibility.courseCapacityNoTerms`). Panel student 52 is this case.

## 3. A Taking now course that fills no requirement

Finding: a course the student marks Taking now that fills no requirement (for example MAT 217 when ECO 257 is already done) appears in the current term with no requirement. The Independent Oracle required every plan course to fill one.

Decision: the planner is right. A course the student is taking now is the student's own record even if it counts for nothing in the major. The Oracle accepts it (`tests/oracle/audit-external-plan.js`). It also stops treating a Taking now course as a schedule claim, under the existing decision in `owner-taking-now-not-offered-2026-11-25.md` (`tests/oracle/check-schedule-and-horizon.js`).
