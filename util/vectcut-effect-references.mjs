#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { downloadMp4 } from './vectcut-media-references.mjs';

const API = 'https://open.vectcut.com/cut_jianying';
const LIMITS = { scene: 100, character: 50, transition: 100 };
const CANVAS = { width: 720, height: 1280 };
const RENDER = { resolution: '720P', framerate: '30' };
const CLIP = 3;
const TRANSITION = 0.8;
const SUBMIT_GAP_MS = 20_100;
const ACTIVE = new Set(['PENDING', 'QUEUED', 'STARTED', 'RUNNING', 'PROCESSING', 'UPLOADING', 'DOWNLOADING', 'EXPORTING', 'RETRY']);
const TERMINAL = new Set(['FAILURE', 'FAILED', 'CANCELED', 'CANCELLED', 'REVOKED']);

const HELP = `VectCut effect reference reels (Node 20.10+)

  prepare --selection FILE --directory DIR --video-url URL [--image-url URL] [--video-source-seconds SEC]
  submit  --directory DIR --group scene|character|transition --confirm-one-render
  resume  --directory DIR --group scene|character|transition

Prepare is offline. Use a new/empty directory and JSON with ordered arrays of
exact official names: {"scene":[],"character":[],"transition":[]}. Select at
least one name; empty groups are omitted. Caps: 100/50/100 names, 300/150/303s.
Use direct public HTTP(S) URLs, not private links. The muted video must be at
least 3s; optional full source seconds are for validation only. Transitions need a
second, distinct image URL. URLs are stored in plan.json but never probed.
Review plan.json before paying. Each approved submit edits one new 720x1280
draft and attempts ONE 720P/30fps render; it does not poll. Resume polls only
the known task for up to 15 minutes and downloads into a new private folder.
Only VECTCUT_API_KEY from the environment is used, and only for API requests.
Keep state.json. Never replay a partial, blocked or in-flight submission; reconcile
it manually. Don't run concurrent submits on the same account. Remove a stale
.run-lock only after verifying that the previous process exited.
`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const json = value => `${JSON.stringify(value, null, 2)}\n`;
const planHash = plan => createHash('sha256').update(json(plan)).digest('hex');
const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);

// Syntax only: prepare never resolves hostnames or fetches the sample media.
function publicUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { /* use a redacted error */ }
  const host = url?.hostname.replace(/\.$/, '').replace(/^\[|\]$/g, '');
  assert(typeof value === 'string' && /^https?:\/\//i.test(value) && !/[\s#\\]/.test(value) && url &&
    !url.username && !url.password && !isIP(host) && host.includes('.') &&
    host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part)) &&
    !/(^|\.)(localhost|local|internal|localdomain|invalid|test|onion|home\.arpa)$/.test(host),
  `${label} must be a public HTTP(S) URL with a DNS hostname and no credentials or fragment.`);
  return url.href;
}

function checkSelection(selection) {
  assert(selection && isDeepStrictEqual(Object.keys(selection).sort(), Object.keys(LIMITS).sort()),
    'Selection must contain exactly scene, character and transition arrays.');
  const catalog = kind => JSON.parse(readFileSync(new URL(`../src/main/mcpServers/video-${kind}/official-catalog.json`, import.meta.url), 'utf8'));
  const effects = catalog('effects');
  const transitions = catalog('transitions').filter(entry => entry.cloud_render_supported === true).map(entry => entry.name);
  for (const [group, limit] of Object.entries(LIMITS)) {
    const names = selection[group];
    assert(Array.isArray(names) && names.length <= limit, `${group} must be an array of at most ${limit} names.`);
    assert(new Set(names).size === names.length, `Duplicate ${group} name.`);
    const allowed = new Set(group === 'transition' ? transitions : effects[group]);
    for (const [i, name] of names.entries()) {
      assert(typeof name === 'string' && allowed.has(name), `Unknown or unsupported ${group} name at index ${i}.`);
    }
  }
  assert(Object.values(selection).some(names => names.length), 'Select at least one name.');
}

