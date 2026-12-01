# Owner decision: Explore avoids May in the first planned year (2026-11-30)

**What a live tester saw.** Sophomore, plan date 2026-10-17, ECO 113 and ECO 114 done. Explore put MAT 113 in Winter 2027 and the elective ECO 222 in May 2027, although Winter had room. 8 of the 9 Explore plans in the 50-student panel put a first-year course in May.

**Cause.** When Fall is already past, the first year has only Winter and May left. Explore's recorded two-course tiers (`owner-may-last-2026-11-29.md`, "Explore keeps its own first-year two-course tiers") rank one course per term first, one in May second and two courses in one term last. Applied to Winter and May, that gives one course in each.

**Decision (owner, 2026-11-30).** In Explore, the first planned year avoids May. When only Winter and May are left, courses go in Winter and May is used only when Winter is full. May still holds one course at most.

**Scope.**
- Explore only, first planned year only, and only when the first year has just Winter and May left. A first year with Fall, Winter and May keeps the existing Explore and May-last tiers.
- Balanced is unchanged. A first attempt that also changed Balanced moved ECO 321 out for BUSN 323 in an existing test, which would break the ECO 321 rule (`owner-eco321-petition-2026-11-26.md`), so it was not used.
- This reverses the Explore ranking for a Winter and May year only (two courses in one term is no longer ranked last there).

**Where it lives.** `chooseTermShapes` in `lib/planning/distribution.js`, with tests in `tests/planning-distribution.test.js` and `tests/economics-owner-panel-decisions.test.js`. The tiers are written in code, like the May-last shapes, not in `policy/rules/planning-flexibility.json`.
