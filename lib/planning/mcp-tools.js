import { SELECTABLE_COURSE_CATALOG, STANDING_CHOICES, CATALOG_YEAR_CHOICES, FIRST_SHOWN_CODES } from "./intake-choices.js";
import { createHash } from "node:crypto";
import { editResultEnding } from "./edit-result-ending.js";
import { PLAN_CARD_HTML } from "./plan-card-html.js";
import { z } from "zod";
import { compactEconomicsPlanForValidation } from "./validation-payload.js";
import { encodeState, openInEconPlannerUrl, verifyPlanningState } from "./mcp-state.js";
import { buildPlanningSlots, resolvePlanningContext, normalizeScheduleSetByTerm } from "./horizon.js";
import { planAdviceText } from "./plan-advice.js";
import { sectionLabel } from "./plan-notes.js";
import { planReadinessLabel, planStatusExplanation } from "./plan-display.js";
import messages from "../../policy/messages/en-US.json" with { type: "json" };
import courseInfo from "../../data/normalized/economics/course-info.json" with { type: "json" };
import schedule2026 from "../../policy/schedules/2026-2027.json" with { type: "json" };
import { followingMayId, studyAbroadAdvisorContext, studyAbroadTermIds, updateStudyAbroadReservation, termReservationLimit } from "./study-abroad.js";
import { COURSE_PREREQUISITES } from "./course-prerequisites.js";
import { noPlanPresentation } from "./no-plan-presentation.js";
import { courseChangeChoices, extraCourseUnavailableReason } from "./course-change-choices.js";
import { browserPlanView } from "./move-options-view.js";
import { runtimePolicyBundle } from "../policy/compat-normalized.js";
import { displayMessage, studentDisplayMessages, studentFriendlyMoveCondition, studentFriendlyMoveDetails,
  studentFriendlyMoveNextStep, studentTermLabel, termWithYear } from "./student-language.js";
export const SERVER_INSTRUCTIONS = `Hanover College Economics major plans only. EconPlanner does not confirm course seats. Plans are a planning guide, not an official degree audit. Call generate_plans first. Use course_options for moves, replacements or term additions; pass each choice's edit unchanged to edit_plan. Use the newest stateToken after each accepted edit_plan. An earlier stateToken restores that earlier plan for 60 minutes while policy is unchanged. After expiry or a policy change, call generate_plans with the same student inputs.
Token lifetime is 60 minutes from creation. An earlier stateToken is how a change is undone. Call edit_plan without an edit to retrieve its saved plans.
Use only plan, course and term IDs returned by the tools. Term IDs look like winter-2027.
catalogYear is optional; leave it out unless the student states one. Course codes are written like ECO 113.
A course credited by AP or by another college is passed with its status and source as the generate_plans schema describes.
A refused change or a no-plan result carries EconPlanner's own reason for what needs to change.
open_planner shows EconPlanner's start form. course_info gives catalogue descriptions and who teaches or taught a course.
One generate_plans call covers one alternative, such as study abroad in fall or in winter; calls made one after another give results to compare on graduation target, status, advice and conditions.
The plans do not weigh interest, career or graduate-school plans, so EconPlanner gives no pick between alternatives.
Each plan's advice and conditions name what needs approval and from whom.
Minors, a second major, other majors and the Hanover Core are outside EconPlanner; HCplanner plans those.
The plan's link opens it on the EconPlanner website, where the plan saves as a PDF and as the Registrar's Major Declaration Form with the plan's courses filled in; the student adds name, ID number and advisor. EconPlanner stores neither file.`;

// ChatGPT keeps saved copies of a card by its address, so the address changes whenever the card changes.
export const PLAN_CARD_URI = `ui://econplanner/plan-card-${createHash("sha256").update(PLAN_CARD_HTML).digest("hex").slice(0, 12)}.html`;

