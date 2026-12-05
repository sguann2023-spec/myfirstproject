import React from 'react';
import { DownOutlined } from '@ant-design/icons';
import { Dropdown, Input, Select, Tooltip, message } from 'antd';
import { Search } from 'lucide-react';
import VirtualList from 'rc-virtual-list';
import {
  addVoiceFavorite,
  deleteMyTtsVoice,
  getVoiceFavoriteIds,
  getVoiceFavoritesLibrary,
  getMyVoiceLibrary,
  getVoiceLibrary,
  getVoiceLibraryFilterOptions,
  getVoiceLibraryLastWeekHot,
  getVoiceLibraryWeeklyRecommendations,
  removeVoiceFavorite,
} from '../../../../api/tts';
import { isMemberVoiceProvider, normalizeMemberProvider } from '../../../../constants/member';
import VoiceCard from '../../../VoiceCard';
import './index.css';
import VoiceCollectIcon from '../../../../../public/voice_collect.svg';
import MyVoiceIcon from '../../../../../public/my_voice.svg';
import VoiceLibIcon from '../../../../../public/voice_lib.svg';
import VoicePlaceholderIcon from '../../../../../public/voice.svg';

const VOICE_LIBRARY_LIMIT = 24;
const VOICE_FEATURED_HOT_LIMIT = 10;
const VOICE_LIBRARY_INITIAL_OFFSET = 0;
const VOICE_FAVORITES_INITIAL_OFFSET = 0;
const VOICE_MY_LIBRARY_INITIAL_OFFSET = 0;
const VOICE_LIBRARY_LIST_HEIGHT = 290;
const VOICE_LIBRARY_FILTER_BAR_HEIGHT = 48;
const VOICE_LIBRARY_SEARCH_BAR_HEIGHT = 40;
const VOICE_LIBRARY_TABS_HEIGHT = 45;
const VOICE_LIBRARY_CONTENT_PADDING = 8;
const VOICE_LIBRARY_STATUS_HEIGHT = 26;
const VOICE_LIBRARY_VIEWPORT_MARGIN = 16;
const VOICE_LIBRARY_ITEM_HEIGHT = 42;
const VOICE_SELECTED_STORAGE_KEY = 'chat-panel:selected-voice-library-item';
export const VOICE_TAB_ALL = 'all';
export const VOICE_TAB_FAVORITES = 'favorites';
export const VOICE_TAB_MY = 'my';
const DEFAULT_VOICE_LIBRARY_FILTERS = {
  provider: undefined,
  gender: undefined,
  language: undefined,
  keyword: undefined,
};
const DEFAULT_VOICE_LIBRARY_FILTER_OPTIONS = {
  providerOptions: [],
  genderOptions: [],
  languageOptions: [],
};
const VOICE_PROVIDER_LABEL_MAP = {
  volc: '豆包',
  'volc2.0': '豆包2.0',
};
const VOICE_GENDER_LABEL_MAP = {
  female: '女',
  male: '男',
  unknown: '未知',
};
const createVoiceLoadTracker = () => ({
  [VOICE_TAB_ALL]: {
    activeRequestId: '',
    activeOffset: null,
    latestRequestId: '',
  },
  [VOICE_TAB_FAVORITES]: {
    activeRequestId: '',
    activeOffset: null,
    latestRequestId: '',
  },
  [VOICE_TAB_MY]: {
    activeRequestId: '',
    activeOffset: null,
    latestRequestId: '',
  },
});

export const DEFAULT_SELECTED_VOICE_LIBRARY_ITEM = {
  avatar_url: VoicePlaceholderIcon,
  gender: 'Male',
  global_voice_id: 'gv_9116b98cc83e4205b66653d16656c680',
  language: 'zh',
  locale: 'zh-CN',
  providers: 'fish',
  readable_language: '中文',
  style: null,
  title: '男1',
  try_listen_url: '',
  updated_at: 'Fri, 03 Apr 2026 00:53:59 GMT',
  voice_persona_desc: '沉稳磁性的男声，语速悠缓自然，语气中流露出对生活的感悟与温情，极具亲和力与治愈感。',
  voice_persona_tags: '情感阅读,有声阅读,陪聊,故事讲述',
};

const createVoiceListState = (initialOffset) => ({
  initialized: false,
  loading: false,
  loadingMore: false,
  error: '',
  items: [],
  pagination: {
    limit: VOICE_LIBRARY_LIMIT,
    offset: initialOffset,
    total: 0,
  },
});

const normalizeVoiceId = (item) =>
  String(item?.global_voice_id || item?.voice_id || item?.id || '').trim();

const normalizeVoiceTitle = (item) =>
  String(item?.title || item?.voice_name || item?.name || item?.display_name || '').trim();

const normalizeVoiceProvider = (item) =>
  normalizeMemberProvider(
    item?.price_provider
    || item?.provider
    || item?.providers
    || item?.voice_provider
    || item?.voice_provider_type
    || item?.voice_source_provider
  );

const supportsVoiceProvider = (item, provider) => {
  const sources = [
    item?.providers,
    item?.provider,
    item?.voice_provider,
    item?.voice_provider_type,
    item?.voice_source_provider,
  ].filter(Boolean);
  if (sources.length === 0) sources.push(item?.price_provider);
  return sources.some((source) =>
    String(source || '').split(',').some((value) => normalizeMemberProvider(value) === provider)
  );
};

const buildVoicePendingKey = (voiceId, provider) =>
  [normalizeMemberProvider(provider), String(voiceId || '').trim()].join('|');

const isMatchingVoiceItem = (item, voiceId, provider) => {
  const normalizedVoiceId = String(voiceId || '').trim();
  if (!normalizedVoiceId) return false;
  if (normalizeVoiceId(item) !== normalizedVoiceId) return false;

  const normalizedProvider = normalizeMemberProvider(provider);
  if (!normalizedProvider) return true;

  return normalizeVoiceProvider(item) === normalizedProvider;
};

const getVoiceItemIdentity = (item) => {
  const normalizedTitle = normalizeVoiceTitle(item);
  const normalizedProvider = String(item?.providers || item?.provider || '').trim();
  const normalizedAvatarUrl = String(item?.avatar_url || '').trim();
  const normalizedPreviewUrl = String(item?.try_listen_url || '').trim();

  return (
    normalizeVoiceId(item) ||
    [
      normalizedTitle || 'voice',
      normalizedProvider || 'provider',
      normalizedAvatarUrl || 'avatar',
      normalizedPreviewUrl || 'preview',
    ].join('|')
  );
};

const getVoiceRenderKey = (item, index = 0) => {
  const normalizedIdentity = getVoiceItemIdentity(item);

  return [
    normalizedIdentity || 'voice',
    index,
  ].join('|');
};

const getVoiceSelectionValue = (item, index = 0) =>
  normalizeVoiceId(item) || getVoiceRenderKey(item, index);

const filterVoiceItems = (items = [], voiceId, provider) =>
  items.filter((item) => !isMatchingVoiceItem(item, voiceId, provider));

