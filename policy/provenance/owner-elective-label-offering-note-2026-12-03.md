# Owner decisions — shorter elective label, one offering note — December 3, 2026

Authority: project owner, in chat on 2026-12-03, answering three questions (each the recommended option).

This changes only what students read. It does not change any plan, rule, search or ranking.

1. **Elective label.** "Economics elective (200 level or higher)" wrapped onto two lines. It now reads "ECO elective (200+)" everywhere: plan grid, checklist, PDF, the change and move menus and the "Add Econ course" picker, where the hint under it reads "Choose the course when the schedule is published."
2. **Course list line.** The elective line said the same thing twice ("Economics elective (200 level or higher) — 200+ Economics elective — choose the course later", or "— Pick a course when the schedule comes out."). It now reads "ECO elective (200+) — any Economics course at the 200 level or higher. Choose it when the schedule is published." The sentence is in `policy/messages/en-US.json` (`elective.placeholderTitle`) instead of the code.
3. **Offering note.** "Previously offered in Fall and Winter." showed for every course in a future year with a past schedule (ECO 213, ECO 214, ECO 321, electives and others). It read as if the course runs in both terms. It now shows only for ECO 461 ("Offered only in Winter."). The "Future years" note already says terms without published schedules are tentative. The screen's list of offering lines under each plan, which could now only ever be empty, was removed; the PDF keeps its ECO 461 line.

4. **May-only electives in the "Future years" note** (follow-up the same day). The owner asked for a note on courses offered only in May. A note on the course itself could never show, because the planner only names an elective in a year with a published schedule; future years show "ECO elective (200+)". So when a plan still has an elective to pick in a future year, the "Future years" note now names the electives that ran only in May in past years: "Courses in terms without published schedules are tentative. ECO 222, ECO 224 and ECO 331 have run only in May. Check the schedule again when it is published." The list comes from the past schedules. It leaves out special topics (any ECO course ending in 60, such as ECO 160, 260, 360), which can run in any term, and courses the student has taken, is taking or has in the plan. Courses that ran only in Winter (ECO 257, ECO 337) are not listed.

Panel: the same 21 snapshots also change in this note.
