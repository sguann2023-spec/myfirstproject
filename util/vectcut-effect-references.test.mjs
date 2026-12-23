import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPlan, main } from './vectcut-effect-references.mjs';

const script = fileURLToPath(new URL('./vectcut-effect-references.mjs', import.meta.url));
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const effects = await readJson(new URL('../src/main/mcpServers/video-effects/official-catalog.json', import.meta.url));
const transitions = await readJson(new URL('../src/main/mcpServers/video-transitions/official-catalog.json', import.meta.url));
const cloud = transitions.filter(item => item.cloud_render_supported).map(item => item.name);
const large = { scene: effects.scene.slice(0, 100).reverse(), character: effects.character.slice(0, 50), transition: cloud.slice(0, 100).reverse() };
const small = { scene: large.scene.slice(0, 2), character: large.character.slice(0, 1), transition: large.transition.slice(0, 2) };
const assets = { videoUrl: 'https://example.com/sample.mp4', imageUrl: 'https://example.com/other.jpg' };
const canvas = { width: 720, height: 1280 };
const render = { resolution: '720P', framerate: '30' };
const fakeKey = 'offline-only-fake';
const api = 'https://open.vectcut.com/cut_jianying/';
const signed = 'https://cdn.example.com/render.mp4?signature=private';
const mp4 = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
const ok = (output, extra) => Response.json({ success: true, output, ...extra });
const success = { status: 'SUCCESS', task_id: 'task-1', result: signed };
const unexpected = async () => assert.fail('Unexpected network request');

test('100/50 effects use contiguous, muted source trims and separate, ordered effect slots', () => {
  const plan = buildPlan(large, { ...assets, videoSourceSeconds: '10.5' });
  assert.deepEqual(plan.canvas, canvas);
  assert.deepEqual(plan.render, render);
  assert.deepEqual(Object.keys(plan.groups), ['scene', 'character', 'transition']);
  for (const [group, count] of [['scene', 100], ['character', 50]]) {
    const { clips, seconds, edits } = plan.groups[group];
    assert.deepEqual([clips, seconds, edits.length], [count, count * 3, count * 2]);
    for (let i = 0; i < count; i++) {
      assert.deepEqual(edits[i], { action: 'add_video', body: {
        ...canvas, track_name: 'video_main', video_url: assets.videoUrl, start: 0, end: 3, target_start: i * 3, volume: 0,
      } });
      assert.deepEqual(edits[i + count], { action: 'add_effect', body: {
        ...canvas, track_name: 'effect_main', effect_category: group, effect_type: large[group][i], start: i * 3, end: i * 3 + 3,
      } });
    }
  }
});

test('100 cuts use 101 alternating clips on one track, exactly one 0.8s transition per cut and no final transition', () => {
  const { clips, seconds, edits } = buildPlan(large, assets).groups.transition;
  assert.deepEqual([clips, seconds, edits.length], [101, 303, 101]);
  for (const [i, { action, body }] of edits.entries()) {
    assert.equal(action, i % 2 ? 'add_image' : 'add_video');
    assert.deepEqual(body, { ...canvas, track_name: 'video_main',
      ...(i % 2 ? { image_url: assets.imageUrl, start: i * 3, end: i * 3 + 3 }
        : { video_url: assets.videoUrl, start: 0, end: 3, target_start: i * 3, volume: 0 }),
      ...(i === 100 ? {} : { transition: large.transition[i], transition_duration: 0.8 }),
    });
  }
  const incoming = buildPlan(small, { ...assets, transitionSide: 'incoming' }).groups.transition.edits;
  assert.deepEqual(incoming.map(edit => edit.body.transition), [undefined, ...small.transition]);
  assert.equal('transition_duration' in incoming[0].body, false);
  assert.throws(() => buildPlan(small, { ...assets, transitionSide: 'both' }), /side/);
});

test('only exact supported names in the right category pass, with strict caps and no silent skips', () => {
  for (const selection of [null, [], { scene: [] }, { ...small, other: [] }, { ...small, scene: 'name' },
    { ...small, character: [null] }, { ...small, scene: ['unknown'] }, { ...small, scene: [` ${large.scene[0]}`] },
    { ...small, character: [effects.scene.find(name => !effects.character.includes(name))] },
    { ...small, transition: [transitions.find(item => !item.cloud_render_supported).name] },
    { scene: [], character: [], transition: [] }]) {
    assert.throws(() => buildPlan(selection, assets), /Selection|array|unsupported|at least one/);
  }
  for (const [group, all] of Object.entries({ ...effects, transition: cloud })) {
    assert.throws(() => buildPlan({ ...small, [group]: [all[0], all[0]] }, assets), /Duplicate/);
    assert.throws(() => buildPlan({ ...small, [group]: all.slice(0, large[group].length + 1) }, assets), /at most/);
  }
  const shared = effects.scene.find(name => effects.character.includes(name));
  assert.deepEqual(Object.keys(buildPlan({ scene: [shared], character: [shared], transition: [] }, { videoUrl: assets.videoUrl }).groups),
    ['scene', 'character']);
});

