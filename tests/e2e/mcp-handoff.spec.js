import { expect, test } from "@playwright/test";
import { encodeState } from "../../lib/planning/mcp-state.js";
import { planForEdit } from "../../lib/planning/mcp-tools.js";
import { compactEconomicsPlanForValidation } from "../../lib/planning/validation-payload.js";

const student = {
  planCreationDate: "2026-11-20",
  academicStanding: "freshman",
  planningPace: "one_year_early",
  courses: [{ code: "ECO 113", status: "in_progress" }]
};

async function editedPlanToken(request) {
  const generatedResponse = await request.post("/api/majors/map", { data: { student } });
  expect(generatedResponse.ok()).toBeTruthy();
  const generated = await generatedResponse.json();
  let plans = generated.programs.find(entry => entry.program.id === "economics-base").economicsPlans;
  let balanced = plans.find(plan => plan.id === "balanced");
  const fromTerm = balanced.terms.find(term => term.slotId === "fall-2027");
  const mat113 = fromTerm.courses.find(course => course.course === "MAT 113");
  const courseId = mat113.requirementId || `${mat113.course}-${mat113.source || "course"}`;
  for (const [fromTermId, toTermId] of [["fall-2027", "winter-2027"], ["winter-2027", "winter-2028"]]) {
    const editedResponse = await request.post("/api/majors/map", { data: {
      action: "validate-plan", student, plan: compactEconomicsPlanForValidation(balanced),
      plans: plans.map(compactEconomicsPlanForValidation),
      edit: { type: "move", planId: "balanced", courseId, fromTermId, toTermId }
    } });
    expect(editedResponse.ok()).toBeTruthy();
    const edited = await editedResponse.json();
    expect(edited.plan.validation.valid).toBe(true);
    balanced = edited.plan;
    plans = plans.map(plan => plan.id === "balanced" ? balanced : plan);
  }
  const stateToken = encodeState({
    student, plans: plans.map(planForEdit), fingerprint: generated.plannerFingerprint
  }, process.env.ECONPLANNER_MCP_STATE_KEY);
  return { stateToken, balanced, plans, fingerprint: generated.plannerFingerprint };
}

function link(stateToken, planId = "balanced") {
  return `/#openPlan=${encodeURIComponent(stateToken)}&plan=${encodeURIComponent(planId)}`;
}

test("a fresh browser opens the edited Balanced plan and offers its existing PDF button", async ({ browser, request }) => {
  test.setTimeout(90000);
  const { stateToken } = await editedPlanToken(request);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(link(stateToken));
    const card = page.locator("article.comparison-plan-card.is-selected");
    await expect(card.getByRole("heading", { name: "Balanced", exact: true })).toBeVisible({ timeout: 60000 });
    await expect(card.locator('[data-term-id="winter-2028"]')).toContainText("MAT 113");
    await expect(card).toContainText(/ECO 213.*approval|approval.*ECO 213/i);
    const pdfButton = card.getByRole("button", { name: "Download PDF Report: Balanced" });
    await expect(pdfButton).toBeVisible();
    let pdfRequest;
    await page.route("**/api/reports/economics", async route => {
      pdfRequest = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4\n%%EOF\n" });
    });
    const download = page.waitForEvent("download");
    await pdfButton.click();
    await download;
    expect(pdfRequest.selectedPlan.id).toBe("balanced");
    expect(pdfRequest.selectedPlan.terms.find(term => term.slotId === "winter-2028")
      .courses.some(course => course.course === "MAT 113")).toBe(true);
    expect(pdfRequest.selectedPlan.conditions.some(item => item.affectedObject?.course === "ECO 213")).toBe(true);
    expect(new URL(page.url()).hash).toBe("");
  } finally {
    await context.close();
  }
});

