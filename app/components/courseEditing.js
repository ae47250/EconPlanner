"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isUnpublishedScheduleCondition, studentFriendlyUnavailableAdvice, studentFriendlyUnavailableReason, studentFriendlyBlockedMessage, studentFriendlyMoveCondition, studentFriendlyMoveDetails, studentFriendlyMoveNextStep, studentTermLabel, termWithYear } from "../../lib/planning/student-language.js";
import { planCourseIdentity, compactPlanCourse } from "../plannerShared.js";

const CourseMenuContext = createContext(null);

function useEditorPosition(open, anchorRef, placement = "left") {
  const [position, setPosition] = useState({});
  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const place = () => {
      const rect = anchorRef.current.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 24);
      const left = placement === "button"
        ? Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
        : rect.left >= width + 20
          ? rect.left - width - 8
          : Math.max(12, Math.min(rect.right + 8, window.innerWidth - width - 12));
      const top = Math.max(12, Math.min(rect.top, window.innerHeight - 280));
      setPosition({ position: "fixed", left, top, width,
        maxHeight: Math.min(320, window.innerHeight - top - 12), overflowY: "auto", margin: 0, zIndex: 20 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, anchorRef, placement]);
  return position;
}

function ExtraCoursePicker({ plan, onEdit, busy, feedback }) {
  const planId = plan.id;
  const [termId, setTermId] = useState("");
  const term = plan.terms.find(item => item.slotId === termId);
  const menu = useContext(CourseMenuContext);
  const menuId = `${planId}:add`;
  const open = menu.openId === menuId;
  const trigger = useRef(null);
  const editorPosition = useEditorPosition(open, trigger, "button");
  const panel = useRef(null);
  const container = useRef(null);
  const [selected, setSelected] = useState(null);
  const close = () => { menu.setOpenId(current => current === menuId ? null : current); setSelected(null); setTermId(""); };
  useEffect(() => {
    if (!open) { setSelected(null); return; }
    const dismiss = event => { if (!busy && !event.composedPath().includes(container.current)) close(); };
    document.addEventListener("click", dismiss);
    return () => document.removeEventListener("click", dismiss);
  }, [open, busy]);
  const add = async (item, control) => {
    if (await onEdit({type:"add-extra",planId,toTermId:term.slotId,course:item.course},control)) close();
  };
  const usable = (term?.extraCourseOptions || []).filter(item => ["ALLOWED", "CONDITIONAL"].includes(item.status));
  const blocked = (term?.extraCourseOptions || []).find(item => !["ALLOWED", "CONDITIONAL"].includes(item.status));
  return <div className="plan-course-actions extra-course-picker" ref={container} onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); close(); trigger.current?.focus(); }
  }}>
    <button type="button" ref={trigger} aria-expanded={open} aria-label={`Add Econ course: ${plan.label}`} disabled={busy}
      onClick={() => menu.setOpenId(open ? null : menuId)}>Add Econ course</button>
    <div hidden={!open} ref={panel} style={editorPosition} className="course-change-panel" role="region" aria-label={`Add Econ course options: ${plan.label}`}>
      <button type="button" className="close-course-options" onClick={close}>Close ×</button>
      <strong className="change-menu-heading">{selected ? "Add Extra course" : "Add Economics course"}</strong>
      {busy && <p role="status">Checking…</p>}
      {feedback && <p className="comparison-edit-status is-error" role="alert">{feedback.message}</p>}
      {!term ? <>
        <span>Which term?</span>
        {plan.terms.map(item => <button type="button" className="change-menu-option" key={item.slotId} onClick={() => setTermId(item.slotId)}>{studentTermLabel(item.term)}</button>)}
      </> : <>
      <button type="button" className="change-menu-option" onClick={() => { setTermId(""); setSelected(null); }}>← {studentTermLabel(term.term)}</button>
      {selected ? <>
        <strong>{selected.course === "ECO elective" ? "ECO elective (200+)" : selected.course}</strong>
        <p className="change-confirm-warning">{studentFriendlyMoveCondition(selected, selected.course, menu.policyMessages)}</p>
        <div className="change-confirm-actions"><button type="button" disabled={busy} onClick={event => add(selected,event.currentTarget)}>Add course</button><button type="button" onClick={close}>Cancel</button></div>
      </> : <>
        {usable.length ? <section aria-label={usable[0].evidence === "published" ? "Published for this term" : "Future elective"}>
          <strong className="change-menu-heading">{usable[0].evidence === "published" ? "Published for this term" : "Schedule not yet published"}</strong>
          {usable.map(item => <button type="button" className="change-menu-option" key={item.course} disabled={busy} onClick={event => item.status === "CONDITIONAL" ? setSelected(item) : add(item,event.currentTarget)}>
            <span>{item.course === "ECO elective" ? "ECO elective (200+)" : item.course}</span><small>{item.title}</small>
          </button>)}
        </section> : <p>{blocked ? studentFriendlyUnavailableReason(blocked, menu.policyMessages) : "No eligible extra course is available in this term."} {blocked && studentFriendlyMoveNextStep(blocked, menu.policyMessages)}</p>}
        {term.extraCourseHistory?.length > 0 && <details><summary>Previously scheduled — not confirmed</summary>
          <ul>{term.extraCourseHistory.map(item => <li key={item.course}>{item.course} · {item.title}</li>)}</ul>
        </details>}
      </>}
      </>}
    </div>
  </div>;
}

