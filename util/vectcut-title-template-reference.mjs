#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { downloadMp4 } from './vectcut-media-references.mjs';

const API = 'https://open.vectcut.com/cut_jianying';
const CANVAS = { width: 1280, height: 720 };
const RENDER = { resolution: '720P', framerate: '30' };
const CLIP_SECONDS = 3;
const ACTIVE = new Set(['PENDING', 'QUEUED', 'STARTED', 'RUNNING', 'PROCESSING', 'UPLOADING', 'DOWNLOADING', 'EXPORTING', 'RETRY']);
const TERMINAL = new Set(['FAILURE', 'FAILED', 'CANCELED', 'CANCELLED', 'REVOKED']);

const HELP = `One native VectCut title-template reference reel (Node 20.10+)

  prepare --manifest FILE --state FILE [--out FILE.mp4]
  submit  --state FILE --confirm-one-render
  resume  --state FILE

Prepare is offline. The manifest is a JSON array (or {"entries":[...]}) of ordered
{id: string, texts_count?: integer} entries. Each kept title takes exactly 3s;
sample text is left unchanged. Both orientations share a 1280x720 draft.
The output defaults to the state filename with an .mp4 extension.

Submit mutates only a fresh prepared state and attempts at most one 720P/30fps
render. Resume only polls/downloads the saved task; it never submits. Auth is
read from VECTCUT_API_KEY only when needed. Existing files are not overwritten.
Keep the state after any attempt. A blocked or in-flight mutation must be
reconciled manually, not replayed or retried with a fresh state. Clear a stale
state lock only after confirming the previous process exited.
`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const json = value => `${JSON.stringify(value, null, 2)}\n`;

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { throw new Error(`Cannot read JSON file (${error.code || 'invalid JSON'}): ${path}`); }
}

