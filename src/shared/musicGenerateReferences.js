import { resolveSeedAudioSubmissionModel } from './seedAudioRequest';

const MIB = 1024 * 1024;
export const MUSIC_REFERENCE_MAX_BYTES = 10 * MIB;
export const MUSIC_IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp';

const extensions = ['wav', 'mp3'];
const currentRules = {
  extensions,
  formatLabel: extensions.join('/'),
  audioAccept: extensions.map((extension) => `.${extension}`).join(','),
  maxAudio: 6,
  maxAudioMiB: 15,
  minDurationSeconds: 2,
  maxDurationSeconds: 30,
};
export const getMusicReferenceRules = (model) => {
  resolveSeedAudioSubmissionModel(model);
  return currentRules;
};

// Recognize old audio types so a new submission gets a format-specific error.
const audioExtensions = new Set([...extensions, 'pcm', 'ogg', 'opus', 'ogg_opus']);
const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'webp']);
const extensionOf = (item) => String(item?.name || item?.originFileObj?.name || '')
  .split('.').pop().toLowerCase();

export const getMusicReferenceKind = (item) => {
  if (item?.kind === 'voice_id' || item?.slotId === 'music_reference_voice_id') return 'voice';
  if (item?.slotId === 'music_reference_audio') return 'audio';
  if (item?.slotId === 'music_reference_image') return 'image';
  const extension = extensionOf(item);
  if (audioExtensions.has(extension)) return 'audio';
  if (imageExtensions.has(extension)) return 'image';
  return '';
};

export const getMusicReferenceCounts = (items = []) => items.reduce((counts, item) => {
  const kind = getMusicReferenceKind(item);
  if (kind) counts[kind] += 1;
  return counts;
}, { audio: 0, image: 0, voice: 0 });

const validateMusicReference = (item, existing, rules) => {
  const kind = getMusicReferenceKind(item);
  const counts = getMusicReferenceCounts(existing);
  const size = Number(item?.size ?? item?.originFileObj?.size ?? 0);
  if (!kind) return `参考音频支持 ${rules.formatLabel}，参考图片支持 jpeg/png/webp`;
  if (kind === 'image' && !imageExtensions.has(extensionOf(item))) return '参考图片仅支持 jpeg/png/webp';
  if (kind === 'image' && size > MUSIC_REFERENCE_MAX_BYTES) return '参考图片大小不能超过 10MiB';
  if (kind === 'audio') {
    if (!rules.extensions.includes(extensionOf(item))) return `参考音频仅支持 ${rules.formatLabel}`;
    if (size > rules.maxAudioMiB * MIB) return `单条参考音频大小不能超过 ${rules.maxAudioMiB}MiB`;
    const duration = Number(item?.durationSeconds || 0);
    if (duration > rules.maxDurationSeconds) return `单条参考音频时长不能超过 ${rules.maxDurationSeconds} 秒`;
    // Local uploads probe duration before attaching. Remote templates may not expose duration metadata.
    if (duration > 0 && duration < rules.minDurationSeconds) return `单条参考音频时长不能少于 ${rules.minDurationSeconds} 秒`;
  }
  if (kind === 'image' && (counts.audio || counts.voice)) return '参考图片不能与参考音频或音色ID同时使用';
  if (kind !== 'image' && counts.image) return '参考音频或音色ID不能与参考图片同时使用';
  if (kind === 'image' && counts.image >= 1) return '最多上传 1 张参考图片';
  if (kind === 'voice' && counts.voice >= 1) return '最多选择 1 个音色ID';
  if (kind !== 'image' && counts.audio + counts.voice >= rules.maxAudio) {
    return `参考音频和音色ID合计最多 ${rules.maxAudio} 条`;
  }
  return '';
};

export const getMusicReferenceError = (item, existing = [], model) =>
  getMusicReferencesError([item], model, existing);

export const getMusicReferencesError = (items = [], model, existing = []) => {
  let rules;
  try {
    rules = getMusicReferenceRules(model);
  } catch (error) {
    return error.message;
  }
  const accepted = [...existing];
  for (const item of items) {
    const error = validateMusicReference(item, accepted, rules);
    if (error) return error;
    accepted.push(item);
  }
  return '';
};

export const buildMusicReferences = (items = [], pendingLocalUids = new Set()) => {
  // Audio numbering follows audio upload order, independent of the voice card position.
  const audio = [];
  const image = [];
  const voice = [];
  items.forEach((item) => {
    const kind = getMusicReferenceKind(item);
    const uid = String(item?.uid || '').trim();
    const url = String(item?.url || (uid && pendingLocalUids.has(uid) ? `local-attachment:${uid}` : item?.sourcePath) || '').trim();
    if (kind === 'audio' && url) audio.push({ audio_url: url });
    if (kind === 'image' && url) image.push({ image_url: url });
    if (kind === 'voice' && item?.voiceId && voice.length === 0) voice.push({ voice_id: item.voiceId });
  });
  // The relay maps the global voice_id to the upstream speaker ID.
  return [...audio, ...voice, ...image];
};
