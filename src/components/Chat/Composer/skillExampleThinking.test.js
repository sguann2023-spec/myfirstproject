import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildSkillExampleApplyDetail,
  parseSkillExample,
  resolveSkillExampleModel,
  resolveSkillExampleThinkingLevel
} from './skillExample';

describe('skill example thinking strength', () => {
  it.each([
    [{ thinking_level: ' high ' }, 'high'],
    [{}, 'medium'],
    [{ thinking_level: '' }, ''],
    [{ thinking_level: '   ' }, '']
  ])('passes thinking strength through parsing and apply detail: %j', (inputs, expected) => {
    const example = parseSkillExample({
      parameters: { thinking_level: { default: 'medium' } },
      inputs: { prompt: 'test', ...inputs }
    });
    expect(example.thinkingLevel).toBe(expected);
    expect(buildSkillExampleApplyDetail(example).thinkingLevel).toBe(expected);
  });

  it('defaults missing thinking strength to empty', () => {
    expect(parseSkillExample({ inputs: { prompt: 'test' } }).thinkingLevel).toBe('');
    expect(buildSkillExampleApplyDetail({ prompt: 'test' }).thinkingLevel).toBe('');
  });

  it.each([
    [['off', 'on'], 'on'],
    [['none', 'low', 'medium', 'high', 'xhigh'], 'xhigh'],
    [['off', 'low', 'high', 'max'], 'max'],
    [['on', 'off'], 'on'],
    [['off'], 'off'],
    [[], undefined]
  ])('uses the maximum enabled slider stop for %j', (levels, expected) => {
    const option = { thinking_levels: levels, thinking_default: levels[0] };
    expect(resolveSkillExampleThinkingLevel('', option)).toBe(expected);
    expect(resolveSkillExampleThinkingLevel(undefined, option)).toBe(expected);
    expect(resolveSkillExampleThinkingLevel('unsupported', option)).toBe(expected);
  });

  it('honors explicit supported strength including disabling thinking', () => {
    const option = { thinking_levels: ['off', 'low', 'high'] };
    expect(resolveSkillExampleThinkingLevel(' LOW ', option)).toBe('low');
    expect(resolveSkillExampleThinkingLevel('off', option)).toBe('off');
  });

  it('preserves custom model strength values', () => {
    const option = { isCustom: true, thinking_levels: ['Disabled', 'Standard', 'Deep'] };
    expect(resolveSkillExampleThinkingLevel('', option)).toBe('Deep');
    expect(resolveSkillExampleThinkingLevel('Standard', option)).toBe('Standard');
  });

  it('applies strength to the resolved model, not the previous model', () => {
    const source = readFileSync(`${process.cwd()}/src/components/Chat/Composer/Composer.js`, 'utf8');
    const body = source.split('const applySkillExampleModel = React.useCallback((detail) => {')[1].split('}, [model, modelListLoading')[0];
    const onModelChange = vi.fn();
    const onModelThinkingLevelChange = vi.fn();
    const apply = new Function('detail', 'modelListLoading', 'modelOptions', 'model', 'onModelChange',
      'onModelThinkingLevelChange', 'resolveSkillExampleModel', 'resolveSkillExampleThinkingLevel', body);
    const options = [
      { value: 'old', thinking_levels: ['off', 'on'] },
      { value: 'new', thinking_levels: ['low', 'high', 'max'] }
    ];
    const args = [options, 'old', onModelChange, onModelThinkingLevelChange,
      resolveSkillExampleModel, resolveSkillExampleThinkingLevel];
    expect(apply({ model: 'new', thinkingLevel: '' }, true, ...args)).toBe(false);
    expect(onModelThinkingLevelChange).not.toHaveBeenCalled();
    expect(apply({ model: 'new', thinkingLevel: '' }, false, ...args)).toBe(true);
    expect(onModelChange).toHaveBeenCalledWith('new');
    expect(onModelThinkingLevelChange).toHaveBeenCalledWith('new', 'max');
  });
});