test('requires distinct public sample URLs, and sufficient source duration when supplied', () => {
  for (const url of [undefined, './a', 'file:///tmp/sample', 'https://user:secret@example.com/v', 'http://localhost/v',
    'http://example.com/#hash', 'http://127.0.0.1/v', 'http://2130706433/v', 'https://[::1]/', 'https://host.internal./v']) {
    assert.throws(() => buildPlan(small, { ...assets, videoUrl: url }), /public HTTP/);
    assert.throws(() => buildPlan(small, { ...assets, imageUrl: url }), /public HTTP|distinct/);
  }
  assert.throws(() => buildPlan(small, { ...assets, imageUrl: 'https://EXAMPLE.COM:443/sample.mp4' }), /distinct/);
  for (const videoSourceSeconds of [0, 'NaN', 2.999, Infinity]) {
    assert.throws(() => buildPlan(small, { ...assets, videoSourceSeconds }), /at least 3/);
  }
});

async function workspace(t, selection = small) {
  const root = await mkdtemp(join(tmpdir(), 'vectcut-effect-test-'));
  // Substitute the entire environment, never inspect the caller's key. No live transport.
  const original = process.env;
  process.env = { VECTCUT_API_KEY: fakeKey };
  t.mock.method(globalThis, 'fetch', unexpected);
  t.after(async () => { process.env = original; await rm(root, { recursive: true, force: true }); });
  const file = join(root, 'selection.json');
  const dir = join(root, 'capture');
  await writeFile(file, JSON.stringify(selection));
  const directory = ['--directory', dir];
  const prepare = ['prepare', ...directory, '--selection', file, '--video-url', assets.videoUrl, '--image-url', assets.imageUrl];
  const submit = (group = 'scene') => ['submit', ...directory, '--group', group, '--confirm-one-render'];
  const resume = (group = 'scene') => ['resume', ...directory, '--group', group];
  const plan = join(dir, 'plan.json');
  const state = join(dir, 'state.json');
  return { root, dir, file, prepare, submit, resume, plan, state, entry: async (group = 'scene') => (await readJson(state)).groups[group] };
}

function fakeCloud(handler) {
  const calls = [];
  let drafts = 0;
  let tasks = 0;
  let time = 1_000;
  const waits = [];
  const reports = [];
  const fetchImpl = async (url, init) => {
    const action = url.startsWith(api) ? url.slice(api.length) : 'download';
    const body = init.body ? JSON.parse(init.body) : null;
    const call = { action, body, url, init };
    calls.push(call);
    const response = await handler?.(call);
    if (response !== undefined) return response;
    switch (action) {
      case 'create_draft': return ok({ draft_id: `draft-${++drafts}` });
      case 'add_video': case 'add_image': case 'add_effect': return ok({ draft_id: body.draft_id });
      case 'generate_video': return ok({ task_id: `task-${++tasks}`, billing: 0 });
      case 'task_status': return ok({ ...success, task_id: body.task_id });
      case 'download': return new Response(mp4, { headers: { 'Content-Type': 'video/mp4' } });
      default: assert.fail(`Unexpected action ${action}`);
    }
  };
  return { calls, waits, reports, fetchImpl, now: () => time, wait: async ms => { waits.push(ms); time += ms; }, report: info => reports.push(info) };
}