// The alternate side is for explicit offline comparisons only. The CLI always
// prepares and revalidates an outgoing plan before sending any mutation.
export function buildPlan(selection, { videoUrl, imageUrl, videoSourceSeconds, transitionSide = 'outgoing' } = {}) {
  checkSelection(selection);
  videoUrl = publicUrl(videoUrl, '--video-url');
  imageUrl = imageUrl == null ? null : publicUrl(imageUrl, '--image-url');
  assert(!selection.transition.length || (imageUrl && imageUrl !== videoUrl), 'Transitions require a distinct --image-url.');
  assert(['outgoing', 'incoming'].includes(transitionSide), 'Invalid transition side.');
  const duration = videoSourceSeconds == null ? null : Number(videoSourceSeconds);
  assert(duration === null || (Number.isFinite(duration) && duration >= CLIP), '--video-source-seconds must be at least 3.');
  const groups = {};
  for (const group of Object.keys(LIMITS)) {
    const names = selection[group];
    if (!names.length) continue;
    const cuts = group === 'transition';
    const clips = names.length + (cuts ? 1 : 0);
    const edits = [];
    for (let i = 0; i < clips; i++) {
      const start = i * CLIP;
      // Images use timeline times. For video, trim the source natively; never
      // override the 3s slot with the full source length as a target duration.
      const image = cuts && i % 2 === 1;
      const media = image ? { image_url: imageUrl, start, end: start + CLIP } : {
        video_url: videoUrl, start: 0, end: CLIP, target_start: start, volume: 0,
      };
      const transition = cuts && names[transitionSide === 'outgoing' ? i : i - 1];
      edits.push({ action: image ? 'add_image' : 'add_video', body: {
        ...CANVAS, track_name: 'video_main', ...media,
        ...(transition ? { transition, transition_duration: TRANSITION } : {}),
      } });
    }
    if (!cuts) names.forEach((name, i) => {
      edits.push({ action: 'add_effect', body: {
        ...CANVAS, track_name: 'effect_main', effect_category: group, effect_type: name, start: i * CLIP, end: (i + 1) * CLIP,
      } });
    });
    groups[group] = { clips, seconds: clips * CLIP, edits };
  }
  return { version: 1, canvas: CANVAS, render: RENDER, selection,
    options: { videoUrl, imageUrl, videoSourceSeconds: duration, transitionSide }, groups };
}

async function readJson(path) {
  assert((await lstat(path)).isFile(), `Expected a regular file: ${path}`);
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new Error(`Cannot read JSON file: ${path}`); }
}

async function saveJson(path, value, replace = false) {
  const dir = dirname(path);
  const temp = join(dir, `.tmp-${randomUUID()}`);
  try {
    await writeFile(temp, json(value), { flag: 'wx', flush: true, mode: 0o600 });
    if (replace) await rename(temp, path);
    else await link(temp, path);
    if (process.platform !== 'win32') {
      const handle = await open(dir, 'r');
      try { await handle.sync(); } finally { await handle.close(); }
    }
  } finally { await rm(temp, { force: true }); }
}

function prepared() {
  return { stage: 'prepared', draft_id: null, task_id: null, task_status: null, edits_added: 0,
    mutation: null, progress: null, billing: null, cost: null, result_directory: null, last_error: null };
}

async function prepare(dir, values) {
  assert(values.selection && values['video-url'], 'prepare requires --selection FILE and --video-url URL.');
  const plan = buildPlan(await readJson(resolve(values.selection)), {
    videoUrl: values['video-url'], imageUrl: values['image-url'], videoSourceSeconds: values['video-source-seconds'],
  });
  const state = { version: 1, plan_hash: planHash(plan), last_submit_at: null, groups: {} };
  const groups = {};
  for (const [group, { clips, seconds, edits }] of Object.entries(plan.groups)) {
    state.groups[group] = prepared();
    groups[group] = { names: plan.selection[group].length, clips, seconds, edits: edits.length };
  }
  await saveJson(join(dir, 'plan.json'), plan);
  await saveJson(join(dir, 'state.json'), state);
  return { directory: dir, groups, max_renders: Object.keys(groups).length, canvas: CANVAS, render: RENDER };
}

function metric(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)) value = Number(value);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

