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
  .course { border-left: 3px solid transparent; padding-left: 6px; margin: 6px 0; }
  .different { border-left-color: var(--accent); }
  .scroll { overflow-x: auto; }
  .small { font-size: smaller; font-weight: normal; }
  details { margin: 12px 0; font-size: 14px; overflow-wrap: anywhere; }
  summary { cursor: pointer; font-weight: bold; }
  caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`, document.head);
const heading = element("h2", "Your economics major plans", document.body);
const summary = element("p", "", document.body), button = element("button", "Open in EconPlanner", document.body);
const lifetime = element("p", "This link works for one hour. After that, ask for a new plan.", document.body);
lifetime.className = "small";
const message = element("p", "Building your plan…", document.body);
message.setAttribute("role", "status");
const content = element("div", undefined, document.body), footer = element("div", undefined, document.body);
content.className = "scroll"; footer.className = "small";
button.hidden = lifetime.hidden = summary.hidden = content.hidden = footer.hidden = true;
let url, drawn = false;
const noPlan = "No plan to show here. The message below explains why.";
function draw(data) {
  const plans = data?.plans || [];
  content.replaceChildren(); footer.replaceChildren(); summary.textContent = "";
  button.hidden = lifetime.hidden = summary.hidden = content.hidden = footer.hidden = true;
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
  let differences = false;
  const termList = new Map();
  for (const plan of plans) for (const term of plan.terms) if (!termList.has(term.id)) termList.set(term.id, term);
  for (const term of termList.values()) {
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
        const different = !courses.every(other => other.some(item => item.code === course.code));
        differences ||= different;
        const entry = element("div", undefined, cell); entry.className = "course" + (different ? " different" : "");
        element("strong", course.code, entry);
        if (course.extra) element("small", "Extra", entry);
        if (/\d/.test(course.code)) element("div", course.title, entry);
        else if (!definitions.has(course.code)) definitions.set(course.code, course.title);
      }
    }
  }
  const status = sameStatus ? plans[0].status : "";
  const explanation = plans.length > 1 && differences ? "A purple bar marks what is different." : "";
  summary.textContent = status && explanation ? `${status.replace(/\.$/, "")}. ${explanation}` : status || explanation;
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
const unavailable = () => { if (!drawn && message.textContent === "Building your plan…") {
  heading.textContent = "Your economics major plan"; message.textContent = noPlan; } };
app.ontoolresult = result => draw(result?.structuredContent);
app.ontoolcancelled = unavailable;
if (window.openai?.toolOutput) draw(window.openai.toolOutput);
app.connect().catch(unavailable);
