import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addClipRequest, apiClient, buildPlan, downloadMp4, execute } from './vectcut-media-references.mjs';

const script = fileURLToPath(new URL('./vectcut-media-references.mjs', import.meta.url));
const official = JSON.parse(await readFile(new URL('../src/main/mcpServers/media-animations/official-catalog.json', import.meta.url), 'utf8'));
const assets = { imageUrl: 'https://example.com/image.png', videoUrl: 'https://example.com/video.mp4' };
const entry = (name, cloud_render_supported = true) => ({ name, cloud_render_supported });
const small = { intro: [entry('in'), entry('in-two')], outro: [entry('out')], combo: [entry('group'), entry('unavailable', false)] };
const pilot = () => buildPlan(small, { ...assets, pilot: true });
const mp4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
const resultUrl = 'https://example.com/result.mp4';
const options = { env: { ...process.env, VECTCUT_API_KEY: '' }, encoding: 'utf8' };

async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), 'vectcut-media-references-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const readManifest = async directory => JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
const fakeClock = () => {
  let clock = 100_000;
  return { now: () => clock, wait: async ms => { clock += ms; } };
};

function fakeApi(calls, mutate = () => {}, status = () => ({ status: 'SUCCESS', result: resultUrl })) {
  let draft = 0;
  let task = 0;
  return () => async (endpoint, body) => {
    calls.push({ endpoint, body });
    await mutate(endpoint, body);
    switch (endpoint) {
      case 'create_draft': return { draft_id: `draft-${++draft}` };
      case 'add_image': case 'add_video': return { draft_id: body.draft_id };
      case 'generate_video': return { task_id: `task-${++task}` };
      case 'task_status': return status(body);
      default: assert.fail(`Unexpected endpoint: ${endpoint}`);
    }
  };
}

test('official catalog fits in five renders covering 215 pairs', () => {
  const plan = buildPlan(official, assets);
  assert.deepEqual(plan.summary, {
    catalog: { intro: { total: 95, cloudSupported: 37 }, outro: { total: 72, cloudSupported: 17 }, combo: { total: 123, cloudSupported: 107 } },
    pairs: 215, skipped: 365, renders: 5, totalSeconds: 645, groups: 5,
  });
  assert.deepEqual(plan.batches.map(({ id, seconds }) => [id, seconds]), [
    ['image-intro-001', 111], ['image-outro-001', 51], ['image-combo-001', 321],
    ['video-intro-001', 111], ['video-outro-001', 51],
  ]);
  assert.equal(plan.skipped.filter(pair => pair.reasons.includes('video_combo_unsupported')).length, 123);
  assert.ok(plan.skipped.find(pair => pair.medium === 'image' && !pair.cloud_render_supported && pair.reasons.includes('cloud_render_unsupported')));
  assert.equal(pilot().summary.renders, 1);
  assert.equal(pilot().summary.totalSeconds, 3);
});

test('scope, batch ceiling, animation fields and source duration are independent', () => {
  const raw = { ...small, intro: { success: true, output: Array.from({ length: 141 }, (_, i) => entry(`in-${i}`)) } };
  const plan = buildPlan(raw, { ...assets, medium: 'video', category: 'intro', videoSourceSeconds: '24.5' });
  assert.deepEqual(plan.batches.map(batch => batch.seconds), [420, 3]);
  assert.deepEqual(addClipRequest(plan, plan.batches[0], plan.batches[0].clips[1], 'd'), {
    draft_id: 'd', intro_animation: 'in-1', intro_animation_duration: 1, start: 0, end: 3,
    target_start: 3, video_url: assets.videoUrl, width: 720, height: 1280, volume: 0, duration: 24.5,
  });
  const scoped = buildPlan(raw, { ...assets, medium: 'image', category: 'intro', limit: 2 });
  assert.equal(scoped.summary.pairs, 2);
  assert.deepEqual(addClipRequest(scoped, scoped.batches[0], scoped.batches[0].clips[1], 'd'), {
    draft_id: 'd', intro_animation: 'in-1', intro_animation_duration: 1, image_url: assets.imageUrl, start: 3, end: 6,
  });
  assert.equal(buildPlan(small, { medium: 'video', category: 'combo' }).summary.renders, 0);
  assert.throws(() => buildPlan(raw, { ...assets, clipsPerRender: 141 }), /--clips-per-render/);
  assert.throws(() => buildPlan(small, { ...assets, videoSourceSeconds: 2 }), /full source length/);
  for (const imageUrl of ['file:///tmp/p.png', 'https://secret@example.com/img', 'http://2130706433/img', 'http://foo.local/']) {
    assert.throws(() => buildPlan(small, { ...assets, imageUrl }), /public HTTP/);
  }
});