async function statIfExists(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// The in-flight record is published before sending each mutation. Never overwrite a prepared state.
async function saveState(path, state, replace = true) {
  const directory = dirname(path);
  const temp = join(directory, `.title-reel-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, json(state), { flag: 'wx', mode: 0o600, flush: true });
    if (replace) await rename(temp, path);
    else await link(temp, path);
    if (process.platform !== 'win32') {
      const dir = await open(directory, 'r');
      try { await dir.sync(); } finally { await dir.close(); }
    }
  } finally { await rm(temp, { force: true }); }
}

function preparedState(manifest, output) {
  const entries = Array.isArray(manifest) ? manifest : manifest?.entries;
  assert(Array.isArray(entries) && entries.length, 'Manifest must contain a nonempty array of selected template entries.');
  const seen = new Set();
  return {
    version: 1, canvas: CANVAS, render: RENDER, clip_seconds: CLIP_SECONDS, output,
    stage: 'prepared', draft_id: null, task_id: null, task_status: null, mutation: null, last_error: null,
    entries: entries.map((entry, index) => {
      assert(isId(entry?.id), `Invalid template ID at entry ${index + 1}; provide IDs as strings.`);
      assert(!seen.has(entry.id), `Duplicate template ID at entry ${index + 1}.`);
      seen.add(entry.id);
      assert(entry.texts_count === undefined || (Number.isSafeInteger(entry.texts_count) && entry.texts_count >= 0),
        `Invalid texts_count at entry ${index + 1}.`);
      return { id: entry.id, ...(entry.texts_count === undefined ? {} : { texts_count: entry.texts_count }), status: 'pending' };
    }),
  };
}

class ApiError extends Error {
  constructor(message, { rejected = false, unavailable = false } = {}) {
    super(message);
    this.rejected = rejected;
    this.unavailable = unavailable;
  }
}

function apiClient(key, fetchImpl) {
  key = key?.trim();
  assert(key && !/\s/.test(key), 'Set VECTCUT_API_KEY in the environment before contacting VectCut.');
  return async (action, payload) => {
    let response;
    try {
      response = await fetchImpl(`${API}/${action}`, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch { throw new ApiError(`${action}: transport error, timeout, or redirect refused.`); }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const status = response.status;
      // Do not treat auth, rate limits, timeouts, or any 5xx as a template-specific rejection.
      throw new ApiError(`${action}: HTTP ${status}.`, {
        rejected: [400, 401, 403, 404, 405, 410, 415, 422, 429].includes(status),
        unavailable: [400, 404, 410, 422].includes(status),
      });
    }
    let data;
    try { data = await response.json(); } catch { throw new ApiError(`${action}: invalid JSON response.`); }
    // An active status can legitimately have output.success=false.
    if (data?.success === false || (action !== 'task_status' && data?.success === true && data.output?.success === false)) {
      throw new ApiError(`${action}: provider rejected the request (success=false).`, { rejected: true, unavailable: true });
    }
    if (data?.success !== true || !data.output || typeof data.output !== 'object' || Array.isArray(data.output)) {
      throw new ApiError(`${action}: incomplete response.`);
    }
    // A provider error body or echoed authorization value is not journal data.
    if (data.output.draft_id === key || data.output.task_id === key) {
      throw new ApiError(`${action}: invalid identifier in response.`);
    }
    return data.output;
  };
}

async function submit(state, path, api, save) {
  async function mutate(action, payload, confirm, entry) {
    state.mutation = { action, status: 'in_flight', ...(entry ? { template_id: entry.id } : {}) };
    if (entry) Object.assign(entry, { status: 'in_flight', start: payload.start, end: payload.end });
    await save();
    try { confirm(await api(action, payload)); }
    catch (error) {
      const detail = error instanceof ApiError ? error.message : `${action}: could not confirm the response.`;
      if (entry && error instanceof ApiError && error.unavailable) {
        Object.assign(entry, { status: 'unavailable', reason: detail });
        state.mutation = null;
        await save();
        return;
      }
      const outcome = error instanceof ApiError && error.rejected ? 'rejected' : 'unconfirmed';
      if (entry) Object.assign(entry, { status: 'blocked', reason: detail });
      state.stage = 'blocked';
      state.mutation.status = outcome;
      state.last_error = detail;
      await save();
      throw new Error(`${detail} ${action}${entry ? ` for template ${entry.id}` : ''} ${outcome}; stopped without replay. See ${path}.`);
    }
    state.mutation = null;
    await save();
  }

  state.stage = 'submitting';
  await mutate('create_draft', { ...CANVAS, name: 'Title template reference reel' }, output => {
    if (!isId(output.draft_id)) throw new ApiError('create_draft: valid draft_id missing.');
    state.draft_id = output.draft_id;
  });
  let start = 0;
  for (const entry of state.entries) {
    const end = start + CLIP_SECONDS;
    await mutate('add_text_template', {
      draft_id: state.draft_id, template_id: entry.id, start, end, track_name: 'title_template_reference',
    }, output => {
      if (output.draft_id !== state.draft_id) throw new ApiError('add_text_template: draft_id missing or mismatched.');
      entry.status = 'added';
      start = end;
    }, entry);
  }
  if (!start) {
    state.stage = 'no_templates';
    state.last_error = 'No templates were added; no render was submitted.';
    await save();
    throw new Error(`${state.last_error} See ${path}.`);
  }
  await mutate('generate_video', { draft_id: state.draft_id, ...RENDER }, output => {
    if (!isId(output.task_id)) throw new ApiError('generate_video: valid task_id missing.');
    state.task_id = output.task_id;
    state.task_status = 'SUBMITTED';
    state.stage = 'submitted';
  });
}

async function resume(state, api, save, fetchImpl, wait) {
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    let output;
    try {
      output = await api('task_status', { task_id: state.task_id });
      if (output.task_id !== undefined && output.task_id !== state.task_id) throw new ApiError('task_status: mismatched task_id.');
      if (state.stage === 'rendered' ? output.status !== 'SUCCESS' :
        !ACTIVE.has(output.status) && !TERMINAL.has(output.status) && output.status !== 'SUCCESS') {
        throw new ApiError('task_status: unexpected task status.');
      }
    } catch (error) {
      state.last_error = error instanceof ApiError ? error.message : 'Could not confirm task status.';
      await save();
      throw new Error(`${state.last_error} Resume can query the same task again.`);
    }
    state.task_status = output.status;
    state.last_error = null;
    if (TERMINAL.has(output.status)) {
      state.stage = 'failed';
      state.last_error = `Task ended in ${output.status}; no new render submitted.`;
      await save();
      throw new Error(state.last_error);
    }
    if (output.status === 'SUCCESS') {
      state.stage = 'rendered';
      await save();
      try {
        assert(typeof output.result === 'string' && /^https:\/\//i.test(output.result), 'Missing HTTPS result.');
        // The shared downloader validates the MP4. Override its redirect mode for this CLI,
        // and never pass it an authenticated client or persist a signed result URL.
        await downloadMp4(output.result, state.output, (url, options) => fetchImpl(url, { ...options, redirect: 'error' }));
      } catch {
        state.last_error = 'Could not download the MP4. Resume can retry the known task; existing files are not overwritten.';
        await save();
        throw new Error(state.last_error);
      }
      state.stage = 'downloaded';
      await save();
      return;
    }
    await save();
    const remaining = deadline - Date.now();
    if (remaining > 0) await wait(Math.min(15_000, remaining));
  }
  state.last_error = 'Task is still pending after 15 minutes; use resume to continue polling.';
  await save();
  throw new Error(state.last_error);
}

async function checkOutput(path) {
  assert((await lstat(dirname(path))).isDirectory(), 'Output directory must be a real directory.');
  assert(!await statIfExists(path), 'Output MP4 already exists; it will not be overwritten.');
}

export async function main(args = process.argv.slice(2), {
  fetchImpl = globalThis.fetch, readKey = () => process.env.VECTCUT_API_KEY, wait = sleep,
} = {}) {
  const [command, ...rest] = args;
  if (!command || ['--help', '-h', 'help'].includes(command)) { process.stdout.write(HELP); return; }
  assert(['prepare', 'submit', 'resume'].includes(command), 'Unknown command; see --help.');
  const options = { state: { type: 'string' }, help: { type: 'boolean', short: 'h' } };
  if (command === 'prepare') Object.assign(options, { manifest: { type: 'string' }, out: { type: 'string' } });
  if (command === 'submit') options['confirm-one-render'] = { type: 'boolean' };
  const { values, tokens } = parseArgs({ args: rest, options, tokens: true });
  assert(new Set(tokens.map(token => token.name)).size === tokens.length, 'Duplicate command option.');
  if (values.help) { process.stdout.write(HELP); return; }
  assert(values.state, `${command} requires --state FILE.`);
  const path = resolve(values.state);
  if (command === 'prepare') {
    assert(values.manifest, 'prepare requires --manifest FILE.');
    const ext = extname(path);
    const output = resolve(values.out ?? `${ext ? path.slice(0, -ext.length) : path}.mp4`);
    assert(/\.mp4$/i.test(output) && output !== path, '--out must be a separate .mp4 path.');
    const state = preparedState(await readJson(resolve(values.manifest)), output);
    await checkOutput(output);
    await saveState(path, state, false);
    process.stdout.write(json({ state: path, output, selected: state.entries.length, max_seconds: state.entries.length * CLIP_SECONDS, max_renders: 1 }));
    return;
  }

  if (command === 'submit') assert(values['confirm-one-render'] === true, 'submit requires --confirm-one-render.');
  const lock = `${path}.lock`;
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`State is locked: ${lock}. Check whether another process is active.`);
    throw error;
  }
  try {
    assert((await lstat(path)).isFile(), 'State must be a regular file.');
    const state = await readJson(path);
    assert(state?.version === 1 && Array.isArray(state.entries) && state.entries.length &&
      typeof state.output === 'string' && resolve(state.output) === state.output && /\.mp4$/i.test(state.output) && state.output !== path,
    'Invalid title reel state.');
    const save = () => saveState(path, state);
    if (command === 'submit') {
      assert(state.stage === 'prepared' && isDeepStrictEqual(state, preparedState(state.entries, state.output)),
        `submit requires a fresh prepared state. Never replay this state; use resume only for a known task. See ${path}.`);
      await checkOutput(state.output);
      await submit(state, path, apiClient(readKey(), fetchImpl), save);
    } else {
      assert(isId(state.task_id) && isId(state.draft_id) && state.mutation === null &&
        ['submitted', 'rendered', 'downloaded', 'failed'].includes(state.stage), 'resume requires a confirmed task ID in the saved state.');
      assert(state.stage !== 'failed', 'Saved task already ended unsuccessfully; no new render submitted.');
      if (state.stage === 'downloaded') {
        assert((await statIfExists(state.output))?.isFile(), 'Saved MP4 is missing or not a regular file.');
      } else {
        await checkOutput(state.output);
        await resume(state, apiClient(readKey(), fetchImpl), save, fetchImpl, wait);
      }
    }
    process.stdout.write(json({
      state: path, stage: state.stage, draft_id: state.draft_id, task_id: state.task_id, task_status: state.task_status,
      kept: state.entries.filter(entry => entry.status === 'added').length,
      unavailable: state.entries.filter(entry => entry.status === 'unavailable').map(entry => entry.id),
      ...(state.stage === 'downloaded' ? { output: state.output } : {}),
    }));
  } finally { await rmdir(lock); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === await realpath(process.argv[1]).catch(() => null)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
