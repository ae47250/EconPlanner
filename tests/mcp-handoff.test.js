import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildPlanCard } from "../scripts/build-plan-card.mjs";
import { randomBytes } from "node:crypto";
import { runInNewContext } from "node:vm";
import { verifyPlanningState } from "../lib/planning/mcp-state.js";
import { planForEdit } from "../lib/planning/mcp-tools.js";
import { buildPlanningSlots, resolvePlanningContext } from "../lib/planning/horizon.js";
import { browserPlanView } from "../lib/planning/move-options-view.js";
import { courseChangeChoices, extraCourseUnavailableReason } from "../lib/planning/course-change-choices.js";
import { studentDisplayMessages, studentFriendlyMoveCondition, studentFriendlyMoveDetails, studentFriendlyMoveNextStep,
  termWithYear } from "../lib/planning/student-language.js";
import { runtimePolicyBundle } from "../lib/policy/compat-normalized.js";
import { prepareProfile } from "../scripts/panel/profile.mjs";
import { GET as getPlannerFingerprint, POST as runPlanner } from "../app/api/majors/map/route.js";
import { POST as openLinkedPlan } from "../app/api/mcp/open-plan/route.js";
import { POST as mcpRequest, maxDuration } from "../app/api/mcp/route.js";
import { registerPlannerTools, SERVER_INSTRUCTIONS } from "../lib/planning/mcp-tools.js";
import { encodeState, openInEconPlannerUrl, publicSiteOrigin } from "../lib/planning/mcp-state.js";

const stateKey = "ab".repeat(32); // Fictional test key, never used in a deployment.
process.env.ECONPLANNER_MCP_STATE_KEY = stateKey;
process.env.VERCEL_URL = "econplanner-preview.vercel.app";

function toolHandlers() {
  const handlers = new Map();
  registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
    runPlanner, getPlannerFingerprint, secret: stateKey
  });
  return handlers;
}

function placement(plan, code, termId = null) {
  return plan.terms.flatMap(term => term.courses
    .filter(course => course.code === code && (!termId || term.id === termId))
    .map(course => ({ termId: term.id, courseId: course.id }))).at(0);
}

async function redeem(stateToken, planId) {
  return openLinkedPlan(new Request("https://econplanner.test/api/mcp/open-plan", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ stateToken, planId })
  }));
}

test("hosted MCP advertises the five tools with a five-minute function limit", async () => {
  assert.equal(maxDuration, 300);
  const response = await mcpRequest(new Request("https://econplanner-preview.vercel.app/api/mcp", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
  }));
  assert.equal(response.status, 200);
  const text = await response.text();
  const message = JSON.parse(text.match(/^data: (.*)$/m)[1]);
  const tools = message.result.tools;
  assert.deepEqual(tools.map(tool => tool.name), ["generate_plans", "open_planner", "course_info", "edit_plan", "course_options"]);
  for (const tool of tools) {
    assert.match(tool.description, /Hanover.*Economics major/);
    assert.match(tool.description, /seats/);
    assert.match(tool.description, /catalogue.year/);
    assert.doesNotMatch(tool.description, /For another major, say EconPlanner cannot help and suggest an advisor/);
    assert.doesNotMatch(tool.description, /link unchanged, never its raw URL/);
    assert.ok(tool._meta?.["openai/toolInvocation/invoking"]?.length <= 64);
    assert.ok(tool._meta?.["openai/toolInvocation/invoked"]?.length <= 64);
  }
  assert.match(tools[0].description, /The catalogue year \(catalogYear\) is optional: leave it out unless the student states one/);
  assert.match(tools[3].description, /Checks a move/);
});

async function cardRequest(method, params = {}) {
  const response = await mcpRequest(new Request("https://econplanner-preview.vercel.app/api/mcp", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })
  }));
  assert.equal(response.status, 200);
  const message = JSON.parse((await response.text()).match(/^data: (.*)$/m)[1]);
  assert.equal(message.error, undefined);
  return message.result;
}

const { PLAN_CARD_URI: cardUri } = await import("../lib/planning/mcp-tools.js");

test("the card address changes whenever the card changes", async () => {
  const { createHash } = await import("node:crypto");
  const { PLAN_CARD_HTML } = await import("../lib/planning/plan-card-html.js");
  assert.equal(cardUri, `ui://econplanner/plan-card-${createHash("sha256").update(PLAN_CARD_HTML).digest("hex").slice(0, 12)}.html`);
});
test("generate_plans, open_planner and edit_plan advertise the card; course_options does not", async () => {
  const { tools } = await cardRequest("tools/list");
  for (const name of ["generate_plans", "open_planner", "edit_plan"]) {
    const tool = tools.find(tool => tool.name === name);
    assert.equal(tool._meta.ui.resourceUri, cardUri);
    assert.equal(tool._meta["openai/outputTemplate"], cardUri);
  }
  for (const name of ["course_options"]) {
    const tool = tools.find(tool => tool.name === name);
    assert.equal(tool._meta.ui, undefined);
    assert.equal(tool._meta["openai/outputTemplate"], undefined);
  }
});

test("the real MCP route serves the plan card HTML resource", async () => {
  const { contents } = await cardRequest("resources/read", { uri: cardUri });
  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, cardUri);
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.equal(contents[0]._meta.ui.prefersBorder, true);
  assert.match(contents[0].text, /^<!doctype html>/);
  assert.ok(contents[0].text.includes("Building your plan…"));
  const { PLAN_CARD_HTML } = await import("../lib/planning/plan-card-html.js");
  assert.equal(contents[0].text, PLAN_CARD_HTML);
});

test("the generated plan card matches its source and build script", async () => {
  const saved = await readFile(new URL("../lib/planning/plan-card-html.js", import.meta.url), "utf8");
  assert.equal(saved === await buildPlanCard(), true, "Run pnpm run build:plan-card to refresh the generated card");
});

test("pilot planning and move decisions stay the same and return encrypted handoff links", async () => {
  const tools = toolHandlers();
  const generatedResult = await tools.get("generate_plans")({
    planningDate: "2026-11-20", standing: "freshman", earlyGraduation: true,
    courses: [{ code: "ECO 113", status: "in_progress" }]
  });
  const generated = generatedResult.structuredContent;
  assert.deepEqual(generated.plans.map(plan => [plan.id, plan.terms.at(-1).id]), [
    ["balanced", "spring-2030"], ["explore-first", "spring-2030"], ["one-year-early", "spring-2029"]
  ]);
  assert.equal(placement(generated.plans[0], "MAT 113").termId, "fall-2027");
  assert.equal(new URL(generated.openInEconPlannerUrl).origin, "https://econplanner-preview.vercel.app");
  assert.equal(new URL(generated.openInEconPlannerUrl).search, "");
  assert.equal(new URLSearchParams(new URL(generated.openInEconPlannerUrl).hash.slice(1)).get("openPlan"), generated.stateToken);
  assert.ok(generatedResult.content[0].text.endsWith(`[Open in EconPlanner](${generated.openInEconPlannerUrl})`));
  assert.ok(!("student" in generated));

  let token = generated.stateToken;
  let balanced = generated.plans[0];
  let lastMoveResult;
  async function move(code, toTermId, fromTermId = null) {
    const from = placement(balanced, code, fromTermId);
    assert.ok(from, `${code} must be in the displayed plan`);
    lastMoveResult = await tools.get("edit_plan")({
      stateToken: token, planId: "balanced", edit: { type: "move", courseId: from.courseId,
      fromTermId: from.termId, toTermId
    } });
    const response = lastMoveResult.structuredContent;
    if (response.accepted) { token = response.stateToken; balanced = response.plans.find(plan => plan.id === "balanced"); }
    return response;
  }
  assert.equal((await move("MAT 113", "winter-2027")).accepted, true);
  const conditional = await move("MAT 113", "winter-2028");
  assert.equal(conditional.accepted, true);
  assert.equal(conditional.plans.find(plan => plan.id === "balanced").readinessStatus, "READY_WITH_CONDITIONS");
  assert.ok(conditional.plans.find(plan => plan.id === "balanced").conditions.some(item => item.affectedObject?.course === "ECO 213"
    && /Approval from the ECO 213 instructor is required/.test(item.message)));
  assert.ok(conditional.plans.find(plan => plan.id === "balanced").conditions.every(item => item.message));
  assert.match(conditional.message, /ECO 213 instructor’s approval/);
  assert.ok(lastMoveResult.content[0].text.endsWith(`[Open in EconPlanner](${conditional.openInEconPlannerUrl})`));
  assert.ok(!("student" in conditional));
  const rejected = await move("MAT 217", "winter-2030");
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.errors.length, 2);
  assert.ok(rejected.errors.some(error => rejected.message.includes(error)));
  assert.ok(lastMoveResult.content[0].text.startsWith(rejected.message));
  assert.equal((await move("ECO elective", "spring-2028", "winter-2029")).accepted, true);
  const rejectedAgain = await move("MAT 217", "spring-2030");
  assert.equal(rejectedAgain.accepted, false);
  assert.ok(rejectedAgain.errors.length >= 1);
  assert.equal(new URLSearchParams(new URL(conditional.openInEconPlannerUrl).hash.slice(1)).get("plan"), "balanced");
  assert.equal((await redeem(token, "balanced")).status, 200);
});

