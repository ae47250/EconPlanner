import { App } from "@modelcontextprotocol/ext-apps";
const app = new App({ name: "econplanner-plan-card", version: "1.0.0" });
function element(tag, text, parent) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
}
element("style", `
  :root { color-scheme: light dark; font: 14px system-ui; --accent: light-dark(#4b2e83, #7c5cc4); }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px 10px; vertical-align: top;
    border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
  th[scope="col"] { min-width: 9em; }
  button { width: 100%; min-height: 44px; background: var(--accent); color: white;
    font: inherit; font-weight: bold; border: 0; border-radius: 8px; cursor: pointer; }
  form label { display: inline-block; padding: 8px; }
  form select { display: block; min-height: 44px; max-width: 100%; font: inherit; }
  form fieldset { min-width: 0; margin: 8px 0; }
  .course { width: min(100%, 17em); box-sizing: border-box; margin: 6px 0; padding: 7px 10px; border-radius: 6px;
    border: 1px solid light-dark(#808b9b, #8f9aab); background: light-dark(#f2f5f9, #262b33); }
  td + td, th[scope="col"] + th { border-left: 1px solid color-mix(in srgb, currentColor 30%, transparent); padding-left: 16px; }
  .scroll { overflow-x: auto; }
  .small { font-size: smaller; font-weight: normal; }
  details { margin: 12px 0; font-size: 14px; overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: bold; }
  .busy { font-size: 20px; font-weight: bold; color: white; background: #14665e; padding: 14px 16px; border-radius: 8px; }
  .busy::before { content: ""; display: inline-block; width: 14px; height: 14px; margin-right: 10px; vertical-align: -2px;
    border: 3px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .year th { border-top: 3px solid var(--accent); padding-top: 12px; font-size: 16px; }
  button.plain { background: none; color: var(--accent); border: 2px solid var(--accent); margin-top: 8px; }
  caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`, document.head);
