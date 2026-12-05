import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../api/tts', () => ({
  getVoiceLibrary: vi.fn(),
  getVoiceLibraryFilterOptions: vi.fn(),
  getVoiceLibraryWeeklyRecommendations: vi.fn(),
  getVoiceLibraryLastWeekHot: vi.fn(),
  getVoiceFavoriteIds: vi.fn(),
  getVoiceFavoritesLibrary: vi.fn(),
  getMyVoiceLibrary: vi.fn(),
  addVoiceFavorite: vi.fn(),
  removeVoiceFavorite: vi.fn(),
  deleteMyTtsVoice: vi.fn(),
}));
vi.mock('antd', () => ({ Dropdown: () => null, Input: () => null, Select: () => null, Tooltip: () => null, message: {} }));
vi.mock('../../../VoiceCard', () => ({ default: () => null }));

import {
  getVoiceLibrary,
  getVoiceLibraryFilterOptions,
  getVoiceFavoriteIds,
  getVoiceLibraryWeeklyRecommendations,
  getVoiceLibraryLastWeekHot,
} from '../../../../api/tts';
import { useVoiceLib } from './index';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
let controller;

const Harness = ({ onPick }) => {
  controller = useVoiceLib({ lockedProvider: 'volc2.0', onPick });
  return null;
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  getVoiceLibraryFilterOptions.mockResolvedValue({ success: true, options: {} });
  getVoiceFavoriteIds.mockResolvedValue({ success: true, items: [] });
  getVoiceLibraryWeeklyRecommendations.mockResolvedValue({ success: true, items: [] });
  getVoiceLibraryLastWeekHot.mockResolvedValue({ success: true, items: [] });
});
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = null;
});

const openLibrary = async (items, onPick = vi.fn()) => {
  getVoiceLibrary.mockResolvedValue({
    success: true,
    items,
    pagination: { offset: 0, limit: 24, total: items.length },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness onPick={onPick} />));
  await act(async () => controller.setVoiceLibraryOpen(true));
};

describe('音频生成音色筛选', () => {
  it('首次加载和修改筛选都从第零条开始', async () => {
    await openLibrary([{ global_voice_id: 'voice-1', providers: 'volc2.0' }]);
    expect(getVoiceLibrary).toHaveBeenLastCalledWith(expect.objectContaining({
      offset: 0, provider: 'volc2.0',
    }));
    expect(controller.currentVoiceState.items).toHaveLength(1);
    await act(async () => controller.handleVoiceLibraryFilterChange('gender', 'male'));
    expect(getVoiceLibrary).toHaveBeenLastCalledWith(expect.objectContaining({
      offset: 0, provider: 'volc2.0', gender: 'male',
    }));
  });

  it('保留并允许选择支持豆包2.0的多提供商音色', async () => {
    const onPick = vi.fn();
    await openLibrary([
      { global_voice_id: 'shared', providers: 'fish, volc2.0', price_provider: 'fish' },
      { global_voice_id: 'other', providers: 'fish' },
    ], onPick);
    expect(controller.currentVoiceState.items.map((item) => item.global_voice_id)).toEqual(['shared']);
    act(() => controller.handleVoiceSelect('shared', controller.currentVoiceState.items[0]));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ global_voice_id: 'shared' }));
  });
});

describe('全部音色首屏推荐与热门置顶', () => {
  const PlainHarness = () => {
    controller = useVoiceLib({});
    return null;
  };

  const openPlainLibrary = async (items) => {
    getVoiceLibrary.mockResolvedValue({
      success: true,
      items,
      pagination: { offset: 0, limit: 24, total: items.length },
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<PlainHarness />));
    await act(async () => controller.setVoiceLibraryOpen(true));
  };

  it('推荐在前热门在后置顶展示，并与普通列表按音色ID去重', async () => {
    getVoiceLibraryWeeklyRecommendations.mockResolvedValue({
      success: true,
      items: [{ global_voice_id: 'rec-1', title: '推荐1', try_listen_url: 'https://example.com/rec-1.mp3' }],
    });
    getVoiceLibraryLastWeekHot.mockResolvedValue({
      success: true,
      items: [
        { global_voice_id: 'hot-1', title: '热门1', hot_rank_no: 1, hot_call_count: 99 },
        { global_voice_id: 'rec-1', title: '推荐1' },
      ],
    });
    await openPlainLibrary([
      { global_voice_id: 'voice-1', title: '普通1' },
      { global_voice_id: 'hot-1', title: '热门1' },
    ]);
    expect(controller.currentVoiceState.items.map((item) => item.global_voice_id)).toEqual([
      'rec-1', 'hot-1', 'voice-1',
    ]);
    expect(controller.currentVoiceState.items.map((item) => item.featured_tag)).toEqual([
      '推荐', '上周热门', undefined,
    ]);
    expect(controller.currentVoiceState.items[1]).toMatchObject({ hot_rank_no: 1, hot_call_count: 99 });
    expect(getVoiceLibraryLastWeekHot).toHaveBeenCalledWith({ limit: 10 });
  });

  it('有筛选条件时不加载推荐与热门', async () => {
    await openPlainLibrary([{ global_voice_id: 'voice-1' }]);
    expect(getVoiceLibraryWeeklyRecommendations).toHaveBeenCalledTimes(1);
    await act(async () => controller.handleVoiceLibraryFilterChange('gender', 'Female'));
    expect(getVoiceLibraryWeeklyRecommendations).toHaveBeenCalledTimes(1);
    expect(getVoiceLibraryLastWeekHot).toHaveBeenCalledTimes(1);
  });

  it('搜索关键词从零重新加载且不加载推荐与热门', async () => {
    await openPlainLibrary([{ global_voice_id: 'voice-1' }]);
    await act(async () => controller.handleVoiceLibraryFilterChange('keyword', 'susan'));
    expect(getVoiceLibrary).toHaveBeenLastCalledWith(expect.objectContaining({
      offset: 0, keyword: 'susan',
    }));
    expect(getVoiceLibraryWeeklyRecommendations).toHaveBeenCalledTimes(1);
    expect(getVoiceLibraryLastWeekHot).toHaveBeenCalledTimes(1);
  });

  it('推荐接口失败时热门和普通列表仍正常展示', async () => {
    getVoiceLibraryWeeklyRecommendations.mockRejectedValue(new Error('weekly failed'));
    getVoiceLibraryLastWeekHot.mockResolvedValue({
      success: true,
      items: [{ global_voice_id: 'hot-1', title: '热门1' }],
    });
    await openPlainLibrary([{ global_voice_id: 'voice-1' }]);
    expect(controller.currentVoiceState.error).toBe('');
    expect(controller.currentVoiceState.items.map((item) => item.global_voice_id)).toEqual(['hot-1', 'voice-1']);
  });
});