const planInputFields = [
  "id", "label", "description", "academicYear", "planningMode", "isEarlyGraduation",
  "isExtendedGraduation", "terms", "preferredDistributionException",
  "annualDistributionException", "distribution", "unscheduled", "summerFallbacks"
];

export function planForEdit(plan) {
  const compact = compactEconomicsPlanForValidation(plan);
  return Object.fromEntries(planInputFields.filter(field => field in compact).map(field => [field, compact[field]]));
}

// What the website shows the student beside the plan: courses being taken now, the advice list and the notes.
function displayPlan(plan, student = {}, advisorAttention = []) {
  const approvals = plan.validation?.requiredApprovals || plan.feasibility?.requiredApprovals || [];
  const studyAbroadIds = studyAbroadTermIds(student, buildPlanningSlots(resolvePlanningContext(student)));
  return {
    id: plan.id,
    label: plan.label,
    description: plan.description,
    readinessStatus: plan.readinessStatus,
    // The status and its reason as the website shows them.
    status: planReadinessLabel(plan),
    statusNote: planStatusExplanation(plan, messages.messages) || null,
    advisorActions: plan.advisorActions,
    takingNow: (student.courses || []).filter(course => course.status === "in_progress").map(course => course.code),
    advice: planAdviceText(plan, advisorAttention),
    notes: (plan.planNotes || []).filter(note => note.id !== "history").map(note => ({
      title: note.title, description: note.description || null,
      items: note.items.map(item => [item.label ? `${item.label}:` : null,
        item.lines ? item.lines.join(" ") : item.text].filter(Boolean).join(" ")),
      caveat: note.caveat || null
    })),
    conditions: (plan.conditions || []).map(condition => {
      if (condition.message) return condition;
      const course = condition.affectedObject?.course;
      const approval = approvals.find(item => item.course === course && item.message);
      return { ...condition, message: approval?.message
        || `Review ${course || "this plan condition"} with your advisor before relying on this plan.` };
    }),
    terms: plan.terms.map(term => ({
      id: term.slotId || term.term,
      label: term.term,
      academicYear: term.academicYear,
      studyAbroad: studyAbroadIds.includes(term.slotId),
      courses: term.courses.map(course => ({
        id: course.requirementId || `${course.course}-${course.source || "course"}`,
        code: course.course,
        title: course.title,
        extra: course.extra === true, planningMarkers: course.planningMarkers || [], fixedInProgress: course.fixedInProgress === true,
        section: course.section,
        offeringStatus: course.offeringStatus,
        publicationStatus: course.publicationStatus,
        approvalRequired: course.approvalRequired,
        moveDestinationIds: course.moveDestinationIds
      }))
    }))
  };
}

// The student's own answers, so the card can show its start form again with them filled in.
const enteredAnswers = student => ({ standing: student.academicStanding, catalogYear: student.majorDeclarationCatalogYear || "",
  courses: (student.courses || []).map(({ code, status, source, units }) => ({ code, status, ...(source ? { source } : {}), ...(units ? { units } : {}) })) });

function result(message, data = {}, isError = false) {
  const link = data.openInEconPlannerUrl;
  return { content: [{ type: "text", text: link ? `${message}\n\n[Open in EconPlanner](${link})` : message }],
    structuredContent: { message, ...data, planningGuide: messages.messages["report.planningGuide"] }, isError };
}

function moveErrors(data) {
  const errors = [
    ...(data.validation?.errors || []),
    ...(data.plan?.validation?.errors || []),
    ...(data.planSetValidation?.errors || [])
  ].filter(message => typeof message === "string" && message.trim());
  return errors.length ? errors : [data.error || "EconPlanner could not validate the move."];
}

async function callPlanner(runPlanner, body) {
  const response = await runPlanner(new Request("https://econplanner.internal/api/majors/map", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }));
  return { response, data: await response.json() };
}

function saveDisplayState(state, secret) {
  try {
    const stateToken = encodeState(state, secret);
    return stateToken.length <= 100_000 ? { stateToken } : { error: "The plan is too large to continue in chat." };
  } catch (error) { return { error: error.message }; }
}

