#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { link, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const API = 'https://open.vectcut.com/cut_jianying';
const CATEGORIES = ['intro', 'outro', 'combo'];
const MEDIA = ['image', 'video'];
const CATALOG_ENDPOINTS = CATEGORIES.map(kind => `get_${kind}_animation_types`);
const CLIP_SECONDS = 3;
const MAX_CLIPS = 7 * 60 / CLIP_SECONDS;
const CANVAS = { width: 720, height: 1280 };
const RENDER = { resolution: '720P', framerate: '30' };
// https://docs.vectcut.com/9131981m0: >3 render submissions/minute is high concurrency.
const SUBMIT_GAP_MS = 20_100;
const MAX_DOWNLOAD_BYTES = 1024 ** 3;
const TERMINAL = new Set(['FAILURE', 'FAILED', 'CANCELED', 'CANCELLED', 'REVOKED']);
const ACTIVE = new Set(['PENDING', 'QUEUED', 'STARTED', 'RUNNING', 'PROCESSING', 'UPLOADING', 'DOWNLOADING', 'EXPORTING', 'RETRY']);

const HELP = `VectCut animation references (Node 20.10+)

  catalog [--catalog-out FILE]                       Authenticated GETs only
  plan [--catalog FILE | --intro-catalog FILE --outro-catalog FILE --combo-catalog FILE]
       [--medium image|video|all] [--category intro|outro|combo|all]
       [--image-url URL] [--video-url URL] [--video-source-seconds SEC]
       [--limit N] [--clips-per-render N] [--pilot] [--plan-file FILE]
  dry-run ...                                        Alias for plan; strictly offline
  run --plan-file FILE --out-dir DIR --dry-run        Review a saved plan; strictly offline
  run --plan-file FILE --out-dir DIR --submit --max-renders N
  resume --plan-file FILE --out-dir DIR               Only poll known task IDs and download

Planning defaults to the repository's official catalog. --catalog also accepts the output
of catalog; individual files can be arrays or documented GET success/output responses.
Provide publicly accessible direct HTTP(S) asset URLs for media actually planned; the
video must be at least 3 seconds. Nothing is uploaded. --limit caps eligible pairs per
medium/category; --pilot makes just one 3-second clip. Defaults: vertical 720P/30fps,
1s intro/outro, 3s combo, muted video. At most 140 clips (7 minutes) per render.

Auth is read only from VECTCUT_API_KEY. Do not run paid commands before separate approval.
--max-renders caps new submissions; run refuses before any mutation if more are needed.
Use a dedicated new/empty output directory per plan. Keep manifest.json; never delete it
to retry. Only remove a stale .run-lock after confirming the previous process has exited.
An unconfirmed mutation requires manual reconciliation; it is never automatically sent
again. Do not run separate submission processes against the same account concurrently.
After submits, check status for 15 minutes (an in-flight request/download may finish later).
Use resume for pending tasks or download errors without submitting again. Catalog and
plan files are never overwritten.
`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function integer(value, label, max = Number.MAX_SAFE_INTEGER) {
  assert(/^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 1 && Number(value) <= max,
    `${label} must be an integer from 1 to ${max}.`);
  return Number(value);
}

// Offline syntax check; the caller must ensure the hostname/asset is publicly reachable.
function publicUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { /* emit a redacted error below */ }
  const host = url?.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  assert(typeof value === 'string' && /^https?:\/\//i.test(value) && url &&
    !url.username && !url.password && !url.hash && !isIP(host) && host.includes('.') &&
    !/(^|\.)(localhost|local|internal|localdomain|invalid|test|onion|home\.arpa)$/.test(host),
    `${label} must be a public HTTP(S) URL with a DNS hostname and no credentials or fragment.`);
  return url.href;
}

function catalogEntries(raw, kind) {
  const list = Array.isArray(raw) ? raw : raw?.success === true && raw.output;
  assert(Array.isArray(list), `${kind} catalog must be an array or a successful GET response.`);
  const names = new Set();
  return list.map(entry => {
    assert(typeof entry?.name === 'string' && entry.name.trim() === entry.name && entry.name !== '' &&
      typeof entry.cloud_render_supported === 'boolean' && !names.has(entry.name),
    `${kind} catalog contains an invalid or duplicate entry.`);
    names.add(entry.name);
    return { name: entry.name, cloud_render_supported: entry.cloud_render_supported };
  });
}