test('CLI plans without credentials, checks opt-in and refuses an exceeded cap or altered plan', async t => {
  const directory = await temp(t);
  const planFile = join(directory, 'plan.json');
  const out = join(directory, 'out');
  execFileSync(process.execPath, [script, 'plan', '--image-url', assets.imageUrl, '--video-url', assets.videoUrl, '--plan-file', planFile], options);
  const args = [script, 'run', '--plan-file', planFile, '--out-dir', out];
  const review = JSON.parse(execFileSync(process.execPath, [...args, '--dry-run'], options));
  assert.equal(review.renders, 5);
  assert.deepEqual(await readdir(directory), ['plan.json']);
  for (const [flags, error] of [
    [[], /requires both/], [['--submit'], /requires both/], [['--max-renders', '5'], /requires both/],
    [['--submit', '--max-renders', '0'], /must be an integer/],
    [['--submit', '--max-renders', '4'], /needs 5 new renders, exceeding/],
    [['--dry-run', '--submit'], /cannot be combined/],
  ]) {
    const failed = spawnSync(process.execPath, [...args, ...flags], options);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, error);
  }
  assert.deepEqual(await readdir(out), []);
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  plan.batches[0].seconds = 1;
  await writeFile(planFile, JSON.stringify(plan));
  const altered = spawnSync(process.execPath, [...args, '--dry-run'], options);
  assert.equal(altered.status, 1);
  assert.match(altered.stderr, /not canonical/);
});

test('offline plans accept combined or individual catalog response files', async t => {
  const directory = await temp(t);
  const combined = join(directory, 'catalog.json');
  await writeFile(combined, JSON.stringify(small));
  const separate = [];
  for (const [kind, entries] of Object.entries(small)) {
    const file = join(directory, `${kind}.json`);
    await writeFile(file, JSON.stringify({ success: true, output: entries }));
    separate.push(`--${kind}-catalog`, file);
  }
  const args = [script, 'dry-run', '--image-url', assets.imageUrl, '--video-url', assets.videoUrl, '--limit', '1'];
  const fromCombined = JSON.parse(execFileSync(process.execPath, [...args, '--catalog', combined], options));
  const fromSeparate = JSON.parse(execFileSync(process.execPath, [...args, ...separate], options));
  assert.deepEqual(fromCombined, fromSeparate);
  assert.equal(fromCombined.summary.pairs, 5);
});

test('API transport uses only the fixed host, refuses redirects and never reflects server secrets', async t => {
  const original = process.env.VECTCUT_API_KEY;
  t.after(() => { if (original === undefined) delete process.env.VECTCUT_API_KEY; else process.env.VECTCUT_API_KEY = original; });
  process.env.VECTCUT_API_KEY = 'offline-fake-key';
  const calls = [];
  const api = apiClient(async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/task_status')) return Response.json({ success: true, output: { status: 'PENDING', success: false } });
    if (url.endsWith('/generate_video')) throw new Error('offline-fake-key and signed URL');
    return Response.json({ success: true, output: [entry('example')] });
  });
  for (const name of ['intro', 'outro', 'combo']) await api(`get_${name}_animation_types`);
  assert.equal((await api('task_status', { task_id: 'id' })).status, 'PENDING');
  await assert.rejects(api('generate_video', {}), error => /redirect refused/.test(error.message) && !error.message.includes('offline-fake-key'));
  await assert.rejects(api('https://example.com', {}), /Unexpected/);
  assert.deepEqual(calls.map(({ init }) => init.method), ['GET', 'GET', 'GET', 'POST', 'POST']);
  for (const { url, init } of calls) {
    assert.match(url, /^https:\/\/open\.vectcut\.com\/cut_jianying\/[a-z_]+$/);
    assert.equal(init.headers.Authorization, 'Bearer offline-fake-key');
    assert.equal(init.redirect, 'error');
  }
});

test('records each mutation first and spaces only paid submits', async t => {
  const directory = await temp(t);
  const plan = buildPlan(small, { ...assets, medium: 'image', limit: 1 });
  const calls = [];
  const gaps = [];
  const clock = fakeClock();
  const makeApi = fakeApi(calls, async endpoint => {
    if (endpoint === 'task_status') return;
    const state = await readManifest(directory);
    assert.equal(state.batches.find(batch => batch.mutation).mutation.endpoint, endpoint);
    if (endpoint === 'generate_video') gaps.push(clock.now());
  });
  const manifest = await execute(plan, { directory, submit: true, maxRenders: 3, makeApi, ...clock,
    download: async (_, target) => writeFile(target, mp4, { flag: 'wx' }) });
  assert.deepEqual(gaps, [100000, 120100, 140200]);
  assert.deepEqual(manifest.batches.map(batch => [batch.stage, batch.taskId, batch.taskStatus]), [
    ['downloaded', 'task-1', 'SUCCESS'], ['downloaded', 'task-2', 'SUCCESS'], ['downloaded', 'task-3', 'SUCCESS'],
  ]);
  assert.deepEqual(calls.find(call => call.endpoint === 'generate_video').body, { draft_id: 'draft-1', resolution: '720P', framerate: '30' });
  assert.ok((await readdir(directory)).every(file => file === 'manifest.json' || file.endsWith('.mp4')));
  await execute(plan, { directory, submit: true, maxRenders: 3, makeApi: () => assert.fail('Should not make API client') });
});

