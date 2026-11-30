# Owner decision, 2026-11-30: say why a course cannot be added

In the Add Econ course picker, Winter 2027 said "No ECO 161 section fits in Winter 2027." It did not say why.
The reason: ECO 161 has one section, Tuesday and Thursday 12:20-2:05 PM, the same time as ECO 321 (Winter 2027).

- New sentence (policy/messages/en-US.json, key `move.sectionClash`): "{course} meets at the same time as {clashing} in {term}."
- Used only when the course is offered but every section meets at the same time as a course already in the term. Two or more courses read "ECO 321 and MAT 217".
- When no clash can be named, the old sentence "No {course} section fits in {term}." stays.
- The plan itself is unchanged. The plan never put two courses at the same time; only the explanation changed.
