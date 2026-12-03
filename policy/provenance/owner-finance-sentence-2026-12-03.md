# Finance sentence on no-plan screens — December 3, 2026

Authority: the owner asked on December 3, 2026 for the Finance sentence item on the to-do list ("Do soon" item 2) to be fixed and merged, leaving the choice between the two listed options to Claude.

Finding: the sentence "Finance and the other required courses do not fit by {term}. Bring this page to your advisor." was added to a no-plan screen whenever Finance was not done and no other cause had been found. Nothing checked that Finance was the problem. Example, panel student 34 (senior, Nov 22, 2026): with ECO 321, BUSN 323 or an ordinary elective (ECO 222) marked done, a plan exists, so Finance is no more the cause than any other remaining course. On the "could not finish checking" screen it also contradicted "This does not mean a plan is impossible."

Choice: option (a). Finance is named only when it is proven: every planner search for the student's own graduation target finds that no term left before graduation can hold any Finance course (`EMPTY_DOMAIN` for the finance requirement; the one-year-early comparison search does not count). The sentence then reads "You still need a Finance course (ECO 321 or BUSN 323), but no available term by {target} offers one. Ask your advisor about a later graduation year." (`infeasibility.financeNoOffering`, modelled on the existing `infeasibility.requiredOffering` sentence). Example: a senior on Jan 20, 2027 (after Winter drop/add) with only Finance left; May 2027 offers neither course. In every other case no Finance sentence shows.

Also fixed on the same screen: "1 required courses left" now reads "1 required course left".

Panel: only student 34 changes. Its screen now says "Your remaining classes do not fit before this graduation target. Review your graduation timeline and show this screen to your advisor." Its collapsed "Why am I seeing this result?" section, shown as on four other panel screens when there is no specific cause, adds the general "No plan fits all your choices..." line.

Check: `tests/finance-no-plan-sentence.test.js` (fails on the old code, 3 of 3).