// Billing is a task snapshot, not a per-poll charge. Keep zero and never estimate.
function updateMetrics(entry, { output, ...outer }) {
  const progress = metric(typeof output.progress === 'string' ? output.progress.replace(/%$/, '') : output.progress);
  if (progress !== null && progress <= 100) entry.progress = progress;
  for (const part of [output, outer]) {
    const billing = part.billing;
    const points = metric(billing?.total_consumed_points ?? part.total_consumed_points ?? billing?.points_consumed ??
      part.points_consumed ?? billing?.consume ?? part.consume ?? billing);
    if (points !== null) { entry.billing = { total_consumed_points: points, currency: 'points' }; break; }
  }
  entry.cost = metric(output.cost ?? outer.cost) ?? entry.cost;
}

function apiClient(fetchImpl) {
  const key = process.env.VECTCUT_API_KEY?.trim();
  assert(key && !/\s/.test(key), 'Set VECTCUT_API_KEY in the environment before contacting VectCut.');
  return async (action, body) => {
    assert(['create_draft', 'add_video', 'add_image', 'add_effect', 'generate_video', 'task_status'].includes(action), 'Unexpected VectCut action.');
    let response;
    try {
      response = await fetchImpl(`${API}/${action}`, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch { throw new Error(`${action}: transport error, timeout, or redirect refused.`); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`${action}: HTTP ${response.status}.`);
    }
    let data;
    try { data = await response.json(); } catch { throw new Error(`${action}: invalid JSON response.`); }
    const output = data?.output;
    assert(data?.success === true && output && typeof output === 'object' && !Array.isArray(output) &&
      (action === 'task_status' || output.success === undefined || output.success === true), `${action}: unsuccessful or incomplete response.`);
    assert(output.draft_id !== key && output.task_id !== key, `${action}: invalid identifier.`);
    return data;
  };
}

async function submit(group, reel, state, save, api, { now, wait, report }) {
  const entry = state.groups[group];
  async function mutate(action, body, confirm) {
    entry.mutation = { action, status: 'in_flight', ...(action.startsWith('add_') ? { index: entry.edits_added } : {}) };
    await save(); // Write-ahead: even a crash during the request must prevent a replay.
    try { confirm(await api(action, body)); }
    catch (error) {
      entry.stage = 'blocked';
      entry.mutation.status = 'unconfirmed';
      entry.last_error = error.message;
      await save();
      throw new Error(`${error.message} ${group} mutation unconfirmed; reconcile manually. Do not retry. See state.json.`);
    }
    entry.mutation = null;
    await save();
  }
  entry.stage = 'submitting';
  await mutate('create_draft', { ...CANVAS, name: `Effect references ${group} ${state.plan_hash.slice(0, 10)}` }, ({ output }) => {
    assert(isId(output.draft_id), 'create_draft: valid draft_id missing.');
    assert(!Object.values(state.groups).some(other => other.draft_id === output.draft_id),
      'create_draft: draft_id already belongs to another group.');
    entry.draft_id = output.draft_id;
  });
  for (const { action, body } of reel.edits) {
    await mutate(action, { draft_id: entry.draft_id, ...body }, ({ output }) => {
      assert(output.draft_id === entry.draft_id, `${action}: draft_id missing or mismatched.`);
      entry.edits_added++;
    });
    if (entry.edits_added % 10 === 0 || entry.edits_added === reel.edits.length) {
      report({ group, edits_added: entry.edits_added, edits_total: reel.edits.length });
    }
  }
  if (state.last_submit_at !== null) {
    const delay = SUBMIT_GAP_MS - (now() - state.last_submit_at);
    if (delay > 0) await wait(delay);
  }
  await mutate('generate_video', { draft_id: entry.draft_id, ...RENDER }, data => {
    const { task_id, draft_id } = data.output;
    assert(draft_id === undefined || draft_id === entry.draft_id, 'generate_video: mismatched draft_id.');
    assert(isId(task_id), 'generate_video: valid task_id missing.');
    assert(!Object.values(state.groups).some(other => other.task_id === task_id),
      'generate_video: task_id already belongs to another group.');
    entry.task_id = task_id;
    entry.task_status = 'SUBMITTED';
    entry.stage = 'submitted';
    state.last_submit_at = now();
    updateMetrics(entry, data);
  });
}

// A crash may leave the downloader's atomically published MP4 just before the
// final state save. Only accept a regular MP4 inside the allocated result folder.
async function published(dir, group, entry) {
  if (entry.result_directory === null) return false;
  assert(typeof entry.result_directory === 'string' && new RegExp(`^${group}-[A-Za-z0-9]{6}$`).test(entry.result_directory),
    'Invalid result directory.');
  const folder = join(dir, entry.result_directory);
  assert((await lstat(folder)).isDirectory(), 'Result directory must be a real directory.');
  const path = join(folder, `${group}.mp4`);
  let stat;
  try { stat = await lstat(path); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  assert(stat.isFile(), 'Result must be a regular MP4.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header);
    assert(bytesRead === 12 && header.toString('ascii', 4, 8) === 'ftyp', 'Invalid published MP4.');
  } finally { await handle.close(); }
  return true;
}

async function resume(dir, group, entry, save, { fetchImpl, now, wait, report }) {
  assert(entry.stage !== 'failed', 'Saved task ended unsuccessfully; no new render submitted.');
  if (entry.stage === 'rendered' || entry.stage === 'downloaded') {
    if (await published(dir, group, entry)) {
      entry.stage = 'downloaded';
      entry.last_error = null;
      await save();
      return;
    }
    assert(entry.stage !== 'downloaded', 'Saved MP4 is missing.');
  }
  const api = apiClient(fetchImpl);
  const deadline = now() + 15 * 60_000;
  while (now() < deadline) {
    let data;
    try {
      data = await api('task_status', { task_id: entry.task_id });
      const { status, task_id, draft_id } = data.output;
      assert(task_id === undefined || task_id === entry.task_id, 'task_status: mismatched task_id.');
      assert(draft_id === undefined || draft_id === entry.draft_id, 'task_status: mismatched draft_id.');
      assert(status === 'SUCCESS' || (entry.stage !== 'rendered' && (ACTIVE.has(status) || TERMINAL.has(status))), 'task_status: unexpected status.');
    } catch (error) {
      entry.last_error = error.message;
      await save();
      throw new Error(`${error.message} Resume can query the same task again.`);
    }
    const { status, result } = data.output;
    entry.task_status = status;
    entry.last_error = null;
    updateMetrics(entry, data);
    if (TERMINAL.has(status)) {
      entry.stage = 'failed';
      entry.last_error = `Task ended in ${status}; no new render submitted.`;
    } else if (status === 'SUCCESS') entry.stage = 'rendered';
    await save();
    report({ group, status, progress: entry.progress, billing: entry.billing, cost: entry.cost });
    if (entry.stage === 'failed') throw new Error(entry.last_error);
    if (status === 'SUCCESS') {
      try {
        assert(typeof result === 'string' && /^https:\/\//i.test(result), 'Missing HTTPS result.');
        const folder = await mkdtemp(join(dir, `${group}-`));
        entry.result_directory = basename(folder);
        await save();
        // Never pass the authenticated API client or store a signed result URL.
        await downloadMp4(result, join(folder, `${group}.mp4`), (url, options) => fetchImpl(url, { ...options, redirect: 'error' }));
      } catch {
        entry.last_error = 'Could not download the MP4. Resume can retry the known task without resubmitting.';
        await save();
        throw new Error(entry.last_error);
      }
      entry.stage = 'downloaded';
      await save();
      return;
    }
    const remaining = deadline - now();
    if (remaining > 0) await wait(Math.min(15_000, remaining));
  }
  entry.last_error = 'Task still pending after 15 minutes; use resume to continue polling.';
  await save();
  throw new Error(entry.last_error);
}

export async function main(args = process.argv.slice(2), {
  fetchImpl = globalThis.fetch, wait = sleep, now = Date.now, report = () => {},
} = {}) {
  const [command, ...rest] = args;
  if (!command || ['--help', '-h', 'help'].includes(command)) return HELP;
  assert(['prepare', 'submit', 'resume'].includes(command), 'Unknown command; see --help.');
  const str = { type: 'string' };
  const options = { directory: str, help: { type: 'boolean', short: 'h' } };
  if (command === 'prepare') Object.assign(options, { selection: str, 'video-url': str, 'image-url': str, 'video-source-seconds': str });
  else options.group = str;
  if (command === 'submit') options['confirm-one-render'] = { type: 'boolean' };
  const { values, tokens } = parseArgs({ args: rest, options, tokens: true });
  assert(new Set(tokens.map(token => token.name)).size === tokens.length, 'Duplicate command option.');
  if (values.help) return HELP;
  assert(values.directory, `${command} requires --directory DIR.`);
  const group = values.group;
  if (command !== 'prepare') assert(Object.hasOwn(LIMITS, group), `${command} requires --group scene|character|transition.`);
  if (command === 'submit') assert(values['confirm-one-render'] === true, 'Paid submit requires --confirm-one-render.');

  const chosen = resolve(values.directory);
  if (command === 'prepare') await mkdir(chosen, { recursive: true, mode: 0o700 });
  assert((await lstat(chosen)).isDirectory(), 'Use a real directory, not a link.');
  const dir = await realpath(chosen);
  const lock = join(dir, '.run-lock');
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Directory is locked; check whether another run is active.');
    throw error;
  }
  try {
    if (command === 'prepare') {
      assert((await readdir(dir)).every(name => name === '.run-lock'), 'Use a new or empty directory.');
      return await prepare(dir, values);
    }
    const path = join(dir, 'state.json');
    const state = await readJson(path);
    const plan = await readJson(join(dir, 'plan.json'));
    assert(state?.version === 1 && plan?.version === 1 && state.plan_hash === planHash(plan) &&
      isDeepStrictEqual(Object.keys(state.groups ?? {}).sort(), Object.keys(plan.groups ?? {}).sort()) &&
      (state.last_submit_at === null || (Number.isSafeInteger(state.last_submit_at) && state.last_submit_at >= 0)),
    'Plan or state changed; no requests sent.');
    const entry = state.groups?.[group];
    const reel = plan.groups?.[group];
    assert(entry && reel, 'Group was not selected.');
    const save = () => saveJson(path, state, true);
    const tools = { fetchImpl, wait, now, report };
    if (command === 'submit') {
      assert(isDeepStrictEqual(entry, prepared()), 'Submission requires a fresh prepared group. Never replay; reconcile manually or resume a known task.');
      assert(Object.values(state.groups).every(other => other?.mutation === null && !['blocked', 'submitting'].includes(other.stage)),
        'Unconfirmed or interrupted submission. Reconcile manually before any new mutation.');
      assert(isDeepStrictEqual(plan, buildPlan(plan.selection, { ...plan.options, transitionSide: 'outgoing' })),
        'Saved plan is not canonical; no mutations sent.');
      await submit(group, reel, state, save, apiClient(fetchImpl), tools);
    } else {
      const status = entry.task_status;
      const validStage = (entry.stage === 'submitted' && (status === 'SUBMITTED' || ACTIVE.has(status)) && entry.result_directory === null) ||
        (entry.stage === 'failed' && TERMINAL.has(status)) || (['rendered', 'downloaded'].includes(entry.stage) && status === 'SUCCESS');
      assert(validStage && isId(entry.task_id) && isId(entry.draft_id) && entry.mutation === null && entry.edits_added === reel.edits.length &&
        Object.values(state.groups).every(other => other === entry || (other?.task_id !== entry.task_id && other?.draft_id !== entry.draft_id)),
      'resume requires a confirmed task ID for this group.');
      await resume(dir, group, entry, save, tools);
    }
    return { state: path, group, seconds: reel.seconds, ...entry,
      ...(entry.stage === 'downloaded' ? { output: join(dir, entry.result_directory, `${group}.mp4`) } : {}) };
  } finally { await rmdir(lock); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === await realpath(process.argv[1]).catch(() => null)) {
  main(process.argv.slice(2), { report: info => console.error(JSON.stringify(info)) })
    .then(result => process.stdout.write(typeof result === 'string' ? result : json(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