export function buildPlan(rawCatalog, config = {}) {
  const catalog = Object.fromEntries(CATEGORIES.map(kind => [kind, catalogEntries(rawCatalog?.[kind] ??
    rawCatalog?.[{ intro: 'in', outro: 'out', combo: 'combo' }[kind]], kind)]));
  const options = {
    medium: config.medium ?? 'all',
    category: config.category ?? 'all',
    limit: config.limit == null ? null : integer(config.limit, '--limit'),
    clipsPerRender: integer(config.clipsPerRender ?? MAX_CLIPS, '--clips-per-render', MAX_CLIPS),
    pilot: config.pilot === true,
    imageUrl: config.imageUrl == null ? null : publicUrl(config.imageUrl, '--image-url'),
    videoUrl: config.videoUrl == null ? null : publicUrl(config.videoUrl, '--video-url'),
    videoSourceSeconds: config.videoSourceSeconds == null ? null : Number(config.videoSourceSeconds),
  };
  assert(['all', ...MEDIA].includes(options.medium), '--medium must be image, video or all.');
  assert(['all', ...CATEGORIES].includes(options.category), '--category must be intro, outro, combo or all.');
  assert(options.videoSourceSeconds === null || (Number.isFinite(options.videoSourceSeconds) && options.videoSourceSeconds >= CLIP_SECONDS),
    '--video-source-seconds must be the full source length, at least 3 seconds.');

  const skipped = [];
  const batches = [];
  for (const medium of MEDIA) {
    if (options.medium !== 'all' && options.medium !== medium) continue;
    for (const category of CATEGORIES) {
      if (options.category !== 'all' && options.category !== category) continue;
      const eligible = [];
      for (const entry of catalog[category]) {
        const pair = { medium, category, ...entry };
        const reasons = [];
        if (medium === 'video' && category === 'combo') reasons.push('video_combo_unsupported');
        if (!entry.cloud_render_supported) reasons.push('cloud_render_unsupported');
        if (!reasons.length) {
          if (options.limit !== null && eligible.length >= options.limit) reasons.push('scope_limit');
          else if (options.pilot && (batches.length || eligible.length)) reasons.push('pilot_limit');
        }
        if (reasons.length) skipped.push({ ...pair, reasons });
        else eligible.push(entry.name);
      }
      if (eligible.length) assert(options[`${medium}Url`], `Planned ${medium} clips require --${medium}-url.`);
      for (let offset = 0; offset < eligible.length; offset += options.clipsPerRender) {
        const names = eligible.slice(offset, offset + options.clipsPerRender);
        const id = `${medium}-${category}-${String(1 + offset / options.clipsPerRender).padStart(3, '0')}`;
        const clips = names.map((name, index) => ({ name, start: CLIP_SECONDS * index, end: CLIP_SECONDS * (index + 1),
          animationSeconds: category === 'combo' ? CLIP_SECONDS : 1 }));
        batches.push({ id, medium, category, seconds: clips.length * CLIP_SECONDS, clips });
      }
    }
  }
  const pairs = batches.reduce((total, batch) => total + batch.clips.length, 0);
  const summary = {
    catalog: Object.fromEntries(CATEGORIES.map(kind => [kind, { total: catalog[kind].length,
      cloudSupported: catalog[kind].filter(entry => entry.cloud_render_supported).length }])),
    pairs, skipped: skipped.length, renders: batches.length, totalSeconds: pairs * CLIP_SECONDS,
    groups: batches.filter(batch => batch.id.endsWith('-001')).length,
  };
  return { version: 1, catalog, options, canvas: CANVAS, render: RENDER, summary, batches, skipped };
}

export function addClipRequest(plan, batch, clip, draftId) {
  const data = { draft_id: draftId, [`${batch.category}_animation`]: clip.name,
    [`${batch.category}_animation_duration`]: clip.animationSeconds };
  if (batch.medium === 'image') {
    return { ...data, image_url: plan.options.imageUrl, start: clip.start, end: clip.end };
  }
  return { ...data, video_url: plan.options.videoUrl, start: 0, end: CLIP_SECONDS, target_start: clip.start,
    ...plan.canvas, volume: 0, ...(plan.options.videoSourceSeconds === null ? {} : { duration: plan.options.videoSourceSeconds }) };
}

