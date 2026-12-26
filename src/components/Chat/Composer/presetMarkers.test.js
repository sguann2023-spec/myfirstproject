import { describe, expect, it } from 'vitest';
import {
  PRESET_CATEGORIES, findColorLiterals, findPresetMarkers, formatPresetMarker,
} from '../../../packages/shared/presetMarkers';

const samples = {
  font: 'huninn', caption: 'kit-HighlightBox', remocn: 'agent-run', textAnimation: 'in-ref14',
  textTemplate: 'vectcut-title-8156756032299483651', flower: 'flower-v1-01', mediaAnimation: 'in:轻微抖动_III',
  transition: 'transition-ref-001', effect: 'scene-ref-002', characterEffect: 'character-ref-001', beauty: 'smooth-light',
};
const screenshot = '字幕预设测试默认：采用 word-highlight 逐字高亮；字体 Huninn 粉圆（font_id=huninn），白字 #FFFFFF、重点金黄 #F5C451、深色描边 #111827 2px，竖屏 720×1280、30fps、字幕靠下。';

function span(text, raw) {
  const from = text.indexOf(raw);
  expect(from).toBeGreaterThanOrEqual(0);
  return { from, to: from + raw.length, raw };
}

describe('preset markers', () => {
  it('round-trips every category, preserving case, repeats and adjacent UTF-16 ranges', () => {
    expect(PRESET_CATEGORIES).toEqual(Object.keys(samples));
    let text = '𠮷文\r\n';
    const expected = [];
    for (const category of [...PRESET_CATEGORIES, 'font']) {
      const id = samples[category];
      const raw = formatPresetMarker(category, id);
      expect(raw).toBe(`[[preset:${category}|${id}]]`);
      expected.push({ category, id, raw, from: text.length, to: text.length + raw.length, legacy: false });
      text += raw;
    }
    expect(findPresetMarkers(text)).toEqual(expected);
  });

  it('rejects noncanonical categories and unsafe IDs without trimming or matching nested fragments', () => {
    for (const category of ['Font', 'effect ', 'mediaIn', 'files', 'constructor', '__proto__', 'font|foo', '']) {
      expect(formatPresetMarker(category, 'huninn')).toBe('');
      expect(findPresetMarkers(`[[preset:${category}|huninn]]`)).toEqual([]);
    }
    for (const id of ['', ' ', 'a b', ' huninn', 'huninn ', 'a\0b', 'a\u007fb', 'a\u202eb', 'a\n', 'a\tb',
      'x|y', 'a[b]', 'a（b）', 'a]b', '../a', 'a/b', 'C:\\font', 'file:a', 'https://example.com',
      'data:text', 'javascript:alert', 'a%2Fb', '#abcdef', 'x'.repeat(201)]) {
      expect(formatPresetMarker('font', id)).toBe('');
      expect(findPresetMarkers(`[[preset:font|${id}]]`)).toEqual([]);
    }
    expect(formatPresetMarker('font', 'x]] [[preset:font|y')).toBe('');
    for (const text of ['[[Preset:font|x]]', '[[preset:font:x]]', '[[preset:font|x]', '[[[preset:font|x]]]',
      '[[preset:font|font_id=huninn]]', '[[preset:x|[[preset:font|huninn]]]]']) {
      expect(findPresetMarkers(text)).toEqual([]);
    }
  });

  it('recovers exactly the two legacy phrases and three colors from AI prose', () => {
    expect(findPresetMarkers(screenshot)).toEqual([
      { ...span(screenshot, 'word-highlight 逐字高亮'), category: 'caption', id: 'word-highlight', legacy: true },
      { ...span(screenshot, '字体 Huninn 粉圆（font_id=huninn）'), category: 'font', id: 'huninn', legacy: true },
    ]);
    expect(findColorLiterals(screenshot)).toEqual(['#FFFFFF', '#F5C451', '#111827'].map(raw => span(screenshot, raw)));
  });

  it.each([
    ['字体 Noto 黑体（简体）（noto-sans-sc）', 'font', 'noto-sans-sc'],
    ['字體 Huninn 粉圆（huninn）', 'font', 'huninn'],
    ['Font Open Sans（open-sans）', 'font', 'open-sans'],
    ['字幕動畫 逐字高亮（word-highlight）', 'caption', 'word-highlight'],
    ['MG动画 Agent Run（agent-run）', 'remocn', 'agent-run'],
    ['remocn animation Dolly Zoom（dolly-zoom）', 'remocn', 'dolly-zoom'],
    ['文字动画 复古打字机（in-ref14）', 'textAnimation', 'in-ref14'],
    ['文字模版 #今日LOOK（title-v1-001）', 'textTemplate', 'title-v1-001'],
    ['Flower text 香槟金柔光（flower-v1-01）', 'flower', 'flower-v1-01'],
    ['組合動畫 三分割（combo:三分割_II）', 'mediaAnimation', 'combo:三分割_II'],
    ['Entrance 缩小（in:缩小）', 'mediaAnimation', 'in:缩小'],
    ['轉場動畫 叠化（transition-ref-001）', 'transition', 'transition-ref-001'],
    ['Transitions 叠化（transition-ref-001）', 'transition', 'transition-ref-001'],
    ['環境特效 丁达尔光线（scene-ref-002）', 'effect', 'scene-ref-002'],
    ['Character effects 天使环（character-ref-001）', 'characterEffect', 'character-ref-001'],
    ['美颜模版 自然（smooth 0.32，brighten 0.18）', 'beauty', 'natural'],
    ['美顏 轻度磨皮（smooth 0.25，brighten 0）', 'beauty', 'smooth-light'],
    ['Beauty 强效磨皮（smooth 0.8，brighten 0）', 'beauty', 'smooth-strong'],
    ['美颜 提亮（smooth 0，brighten 0.5）', 'beauty', 'brighten'],
    ['美颜 磨皮提亮（smooth 0.6，brighten 0.45）', 'beauty', 'smooth-brighten'],
    ['Beauty Full glam（smooth 0.9，brighten 0.7）', 'beauty', 'glam'],
  ])('preserves the full panel insertion %s', (raw, category, id) => {
    const text = `使用${raw}，然后剪辑。`;
    expect(findPresetMarkers(text)).toEqual([{ ...span(text, raw), category, id, legacy: true }]);
  });

  it('disambiguates tool fields and keeps the original ranges in mixed text', () => {
    const entries = [
      ['font_id=huninn', 'font', 'huninn'],
      ['[[preset:caption|basic]]', 'caption', 'basic'],
      ['"caption_template_id": "kit-Bounce"', 'caption', 'kit-Bounce'],
      ['animation_id=in:缩小', 'mediaAnimation', 'in:缩小'],
      ['animation_id: loop-ref242', 'textAnimation', 'loop-ref242'],
      ['text_animation_id=in-ref14', 'textAnimation', 'in-ref14'],
      ['media_animation_id=combo:缩放_II', 'mediaAnimation', 'combo:缩放_II'],
      ['transition_id=transition-ref-001', 'transition', 'transition-ref-001'],
      ['effect_id=`scene-ref-002`', 'effect', 'scene-ref-002'],
      ['effect_id=character-ref-001', 'characterEffect', 'character-ref-001'],
      ['花字 香槟金柔光（flower-v1-01）', 'flower', 'flower-v1-01'],
    ];
    const text = '𠮷 ' + entries.map(([raw]) => raw).join('；#ABCDEF，');
    expect(findPresetMarkers(text)).toEqual(entries.map(([raw, category, id]) => ({
      ...span(text, raw), category, id, legacy: !raw.startsWith('[['),
    })));
    expect(findColorLiterals(text)).toHaveLength(entries.length - 1);
  });

  it('does not guess from words, generic fields, mismatched beauty settings, or paths', () => {
    for (const text of [
      'basic word-highlight 逐字 karaoke huninn 字体 提亮 轻度磨皮', 'template_id=basic id=huninn',
      'animation_id=bounce effect_id=unknown not_font_id=huninn', '字体 Huninn（caption_template_id=basic）',
      '美颜 自然（smooth 0.6，brighten 0.45）', '美颜 未知（smooth 0.32，brighten 0.18）', '美颜 自然（natural）',
      'font_id=huninn.ttf font_id=foo/bar font_id=C:\\fonts font_id=https://invalid.test',
      'https://example.org/?font_id=huninn /foo/font_id=huninn /tmp/字体 粉圆（huninn）',
    ]) expect(findPresetMarkers(text)).toEqual([]);
  });
});

describe('color literals', () => {
  it('only returns independent 6/8-digit hex literals, with case and alpha intact', () => {
    const text = '𠮷白字#ffffff，透明(#0AcdeF80)；color: #123ABC。';
    expect(findColorLiterals(text)).toEqual(['#ffffff', '#0AcdeF80', '#123ABC'].map(raw => span(text, raw)));
    for (const invalid of [
      '#fff #12345 #1234567 #123456789 #abcdefg #12345Z ##123456 word#abcdef #123456_foo',
      'https://example.com/#ff00ee https://site/a?x=#123456 C:\\assets\\#abcdef /tmp/#ffffff.png #112233/file',
      '[[preset:font|#abcdef]] [[preset:bad|x #12345678]] 文字模版 #abcdef（title-v1-001）',
    ]) expect(findColorLiterals(invalid)).toEqual([]);
  });
});
