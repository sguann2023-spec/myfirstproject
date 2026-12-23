import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEED_AUDIO_MODEL, LEGACY_SEED_AUDIO_MODEL,
  buildSeedAudioHistoryApiPayload, normalizeSeedAudioHistoryRequestPayload, normalizeSeedAudioSubmissionRequestPayload,
  resolveSeedAudioPendingReferences, resolveSeedAudioSubmissionModel,
} from './seedAudioRequest';

describe('desktop Seed Audio requests', () => {
  it.each([null, undefined, '', ' \t ', ' SEED-AUDIO-1.0 ', ' sEeD-aUdIo-1.5 '])(
    'canonicalizes the submission model %s to 1.5', (model) => {
      expect(resolveSeedAudioSubmissionModel(model)).toBe(DEFAULT_SEED_AUDIO_MODEL);
      expect(normalizeSeedAudioSubmissionRequestPayload({ model, text_prompt: ' ', textPrompt: ' ambience ' })).toEqual({
        text_prompt: 'ambience', model: DEFAULT_SEED_AUDIO_MODEL,
      });
    }
  );

  it.each(['seed-audio-2.0', 'n/a', 0, 1.5, false, {}, []].map((model) => [model]))(
    'rejects invalid submission models (%s)', (model) => {
      expect(() => resolveSeedAudioSubmissionModel(model)).toThrow('Invalid parameter: model');
      expect(() => normalizeSeedAudioSubmissionRequestPayload({ model })).toThrow('Invalid parameter: model');
    }
  );

  it('requires a prompt and retains 1.5 options when submitted with the 1.0 alias', () => {
    expect(normalizeSeedAudioSubmissionRequestPayload({ model: ' seed-audio-1.5 ' }, ' ')).toBeNull();
    expect(normalizeSeedAudioSubmissionRequestPayload({
      model: ' SEED-AUDIO-1.0 ', watermark: false, include: ['subtitles.srt'], output_format: 'wav',
    }, ' legacy prompt ')).toEqual({
      text_prompt: 'legacy prompt', model: DEFAULT_SEED_AUDIO_MODEL,
      watermark: false, include: ['subtitles.srt'], output_format: 'wav',
    });
  });

  it('keeps options and reference aliases when the payload is normalized again by main', () => {
    const normalized = normalizeSeedAudioSubmissionRequestPayload({
      text: 'Generate ambience', audioData: 'YQ==', imageData: 'Yg==',
      reference_audios: [' https://example.com/reference.wav ', null],
      voiceIds: [' gv_1 ', ''], references: [{ audio_url: '/tmp/audio.mp3' }, null, []],
      audioConfig: { sample_rate: 24000 }, watermark: false, include: ['subtitles.srt'], outputFormat: ' wav ',
    });
    expect(normalized).toEqual({
      text_prompt: 'Generate ambience', model: DEFAULT_SEED_AUDIO_MODEL,
      audio_data: 'YQ==', image_data: 'Yg==', voice_ids: ['gv_1'],
      referenceAudios: ['https://example.com/reference.wav'], references: [{ audio_url: '/tmp/audio.mp3' }],
      audio_config: { sample_rate: 24000 }, watermark: false, include: ['subtitles.srt'], output_format: 'wav',
    });
    expect(normalizeSeedAudioSubmissionRequestPayload(normalized)).toEqual(normalized);
  });

  it('resolves staged references without reordering or altering remote inputs', () => {
    const request = { references: [
      { voice_id: 'gv_1' }, { audio_url: 'local-attachment:a' }, { audio_url: 'https://example.com/ref.wav' },
    ] };
    expect(resolveSeedAudioPendingReferences(request, [{ uid: 'a', sourcePath: '/workspace/media/reference.mp3' }]))
      .toEqual({ references: [
        { voice_id: 'gv_1' }, { audio_url: '/workspace/media/reference.mp3' }, { audio_url: 'https://example.com/ref.wav' },
      ] });
    expect(request.references[1].audio_url).toBe('local-attachment:a');
    expect(() => resolveSeedAudioPendingReferences(request)).toThrow('参考素材未保存到工作区');
  });

  it('uses the 1.0 fallback only for missing-model history and preserves the old watermark shape', () => {
    const request = { prompt_text: ' old prompt ', watermark: { aigc_watermark: true } };
    expect(normalizeSeedAudioHistoryRequestPayload(request)).toEqual({
      text_prompt: 'old prompt', model: LEGACY_SEED_AUDIO_MODEL, watermark: request.watermark,
    });
    expect(buildSeedAudioHistoryApiPayload(request)).toEqual({
      text_prompt: 'old prompt', model: LEGACY_SEED_AUDIO_MODEL, watermark: request.watermark,
    });
    expect(buildSeedAudioHistoryApiPayload({ model: DEFAULT_SEED_AUDIO_MODEL }, 'from message').model)
      .toBe(DEFAULT_SEED_AUDIO_MODEL);
  });

  it('keeps recorded 1.0 in the legacy curl schema without rewriting the request', () => {
    const request = {
      model: ' SEED-AUDIO-1.0 ', audioData: 'YQ==', imageData: 'Yg==', referenceImage: 'https://example.com/image.png',
      voiceId: 'gv_1', voiceIds: ['gv_1'], references: [{ audio_url: '/old/ref.ogg', voice_id: 'gv_1' }],
      watermark: { aigc_watermark: true }, include: ['subtitles.srt'], outputFormat: 'mp3',
    };
    const recorded = structuredClone(request);
    expect(buildSeedAudioHistoryApiPayload(request, 'old prompt')).toEqual({
      text_prompt: 'old prompt', model: LEGACY_SEED_AUDIO_MODEL, watermark: request.watermark,
      audio_data: 'YQ==', image_data: 'Yg==', references: [
        { audio_url: '/old/ref.ogg' }, { voice_id: 'gv_1' }, { image_url: 'https://example.com/image.png' },
      ],
    });
    expect(request).toEqual(recorded);
  });

  it('preserves a recorded n/a or unrecognized history model instead of treating it as a submission', () => {
    for (const model of ['n/a', 'Unknown']) {
      expect(buildSeedAudioHistoryApiPayload({ model, text_prompt: 'old prompt' })).toEqual({
        model, text_prompt: 'old prompt',
      });
    }
  });

  it('builds the history curl JSON using relay references in IPC order, without MCP-only aliases', () => {
    const payload = buildSeedAudioHistoryApiPayload({
      model: DEFAULT_SEED_AUDIO_MODEL, prompt: 'Make ambience',
      referenceAudios: ['https://example.com/second.wav'], audioUrl: 'https://example.com/third.wav',
      voiceIds: ['gv_1'], references: [{ voice_id: 'gv_1' }, { audio_url: 'https://example.com/first.mp3' }],
      audio_config: { enable_subtitle: true }, output_format: 'mp3', watermark: false,
    });
    expect(payload).toEqual({
      text_prompt: 'Make ambience', model: DEFAULT_SEED_AUDIO_MODEL,
      audio_config: { enable_subtitle: true }, output_format: 'mp3', watermark: false,
      references: [
        { voice_id: 'gv_1' }, { audio_url: 'https://example.com/first.mp3' },
        { audio_url: 'https://example.com/second.wav' }, { audio_url: 'https://example.com/third.wav' }, { voice_id: 'gv_1' },
      ],
    });
    expect(buildSeedAudioHistoryApiPayload({ text_prompt: 'image', referenceImage: 'https://example.com/image.png' }))
      .toMatchObject({ references: [{ image_url: 'https://example.com/image.png' }] });
  });
});