test("chat study-abroad context and both reservations survive a move and web handoff", async () => {
  const tools = toolHandlers();
  const studentContext = {
    planningDate: "2026-11-21", standing: "sophomore", courses: [],
    studyAbroadTerm: "winter-2028", studyAbroadMayOverlap: true,
    studyAbroadDestination: "Australia is one possible destination.",
    studyAbroadAdvisingNote: "Some courses taken abroad, especially Economics electives, may count toward Hanover’s Economics major. Check with your advisor or the Economics department once your course list is available."
  };
  const generated = (await tools.get("generate_plans")(studentContext)).structuredContent;
  assert.deepEqual(generated.studyAbroadTermIds, ["winter-2028", "spring-2028"]);
  assert.deepEqual(generated.studentAdvisorContext, [studentContext.studyAbroadAdvisingNote]);
  const balanced = generated.plans.find(plan => plan.id === "balanced");
  for (const id of generated.studyAbroadTermIds) {
    const term = balanced.terms.find(item => item.id === id);
    assert.equal(term.studyAbroad, true);
    assert.deepEqual(term.courses, []);
  }
  const source = placement(balanced, "ECO 214");
  const rejected = (await tools.get("edit_plan")({
    stateToken: generated.stateToken, planId: "balanced", edit: { type: "move", courseId: source.courseId,
    fromTermId: source.termId, toTermId: "winter-2028"
  } })).structuredContent;
  assert.equal(rejected.accepted, false);
  const elective = balanced.terms.flatMap(term => term.courses.map(course => ({ termId: term.id, course })))
    .find(item => item.course.code === "ECO elective" && item.termId !== "spring-2028");
  const mayRejected = (await tools.get("edit_plan")({
    stateToken: generated.stateToken, planId: "balanced", edit: { type: "move", courseId: elective.course.id,
    fromTermId: elective.termId, toTermId: "spring-2028"
  } })).structuredContent;
  assert.equal(mayRejected.accepted, false);
  const math = placement(balanced, "MAT 217");
  const moved = (await tools.get("edit_plan")({
    stateToken: generated.stateToken, planId: "balanced", edit: { type: "move", courseId: math.courseId,
    fromTermId: math.termId, toTermId: "winter-2027"
  } })).structuredContent;
  assert.equal(moved.accepted, true);
  assert.deepEqual(moved.studyAbroadTermIds, ["winter-2028", "spring-2028"]);
  assert.deepEqual(moved.studentAdvisorContext, generated.studentAdvisorContext);
  const opened = await redeem(moved.stateToken, "balanced");
  assert.equal(opened.status, 200);
  const linked = await opened.json();
  assert.equal(linked.student.reservedCourseUnits["winter-2028"], 4);
  assert.equal(linked.student.reservedCourseUnits["spring-2028"], 1);
  assert.equal(linked.student.studyAbroadDestination, studentContext.studyAbroadDestination);
  assert.equal(linked.student.studyAbroadAdvisingNote, studentContext.studyAbroadAdvisingNote);
  assert.equal(linked.plans.find(plan => plan.id === "balanced").terms.find(term => term.slotId === "winter-2027").courses.some(course => course.course === "MAT 217"), true);
});

test("link redemption rejects altered, expired, wrong-plan, and stale-policy tokens", async t => {
  const { plannerFingerprint } = await (await getPlannerFingerprint()).json();
  const state = { student: { academicStanding: "freshman", courses: [] },
    plans: [{ id: "balanced", terms: [] }], fingerprint: plannerFingerprint };
  const token = encodeState(state, stateKey);
  assert.equal((await redeem(token, "balanced")).status, 200);
  // Alter a middle character: every bit there is significant (the last base64url
  // character can carry unused padding bits, so changing it sometimes changes nothing).
  const middle = Math.floor(token.length / 2);
  const altered = `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`;
  assert.equal((await redeem(altered, "balanced")).status, 400);
  assert.equal((await redeem(token, "wrong-plan")).status, 400);
  assert.equal((await redeem(encodeState({ ...state, fingerprint: "obsolete" }, stateKey), "balanced")).status, 409);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 61 * 60 * 1000);
  assert.equal((await redeem(token, "balanced")).status, 400);
});

test("handoff links require a deployed HTTPS site, never localhost", () => {
  assert.equal(publicSiteOrigin(), "https://econplanner-preview.vercel.app");
  const previous = process.env.ECONPLANNER_PUBLIC_URL;
  try {
    process.env.ECONPLANNER_PUBLIC_URL = "http://localhost:3000";
    assert.equal(publicSiteOrigin(), null);
    assert.throws(() => openInEconPlannerUrl("token", "balanced"));
  } finally {
    if (previous === undefined) delete process.env.ECONPLANNER_PUBLIC_URL;
    else process.env.ECONPLANNER_PUBLIC_URL = previous;
  }
});

test("the plugin returns the website's taking-now courses, advice and notes word for word, also after a move", async () => {
  const tools = toolHandlers();
  const generated = (await tools.get("generate_plans")({
    planningDate: "2026-11-22", standing: "junior", catalogYear: "2024-2025",
    courses: [{ code: "ECO 214", status: "in_progress" }, { code: "ECO 113", status: "completed" }, { code: "MAT 121", status: "completed" }]
  })).structuredContent;
  const screen = (await import("node:fs")).readFileSync(new URL("./panel/snapshots/17.txt", import.meta.url), "utf8");
  const balanced = generated.plans.find(plan => plan.id === "balanced");
  assert.deepEqual(balanced.takingNow, ["ECO 214"]);
  // Same status and reason as the website.
  assert.ok(screen.includes(`Status\n${balanced.status}\n`), balanced.status);
  assert.ok(!balanced.statusNote || screen.includes(balanced.statusNote), balanced.statusNote);
  assert.equal(generated.planningGuide, "EconPlanner is a planning guide, not an official degree audit.");
  const advice = [...balanced.advice.classesToFinishFirst, ...balanced.advice.beforeYouRegister, ...balanced.advice.checkWithYourAdvisor];
  assert.ok(advice.length >= 6);
  for (const sentence of advice) assert.ok(screen.includes(sentence), sentence);
  assert.ok(balanced.advice.checkWithYourAdvisor.some(sentence => /BUSN 323 needs an exception/.test(sentence)));
  assert.ok(balanced.notes.some(note => note.title === "Hanover Core"));

  const course = placement(balanced, "MAT 217");
  const target = balanced.terms.find(term => course.termId !== term.id && term.courses.some(item => item.code === "MAT 217") === false
    && balanced.terms.flatMap(t => t.courses).find(item => item.id === course.courseId)?.moveDestinationIds?.includes(term.id));
  const moved = (await tools.get("edit_plan")({
    stateToken: generated.stateToken, planId: "balanced", edit: { type: "move", courseId: course.courseId, fromTermId: course.termId, toTermId: target.id
  } })).structuredContent;
  assert.equal(moved.accepted, true);
  assert.deepEqual(moved.plans.find(plan => plan.id === "balanced").takingNow, ["ECO 214"]);
  assert.ok(moved.plans.find(plan => plan.id === "balanced").advice.checkWithYourAdvisor.some(sentence => /BUSN 323 needs an exception/.test(sentence)));
});

const parityInput = { planningDate: "2026-11-21", standing: "sophomore", catalogYear: "2025-2026",
  courses: [{ code: "ECO 113", status: "completed" }, { code: "ECO 114", status: "completed" }] };
const parityStudent = { planCreationDate: parityInput.planningDate, academicStanding: parityInput.standing,
  majorDeclarationCatalogYear: parityInput.catalogYear, courses: parityInput.courses };
const generationCache = new Map();
async function generatedChat(input = parityInput) {
  const key = JSON.stringify(input);
  if (!generationCache.has(key)) generationCache.set(key, toolHandlers().get("generate_plans")(input));
  const reply = await generationCache.get(key);
  assert.equal(reply.isError, false, reply.structuredContent.message);
  assert.ok(reply.structuredContent.plans?.length, reply.structuredContent.message);
  return JSON.parse(JSON.stringify(reply.structuredContent));
}
async function stored(token) {
  const verified = await verifyPlanningState(token, stateKey, getPlannerFingerprint);
  assert.equal(verified.kind, "valid");
  return verified.state;
}
async function website(body) {
  const response = await runPlanner(new Request("https://econplanner.test/api/majors/map", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  }));
  const data = await response.json();
  assert.equal(response.status, 200, data.error);
  return data;
}
async function checkedWebsite(token, planId = "balanced") {
  const state = await stored(token);
  return browserPlanView((await website({ action: "validate-plan", student: state.student,
    plans: state.plans, plan: state.plans.find(plan => plan.id === planId) })).plan);
}
async function editChat(generated, edit, planId = "balanced") {
  const reply = await toolHandlers().get("edit_plan")({ stateToken: generated.stateToken, planId, edit });
  assert.equal(reply.isError, false, reply.structuredContent.message);
  return JSON.parse(JSON.stringify(reply.structuredContent));
}