function CourseChange({ course, termId, planId, onEdit, busy, feedback, onUndo, canUndo, compact = false }) {
  const menu = useContext(CourseMenuContext);
  const menuId = `${planId}:${planCourseIdentity(course)}`;
  const open = menu.openId === menuId;
  const setOpen = value => menu.setOpenId(current => value ? menuId : current === menuId ? null : current);
  const [choice, setChoice] = useState("");
  const [showSwaps, setShowSwaps] = useState(false);
  const trigger = useRef(null);
  const editorPosition = useEditorPosition(open, trigger);
  const container = useRef(null);
  const panel = useRef(null);
  const dismissTimer = useRef(null);
  useEffect(() => () => clearTimeout(dismissTimer.current), []);
  useEffect(() => {
    if (!open) return;
    // A click elsewhere does not close the menu while a change is being checked, so its answer is not lost.
    const dismiss = event => {
      if (!busy && !event.composedPath().includes(container.current)) { setOpen(false); setChoice(""); }
    };
    document.addEventListener("click", dismiss);
    return () => document.removeEventListener("click", dismiss);
  }, [open, busy]);
  useEffect(() => { if (!open) { setChoice(""); setShowSwaps(false); } }, [open]);
  const moves = (course.moveDestinationOptions || []).filter(item => item.status !== "CURRENT")
    .map(item => ({ ...item, key: `move:${item.id}`, edit: { type: "move", toTermId: item.id } }));
  const replacements = (course.replacementDestinationOptions || []).map(item => ({ ...item,
    key: `replace:${item.id}`, edit: { type: "replace-move", toTermId: item.toTermId, replacementCourse: item.course } }));
  const all = [...moves, ...replacements];
  // A blocked swap is about the course being swapped in, not the one leaving.
  const movingCourseFor = item => item.edit?.type === "replace-move" && item.course !== "ECO elective" ? item.course : course.course;
  const usable = all.filter(item => ["ALLOWED", "CONDITIONAL"].includes(item.status));
  const guidance = [...new Set(all.filter(item => !["ALLOWED", "CONDITIONAL"].includes(item.status))
    .map(item => studentFriendlyUnavailableAdvice({ ...item, movingCourse: movingCourseFor(item) }, menu.policyMessages))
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
    const reason = studentFriendlyUnavailableReason({ ...item, movingCourse: course.course }, menu.policyMessages);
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
  const isSwapGroup = group => group.items[0].edit.type === "replace-move" && group.items[0].edit.replacementCourse !== "ECO elective";
  const shownGroups = showSwaps ? optionGroups.filter(isSwapGroup) : optionGroups.filter(group => !isSwapGroup(group));
  const selected = usable.find(item => item.key === choice);
  useEffect(() => {
    menu.setConfirmingId(current => open && selected ? menuId : current === menuId ? null : current);
  }, [open, selected, menuId]);
  useLayoutEffect(() => {
    if (open && selected) {
      clearTimeout(dismissTimer.current);
      panel.current?.querySelector(".change-confirm-actions button")?.focus({ preventScroll: true });
    }
  }, [open, choice]);
  const close = () => { setOpen(false); setChoice(""); trigger.current?.focus(); };
  const apply = async (item, control) => {
    clearTimeout(dismissTimer.current);
    const saved = await onEdit({ ...item.edit, planId, fromTermId: termId, courseId: planCourseIdentity(course) }, control);
    if (saved) close();
  };
  return <div className="plan-course-actions" ref={container}
    data-current-term={`move:${termId}`} aria-label={`Changes for ${compactPlanCourse(course)}`}
    onPointerEnter={() => clearTimeout(dismissTimer.current)}
    onPointerLeave={event => {
      if (event.pointerType !== "mouse" || busy || selected || feedback?.failed) return;
      dismissTimer.current = setTimeout(() => { setOpen(false); setChoice(""); }, 350);
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && !busy) { event.stopPropagation(); close(); }
      if (event.key === "ArrowDown" && event.target === trigger.current) {
        event.preventDefault(); setOpen(true);
        requestAnimationFrame(() => container.current?.querySelector("[data-change-choice], [data-change-swaps]")?.focus());
      }
    }}>
    <button type="button" ref={trigger} data-course-edit-id={`${planId}:${planCourseIdentity(course)}:change`}
      aria-label={`Change ${compactPlanCourse(course)}`} aria-expanded={open}
      disabled={busy} onClick={() => { setOpen(true); setChoice(""); }}>{compact ? compactPlanCourse(course) : "Change"} ▾</button>
    <div hidden={!open} ref={panel} style={editorPosition} className="course-change-panel" role="region" aria-label={`Change ${compactPlanCourse(course)} options`}>
      <div className="course-editor-title"><strong>{compactPlanCourse(course)}</strong><button type="button" className="close-course-options" onClick={close} aria-label="Close course options">Close ×</button></div>
      {busy && !selected && <p role="status">Checking…</p>}
      {feedback?.failed && <p className="comparison-edit-status is-error" role="alert">{feedback.message}</p>}
      {!selected && (course.course !== "ECO 461" || optionGroups.length > 0) && (optionGroups.length ? <>
        {showSwaps && <button type="button" className="change-menu-option" data-change-swaps="back" onClick={() => { setShowSwaps(false); requestAnimationFrame(() => panel.current?.querySelector('[data-change-swaps="open"]')?.focus()); }}>← Take a different course</button>}
        {shownGroups.map(group => <section className="change-option-group" aria-label={group.label} key={group.label}>
        <strong className="change-menu-heading">{group.label}</strong>
        {group.items.map(item => <button type="button" className="change-menu-option"
          data-change-choice={item.key} data-change-status={item.status} key={item.key} disabled={busy}
          onClick={event => {
            if (item.status === "CONDITIONAL" || item.edit.type === "replace-move") { clearTimeout(dismissTimer.current); setChoice(item.key); }
            else apply(item, event.currentTarget);
          }}>
          <span>{item.edit.type === "replace-move" && item.edit.replacementCourse !== "ECO elective" ? item.edit.replacementCourse : termWithYear(item.label)}</span>
          {item.status === "CONDITIONAL" && !isUnpublishedScheduleCondition(item) && <small>{studentFriendlyMoveCondition(item, course.course, menu.policyMessages)}</small>}
        </button>)}
        {group.items.some(isUnpublishedScheduleCondition) && <small className="change-confirm-warning">{studentFriendlyMoveCondition(group.items.find(isUnpublishedScheduleCondition), course.course, menu.policyMessages)}</small>}
      </section>)}
        {!showSwaps && optionGroups.some(isSwapGroup) && <button type="button" className="change-menu-option change-menu-swaps" data-change-swaps="open" disabled={busy} onClick={() => { setShowSwaps(true); requestAnimationFrame(() => panel.current?.querySelector('[data-change-swaps="back"]')?.focus()); }}>Take a different course…</button>}
      </> : <p>{all.length ? studentFriendlyBlockedMessage({ ...all[0], movingCourse: movingCourseFor(all[0]) }, menu.policyMessages, { anotherTermExists: false }) : "No other move is available right now."}</p>)}
      {!selected && !showSwaps && optionGroups.length > 0 && closed.length > 0 && <section className="change-option-group" aria-label="Not available">
        <strong className="change-menu-heading">Not available</strong>
        {closed.map(group => <p className="change-menu-closed" key={group.key}>{group.terms && <span>{group.terms}</span>}
          <small>{group.reason}</small></p>)}
      </section>}
      {selected && <>
        <strong className="change-confirm-title">{selected.edit.type === "move" ? `Move ${compactPlanCourse(course)}` : `Replace with ${selected.edit.replacementCourse === "ECO elective" ? "ECO elective (200+)" : selected.edit.replacementCourse}`}</strong>
        <span className="change-confirm-term">{termWithYear(selected.label)}</span>
        {selected.edit.replacementCourse === "ECO elective" && <p>Choose the course when the schedule is published.</p>}
        {!feedback?.failed && <p className="change-confirm-warning">{studentFriendlyMoveCondition(selected, course.course, menu.policyMessages)}</p>}
        <details className="course-reason-details"><summary>Full check details</summary><p>{studentFriendlyMoveDetails(selected)}</p>
        </details>
        <div className="change-confirm-actions">
          <button type="button" aria-label="Apply change" disabled={busy} onClick={event => apply(selected, event.currentTarget)}>{busy ? "Checking…" : selected.edit.type === "move" ? "Move" : "Replace"}</button>
          <button type="button" disabled={busy} onClick={close}>Cancel</button>
        </div>
      </>}
      {!selected && usable.length === 0 && course.course !== "ECO 461" && guidance.slice(0, 1).map(reason => <p className="change-menu-guidance" key={reason}>{reason}</p>)}
      {!selected && course.extra === true && <button type="button" disabled={busy} onClick={async event => {
        if (await onEdit({type:"remove-extra",planId,fromTermId:termId,courseId:planCourseIdentity(course)},event.currentTarget)) close();
      }}>Remove Extra course</button>}

    </div>
    {feedback && !feedback.failed && <p className="comparison-edit-status" role="status">{feedback.message}</p>}
    {canUndo && <button type="button" className="comparison-undo" disabled={busy} onClick={onUndo}>Undo last plan edit</button>}
  </div>;
}

export { CourseMenuContext, useEditorPosition, ExtraCoursePicker, CourseChange };
