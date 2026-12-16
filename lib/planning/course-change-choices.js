import { studentFriendlyMoveNextStep, studentFriendlyUnavailableAdvice, studentFriendlyUnavailableReason, termWithYear } from "./student-language.js";

export function courseChangeChoices(course, policyMessages) {
  const moves = (course.moveDestinationOptions || []).filter(item => item.status !== "CURRENT")
    .map(item => ({ ...item, key: `move:${item.id}`, edit: { type: "move", toTermId: item.id } }));
  const replacements = (course.replacementDestinationOptions || []).map(item => ({ ...item,
    key: `replace:${item.id}`, edit: { type: "replace-move", toTermId: item.toTermId, replacementCourse: item.course } }));
  const all = [...moves, ...replacements];
  // A blocked swap is about the course being swapped in, not the one leaving.
  const movingCourseFor = item => item.edit?.type === "replace-move" && item.course !== "ECO elective" ? item.course : course.course;
  const usable = all.filter(item => ["ALLOWED", "CONDITIONAL"].includes(item.status));
  const guidance = [...new Set(all.filter(item => !["ALLOWED", "CONDITIONAL"].includes(item.status))
    .map(item => studentFriendlyUnavailableAdvice({ ...item, movingCourse: movingCourseFor(item) }, policyMessages))
    .filter(advice => advice.suggestsFix).map(advice => advice.message))].slice(0, 2);
  const optionGroups = usable.reduce((groups, item) => {
    const label = item.edit.type === "move" ? "Move to"
      : item.edit.replacementCourse === "ECO elective" ? "Move as ECO elective (200+)"
        : termWithYear(item.label);
    const group = groups.find(group => group.label === label);
    if (group) group.items.push(item);
    else groups.push({ label, items: [item] });
    return groups;
  }, []);
  // Terms the course cannot move to, grouped so each reason is said once. A reason that names its own term
  // ("no section fits in Winter 2027") is grouped with the same sentence for other terms, naming them all.
  const closed = moves.filter(item => !["ALLOWED", "CONDITIONAL"].includes(item.status)).reduce((groups, item) => {
    const term = termWithYear(item.label);
    const reason = studentFriendlyUnavailableReason({ ...item, movingCourse: course.course }, policyMessages);
    const key = reason.split(term).join("\u0000");
    const group = groups.find(entry => entry.key === key);
    if (group) group.terms.push(term);
    else groups.push({ key, terms: [term] });
    return groups;
  }, []).map(group => {
    const names = group.terms.length > 1 ? `${group.terms.slice(0, -1).join(", ")} or ${group.terms.at(-1)}` : group.terms[0];
    return group.key.includes("\u0000") ? { key: group.key, reason: group.key.split("\u0000").join(names) }
      : { key: group.key, terms: group.terms.join(", "), reason: group.key };
  });
  return { all, movingCourseFor, usable, guidance, optionGroups, closed };
}

export function extraCourseUnavailableReason(item, messages) {
  const advice = studentFriendlyUnavailableAdvice(item, messages), next = studentFriendlyMoveNextStep(item, messages);
  return [advice.message, next && !advice.suggestsFix && !advice.message.includes(next) ? next : null].filter(Boolean).join(" ");
}