test("a chat handoff keeps Winter and May study abroad context through the web PDF request", async ({ browser, request }) => {
  test.setTimeout(90000);
  const abroadStudent = {
    planCreationDate: "2026-11-21", academicStanding: "sophomore", courses: [],
    studyAbroadTerm: "winter-2028", studyAbroadMayOverlap: true,
    reservedCourseUnits: { "winter-2028": 4, "spring-2028": 1 },
    studyAbroadDestination: "Australia is one possible destination.",
    studyAbroadAdvisingNote: "Some courses taken abroad, especially Economics electives, may count toward Hanover’s Economics major. Check with your advisor once your course list is available."
  };
  const generatedResponse = await request.post("/api/majors/map", { data: { student: abroadStudent } });
  expect(generatedResponse.ok()).toBeTruthy();
  const generated = await generatedResponse.json();
  const plans = generated.programs.find(entry => entry.program.id === "economics-base").economicsPlans;
  const stateToken = encodeState({
    student: abroadStudent, plans: plans.map(planForEdit), fingerprint: generated.plannerFingerprint
  }, process.env.ECONPLANNER_MCP_STATE_KEY);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(link(stateToken));
    const card = page.locator('article.comparison-plan-card[data-plan-id="balanced"]');
    await expect(card.locator('tr[data-term-id="winter-2028"] .comparison-empty-term')).toHaveText("Study abroad", { timeout: 60000 });
    await expect(card.locator('tr[data-term-id="spring-2028"] .comparison-empty-term')).toHaveText("Study abroad");
    await expect(card.locator("[data-student-advisor-context]")).not.toContainText(abroadStudent.studyAbroadDestination);
    await expect(card.locator("[data-student-advisor-context]")).toContainText(abroadStudent.studyAbroadAdvisingNote);
    let pdfRequest;
    await page.route("**/api/reports/economics", async route => {
      pdfRequest = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4\n%%EOF\n" });
    });
    const download = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download PDF Report: Balanced" }).click();
    await download;
    expect(pdfRequest.student.studyAbroadMayOverlap).toBe(true);
    expect(pdfRequest.student.reservedCourseUnits).toMatchObject(abroadStudent.reservedCourseUnits);
    expect(pdfRequest.student.studyAbroadDestination).toBe(abroadStudent.studyAbroadDestination);
    expect(pdfRequest.student.studyAbroadAdvisingNote).toBe(abroadStudent.studyAbroadAdvisingNote);
  } finally {
    await context.close();
  }
});

test("expired, altered, and wrong-plan links show an error without loading a plan", async ({ browser, request }) => {
  test.setTimeout(90000);
  const { stateToken, plans, fingerprint } = await editedPlanToken(request);
  const now = Date.now();
  const originalNow = Date.now;
  Date.now = () => now - 2 * 60 * 60 * 1000;
  let expiredToken;
  try {
    expiredToken = encodeState({ student, plans: plans.map(planForEdit), fingerprint },
      process.env.ECONPLANNER_MCP_STATE_KEY);
  } finally {
    Date.now = originalNow;
  }
  // Change a character in the middle, never the last one: the last character can hold unused padding bits,
  // so changing it sometimes leaves the real bytes identical and the link stays valid.
  const middle = Math.floor(stateToken.length / 2);
  const alteredToken = `${stateToken.slice(0, middle)}${stateToken[middle] === "A" ? "B" : "A"}${stateToken.slice(middle + 1)}`;
  expect(Buffer.from(alteredToken, "base64url").equals(Buffer.from(stateToken, "base64url"))).toBe(false);
  // The expired link uses the real plans and fingerprint, so only its age can reject it.
  for (const [token, planId, message] of [
    [expiredToken, "balanced", "This plan link is invalid or has expired."],
    [alteredToken, "balanced", "This plan link is invalid or has expired."],
    [stateToken, "unknown-plan", "This plan link does not name a saved plan."]
  ]) {
    // The server itself must say which check refused the link.
    const checked = await request.post("/api/mcp/open-plan", { data: { stateToken: token, planId } });
    expect(checked.status()).toBe(400);
    expect((await checked.json()).error).toBe(message);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(link(token, planId));
      await expect(page.getByRole("heading", { name: "Could not open this plan" })).toBeVisible({ timeout: 60000 });
      await expect(page.locator('main [role="alert"]')).toContainText("This plan link is invalid, expired, or no longer matches current planning rules.");
      await expect(page.locator("article.comparison-plan-card")).toHaveCount(0);
      expect(new URL(page.url()).hash).toBe("");
    } finally {
      await context.close();
    }
  }
});