test("edit_plan moves a course, returns the card's full plan list and preserves peer statuses", async () => {
  const generated = await generatedChat({ planningDate: "2026-11-20", standing: "freshman", earlyGraduation: true,
    courses: [{ code: "ECO 113", status: "in_progress" }] });
  const source = placement(generated.plans.find(plan => plan.id === "balanced"), "MAT 113");
  const moved = await editChat(generated, { type: "move", fromTermId: source.termId, courseId: source.courseId, toTermId: "winter-2027" });
  assert.equal(moved.accepted, true, moved.message);
  assert.equal(placement(moved.plans.find(plan => plan.id === "balanced"), "MAT 113").termId, "winter-2027");
  assert.equal(moved.message, "Moved to Winter 2027. Plan checks pass.");
  assert.deepEqual(moved.plans.filter(plan => plan.id !== "balanced"), generated.plans.filter(plan => plan.id !== "balanced"));
  assert.deepEqual((await stored(moved.stateToken)).displayPlans, moved.plans);
  assert.equal(moved.planningGuide, generated.planningGuide);
  assert.equal(new URLSearchParams(new URL(moved.openInEconPlannerUrl).hash.slice(1)).get("openPlan"), moved.stateToken);
});

for (const catalogYear of ["2025-2026", "2024-2025"]) {
  test(`edit_plan swaps ECO 321 for BUSN 323 on ${catalogYear} with the website's petition decision`, async () => {
    const generated = await generatedChat({ ...parityInput, catalogYear });
    const raw = await checkedWebsite(generated.stateToken), source = placement(generated.plans.find(plan => plan.id === "balanced"), "ECO 321");
    const option = raw.terms.flatMap(term => term.courses).find(course => course.course === "ECO 321")
      .replacementDestinationOptions.find(option => option.course === "BUSN 323" && ["ALLOWED", "CONDITIONAL"].includes(option.status));
    assert.ok(option, "the source plan has an allowed BUSN 323 replacement");
    const swapped = await editChat(generated, { type: "replace-move", fromTermId: source.termId, courseId: source.courseId,
      toTermId: option.toTermId, replacementCourse: "BUSN 323" });
    assert.equal(swapped.accepted, true, swapped.message);
    const plan = swapped.plans.find(plan => plan.id === "balanced");
    assert.equal(placement(plan, "BUSN 323").termId, option.toTermId);
    assert.equal(Boolean(placement(plan, "ECO 321")), false);
    assert.match(swapped.message, /ECO 321.*replaced by BUSN 323/);
    const petition = JSON.stringify(plan.advice.checkWithYourAdvisor);
    if (catalogYear === "2024-2025") assert.match(petition, /2024–25.*ECO 321.*BUSN 323.*petition/);
    else assert.doesNotMatch(petition, /petition/);
  });
}

async function sameTermReady() {
  const generated = await generatedChat(), raw = await checkedWebsite(generated.stateToken);
  const course = raw.terms.flatMap(term => term.courses).find(course => course.course !== "MAT 113"
    && course.moveDestinationOptions.some(option => ["ALLOWED", "CONDITIONAL"].includes(option.status)));
  assert.ok(course, "the plan has a usable move");
  const source = placement(generated.plans.find(plan => plan.id === "balanced"), course.course);
  const destination = course.moveDestinationOptions.find(option => ["ALLOWED", "CONDITIONAL"].includes(option.status));
  const moved = await toolHandlers().get("edit_plan")({ stateToken: generated.stateToken, planId: "balanced", edit: { type: "move",
    fromTermId: source.termId, courseId: source.courseId, toTermId: destination.id } });
  assert.equal(moved.structuredContent.accepted, true);
  return JSON.parse(JSON.stringify(moved.structuredContent));
}

test("edit_plan permits a same-term replacement", async () => {
  const generated = await sameTermReady(), source = placement(generated.plans.find(plan => plan.id === "balanced"), "MAT 113");
  const swapped = await editChat(generated, { type: "replace-move", fromTermId: source.termId, toTermId: source.termId,
    courseId: source.courseId, replacementCourse: "MAT 121" });
  assert.equal(swapped.accepted, true, swapped.message);
  assert.equal(placement(swapped.plans.find(plan => plan.id === "balanced"), "MAT 121").termId, source.termId);
});

test("edit_plan adds and removes an extra course and exposes its editing markers", async () => {
  const generated = await generatedChat();
  const added = await editChat(generated, { type: "add-extra", toTermId: "spring-2027", course: "ECO 222" });
  assert.equal(added.accepted, true, added.message);
  assert.equal(added.message, "Extra course added. Plan checks pass.");
  const extra = added.plans.find(plan => plan.id === "balanced").terms.find(term => term.id === "spring-2027").courses.find(course => course.extra);
  assert.equal(extra.code, "ECO 222");
  assert.ok(Array.isArray(extra.planningMarkers));
  assert.equal(extra.fixedInProgress, false);
  const removed = await editChat(added, { type: "remove-extra", fromTermId: "spring-2027", courseId: extra.id });
  assert.equal(removed.accepted, true, removed.message);
  assert.equal(removed.message, "Extra course removed. Plan checks pass.");
  assert.equal(removed.plans.find(plan => plan.id === "balanced").terms.flatMap(term => term.courses).some(course => course.extra), false);
});

test("rejected edit_plan keeps the full original plans and token with the engine's reasons", async () => {
  const generated = await generatedChat(), source = placement(generated.plans.find(plan => plan.id === "balanced"), "ECO 461");
  for (const toTermId of ["spring-2027", source.termId]) {
    const rejected = await editChat(generated, { type: "move", fromTermId: source.termId, courseId: source.courseId, toTermId });
    assert.equal(rejected.accepted, false);
    assert.deepEqual(rejected.plans, generated.plans);
    assert.equal(rejected.stateToken, generated.stateToken);
    assert.ok(rejected.errors.length > 0);
    for (const error of rejected.errors) assert.ok(rejected.message.includes(error));
    assert.equal((await redeem(rejected.stateToken, "balanced")).status, 200);
  }
});

test("course_options matches the website course menu and every usable edit succeeds", async () => {
  const generated = await generatedChat(), raw = await checkedWebsite(generated.stateToken);
  const source = placement(generated.plans.find(plan => plan.id === "balanced"), "ECO 321");
  const course = raw.terms.flatMap(term => term.courses).find(course => course.course === "ECO 321");
  const messages = studentDisplayMessages(runtimePolicyBundle()), menu = courseChangeChoices(course, messages);
  const options = (await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: "balanced", courseId: source.courseId })).structuredContent;
  assert.ok(menu.usable.length > 0);
  assert.deepEqual(options.choices, menu.usable.map(item => ({ label: item.edit.type === "replace-move"
    ? `${item.course} — ${termWithYear(item.label)}` : termWithYear(item.label), status: item.status,
    reason: studentFriendlyMoveCondition(item, course.course, messages), details: studentFriendlyMoveDetails(item),
    nextStep: studentFriendlyMoveNextStep(item, messages), edit: { ...item.edit, fromTermId: source.termId, courseId: source.courseId } })));
  assert.deepEqual(options.guidance, menu.guidance);
  assert.ok(options.unavailable.length > 0);
  assert.ok(options.unavailable.every(item => Object.keys(item).join() === "reason" && item.reason.trim()));
  for (const option of options.choices) assert.equal((await editChat(generated, option.edit)).accepted, true, JSON.stringify(option));
  assert.deepEqual((await stored(generated.stateToken)).displayPlans, generated.plans, "read-only options leave the token unchanged");
});

test("course_options matches the website extra-course list and every usable addition succeeds", async () => {
  const generated = await generatedChat(), raw = await checkedWebsite(generated.stateToken), termId = "spring-2027";
  const items = raw.terms.find(term => term.slotId === termId).extraCourseOptions;
  const messages = studentDisplayMessages(runtimePolicyBundle());
  const options = (await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: "balanced", termId })).structuredContent;
  const usable = items.filter(item => ["ALLOWED", "CONDITIONAL"].includes(item.status));
  assert.ok(usable.length > 0);
  assert.deepEqual(options.choices, usable.map(item => ({ label: item.course, status: item.status,
    reason: studentFriendlyMoveCondition(item, item.course, messages), details: studentFriendlyMoveDetails(item),
    nextStep: studentFriendlyMoveNextStep(item, messages), edit: { type: "add-extra", toTermId: termId, course: item.course } })));
  assert.deepEqual(options.unavailable, [...new Set(items.filter(item => !usable.includes(item)).map(item =>
    `${termWithYear(raw.terms.find(term => term.slotId === termId).term)}: ${extraCourseUnavailableReason(item, messages)}`))].map(reason => ({ reason })));
  for (const option of options.choices) assert.equal((await editChat(generated, option.edit)).accepted, true, JSON.stringify(option));
});

