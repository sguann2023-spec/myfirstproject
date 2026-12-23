import { beforeEach, describe, expect, it, vi } from 'vitest';
import { http } from '../http';
import { getTtsSpeechPrice } from './tts';
import { DEFAULT_SEED_AUDIO_MODEL } from '../shared/seedAudioRequest';

vi.mock('../http', () => ({ http: { getJson: vi.fn() } }));

const endpoint = 'https://open.vectcut.com/llm/tts/speech_price';

describe('getTtsSpeechPrice', () => {
  beforeEach(() => http.getJson.mockReset());

  it('requests only the exact 1.5 generate quote', async () => {
    http.getJson.mockRejectedValueOnce(new Error('quote unavailable'));
    await expect(getTtsSpeechPrice({ provider: 'volc', model: DEFAULT_SEED_AUDIO_MODEL, task: 'generate' }))
      .rejects.toThrow('quote unavailable');
    expect(http.getJson).toHaveBeenCalledExactlyOnceWith(`${endpoint}?provider=volc&model=seed-audio-1.5&task=generate`);
  });

  it('preserves calls with no task, including voice lists and no arguments', async () => {
    await getTtsSpeechPrice({ provider: 'volc', voice_id: [' one ', '', 'two'], model: 'another-model' });
    await getTtsSpeechPrice();
    expect(http.getJson).toHaveBeenNthCalledWith(1, `${endpoint}?provider=volc&voice_id=one%2Ctwo&model=another-model`);
    expect(http.getJson).toHaveBeenNthCalledWith(2, endpoint);
  });
});