test('offline CLI writes a reviewable, non-overwritable plan and only nonempty groups, without credentials', async t => {
  const w = await workspace(t, { ...small, transition: [] });
  const output = execFileSync(process.execPath, [script, ...w.prepare.slice(0, -2)], { env: {}, encoding: 'utf8' });
  const summary = JSON.parse(output);
  assert.equal(summary.max_renders, 2);
  assert.deepEqual(summary.groups.scene, { names: 2, clips: 2, seconds: 6, edits: 4 });
  assert.deepEqual(Object.keys((await readJson(w.state)).groups), ['scene', 'character']);
  assert.equal((await readJson(w.plan)).options.imageUrl, null);
  assert.equal(output.includes(assets.videoUrl), false);
  assert.deepEqual((await readdir(w.dir)).sort(), ['plan.json', 'state.json']);
  await assert.rejects(main(w.prepare), /empty directory/);
  await assert.rejects(main(w.submit('transition')), /not selected/);
  const link = join(w.root, 'link');
  await symlink(w.dir, link);
  await assert.rejects(main(['resume', '--directory', link, '--group', 'scene']), /not a link/);
  await mkdir(join(w.dir, '.run-lock'));
  await assert.rejects(main(w.submit()), /locked/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

test('enforces one explicit group and paid opt-in, env-only key, and canonical outgoing plan before mutations', async t => {
  const w = await workspace(t);
  const cloud = fakeCloud();
  process.env = {};
  await main(w.prepare, cloud);
  for (const args of [w.submit().slice(0, -1), w.submit('all'), w.submit('__proto__'), ['submit', '--directory', w.dir, '--confirm-one-render'],
    [...w.submit(), '--group', 'character'], [...w.submit(), '--confirm-one-render'], [...w.submit(), '--api-key', fakeKey],
    [...w.resume(), '--confirm-one-render'], [...w.prepare, '--transition-side', 'incoming']]) {
    await assert.rejects(main(args, cloud), /requires|Duplicate|Unknown option/);
  }
  await assert.rejects(main(w.submit(), cloud), /VECTCUT_API_KEY/);
  process.env.VECTCUT_API_KEY = fakeKey;
  await assert.rejects(main(w.resume(), cloud), /confirmed task/);
  const changed = buildPlan(small, { ...assets, transitionSide: 'incoming' });
  const contents = `${JSON.stringify(changed, null, 2)}\n`;
  await writeFile(w.plan, contents);
  await assert.rejects(main(w.submit('transition'), cloud), /changed/);
  const state = await readJson(w.state);
  state.plan_hash = createHash('sha256').update(contents).digest('hex');
  await writeFile(w.state, JSON.stringify(state));
  await assert.rejects(main(w.submit('transition'), cloud), /canonical/);
  assert.deepEqual(cloud.calls, []);
});

test('journals each request before sending; submits exactly the selected group once, spaces paid calls, never polls', async t => {
  const w = await workspace(t);
  await main(w.prepare);
  let group = 'scene';
  const cloud = fakeCloud(async ({ action }) => {
    const entry = await w.entry(group);
    assert.equal(entry.stage, 'submitting');
    assert.equal(entry.mutation.action, action);
    assert.equal(entry.mutation.status, 'in_flight');
    if (action.startsWith('add_')) assert.equal(entry.mutation.index, entry.edits_added);
  });
  const plan = await readJson(w.plan);
  for (const [i, name] of ['scene', 'character', 'transition'].entries()) {
    group = name;
    const start = cloud.calls.length;
    const result = await main(w.submit(group), cloud);
    assert.equal(result.stage, 'submitted');
    assert.equal(result.task_id, `task-${i + 1}`);
    assert.equal(result.billing.total_consumed_points, 0);
    const calls = cloud.calls.slice(start);
    const draft_id = `draft-${i + 1}`;
    assert.deepEqual(calls.map(call => call.action), ['create_draft', ...plan.groups[group].edits.map(edit => edit.action), 'generate_video']);
    assert.deepEqual(calls[0].body, { ...canvas, name: calls[0].body.name });
    assert.deepEqual(calls.slice(1, -1).map(call => call.body), plan.groups[group].edits.map(edit => ({ draft_id, ...edit.body })));
    assert.deepEqual(calls.at(-1).body, { draft_id, ...render });
    for (const { action, url, init } of calls) {
      assert.equal(url, `${api}${action}`);
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, `Bearer ${fakeKey}`);
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
    }
    await assert.rejects(main(w.submit(group), cloud), /fresh prepared/);
    assert.equal(cloud.calls.length, start + calls.length);
    if (i === 0) assert.equal((await w.entry('transition')).stage, 'prepared');
  }
  assert.deepEqual(cloud.waits, [20_100, 20_100]);
  assert.ok(!(await readFile(w.state, 'utf8')).includes(fakeKey));
});

test('missing IDs, mismatched receipts, rejected requests and ambiguous mutations stop without replay or recirculating secrets', async t => {
  const w = await workspace(t);
  for (const [i, [failure, respond]] of [
    ['create_draft', () => ok({})], ['create_draft', () => ok({ draft_id: fakeKey })],
    ['add_video', () => ok({ material_id: 'not-a-draft' })], ['add_image', () => ok({ success: false, draft_id: 'draft-1' })],
    ['add_effect', () => ok({ draft_id: 'wrong' })], ['add_effect', () => new Response(fakeKey, { status: 500 })],
    ['generate_video', () => ok({})], ['generate_video', () => ok({ task_id: 'task-1', draft_id: 'wrong' })],
    ['generate_video', () => ok({ task_id: 'invalid/id' })], ['generate_video', () => new Response(fakeKey)],
    ['generate_video', () => { throw new Error(`${fakeKey} ${signed}`); }],
  ].entries()) {
    const dir = join(w.root, `attempt-${i}`);
    const group = failure === 'add_image' ? 'transition' : 'character';
    const at = args => args.map(value => value === w.dir ? dir : value);
    const cloud = fakeCloud(({ action }) => action === failure ? respond() : undefined);
    await main(at(w.prepare), cloud);
    await assert.rejects(main(at(w.submit(group)), cloud), error => /unconfirmed/.test(error.message) && !error.message.includes(fakeKey));
    const contents = await readFile(join(dir, 'state.json'), 'utf8');
    assert.ok(!contents.includes(fakeKey) && !contents.includes(signed));
    const entry = JSON.parse(contents).groups[group];
    assert.equal(entry.stage, 'blocked');
    assert.equal(entry.task_id, null);
    assert.equal(entry.mutation.action, failure);
    assert.equal(entry.mutation.status, 'unconfirmed');
    assert.equal(cloud.calls.at(-1).action, failure);
    const count = cloud.calls.length;
    await assert.rejects(main(at(w.submit(group)), cloud), /fresh prepared/);
    await assert.rejects(main(at(w.resume(group)), cloud), /confirmed task/);
    assert.equal(cloud.calls.length, count);
  }
});

for (const duplicate of ['draft_id', 'task_id']) {
  test(`duplicate ${duplicate} across groups blocks the attempted submission, but not resume for the known task`, async t => {
    const w = await workspace(t);
    await main(w.prepare);
    const cloud = fakeCloud();
    await main(w.submit(), cloud);
    const duplicateReceipt = fakeCloud(({ action }) => {
      if (duplicate === 'task_id' && action === 'create_draft') return ok({ draft_id: 'draft-2' });
    });
    await assert.rejects(main(w.submit('character'), duplicateReceipt), /already belongs/);
    assert.equal(duplicateReceipt.calls.at(-1).action, duplicate === 'draft_id' ? 'create_draft' : 'generate_video');
    assert.equal((await w.entry('character')).stage, 'blocked');
    await assert.rejects(main(w.submit('transition'), cloud), /Reconcile manually/);
    assert.equal((await main(w.resume(), cloud)).stage, 'downloaded');
  });
}

test('a crash with an in-flight mutation or malformed task state cannot trigger more calls', async t => {
  const w = await workspace(t);
  await main(w.prepare);
  const state = await readJson(w.state);
  const cloud = fakeCloud();
  const entry = state.groups.scene;
  Object.assign(entry, { stage: 'submitting', draft_id: 'draft-1', edits_added: 4, mutation: { action: 'generate_video', status: 'in_flight' } });
  await writeFile(w.state, JSON.stringify(state));
  await assert.rejects(main(w.submit(), cloud), /fresh prepared/);
  await assert.rejects(main(w.submit('character'), cloud), /Reconcile manually/);
  await assert.rejects(main(w.resume(), cloud), /confirmed task/);
  Object.assign(entry, { stage: 'rendered', mutation: null, task_id: 'task-1', task_status: 'PENDING' });
  await writeFile(w.state, JSON.stringify(state));
  await assert.rejects(main(w.resume(), cloud), /confirmed task/);
  assert.deepEqual(cloud.calls, []);
});

test('resume polls only known tasks, retains latest progress and cost, and downloads separately with no authorization', async t => {
  const w = await workspace(t);
  await main(w.prepare);
  const submitted = fakeCloud();
  await main(w.submit(), submitted);
  await main(w.submit('character'), submitted);
  let polls = 0;
  const cloud = fakeCloud(({ action }) => {
    if (action === 'task_status' && ++polls === 1) {
      return ok({ success: false, task_id: 'task-1', status: 'PROCESSING', progress: '27%', billing: 6, cost: 0 });
    }
    if (action === 'task_status' && polls === 2) return ok({ ...success, progress: null }, { billing: { total_consumed_points: '6' } });
  });
  const first = await main(w.resume(), cloud);
  const second = await main(w.resume('character'), cloud);
  assert.equal(first.stage, 'downloaded');
  assert.equal(first.progress, 27);
  assert.deepEqual(first.billing, { total_consumed_points: 6, currency: 'points' });
  assert.equal(first.cost, 0);
  assert.notEqual(dirname(first.output), dirname(second.output));
  assert.deepEqual(cloud.waits, [15_000]);
  assert.deepEqual(cloud.calls.map(call => call.action), ['task_status', 'task_status', 'download', 'task_status', 'download']);
  assert.deepEqual(cloud.calls.filter(c => c.action === 'task_status').map(c => c.body), [{ task_id: 'task-1' }, { task_id: 'task-1' }, { task_id: 'task-2' }]);
  for (const { init, url } of cloud.calls.filter(call => call.action === 'download')) {
    assert.equal(url, signed);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(Object.keys(init.headers), ['Accept']);
  }
  for (const { output } of [first, second]) {
    assert.deepEqual(await readFile(output), mp4);
    assert.equal((await lstat(dirname(output))).mode & 0o077, 0);
    assert.equal((await lstat(output)).mode & 0o077, 0);
  }
  const journal = await readFile(w.state, 'utf8');
  assert.ok(!journal.includes(signed) && !journal.includes(fakeKey));
  process.env = {};
  assert.deepEqual(await main(w.resume(), cloud), first);
  assert.equal(cloud.calls.length, 5);
});

test('status errors and timeout are resumable, terminal failure retains costs and cannot trigger another render', async t => {
  const w = await workspace(t);
  await main(w.prepare);
  await main(w.submit(), fakeCloud());
  for (const [output, error] of [[{ ...success, task_id: 'wrong' }, /mismatched/], [{ ...success, status: 'unknown' }, /unexpected/]]) {
    const cloud = fakeCloud(() => ok(output));
    await assert.rejects(main(w.resume(), cloud), error);
    assert.deepEqual(cloud.calls.map(c => c.action), ['task_status']);
    assert.equal((await w.entry()).stage, 'submitted');
  }
  const pending = fakeCloud(() => ok({ status: 'PENDING', progress: 0, task_id: 'task-1' }));
  await assert.rejects(main(w.resume(), pending), /pending after 15 minutes/);
  assert.equal(pending.calls.length, 60);
  assert.equal((await w.entry()).progress, 0);
  const failed = fakeCloud(() => ok({ status: 'FAILURE', success: false, billing: { points_consumed: 2.5 }, cost: '1.25' }));
  await assert.rejects(main(w.resume(), failed), /FAILURE/);
  const entry = await w.entry();
  assert.equal(entry.stage, 'failed');
  assert.equal(entry.billing.total_consumed_points, 2.5);
  assert.equal(entry.cost, 1.25);
  await assert.rejects(main(w.resume(), failed), /ended unsuccessfully/);
  await assert.rejects(main(w.submit(), failed), /fresh prepared/);
  assert.equal(failed.calls.length, 1);
});

test('bad results never overwrite a file; recovery re-queries the known task or recognizes an already published MP4', async t => {
  const w = await workspace(t);
  await main(w.prepare);
  await main(w.submit(), fakeCloud());
  for (const result of [undefined, 'http://example.com/insecure.mp4', 'https://localhost/private']) {
    const cloud = fakeCloud(() => ok({ ...success, result }));
    await assert.rejects(main(w.resume(), cloud), /download/);
    assert.deepEqual(cloud.calls.map(c => c.action), ['task_status']);
  }
  const broken = fakeCloud(({ action }) => action === 'download' ? new Response('not a movie') : undefined);
  await assert.rejects(main(w.resume(), broken), /download/);
  const rendered = await w.entry();
  assert.equal(rendered.stage, 'rendered');
  const old = join(w.dir, rendered.result_directory);
  assert.deepEqual(await readdir(old), []);
  const retry = fakeCloud();
  const result = await main(w.resume(), retry);
  assert.deepEqual(retry.calls.map(c => c.action), ['task_status', 'download']);
  assert.notEqual(dirname(result.output), old);
  const state = await readJson(w.state);
  state.groups.scene.stage = 'rendered'; // Simulate interruption after atomic publication.
  await writeFile(w.state, JSON.stringify(state));
  process.env = {};
  assert.equal((await main(w.resume(), retry)).stage, 'downloaded');
  await rm(result.output);
  await symlink(w.plan, result.output);
  await assert.rejects(main(w.resume(), retry), /regular MP4/);
  assert.equal(retry.calls.length, 2);
});
