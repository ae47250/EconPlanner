import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { canonicalJson } from "../lib/policy/canonical-json.js";
import { sourceEvidenceSha256 } from "../lib/source-evidence-hash.js";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_PATH = "policy/calendars/hanover-undergraduate.json";
const PROVENANCE_PATH = "policy/provenance/academic-calendar.1.json";
const OUTPUT_PATH = "data/normalized/academic-calendars.json";
const MANIFEST_PATH = "data/manifests/source-manifest.json";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CANONICAL_TERMS = new Set(["FALL", "WINTER", "MAY"]);

function fail(message) {
  throw new Error(`Academic-calendar compilation failed: ${message}`);
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(REPOSITORY_ROOT, relativePath), "utf8"));
}

function validate(source, provenance) {
  if (source.calendarVersion !== "hanover-undergraduate-calendar.1"
    || source.status !== "OFFICIAL_HANOVER_SOURCE"
    || source.source !== "https://www.hanover.edu/academics/calendar/") {
    fail("the canonical official-calendar identity is incomplete");
  }
  if (provenance.calendarVersion !== source.calendarVersion
    || !provenance.sources?.some(item => (
      item.sourceId === "HANOVER-UNDERGRADUATE-ACADEMIC-CALENDAR-2026-08-10"
      && item.authorityBoundary === "UNDERGRADUATE_TERM_BOUNDARIES_AND_INITIAL_DROP_ADD_DATES_ONLY"
    ))) {
    fail("official academic-calendar provenance is incomplete");
  }
  const sourcesById = new Map(provenance.sources.map(item => [item.sourceId, item]));
  const realDate = value => DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  const statusOk = item => item.status === undefined || (item.status === "TENTATIVE" && Boolean(item.basis));
  for (const [year, item] of Object.entries(source.academicYears || {})) {
    if (!statusOk(item) || [item.fallTermStart, item.springTermEnd].some(value => value !== undefined && !realDate(value))) fail(`invalid academic year: ${year}`);
  }
  for (const window of source.summerClarificationWindows || []) {
    if (!statusOk(window) || !realDate(window.start) || !realDate(window.end) || window.start > window.end) fail(`invalid summer window: ${JSON.stringify(window)}`);
  }
  if (!source.initialDropAddWindows?.length) fail("no initial drop/add windows");
  const identities = new Set();
  for (const window of source.initialDropAddWindows) {
    const recorded = sourcesById.get(String(window.sourceRef || "").split("#")[0]);
    if (!/^\d{4}-\d{4}$/.test(window.academicYear)
      || !CANONICAL_TERMS.has(window.canonicalTerm)
      || !window.displayTerm
      || !realDate(window.start)
      || !realDate(window.end)
      || window.start > window.end
      || !recorded
      || !statusOk(window)
      || (window.status === "TENTATIVE") !== (recorded.sourceType === "OWNER_TENTATIVE_DATES")) {
      fail(`invalid initial drop/add window: ${JSON.stringify(window)}`);
    }
    const identity = `${window.academicYear}:${window.canonicalTerm}`;
    if (identities.has(identity)) fail(`duplicate initial drop/add window: ${identity}`);
    identities.add(identity);
  }
  for (const year of new Set([...identities].map(identity => identity.split(":")[0]))) {
    if (!["FALL", "WINTER", "MAY"].every(term => identities.has(`${year}:${term}`))) fail(`${year} needs Fall, Winter and May drop/add windows`);
  }
}

export async function compileAcademicCalendar() {
  const source = await readJson(SOURCE_PATH);
  const provenance = await readJson(PROVENANCE_PATH);
  validate(source, provenance);
  const recordFor = window => provenance.sources.find(item => item.sourceId === window.sourceRef.split("#")[0]);
  const normalized = {
    calendarVersion: source.calendarVersion,
    source: source.source,
    retrievedOn: source.retrievedOn,
    approvalStatus: source.status,
    academicYears: source.academicYears,
    summerClarificationWindows: source.summerClarificationWindows,
    initialDropAddWindows: source.initialDropAddWindows.map(window => ({
      ...window,
      source: recordFor(window).url,
      retrievedOn: recordFor(window).retrievedOn
    }))
  };
  const normalizedBytes = canonicalJson(normalized);
  await writeFile(path.join(REPOSITORY_ROOT, OUTPUT_PATH), normalizedBytes, "utf8");

  const manifest = await readJson(MANIFEST_PATH);
  const entry = manifest.entries?.find(item => item.role === "academic_calendar");
  if (!entry) fail("source manifest has no academic_calendar entry");
  Object.assign(entry, {
    source: source.source,
    academicYear: "2025-2026 through 2028-2029 (2028-2029 and Winter 2028 drop/add tentative)",
    retrievedOn: source.retrievedOn,
    approvalStatus: source.status,
    path: OUTPUT_PATH,
    sha256: sourceEvidenceSha256(normalizedBytes, OUTPUT_PATH)
  });
  await writeFile(path.join(REPOSITORY_ROOT, MANIFEST_PATH), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { normalized, sha256: entry.sha256 };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await compileAcademicCalendar();
  process.stdout.write(`${result.normalized.calendarVersion} sha256:${result.sha256}\n`);
}