test("new tool schemas require each edit's own fields, exclude option edits and require exactly one option selector", () => {
  const definitions = new Map();
  registerPlannerTools({ registerTool: (name, definition) => definitions.set(name, definition) }, { runPlanner, getPlannerFingerprint, secret: stateKey });
  const common = { stateToken: "a".repeat(40), planId: "balanced" }, schema = definitions.get("edit_plan").inputSchema;
  const edits = [{ type: "move", fromTermId: "winter-2027", courseId: "finance", toTermId: "winter-2028" },
    { type: "replace-move", fromTermId: "winter-2027", courseId: "finance", toTermId: "winter-2027", replacementCourse: "BUSN 323" },
    { type: "add-extra", toTermId: "spring-2028", course: "ECO elective" },
    { type: "remove-extra", fromTermId: "winter-2027", courseId: "extra-economics-1" }];
  for (const edit of edits) {
    assert.equal(schema.safeParse({ ...common, edit }).success, true);
    for (const field of Object.keys(edit).filter(key => key !== "type")) {
      const missing = { ...edit }; delete missing[field];
      assert.equal(schema.safeParse({ ...common, edit: missing }).success, false, `${edit.type} needs ${field}`);
    }
  }
  assert.equal(schema.safeParse({ ...common, edit: { type: "option", courseId: "finance", optionId: "BUSN 323" } }).success, false);
  const options = definitions.get("course_options").inputSchema;
  assert.equal(options.safeParse(common).success, false);
  assert.equal(options.safeParse({ ...common, courseId: "finance", termId: "winter-2027" }).success, false);
  assert.equal(options.safeParse({ ...common, courseId: "finance" }).success, true);
  assert.equal(options.safeParse({ ...common, termId: "winter-2027" }).success, true);
});

const setupCases = [
  ["custom graduation", { customGraduationEnabled: true, customExpectedGraduationYear: "2030", earlyGraduation: true },
    { customGraduationEnabled: true, customExpectedGraduationYear: "2030", planningPace: "standard" }],
  ["schedule already set", { planningDate: "2026-08-24", scheduleSetByTerm: { "fall-2026": true, "winter-2027": true } },
    { planCreationDate: "2026-08-24", scheduleSetByTerm: { "fall-2026": true } }],
  ["reserved course units", { reservedCourseUnits: { "winter-2027": 1, "spring-2027": 1 } },
    { reservedCourseUnits: { "winter-2027": 1, "spring-2027": 1 } }],
  ["AP credit", { courses: [{ code: "ECO 113", status: "completed", source: "ap_credit" }, parityInput.courses[1]] },
    { courses: [{ code: "ECO 113", status: "completed", source: "ap_credit" }, parityInput.courses[1]] }],
  ["transfer credit", { courses: [{ code: "ECO 113", status: "transfer", source: "transfer_equivalency_unapproved" }, parityInput.courses[1]] },
    { courses: [{ code: "ECO 113", status: "transfer", source: "transfer_equivalency_unapproved" }, parityInput.courses[1]] }]
];
for (const [label, chatFields, websiteFields] of setupCases) {
  test(`generate_plans ${label} matches the website's student object`, async () => {
    const generated = await generatedChat({ ...parityInput, ...chatFields });
    const state = await stored(generated.stateToken), student = { ...parityStudent, ...websiteFields };
    const raw = (await website({ student })).programs.find(program => program.program.id === "economics-base").economicsPlans;
    assert.deepEqual(state.plans, raw.map(planForEdit));
    for (const [key, value] of Object.entries(websiteFields)) assert.deepEqual(state.student[key], value);
  });
}

test("generate_plans returns custom-graduation validation errors word for word", async () => {
  for (const year of [undefined, "2026", "2032", "not a year"]) {
    const input = { ...parityInput, customGraduationEnabled: true, customExpectedGraduationYear: year };
    const expected = resolvePlanningContext({ ...parityStudent, customGraduationEnabled: true, customExpectedGraduationYear: year }).customGraduationValidation.errors[0];
    assert.ok(expected);
    const reply = await toolHandlers().get("generate_plans")(input);
    assert.equal(reply.isError, true);
    assert.equal(reply.structuredContent.message, expected);
  }
});

test("generation preserves valid non-major reservations before locking study-abroad terms", async () => {
  const input = { planningDate: "2026-11-21", standing: "freshman", courses: [],
    reservedCourseUnits: { "winter-2027": 2, "fall-2027": 0, "spring-2027": 1, "winter-2029": 2, "summer-2027": 2 },
    studyAbroadTerm: "winter-2029", studyAbroadMayOverlap: true };
  const generated = await generatedChat(input), { student } = await stored(generated.stateToken);
  assert.deepEqual(student.reservedCourseUnits, { "winter-2027": 2, "fall-2027": 0, "spring-2027": 1, "winter-2029": 4, "spring-2029": 1 });
  assert.equal(student.reservationMemory["winter-2029"], 2);
  assert.deepEqual(generated.studyAbroadTermIds, ["winter-2029", "spring-2029"]);
});

test("display courses preserve fixed-in-progress and planning markers from the website", async () => {
  const generated = await generatedChat({ planningDate: "2026-08-24", standing: "freshman",
    courses: [{ code: "ECO 113", status: "in_progress" }] });
  const state = await stored(generated.stateToken);
  let fixed = 0;
  for (const plan of state.plans) for (const term of plan.terms) for (const course of term.courses) {
    const displayed = generated.plans.find(item => item.id === plan.id).terms.find(item => item.id === term.slotId).courses
      .find(item => item.id === (course.requirementId || `${course.course}-${course.source || "course"}`));
    assert.equal(displayed.fixedInProgress, course.fixedInProgress === true);
    assert.equal(displayed.extra, course.extra === true);
    assert.deepEqual(displayed.planningMarkers, course.planningMarkers || []);
    if (course.fixedInProgress) fixed++;
  }
  assert.ok(fixed > 0);
});

test("generation refuses states exceeding either raw-byte or encoded-token limits", async () => {
  const raw = await website({ student: parityStudent });
  for (const large of ["x".repeat(210_000), randomBytes(80_000).toString("base64")]) {
    const copy = structuredClone(raw); copy.programs[0].economicsPlans[0].advisorActions = [large];
    const handlers = new Map();
    registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
      runPlanner: async () => Response.json(copy), getPlannerFingerprint, secret: stateKey
    });
    const reply = await handlers.get("generate_plans")(parityInput);
    assert.equal(reply.isError, true);
    assert.equal(reply.structuredContent.message, "The plan is too large to continue in chat.");
    assert.equal(reply.structuredContent.stateToken, undefined);
  }
});

test("all panel profiles using supported chat inputs stay within token limits", async t => {
  const panel = JSON.parse(await readFile(new URL("./panel/students.json", import.meta.url), "utf8"));
  let largest = { characters: 0 }, count = 0;
  for (const profile of panel.students) {
    const student = prepareProfile(profile, panel, runtimePolicyBundle());
    const input = { planningDate: student.planCreationDate, standing: student.academicStanding, earlyGraduation: student.planningPace === "one_year_early",
      customGraduationEnabled: student.customGraduationEnabled, customExpectedGraduationYear: student.customExpectedGraduationYear,
      scheduleSetByTerm: student.scheduleSetByTerm, reservedCourseUnits: student.reservedCourseUnits,
      studyAbroadTerm: student.studyAbroadTerm || undefined, studyAbroadMayOverlap: student.studyAbroadMayOverlap,
      courses: student.courses.map(course => ({ code: course.code, status: course.status,
        ...(course.source === "ap_credit" ? { source: "ap_credit" } : course.status === "transfer" ? { source: "transfer_equivalency_unapproved" } : {}) })) };
    const reply = await toolHandlers().get("generate_plans")(input);
    if (profile.id === "50") {
      assert.equal(reply.isError, true);
      assert.equal(reply.structuredContent.message, "Winter 2027 allows 0 to 2 course units for other courses. Fall 2027 allows 0 to 2 course units for other courses. Winter 2028 allows 0 to 2 course units for other courses.");
      assert.equal(reply.structuredContent.stateToken, undefined);
    } else assert.equal(reply.isError, false, `Panel ${profile.id}: ${reply.structuredContent.message}`);
    if (!reply.structuredContent.stateToken) continue;
    const state = await stored(reply.structuredContent.stateToken), bytes = Buffer.byteLength(JSON.stringify(state));
    assert.deepEqual(state.displayPlans, JSON.parse(JSON.stringify(reply.structuredContent.plans)));
    assert.ok(bytes <= 200_000 && reply.structuredContent.stateToken.length <= 100_000);
    count++;
    if (reply.structuredContent.stateToken.length > largest.characters) largest = { student: profile.id, characters: reply.structuredContent.stateToken.length, bytes };
  }
  assert.ok(count > 0);
  t.diagnostic(`Largest supported-input panel token: ${JSON.stringify(largest)}; ${count}/${panel.students.length} profiles returned plans`);
});