export function apiClient(fetchImpl = globalThis.fetch) {
  const key = process.env.VECTCUT_API_KEY?.trim();
  assert(key && !/\s/.test(key), 'VECTCUT_API_KEY must be set in the environment to use the VectCut API.');
  return async (endpoint, body) => {
    const get = CATALOG_ENDPOINTS.includes(endpoint);
    assert(get ? body === undefined : ['create_draft', 'add_image', 'add_video', 'generate_video', 'task_status'].includes(endpoint) && body,
      'Unexpected VectCut API action.');
    let response;
    try {
      response = await fetchImpl(`${API}/${endpoint}`, {
        method: get ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(get ? {} : { 'Content-Type': 'application/json' }) },
        ...(get ? {} : { body: JSON.stringify(body) }),
      });
    } catch { throw new Error(`${endpoint}: network error, request timeout, or redirect refused.`); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`${endpoint}: HTTP ${response.status}.`);
    }
    let data;
    try { data = await response.json(); } catch { throw new Error(`${endpoint}: invalid JSON response.`); }
    // An active task can return output.success=false; only its status is authoritative.
    assert(data?.success === true && data.output != null && (endpoint === 'task_status' || data.output.success !== false),
      `${endpoint}: unsuccessful or incomplete API response.`);
    return data.output;
  };
}

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { throw new Error(`Cannot read JSON file ${path} (${error.code || 'invalid JSON'}).`); }
}

const json = value => `${JSON.stringify(value, null, 2)}\n`;

// Publish complete files atomically; link when overwriting must be prohibited.
async function publishJson(path, value, replace = false) {
  const temp = join(dirname(path), `.tmp-${randomUUID()}`);
  try {
    await writeFile(temp, json(value), { flag: 'wx', mode: 0o600, flush: true });
    if (replace) await rename(temp, path);
    else await link(temp, path);
  } finally { await rm(temp, { force: true }); }
}

async function loadPlan(path) {
  const saved = await readJson(path);
  const expected = buildPlan(saved?.catalog, saved?.options);
  assert(isDeepStrictEqual(saved, expected), 'Saved plan is not canonical; regenerate it with plan.');
  return expected;
}

async function statIfExists(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

const hasId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
function idFrom(value, label) {
  assert(hasId(value), `${label} did not return a valid ID.`);
  return value;
}

async function checkPublishedMp4(path) {
  assert((await lstat(path)).isFile(), 'Existing render target is not a regular file.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header);
    assert(bytesRead === 12 && header.toString('ascii', 4, 8) === 'ftyp', 'Existing render target is not an MP4.');
  } finally { await handle.close(); }
}

export async function downloadMp4(result, path, fetchImpl = globalThis.fetch) {
  assert(!await statIfExists(path), 'Render target already exists; no file will be overwritten.');
  let url = publicUrl(result, 'Render result');
  const signal = AbortSignal.timeout(5 * 60_000);
  let response;
  for (let redirects = 0; ; redirects += 1) {
    try {
      response = await fetchImpl(url, { redirect: 'manual', credentials: 'omit', signal,
        headers: { Accept: 'video/mp4, application/octet-stream' } });
    } catch { throw new Error('Render download failed or timed out.'); }
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    assert(redirects < 4 && location, 'Invalid or excessive render download redirects.');
    let next;
    try { next = new URL(location, url).href; } catch { throw new Error('Invalid render download redirect.'); }
    next = publicUrl(next, 'Render download redirect');
    assert(!url.startsWith('https:') || next.startsWith('https:'), 'Render download cannot redirect from HTTPS to HTTP.');
    url = next;
  }
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const length = response.headers.get('content-length');
  if (!(response.status === 200 && response.body && (!length || Number(length) <= MAX_DOWNLOAD_BYTES) &&
    (!contentType || ['video/mp4', 'application/mp4', 'application/octet-stream', 'binary/octet-stream'].includes(contentType)))) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Render download did not return a complete MP4 response within the size limit.');
  }
  let bytes = 0;
  let header = Buffer.alloc(0);
  const check = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > MAX_DOWNLOAD_BYTES) return callback(new Error('Render download exceeds 1 GiB.'));
      if (header.length < 12) {
        header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
        if (header.length === 12 && header.toString('ascii', 4, 8) !== 'ftyp') return callback(new Error('Missing MP4 file signature.'));
      }
      callback(null, chunk);
    },
    flush(callback) {
      callback(header.length < 12 ? new Error('Incomplete MP4 header.') : null);
    },
  });
  const temp = join(dirname(path), `.download-${randomUUID()}`);
  try {
    await pipeline(Readable.fromWeb(response.body), check, createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal });
    await link(temp, path);
  } catch { throw new Error('Could not save a complete MP4; no existing file was overwritten.'); }
  finally { await rm(temp, { force: true }); }
}