test("the built card shows shared AP advice on a phone and retains plans after a refused edit", async ({ page, request }) => {
  const { registerPlannerTools } = await import("../../lib/planning/mcp-tools.js");
  const { PLAN_CARD_HTML } = await import("../../lib/planning/plan-card-html.js");
  const handlers = new Map(), previousOrigin = process.env.ECONPLANNER_PUBLIC_URL;
  process.env.ECONPLANNER_PUBLIC_URL = "https://econplanner.example";
  const asResponse = async response => new Response(await response.body(), { status: response.status() });
  registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
    secret: process.env.ECONPLANNER_MCP_STATE_KEY,
    runPlanner: async input => asResponse(await request.post("/api/majors/map", { data: await input.json() })),
    getPlannerFingerprint: async () => asResponse(await request.get("/api/majors/map"))
  });
  try {
    const generated = await handlers.get("generate_plans")({ planningDate: "2026-11-21", standing: "sophomore",
      courses: [{ code: "ECO 113", status: "completed", source: "ap_credit" }, { code: "MAT 121", status: "completed", source: "ap_credit" }] });
    expect(generated.isError).toBe(false);
    const data = generated.structuredContent, advice = data.plans[0].advice.checkWithYourAdvisor[0];
    const note = data.plans[0].notes.find(note => note.items.length);
    expect(advice).toMatch(/^Confirm with your advisor/);
    await page.goto("/");
    await page.setViewportSize({ width: 375, height: 812 });
    await page.setContent('<iframe title="Plan card" style="border:0;width:100%;height:1800px" sandbox="allow-scripts"></iframe>');
    await page.evaluate(({ html, result }) => {
      const frame = document.querySelector("iframe");
      window.addEventListener("message", event => {
        if (event.source !== frame.contentWindow) return;
        const message = event.data;
        if (message.method === "ui/initialize") frame.contentWindow.postMessage({ jsonrpc: "2.0", id: message.id,
          result: { protocolVersion: message.params.protocolVersion, hostInfo: { name: "fictional-test", version: "1" },
            hostCapabilities: { openLinks: {} }, hostContext: { theme: "light", displayMode: "inline" } } }, "*");
        if (message.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0",
          method: "ui/notifications/tool-result", params: result }, "*");
        if (message.method === "ui/open-link") {
          window.openedPlan = message.params.url;
          frame.contentWindow.postMessage({ jsonrpc: "2.0", id: message.id, result: {} }, "*");
        }
      });
      frame.srcdoc = html;
    }, { html: PLAN_CARD_HTML, result: generated });
    const card = page.frameLocator('iframe[title="Plan card"]');
    await expect(card.getByRole("button", { name: "Open in EconPlanner" })).toBeVisible();
    await expect(card.locator("details")).toHaveCount(2);
    await expect(card.locator("details[open]")).toHaveCount(0);
    await card.getByText("Things to keep in mind", { exact: true }).click();
    await expect(card.getByText(advice, { exact: true })).toHaveCount(1);
    await expect(card.getByText(advice, { exact: true })).toBeVisible();
    await card.getByText("More about this plan", { exact: true }).click();
    await expect(card.getByText(note.items[0], { exact: true })).toBeVisible();
    expect(await card.locator("body").evaluate(body => body.scrollWidth <= innerWidth)).toBe(true);
    await expect(card.locator("body")).not.toContainText("ChatGPT");
    await expect(card.locator("body")).not.toContainText(data.stateToken);
    await card.getByRole("button", { name: "Open in EconPlanner" }).click();
    await expect.poll(() => page.evaluate(() => window.openedPlan)).toBe(data.openInEconPlannerUrl);
    const refused = await handlers.get("edit_plan")({ stateToken: data.stateToken, planId: data.plans[0].id,
      edit: { type: "add-extra", toTermId: "wrong-term", course: "ECO 222" } });
    expect(refused.structuredContent.accepted).toBe(false);
    await page.evaluate(result => document.querySelector("iframe").contentWindow.postMessage({ jsonrpc: "2.0",
      method: "ui/notifications/tool-result", params: result }, "*"), refused);
    await expect(card.getByRole("status")).toHaveText(refused.structuredContent.message);
    await expect(card.getByRole("status")).toHaveText("That change could not be checked. Your plans are unchanged.");
    expect(refused.content[0].text).toMatch(/^That term ID is not/);
    await expect(card.locator("table")).toHaveCount(1);
    const restored = await handlers.get("edit_plan")({ stateToken: data.stateToken, planId: data.plans[0].id });
    expect(restored.structuredContent.plans).toEqual(data.plans);
    await page.evaluate(result => document.querySelector("iframe").contentWindow.postMessage({ jsonrpc: "2.0",
      method: "ui/notifications/tool-result", params: result }, "*"), restored);
    await expect(card.getByRole("status")).toHaveText("");
    const ordered = JSON.parse(JSON.stringify(generated));
    ordered.structuredContent.plans[0].advice.classesToFinishFirst = ["Only in the first plan.", "Shared by both plans."];
    ordered.structuredContent.plans[1].advice.classesToFinishFirst = ["Shared by both plans."];
    await page.evaluate(result => document.querySelector("iframe").contentWindow.postMessage({ jsonrpc: "2.0",
      method: "ui/notifications/tool-result", params: result }, "*"), ordered);
    const keep = card.locator("details").first();
    if (!(await keep.evaluate(element => element.open))) await card.getByText("Things to keep in mind", { exact: true }).click();
    const items = await keep.locator("p").allInnerTexts();
    const sharedAt = items.indexOf("Shared by both plans."), labelledAt = items.indexOf(`${data.plans[0].label}: Only in the first plan.`);
    expect(sharedAt).toBeGreaterThanOrEqual(0);
    expect(labelledAt).toBeGreaterThan(sharedAt);
    await expect(card.locator("table")).toHaveCount(1);
  } finally {
    if (previousOrigin === undefined) delete process.env.ECONPLANNER_PUBLIC_URL;
    else process.env.ECONPLANNER_PUBLIC_URL = previousOrigin;
  }
});