const courseIdentity = course => course.requirementId || `${course.course}-${course.source || "course"}`;
const invalidId = (kind, ids, term = "this plan") => displayMessage(messages.messages, `mcp.invalid${kind}`, { ids: ids.join(", "), term });
function noPlanText(planning = {}) {
  const { category, reason, evidence = {} } = planning;
  const view = noPlanPresentation(category, reason, evidence, COURSE_PREREQUISITES);
  const itemText = (item, fallback) => typeof item === "string" ? item
    : item?.message || item?.question || item?.prompt || item?.reason || item?.label || item?.code || messages.messages[fallback];
  return [...new Set([view.title, view.message, evidence.message, ...(evidence.blockingReasons || []).map(item => item.message),
    ...(planning.questions || []).map(item => itemText(item, "mcp.questionFallback")),
    ...(planning.actions || []).map(item => itemText(item, "mcp.actionFallback"))].filter(Boolean))].join("\n\n");
}
function courseOptions(plan, { planId, courseId, termId }) {
  const policyMessages = studentDisplayMessages(runtimePolicyBundle());
  const usable = item => ["ALLOWED", "CONDITIONAL"].includes(item.status);
  const term = plan.terms.find(term => courseId ? term.courses.some(course => courseIdentity(course) === courseId) : term.slotId === termId);
  if (!term) return result(termId ? invalidId("Term", plan.terms.map(term => term.slotId))
    : invalidId("Course", plan.terms.map(term => `${term.slotId}: ${term.courses.map(courseIdentity).join(", ")}`)), {}, true);
  const answer = (choices, reasons = [], guidance = []) => {
    const unavailable = [...new Set(reasons)].map(reason => ({ reason }));
    const line = item => `- ${item.label}${item.reason ? `: ${item.reason}` : ""}`;
    const moves = choices.filter(item => item.edit.type === "move"), others = choices.filter(item => item.edit.type !== "move");
    return result([plan.label, ...(moves.length ? [messages.messages["mcp.moveTo"], ...moves.map(line)] : []), ...others.map(line),
      ...(unavailable.length ? [messages.messages["mcp.notAvailable"], ...unavailable.map(item => `- ${item.reason}`)] : [])].join("\n"),
      { planId, choices, unavailable, guidance });
  };
  const choice = (item, movingCourse, edit) => ({ label: edit.type === "replace-move"
    ? `${item.course} — ${termWithYear(item.label)}` : item.label ? termWithYear(item.label) : item.course, status: item.status,
    reason: studentFriendlyMoveCondition(item, movingCourse, policyMessages), details: studentFriendlyMoveDetails(item),
    nextStep: studentFriendlyMoveNextStep(item, policyMessages), edit });
  if (termId) {
    const options = term.extraCourseOptions || [];
    return answer(options.filter(usable).map(item => choice(item, item.course, { type: "add-extra", toTermId: termId, course: item.course })),
      options.filter(item => !usable(item)).map(item => `${termWithYear(term.term)}: ${extraCourseUnavailableReason(item, policyMessages)}`));
  }
  const course = term.courses.find(course => courseIdentity(course) === courseId);
  if (course.fixedInProgress) return answer([], [displayMessage(messages.messages, "mcp.takingNow", { course: course.course, term: termWithYear(term.term) })]);
  const menu = courseChangeChoices(course, policyMessages);
  const choices = menu.usable.map(item => choice(item, course.course, { ...item.edit, fromTermId: term.slotId || term.term, courseId }));
  if (course.extra) choices.push({ label: messages.messages["edit.removeExtra"], status: "ALLOWED",
    edit: { type: "remove-extra", fromTermId: term.slotId || term.term, courseId } });
  return answer(choices, menu.closed.map(item => item.terms ? `${item.terms}: ${item.reason}` : item.reason), menu.guidance);
}

