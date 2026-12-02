# EconPlanner to-do list

The owner's list of work not done yet. Add an item when it comes up; remove it when it is done and merged.
Last updated: Dec 2, 2026.

## Planned, not started

- **Student session kit.** A script, five fictional student cards and a note sheet for 20-minute "think aloud" sessions with five Economics students. Purpose: find out whether students understand the sentences on the screen, which no automated test can check. The cards should reach the tricky screens: "Not possible", the petition note, "Taking now", and changing a plan. Afterward, each wording problem found becomes a fix. Decided Dec 1, 2026: not now, later.

- **Finance sentence on no-plan screens: owner decision needed.** The sentence "Finance and the other required courses do not fit by {term}. Bring this page to your advisor." (`infeasibility.financeUnmet`) shows whenever Finance is not done and no other reason was found (`lib/planning/noPlanResult.js`). The app never checks that Finance is really the problem. On the "could not finish checking" screen it sits next to "This does not mean a plan is impossible," which contradicts it. Options: (a) show it only when Finance is proven to be the blocker, or (b) drop it from that screen. Found by the blind review of PR #121.

## Outside the code

- A real advisee tries "Take a different course" before Winter registration.
- Re-send the full test prompt to GPT, asking it to do only the parts marked "not done" (not yet confirmed as done).

## Carried from earlier notes (not re-checked on Dec 1, 2026; confirm each is still open before working on it)

- Some possible plans are slow to generate (measured Nov 25 on older code: sophomore targeting 2028 about 31 s, junior targeting 2028 about 15 s). Look into speeding this up.
- From GPT's PR #84 review: (a) make the fast "Not possible" answer explain itself from the rule's finding; (b) one shared "finish the plan" step instead of two copies; (c) optional: build export menus only for the selected plan.
- Correct the BUSN 323 catalog title to "Investments". Needs a new catalog release because released catalogs are locked.

## Known small gap

- The "One Year Early" box could in theory list two causes. Checked Dec 1, 2026: 0 of 102 boxes did. Left alone on purpose.
