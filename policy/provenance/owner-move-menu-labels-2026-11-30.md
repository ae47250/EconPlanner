# Owner decision, 2026-11-30: Move-menu term labels

The owner asked that the Move menu name terms the way the rest of the app does.

- Before: "2027/2028 Fall", "2027/2028 Winter", "2026/2027 May".
- After: "Fall 2027", "Winter 2028", "May 2027". Fall uses the first year; Winter and May use the second.
- Where: the Move menu list, the confirm line under it, and the drag-and-drop confirm question (app/components/courseEditing.js, using `termWithYear` in lib/planning/student-language.js).
- No new student sentences. Nothing in policy/messages changed, so the panel snapshots are unchanged.