test("the card shows a rejected edit's reason above its unchanged plan rows", async () => {
  const node = tag => ({ tag, children: [], style: {}, textContent: "", append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; }, setAttribute(key, value) { this[key] = value; } });
  const document = { head: node("head"), body: node("body"), createElement: node };
  const generated = await generatedChat(), source = placement(generated.plans.find(plan => plan.id === "balanced"), "ECO 461");
  const rejected = await editChat(generated, { type: "move", fromTermId: source.termId, courseId: source.courseId, toTermId: "spring-2027" });
  const script = (await readFile(new URL("../web/plan-card.js", import.meta.url), "utf8"))
    .replace('import { App } from "@modelcontextprotocol/ext-apps";', "");
  runInNewContext(script, { document, window: { openai: { toolOutput: rejected } },
    App: class { connect() { return Promise.resolve(); } } });
  const message = document.body.children.find(child => child.role === "status");
  const content = document.body.children.find(child => child.className === "scroll");
  assert.equal(message.textContent, rejected.message);
  assert.ok(document.body.children.indexOf(message) < document.body.children.indexOf(content));
  const descendants = item => [item, ...item.children.flatMap(descendants)];
  assert.equal(content.hidden, false);
  assert.ok(descendants(content).some(item => item.tag === "table"));
  for (const plan of rejected.plans) assert.ok(descendants(content).some(item => item.textContent === plan.label));
  for (const course of rejected.plans.flatMap(plan => plan.terms.flatMap(term => term.courses))) {
    assert.ok(descendants(content).some(item => item.textContent === course.code));
  }
});


function toolDefinitions() {
  const definitions = new Map();
  registerPlannerTools({ registerTool: (name, definition) => definitions.set(name, definition) }, { runPlanner, getPlannerFingerprint, secret: stateKey });
  return definitions;
}
const validSetupIds = () => buildPlanningSlots(resolvePlanningContext(parityStudent)).filter(slot => !slot.isSummer).map(slot => slot.id);
const termIdMessage = ids => `That term ID is not in this plan. Valid term IDs: ${ids.join(", ")}.`;

test("review 1: setup key formats are checked once in the handler with valid IDs", async () => {
  const schema = toolDefinitions().get("generate_plans").inputSchema;
  for (const field of ["reservedCourseUnits", "scheduleSetByTerm"]) {
    const input = { ...parityInput, [field]: { "Winter 2027": field === "scheduleSetByTerm" ? true : 2 } };
    const parsed = schema.safeParse(input);
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, input);
    const reply = await toolHandlers().get("generate_plans")(input);
    assert.equal(reply.isError, true);
    assert.equal(reply.structuredContent.message, termIdMessage(validSetupIds()));
  }
});

test("review 1: outside-horizon reservations are rejected and inactive schedule choices are unused", async () => {
  for (const field of ["reservedCourseUnits", "scheduleSetByTerm"]) {
    const input = { ...parityInput, [field]: { "fall-2099": field === "scheduleSetByTerm" ? true : 1 } };
    const reply = await toolHandlers().get("generate_plans")(input);
    assert.equal(reply.isError, field === "reservedCourseUnits");
    assert.equal(reply.structuredContent.message, field === "reservedCourseUnits" ? termIdMessage(validSetupIds())
      : "EconPlanner returned validated plans. The schedule-set choice for Fall 2099 was not used because it is not the current add/drop term.");
    assert.equal(toolDefinitions().get("generate_plans").inputSchema.safeParse(input).success, true);
    if (field === "scheduleSetByTerm") assert.deepEqual((await stored(reply.structuredContent.stateToken)).student.scheduleSetByTerm, {});
  }
});

test("review 2: edit message includes the website's new approval and unpublished-schedule warning", async () => {
  const generated = await generatedChat(), source = placement(generated.plans.find(plan => plan.id === "balanced"), "MAT 113");
  const moved = await editChat(generated, { type: "move", fromTermId: source.termId, courseId: source.courseId, toTermId: "fall-2027" });
  assert.equal(moved.accepted, true);
  assert.equal(moved.message, "Moved to Fall 2027. MAT 113 comes before ECO 213. Taking both in the same term needs the ECO 213 instructor’s approval. Schedule not yet published.");
  assert.equal(moved.plans.find(plan => plan.id === "balanced").status, "Needs confirmation");
  const page = await readFile(new URL("../app/page.js", import.meta.url), "utf8");
  assert.ok(page.includes("editResultEnding(sourcePlan, data.plan, changedCourse, messages)"));
});

test("review 3: invalid plan, term and course IDs name their valid replacements", async () => {
  const generated = await generatedChat(), plan = generated.plans.find(plan => plan.id === "balanced");
  const term = plan.terms.find(term => term.courses.length), course = term.courses[0];
  const common = { stateToken: generated.stateToken, planId: plan.id };
  const calls = [
    ["course_options", { ...common, planId: "missing", termId: term.id }, `That plan ID is not available. Valid plan IDs: ${generated.plans.map(plan => plan.id).join(", ")}.`],
    ["edit_plan", { ...common, planId: "missing", edit: { type: "remove-extra", fromTermId: term.id, courseId: course.id } }, `That plan ID is not available. Valid plan IDs: ${generated.plans.map(plan => plan.id).join(", ")}.`],
    ["course_options", { ...common, termId: "Winter 2027" }, termIdMessage(plan.terms.map(term => term.id))],
    ["edit_plan", { ...common, edit: { type: "move", fromTermId: term.id, courseId: course.id, toTermId: "Winter 2027" } }, termIdMessage(plan.terms.map(term => term.id))],
    ["edit_plan", { ...common, edit: { type: "remove-extra", fromTermId: term.id, courseId: "missing" } }, `That course ID is not in ${term.id}. Valid course IDs: ${term.courses.map(course => course.id).join(", ")}.`],
    ["course_options", { ...common, courseId: "missing" }, `That course ID is not in this plan. Valid course IDs: ${plan.terms.map(term => `${term.id}: ${term.courses.map(course => course.id).join(", ")}`).join(", ")}.`]
  ];
  for (const [name, input, expected] of calls) {
    const reply = await toolHandlers().get(name)(input);
    assert.equal(reply.isError, name === "course_options");
    if (name === "edit_plan") {
      assert.equal(reply.structuredContent.accepted, false);
      assert.deepEqual(reply.structuredContent.plans, generated.plans);
      assert.equal(reply.structuredContent.stateToken, generated.stateToken);
      assert.equal(reply.structuredContent.openInEconPlannerUrl,
        openInEconPlannerUrl(generated.stateToken, input.planId === "missing" ? generated.plans[0].id : input.planId));
      assert.equal(reply.structuredContent.message, "That change could not be checked. Your plans are unchanged.");
      assert.deepEqual(reply.structuredContent.errors, [expected]);
      assert.equal(reply.content[0].text.split("\n\n")[0], expected);
    } else assert.equal(reply.structuredContent.message, expected);
  }
});

test("review 4: taking-now course has no edits and one current-term reason", async () => {
  const generated = await generatedChat({ planningDate: "2026-08-24", standing: "freshman", courses: [{ code: "ECO 113", status: "in_progress" }] });
  const plan = generated.plans.find(plan => plan.id === "balanced"), source = placement(plan, "ECO 113");
  const reply = await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: plan.id, courseId: source.courseId });
  assert.deepEqual(reply.structuredContent.choices, []);
  assert.deepEqual(reply.structuredContent.unavailable, [{ reason: "You are taking ECO 113 now, so it stays in Fall 2026." }]);
});

test("review 5: all four failed edit types use the website rejection sentence", async () => {
  const generated = await generatedChat(), plan = generated.plans.find(plan => plan.id === "balanced");
  const source = placement(plan, "ECO 461"), finance = placement(plan, "ECO 321");
  for (const edit of [
    { type: "move", fromTermId: source.termId, courseId: source.courseId, toTermId: "spring-2027" },
    { type: "replace-move", fromTermId: finance.termId, courseId: finance.courseId, toTermId: finance.termId, replacementCourse: "ECO 999" },
    { type: "add-extra", toTermId: "spring-2027", course: "ECO 461" },
    { type: "remove-extra", fromTermId: finance.termId, courseId: finance.courseId }
  ]) {
    const rejected = await editChat(generated, edit);
    assert.equal(rejected.accepted, false);
    const state = await stored(generated.stateToken);
    const response = await runPlanner(new Request("https://econplanner.test/api/majors/map", { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "validate-plan", student: state.student,
        plan: state.plans.find(plan => plan.id === "balanced"), plans: state.plans, edit: { ...edit, planId: "balanced" } }) }));
    const data = await response.json();
    assert.equal(response.ok, false);
    assert.equal(rejected.message, data.error);
    assert.equal(rejected.stateToken, generated.stateToken);
  }
});

