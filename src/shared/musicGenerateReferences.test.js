import { describe, expect, it } from 'vitest';
import {
  MUSIC_REFERENCE_MAX_BYTES, buildMusicReferences, getMusicReferenceCounts,
  getMusicReferenceError, getMusicReferenceRules, getMusicReferencesError,
} from './musicGenerateReferences';
import { LEGACY_SEED_AUDIO_MODEL } from './seedAudioRequest';

const audio = (index, overrides = {}) => ({
  name: `ref${index}.mp3`, slotId: 'music_reference_audio',
  sourcePath: `/tmp/ref${index}.mp3`, durationSeconds: 30,
  size: MUSIC_REFERENCE_MAX_BYTES, ...overrides,
});
const voice = { kind: 'voice_id', voiceId: 'gv_1' };
const image = { name: 'ref.webp', slotId: 'music_reference_image', sourcePath: '/tmp/ref.webp' };

describe('音频生成参考素材规则', () => {
  it('默认支持六条音频，音色ID占用一个参考音频名额', () => {
    const items = Array.from({ length: 6 }, (_, index) => audio(index));
    expect(getMusicReferencesError(items)).toBe('');
    expect(getMusicReferenceError(audio(7), items)).toContain('6 条');
    expect(getMusicReferenceError(voice, items)).toContain('6 条');
    const withVoice = [voice, ...items.slice(1)];
    expect(getMusicReferenceCounts(withVoice)).toEqual({ audio: 5, image: 0, voice: 1 });
    expect(getMusicReferencesError(withVoice)).toBe('');
    expect(getMusicReferenceError(audio(7), withVoice)).toContain('6 条');
    expect(getMusicReferenceError({ ...voice, voiceId: 'gv_2' }, withVoice)).toContain('1 个');
  });
  it('默认音频支持 15MiB、时长 2–30 秒；图片仍为 10MiB', () => {
    const maxAudioBytes = 15 * 1024 * 1024;
    for (const durationSeconds of [2, 30]) {
      expect(getMusicReferenceError(audio(1, { size: maxAudioBytes, durationSeconds }))).toBe('');
    }
    expect(getMusicReferenceError(audio(1, { durationSeconds: 1.99 }))).toContain('2 秒');
    expect(getMusicReferenceError(audio(1, { durationSeconds: 30.01 }))).toContain('30 秒');
    expect(getMusicReferenceError(audio(1, { durationSeconds: 0 }))).toBe('');
    expect(getMusicReferenceError(audio(1, { size: maxAudioBytes + 1 }))).toContain('15MiB');
    expect(getMusicReferenceError({ ...image, size: MUSIC_REFERENCE_MAX_BYTES })).toBe('');
    expect(getMusicReferenceError({ ...image, size: MUSIC_REFERENCE_MAX_BYTES + 1 })).toContain('10MiB');
  });
  it('新任务只允许 WAV/MP3，包括使用 1.0 别名的请求', () => {
    expect(getMusicReferenceRules().audioAccept).toBe('.wav,.mp3');
    expect(getMusicReferenceRules(LEGACY_SEED_AUDIO_MODEL)).toBe(getMusicReferenceRules());
    for (const extension of ['wav', 'mp3']) {
      expect(getMusicReferenceError(audio(1, { name: `ref.${extension.toUpperCase()}` }))).toBe('');
    }
    for (const extension of ['pcm', 'ogg_opus', 'ogg', 'opus']) {
      const item = audio(1, { name: `ref.${extension}` });
      expect(getMusicReferenceError(item)).toBe('参考音频仅支持 wav/mp3');
      expect(getMusicReferenceError(item, [], LEGACY_SEED_AUDIO_MODEL)).toBe('参考音频仅支持 wav/mp3');
    }
  });
  it('使用 1.0 别名时应用 1.5 的数量、时长和大小限制', () => {
    const items = [voice, ...Array.from({ length: 5 }, (_, index) => audio(index))];
    expect(getMusicReferencesError(items, LEGACY_SEED_AUDIO_MODEL)).toBe('');
    expect(getMusicReferenceError(audio(6), items, LEGACY_SEED_AUDIO_MODEL)).toContain('6 条');
    expect(getMusicReferenceError(audio(1, { durationSeconds: 1.99 }), [], LEGACY_SEED_AUDIO_MODEL)).toContain('2 秒');
    expect(getMusicReferenceError(audio(1, { durationSeconds: 30.01 }), [], LEGACY_SEED_AUDIO_MODEL)).toContain('30 秒');
    expect(getMusicReferenceError(audio(1, { size: 15 * 1024 * 1024 + 1 }), [], LEGACY_SEED_AUDIO_MODEL)).toContain('15MiB');
  });
  it.each(['seed-audio-2.0', 1.5])('不允许为未知模型 %s 校验新任务（即使没有素材）', (model) => {
    expect(() => getMusicReferenceRules(model)).toThrow('Invalid parameter: model');
    expect(getMusicReferencesError([], model)).toContain('Invalid parameter: model');
    expect(getMusicReferenceError(audio(1), [], model)).toContain('Invalid parameter: model');
  });
  it.each(['jpeg', 'jpg', 'png', 'webp'])('允许图片扩展名 %s', (extension) => {
    expect(getMusicReferenceError({ ...image, name: `ref.${extension}` })).toBe('');
  });
  it('拒绝不支持的格式', () => {
    expect(getMusicReferenceError(audio(1, { name: 'ref.m4a' }))).toContain('wav/mp3');
    expect(getMusicReferenceError({ ...image, name: 'ref.gif' })).toContain('jpeg/png');
  });
  it('图片最多一张，且不能与音频或音色混用', () => {
    expect(getMusicReferencesError([image])).toBe('');
    expect(getMusicReferencesError([image, image])).toContain('1 张');
    for (const item of [audio(1), voice]) {
      expect(getMusicReferencesError([image, item])).toContain('同时使用');
      expect(getMusicReferencesError([item, image])).toContain('同时使用');
    }
  });
  it('提交时用附件标记替代手选文件的原始路径', () => {
    const picked = { ...audio(1), uid: 'picked' };
    const pasted = { ...audio(2), uid: 'pasted', sourcePath: '' };
    expect(buildMusicReferences([picked, pasted], new Set(['picked', 'pasted']))).toEqual([
      { audio_url: 'local-attachment:picked' }, { audio_url: 'local-attachment:pasted' },
    ]);
  });
  it('音频顺序不受音色卡片位置影响，分别构造参考条目', () => {
    expect(buildMusicReferences([voice, audio(2), audio(1)])).toEqual([
      { audio_url: '/tmp/ref2.mp3' }, { audio_url: '/tmp/ref1.mp3' }, { voice_id: 'gv_1' },
    ]);
  });
});
