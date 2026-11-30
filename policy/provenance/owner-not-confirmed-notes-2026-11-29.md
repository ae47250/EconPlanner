# Owner decision 2026-11-29: delete the "not confirmed" plan notes, shorten the future-years sentence

Owner approved ("go") after Claude assessed ChatGPT's two wording recommendations.

1. Delete these notes from the "Future years" box on the screen, in the report and in the PDF (one shared list, `lib/planning/plan-notes.js`):
   - "This plan places BUSN 323 in {term}. Its future offering is not confirmed."
   - "This plan places ECO 321 in {term}. Future adjunct staffing is not confirmed."
   - "ECO 257 was last offered in {term}. Its future offering is not confirmed."
2. `plan.futureYears` now reads: "Courses in terms without published schedules are tentative. Pick courses when the schedule is published."

Why: the box already says unpublished terms are tentative, so each course note repeated it. The ECO 321 note also suggested a petition, but a petition is needed only when a student takes both BUSN 323 and ECO 321 and wants BUSN 323 to count as an elective. BUSN 323 was added by the Economics Department as an emergency patch in case ECO 321 is not offered regularly.

Unchanged on purpose: the petition sentence (`allocation.financePetition`); the note shown when no Finance course is placed yet ("Prefer BUSN 323 when it fits..."), which carries advice; the unused "future" text in `policy/historical-offerings/economics-advice.json`.
