# Owner decision, 2026-11-30: tell the student what to do about a class-time clash

After PR #112, the Add Econ course picker explained a clash ("ECO 161 meets at the same time as ECO 321 in Winter 2027.") but gave no action.
Other blocked messages end with an action, for example "Move the other elective first."

- New sentence (policy/messages/en-US.json, key `move.sectionClashNextStep`): "Move {clashing} to another term first, or choose a different term."
- Shown only under the clash sentence, in the Add Econ course picker. Two or more courses read "ECO 321 and MAT 217".
- Offering restrictions still get no suggested action, because moving a course cannot fix them.
- The owner approved this wording on 2026-11-30 ("both things").