test('ambiguous create, edit and generate calls are never replayed', async t => {
  for (const ambiguous of ['create_draft', 'add_image', 'generate_video']) {
    const directory = await temp(t);
    const calls = [];
    const makeApi = fakeApi(calls, endpoint => { if (endpoint === ambiguous) throw new Error('fake connection failure'); });
    const plan = pilot();
    await assert.rejects(execute(plan, { directory, submit: true, maxRenders: 1, makeApi }), /unconfirmed/);
    const [state] = (await readManifest(directory)).batches;
    assert.equal(state.mutation.state, 'unconfirmed');
    assert.equal(state.mutation.endpoint, ambiguous);
    assert.equal(state.taskId, null);
    assert.equal(state.draftId, ambiguous === 'create_draft' ? null : 'draft-1');
    const count = calls.length;
    await assert.rejects(execute(plan, { directory, submit: true, maxRenders: 1, makeApi }), /Reconcile manually/);
    await execute(plan, { directory, makeApi });
    assert.equal(calls.length, count);
  }
});

test('resume retries only a known task, records terminal states, and recovers a published file', async t => {
  for (const outcome of ['FAILURE', 'SUCCESS', 'published']) {
    const directory = await temp(t);
    const calls = [];
    const first = fakeApi(calls, () => {}, () => outcome === 'FAILURE' ? { status: 'FAILURE' } : { status: 'SUCCESS', result: resultUrl });
    const plan = pilot();
    await execute(plan, { directory, submit: true, maxRenders: 1, makeApi: first, download: async (_, path) => {
      if (outcome === 'published') await writeFile(path, mp4, { flag: 'wx' });
      throw new Error('Simulated interruption');
    } });
    const later = [];
    const manifest = await execute(plan, { directory, makeApi: fakeApi(later), download: async (_, path) => writeFile(path, mp4, { flag: 'wx' }) });
    assert.deepEqual(later.map(item => item.endpoint), outcome === 'SUCCESS' ? ['task_status'] : []);
    assert.equal(manifest.batches[0].stage, outcome === 'FAILURE' ? 'failed' : 'downloaded');
  }
});

test('pending tasks poll at 30 second intervals', async t => {
  const directory = await temp(t);
  const clock = fakeClock();
  const polls = [];
  const makeApi = fakeApi([], () => {}, () => {
    polls.push(clock.now());
    return polls.length < 3 ? { status: 'PENDING', success: false } : { status: 'SUCCESS', result: resultUrl };
  });
  await execute(pilot(), { directory, submit: true, maxRenders: 1, makeApi, ...clock, download: async (_, path) => writeFile(path, mp4) });
  assert.deepEqual(polls, [100000, 130000, 160000]);
});

test('output directory must be empty, real and unlocked before cloud work', async t => {
  const directory = await temp(t);
  const real = join(directory, 'real');
  const linked = join(directory, 'link');
  await mkdir(real);
  await symlink(real, linked);
  const settings = { submit: true, maxRenders: 1, makeApi: () => assert.fail('Should not contact cloud') };
  await assert.rejects(execute(pilot(), { directory: linked, ...settings }), /not a link/);
  await writeFile(join(real, 'keep'), 'do not overwrite');
  await assert.rejects(execute(pilot(), { directory: real, ...settings }), /empty output directory/);
  await mkdir(join(real, '.run-lock'));
  await assert.rejects(execute(pilot(), { directory: real, ...settings }), /directory is locked/);
});

test('MP4 download follows public redirects without auth, rejects HTML and never overwrites', async t => {
  const directory = await temp(t);
  const path = join(directory, 'batch.mp4');
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(url);
    assert.deepEqual(Object.keys(init.headers), ['Accept']);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'manual');
    return calls.length === 1 ? Response.redirect('https://cdn.example.com/render', 302) :
      new Response(mp4, { headers: { 'Content-Type': 'video/mp4' } });
  };
  await downloadMp4('http://example.com/result.mp4?signature=fake', path, fetch);
  assert.deepEqual(await readFile(path), mp4);
  assert.equal(calls.length, 2);
  await assert.rejects(downloadMp4(resultUrl, path, fetch), /already exists/);
  const invalid = join(directory, 'invalid.mp4');
  await assert.rejects(downloadMp4(resultUrl, invalid, async () => new Response('<html>not MP4</html>',
    { headers: { 'Content-Type': 'application/octet-stream' } })), /complete MP4/);
  await assert.rejects(downloadMp4(resultUrl, invalid, async () => Response.redirect('http://localhost/private', 302)), /public HTTP/);
  await assert.rejects(downloadMp4(resultUrl, invalid, async () => Response.redirect('http://cdn.example.com/render', 302)), /HTTPS to HTTP/);
  assert.deepEqual(await readdir(directory), ['batch.mp4']);
});