const buildFilteredVoiceState = (prevState, voiceId, provider) => {
  const nextItems = filterVoiceItems(prevState?.items, voiceId, provider);
  const removedCount = (prevState?.items?.length || 0) - nextItems.length;

  if (removedCount <= 0) return prevState;

  return {
    ...prevState,
    items: nextItems,
    pagination: {
      ...prevState.pagination,
      total: Math.max(0, (Number(prevState?.pagination?.total) || 0) - removedCount),
    },
  };
};

const mergeUniqueVoiceItems = (prevItems = [], nextItems = []) => {
  const mergedItems = [];
  const seenKeys = new Set();

  [...prevItems, ...nextItems].forEach((item, index) => {
    const dedupeKey = getVoiceItemIdentity(item) || getVoiceRenderKey(item, index);
    if (!dedupeKey || seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    mergedItems.push(item);
  });

  return mergedItems;
};

const createVoiceLoadRequestId = (tab, offset) =>
  `${tab}:${String(offset)}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const loadFeaturedVoiceItems = async () => {
  const settled = await Promise.allSettled([
    getVoiceLibraryWeeklyRecommendations(),
    getVoiceLibraryLastWeekHot({ limit: VOICE_FEATURED_HOT_LIMIT }),
  ]);
  const featuredItems = [];
  const seenIds = new Set();
  const collect = (outcome, tag) => {
    if (outcome.status !== 'fulfilled' || !outcome.value?.success || !Array.isArray(outcome.value.items)) return;
    outcome.value.items.forEach((item) => {
      const voiceId = normalizeVoiceId(item);
      if (!voiceId || seenIds.has(voiceId)) return;
      seenIds.add(voiceId);
      featuredItems.push({ ...item, featured_tag: tag });
    });
  };
  collect(settled[0], '推荐');
  collect(settled[1], '上周热门');
  return featuredItems;
};

const normalizeVoiceItem = (item, favorited) => ({
  ...(item || {}),
  global_voice_id: normalizeVoiceId(item),
  title: normalizeVoiceTitle(item) || normalizeVoiceId(item),
  favorited: typeof favorited === 'boolean' ? favorited : Boolean(item?.favorited),
});

const normalizeVoiceSourceTab = (value) => {
  const normalizedValue = String(value || '').trim();
  if (
    normalizedValue === VOICE_TAB_ALL ||
    normalizedValue === VOICE_TAB_FAVORITES ||
    normalizedValue === VOICE_TAB_MY
  ) {
    return normalizedValue;
  }
  return '';
};

const attachVoiceSourceTab = (item, sourceTab) => {
  const normalizedSourceTab = normalizeVoiceSourceTab(sourceTab || item?.sourceTab);
  if (!normalizedSourceTab) return { ...(item || {}) };
  return {
    ...(item || {}),
    sourceTab: normalizedSourceTab,
  };
};

const getVoiceInitialOffsetByTab = (tab) => {
  if (tab === VOICE_TAB_FAVORITES) return VOICE_FAVORITES_INITIAL_OFFSET;
  if (tab === VOICE_TAB_MY) return VOICE_MY_LIBRARY_INITIAL_OFFSET;
  return VOICE_LIBRARY_INITIAL_OFFSET;
};

const getVoiceLibraryContentHeight = () => {
  if (typeof window === 'undefined') return VOICE_LIBRARY_LIST_HEIGHT;
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  return Math.max(0, Math.min(
    VOICE_LIBRARY_LIST_HEIGHT,
    viewportHeight - VOICE_LIBRARY_TABS_HEIGHT - VOICE_LIBRARY_VIEWPORT_MARGIN * 2
  ));
};

// The Dropdown wrapper is outside the rounded, clipped popup but remains in the
// same modal/portal context. Portaling filters to their immediate parent clips
// options, while portaling to document.body can put them behind a modal mask.
const getVoiceFilterPopupContainer = (triggerNode) =>
  triggerNode.closest('.chat-panel__voice-library-dropdown')
  || triggerNode.closest('[role="dialog"]')
  || document.body;

const VoiceLibraryHiddenTrigger = React.forwardRef(({ anchorElement, ...props }, ref) => {
  const fallbackRef = React.useRef(null);
  // rc-trigger measures and observes this DOM node, not the zero-size fallback.
  React.useImperativeHandle(ref, () => anchorElement || fallbackRef.current, [anchorElement]);
  return <span {...props} ref={fallbackRef} aria-hidden="true" />;
});

const normalizeVoiceLibraryFilterValue = (value, lowercase = false) => {
  const text = String(value || '').trim();
  if (!text) return undefined;
  return lowercase ? text.toLowerCase() : text;
};

const normalizeVoiceLibraryFilters = (filters = {}) => ({
  provider: normalizeVoiceLibraryFilterValue(filters?.provider, true),
  gender: normalizeVoiceLibraryFilterValue(filters?.gender, false),
  language: normalizeVoiceLibraryFilterValue(filters?.language, true),
  keyword: normalizeVoiceLibraryFilterValue(filters?.keyword, false),
});

const buildVoiceLibraryFilterSignature = (filters = {}) =>
  JSON.stringify(normalizeVoiceLibraryFilters(filters));

const normalizePersistedVoiceItem = (item) => {
  const normalizedId = String(item?.global_voice_id || '').trim();
  if (!normalizedId) return null;
  const normalizedSourceTab = normalizeVoiceSourceTab(item?.sourceTab);
  const normalizedProvider = normalizeVoiceProvider(item);

  return {
    ...DEFAULT_SELECTED_VOICE_LIBRARY_ITEM,
    ...(normalizedProvider ? { providers: normalizedProvider } : {}),
    ...(item || {}),
    global_voice_id: normalizedId,
    ...(normalizedSourceTab ? { sourceTab: normalizedSourceTab } : {}),
  };
};

const readPersistedSelectedVoiceLibraryItem = () => {
  try {
    const rawValue = localStorage.getItem(VOICE_SELECTED_STORAGE_KEY);
    if (!rawValue) return null;
    return normalizePersistedVoiceItem(JSON.parse(rawValue));
  } catch (error) {
    return null;
  }
};

const persistSelectedVoiceLibraryItem = (item) => {
  const normalizedItem = normalizePersistedVoiceItem(item);
  if (!normalizedItem) return;

  try {
    localStorage.setItem(VOICE_SELECTED_STORAGE_KEY, JSON.stringify(normalizedItem));
  } catch (error) {
    // Ignore storage errors so voice selection still works in-memory.
  }
};

export const getInitialSelectedVoiceLibraryItem = () =>
  readPersistedSelectedVoiceLibraryItem() || DEFAULT_SELECTED_VOICE_LIBRARY_ITEM;

export const useVoiceLib = ({ onSelectedVoiceChange = null, lockedProvider = '', onPick = null } = {}) => {
  const normalizedLockedProvider = String(lockedProvider || '').trim().toLowerCase();
  const initialFilters = normalizedLockedProvider
    ? { ...DEFAULT_VOICE_LIBRARY_FILTERS, provider: normalizedLockedProvider }
    : DEFAULT_VOICE_LIBRARY_FILTERS;
  const persistedSelectedVoice = getInitialSelectedVoiceLibraryItem();
  const initialSelectedVoiceLibraryItemRef = React.useRef(
    normalizedLockedProvider && !supportsVoiceProvider(persistedSelectedVoice, normalizedLockedProvider)
      ? null
      : persistedSelectedVoice
  );
  const loadTrackerRef = React.useRef(createVoiceLoadTracker());
  const allVoiceFiltersRef = React.useRef(normalizeVoiceLibraryFilters(initialFilters));
  const allVoiceFilterSignatureRef = React.useRef(buildVoiceLibraryFilterSignature(initialFilters));
  const filterOptionsRequestIdRef = React.useRef('');
  const [activeVoiceTab, setActiveVoiceTab] = React.useState(VOICE_TAB_ALL);
  const [voiceLibraryOpen, setVoiceLibraryOpen] = React.useState(false);
  const [allVoiceState, setAllVoiceState] = React.useState(() => createVoiceListState(VOICE_LIBRARY_INITIAL_OFFSET));
  const [favoriteVoiceState, setFavoriteVoiceState] = React.useState(() =>
    createVoiceListState(VOICE_FAVORITES_INITIAL_OFFSET)
  );
  const [myVoiceState, setMyVoiceState] = React.useState(() => createVoiceListState(VOICE_MY_LIBRARY_INITIAL_OFFSET));
  const [selectedVoiceLibraryId, setSelectedVoiceLibraryId] = React.useState(
    initialSelectedVoiceLibraryItemRef.current?.global_voice_id || ''
  );
  const [playingVoiceId, setPlayingVoiceId] = React.useState('');
  const [favoritePendingIds, setFavoritePendingIds] = React.useState([]);
  const [deletePendingIds, setDeletePendingIds] = React.useState([]);
  const [voiceLibraryFilters, setVoiceLibraryFilters] = React.useState(() =>
    normalizeVoiceLibraryFilters(initialFilters)
  );
  const [voiceLibraryFilterOptions, setVoiceLibraryFilterOptions] = React.useState(
    DEFAULT_VOICE_LIBRARY_FILTER_OPTIONS
  );
  const [voiceLibraryFilterOptionsLoading, setVoiceLibraryFilterOptionsLoading] = React.useState(false);
  const allVoiceFilterSignature = React.useMemo(
    () => buildVoiceLibraryFilterSignature(voiceLibraryFilters),
    [voiceLibraryFilters]
  );

  const currentVoiceState = React.useMemo(() => {
    if (activeVoiceTab === VOICE_TAB_FAVORITES) return favoriteVoiceState;
    if (activeVoiceTab === VOICE_TAB_MY) return myVoiceState;
    return allVoiceState;
  }, [activeVoiceTab, allVoiceState, favoriteVoiceState, myVoiceState]);

  const allVoiceItems = React.useMemo(
    () => [...allVoiceState.items, ...favoriteVoiceState.items, ...myVoiceState.items],
    [allVoiceState.items, favoriteVoiceState.items, myVoiceState.items]
  );

  const selectedVoiceLibraryItem = React.useMemo(() => {
    const matchedItem =
      allVoiceItems.find(
        (item, index) => getVoiceSelectionValue(item, index) === selectedVoiceLibraryId
      ) || null;

    if (matchedItem) return matchedItem;
    if (selectedVoiceLibraryId === initialSelectedVoiceLibraryItemRef.current?.global_voice_id) {
      return initialSelectedVoiceLibraryItemRef.current;
    }

    return null;
  }, [allVoiceItems, selectedVoiceLibraryId]);

  const favoritePendingIdSet = React.useMemo(() => new Set(favoritePendingIds), [favoritePendingIds]);
  const deletePendingIdSet = React.useMemo(() => new Set(deletePendingIds), [deletePendingIds]);

  React.useEffect(() => {
    allVoiceFiltersRef.current = voiceLibraryFilters;
    allVoiceFilterSignatureRef.current = allVoiceFilterSignature;
  }, [allVoiceFilterSignature, voiceLibraryFilters]);

  React.useEffect(() => {
    if (selectedVoiceLibraryItem) {
      persistSelectedVoiceLibraryItem(selectedVoiceLibraryItem);
    }
  }, [selectedVoiceLibraryItem]);

  React.useEffect(() => {
    if (typeof onSelectedVoiceChange === 'function') {
      onSelectedVoiceChange(selectedVoiceLibraryItem);
    }
  }, [onSelectedVoiceChange, selectedVoiceLibraryItem]);

  const handleVoiceLibraryOpenChange = React.useCallback((open) => {
    setVoiceLibraryOpen(open);
  }, []);

  const handlePreviewToggle = React.useCallback((item) => {
    const nextVoiceId = String(item?.global_voice_id || '').trim();
    const previewUrl = String(item?.try_listen_url || '').trim();
    if (!nextVoiceId || !previewUrl) return;

    setPlayingVoiceId((prev) => (prev === nextVoiceId ? '' : nextVoiceId));
  }, []);

  const handlePreviewEnd = React.useCallback((voiceId) => {
    const normalizedId = String(voiceId || '').trim();
    if (!normalizedId) return;
    setPlayingVoiceId((prev) => (prev === normalizedId ? '' : prev));
  }, []);

  const handleVoiceLibraryFilterChange = React.useCallback((key, value) => {
    if (normalizedLockedProvider && key === 'provider') return;
    setVoiceLibraryFilters((prev) => {
      const nextFilters = normalizeVoiceLibraryFilters({
        ...prev,
        [key]: value,
      });
      if (
        prev.provider === nextFilters.provider &&
        prev.gender === nextFilters.gender &&
        prev.language === nextFilters.language &&
        prev.keyword === nextFilters.keyword
      ) {
        return prev;
      }
      return nextFilters;
    });
  }, [normalizedLockedProvider]);

  const handleVoiceSelect = React.useCallback((voiceId, item = null, sourceTab = '') => {
    const normalizedVoiceId = String(voiceId || '').trim();
    if (!normalizedVoiceId) return;

    const nextSelectedItem = normalizePersistedVoiceItem(
      item
        ? attachVoiceSourceTab(
            {
              ...item,
              global_voice_id: normalizedVoiceId,
            },
            sourceTab
          )
        : null
    );

    if (
      normalizedLockedProvider
      && !supportsVoiceProvider(nextSelectedItem || item, normalizedLockedProvider)
    ) {
      return;
    }

    if (nextSelectedItem) {
      initialSelectedVoiceLibraryItemRef.current = nextSelectedItem;
      persistSelectedVoiceLibraryItem(nextSelectedItem);
    }

    setSelectedVoiceLibraryId(normalizedVoiceId);
    if (typeof onPick === 'function') {
      try {
        onPick(nextSelectedItem || item || { global_voice_id: normalizedVoiceId });
      } catch (error) {
        // noop
      }
      setVoiceLibraryOpen(false);
    }
  }, [normalizedLockedProvider, onPick]);

  const syncVoiceFavoriteStatus = React.useCallback((globalVoiceId, favorited, item) => {
    const normalizedId = String(globalVoiceId || '').trim();
    if (!normalizedId) return;

    setAllVoiceState((prev) => ({
      ...prev,
      items: prev.items.map((voice) =>
        String(voice?.global_voice_id || '').trim() === normalizedId
          ? normalizeVoiceItem({ ...voice, ...(item || {}) }, favorited)
          : voice
      ),
    }));

    setFavoriteVoiceState((prev) => {
      const normalizedItem = normalizeVoiceItem(
        {
          ...(item || {}),
          global_voice_id: normalizedId,
        },
        true
      );

      if (favorited) {
        const existingIndex = prev.items.findIndex(
          (voice) => String(voice?.global_voice_id || '').trim() === normalizedId
        );

        if (existingIndex >= 0) {
          return {
            ...prev,
            items: prev.items.map((voice, index) => (index === existingIndex ? { ...voice, ...normalizedItem } : voice)),
          };
        }

        return {
          ...prev,
          items: [normalizedItem, ...prev.items],
          pagination: {
            ...prev.pagination,
            total: (Number(prev.pagination?.total) || 0) + 1,
          },
        };
      }

      const nextItems = prev.items.filter(
        (voice) => String(voice?.global_voice_id || '').trim() !== normalizedId
      );

      return {
        ...prev,
        items: nextItems,
        pagination: {
          ...prev.pagination,
          total: Math.max(0, (Number(prev.pagination?.total) || 0) - (nextItems.length === prev.items.length ? 0 : 1)),
        },
      };
    });

    setMyVoiceState((prev) => ({
      ...prev,
      items: prev.items.map((voice) =>
        String(voice?.global_voice_id || '').trim() === normalizedId
          ? normalizeVoiceItem({ ...voice, ...(item || {}) }, favorited)
          : voice
      ),
    }));
  }, []);

  const loadVoicePage = React.useCallback(async (tab, { append = false, offset } = {}) => {
    const isFavoritesTab = tab === VOICE_TAB_FAVORITES;
    const isMyVoiceTab = tab === VOICE_TAB_MY;
    const isAllTab = tab === VOICE_TAB_ALL;
    const initialOffset = getVoiceInitialOffsetByTab(tab);
    const targetOffset = typeof offset === 'number' ? offset : initialOffset;
    const setVoiceState = isFavoritesTab ? setFavoriteVoiceState : isMyVoiceTab ? setMyVoiceState : setAllVoiceState;
    const tabLoadTracker = loadTrackerRef.current[tab];
    const allTabFilters = allVoiceFiltersRef.current;
    const requestFilterSignature = isAllTab ? buildVoiceLibraryFilterSignature(allTabFilters) : '';

    if (tabLoadTracker?.activeRequestId) {
      return;
    }
    const requestId = createVoiceLoadRequestId(tab, targetOffset);
    tabLoadTracker.activeRequestId = requestId;
    tabLoadTracker.activeOffset = targetOffset;
    tabLoadTracker.latestRequestId = requestId;

    if (append) {
      setVoiceState((prev) => ({
        ...prev,
        loadingMore: true,
      }));
    } else {
      setVoiceState((prev) => ({
        ...prev,
        loading: true,
        error: '',
      }));
    }

    try {
      const shouldLoadFeatured =
        isAllTab &&
        !append &&
        targetOffset === initialOffset &&
        !allTabFilters.provider &&
        !allTabFilters.gender &&
        !allTabFilters.language &&
        !allTabFilters.keyword;
      const featuredPromise = shouldLoadFeatured ? loadFeaturedVoiceItems().catch(() => []) : null;
      const result = isFavoritesTab
        ? await getVoiceFavoritesLibrary({
            limit: VOICE_LIBRARY_LIMIT,
            offset: targetOffset,
          })
        : isMyVoiceTab
          ? await getMyVoiceLibrary({
              limit: VOICE_LIBRARY_LIMIT,
              offset: targetOffset,
            })
          : await getVoiceLibrary({
              sort_type: 'recommend',
              only_active: true,
              limit: VOICE_LIBRARY_LIMIT,
              offset: targetOffset,
              provider: allTabFilters.provider,
              gender: allTabFilters.gender,
              language: allTabFilters.language,
              keyword: allTabFilters.keyword,
            });

      if (!result?.success) {
        if (loadTrackerRef.current[tab]?.latestRequestId !== requestId) {
          return;
        }
        if (isAllTab && allVoiceFilterSignatureRef.current !== requestFilterSignature) {
          return;
        }
        setVoiceState((prev) => ({
          ...prev,
          initialized: true,
          loading: false,
          loadingMore: false,
          error: result?.error || '加载音色库失败',
          items: append ? prev.items : [],
        }));
        return;
      }

      let nextItems = Array.isArray(result?.items) ? result.items : [];
      if (featuredPromise) {
        const featuredItems = await featuredPromise;
        if (featuredItems.length > 0) {
          const featuredIds = new Set(featuredItems.map((item) => normalizeVoiceId(item)));
          nextItems = [
            ...featuredItems,
            ...nextItems.filter((item) => !featuredIds.has(normalizeVoiceId(item))),
          ];
        }
      }
      if (isFavoritesTab) {
        nextItems = nextItems.map((item) =>
          attachVoiceSourceTab(normalizeVoiceItem(item, true), VOICE_TAB_FAVORITES)
        );
      } else if (isMyVoiceTab) {
        nextItems = nextItems.map((item) =>
          attachVoiceSourceTab(normalizeVoiceItem(item, Boolean(item?.favorited)), VOICE_TAB_MY)
        );
      } else if (nextItems.length > 0) {
        try {
          const favoriteIdsResult = await getVoiceFavoriteIds(
            nextItems.map((item) => item?.global_voice_id)
          );
          const favoriteIdSet = new Set(
            Array.isArray(favoriteIdsResult?.items)
              ? favoriteIdsResult.items.map((id) => String(id || '').trim()).filter(Boolean)
              : []
          );
          nextItems = nextItems.map((item) =>
            attachVoiceSourceTab(
              normalizeVoiceItem(item, favoriteIdSet.has(String(item?.global_voice_id || '').trim())),
              VOICE_TAB_ALL
            )
          );
        } catch (error) {
          nextItems = nextItems.map((item) =>
            attachVoiceSourceTab(normalizeVoiceItem(item, Boolean(item?.favorited)), VOICE_TAB_ALL)
          );
        }
      }

      if (normalizedLockedProvider) {
        nextItems = nextItems.filter(
          (item) => supportsVoiceProvider(item, normalizedLockedProvider)
        );
      }

      if (loadTrackerRef.current[tab]?.latestRequestId !== requestId) {
        return;
      }
      if (isAllTab && allVoiceFilterSignatureRef.current !== requestFilterSignature) {
        return;
      }
      setVoiceState((prev) => ({
        ...prev,
        initialized: true,
        loading: false,
        loadingMore: false,
        error: '',
        items: append ? mergeUniqueVoiceItems(prev.items, nextItems) : nextItems,
        pagination: {
          limit: Number(result?.pagination?.limit) || VOICE_LIBRARY_LIMIT,
          offset: Number(result?.pagination?.offset) || targetOffset,
          total: Number(result?.pagination?.total) || 0,
        },
      }));
    } catch (error) {
      if (loadTrackerRef.current[tab]?.latestRequestId !== requestId) {
        return;
      }
      if (isAllTab && allVoiceFilterSignatureRef.current !== requestFilterSignature) {
        return;
      }
      setVoiceState((prev) => ({
        ...prev,
        initialized: true,
        loading: false,
        loadingMore: false,
        error: error?.message || '加载音色库失败',
        items: append ? prev.items : [],
      }));
    } finally {
      if (loadTrackerRef.current[tab]?.activeRequestId === requestId) {
        loadTrackerRef.current[tab].activeRequestId = '';
        loadTrackerRef.current[tab].activeOffset = null;
      }
    }
  }, [normalizedLockedProvider]);

  React.useEffect(() => {
    loadTrackerRef.current[VOICE_TAB_ALL].activeRequestId = '';
    loadTrackerRef.current[VOICE_TAB_ALL].activeOffset = null;
    loadTrackerRef.current[VOICE_TAB_ALL].latestRequestId = '';
    setAllVoiceState(createVoiceListState(VOICE_LIBRARY_INITIAL_OFFSET));
  }, [allVoiceFilterSignature]);

  React.useEffect(() => {
    if (!voiceLibraryOpen || activeVoiceTab !== VOICE_TAB_ALL) {
      return undefined;
    }

    const requestId = createVoiceLoadRequestId('voice-filter-options', Date.now());
    filterOptionsRequestIdRef.current = requestId;
    setVoiceLibraryFilterOptionsLoading(true);

    const loadFilterOptions = async () => {
      try {
        const result = await getVoiceLibraryFilterOptions({
          provider: voiceLibraryFilters.provider,
          gender: voiceLibraryFilters.gender,
          language: voiceLibraryFilters.language,
          only_active: true,
        });

        if (filterOptionsRequestIdRef.current !== requestId) return;
        if (!result?.success) {
          throw new Error(result?.error || '加载筛选项失败');
        }

        const rawProviderOptions = Array.isArray(result?.options?.provider) ? result.options.provider : [];
        const rawGenderOptions = Array.isArray(result?.options?.gender) ? result.options.gender : [];
        const rawLanguageOptions = Array.isArray(result?.options?.language) ? result.options.language : [];
        const readableLanguageMap =
          result?.readable_language && typeof result.readable_language === 'object'
            ? result.readable_language
            : {};

        setVoiceLibraryFilterOptions({
          providerOptions: rawProviderOptions
            .map((value) => normalizeVoiceLibraryFilterValue(value, true))
            .filter(Boolean)
            .map((value) => ({
              label: VOICE_PROVIDER_LABEL_MAP[String(value).toLowerCase()] || value,
              value,
            })),
          genderOptions: rawGenderOptions
            .map((value) => normalizeVoiceLibraryFilterValue(value, false))
            .filter(Boolean)
            .map((value) => ({
              label: VOICE_GENDER_LABEL_MAP[String(value).toLowerCase()] || value,
              value,
            })),
          languageOptions: rawLanguageOptions
            .map((value) => normalizeVoiceLibraryFilterValue(value, true))
            .filter(Boolean)
            .map((value) => ({
              label: readableLanguageMap[value] || value,
              value,
            })),
        });
      } catch (error) {
        if (filterOptionsRequestIdRef.current !== requestId) return;
        setVoiceLibraryFilterOptions(DEFAULT_VOICE_LIBRARY_FILTER_OPTIONS);
      } finally {
        if (filterOptionsRequestIdRef.current === requestId) {
          setVoiceLibraryFilterOptionsLoading(false);
        }
      }
    };

    void loadFilterOptions();
    return undefined;
  }, [
    activeVoiceTab,
    voiceLibraryFilters.provider,
    voiceLibraryFilters.gender,
    voiceLibraryFilters.language,
    voiceLibraryOpen,
  ]);

  const handleToggleFavorite = React.useCallback(
    async (item) => {
      const globalVoiceId = String(item?.global_voice_id || '').trim();
      if (!globalVoiceId) return;
      if (favoritePendingIds.includes(globalVoiceId)) return;

      const nextFavorited = !Boolean(item?.favorited);
      setFavoritePendingIds((prev) => [...prev, globalVoiceId]);

      try {
        const result = nextFavorited
          ? await addVoiceFavorite(globalVoiceId)
          : await removeVoiceFavorite(globalVoiceId);

        if (!result?.success) {
          throw new Error(result?.error || (nextFavorited ? '收藏失败' : '取消收藏失败'));
        }

        syncVoiceFavoriteStatus(globalVoiceId, nextFavorited, item);
      } catch (error) {
        console.error(error);
      } finally {
        setFavoritePendingIds((prev) => prev.filter((id) => id !== globalVoiceId));
      }
    },
    [favoritePendingIds, syncVoiceFavoriteStatus]
  );

  const removeMyVoiceItem = React.useCallback(
    (item) => {
      const normalizedVoiceId = normalizeVoiceId(item);
      const normalizedProvider = normalizeVoiceProvider(item);
      if (!normalizedVoiceId) return;

      const nextMyItems = filterVoiceItems(myVoiceState.items, normalizedVoiceId, normalizedProvider);

      setAllVoiceState((prev) => buildFilteredVoiceState(prev, normalizedVoiceId, normalizedProvider));
      setFavoriteVoiceState((prev) => buildFilteredVoiceState(prev, normalizedVoiceId, normalizedProvider));
      setMyVoiceState((prev) => buildFilteredVoiceState(prev, normalizedVoiceId, normalizedProvider));
      setPlayingVoiceId((prev) => (prev === normalizedVoiceId ? '' : prev));

      if (selectedVoiceLibraryId === normalizedVoiceId) {
        const fallbackVoiceId =
          getVoiceSelectionValue(nextMyItems[0], 0) || initialSelectedVoiceLibraryItemRef.current?.global_voice_id || '';
        setSelectedVoiceLibraryId(fallbackVoiceId);
      }
    },
    [myVoiceState.items, selectedVoiceLibraryId]
  );

  const handleDeleteMyVoice = React.useCallback(
    async (item) => {
      const normalizedVoiceId = normalizeVoiceId(item);
      const normalizedProvider = normalizeVoiceProvider(item);
      const normalizedTitle = normalizeVoiceTitle(item) || normalizedVoiceId || '未命名音色';
      const pendingKey = buildVoicePendingKey(normalizedVoiceId, normalizedProvider);

      if (!normalizedVoiceId || !normalizedProvider) return;
      if (deletePendingIds.includes(pendingKey)) return;

      const deleteContent = `删除后不可恢复，确认删除「${normalizedTitle}」吗？`;
      const confirmed = window?.modal?.confirm
        ? await new Promise((resolve) => {
            window.modal.confirm({
              title: '确认删除音色',
              content: deleteContent,
              okText: '删除',
              cancelText: '取消',
              centered: true,
              okType: 'danger',
              onOk: () => resolve(true),
              onCancel: () => resolve(false),
            });
          })
        : window.confirm(deleteContent);

      if (!confirmed) return;

      setDeletePendingIds((prev) => [...prev, pendingKey]);

      try {
        const result = await deleteMyTtsVoice({
          provider: normalizedProvider,
          voice_id: normalizedVoiceId,
        });

        if (!result?.success) {
          throw new Error(result?.error || '删除音色失败');
        }

        removeMyVoiceItem(item);
        message.success('音色已删除');
      } catch (error) {
        console.error(error);
        message.error(error?.message || '删除音色失败');
      } finally {
        setDeletePendingIds((prev) => prev.filter((key) => key !== pendingKey));
      }
    },
    [deletePendingIds, removeMyVoiceItem]
  );

  const hasMoreVoiceLibraryItems = React.useMemo(() => {
    const total = Number(currentVoiceState?.pagination?.total) || 0;
    const offset = Number(currentVoiceState?.pagination?.offset) || getVoiceInitialOffsetByTab(activeVoiceTab);
    const limit = Number(currentVoiceState?.pagination?.limit) || VOICE_LIBRARY_LIMIT;
    return total > offset + limit;
  }, [activeVoiceTab, currentVoiceState]);

  const loadMoreVoiceLibrary = React.useCallback(() => {
    const tabLoadTracker = loadTrackerRef.current[activeVoiceTab];
    if (
      !voiceLibraryOpen ||
      currentVoiceState.loading ||
      currentVoiceState.loadingMore ||
      Boolean(tabLoadTracker?.activeRequestId) ||
      !hasMoreVoiceLibraryItems
    ) {
      return;
    }

    const nextOffset =
      (Number(currentVoiceState?.pagination?.offset) || getVoiceInitialOffsetByTab(activeVoiceTab)) +
      (Number(currentVoiceState?.pagination?.limit) || VOICE_LIBRARY_LIMIT);

    void loadVoicePage(activeVoiceTab, { append: true, offset: nextOffset });
  }, [
    activeVoiceTab,
    currentVoiceState,
    hasMoreVoiceLibraryItems,
    loadVoicePage,
    voiceLibraryOpen,
  ]);

  React.useEffect(() => {
    if (!voiceLibraryOpen) return undefined;

    const targetState =
      activeVoiceTab === VOICE_TAB_FAVORITES
        ? favoriteVoiceState
        : activeVoiceTab === VOICE_TAB_MY
          ? myVoiceState
          : allVoiceState;
    if (targetState.initialized || targetState.loading || loadTrackerRef.current[activeVoiceTab]?.activeRequestId) {
      return undefined;
    }

    const loadVoiceLibrary = async () => {
      await loadVoicePage(activeVoiceTab);
    };

    void loadVoiceLibrary();
    return undefined;
  }, [
    activeVoiceTab,
    allVoiceState,
    favoriteVoiceState,
    myVoiceState,
    loadVoicePage,
    voiceLibraryOpen,
  ]);

  React.useEffect(() => {
    if (!voiceLibraryOpen || !normalizedLockedProvider || activeVoiceTab === VOICE_TAB_ALL) return;
    if (!currentVoiceState.initialized || currentVoiceState.loading || currentVoiceState.loadingMore) return;
    if (currentVoiceState.items.length > 0 || !hasMoreVoiceLibraryItems) return;
    loadMoreVoiceLibrary();
  }, [
    activeVoiceTab,
    currentVoiceState,
    hasMoreVoiceLibraryItems,
    loadMoreVoiceLibrary,
    normalizedLockedProvider,
    voiceLibraryOpen,
  ]);

  React.useEffect(() => {
    if (!voiceLibraryOpen) {
      setPlayingVoiceId('');
    }
  }, [voiceLibraryOpen]);

  React.useEffect(() => {
    setPlayingVoiceId('');
  }, [activeVoiceTab]);

  const handleVoiceLibraryScroll = React.useCallback(
    (event) => {
      const target = event?.currentTarget;
      if (!target) return;
      if (target.scrollTop + target.clientHeight >= target.scrollHeight - 24) {
        loadMoreVoiceLibrary();
      }
    },
    [loadMoreVoiceLibrary]
  );

  const upsertMyVoiceItem = React.useCallback((item) => {
    const normalizedId = String(item?.global_voice_id || '').trim();
    if (!normalizedId) return;
    if (normalizedLockedProvider && !supportsVoiceProvider(item, normalizedLockedProvider)) return;

    setMyVoiceState((prev) => {
      const existingIndex = prev.items.findIndex(
        (voice) => String(voice?.global_voice_id || '').trim() === normalizedId
      );
      const normalizedItem = attachVoiceSourceTab(
        normalizeVoiceItem(item, Boolean(item?.favorited)),
        VOICE_TAB_MY
      );

      if (existingIndex >= 0) {
        return {
          ...prev,
          items: prev.items.map((voice, index) => (index === existingIndex ? { ...voice, ...normalizedItem } : voice)),
        };
      }

      return {
        ...prev,
        initialized: true,
        items: [normalizedItem, ...prev.items],
        pagination: {
          ...prev.pagination,
          total: Math.max(prev.items.length + 1, Number(prev.pagination?.total) || 0),
        },
      };
    });
  }, [normalizedLockedProvider]);

  return {
    activeVoiceTab,
    currentVoiceState,
    deletePendingIdSet,
    favoritePendingIdSet,
    handleDeleteMyVoice,
    handleVoiceLibraryFilterChange,
    handlePreviewEnd,
    handlePreviewToggle,
    handleToggleFavorite,
    handleVoiceLibraryOpenChange,
    handleVoiceLibraryScroll,
    handleVoiceSelect,
    hasMoreVoiceLibraryItems,
    myVoiceState,
    playingVoiceId,
    selectedVoiceLibraryId,
    selectedVoiceLibraryItem,
    setActiveVoiceTab,
    setSelectedVoiceLibraryId: handleVoiceSelect,
    upsertMyVoiceItem,
    voiceLibraryFilterOptions,
    voiceLibraryFilterOptionsLoading,
    voiceLibraryFilters,
    voiceLibraryOpen,
    setVoiceLibraryOpen,
    lockedProvider: normalizedLockedProvider,
  };
};

const VoiceLib = ({
  active,
  controller,
  disabled = false,
  getPopupContainer = undefined,
  label = '音色',
  onOpenChange = null,
  selectedTextPrefix = '音色',
  hideTrigger = false,
  anchorElement = null,
  placement = 'bottomLeft',
}) => {
  if (!controller) return null;

  const {
    activeVoiceTab,
    currentVoiceState,
    deletePendingIdSet,
    favoritePendingIdSet,
    handleDeleteMyVoice,
    handleVoiceLibraryFilterChange,
    handlePreviewEnd,
    handlePreviewToggle,
    handleToggleFavorite,
    handleVoiceLibraryOpenChange,
    handleVoiceLibraryScroll,
    handleVoiceSelect,
    hasMoreVoiceLibraryItems,
    myVoiceState,
    playingVoiceId,
    selectedVoiceLibraryId,
    selectedVoiceLibraryItem,
    setActiveVoiceTab,
    voiceLibraryFilterOptions,
    voiceLibraryFilterOptionsLoading,
    voiceLibraryFilters,
    voiceLibraryOpen,
    lockedProvider,
  } = controller;
  const hasLockedProvider = Boolean(String(lockedProvider || '').trim());
  const [voiceSearchText, setVoiceSearchText] = React.useState(voiceLibraryFilters.keyword || '');
  React.useEffect(() => {
    const nextKeyword = voiceSearchText.trim() || undefined;
    if ((voiceLibraryFilters.keyword || undefined) === nextKeyword) return undefined;
    const timer = window.setTimeout(() => {
      handleVoiceLibraryFilterChange('keyword', voiceSearchText);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [voiceSearchText, voiceLibraryFilters.keyword, handleVoiceLibraryFilterChange]);
  const [voiceLibraryContentHeight, setVoiceLibraryContentHeight] = React.useState(getVoiceLibraryContentHeight);
  React.useEffect(() => {
    if (!voiceLibraryOpen) return undefined;
    const updateHeight = () => setVoiceLibraryContentHeight(getVoiceLibraryContentHeight());
    updateHeight();
    window.addEventListener('resize', updateHeight);
    window.visualViewport?.addEventListener('resize', updateHeight);
    return () => {
      window.removeEventListener('resize', updateHeight);
      window.visualViewport?.removeEventListener('resize', updateHeight);
    };
  }, [voiceLibraryOpen]);
  const voiceLibraryListHeight = Math.max(
    0,
    voiceLibraryContentHeight -
      (activeVoiceTab === VOICE_TAB_ALL
        ? VOICE_LIBRARY_FILTER_BAR_HEIGHT + VOICE_LIBRARY_SEARCH_BAR_HEIGHT
        : 0)
  );
  const showVoiceLibraryStatus = currentVoiceState.items.length > 0
    && (currentVoiceState.loadingMore || !hasMoreVoiceLibraryItems);
  const voiceLibraryVirtualListHeight = Math.max(
    0,
    voiceLibraryListHeight - VOICE_LIBRARY_CONTENT_PADDING - (showVoiceLibraryStatus ? VOICE_LIBRARY_STATUS_HEIGHT : 0)
  );

  const emptyText =
    activeVoiceTab === VOICE_TAB_FAVORITES
      ? '暂无收藏音色'
      : activeVoiceTab === VOICE_TAB_MY
        ? '暂无我的音色'
        : '暂无音色数据';

  const voiceLibraryDisplayItems = React.useMemo(() => {
    if (activeVoiceTab !== VOICE_TAB_ALL || hasLockedProvider) return currentVoiceState.items;

    const hasActiveFilters = Boolean(
      voiceLibraryFilters.provider || voiceLibraryFilters.gender || voiceLibraryFilters.language || voiceLibraryFilters.keyword
    );
    if (hasActiveFilters) {
      return currentVoiceState.items.length > 0
        ? [{ __voiceSectionHeader: '筛选结果' }, ...currentVoiceState.items]
        : currentVoiceState.items;
    }

    const recommendItems = [];
    const hotItems = [];
    const restItems = [];
    currentVoiceState.items.forEach((item) => {
      if (item?.featured_tag === '推荐') recommendItems.push(item);
      else if (item?.featured_tag === '上周热门') hotItems.push(item);
      else restItems.push(item);
    });
    if (recommendItems.length === 0 && hotItems.length === 0) return currentVoiceState.items;

    const displayItems = [];
    if (recommendItems.length > 0) displayItems.push({ __voiceSectionHeader: '推荐' }, ...recommendItems);
    if (hotItems.length > 0) displayItems.push({ __voiceSectionHeader: '上周热门' }, ...hotItems);
    if (restItems.length > 0) displayItems.push({ __voiceSectionHeader: '全部' }, ...restItems);
    return displayItems;
  }, [activeVoiceTab, currentVoiceState.items, hasLockedProvider, voiceLibraryFilters]);

  const handleOpenChange = React.useCallback((open) => {
    handleVoiceLibraryOpenChange(open);
    if (typeof onOpenChange === 'function') {
      onOpenChange(open);
    }
  }, [handleVoiceLibraryOpenChange, onOpenChange]);

  const voiceLibraryPopupContent = React.useMemo(() => {
    let content = null;

    if (currentVoiceState.loading && currentVoiceState.items.length === 0) {
      content = (
        <div
          className="chat-panel__voice-library-content chat-panel__voice-library-content--center"
          style={{ height: `${voiceLibraryListHeight}px` }}
        >
          <div className="chat-panel__voice-library-hint">加载中...</div>
        </div>
      );
    } else if (currentVoiceState.error) {
      content = (
        <div
          className="chat-panel__voice-library-content chat-panel__voice-library-content--center"
          style={{ height: `${voiceLibraryListHeight}px` }}
        >
          <div className="chat-panel__voice-library-hint error">{currentVoiceState.error}</div>
        </div>
      );
    } else if (currentVoiceState.items.length === 0) {
      content = (
        <div
          className="chat-panel__voice-library-content chat-panel__voice-library-content--center"
          style={{ height: `${voiceLibraryListHeight}px` }}
        >
          <div className="chat-panel__voice-library-hint">{emptyText}</div>
        </div>
      );
    } else {
      content = (
        <div className="chat-panel__voice-library-content" style={{ height: `${voiceLibraryListHeight}px` }}>
          <VirtualList
            className="chat-panel__voice-library-list"
            data={voiceLibraryDisplayItems}
            height={voiceLibraryVirtualListHeight}
            itemHeight={VOICE_LIBRARY_ITEM_HEIGHT}
            itemKey={(item, index) =>
              item?.__voiceSectionHeader
                ? `section-${item.__voiceSectionHeader}`
                : getVoiceRenderKey(item, index)
            }
            onScroll={handleVoiceLibraryScroll}
          >
            {(item, index) => {
              if (item?.__voiceSectionHeader) {
                return (
                  <div className="chat-panel__voice-library-section">{item.__voiceSectionHeader}</div>
                );
              }
              const renderKey = getVoiceRenderKey(item, index);
              const selectionValue = getVoiceSelectionValue(item, index);
              return (
                <div
                  className="chat-panel__voice-library-row"
                  role="button"
                  tabIndex={0}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => handleVoiceSelect(selectionValue, item, activeVoiceTab)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleVoiceSelect(selectionValue, item, activeVoiceTab);
                    }
                  }}
                >
                  <VoiceCard
                    rowKey={renderKey}
                    item={item}
                    isSelected={selectedVoiceLibraryId === selectionValue}
                    isPlaying={playingVoiceId === String(item?.global_voice_id || '').trim()}
                    highlightMember={
                      activeVoiceTab === VOICE_TAB_MY &&
                      isMemberVoiceProvider(item?.price_provider || item?.providers || item?.provider)
                    }
                    showDelete={activeVoiceTab === VOICE_TAB_MY}
                    deleteDisabled={deletePendingIdSet.has(
                      buildVoicePendingKey(
                        item?.global_voice_id,
                        item?.price_provider || item?.providers || item?.provider
                      )
                    )}
                    favoriteLoading={
                      activeVoiceTab !== VOICE_TAB_MY &&
                      favoritePendingIdSet.has(String(item?.global_voice_id || '').trim())
                    }
                    showPrice={false}
                    onDelete={activeVoiceTab === VOICE_TAB_MY ? handleDeleteMyVoice : undefined}
                    onPreviewToggle={handlePreviewToggle}
                    onPreviewEnd={handlePreviewEnd}
                    onToggleFavorite={activeVoiceTab === VOICE_TAB_MY ? undefined : handleToggleFavorite}
                  />
                </div>
              );
            }}
          </VirtualList>
          {currentVoiceState.loadingMore ? (
            <div className="chat-panel__voice-library-status">加载更多...</div>
          ) : !hasMoreVoiceLibraryItems ? (
            <div className="chat-panel__voice-library-status">没有更多了</div>
          ) : null}
        </div>
      );
    }

    return (
      <div className="chat-panel__voice-library-popup">
        {activeVoiceTab === VOICE_TAB_ALL ? (
          <div
            className="chat-panel__voice-library-search-bar"
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            <Input
              allowClear
              className="chat-panel__voice-library-search"
              prefix={<Search size={14} color="#999999" aria-hidden="true" />}
              placeholder="在音色库中搜索音色名称或者音色ID"
              value={voiceSearchText}
              onChange={(event) => setVoiceSearchText(event.target.value)}
            />
          </div>
        ) : null}
        {activeVoiceTab === VOICE_TAB_ALL ? (
          <div
            className="chat-panel__voice-library-filters"
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
            }}
          >
            <Select
              size="small"
              allowClear={!hasLockedProvider}
              disabled={hasLockedProvider}
              placeholder="供应商"
              className="chat-panel__voice-library-filter"
              value={voiceLibraryFilters.provider}
              loading={voiceLibraryFilterOptionsLoading}
              options={voiceLibraryFilterOptions.providerOptions}
              onChange={(value) => handleVoiceLibraryFilterChange('provider', value)}
              getPopupContainer={getVoiceFilterPopupContainer}
            />
            <Select
              size="small"
              allowClear
              placeholder="性别"
              className="chat-panel__voice-library-filter"
              value={voiceLibraryFilters.gender}
              loading={voiceLibraryFilterOptionsLoading}
              options={voiceLibraryFilterOptions.genderOptions}
              onChange={(value) => handleVoiceLibraryFilterChange('gender', value)}
              getPopupContainer={getVoiceFilterPopupContainer}
            />
            <Select
              size="small"
              allowClear
              placeholder="语言"
              className="chat-panel__voice-library-filter"
              value={voiceLibraryFilters.language}
              loading={voiceLibraryFilterOptionsLoading}
              options={voiceLibraryFilterOptions.languageOptions}
              onChange={(value) => handleVoiceLibraryFilterChange('language', value)}
              getPopupContainer={getVoiceFilterPopupContainer}
            />
          </div>
        ) : null}
        {content}
        <div className="chat-panel__voice-library-tabs">
          <Tooltip title="全部音色">
            <button
              type="button"
              className={`chat-panel__voice-library-tab ${activeVoiceTab === VOICE_TAB_ALL ? 'active' : ''}`}
              aria-label="全部音色"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setActiveVoiceTab(VOICE_TAB_ALL);
              }}
            >
              <img className="chat-panel__voice-library-tab-icon" src={VoiceLibIcon} alt="" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip title="收藏音色">
            <button
              type="button"
              className={`chat-panel__voice-library-tab ${activeVoiceTab === VOICE_TAB_FAVORITES ? 'active' : ''}`}
              aria-label="收藏音色"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setActiveVoiceTab(VOICE_TAB_FAVORITES);
              }}
            >
              <img
                className="chat-panel__voice-library-tab-icon"
                src={VoiceCollectIcon}
                alt=""
                aria-hidden="true"
              />
            </button>
          </Tooltip>
          <Tooltip title="我的音色">
            <button
              type="button"
              className={`chat-panel__voice-library-tab ${activeVoiceTab === VOICE_TAB_MY ? 'active' : ''}`}
              aria-label="我的音色"
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setActiveVoiceTab(VOICE_TAB_MY);
              }}
            >
              <img className="chat-panel__voice-library-tab-icon" src={MyVoiceIcon} alt="" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>
    );
  }, [
    activeVoiceTab,
    currentVoiceState,
    emptyText,
    deletePendingIdSet,
    favoritePendingIdSet,
    handleDeleteMyVoice,
    handlePreviewEnd,
    handlePreviewToggle,
    handleToggleFavorite,
    handleVoiceLibraryFilterChange,
    handleVoiceLibraryScroll,
    handleVoiceSelect,
    hasLockedProvider,
    hasMoreVoiceLibraryItems,
    playingVoiceId,
    selectedVoiceLibraryId,
    setActiveVoiceTab,
    voiceLibraryFilterOptions,
    voiceLibraryFilterOptionsLoading,
    voiceLibraryFilters,
    voiceLibraryDisplayItems,
    voiceSearchText,
    voiceLibraryListHeight,
    voiceLibraryVirtualListHeight,
  ]);

  const triggerTitle = selectedVoiceLibraryItem?.title || label;
  const selectedText = selectedVoiceLibraryItem?.title || selectedVoiceLibraryItem?.global_voice_id || label;
  const selectedTriggerText = selectedVoiceLibraryItem
    ? (selectedTextPrefix ? `${selectedTextPrefix} ${selectedText}` : selectedText)
    : label;
  const selectedIsMyVoice =
    selectedVoiceLibraryItem?.sourceTab === VOICE_TAB_MY ||
    myVoiceState.items.some((item, index) => getVoiceSelectionValue(item, index) === selectedVoiceLibraryId);
  const selectedIsMemberVoice =
    selectedIsMyVoice &&
    isMemberVoiceProvider(
      selectedVoiceLibraryItem?.price_provider || selectedVoiceLibraryItem?.providers || selectedVoiceLibraryItem?.provider
    );
  const isActive = typeof active === 'boolean' ? active : voiceLibraryOpen;
  const triggerButton = (
    <button
      type="button"
      className={`chat-panel__tool-button ${isActive ? 'chat-panel__tool-button--sub-active' : ''}`}
      aria-label={triggerTitle}
      title={triggerTitle}
      disabled={disabled}
    >
      {selectedVoiceLibraryItem ? (
        <>
          {selectedVoiceLibraryItem?.avatar_url ? (
            <img
              className="chat-panel__tool-icon chat-panel__tool-avatar"
              src={selectedVoiceLibraryItem.avatar_url}
              alt=""
              aria-hidden="true"
            />
          ) : (
            <span className="chat-panel__tool-avatar chat-panel__tool-avatar--placeholder" aria-hidden="true">
              {String(selectedText || '?').slice(0, 1)}
            </span>
          )}
          <span
            className={`chat-panel__tool-text chat-panel__tool-selected-text ${
              selectedIsMemberVoice ? 'chat-panel__tool-selected-text--member' : ''
            }`}
          >
            {selectedTriggerText}
          </span>
        </>
      ) : (
        <>
          <img className="chat-panel__tool-icon" src={VoiceLibIcon} alt="" aria-hidden="true" />
          <span className="chat-panel__tool-text">{label}</span>
        </>
      )}
      <DownOutlined
        className={`chat-panel__tool-dropdown-arrow ${voiceLibraryOpen ? 'open' : ''}`}
        aria-hidden="true"
      />
    </button>
  );

  return (
    <Dropdown
      disabled={disabled}
      trigger={['click']}
      open={voiceLibraryOpen}
      onOpenChange={handleOpenChange}
      getPopupContainer={getPopupContainer}
      overlayClassName="chat-panel__voice-library-dropdown"
      placement={placement}
      menu={{ items: [] }}
      popupRender={() => voiceLibraryPopupContent}
    >
      {hideTrigger ? (
        <VoiceLibraryHiddenTrigger
          anchorElement={anchorElement}
          className="chat-panel__voice-library-hidden-trigger"
        />
      ) : (
        <span className="chat-panel__tool-dropdown-trigger">
          {triggerButton}
        </span>
      )}
    </Dropdown>
  );
};

export default VoiceLib;