function editHeadline(plan, editedPlan, edit) {
  const source = plan.terms.find(term => (term.slotId || term.term) === edit.fromTermId);
  const course = source?.courses.find(course => (course.requirementId || `${course.course}-${course.source || "course"}`) === edit.courseId);
  const target = editedPlan.terms.find(term => (term.slotId || term.term) === (edit.toTermId || edit.fromTermId));
  const courseName = code => code === "ECO elective" ? "ECO elective (200+)" : code;
  const key = edit.type === "move" ? "edit.moved" : edit.type === "add-extra" ? "edit.extraAdded"
    : edit.type === "remove-extra" ? "edit.extraRemoved" : edit.type === "replace-move"
      ? edit.toTermId !== edit.fromTermId ? "edit.replacedFromTerm" : "edit.replaced" : "edit.updated";
  const changed = target?.courses.find(item => edit.type === "add-extra" ? item.extra && item.course === edit.course : courseIdentity(item) === edit.courseId);
  return [displayMessage(messages.messages, key, { term: studentTermLabel(target?.term), oldTerm: studentTermLabel(source?.term),
    oldCourse: courseName(course?.course), newCourse: courseName(edit.replacementCourse) }),
    editResultEnding(plan, editedPlan, changed, messages.messages)].filter(Boolean).join(" ");
}