test("review 6: readable swap labels and deduplicated term reasons omit blocked swaps", async () => {
  const generated = await generatedChat(), plan = generated.plans.find(plan => plan.id === "balanced"), raw = await checkedWebsite(generated.stateToken);
  const source = placement(plan, "ECO 321"), course = raw.terms.flatMap(term => term.courses).find(course => course.course === "ECO 321");
  const reply = await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: plan.id, courseId: source.courseId });
  const messages = studentDisplayMessages(runtimePolicyBundle());
  const expected = courseChangeChoices(course, messages).closed.map(item => item.terms ? `${item.terms}: ${item.reason}` : item.reason);
  assert.ok(expected.length > 0);
  assert.deepEqual(reply.structuredContent.unavailable, [...new Set(expected)].map(reason => ({ reason })));
  for (const choice of reply.structuredContent.choices) {
    const option = course.replacementDestinationOptions.find(item => item.toTermId === choice.edit.toTermId && item.course === choice.edit.replacementCourse);
    assert.equal(choice.label, `${option.course} — ${termWithYear(option.label)}`);
  }
  const term = raw.terms.find(term => term.slotId === "winter-2027");
  const extras = (await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: plan.id, termId: term.slotId })).structuredContent;
  const reasons = term.extraCourseOptions.filter(item => !["ALLOWED", "CONDITIONAL"].includes(item.status))
    .map(item => `${termWithYear(term.term)}: ${extraCourseUnavailableReason(item, messages)}`);
  assert.ok(reasons.length > 0);
  assert.deepEqual(extras.unavailable, [...new Set(reasons)].map(reason => ({ reason })));
  const handlers = new Map();
  registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
    secret: stateKey, getPlannerFingerprint, runPlanner: async request => {
      const data = await (await runPlanner(request)).json(), term = data.plan.terms.find(term => term.slotId === "winter-2027");
      term.extraCourseOptions.push(...term.extraCourseOptions.filter(item => !["ALLOWED", "CONDITIONAL"].includes(item.status)));
      return Response.json(data);
    }
  });
  const repeated = await handlers.get("course_options")({ stateToken: generated.stateToken, planId: plan.id, termId: term.slotId });
  assert.deepEqual(repeated.structuredContent.unavailable, extras.unavailable, "repeated unavailable choices do not repeat their reason");
});

test("review 7: an extra course offers its exact removal edit and the card marks it Extra", async () => {
  const generated = await generatedChat(), added = await editChat(generated, { type: "add-extra", toTermId: "spring-2027", course: "ECO 222" });
  const plan = added.plans.find(plan => plan.id === "balanced"), extra = plan.terms.flatMap(term => term.courses).find(course => course.extra);
  const options = (await toolHandlers().get("course_options")({ stateToken: added.stateToken, planId: plan.id, courseId: extra.id })).structuredContent;
  const removal = options.choices.find(choice => choice.edit.type === "remove-extra");
  assert.deepEqual(removal, { label: "Remove Extra course", status: "ALLOWED",
    edit: { type: "remove-extra", fromTermId: "spring-2027", courseId: extra.id } });
  assert.equal((await editChat(added, removal.edit)).accepted, true);
  const node = tag => ({ tag, children: [], style: {}, textContent: "", append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; }, setAttribute(key, value) { this[key] = value; } });
  const document = { head: node("head"), body: node("body"), createElement: node };
  const script = (await readFile(new URL("../web/plan-card.js", import.meta.url), "utf8")).replace('import { App } from "@modelcontextprotocol/ext-apps";', "");
  runInNewContext(script, { document, window: { openai: { toolOutput: added } }, App: class { connect() { return Promise.resolve(); } } });
  const descendants = item => [item, ...item.children.flatMap(descendants)];
  const entry = descendants(document.body).find(item => item.className?.startsWith("course") && item.children.some(child => child.textContent === "ECO 222"));
  assert.equal(entry.children.find(child => child.tag === "small").textContent, "Extra");
});

test("review 8: descriptions document token replacement, undo lifetime and unchanged choice edits", () => {
  const definitions = toolDefinitions();
  assert.match(definitions.get("edit_plan").description, /new stateToken that replaces the old one for later calls/);
  assert.match(definitions.get("edit_plan").description, /earlier stateToken can be used again for 60 minutes to go back to that plan/);
  assert.match(definitions.get("course_options").description, /Each choice's edit can be passed unchanged to edit_plan/);
});

test("review 9: text-only clients get the choice labels and reasons", async () => {
  const generated = await generatedChat(), source = placement(generated.plans.find(plan => plan.id === "balanced"), "ECO 321");
  const reply = await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: "balanced", courseId: source.courseId });
  assert.ok(reply.structuredContent.choices.length > 0);
  const line = item => `- ${item.label}${item.reason ? `: ${item.reason}` : ""}`;
  const moves = reply.structuredContent.choices.filter(item => item.edit.type === "move");
  const others = reply.structuredContent.choices.filter(item => item.edit.type !== "move");
  assert.ok(others.some(item => item.edit.type === "replace-move"));
  assert.equal(reply.content[0].text, ["Balanced", ...(moves.length ? ["Move to", ...moves.map(line)] : []), ...others.map(line),
    ...(reply.structuredContent.unavailable.length ? ["Not available", ...reply.structuredContent.unavailable.map(item => `- ${item.reason}`)] : [])].join("\n"));
  const term = await toolHandlers().get("course_options")({ stateToken: generated.stateToken, planId: "balanced", termId: "spring-2027" });
  assert.ok(term.structuredContent.choices.length > 0 && term.structuredContent.choices.every(item => item.edit.type === "add-extra"));
  assert.ok(!term.content[0].text.split("\n").includes("Move to"));
  assert.equal(term.content[0].text.split("\n").includes("Not available"), term.structuredContent.unavailable.length > 0);
});


test("review S1-S4: initialize returns factual cross-tool instructions with a complete 512-character opening", async () => {
  const initialized = await cardRequest("initialize", { protocolVersion: "2025-11-25", capabilities: {},
    clientInfo: { name: "fictional-parity-test", version: "1.0.0" } });
  assert.equal(initialized.instructions, SERVER_INSTRUCTIONS);
  const first = initialized.instructions.slice(0, 512);
  assert.equal(first, initialized.instructions.split("\n")[0]);
  assert.match(first, /Hanover College Economics major plans only/);
  assert.match(first, /does not confirm course seats.*not an official degree audit/);
  assert.match(first, /Call generate_plans first/);
  assert.match(first, /course_options.*pass each choice's edit unchanged to edit_plan/);
  assert.match(first, /newest stateToken.*accepted edit_plan.*earlier stateToken.*60 minutes.*policy.*same student inputs/);
  for (const name of ["generate_plans", "course_options", "edit_plan", "open_planner"]) assert.ok(initialized.instructions.includes(name));
  assert.match(initialized.instructions, /60 minutes from creation/);
  assert.match(initialized.instructions, /catalogYear is optional; leave it out unless the student states one/);
  assert.match(initialized.instructions, /status and source as the generate_plans schema describes/);
  assert.match(initialized.instructions, /EconPlanner's own reason/);
  assert.doesNotMatch(initialized.instructions, /\b(reply|respond|say|tell|tone|personality|summarize|summarise|wording)\b/i);
});

// Round 3: compare the chat projection with the existing website behavior.
test("round 3 item 1: no-plan messages include website titles, reasons and input questions once", async () => {
  const { noPlanPresentation } = await import("../lib/planning/no-plan-presentation.js");
  const { COURSE_PREREQUISITES } = await import("../lib/planning/course-prerequisites.js");
  const catalog = JSON.parse(await readFile(new URL("../data/normalized/economics/courses.json", import.meta.url), "utf8"));
  assert.deepEqual(COURSE_PREREQUISITES, Object.fromEntries(catalog.courses
    .filter(course => (course.prerequisites?.all || []).length || (course.prerequisites?.any || []).length)
    .map(course => [course.code, course.prerequisites])));
  for (const profileId of ["29", "31"]) {
    const panel = JSON.parse(await readFile(new URL("./panel/students.json", import.meta.url), "utf8"));
    const student = prepareProfile(panel.students.find(profile => profile.id === profileId), panel, runtimePolicyBundle());
    const response = await toolHandlers().get("generate_plans")({ planningDate: student.planCreationDate, standing: student.academicStanding,
      courses: student.courses, reservedCourseUnits: student.reservedCourseUnits });
    const data = response.structuredContent, planning = data.planningResult;
    assert.equal(response.isError, false);
    assert.ok(planning && !data.plans?.length);
    const view = noPlanPresentation(planning.category, planning.reason, planning.evidence, COURSE_PREREQUISITES);
    const text = item => typeof item === "string" ? item : item.message || item.question || item.prompt || item.reason || item.label || item.code;
    const expected = [...new Set([view.title, view.message, planning.evidence?.message,
      ...(planning.evidence?.blockingReasons || []).map(item => item.message),
      ...(planning.questions || []).map(text), ...(planning.actions || []).map(text)].filter(Boolean))].join("\n\n");
    assert.ok(view.title && view.message && expected);
    assert.equal(data.message, expected);
    assert.ok(!data.message.includes(view.action));
    if (profileId === "31") assert.equal(planning.reason, "UNMARKED_PREREQUISITE");
  }
  const blocked = await runPlanner(new Request("https://econplanner.test/api/majors/map", { method: "POST",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ student: { academicStanding: "freshman", courses: [] } }) }));
  const payload = await blocked.json(), handlers = new Map();
  assert.equal(payload.economicsPlanResult.category, "INPUT_BLOCKED");
  registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
    runPlanner: async () => Response.json(payload, { status: blocked.status }), getPlannerFingerprint, secret: stateKey
  });
  const reply = await handlers.get("generate_plans")(parityInput);
  assert.equal(reply.isError, true);
  assert.equal(reply.structuredContent.message, "We need one more detail before we can build your plan.\n\nReview the question below. Your previous answers are still saved.\n\nWhat date should this plan use?");
});

