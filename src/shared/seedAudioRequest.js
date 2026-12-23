export const DEFAULT_SEED_AUDIO_MODEL = 'seed-audio-1.5';
export const LEGACY_SEED_AUDIO_MODEL = 'seed-audio-1.0';

const firstString = (...values) => {
  const value = values.find((item) => typeof item === 'string' && item.trim());
  return typeof value === 'string' ? value.trim() : '';
};
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const normalizeSeedAudioHistoryModel = (model) => {
  const recorded = firstString(model, LEGACY_SEED_AUDIO_MODEL);
  const canonical = recorded.toLowerCase();
  return canonical === DEFAULT_SEED_AUDIO_MODEL || canonical === LEGACY_SEED_AUDIO_MODEL ? canonical : recorded;
};

export const resolveSeedAudioSubmissionModel = (model) => {
  if (model == null) return DEFAULT_SEED_AUDIO_MODEL;
  if (typeof model === 'string') {
    const canonical = model.trim().toLowerCase();
    if (!canonical || canonical === DEFAULT_SEED_AUDIO_MODEL || canonical === LEGACY_SEED_AUDIO_MODEL) {
      return DEFAULT_SEED_AUDIO_MODEL;
    }
  }
  throw new Error(`Invalid parameter: model must be ${DEFAULT_SEED_AUDIO_MODEL} or ${LEGACY_SEED_AUDIO_MODEL}`);
};

const normalizeSeedAudioRequestPayload = (seedAudioRequest, fallbackPrompt, resolveModel) => {
  if (!isObject(seedAudioRequest)) return null;

  const model = resolveModel(seedAudioRequest.model);
  const textPrompt = firstString(
    seedAudioRequest.text_prompt,
    seedAudioRequest.textPrompt,
    seedAudioRequest.prompt,
    seedAudioRequest.prompt_text,
    seedAudioRequest.text,
    fallbackPrompt
  );
  if (!textPrompt) return null;

  const voiceId = firstString(seedAudioRequest.voice_id, seedAudioRequest.voiceId);
  const voiceIdsRaw = Array.isArray(seedAudioRequest.voice_ids)
    ? seedAudioRequest.voice_ids
    : Array.isArray(seedAudioRequest.voiceIds)
      ? seedAudioRequest.voiceIds
      : [];
  const voiceIds = voiceIdsRaw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  const speaker = firstString(seedAudioRequest.speaker);
  const audioUrl = firstString(seedAudioRequest.audio_url, seedAudioRequest.audioUrl);
  const imageUrl = firstString(seedAudioRequest.image_url, seedAudioRequest.imageUrl);
  const audioData = firstString(seedAudioRequest.audio_data, seedAudioRequest.audioData);
  const imageData = firstString(seedAudioRequest.image_data, seedAudioRequest.imageData);
  const references = Array.isArray(seedAudioRequest.references) ? seedAudioRequest.references.filter(isObject) : [];
  const audioConfig = [seedAudioRequest.audioConfig, seedAudioRequest.audio_config].find(isObject);
  const legacyWatermark = isObject(seedAudioRequest.watermark);
  const include = Array.isArray(seedAudioRequest.include) ? seedAudioRequest.include : null;
  const outputFormat = firstString(seedAudioRequest.output_format, seedAudioRequest.outputFormat);
  const referenceAudiosRaw = Array.isArray(seedAudioRequest.referenceAudios)
    ? seedAudioRequest.referenceAudios
    : Array.isArray(seedAudioRequest.reference_audios)
      ? seedAudioRequest.reference_audios
      : [];
  const referenceAudios = referenceAudiosRaw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  const referenceImage = firstString(seedAudioRequest.referenceImage, seedAudioRequest.reference_image);

  return {
    text_prompt: textPrompt,
    model,
    ...(voiceId ? { voice_id: voiceId } : {}),
    ...(voiceIds.length ? { voice_ids: voiceIds } : {}),
    ...(speaker ? { speaker } : {}),
    ...(audioUrl ? { audio_url: audioUrl } : {}),
    ...(imageUrl ? { image_url: imageUrl } : {}),
    ...(audioData ? { audio_data: audioData } : {}),
    ...(imageData ? { image_data: imageData } : {}),
    ...(references.length ? { references } : {}),
    ...(referenceAudios.length ? { referenceAudios } : {}),
    ...(referenceImage ? { referenceImage } : {}),
    ...(audioConfig ? { audio_config: audioConfig } : {}),
    ...(legacyWatermark || (model !== LEGACY_SEED_AUDIO_MODEL && typeof seedAudioRequest.watermark === 'boolean')
      ? { watermark: seedAudioRequest.watermark } : {}),
    ...(model !== LEGACY_SEED_AUDIO_MODEL && include ? { include } : {}),
    ...(model !== LEGACY_SEED_AUDIO_MODEL && outputFormat ? { output_format: outputFormat } : {}),
  };
};