export function registerPlannerTools(server, { runPlanner, getPlannerFingerprint, secret }) {
  server.registerTool("generate_plans", {
    description: "Use to build or compare Hanover College Economics major plans from a student's course history. The catalogue year (catalogYear) is optional: leave it out unless the student states one, because EconPlanner works it out from the planning date and class standing. Pass study-abroad constraints and optional context when provided. A possible destination is background context only: do not put it in the advising note. Keep the student's question about whether courses abroad could count as Economics electives. This tool is for the Hanover Economics major only and does not confirm course seats.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      "openai/toolInvocation/invoking": "Building Economics plans…",
      "openai/toolInvocation/invoked": "Economics plans ready",
      ui: { resourceUri: PLAN_CARD_URI, visibility: ["model", "app"] },
      "openai/widgetAccessible": true,
      "openai/outputTemplate": PLAN_CARD_URI
    },
    inputSchema: z.object({
      planningDate: z.iso.date(),
      standing: z.enum(STANDING_CHOICES.map(choice => choice.value)),
      catalogYear: z.string().regex(/^\d{4}-\d{4}$/).optional().describe("Declaration catalogue year, when known."),
      earlyGraduation: z.boolean().optional(),
      customGraduationEnabled: z.boolean().optional().describe("Use the student's chosen graduation year instead of the standard target."),
      customExpectedGraduationYear: z.union([z.string(), z.number().int()]).optional().describe("Expected May graduation year when custom graduation is enabled."),
      scheduleSetByTerm: z.record(z.string(), z.boolean()).optional().describe("Current-term slot ID mapped to true when the schedule is already set."),
      reservedCourseUnits: z.record(z.string(), z.number().int()).optional().describe("Non-major course units by non-summer term ID: 0 to 2 in Fall or Winter, 0 or 1 in May; study-abroad terms are filled automatically."),
      studyAbroadTerm: z.string().regex(/^(fall|winter|spring)-\d{4}$/).optional().describe("Junior-year study-abroad term ID, when the student explicitly marks a term."),
      studyAbroadMayOverlap: z.boolean().optional().describe("True only if the student explicitly reserves the May following a selected junior Winter term for a possible overlap."),
      studyAbroadDestination: z.string().max(300).optional().describe("Optional destination background, possibly uncertain. Preserve it in plan state, but do not print it under Ask your advisor or copy it into the advising note."),
      studyAbroadAdvisingNote: z.string().max(1000).optional().describe("Student-specific credit question for Ask your advisor, especially whether Economics electives abroad may count. Preserve uncertainty; do not add unapproved courses to the major plan. Do not include destination background."),
      courses: z.array(z.object({
        code: z.string().regex(/^[A-Z]{2,5} \d{3}[A-Z]?$/),
        status: z.enum(["completed", "in_progress", "transfer"]),
        source: z.enum(["ap_credit", "transfer_equivalency_unapproved"]).optional().describe("AP credit or an unapproved transfer equivalency; no approval is implied."),
        units: z.number().positive().optional()
      })).max(60)
    })
  }, async ({ planningDate, standing, catalogYear, earlyGraduation, studyAbroadTerm, studyAbroadMayOverlap, studyAbroadDestination, studyAbroadAdvisingNote, courses,
    customGraduationEnabled, customExpectedGraduationYear, scheduleSetByTerm, reservedCourseUnits }) => {
    const student = { planCreationDate: planningDate, academicStanding: standing, customGraduationEnabled, customExpectedGraduationYear, scheduleSetByTerm,
      courses: courses.map(course => course.source === "ap_credit" ? { ...course, status: "completed" }
        : course.source === "transfer_equivalency_unapproved" || course.status === "transfer"
          ? { ...course, status: "transfer", source: "transfer_equivalency_unapproved" } : course) };
    if (catalogYear) student.majorDeclarationCatalogYear = catalogYear;
    if (earlyGraduation) student.planningPace = "one_year_early";
    if (customGraduationEnabled) student.planningPace = "standard";
    const context = resolvePlanningContext(student);
    const invalid = [context.transferValidation, context.customGraduationValidation, context.planningValidation].find(check => !check.valid);
    if (invalid) return result(invalid.errors[0], {}, true);
    const slots = buildPlanningSlots(context), ids = slots.filter(slot => !slot.isSummer).map(slot => slot.id);
    const unused = [], reservations = reservedCourseUnits || {}, schedule = scheduleSetByTerm || {};
    for (const [field, values] of [["reservedCourseUnits", reservations], ["scheduleSetByTerm", schedule]]) for (const key of Object.keys(values)) {
      if (!/^(fall|winter|spring|summer)-\d{4}$/.test(key)
        || field === "reservedCourseUnits" && !key.startsWith("summer-") && !ids.includes(key)) return result(invalidId("Term", ids), {}, true);
      const label = key.replace(/^(fall|winter|spring|summer)-(\d{4})$/, (_, season, year) => `${season === "spring" ? "May" : season[0].toUpperCase() + season.slice(1)} ${year}`);
      if (key.startsWith("summer-")) unused.push(displayMessage(messages.messages, "mcp.summerUnused", { term: label }));
      else if (field === "scheduleSetByTerm" && key !== context.currentTermPlanningWindow?.slotId)
        unused.push(displayMessage(messages.messages, "mcp.scheduleUnused", { term: label }));
    }
    const abroad = studyAbroadTermIds({ studyAbroadTerm, studyAbroadMayOverlap }, slots);
    const invalidReservations = slots.filter(slot => !slot.isSummer && reservations[slot.id] !== undefined && !abroad.includes(slot.id)
      && (reservations[slot.id] < 0 || reservations[slot.id] > Math.min(2, termReservationLimit(slot))));
    if (invalidReservations.length) return result(invalidReservations.map(slot => displayMessage(messages.messages,
      termReservationLimit(slot) === 1 ? "mcp.mayReservationRange" : "mcp.reservationRange", { term: termWithYear(slot.label) })).join(" "), {}, true);
    student.scheduleSetByTerm = normalizeScheduleSetByTerm(student);
    student.reservedCourseUnits = Object.fromEntries(slots.filter(slot => !slot.isSummer && reservations[slot.id] !== undefined)
      .map(slot => [slot.id, reservations[slot.id]]));
    const withUnused = message => [...new Set([message, ...unused])].join(" ");
    if (studyAbroadTerm && !slots.some(slot => slot.id === studyAbroadTerm && slot.absoluteStandingIndex === 2)) {
      return result("Choose a junior-year study-abroad term in this plan.", {}, true);
    }
    if (studyAbroadMayOverlap && !followingMayId(studyAbroadTerm, slots)) {
      return result("Reserve the following May only with a junior Winter study-abroad term.", {}, true);
    }
    Object.assign(student, updateStudyAbroadReservation(student, studyAbroadTerm || "", studyAbroadMayOverlap, slots));
    if (studyAbroadDestination) student.studyAbroadDestination = studyAbroadDestination;
    if (studyAbroadAdvisingNote) student.studyAbroadAdvisingNote = studyAbroadAdvisingNote;

    const { response, data } = await callPlanner(runPlanner, { student });
    const economics = data.programs?.find(entry => entry.program?.id === "economics-base");
    const plans = economics?.economicsPlans || [];
    const planningResult = economics?.economicsPlanResult || data.economicsPlanResult;
    const accelerated = economics?.economicsAcceleratedResult;
    const summary = {
      conclusion: planningResult?.conclusion,
      planningResult,
      inputResolution: data.inputResolution,
      earlyGraduation: accelerated && {
        status: accelerated.status, message: accelerated.message,
        standardTarget: accelerated.standardTarget, acceleratedTarget: accelerated.acceleratedTarget
      }
    };
    if (!response.ok || !plans.length) {
      return result(withUnused(planningResult ? noPlanText(planningResult) : data.error || noPlanText()), { ...summary, entered: enteredAnswers(student) }, !response.ok);
    }
    if (!data.plannerFingerprint || plans.some(plan => plan.validation?.valid !== true)) {
      return result("EconPlanner could not verify the returned plans.", {}, true);
    }
    const displayPlans = plans.map(plan => displayPlan(plan, student, data.catalog?.advisorAttention));
    const { stateToken, error } = saveDisplayState({
      student, plans: plans.map(planForEdit), fingerprint: data.plannerFingerprint,
      advisorAttention: data.catalog?.advisorAttention || [], displayPlans
    }, secret);
    if (error) return result(error, summary, true);
    return result(withUnused("EconPlanner returned validated plans."), {
      ...summary, plans: displayPlans,
      studyAbroadTermIds: studyAbroadTermIds(student, slots),
      studentAdvisorContext: studyAbroadAdvisorContext(student), entered: enteredAnswers(student), stateToken,
      openInEconPlannerUrl: openInEconPlannerUrl(stateToken, plans[0].id)
    });
  });

  server.registerTool("open_planner", {
    description: "Shows EconPlanner's start form for the Hanover Economics major with class standing, optional catalogue year and course choices. It does not confirm course seats.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: z.object({}),
    _meta: { "openai/toolInvocation/invoking": "Opening Economics planner…",
      "openai/toolInvocation/invoked": "Economics planner ready",
      ui: { resourceUri: PLAN_CARD_URI, visibility: ["model", "app"] }, "openai/widgetAccessible": true, "openai/outputTemplate": PLAN_CARD_URI }
  }, async () => ({ content: [{ type: "text", text: messages.messages["mcp.startForm"] }],
    structuredContent: { view: "start-form", standing: STANDING_CHOICES, catalogYears: CATALOG_YEAR_CHOICES,
      courses: SELECTABLE_COURSE_CATALOG.map(({ code, title }) => ({ code, title, first: FIRST_SHOWN_CODES.includes(code) })) } }));

  server.registerTool("course_info", {
    description: "Gives catalogue descriptions and instructors for courses in the Hanover College Economics major: who teaches each section in 2026-27 and when it meets, and who taught it in 2025-26. Descriptions come from the 2026-27 catalogue year. It does not confirm course seats.",
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: z.object({ courses: z.array(z.string().regex(/^[A-Z]{2,5} \d{3}$/)).min(1).max(10) }),
    _meta: { "openai/toolInvocation/invoking": "Looking up courses…", "openai/toolInvocation/invoked": "Courses found" }
  }, async ({ courses }) => {
    const found = courses.map(code => {
      const info = courseInfo.courses[code];
      if (!info) return { code, known: false };
      const taught2026_27 = schedule2026.terms.flatMap(term => term.sections.filter(section => section.course === code && section.instructor)
        .map(section => ({ term: term.displayLabel, section: section.sectionId.split("-").at(-1), instructor: section.instructor, meets: sectionLabel(section, false) })));
      return { code, known: true, title: info.catalogTitle, description: info.description, cataloguePdfPage: info.cataloguePdfPage,
        taught2026_27, taught2025_26: info.taught2025_26 };
    });
    const who = list => list.map(item => `${item.term} ${item.section}: ${item.instructor}${item.meets ? ` (${item.meets})` : ""}`).join("; ");
    const text = found.map(item => !item.known ? `${item.code}: ${messages.messages["mcp.courseUnknown"]}` : [
      `${item.code} ${item.title || ""}`.trim(),
      item.description ? `${item.description} (Catalogue 2026-27, PDF page ${item.cataloguePdfPage})` : messages.messages["mcp.courseNoDescription"],
      `2026-27: ${who(item.taught2026_27) || messages.messages["mcp.courseNotScheduled"]}`,
      `2025-26: ${who(item.taught2025_26) || messages.messages["mcp.courseNotScheduled"]}`
    ].join("\n")).join("\n\n");
    return result(text, { courses: found, sources: courseInfo.sources });
  });

  const id = z.string().min(1).max(160), termId = z.string().min(1).max(80);
  const courseCode = z.string().regex(/^(?:[A-Z]{2,5} \d{3}[A-Z]?|ECO elective)$/);
  const common = { stateToken: z.string().min(38).max(100_000).regex(/^[A-Za-z0-9_-]+$/), planId: z.string().min(1).max(80) };
  const schemas = {
    edit_plan: z.object({ ...common, edit: z.discriminatedUnion("type", [
      z.object({ type: z.literal("move"), fromTermId: termId, courseId: id, toTermId: termId }),
      z.object({ type: z.literal("replace-move"), fromTermId: termId, courseId: id, toTermId: termId, replacementCourse: courseCode }),
      z.object({ type: z.literal("add-extra"), toTermId: termId, course: courseCode }),
      z.object({ type: z.literal("remove-extra"), fromTermId: termId, courseId: id })
    ]).optional() }),
    course_options: z.object({ ...common, courseId: id.optional(), termId: termId.optional() })
      .refine(input => Boolean(input.courseId) !== Boolean(input.termId), "Choose either a planned course or a term.")
  };
  for (const name of ["edit_plan", "course_options"]) {
    const editing = name === "edit_plan";
    server.registerTool(name, {
      description: editing
        ? "Checks a move, replacement (including within the same term), extra course addition or removal in a Hanover Economics major plan. stateToken and planId identify the current plan; edit contains the change's returned course and term IDs. With no edit, returns the plans stored in stateToken. An accepted edit returns a new stateToken that replaces the old one for later calls. An earlier stateToken can be used again for 60 minutes to go back to that plan while the planner fingerprint is unchanged. Uses the catalogue-year choice or default from generation and does not confirm course seats."
        : "Lists the website's course choices for a Hanover Economics major plan. stateToken and planId identify the plan; courseId selects a planned course's moves and replacements, or termId selects extra courses for that term. Each choice's edit can be passed unchanged to edit_plan. Uses the catalogue-year choice or default from generation and does not confirm course seats.",
      annotations: { readOnlyHint: true, openWorldHint: false }, inputSchema: schemas[name],
      _meta: { "openai/toolInvocation/invoking": editing ? "Checking plan change…" : "Checking course options…",
        "openai/toolInvocation/invoked": editing ? "Plan change checked" : "Course options ready",
        ...(editing ? { ui: { resourceUri: PLAN_CARD_URI }, "openai/outputTemplate": PLAN_CARD_URI } : {}) }
    }, async input => {
      const verified = await verifyPlanningState(input.stateToken, secret, getPlannerFingerprint);
      if (verified.kind === "invalid") return result("The plan token could not be read or has expired. Generate fresh plans.", {}, true);
      if (verified.kind !== "valid") return result("The current planning policy could not be matched. Generate fresh plans.", {}, true);
      const { state } = verified, plan = state.plans.find(plan => plan.id === input.planId);
      const displayPlans = state.displayPlans;
      if (!displayPlans) return result("The plan token could not be read or has expired. Generate fresh plans.", {}, true);
      const savedView = { plans: displayPlans, stateToken: input.stateToken,
        studentAdvisorContext: studyAbroadAdvisorContext(state.student), entered: enteredAnswers(state.student),
        openInEconPlannerUrl: openInEconPlannerUrl(input.stateToken, plan?.id || state.plans[0].id) };
      const reject = (message, errors = [message], code) => result(message, { accepted: false, code, errors, ...savedView });
      const rejectId = text => result(text, { accepted: false, errors: [text], ...savedView, message: messages.messages["mcp.changeNotChecked"] });
      if (!plan) return editing ? rejectId(invalidId("Plan", state.plans.map(plan => plan.id)))
        : result(invalidId("Plan", state.plans.map(plan => plan.id)), {}, true);
      if (editing && !input.edit) return result(messages.messages["mcp.savedPlan"], savedView);
      if (editing) {
        const ids = plan.terms.map(term => term.slotId || term.term);
        if ([input.edit.fromTermId, input.edit.toTermId].filter(Boolean).some(id => !ids.includes(id))) return rejectId(invalidId("Term", ids));
        const source = plan.terms.find(term => (term.slotId || term.term) === input.edit.fromTermId);
        if (input.edit.courseId && !source?.courses.some(course => courseIdentity(course) === input.edit.courseId))
          return rejectId(invalidId("Course", (source?.courses || []).map(courseIdentity), input.edit.fromTermId));
      }
      const sameTermMove = editing && input.edit.type === "move" && input.edit.fromTermId === input.edit.toTermId;
      const { response, data } = sameTermMove ? { response: { ok: false }, data: { error: "Choose a returned plan and a different destination term." } }
        : await callPlanner(runPlanner, { action: "validate-plan", student: state.student, plan, plans: state.plans,
        ...(editing ? { edit: { ...input.edit, planId: input.planId } } : {}) });
      const accepted = response.ok && data.plan?.validation?.valid === true && data.planSetValidation?.valid === true;
      if (!editing) return accepted ? courseOptions(browserPlanView(data.plan), input) : result(moveErrors(data).join("\n"), {}, true);
      if (!accepted) return reject(!response.ok ? data.error || messages.messages["edit.notValidated"]
        : !data.plan?.validation?.valid ? data.plan?.validation?.errors?.[0] || messages.messages["edit.requirementUnmet"]
          : data.planSetValidation?.errors?.[0] || messages.messages["edit.plansNotComparable"], moveErrors(data), data.code);
      const plans = state.plans.map(peer => peer.id === plan.id ? planForEdit(data.plan) : peer);
      const nextDisplays = displayPlans.map(peer => peer.id === plan.id ? displayPlan(data.plan, state.student, state.advisorAttention) : peer);
      const saved = saveDisplayState({ ...state, plans, displayPlans: nextDisplays }, secret);
      if (saved.error) return reject(saved.error);
      return result(editHeadline(plan, data.plan, input.edit), { accepted: true, plans: nextDisplays, stateToken: saved.stateToken,
        studyAbroadTermIds: studyAbroadTermIds(state.student, buildPlanningSlots(resolvePlanningContext(state.student))),
        studentAdvisorContext: studyAbroadAdvisorContext(state.student), entered: enteredAnswers(state.student),
        openInEconPlannerUrl: openInEconPlannerUrl(saved.stateToken, plan.id) });
    });
  }
}