const heading = element("h2", "Your economics major plans", document.body);
const summary = element("p", "", document.body), button = element("button", "Open in EconPlanner", document.body);
const lifetime = element("p", "This link works for one hour. After that, ask for a new plan.", document.body);
lifetime.className = "small";
const change = element("button", "Change my year or courses", document.body); change.className = "plain"; change.hidden = true;
const message = element("p", "Building your plan…", document.body);
message.setAttribute("role", "status");
const busy = () => { message.className = message.textContent === "Building your plan…" ? "busy" : ""; };
if (globalThis.MutationObserver) new MutationObserver(busy).observe(message, { childList: true, characterData: true, subtree: true });
busy();
const content = element("div", undefined, document.body), footer = element("div", undefined, document.body);
content.className = "scroll"; footer.className = "small";
button.hidden = lifetime.hidden = summary.hidden = content.hidden = footer.hidden = true;
let url, drawn = false, startData, entered;
const noPlan = "No plan to show here. The message below explains why.";
async function shareContext(text) {
  try { await app.updateModelContext({ content: [{ type: "text", text }] }); } catch { /* The form works without host context. */ }
}
function drawStart(data, earlier) {
  heading.textContent = "Build your Economics major plan";
  button.hidden = lifetime.hidden = summary.hidden = footer.hidden = change.hidden = true;
  content.hidden = false; content.replaceChildren(); footer.replaceChildren(); message.textContent = "";
  const form = element("form", undefined, content), choices = new Map();
  const select = (label, items, blank) => {
    const wrapper = element("label", label, form), input = element("select", undefined, wrapper);
    element("option", blank, input).value = "";
    for (const item of items) element("option", item.label, input).value = item.value;
    return input;
  };
  const standing = select("Year", data.standing, "Choose your year"); standing.required = true;
  const catalog = select("Catalogue year (optional)", data.catalogYears, "EconPlanner's default catalogue");
  element("p", "Choose Completed or Taking now for courses you have taken.", form);
  const noneLabel = element("label", undefined, form), none = element("input", undefined, noneLabel);
  none.type = "checkbox"; element("span", "None yet", noneLabel);
  const first = element("div", undefined, form), more = element("details", undefined, form);
  element("summary", "More courses", more);
  const inputs = [];
  let section;
  for (const course of data.courses) {
    if (!course.first && course.section && course.section !== section) element("h3", section = course.section, more);
    const group = element("fieldset", undefined, course.first ? first : more);
    element("legend", `${course.code}: ${course.title}`, group);
    for (const [value, label] of [["completed", "Completed"], ["in_progress", "Taking now"]]) {
      const wrapper = element("label", undefined, group), input = element("input", undefined, wrapper);
      input.type = "checkbox"; input.value = value; input.dataset.code = course.code;
      element("span", label, wrapper); inputs.push(input);
      input.onchange = () => {
        if (input.checked) { choices.set(course.code, value); none.checked = false; }
        else choices.delete(course.code);
        for (const peer of inputs.filter(item => item.dataset.code === course.code)) peer.checked = choices.get(course.code) === peer.value;
      };
    }
  }
  // Shown again after a plan: the earlier answers are filled in. An entry the student leaves alone keeps what came with it (AP or transfer credit).
  const shown = course => course.status === "in_progress" ? "in_progress" : "completed", kept = new Map((earlier?.courses || []).map(course => [course.code, course]));
  if (earlier) {
    standing.value = earlier.standing || ""; catalog.value = earlier.catalogYear || "";
    for (const course of kept.values()) choices.set(course.code, shown(course));
    for (const input of inputs) input.checked = choices.get(input.dataset.code) === input.value;
    none.checked = !choices.size;
    element("p", "This builds a new plan from these answers. For study abroad or early graduation, ask the chat again afterwards.", form).className = "small";
  }
  const courses = () => [...choices].map(([code, status]) => kept.has(code) && shown(kept.get(code)) === status ? kept.get(code) : { code, status });
  none.onchange = () => { if (none.checked) { choices.clear(); for (const input of inputs) input.checked = false; } };
  form.onchange = () => { void shareContext([
    `Year: ${standing.selectedOptions[0].textContent}.`, `Catalogue year: ${catalog.selectedOptions[0].textContent}.`,
    ...courses().map(course => `${course.code}: ${course.status === "completed" ? "Completed" : "Taking now"}.`),
    none.checked ? "None yet." : ""
  ].filter(Boolean).join("\n")); };
  const submit = element("button", "Build my plan", form); submit.type = "button";
  submit.onclick = async () => {
    if (!form.reportValidity()) return;
    submit.disabled = true; submit.className = "busy"; message.textContent = ""; submit.textContent = "Building your plan…";
    try {
      const today = new Date(), planningDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const reply = await app.callServerTool({ name: "generate_plans", arguments: { planningDate,
        standing: standing.value, ...(catalog.value ? { catalogYear: catalog.value } : {}), courses: courses() } });
      const text = (reply.content || []).filter(item => item.type === "text").map(item => item.text).join("\n");
      if (reply.isError) { message.textContent = text || reply.structuredContent?.message; return; }
      draw(reply.structuredContent);
      if (reply.structuredContent?.stateToken) void shareContext(`${text}\nstateToken: ${reply.structuredContent.stateToken}\nPlan IDs: ${(reply.structuredContent.plans || []).map(plan => plan.id).join(", ")}`);
    } catch (error) { message.textContent = error.message; }
    finally { submit.disabled = false; submit.className = ""; submit.textContent = "Build my plan"; }
  };
}
function draw(data) {
  if (data?.view === "start-form") { startData = data; drawStart(data); return; }
  const plans = data?.plans || [];
  content.replaceChildren(); footer.replaceChildren(); summary.textContent = "";
  button.hidden = lifetime.hidden = summary.hidden = content.hidden = footer.hidden = true;
  entered = data?.entered || entered; change.hidden = !entered;
  if (!plans.length || !data.openInEconPlannerUrl) {
    heading.textContent = "Your economics major plan"; message.textContent = data?.message?.trim() ? "No plan to show here." : noPlan;
    if (data?.message?.trim()) element("span", data.message, message).style.display = "block";
    return;
  }
  url = data.openInEconPlannerUrl; drawn = true; message.textContent = data.accepted === false ? data.message : "";
  button.hidden = lifetime.hidden = content.hidden = footer.hidden = false;
  heading.textContent = plans.length === 1 ? "Your economics major plan" : "Your economics major plans";
  const sameStatus = plans.every(plan => plan.status === plans[0].status), definitions = new Map();
  const sharedNote = sameStatus && plans.every(plan => (plan.statusNote || "") === (plans[0].statusNote || ""));
  const table = element("table", undefined, content);
  element("caption", "Economics major plans by term", table);
  const names = element("tr", undefined, element("thead", undefined, table));
  for (const plan of plans) {
    const cell = element("th", undefined, names); cell.scope = "col";
    element("div", plan.label, cell);
    if (!sameStatus) element("div", plan.status, cell).className = "small";
    if (!sharedNote && plan.statusNote?.trim()) element("div", plan.statusNote, cell).className = "small";
  }
  const body = element("tbody", undefined, table);
  const termList = new Map();
  for (const plan of plans) for (const term of plan.terms) if (!termList.has(term.id)) termList.set(term.id, term);
  let year;
  for (const term of termList.values()) {
    if (term.academicYear && term.academicYear !== year) {
      const yearRow = element("tr", undefined, body), cell = element("th", year = term.academicYear, yearRow);
      yearRow.className = "year"; cell.colSpan = plans.length; cell.scope = "rowgroup";
    }
    const terms = plans.map(plan => plan.terms.find(item => item.id === term.id));
    const courses = terms.map(item => item?.courses || []), all = courses.flat();
    const published = all.every(course => course.publicationStatus === "PUBLISHED_SCHEDULE");
    const band = element("th", undefined, element("tr", undefined, body)); band.scope = "row"; band.colSpan = plans.length;
    element("strong", term.label, band);
    const schedule = all.length ? (published ? " · on the schedule" : " · tentative") : "";
    element("span", schedule + (terms.some(item => item?.studyAbroad) ? " · study abroad term" : ""), band);
    const row = element("tr", undefined, body);
    if (!all.length) { element("td", "No economics course", row).colSpan = plans.length; continue; }
    for (const list of courses) {
      const cell = element("td", list.length ? undefined : "No economics course", row);
      for (const course of list) {
        const entry = element("div", undefined, cell); entry.className = "course";
        element("strong", course.code, entry);
        if (course.extra) element("small", "Extra", entry);
        if (/\d/.test(course.code)) element("div", course.title, entry);
        else if (!definitions.has(course.code)) definitions.set(course.code, course.title);
      }
    }
  }
  summary.textContent = sameStatus ? plans[0].status : "";
  if (sharedNote && plans[0].statusNote?.trim()) {
    const note = element("span", plans[0].statusNote, summary); note.className = "small"; note.style.display = "block";
  }
  summary.hidden = !summary.textContent;
  const shared = select => {
    const sentences = new Map();
    plans.forEach((plan, index) => { for (const text of select(plan).filter(text => text?.trim())) {
      if (!sentences.has(text)) sentences.set(text, new Set());
      sentences.get(text).add(index);
    } });
    const entries = [...sentences], all = ([, indices]) => indices.size === plans.length;
    return [...entries.filter(all).map(([text]) => text), ...entries.filter(entry => !all(entry))
      .map(([text, indices]) => `${[...indices].map(index => plans[index].label).join(", ")}: ${text}`)];
  };
  const disclosure = (title, groups) => {
    if (!groups.some(([, lines]) => lines.length)) return;
    const details = element("details", undefined, footer); element("summary", title, details);
    for (const [heading, lines] of groups) if (lines.length) {
      if (heading) element("h3", heading, details);
      for (const line of lines) element("p", line, details);
    }
  };
  if (data.studentAdvisorContext?.length) {
    element("h3", "Ask your advisor", footer);
    for (const line of new Set(data.studentAdvisorContext)) element("p", line, footer);
  }
  disclosure("Things to keep in mind", [["", shared(plan => [plan.advice?.note])],
    ...[["Classes to finish first", "classesToFinishFirst"], ["Before you register", "beforeYouRegister"],
      ["Check with your advisor", "checkWithYourAdvisor"]].map(([title, key]) => [title, shared(plan => plan.advice?.[key] || [])])]);
  disclosure("More about this plan", [...new Set(plans.flatMap(plan => (plan.notes || []).map(note => note.title)))].map(title =>
    [title, shared(plan => (plan.notes || []).filter(note => note.title === title)
      .flatMap(note => [note.description, ...(note.items || []), note.caveat]))]));
  for (const [code, title] of definitions) element("div", `${code}: ${title}`, footer);
  element("p", data.planningGuide, footer);
  element("p", plans.length === 1 ? "Open it to print or save a PDF." : "See your plans side by side, print them, or save a PDF.", footer);
}
button.onclick = async () => {
  try {
    if ((await app.openLink({ url })).isError) throw Error();
    message.textContent = "";
  } catch { message.textContent = "EconPlanner didn't open. Tap the button again."; }
};
change.onclick = async () => {
  try {
    startData ||= (await app.callServerTool({ name: "open_planner", arguments: {} })).structuredContent;
    if (startData?.view !== "start-form") throw Error();
    drawStart(startData, entered);
  } catch { startData = undefined; message.textContent = "The form didn't open. Tap Change my year or courses again."; }
};
const unavailable = () => { if (!drawn && message.textContent === "Building your plan…") {
  heading.textContent = "Your economics major plan"; message.textContent = noPlan; } };
app.ontoolresult = result => draw(result?.structuredContent);
app.ontoolcancelled = unavailable;
if (window.openai?.toolOutput) draw(window.openai.toolOutput);
app.connect().catch(unavailable);
