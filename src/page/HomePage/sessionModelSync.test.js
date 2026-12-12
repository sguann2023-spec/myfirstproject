import { describe, expect, it } from 'vitest';

import { applyBackendModelPreferences, buildModelPreferenceUpdate, toDesktopModelValue } from './sessionModelSync';

const options = [
  { value: 'gpt-6.1-sol' },
  { value: 'claude-opus-5-5' },
  { value: 'custom-1:my-model' }
];

describe('toDesktopModelValue', () => {
  it('maps a composite official model to the picker option value', () => {
    expect(toDesktopModelValue('vectcut:gpt-6.1-sol', options)).toBe('gpt-6.1-sol');
  });

  it('keeps custom model values, which are already composite', () => {
    expect(toDesktopModelValue('custom-1:my-model', options)).toBe('custom-1:my-model');
  });

  it('returns empty for models the picker cannot offer', () => {
    expect(toDesktopModelValue('vectcut:removed-model', options)).toBe('');
    expect(toDesktopModelValue('', options)).toBe('');
    expect(toDesktopModelValue('vectcut:gpt-6.1-sol', [])).toBe('');
  });
});

describe('applyBackendModelPreferences', () => {
  const sessions = [
    { id: 'chat-1', runtimeSessionId: 's1', model: 'gpt-6.1-sol', modelThinkingLevels: { 'gpt-6.1-sol': 'low' } },
    { id: 'chat-2', runtimeSessionId: 's2', model: 'gpt-6.1-sol', modelThinkingLevels: {} }
  ];

  it('adopts the model and level pushed by a channel command', () => {
    const next = applyBackendModelPreferences(sessions, {
      id: 's1', model: 'vectcut:claude-opus-5-5', configuration: { thinking_level: 'HIGH' }
    }, options);
    expect(next[0].model).toBe('claude-opus-5-5');
    expect(next[0].modelThinkingLevels).toEqual({ 'gpt-6.1-sol': 'low', 'claude-opus-5-5': 'high' });
    expect(next[1]).toBe(sessions[1]);
  });

  it('keeps per-model levels for other models intact', () => {
    const next = applyBackendModelPreferences(sessions, {
      id: 's1', model: 'vectcut:gpt-6.1-sol', configuration: { thinking_level: 'medium' }
    }, options);
    expect(next[0].modelThinkingLevels['gpt-6.1-sol']).toBe('medium');
  });

  it('leaves the desktop map alone when the backend has no level yet', () => {
    const next = applyBackendModelPreferences(sessions, {
      id: 's1', model: 'vectcut:gpt-6.1-sol', configuration: {}
    }, options);
    expect(next).toBe(sessions);
  });

  it('is a no-op when nothing changed', () => {
    const next = applyBackendModelPreferences(sessions, {
      id: 's1', model: 'vectcut:gpt-6.1-sol', configuration: { thinking_level: 'low' }
    }, options);
    expect(next).toBe(sessions);
  });

  it('ignores unknown sessions and models the picker cannot offer', () => {
    expect(applyBackendModelPreferences(sessions, { id: 'other', model: 'vectcut:plain' }, options)).toBe(sessions);
    expect(applyBackendModelPreferences(sessions, {
      id: 's1', model: 'vectcut:removed', configuration: { thinking_level: 'high' }
    }, options)).toBe(sessions);
  });
});

describe('buildModelPreferenceUpdate', () => {
  it('writes the level of the selected model', () => {
    expect(buildModelPreferenceUpdate(
      { runtimeSessionId: 's1', runtimeAgentId: 'agent-1' },
      'claude-opus-5-5',
      { 'gpt-6.1-sol': 'low', 'claude-opus-5-5': 'HIGH' }
    )).toEqual({ sessionId: 's1', model: 'claude-opus-5-5', configuration: { thinking_level: 'high' } });
  });

  it('clears the level when the selected model has no choice yet', () => {
    expect(buildModelPreferenceUpdate({ runtimeSessionId: 's1' }, 'gpt-6.1-sol', {}))
      .toEqual({ sessionId: 's1', model: 'gpt-6.1-sol', configuration: { thinking_level: '' } });
  });

  it('skips chats with no backend session or no model', () => {
    expect(buildModelPreferenceUpdate({ runtimeSessionId: '' }, 'gpt-6.1-sol', {})).toBeNull();
    expect(buildModelPreferenceUpdate({ runtimeSessionId: 's1' }, '', {})).toBeNull();
  });
});