test("the built start form shares choices and builds plans in place", async ({ page, request }) => {
  const { registerPlannerTools } = await import("../../lib/planning/mcp-tools.js");
  const { PLAN_CARD_HTML } = await import("../../lib/planning/plan-card-html.js");
  const handlers = new Map();
  registerPlannerTools({ registerTool: (name, _definition, handler) => handlers.set(name, handler) }, {
    secret: process.env.ECONPLANNER_MCP_STATE_KEY,
    runPlanner: async input => { const response = await request.post("/api/majors/map", { data: await input.json() });
      return new Response(await response.body(), { status: response.status() }); },
    getPlannerFingerprint: async () => new Response(await (await request.get("/api/majors/map")).body())
  });
  const calls = [], replies = [];
  const previousOrigin = process.env.ECONPLANNER_PUBLIC_URL;
  process.env.ECONPLANNER_PUBLIC_URL = "https://econplanner.example";
  try {
    await page.exposeFunction("buildFromCard", async args => {
      calls.push(args);
      const reply = calls.length === 1 ? { isError: true, content: [{ type: "text", text: "Fictional planner refusal." }] }
        : await handlers.get("generate_plans")(args);
      replies.push(reply); return reply;
    });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.setContent('<iframe title="Start form" sandbox="allow-scripts" style="width:100%;height:1800px"></iframe>');
    await page.evaluate(({ html, result }) => {
      window.contexts = [];
      const frame = document.querySelector("iframe");
      window.addEventListener("message", async event => {
        if (event.source !== frame.contentWindow) return;
        const message = event.data, reply = result => frame.contentWindow.postMessage({ jsonrpc: "2.0", id: message.id, result }, "*");
        if (message.method === "ui/initialize") reply({ protocolVersion: message.params.protocolVersion,
          hostInfo: { name: "fictional-test", version: "1" }, hostCapabilities: { serverTools: {}, updateModelContext: {} },
          hostContext: { theme: "light", displayMode: "inline" } });
        if (message.method === "ui/notifications/initialized") frame.contentWindow.postMessage({ jsonrpc: "2.0",
          method: "ui/notifications/tool-result", params: result }, "*");
        if (message.method === "ui/update-model-context") { window.contexts.push(message.params);
          frame.contentWindow.postMessage({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Context unavailable" } }, "*"); }
        if (message.method === "tools/call") {
          window.toolCall = message.params;
          reply(await window.buildFromCard(message.params.arguments));
        }
      });
      frame.srcdoc = html;
    }, { html: PLAN_CARD_HTML, result: await handlers.get("open_planner")({}) });
    const card = page.frameLocator('iframe[title="Start form"]');
    await expect(card.getByRole("group", { name: /^ECO 213:/ })).not.toBeVisible();
    await card.getByText("More courses", { exact: true }).click();
    await card.getByRole("group", { name: /^ECO 213:/ }).getByLabel("Completed", { exact: true }).check();
    await card.getByLabel("None yet", { exact: true }).check();
    await expect(card.getByRole("group", { name: /^ECO 213:/ }).getByLabel("Completed", { exact: true })).not.toBeChecked();
    await card.getByRole("combobox", { name: "Year", exact: true }).selectOption("freshman");
    await card.getByRole("group", { name: /^ECO 113:/ }).getByLabel("Completed", { exact: true }).check();
    await card.getByRole("group", { name: /^MAT 113:/ }).getByLabel("Taking now", { exact: true }).check();
    await expect.poll(() => page.evaluate(() => window.contexts.at(-1)?.content[0].text)).toMatch(/Freshman[\s\S]*ECO 113: Completed[\s\S]*MAT 113: Taking now/);
    const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
    await card.getByRole("button", { name: "Build my plan" }).click();
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]).toEqual({ planningDate: today, standing: "freshman", courses: [
      { code: "ECO 113", status: "completed" }, { code: "MAT 113", status: "in_progress" }] });
    expect(await page.evaluate(() => window.toolCall.name)).toBe("generate_plans");
    await expect(card.getByRole("status")).toHaveText("Fictional planner refusal.");
    await card.getByRole("button", { name: "Build my plan" }).click();
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]).toEqual(calls[0]);
    await expect(card.locator("table")).toBeVisible({ timeout: 60000 });
    await expect.poll(() => page.evaluate(() => window.contexts.at(-1)?.content[0].text)).toMatch(/stateToken: [A-Za-z0-9_-]+\nPlan IDs: balanced/);
    expect(await page.evaluate(() => window.contexts.at(-1).content[0].text)).toBe(
      `${replies[1].content.filter(item => item.type === "text").map(item => item.text).join("\n")}\nstateToken: ${replies[1].structuredContent.stateToken}\nPlan IDs: ${replies[1].structuredContent.plans.map(plan => plan.id).join(", ")}`);
  } finally {
    if (previousOrigin === undefined) delete process.env.ECONPLANNER_PUBLIC_URL;
    else process.env.ECONPLANNER_PUBLIC_URL = previousOrigin;
  }
});