// Test dependencies are injected in-process only. The CLI always uses the fixed API client.
export async function execute(plan, { directory, submit = false, maxRenders, makeApi = apiClient,
  download = downloadMp4, wait = sleep, now = Date.now } = {}) {
  assert(plan.batches.length, 'No renders in this plan.');
  if (submit) integer(maxRenders, '--max-renders');
  const chosen = resolve(directory);
  if (submit) await mkdir(chosen, { recursive: true, mode: 0o700 });
  assert((await statIfExists(chosen))?.isDirectory(), 'Use a real output directory, not a link.');
  const dir = await realpath(chosen);
  const lock = join(dir, '.run-lock');
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Output directory is locked; check whether another run is active.');
    throw error;
  }
  try {
    const manifestPath = join(dir, 'manifest.json');
    const planHash = createHash('sha256').update(json(plan)).digest('hex');
    const existing = await statIfExists(manifestPath);
    let manifest;
    if (existing) {
      assert(existing.isFile(), 'Manifest must be a regular file.');
      manifest = await readJson(manifestPath);
      assert(manifest.version === 1 && manifest.planHash === planHash &&
        isDeepStrictEqual(manifest.batches?.map(batch => batch.id), plan.batches.map(batch => batch.id)),
      'Manifest belongs to a different plan or version; use the original plan and output directory.');
    } else {
      assert(submit && (await readdir(dir)).every(name => name === '.run-lock'), 'Start with a new or empty output directory; resume requires a manifest.');
      manifest = { version: 1, planHash, summary: plan.summary, skipped: plan.skipped, lastSubmitAt: null,
        batches: plan.batches.map(({ id, medium, category, seconds }) => ({ id, medium, category, seconds,
          stage: 'planned', clipsAdded: 0, draftId: null, taskId: null, taskStatus: null, mutation: null, file: null, lastError: null })) };
    }
    const entries = manifest.batches;
    assert(manifest.lastSubmitAt === null || Number.isSafeInteger(manifest.lastSubmitAt), 'Invalid manifest submission timestamp.');
    for (const [i, entry] of entries.entries()) {
      const total = plan.batches[i].clips.length;
      const count = entry.clipsAdded;
      const postSubmit = ['submitted', 'rendered', 'downloaded', 'failed'].includes(entry.stage);
      assert(Number.isInteger(count) && count >= 0 && count <= total &&
        (postSubmit ? hasId(entry.taskId) && count === total : entry.taskId === null) &&
        (entry.stage === 'planned' ? entry.draftId === null && count === 0 : hasId(entry.draftId)) &&
        (postSubmit || entry.stage === 'planned' || (entry.stage === 'editing' && count < total) || (entry.stage === 'ready' && count === total)) &&
        (entry.stage === 'downloaded' ? entry.file === `${entry.id}.mp4` : entry.file === null) &&
        (entry.mutation === null || (!postSubmit && ['in_flight', 'unconfirmed'].includes(entry.mutation?.state))),
      `Invalid stage state for ${entry.id}; no mutations sent.`);
    }
    const blocked = entries.filter(entry => entry.mutation);
    const pending = entries.filter(entry => !entry.taskId);
    if (submit) {
      assert(!blocked.length, `Unconfirmed mutation for ${blocked.map(entry => entry.id).join(', ')}. Reconcile manually; use resume for known task IDs.`);
      assert(pending.length <= maxRenders, `Plan needs ${pending.length} new renders, exceeding --max-renders ${maxRenders}. No mutations sent.`);
    }
    const pollable = () => entries.filter(entry => entry.taskId && !['downloaded', 'failed'].includes(entry.stage));
    if (!(submit && pending.length) && !pollable().length) return manifest;
    const api = makeApi();
    if (!existing) await publishJson(manifestPath, manifest);
    const save = () => publishJson(manifestPath, manifest, true);

    async function mutate(entry, endpoint, payload, commit, clipIndex) {
      if (endpoint === 'generate_video' && manifest.lastSubmitAt !== null) {
        const delay = SUBMIT_GAP_MS - (now() - manifest.lastSubmitAt);
        if (delay > 0) await wait(delay);
      }
      entry.mutation = { endpoint, startedAt: now(), state: 'in_flight', ...(clipIndex === undefined ? {} : { clipIndex }) };
      await save();
      try { commit(await api(endpoint, payload)); }
      catch (error) {
        entry.mutation.state = 'unconfirmed';
        entry.lastError = error.message;
        await save();
        throw new Error(`${entry.id}: ${endpoint} unconfirmed; not safe to retry automatically. See manifest.json.`);
      }
      // Use completion time, a conservative bound on when the service received this submit.
      if (endpoint === 'generate_video') manifest.lastSubmitAt = now();
      entry.mutation = null;
      entry.lastError = null;
      await save();
    }

    if (submit) for (const entry of pending) {
      const batch = plan.batches.find(candidate => candidate.id === entry.id);
      if (!entry.draftId) await mutate(entry, 'create_draft', { ...plan.canvas, name: `Animation references ${batch.id} ${planHash.slice(0, 10)}` }, output => {
        entry.draftId = idFrom(output?.draft_id, 'create_draft');
        entry.stage = 'editing';
      });
      for (let i = entry.clipsAdded; i < batch.clips.length; i += 1) {
        await mutate(entry, `add_${batch.medium}`, addClipRequest(plan, batch, batch.clips[i], entry.draftId), output => {
          assert(output?.draft_id === entry.draftId, `add_${batch.medium}: draft ID missing or inconsistent.`);
          entry.clipsAdded = i + 1;
          entry.stage = entry.clipsAdded === batch.clips.length ? 'ready' : 'editing';
        }, i);
      }
      await mutate(entry, 'generate_video', { draft_id: entry.draftId, ...plan.render }, output => {
        entry.taskId = idFrom(output?.task_id, 'generate_video');
        entry.taskStatus = 'SUBMITTED';
        entry.stage = 'submitted';
      });
    }

    const deadline = now() + 15 * 60_000;
    const deferred = new Set();
    while (now() < deadline) {
      const waiting = pollable().filter(entry => !deferred.has(entry.id));
      if (!waiting.length) break;
      for (const entry of waiting) {
        if (now() >= deadline) break;
        const file = `${entry.id}.mp4`;
        const target = join(dir, file);
        try {
          entry.lastError = null;
          if (entry.stage === 'rendered' && entry.taskStatus === 'SUCCESS' && await statIfExists(target)) {
            // A crash can leave a fully published MP4 just before the downloaded stage is saved.
            await checkPublishedMp4(target);
            entry.file = file;
            entry.stage = 'downloaded';
          } else {
            const output = await api('task_status', { task_id: entry.taskId });
            const status = output?.status;
            assert(ACTIVE.has(status) || TERMINAL.has(status) || status === 'SUCCESS', 'Unexpected task_status value.');
            entry.taskStatus = status;
            if (TERMINAL.has(status)) entry.stage = 'failed';
            if (status === 'SUCCESS') {
              assert(!await statIfExists(target), 'Render target already exists; no file will be overwritten.');
              entry.stage = 'rendered';
              await save();
              await download(output.result, target);
              entry.file = file;
              entry.stage = 'downloaded';
            }
          }
        } catch (error) {
          entry.lastError = error.message;
          deferred.add(entry.id); // Resume can query/download again; it never re-submits.
        }
        await save();
      }
      if (pollable().some(entry => !deferred.has(entry.id)) && now() < deadline) {
        await wait(Math.min(30_000, deadline - now()));
      }
    }
    return manifest;
  } finally { await rmdir(lock); }
}