export const normalizeSeedAudioSubmissionRequestPayload = (request = {}, fallbackPrompt = '') =>
  normalizeSeedAudioRequestPayload(request, fallbackPrompt, resolveSeedAudioSubmissionModel);

export const normalizeSeedAudioHistoryRequestPayload = (request, fallbackPrompt = '') =>
  normalizeSeedAudioRequestPayload(request, fallbackPrompt, normalizeSeedAudioHistoryModel);

export const resolveSeedAudioPendingReferences = (request, persistedEntries = []) => {
  if (!Array.isArray(request?.references)) return request;
  const paths = new Map(persistedEntries.map(({ uid, sourcePath }) => [uid, sourcePath]));
  const references = request.references.map((reference) => {
    const resolved = { ...reference };
    for (const field of ['audio_url', 'image_url']) {
      const value = resolved[field];
      if (typeof value !== 'string' || !value.startsWith('local-attachment:')) continue;
      const sourcePath = paths.get(value.slice('local-attachment:'.length));
      if (!sourcePath) throw new Error('参考素材未保存到工作区，请重新添加文件');
      resolved[field] = sourcePath;
    }
    return resolved;
  });
  return { ...request, references };
};

// Stored desktop requests use MCP aliases; the curl preview uses relay HTTP fields.
export const buildSeedAudioHistoryApiPayload = (request, fallbackPrompt = '') => {
  const normalized = normalizeSeedAudioHistoryRequestPayload(request, fallbackPrompt);
  if (!normalized) return null;

  const {
    referenceAudios = [], referenceImage, voice_id: voiceId, voice_ids: voiceIds = [], speaker,
    audio_url: audioUrl, audio_data: audioData, image_url: imageUrl, image_data: imageData,
    references = [], ...payload
  } = normalized;
  const audio = [...referenceAudios, audioUrl].filter(Boolean).map((url) => ({ audio_url: url }));
  if (payload.model === DEFAULT_SEED_AUDIO_MODEL) {
    // 1.5 keeps explicit reference order and does not deduplicate prompt-indexed inputs.
    const image = firstString(imageUrl, referenceImage);
    const relayReferences = [
      ...references,
      ...audio,
      ...(audioData ? [{ audio_data: audioData }] : []),
      ...(voiceId ? [{ voice_id: voiceId }] : []),
      ...(speaker ? [{ speaker }] : []),
      ...(image ? [{ image_url: image }] : []),
      ...(imageData ? [{ image_data: imageData }] : []),
      ...voiceIds.map((id) => ({ voice_id: id })),
    ];
    return { ...payload, ...(relayReferences.length ? { references: relayReferences } : {}) };
  }

  const images = [referenceImage, imageUrl].filter(Boolean).map((url) => ({ image_url: url }));
  const voices = new Set([...voiceIds, voiceId].filter(Boolean));
  references.forEach((item) => {
    if (item.audio_url) audio.push({ audio_url: item.audio_url });
    if (item.image_url) images.push({ image_url: item.image_url });
    if (item.voice_id || item.speaker) voices.add(item.voice_id || item.speaker);
  });
  if (speaker) voices.add(speaker);
  const relayReferences = [...audio, ...Array.from(voices, (id) => ({ voice_id: id })), ...images];
  return {
    ...payload,
    ...(audioData ? { audio_data: audioData } : {}),
    ...(imageData ? { image_data: imageData } : {}),
    ...(relayReferences.length ? { references: relayReferences } : {}),
  };
};
