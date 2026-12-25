// Validates src/data/moonBaseData.json — the file a data refresh edits.
// Nothing here is tied to a particular asset count or date: add, remove or re-date entries freely.
//
//   npm run validate-data            validate the real data file
//   node scripts/validate-data.mjs path/to/file.json

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MODELS = new Set([
  'starship-hls',
  'blue-moon-mk2',
  'blue-moon-mk1',
  'griffin-flip',
  'im4-drill',
  'ltv',
  'moonfall',
  'comms',
  'solar-rtg',
  'reactor',
  'habitat',
  'cruiser',
]);

/** Primary sources every build must cite. */
const REQUIRED_SOURCES = [
  'https://www.nasa.gov/moonbase-phases/',
  'https://www.nasa.gov/moon-base-frequently-asked-questions/',
  'https://www.nasa.gov/missions/artemis/nasa-partners-accelerate-lander-development-for-2028-moon-missions/',
  'https://www.nasa.gov/reference/commercial-lunar-payload-services/',
];

/** NASA, and the agencies and the maker that build hardware for it and publish their own dates. */
const OFFICIAL_URL = /^https:\/\/([a-z0-9-]+\.)*(nasa\.gov|esa\.int|asi\.it|jaxa\.jp|global\.toyota)\//;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_OR_DAY = /^\d{4}-\d{2}(-\d{2})?$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** True for a real calendar date in "YYYY-MM" or "YYYY-MM-DD" form. */
function validDate(s) {
  if (typeof s !== 'string' || !MONTH_OR_DAY.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12) return false;
  if (d === undefined) return true;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validate(data) {
  const errors = [];
  const need = (cond, msg) => {
    if (!cond) errors.push(msg);
  };
  const arr = (v) => (Array.isArray(v) ? v : []);
  const isTodo = (v) => typeof v === 'string' && /^TODO\b/i.test(v);

  // --- Top level ---
  need(isNum(data.$schemaVersion), '$schemaVersion must be a number');
  need(DAY.test(data.lastUpdated ?? '') && validDate(data.lastUpdated), 'lastUpdated must be a real date in YYYY-MM-DD form');
  // A day of slack, because it may already be tomorrow where the refresh was written.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  need(!(data.lastUpdated > tomorrow), `lastUpdated ${data.lastUpdated} is in the future`);
  need(isStr(data.meta?.title) && isStr(data.meta?.subtitle) && isStr(data.meta?.disclaimer), 'meta.title, meta.subtitle and meta.disclaimer are required');

  const range = data.timelineRange ?? {};
  need(isNum(range.start) && isNum(range.end) && range.start < range.end, 'timelineRange.start must be less than timelineRange.end');
  const inRange = (y) => isNum(y) && y >= range.start && y <= range.end;

  // --- Sources ---
  const checkSource = (s, where) => {
    need(isStr(s?.label) && !isTodo(s.label), `${where}: source label is required`);
    need(isStr(s?.url) && OFFICIAL_URL.test(s.url), `${where}: source is not an official NASA or partner URL: ${s?.url}`);
  };
  arr(data.meta?.primarySources).forEach((s, i) => checkSource(s, `meta.primarySources[${i}]`));
  for (const required of REQUIRED_SOURCES) {
    need(
      arr(data.meta?.primarySources).some((s) => s.url === required),
      `missing primary source ${required}`,
    );
  }

  // --- Phases, categories, statuses ---
  const phases = arr(data.phases);
  need(phases.length > 0, 'at least one phase is required');
  const phaseIds = new Set();
  phases.forEach((p, i) => {
    need(Number.isInteger(p.id) && !phaseIds.has(p.id), `phases[${i}]: id must be a unique integer`);
    phaseIds.add(p.id);
    need(isStr(p.name) && isStr(p.title) && isStr(p.description), `phase ${p.id}: name, title and description are required`);
    need(HEX.test(p.color ?? ''), `phase ${p.id}: color must be a #rrggbb hex value`);
    need(isNum(p.startYear) && isNum(p.endYear) && p.startYear < p.endYear, `phase ${p.id}: startYear must be less than endYear`);
    if (i > 0) need(p.startYear === phases[i - 1].endYear, `phase ${p.id}: must start where the previous phase ends`);
  });
  if (phases.length && isNum(range.start)) {
    need(phases[0].startYear === range.start, 'the first phase must start at timelineRange.start');
    need(phases[phases.length - 1].endYear === range.end, 'the last phase must end at timelineRange.end');
  }

  const cats = new Set();
  arr(data.categories).forEach((c, i) => {
    need(isStr(c.id) && isStr(c.label) && !cats.has(c.id), `categories[${i}]: unique id and a label are required`);
    cats.add(c.id);
  });
  need(cats.size > 0, 'at least one category is required');

  const statuses = new Set();
  arr(data.statuses).forEach((s, i) => {
    need(isStr(s.id) && isStr(s.label) && !statuses.has(s.id), `statuses[${i}]: unique id and a label are required`);
    need(HEX.test(s.color ?? ''), `status ${s.id}: color must be a #rrggbb hex value`);
    statuses.add(s.id);
  });
  need(statuses.size > 0, 'at least one status is required');

  // --- Environment and terrain ---
  const env = data.environment ?? {};
  for (const k of ['sunAzimuthDeg', 'sunElevationDeg', 'earthAzimuthDeg', 'earthElevationDeg']) {
    need(isNum(env[k]), `environment.${k} must be a number`);
  }
  need(isNum(env.sunElevationDeg) && env.sunElevationDeg > 0 && env.sunElevationDeg < 90, 'environment.sunElevationDeg must be between 0 and 90');

  const terrain = data.terrain ?? {};
  need(isNum(terrain.size) && terrain.size > 0, 'terrain.size must be a positive number');
  need(isNum(terrain.seed), 'terrain.seed must be a number');
  const half = terrain.size / 2;
  const inBounds = (p) => isNum(p?.x) && isNum(p?.z) && Math.abs(p.x) <= half && Math.abs(p.z) <= half;
  const featureIds = new Set();
  arr(terrain.features).forEach((f, i) => {
    need(isStr(f.id) && !featureIds.has(f.id), `terrain.features[${i}]: unique id is required`);
    featureIds.add(f.id);
    need(isStr(f.name), `feature ${f.id}: name is required`);
    need(inBounds(f), `feature ${f.id}: position is outside the terrain bounds (±${half})`);
    need(f.label === undefined || inBounds(f.label), `feature ${f.id}: label position is outside the terrain bounds`);
    if (f.type === 'crater') need(isNum(f.radius) && f.radius > 0 && isNum(f.depth) && isNum(f.rimHeight), `feature ${f.id}: crater needs radius, depth and rimHeight`);
    else if (f.type === 'ridge') need(isNum(f.x2) && isNum(f.z2) && isNum(f.width) && f.width > 0 && isNum(f.height), `feature ${f.id}: ridge needs x2, z2, width and height`);
    else if (f.type === 'mesa') need(isNum(f.radius) && f.radius > 0 && isNum(f.height), `feature ${f.id}: mesa needs radius and height`);
    else need(false, `feature ${f.id}: unknown type "${f.type}"`);
  });

  // --- Camera views ---
  const viewIds = new Set();
  need(arr(data.views).length > 0, 'at least one camera view is required');
  arr(data.views).forEach((v, i) => {
    need(isStr(v.id) && !viewIds.has(v.id), `views[${i}]: unique id is required`);
    viewIds.add(v.id);
    need(isStr(v.label), `view ${v.id}: label is required`);
    need(v.short === undefined || (isStr(v.short) && v.short.length <= 10), `view ${v.id}: short must be a name of up to 10 characters`);
    for (const [name, pose] of [[v.id, v], ...(v.portrait === undefined ? [] : [[`${v.id} (portrait)`, v.portrait]])]) {
      need(inBounds(pose.target), `view ${name}: target is outside the terrain bounds`);
      need(isNum(pose.distance) && pose.distance > 0 && isNum(pose.azimuthDeg), `view ${name}: distance and azimuthDeg are required`);
      need(isNum(pose.elevationDeg) && pose.elevationDeg >= 4 && pose.elevationDeg <= 86, `view ${name}: elevationDeg must be between 4 and 86`);
    }
  });

  /** True when a "YYYY-MM" or "YYYY-MM-DD" date is later than the refresh that published it. */
  const isAfterRefresh = (date) => validDate(date) && validDate(data.lastUpdated) && date > data.lastUpdated.slice(0, date.length);

  // --- Assets ---
  const assets = arr(data.assets);
  need(assets.length > 0, 'at least one asset is required');
  const ids = new Set();
  assets.forEach((a, i) => {
    const who = a.id ?? `assets[${i}]`;
    need(isStr(a.id) && SLUG.test(a.id), `${who}: id must be a lowercase slug`);
    need(!ids.has(a.id), `duplicate asset id ${a.id}`);
    // Selection and addresses share the ids of both.
    need(!featureIds.has(a.id), `${who}: a terrain feature has the same id`);
    ids.add(a.id);
    need(isStr(a.name) && isStr(a.shortName), `${who}: name and shortName are required`);
    need(MODELS.has(a.model), `${who} has unknown model ${a.model}`);
    need(statuses.has(a.status), `${who} has unknown status ${a.status}`);
    need(cats.has(a.category), `${who} has unknown category ${a.category}`);
    need(arr(a.phases).length > 0 && arr(a.phases).every((p) => phaseIds.has(p)), `${who}: phases must list known phase ids`);
    need(arr(a.contractors).length > 0 && arr(a.contractors).every(isStr), `${who}: at least one contractor is required`);
    need(isStr(a.targetTimeframe) && isStr(a.site) && isStr(a.description), `${who}: targetTimeframe, site and description are required`);
    need(inRange(a.arrivalYear), `${who}: arrivalYear must be a number inside the timeline range`);
    need(inBounds(a.position), `${who}: position is outside the terrain bounds (±${half})`);
    need(isNum(a.rotationDeg), `${who}: rotationDeg must be a number`);
    need(isNum(a.labelHeight) && a.labelHeight > 0, `${who}: labelHeight must be positive`);
    need(isNum(a.focusDistance) && a.focusDistance > 0, `${who}: focusDistance must be positive`);
    need(validDate(a.latestUpdate?.date), `${who}: latestUpdate.date must be YYYY-MM or YYYY-MM-DD`);
    need(isStr(a.latestUpdate?.text), `${who}: latestUpdate.text is required`);
    need(!isAfterRefresh(a.latestUpdate?.date), `${who}: latestUpdate.date ${a.latestUpdate?.date} is after lastUpdated ${data.lastUpdated}`);
    need(arr(a.specs).length > 0 && arr(a.specs).every((s) => isStr(s.label) && isStr(s.value)), `${who}: specs need a label and a value`);
    need(arr(a.sources).length > 0, `${who} missing sources`);
    arr(a.sources).forEach((s) => checkSource(s, who));
  });

  // --- Timeline milestones ---
  const timeline = arr(data.timeline);
  timeline.forEach((m, i) => {
    need(inRange(m.year), `timeline[${i}] (${m.label}): year is outside the timeline range`);
    need(isStr(m.label) && isStr(m.detail), `timeline[${i}]: label and detail are required`);
    if (m.assetId !== undefined) need(ids.has(m.assetId), `timeline[${i}] (${m.label}) references missing asset ${m.assetId}`);
    const arrival = m.assetId === undefined ? undefined : assets.find((a) => a.id === m.assetId)?.arrivalYear;
    need(arrival === undefined || arrival === m.year, `timeline[${i}] (${m.label}): year ${m.year} differs from the arrivalYear ${arrival} of ${m.assetId}`);
    if (i > 0) need(m.year >= timeline[i - 1].year, `timeline[${i}] (${m.label}) is out of order: milestones must be sorted by year`);
  });

  // --- Updates ---
  const updates = arr(data.updates);
  need(updates.length > 0, 'at least one update is required');
  const updateIds = new Set();
  updates.forEach((u, i) => {
    const who = `update ${u.id ?? `#${i}`}`;
    need(isStr(u.id) && SLUG.test(u.id), `${who}: id must be a lowercase slug`);
    need(!updateIds.has(u.id), `duplicate update id ${u.id}`);
    updateIds.add(u.id);
    need(validDate(u.date), `${who}: date must be YYYY-MM or YYYY-MM-DD`);
    need(isStr(u.title) && isStr(u.summary), `${who}: title and summary are required`);
    need(![u.title, u.summary, ...arr(u.changes)].some(isTodo), `${who}: replace the TODO placeholder text from the scaffold`);
    need(cats.has(u.category), `${who} has unknown category ${u.category}`);
    need(Array.isArray(u.assetIds), `${who}: assetIds must be an array (it may be empty)`);
    for (const id of arr(u.assetIds)) need(ids.has(id), `${who} references missing asset ${id}`);
    checkSource(u.source, who);
    if (u.changes !== undefined) need(Array.isArray(u.changes) && u.changes.every(isStr), `${who}: changes must be an array of strings`);
    if (validDate(u.date)) {
      need(!isAfterRefresh(u.date), `${who}: date ${u.date} is after lastUpdated ${data.lastUpdated}`);
      const prev = updates[i - 1];
      if (prev && validDate(prev.date)) {
        // Newest first. Month-only dates are compared by month; two full dates in a month by day.
        const a = prev.date.slice(0, 7);
        const b = u.date.slice(0, 7);
        const ordered = a > b || (a === b && (prev.date.length < 10 || u.date.length < 10 || prev.date >= u.date));
        need(ordered, `${who} is out of order: updates must be newest first (${prev.date} is listed before ${u.date})`);
      }
    }
  });

  return errors;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const file = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL('../src/data/moonBaseData.json', import.meta.url);
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`moonBaseData.json is not valid JSON: ${err.message}`);
    process.exit(1);
  }
  const errors = validate(data);
  if (errors.length) {
    console.error(errors.map((e) => `  ✗ ${e}`).join('\n'));
    console.error(`\n${errors.length} problem${errors.length === 1 ? '' : 's'} found in moonBaseData.json`);
    process.exit(1);
  }
  console.log(
    `moonBaseData.json ok · ${data.assets.length} assets · ${data.timeline.length} milestones · ${data.updates.length} updates · lastUpdated ${data.lastUpdated}`,
  );
}
