# Next-year outcome changes for the owner to review

Made Dec 3, 2026 from the recorded outcomes of the generated students (`tests/panel/generated-outcomes-core.json` for 2026-27 and `generated-outcomes-next-year.json` for later dates). Each line is the same student (standing, graduation pace, courses done) at the same point in the school year, one year apart: Aug 25, 2026 against Aug 1, 2027; Nov 22, 2026 against Nov 22, 2027; Jan 12, 2027 against Jan 12, 2028; Apr 28, 2027 against Apr 28, 2028.

The next-year sweep currently records these answers as expected. Each one should be approved as intended or treated as a defect.

Causes found so far (checked on two examples, not all lines):
- **No published 2027-28 schedule.** Until a schedule is published, plans allow one Economics elective per term (`EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED`).
- **No 2027-28 college calendar in the app.** Jan 12, 2027 falls inside Winter 2027's drop/add week (Jan 11-15, `data/normalized/academic-calendars.json`), so the planner may still add courses to that term. For Jan 12, 2028 it has no calendar, so the current term gets no new courses (`MAJOR_COURSE_CAPACITY_EXCEEDED`). Without a calendar, Apr 28 counts as May term in 2028 but as Winter in 2027, and Aug 1-31 counts as summer.

Both should change when the 2027-28 schedule and calendar are added to the app (yearly update). Not checked: whether every line below clears then.

## Plan this year, no plan next year (16 students)

- sophomore 2028-01-12 custom_early [none]: balanced, explore-first -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- junior 2027-08-01 custom_early [ECO 113, ECO 114, MAT 113, ECO 213]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- junior 2027-08-01 custom_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- junior 2027-08-01 custom_early [BUSN 323, ECO 113, ECO 114]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- junior 2028-01-12 standard [none]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- junior 2028-01-12 one_year_early [none]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- junior 2028-01-12 custom_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257, ECO 321, ECO 161, ECO 221, ECO 333]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- senior 2027-08-01 standard [ECO 113, ECO 114, MAT 113, ECO 213]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2027-08-01 standard [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2027-08-01 standard [BUSN 323, ECO 113, ECO 114]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2027-08-01 one_year_early [ECO 113, ECO 114, MAT 113, ECO 213]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2027-08-01 one_year_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2027-08-01 one_year_early [BUSN 323, ECO 113, ECO 114]: balanced -> no plan: EXTRA_ELECTIVE_OFFERING_REVIEW_REQUIRED
- senior 2028-01-12 standard [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257, ECO 321, ECO 161, ECO 221, ECO 333]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- senior 2028-01-12 one_year_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257, ECO 321, ECO 161, ECO 221, ECO 333]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED
- senior 2028-01-12 custom_late [none]: balanced -> no plan: MAJOR_COURSE_CAPACITY_EXCEEDED

## A plan option lost next year (8 students)

- sophomore 2028-01-12 one_year_early [none]: plans balanced, explore-first, one-year-early -> plans balanced, explore-first
- sophomore 2028-01-12 custom_late [none]: plans balanced, explore-first -> plans explore-first
- sophomore 2028-01-12 custom_early [ECO 113, ECO 114, MAT 113, ECO 213]: plans balanced, explore-first -> plans balanced
- sophomore 2028-01-12 custom_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257]: plans balanced, explore-first -> plans balanced
- junior 2027-08-01 one_year_early [ECO 113, ECO 114, MAT 113, ECO 213]: plans balanced, one-year-early -> plans balanced
- junior 2027-08-01 one_year_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257]: plans balanced, one-year-early -> plans balanced
- junior 2027-08-01 one_year_early [BUSN 323, ECO 113, ECO 114]: plans balanced, one-year-early -> plans balanced
- junior 2028-01-12 one_year_early [ECO 113, ECO 114, MAT 121, ECO 213, ECO 214, ECO 257, ECO 321, ECO 161, ECO 221, ECO 333]: plans balanced, one-year-early -> plans balanced
