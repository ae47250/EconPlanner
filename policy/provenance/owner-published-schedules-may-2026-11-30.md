# Owner report, 2026-11-30: "Published schedules" left out a May course

The owner asked why the "Published schedules as of the plan date" list showed only one Winter 2027 course and no May course.

- ECO 321 was correctly missing in his example: the plan had swapped ECO 321 for BUSN 323 (Fall 2027, not yet published).
- The May course was a bug. The plan names the May term "Spring/May 2027", the list looked for "May 2027", so no May course ever matched. A course planned in a May term that has a published section (for example ECO 222 in May 2027) is now listed under "May 2027".
- A line for the May term is added where a planned May course has a published section.
- The box title "Published schedules as of the plan date (October 17, 2026)" did not tell students what the box is. The owner chose, from three shortened options: "Courses confirmed to be offered, with class times (as of October 17, 2026)" (key `plan.upcomingTitle`).