test("round 3 item 2: no edit returns an earlier token's saved card", async () => {
  const generated = await generatedChat(), source = placement(generated.plans[0], "ECO 321"), raw = await checkedWebsite(generated.stateToken);
  const option = raw.terms.flatMap(term => term.courses).find(course => course.course === "ECO 321")
    .replacementDestinationOptions.find(option => option.course === "BUSN 323" && ["ALLOWED", "CONDITIONAL"].includes(option.status));
  assert.ok(option);
  const changed = await editChat(generated, { type: "replace-move", courseId: source.courseId,
    fromTermId: source.termId, toTermId: option.toTermId, replacementCourse: "BUSN 323" });
  assert.equal(changed.accepted, true);
  assert.notDeepEqual(changed.plans, generated.plans);
  for (const token of [generated.stateToken]) {
    const input = { stateToken: token, planId: generated.plans[0].id };
    assert.equal(toolDefinitions().get("edit_plan").inputSchema.safeParse(input).success, true);
    const reply = await toolHandlers().get("edit_plan")(input);
    assert.equal(reply.isError, false);
    assert.equal(reply.structuredContent.message, "Here is your plan from that step.");
    assert.deepEqual(JSON.parse(JSON.stringify(reply.structuredContent.plans)), generated.plans);
    assert.equal(reply.structuredContent.stateToken, token);
    assert.equal(reply.structuredContent.openInEconPlannerUrl, openInEconPlannerUrl(token, generated.plans[0].id));
  }
  assert.match(toolDefinitions().get("edit_plan").description, /With no edit, returns the plans stored in stateToken/);
  assert.match(SERVER_INSTRUCTIONS.split("\n")[1], /Call edit_plan without an edit to retrieve its saved plans/);
});

test("round 3 item 3: refusal message follows website error precedence and retains all errors", async () => {
  const generated = await generatedChat(), source = placement(generated.plans[0], "ECO 321");
  const cases = [
    [422, { error: "That plan change cannot be saved. First cause.", validation: { errors: ["Other cause."] } }, "That plan change cannot be saved. First cause."],
    [422, {}, "The plan edit could not be validated."],
    [200, { plan: { validation: { valid: false, errors: ["Plan cause."] } }, validation: { errors: ["Other cause."] } }, "Plan cause."],
    [200, { plan: { validation: { valid: false, errors: [] } } }, "This change does not meet a requirement. Ask your advisor which one."],
    [200, { plan: { validation: { valid: true } }, planSetValidation: { valid: false, errors: ["Comparison cause."] } }, "Comparison cause."],
    [200, { plan: { validation: { valid: true } }, planSetValidation: { valid: false, errors: [] } }, "These plans can no longer be compared. Check that they use the same student answers and graduation goal."]
  ];
  for (const [status, data, expected] of cases) {
    const handlers = new Map();
    registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
      runPlanner: async () => Response.json(data, { status }), getPlannerFingerprint, secret: stateKey
    });
    const reply = await handlers.get("edit_plan")({ stateToken: generated.stateToken, planId: generated.plans[0].id,
      edit: { type: "remove-extra", courseId: source.courseId, fromTermId: source.termId } });
    assert.equal(reply.structuredContent.message, expected);
    assert.equal(reply.structuredContent.accepted, false);
    assert.deepEqual(reply.structuredContent.plans, generated.plans);
    if (data.validation?.errors) assert.deepEqual(reply.structuredContent.errors,
      [...data.validation.errors, ...(data.plan?.validation?.errors || [])]);
  }
});

test("round 3 item 4: invalid limits refuse; summer and inactive schedule choices are unused", async () => {
  for (const [id, units, expected] of [["spring-2027", 2, "May 2027 allows 0 or 1 course unit for other courses."],
    ["winter-2027", 3, "Winter 2027 allows 0 to 2 course units for other courses."],
    ["winter-2027", -1, "Winter 2027 allows 0 to 2 course units for other courses."]]) {
    const reply = await toolHandlers().get("generate_plans")({ ...parityInput, reservedCourseUnits: { [id]: units } });
    assert.equal(reply.isError, true);
    assert.equal(reply.structuredContent.message, expected);
    assert.equal(reply.structuredContent.stateToken, undefined);
  }
  for (const [fields, sentence] of [
    [{ reservedCourseUnits: { "summer-2027": 3 } }, "The choice for Summer 2027 was not used because summer terms do not use these setup choices."],
    [{ scheduleSetByTerm: { "winter-2027": true } }, "The schedule-set choice for Winter 2027 was not used because it is not the current add/drop term."]
  ]) {
    const generated = await generatedChat({ ...parityInput, ...fields });
    assert.equal(generated.message, `EconPlanner returned validated plans. ${sentence}`);
    const state = await stored(generated.stateToken);
    assert.deepEqual(state.student.reservedCourseUnits, {});
    assert.deepEqual(state.student.scheduleSetByTerm, {});
    assert.deepEqual(generated.plans, (await generatedChat()).plans);
  }
});

test("round 3 item 5: extra-course advice does not repeat its next step and removal text has no reason", async () => {
  const item = { status: "BLOCKED", reasonCodes: ["TOTAL_COURSE_LIMIT_EXCEEDED"], reasonTerm: "Winter 2028", movingCourse: "ECO 113" };
  const messages = studentDisplayMessages(runtimePolicyBundle());
  assert.equal(extraCourseUnavailableReason(item, messages), "Term full. Move a course out first.");
  const generated = await generatedChat(), added = await editChat(generated, { type: "add-extra", toTermId: "spring-2027", course: "ECO 222" });
  const extra = added.plans[0].terms.flatMap(term => term.courses).find(course => course.extra);
  const reply = await toolHandlers().get("course_options")({ stateToken: added.stateToken, planId: added.plans[0].id, courseId: extra.id });
  assert.ok(reply.content[0].text.split("\n").includes("- Remove Extra course"));
  assert.doesNotMatch(reply.content[0].text, /undefined|Remove Extra course:/);
  assert.deepEqual(Object.keys(reply.structuredContent.choices.find(choice => choice.edit.type === "remove-extra")), ["label", "status", "edit"]);
});

test("round 3 item 7: one card disclosure shares advice and notes while labeling plan differences", async () => {
  const generated = await generatedChat({ ...parityInput, courses: [{ code: "ECO 113", status: "completed", source: "ap_credit" },
    { code: "MAT 121", status: "completed", source: "ap_credit" }] });
  const advice = generated.plans[0].advice.checkWithYourAdvisor.find(line => line.startsWith("Confirm with your advisor"));
  assert.ok(advice);
  const note = generated.plans[0].notes.find(note => note.items.length);
  assert.ok(note?.title && note.items[0]);
  const shared = advice;
  assert.equal(generated.plans.every(plan => plan.advice.checkWithYourAdvisor.includes(shared)), true);
  const data = structuredClone(generated);
  data.studentAdvisorContext = ["Could my courses abroad count?", "Could my courses abroad count?"];
  data.plans[0].advice.checkWithYourAdvisor.push("Fictional plan-specific reminder.");
  const node = tag => ({ tag, children: [], style: {}, textContent: "", append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; }, setAttribute(key, value) { this[key] = value; } });
  const document = { head: node("head"), body: node("body"), createElement: node };
  const script = (await readFile(new URL("../web/plan-card.js", import.meta.url), "utf8")).replace('import { App } from "@modelcontextprotocol/ext-apps";', "");
  runInNewContext(script, { document, window: { openai: { toolOutput: data } }, App: class { connect() { return Promise.resolve(); } } });
  const descendants = item => [item, ...item.children.flatMap(descendants)], nodes = descendants(document.body);
  for (const title of ["Things to keep in mind", "More about this plan"]) {
    const details = nodes.filter(item => item.tag === "details" && item.children.some(child => child.tag === "summary" && child.textContent === title));
    assert.equal(details.length, 1); assert.equal(Boolean(details[0].open), false);
  }
  for (const sentence of [advice, shared, note.title, note.items[0], "Ask your advisor", "Could my courses abroad count?"])
    assert.equal(nodes.filter(item => item.textContent === sentence).length, 1, sentence);
  assert.equal(nodes.filter(item => item.textContent === `${data.plans[0].label}: Fictional plan-specific reminder.`).length, 1);
});