const str = 'string';
const bool = 'boolean';
const planFlags = { catalog: str, 'intro-catalog': str, 'outro-catalog': str, 'combo-catalog': str,
  medium: str, category: str, 'image-url': str, 'video-url': str, 'video-source-seconds': str,
  limit: str, 'clips-per-render': str, pilot: bool, 'plan-file': str };

export async function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  if (!command || ['--help', '-h', 'help'].includes(command)) { console.log(HELP); return; }
  const flags = {
    catalog: { 'catalog-out': str }, plan: planFlags, 'dry-run': planFlags,
    run: { 'plan-file': str, 'out-dir': str, submit: bool, 'max-renders': str, 'dry-run': bool },
    resume: { 'plan-file': str, 'out-dir': str },
  };
  assert(Object.hasOwn(flags, command), 'Unknown command; see --help.');
  const options = Object.fromEntries(Object.entries({ ...flags[command], help: bool }).map(([name, type]) => [name, { type }]));
  const { values, tokens } = parseArgs({ args: rest, options, tokens: true });
  assert(new Set(tokens.map(token => token.name)).size === tokens.length, 'Duplicate command option.');
  if (values.help) { console.log(HELP); return; }

  if (command === 'catalog') {
    const api = apiClient();
    const catalog = {};
    for (const [index, kind] of CATEGORIES.entries()) catalog[kind] = catalogEntries(await api(CATALOG_ENDPOINTS[index]), kind);
    if (values['catalog-out']) await publishJson(resolve(values['catalog-out']), catalog);
    else process.stdout.write(json(catalog));
    return;
  }
  if (command === 'plan' || command === 'dry-run') {
    const files = CATEGORIES.map(kind => values[`${kind}-catalog`]);
    assert(!files.some(Boolean) || (!values.catalog && files.every(Boolean)), 'Use --catalog or all three individual catalog files.');
    const raw = files.every(Boolean) ? Object.fromEntries(await Promise.all(files.map(async (file, i) => [CATEGORIES[i], await readJson(file)]))) :
      await readJson(values.catalog || fileURLToPath(new URL('../src/main/mcpServers/media-animations/official-catalog.json', import.meta.url)));
    const plan = buildPlan(raw, { medium: values.medium, category: values.category, limit: values.limit,
      clipsPerRender: values['clips-per-render'], pilot: values.pilot, imageUrl: values['image-url'],
      videoUrl: values['video-url'], videoSourceSeconds: values['video-source-seconds'] });
    if (values['plan-file']) {
      await publishJson(resolve(values['plan-file']), plan);
      process.stdout.write(json({ planFile: resolve(values['plan-file']), ...plan.summary }));
    } else process.stdout.write(json(plan));
    return;
  }
  assert(values['plan-file'] && values['out-dir'], `${command} requires --plan-file and --out-dir.`);
  const dryRun = values['dry-run'] === true;
  if (dryRun) assert(!values.submit && values['max-renders'] === undefined, '--dry-run cannot be combined with submission options.');
  const submit = command === 'run' && !dryRun;
  if (submit) assert(values.submit === true && values['max-renders'] !== undefined,
    'Paid run requires both --submit and --max-renders N after approval.');
  const maxRenders = submit ? integer(values['max-renders'], '--max-renders') : undefined;
  const plan = await loadPlan(values['plan-file']);
  if (dryRun) {
    process.stdout.write(json({ ...plan.summary, batches: plan.batches.map(({ id, seconds, clips }) => ({ id, seconds, clips: clips.length })) }));
    return;
  }
  const manifest = await execute(plan, { directory: values['out-dir'], submit, maxRenders });
  const statuses = manifest.batches.map(({ id, stage, taskStatus, file, lastError }) => ({ id, stage, taskStatus, file, lastError }));
  process.stdout.write(json({ manifest: join(resolve(values['out-dir']), 'manifest.json'), batches: statuses }));
  if (statuses.some(entry => entry.stage !== 'downloaded')) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === await realpath(process.argv[1]).catch(() => null)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