test("card: years are separated, courses carry no difference bar, and Change my year or courses returns to the form with the earlier answers", async () => {
  const input = { planningDate: "2026-12-16", standing: "sophomore", courses: [
    { code: "ECO 113", status: "completed", source: "ap_credit" }, { code: "ECO 114", status: "completed" }, { code: "MAT 121", status: "in_progress" }] };
  const generated = await generatedChat(input);
  assert.deepEqual(generated.entered, { standing: "sophomore", catalogYear: "", courses: input.courses });
  assert.ok(generated.plans.every(plan => plan.terms.every(term => /^\d{4}\/\d{4}$/.test(term.academicYear))));
  const node = tag => ({ tag, children: [], style: {}, dataset: {}, textContent: "", append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; }, setAttribute(key, value) { this[key] = value; }, reportValidity: () => true });
  const document = { head: node("head"), body: node("body"), createElement: node };
  const calls = [], start = (await toolHandlers().get("open_planner")({})).structuredContent;
  class App { connect() { return Promise.resolve(); } updateModelContext() { return Promise.resolve(); }
    async callServerTool(call) { calls.push(call); return call.name === "open_planner" ? { structuredContent: start } : { isError: true, content: [{ type: "text", text: "stopped by the test" }] }; } }
  const script = (await readFile(new URL("../web/plan-card.js", import.meta.url), "utf8")).replace('import { App } from "@modelcontextprotocol/ext-apps";', "");
  runInNewContext(script, { document, window: { openai: { toolOutput: generated } }, App });
  const descendants = item => [item, ...item.children.flatMap(descendants)], all = () => descendants(document.body);
  assert.equal(all().filter(item => item.tag === "th" && /^\d{4}\/\d{4}$/.test(item.textContent)).map(item => item.textContent).join(", "),
    [...new Set(generated.plans.flatMap(plan => plan.terms.map(term => term.academicYear)))].sort().join(", "));
  assert.equal(all().some(item => /purple bar/.test(item.textContent) || /different/.test(item.className || "")), false);
  const change = all().find(item => item.tag === "button" && item.textContent === "Change my year or courses");
  assert.equal(change.hidden, false);
  await change.onclick();
  assert.deepEqual(calls.map(call => call.name), ["open_planner"]);
  assert.equal(all().filter(item => item.tag === "select")[0].value, "sophomore");
  assert.equal(all().filter(item => item.tag === "input" && item.dataset.code && item.checked).map(item => `${item.dataset.code}:${item.value}`).sort().join(", "),
    "ECO 113:completed, ECO 114:completed, MAT 121:in_progress");
  // Building again sends an entry the student left alone exactly as it came, AP credit included.
  await all().find(item => item.tag === "button" && item.textContent === "Build my plan").onclick();
  assert.equal(calls[1].name, "generate_plans");
  assert.equal(calls[1].arguments.standing, "sophomore");
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].arguments.courses)), input.courses);
});

test("round 3 item 8: card and website plan-link messages name no host", async () => {
  const card = await readFile(new URL("../web/plan-card.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../app/page.js", import.meta.url), "utf8");
  const messages = JSON.parse(await readFile(new URL("../policy/messages/en-US.json", import.meta.url), "utf8")).messages;
  assert.doesNotMatch(card, /ChatGPT/);
  assert.doesNotMatch(page, /Ask ChatGPT/);
  assert.ok(card.includes("This link works for one hour. After that, ask for a new plan."));
  for (const key of ["invalid", "checksFailed", "noPlan", "notOpened"]) {
    assert.ok(page.includes(`policyMessages.messages["link.${key}"]`));
    assert.ok(messages[`link.${key}`].endsWith("Ask for a new plan link."));
    assert.doesNotMatch(messages[`link.${key}`], /ChatGPT/);
  }
});


test("open_planner shares the website intake choices and card access", async () => {
  const { SELECTABLE_COURSE_CATALOG, STANDING_CHOICES, CATALOG_YEAR_CHOICES, FIRST_SHOWN_CODES } = await import("../lib/planning/intake-choices.js");
  const sectionCodes = (courses, name) => courses.filter(course => course.section === name).map(course => course.code);
  const reply = await toolHandlers().get("open_planner")({});
  assert.equal(reply.structuredContent.view, "start-form");
  assert.deepEqual(reply.structuredContent.standing, STANDING_CHOICES);
  assert.deepEqual(reply.structuredContent.catalogYears, CATALOG_YEAR_CHOICES);
  // Every selectable course once, with its title, in the website's sections and order (owner, Dec 16, 2026).
  const courses = reply.structuredContent.courses;
  assert.deepEqual(courses.map(({ code, title, first }) => ({ code, title, first })).sort((a, b) => a.code.localeCompare(b.code)),
    SELECTABLE_COURSE_CATALOG.map(({ code, title }) => ({ code, title, first: FIRST_SHOWN_CODES.includes(code) })).sort((a, b) => a.code.localeCompare(b.code)));
  assert.deepEqual([...new Set(courses.map(course => course.section))],
    ["Required Economics foundations", "Mathematics and statistics", "Finance", "Other Economics courses"]);
  assert.deepEqual(sectionCodes(courses, "Required Economics foundations"), ["ECO 113", "ECO 114", "ECO 213", "ECO 214"]);
  assert.deepEqual(sectionCodes(courses, "Mathematics and statistics"), ["MAT 113", "MAT 121", "MAT 217", "ECO 257", "PSY 217"]);
  assert.deepEqual(sectionCodes(courses, "Finance"), ["ECO 321", "BUSN 323"]);
  assert.deepEqual(sectionCodes(courses, "Other Economics courses").slice(0, 3), ["ECO 160", "ECO 161", "ECO 221"]);
  assert.ok(reply.structuredContent.courses.every(course => course.code !== "ECO 461"));
  assert.deepEqual(reply.structuredContent.courses.filter(course => course.first).map(course => course.code).sort(), [...FIRST_SHOWN_CODES].sort());
  const page = await readFile(new URL("../app/page.js", import.meta.url), "utf8");
  assert.match(page, /import \{ SELECTABLE_COURSE_CATALOG, STANDING_CHOICES, DEFAULT_CATALOG_YEAR \} from "..\/lib\/planning\/intake-choices.js"/);
  for (const title of new Set(courses.map(course => course.section))) assert.ok(page.includes(`>${title}<`) || page.includes(`"${title}"`), title);
  const meta = toolDefinitions().get("generate_plans")._meta;
  assert.deepEqual(meta.ui.visibility, ["model", "app"]);
  assert.equal(meta["openai/widgetAccessible"], true);
  const generated = await generatedChat(), state = await stored(generated.stateToken);
  delete state.displayPlans;
  const refused = await toolHandlers().get("edit_plan")({ stateToken: encodeState(state, stateKey), planId: generated.plans[0].id });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Generate fresh plans/);
});

test("course_info gives catalogue descriptions and both years' instructors, including courses outside Economics", async () => {
  const tools = toolHandlers();
  const reply = await tools.get("course_info")({ courses: ["ECO 321", "MAT 217", "PSY 217", "ECO 315", "ABC 101"] });
  const [eco321, mat217, psy217, eco315, unknown] = reply.structuredContent.courses;
  assert.equal(eco321.title, "Money & Financial Markets");
  assert.match(eco321.description, /^Structure and operation of financial markets/);
  assert.equal(eco321.cataloguePdfPage, 90);
  assert.ok(eco321.taught2025_26.some(item => item.term === "Winter 2026" && item.instructor === "Jaradat, Hamzeh"));
  assert.ok(eco321.taught2026_27.length > 0);
  assert.equal(mat217.title, "Applied Statistics");
  assert.equal(mat217.taught2025_26.length, 8);
  assert.equal(psy217.title, "Statistical Analysis");
  assert.deepEqual(psy217.taught2026_27, [{ term: "Fall 2026", section: "A", instructor: "Saczawa, Mary", meets: "Mon/Wed/Fri, 12:00–1:10 p.m." }]);
  assert.match(reply.content[0].text, /Winter 2027 L: Wahl, Barbara J\. \(Mon\/Wed\/Fri, 1:20–2:30 p\.m\.\)/);
  assert.equal(eco315.description, null);
  assert.equal(unknown.known, false);
  const text = reply.content[0].text;
  assert.match(text, /Catalogue 2026-27, PDF page 90/);
  assert.match(text, /The 2026-27 catalogue gives no description for this course\./);
  assert.match(text, /ABC 101: EconPlanner has no record of this course\./);
});
