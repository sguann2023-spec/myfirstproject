import { completeAfterDrain, preserveHydratedMessageBodies, normalizeLiveMessageModel, ownsChatCompletion, hasActiveChatRequest } from './chatStreamLifecycle';
import { mergeTokenTelemetry } from '../../packages/shared/tokenTelemetry';
import { isAskUserQuestionTool } from '../../packages/shared/userInteraction'
import { mergeSessionArtifact } from '../../components/Chat/sessionArtifacts';
import { normalizePinnedVideos, resolvePinnedVideoEvent, mergePinnedVideo } from '../../components/Chat/pinnedVideos';
import { normalizePinnedImages, resolvePinnedImageEvent, mergePinnedImage } from '../../components/Chat/pinnedImages';
import { normalizePinnedAudios, resolvePinnedAudioEvent, mergePinnedAudio } from '../../components/Chat/pinnedAudioMetadata';
import { normalizePinnedDrafts, resolvePinnedDraftEvent, mergePinnedDraft, applyPinnedDraftMetadata } from '../../components/Chat/pinnedDraftMetadata';
// HomePage 组件
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import './HomePage.css';
import { electronStore } from '../../shared/electronStore';
import { validateTextStyleRanges } from '../../shared/textTypography';
import { normalizeTextEffectParams } from '../../shared/textEffects';
import { buildReversePromptBlocks, normalizeReversePromptRequest } from '../../shared/reversePrompt';
import { buildVideoUnderstandBlocks, normalizeVideoUnderstandRequest } from '../../shared/videoUnderstand';
import { buildSubtitleRecognitionBlocks, normalizeSubtitleRecognitionRequest } from '../../shared/subtitleRecognition';
import LogoIcon from '../../../public/logo-circle.png';
import VipIcon from '../../../public/vip_icon.png';
import { countTodayDrafts, searchDraft } from '../../api/capcut';
import { fetchMessagesSummary, getChatModelList } from '../../api/chat';
import DPane from '../../components/DPane/DPane';
import DailyCheckin from '../../components/DailyCheckin/DailyCheckin';
import DraftList from '../../components/DraftList';
import DownloadDualList from '../../components/DownloadDualList/DownloadDualList';
import DraftPreview from '../../components/DraftPreview/DraftPreview';
import { loggerService } from '@logger';
import { DownloadController } from '../../shared/DownloadController.js';
import { mapDownloadErrorMessage } from '../../shared/downloadErrorMessage';
import DownloadList from '../../components/DownloadList/DownloadList';
import DraftDownloadSuccessPreview from '../../components/DraftDownloadSuccessPreview/DraftDownloadSuccessPreview';
import PresetList from '../../components/PresetList/PresetList';
import Preset from '../../components/Preset/Preset';
import ChatHistoryList, { isWeChatWorkspace } from '../../components/ChatHistoryList/ChatHistoryList';
import { canReuseWeChatWorkspaceSession, createWeChatSessionDiscovery, getWeChatWorkspaceInheritance, mergeBackendWeChatSession } from './weChatSessionDiscovery';
import { applyBackendModelPreferences, buildModelPreferenceUpdate } from './sessionModelSync';
import { createWeChatDeliveryNotifier } from './weChatDesktopActions';
import { disconnectWeChat, openWeChatChat } from './weChatConnect';
import WeChatConnectDialog from '../../components/WeChatSettings/WeChatConnectDialog';
import Chat from '../../components/Chat/Chat';
import { sendQueue } from '../../components/Chat/sendQueue';
import composerDraftCache from '../../components/Chat/Composer/composerDraftCache';
import { normalizeAttachmentPurpose } from '../../components/Chat/Composer/attachmentPurpose';
import {
  buildSkillExampleApplyDetail,
  dispatchSkillExampleApply,
  dispatchSkillExampleReset,
  loadSkillExample,
  stashPendingSkillExample
} from '../../components/Chat/Composer/skillExample';
import SkillStorePage from '../../components/SkillStore';
import { getMembershipSummary } from '../../api/membership';
import { getRechargeBalance } from '../../api/recharge';
import { tokenStore } from '../../auth';
import { MEMBER_COLOR } from '../../constants/member';
import { normalizeChatError, shouldSuppressCancelledTurnError } from '../../shared/chatError';
import { toMediaSrc } from '../../shared/mediaSrc.js';
import { sendChatRetry } from '../../shared/chatRetry';
import { normalizePresetAddRequestPayload } from '../../shared/presetAddRequest';
import { normalizeAudioAddRequestPayload } from '../../shared/audioAddRequest';
import { normalizeImageAddRequestPayload } from '../../shared/imageAddRequest';
import { normalizeSpeechRequestPayload } from '../../shared/speechRequest';
import { normalizeSeedAudioSubmissionRequestPayload, resolveSeedAudioPendingReferences } from '../../shared/seedAudioRequest';
import { normalizeAiVideoRequestPayload } from '../../shared/aiVideoRequest';
import { normalizeImageGenerateRequestPayload } from '../../shared/imageGenerateRequest';
import { normalizeDigitalHumanRequestPayload } from '../../shared/digitalHumanRequest';
import { buildVoiceConversionRequestProcessingBlocks, normalizeVoiceConversionRequestPayload } from '../../shared/voiceConversionRequest';
import { isBeginnerGuideCompleted, isBeginnerGuideReopenPending } from '../../shared/beginnerGuide';
import { limitInlineText, limitInlineToolPayload, sanitizeInlinePayload } from '../../shared/sessionPayloadLimits';
import { resolveToolArguments } from '../../shared/parseToolArguments';
import { resolveWorkspaceParentDirForAgent } from '../../shared/workspaceParentDir';
import appStore from '../../renderer/src/store';
import { updateOneBlock, upsertManyBlocks } from '../../renderer/src/store/messageBlock';
import { newMessagesActions } from '../../renderer/src/store/newMessage';
import { userQuestionsActions } from '../../renderer/src/store/userQuestions';
import { preserveAskUserQuestionInput, restorePendingAskUserQuestion } from '../../renderer/src/utils/askUserQuestionSnapshot';
import { setupChannelStream } from '../../renderer/src/store/thunk/messageThunk';
import { MessageBlockStatus } from '../../renderer/src/types/newMessage';
import { createImageBlock, createMainTextBlock, createMessage } from '../../renderer/src/utils/messageUtils/create';
import { IpcChannel } from '../../packages/shared/IpcChannel';
import { isChatSessionAwaitingConfirmation, isChatSessionCompleted, isChatSessionPending, shouldDeferChatHistoryHydration } from '../../shared/chatSessionCompletion';
import { compareChatSessionOrder, getChatSessionOrderTime } from '../../shared/chatSessionOrder';
import { dispatchTaskFinishedNotification, dispatchTaskInputRequiredNotification } from '../../renderer/src/utils/taskNotification';
import { subscribeTaskNotificationPreferences } from '../../renderer/src/utils/taskNotificationPreferences';
import { isFocused } from '../../renderer/src/utils/window';
import { useFullscreen } from '../../renderer/src/hooks/useFullscreen';
import { usePreviewWindowReady } from './usePreviewWindowReady';
import { buildProvidersState, toModelOption, customModelToOption, buildChatModelProviders } from './chatProviders';
import { useCustomChatModels } from './useCustomChatModels';
import { useOfficialModelPrefs } from './useOfficialModelPrefs';
import { CHAT_MODEL_KEY, useChatModelPreference } from './useChatModelPreference';
import { MODEL_THINKING_LEVELS_KEY, useModelThinkingLevels } from './useModelThinkingLevels';
const logger = loggerService.withContext('HomePage');

const CHAT_STORAGE_KEY = 'capcut-helper-chat-sessions-v1';
const CHAT_ACTIVE_ID_KEY = 'capcut-helper-chat-active-id-v1';
const CHAT_UNREAD_STORAGE_KEY = 'capcut-helper-chat-unread-v1';
// 前台完成后的历史持久化广播仍会以 headless=true 到达，时间窗内的重复结束信号直接吞掉。
const CHAT_TASK_FINISHED_DEDUPE_MS = 3000;
const DEFAULT_CHAT_TITLE = '新对话';
const CHAT_MODELS = ['gpt-5.3-codex', 'claude-opus-4-7'];
const VECTCUT_ANTHROPIC_API_BASE_URL = 'https://open.vectcut.com/llm/chat';
const CHAT_SNAPSHOT_THROTTLE_MS = 100;
const CHAT_PERSIST_DEBOUNCE_MS = 800;
const DEFAULT_RUNTIME_AGENT_ID = 'vectcut_claw_default';
const WORKSPACE_STORE_KEY = 'chat-workspaces:v1';
const AUTO_WORKSPACE_STATUS_TEXT = '正在新建工作空间...';
const PASTED_MEDIA_DIRECTORY = 'pasted-media';
const QUICK_CHILDRENS_PICTURE_BOOK_SKILL_NAME = 'childrensbook';
const QUICK_TRENDY_KOUBO_SKILL_NAME = 'trendykoubo';
const QUICK_LIVE_CLIPPING_SKILL_NAME = 'liveclipping';
const QUICK_TRAVEL_GUIDE_SKILL_NAME = 'travelguide';
const QUICK_SWEATER_SELLING_SKILL_NAME = 'sweaterselling';
const QUICK_CONVENIENCE_STORE_TOUR_SKILL_NAME = 'conveniencestore';
const QUICK_EDUCATION_KNOWLEDGE_SKILL_NAME = 'educationknowledge';
const BLOCK_NEW_CHAT_AFTER_TIMEOUT_MESSAGE = '当前会话已超时，请先在当前会话继续，暂不支持自动新建对话。';

// 未读红点持久化：任务在用户没看着的时候结束的会话集合。重启后红点保留，点击会话/聚焦自动清除。
const loadChatSessionUnreadMap = () => {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CHAT_UNREAD_STORAGE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const normalized = {};
    for (const [key, value] of Object.entries(parsed)) {
      const chatId = String(key || '').trim();
      if (chatId && value === true) normalized[chatId] = true;
    }
    return normalized;
  } catch {
    return {};
  }
};

const normalizeLocalPath = (value = '') => String(value || '').replace(/\\/g, '/');
const createLocalFilePreviewUrl = (filePath = '') => {
  const normalizedPath = normalizeLocalPath(filePath).trim();
  if (!normalizedPath) return '';
  const normalizedPathname = normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`;
  return encodeURI(`file://${normalizedPathname}`);
};
const buildMarkdownFileLink = (name = '', url = '') => {
  const safeName = String(name || '附件')
    .replace(/\\/g, '\\\\')
    .replace(/\]/g, '\\]');
  return `[${safeName}](${url})`;
};
const getFileExtension = (value = '') => {
  const normalizedValue = String(value || '').trim();
  const matched = normalizedValue.match(/\.([a-zA-Z0-9]+)$/);
  return matched ? matched[1].toLowerCase() : '';
};
const getClipboardFileExtension = (file = {}) => {
  const explicitExtension = getFileExtension(file?.name || '');
  if (explicitExtension) return explicitExtension;

  const mimeType = String(file?.type || '').trim().toLowerCase();
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/gif') return 'gif';
  if (mimeType === 'image/bmp') return 'bmp';
  if (mimeType === 'image/svg+xml') return 'svg';
  return 'png';
};
const buildPendingAttachmentFileName = (item = {}, index = 0) => {
  const currentName = String(item?.name || '').trim();
  const extension = getClipboardFileExtension({
    name: currentName,
    type: item?.fileType || item?.file?.type || '',
  });
  const hasPendingGeneratedName = /^pasted_image_[0-9]+_[a-z0-9]+(?:_[0-9]+)?\.[a-z0-9]+$/i.test(currentName);
  if (hasPendingGeneratedName) return currentName;
  return `pasted_image_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${index}.${extension}`;
};
const replaceFirstOccurrence = (content = '', target = '', replacement = '') => {
  const normalizedContent = String(content || '');
  const normalizedTarget = String(target || '');
  if (!normalizedTarget) return normalizedContent;
  const targetIndex = normalizedContent.indexOf(normalizedTarget);
  if (targetIndex < 0) return normalizedContent;
  return `${normalizedContent.slice(0, targetIndex)}${replacement}${normalizedContent.slice(targetIndex + normalizedTarget.length)}`;
};
const getSessionWorkspacePath = (session) => {
  const config = session?.configuration && typeof session.configuration === 'object' ? session.configuration : {};
  return normalizeLocalPath(config.selected_workspace_path || session?.accessible_paths?.[0] || '').trim();
};
const joinLocalPath = (...segments) => {
  const joinPath = window?.electronAPI?.path?.join;
  if (typeof joinPath === 'function') {
    return normalizeLocalPath(joinPath(...segments));
  }
  return normalizeLocalPath(segments.filter(Boolean).join('/')).replace(/\/+/g, '/');
};
const resolveDefaultWorkspaceParentDir = (appInfo, agentId = DEFAULT_RUNTIME_AGENT_ID) => {
  const appDataPath = normalizeLocalPath(appInfo?.appDataPath || '');
  if (!appDataPath) return '';
  return resolveWorkspaceParentDirForAgent({
    agentId,
    appDataPath,
    joinPath: window?.electronAPI?.path?.join
  });
};
const dedupeWorkspacePaths = (paths = []) => Array.from(new Set(
  (Array.isArray(paths) ? paths : []).map((item) => normalizeLocalPath(item).trim()).filter(Boolean)
));
const moveWorkspacePathToFront = (paths = [], targetPath = '') => {
  const normalizedTargetPath = normalizeLocalPath(targetPath).trim();
  if (!normalizedTargetPath) return dedupeWorkspacePaths(paths);
  return dedupeWorkspacePaths([normalizedTargetPath, ...paths]);
};
const getWorkspaceVisitTimestamp = (value) => {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
};
const normalizeWorkspaceAccessTimes = (accessTimes = {}, knownPaths = []) => {
  const normalizedKnownPaths = dedupeWorkspacePaths(knownPaths);
  const normalizedTimes = {};

  if (accessTimes && typeof accessTimes === 'object') {
    Object.entries(accessTimes).forEach(([workspacePath, value]) => {
      const normalizedPath = normalizeLocalPath(workspacePath).trim();
      const timestamp = getWorkspaceVisitTimestamp(value);
      if (normalizedPath && timestamp > 0) {
        normalizedTimes[normalizedPath] = timestamp;
      }
    });
  }

  const migrationBase = Date.now();
  normalizedKnownPaths.forEach((workspacePath, index) => {
    if (!normalizedTimes[workspacePath]) {
      normalizedTimes[workspacePath] = migrationBase - index;
    }
  });

  return normalizedTimes;
};
const markWorkspaceVisited = (store = {}, workspacePath = '', visitedAt = Date.now()) => {
  const normalizedWorkspacePath = normalizeLocalPath(workspacePath).trim();
  if (!normalizedWorkspacePath) {
    const library = dedupeWorkspacePaths(store?.library);
    const recent = dedupeWorkspacePaths(store?.recent);
    return {
      library,
      recent,
      accessTimes: normalizeWorkspaceAccessTimes(store?.accessTimes, [...library, ...recent])
    };
  }

  const library = dedupeWorkspacePaths([...(store?.library || []), normalizedWorkspacePath]);
  const recent = moveWorkspacePathToFront(store?.recent || [], normalizedWorkspacePath);
  const accessTimes = normalizeWorkspaceAccessTimes(store?.accessTimes, [...library, ...recent]);
  accessTimes[normalizedWorkspacePath] = getWorkspaceVisitTimestamp(visitedAt) || Date.now();

  return {
    library,
    recent,
    accessTimes
  };
};
const readWorkspaceStore = () => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { library: [], recent: [], accessTimes: {} };
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORE_KEY);
    if (!raw) return { library: [], recent: [], accessTimes: {} };
    const parsed = JSON.parse(raw);
    const library = dedupeWorkspacePaths(parsed?.library);
    const recent = dedupeWorkspacePaths(parsed?.recent);
    return {
      library,
      recent,
      accessTimes: normalizeWorkspaceAccessTimes(parsed?.accessTimes, [...library, ...recent])
    };
  } catch (_error) {
    return { library: [], recent: [], accessTimes: {} };
  }
};
const writeWorkspaceStore = (store = {}) => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const library = dedupeWorkspacePaths(store?.library);
    const recent = dedupeWorkspacePaths(store?.recent);
    window.localStorage.setItem(
      WORKSPACE_STORE_KEY,
      JSON.stringify({
        library,
        recent,
        accessTimes: normalizeWorkspaceAccessTimes(store?.accessTimes, [...library, ...recent])
      })
    );
  } catch (_error) {
    // ignore storage failures
  }
};
const removeWorkspacePathFromStore = (store = {}, workspacePath = '') => {
  const normalizedWorkspacePath = normalizeLocalPath(workspacePath).trim();
  if (!normalizedWorkspacePath) {
    return {
      library: dedupeWorkspacePaths(store?.library),
      recent: dedupeWorkspacePaths(store?.recent),
      accessTimes: normalizeWorkspaceAccessTimes(store?.accessTimes, [
        ...dedupeWorkspacePaths(store?.library),
        ...dedupeWorkspacePaths(store?.recent)
      ])
    };
  }

  const library = dedupeWorkspacePaths(store?.library).filter((path) => path !== normalizedWorkspacePath);
  const recent = dedupeWorkspacePaths(store?.recent).filter((path) => path !== normalizedWorkspacePath);
  return {
    library,
    recent,
    accessTimes: normalizeWorkspaceAccessTimes(store?.accessTimes, [...library, ...recent])
  };
};
const getAutoWorkspaceDatePrefix = (value = Date.now()) => {
  const date = new Date(value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}_${day}`;
};

const getWorkspaceNameFromEntry = (entry) => {
  const normalizedEntry = normalizeLocalPath(typeof entry === 'string' ? entry : entry?.name || '').trim();
  if (!normalizedEntry) return '';
  const segments = normalizedEntry.split('/').filter(Boolean);
  return segments[segments.length - 1] || '';
};

const buildAutoWorkspaceName = async (parentDir = '') => {
  const prefix = getAutoWorkspaceDatePrefix();
  const normalizedParentDir = normalizeLocalPath(parentDir).trim();
  if (!normalizedParentDir || !window?.api?.file?.listDirectory) {
    return prefix;
  }

  try {
    const entries = await window.api.file.listDirectory(normalizedParentDir, {
      recursive: false,
      includeHidden: false,
      includeFiles: false,
      includeDirectories: true,
      maxEntries: 1000
    });

    const matchedSuffixes = (Array.isArray(entries) ? entries : []).reduce((acc, entry) => {
      const name = getWorkspaceNameFromEntry(entry);
      if (name === prefix) {
        acc.push(0);
        return acc;
      }
      const matched = name.match(new RegExp(`^${prefix}_(\\d+)$`));
      if (matched) {
        acc.push(Number(matched[1]) || 0);
      }
      return acc;
    }, []);

    if (matchedSuffixes.length === 0) {
      return prefix;
    }

    return `${prefix}_${Math.max(...matchedSuffixes) + 1}`;
  } catch (_error) {
    return prefix;
  }
};
const seedWorkspaceSkeleton = async (workspacePath) => {
  const seedResult = await window.electronAPI.agentSkills.seedWorkspace({ workspace: workspacePath });
  if (!seedResult?.ok) {
    throw new Error(seedResult?.error || '初始化工作空间失败');
  }
};
const persistPendingChatLocalAttachments = async ({
  workspacePath = '',
  imageAttachmentPreviews = [],
  pendingLocalAttachments = [],
}) => {
  const normalizedWorkspacePath = normalizeLocalPath(workspacePath).trim();
  if (!normalizedWorkspacePath || pendingLocalAttachments.length === 0) {
    return {
      content: '',
      imageAttachmentPreviews,
      persistedEntries: [],
      replaceContentPlaceholders: (content = '') => String(content || ''),
    };
  }

  const targetDirectory = joinLocalPath(normalizedWorkspacePath, PASTED_MEDIA_DIRECTORY);
  await window.api.file.mkdir(targetDirectory);

  const persistedEntries = await Promise.all(
    pendingLocalAttachments.map(async (item) => {
      const file = item?.file;
      const originalName = String(item?.name || '').trim();
      const name = buildPendingAttachmentFileName(item);
      const uid = String(item?.uid || '').trim();
      if (!uid || !name || !file || typeof file.arrayBuffer !== 'function') {
        return null;
      }

      const targetPath = joinLocalPath(targetDirectory, name);
      const buffer = new Uint8Array(await file.arrayBuffer());
      await window.api.file.write(targetPath, buffer);
      return {
        uid,
        originalName,
        name,
        sourcePath: targetPath,
        fileUrl: createLocalFilePreviewUrl(targetPath),
        purpose: normalizeAttachmentPurpose(item?.purpose),
      };
    })
  );

  const persistedByUid = new Map(
    persistedEntries
      .filter(Boolean)
      .map((item) => [item.uid, item])
  );

  return {
    persistedEntries: persistedEntries.filter(Boolean),
    imageAttachmentPreviews: imageAttachmentPreviews.map((item) => {
      const persisted = persistedByUid.get(String(item?.uid || '').trim());
      if (!persisted) return item;
      return {
        ...item,
        name: persisted.name,
        sourcePath: persisted.sourcePath,
        sourceType: 'local',
        purpose: normalizeAttachmentPurpose(item.purpose || persisted.purpose),
      };
    }),
    replaceContentPlaceholders(content = '') {
      let nextContent = String(content || '');
      persistedEntries.filter(Boolean).forEach((item) => {
        const placeholder = `#${item.originalName || item.name}`;
        const markdownLink = buildMarkdownFileLink(item.name, item.fileUrl);
        nextContent = replaceFirstOccurrence(nextContent, placeholder, markdownLink);
      });
      return nextContent;
    }
  };
};
const resolveAiVideoRequestLocalAttachmentUrls = (aiVideoRequest = null, persistedEntries = []) => {
  if (!aiVideoRequest || typeof aiVideoRequest !== 'object' || !Array.isArray(aiVideoRequest.content)) {
    return aiVideoRequest;
  }

  const persistedByUid = new Map(
    (Array.isArray(persistedEntries) ? persistedEntries : [])
      .filter((item) => item?.uid && item?.sourcePath)
      .map((item) => [String(item.uid).trim(), String(item.sourcePath).trim()])
  );
  if (persistedByUid.size === 0) return aiVideoRequest;

  const content = aiVideoRequest.content.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const type = String(item.type || '').trim();
    const mediaField = type === 'image_url' ? 'image_url'
      : type === 'video_url' ? 'video_url'
        : type === 'audio_url' ? 'audio_url' : '';
    if (!mediaField) return item;

    const rawMedia = item[mediaField];
    const rawUrl = typeof rawMedia === 'string'
      ? rawMedia.trim()
      : String(rawMedia?.url || '').trim();
    const uid = rawUrl.startsWith('local-attachment:') ? rawUrl.slice('local-attachment:'.length).trim() : '';
    const sourcePath = uid ? persistedByUid.get(uid) : '';
    if (!sourcePath) return item;

    return {
      ...item,
      [mediaField]: { url: sourcePath },
    };
  });

  return {
    ...aiVideoRequest,
    content,
  };
};
const resolveImageGenerateRequestLocalAttachmentUrls = (imageGenerateRequest = null, persistedEntries = []) => {
  if (!imageGenerateRequest || typeof imageGenerateRequest !== 'object') {
    return imageGenerateRequest;
  }

  const persistedByUid = new Map(
    (Array.isArray(persistedEntries) ? persistedEntries : [])
      .filter((item) => item?.uid && item?.sourcePath)
      .map((item) => [String(item.uid).trim(), String(item.sourcePath).trim()])
  );
  if (persistedByUid.size === 0) return imageGenerateRequest;

  const replaceLocalAttachment = (value = '') => {
    const normalized = String(value || '').trim();
    const uid = normalized.startsWith('local-attachment:') ? normalized.slice('local-attachment:'.length).trim() : '';
    return uid && persistedByUid.get(uid) ? persistedByUid.get(uid) : normalized;
  };
  const replaceLocalAttachmentArray = (value) => (Array.isArray(value)
    ? value.map(replaceLocalAttachment).filter(Boolean)
    : value);

  return {
    ...imageGenerateRequest,
    ...(imageGenerateRequest.referenceImages ? { referenceImages: replaceLocalAttachmentArray(imageGenerateRequest.referenceImages) } : {}),
    ...(imageGenerateRequest.reference_images ? { reference_images: replaceLocalAttachmentArray(imageGenerateRequest.reference_images) } : {}),
    ...(imageGenerateRequest.sourceImages ? { sourceImages: replaceLocalAttachmentArray(imageGenerateRequest.sourceImages) } : {}),
    ...(imageGenerateRequest.sourceImage ? { sourceImage: replaceLocalAttachment(imageGenerateRequest.sourceImage) } : {}),
    ...(imageGenerateRequest.baseImage ? { baseImage: replaceLocalAttachment(imageGenerateRequest.baseImage) } : {}),
    ...(imageGenerateRequest.editImage ? { editImage: replaceLocalAttachment(imageGenerateRequest.editImage) } : {}),
    ...(imageGenerateRequest.referenceImage ? { referenceImage: replaceLocalAttachment(imageGenerateRequest.referenceImage) } : {}),
  };
};
const resolveVoiceConversionRequestLocalAttachmentUrls = (voiceConversionRequest = null, persistedEntries = []) => {
  if (!voiceConversionRequest || typeof voiceConversionRequest !== 'object') {
    return voiceConversionRequest;
  }

  const persistedByUid = new Map(
    (Array.isArray(persistedEntries) ? persistedEntries : [])
      .filter((item) => item?.uid && item?.sourcePath)
      .map((item) => [String(item.uid).trim(), String(item.sourcePath).trim()])
  );
  if (persistedByUid.size === 0) return voiceConversionRequest;

  const replaceLocalAttachment = (value = '') => {
    const normalized = String(value || '').trim();
    const uid = normalized.startsWith('local-attachment:') ? normalized.slice('local-attachment:'.length).trim() : '';
    return uid && persistedByUid.get(uid) ? persistedByUid.get(uid) : normalized;
  };

  return {
    ...voiceConversionRequest,
    ...(voiceConversionRequest.audio_url || voiceConversionRequest.audioUrl
      ? { audio_url: replaceLocalAttachment(voiceConversionRequest.audio_url || voiceConversionRequest.audioUrl) }
      : {}),
    ...(voiceConversionRequest.video_url || voiceConversionRequest.videoUrl
      ? { video_url: replaceLocalAttachment(voiceConversionRequest.video_url || voiceConversionRequest.videoUrl) }
      : {}),
  };
};
const resolveDigitalHumanRequestLocalAttachmentUrls = (digitalHumanRequest = null, persistedEntries = []) => {
  if (!digitalHumanRequest || typeof digitalHumanRequest !== 'object') {
    return digitalHumanRequest;
  }

  const persistedByUid = new Map(
    (Array.isArray(persistedEntries) ? persistedEntries : [])
      .filter((item) => item?.uid && item?.sourcePath)
      .map((item) => [String(item.uid).trim(), String(item.sourcePath).trim()])
  );
  if (persistedByUid.size === 0) return digitalHumanRequest;

  const replaceLocalAttachment = (value = '') => {
    const normalized = String(value || '').trim();
    const uid = normalized.startsWith('local-attachment:') ? normalized.slice('local-attachment:'.length).trim() : '';
    return uid && persistedByUid.get(uid) ? persistedByUid.get(uid) : normalized;
  };

  return {
    ...digitalHumanRequest,
    ...(digitalHumanRequest.image_url || digitalHumanRequest.imageUrl
      ? { image_url: replaceLocalAttachment(digitalHumanRequest.image_url || digitalHumanRequest.imageUrl) }
      : {}),
    ...(digitalHumanRequest.video_url || digitalHumanRequest.videoUrl
      ? { video_url: replaceLocalAttachment(digitalHumanRequest.video_url || digitalHumanRequest.videoUrl) }
      : {}),
  };
};
const parseDraftResolutionDimensions = (value = '') => {
  const [rawWidth = '', rawHeight = ''] = String(value || '').trim().toLowerCase().split('x');
  const width = Number.parseInt(rawWidth, 10);
  const height = Number.parseInt(rawHeight, 10);
  return {
    width: Number.isFinite(width) && width > 0 ? width : undefined,
    height: Number.isFinite(height) && height > 0 ? height : undefined,
  };
};
const normalizeDraftRequestPayload = (draftRequest = {}, cover = '') => {
  if (!draftRequest || typeof draftRequest !== 'object') return null;
  const { width, height } = parseDraftResolutionDimensions(draftRequest?.resolution);
  const resolvedWidth = Number.isFinite(Number(draftRequest?.width)) ? Number(draftRequest.width) : width;
  const resolvedHeight = Number.isFinite(Number(draftRequest?.height)) ? Number(draftRequest.height) : height;
  const resolvedName = String(draftRequest?.name || '').trim();
  const resolvedCover = String(cover || draftRequest?.cover || '').trim();
  return {
    action: 'create',
    ...(resolvedWidth ? { width: resolvedWidth } : {}),
    ...(resolvedHeight ? { height: resolvedHeight } : {}),
    ...(resolvedName ? { name: resolvedName } : {}),
    ...(resolvedCover ? { cover: resolvedCover } : {})
  };
};
const normalizeDraftDownloadRequestPayload = (draftDownloadRequest = {}) => {
  if (!draftDownloadRequest || typeof draftDownloadRequest !== 'object') return null;
  const normalizedDrafts = Array.isArray(draftDownloadRequest?.drafts)
    ? draftDownloadRequest.drafts
      .filter((item) => item && typeof item === 'object')
      .map((item) => {
        const draftId = String(item?.draftId || item?.draft_id || '').trim();
        if (!draftId) return null;
        const draftName = String(item?.draftName || item?.draft_name || '').trim();
        const cover = String(item?.cover || '').trim();
        return {
          draftId,
          ...(draftName ? { draftName } : {}),
          ...(cover ? { cover } : {})
        };
      })
      .filter(Boolean)
    : [];

  if (normalizedDrafts.length > 0) {
    return { drafts: normalizedDrafts };
  }

  const draftId = String(draftDownloadRequest?.draftId || draftDownloadRequest?.draft_id || '').trim();
  if (!draftId) return null;
  const draftName = String(draftDownloadRequest?.draftName || draftDownloadRequest?.draft_name || '').trim();
  const cover = String(draftDownloadRequest?.cover || '').trim();
  return {
    drafts: [{
      draftId,
      ...(draftName ? { draftName } : {}),
      ...(cover ? { cover } : {})
    }]
  };
};
const normalizeDraftExportRequestPayload = (draftExportRequest = {}) => normalizeDraftDownloadRequestPayload(draftExportRequest);
const normalizeDraftModifyRequestPayload = (draftModifyRequest = {}, cover = '') => {
  if (!draftModifyRequest || typeof draftModifyRequest !== 'object') return null;
  const draftId = String(draftModifyRequest?.draftId || draftModifyRequest?.draft_id || '').trim();
  if (!draftId) return null;
  const name = String(draftModifyRequest?.name || '').trim();
  const resolvedCover = String(cover || draftModifyRequest?.cover || '').trim();
  return {
    draftId,
    ...(name ? { name } : {}),
    ...(resolvedCover ? { cover: resolvedCover } : {})
  };
};
const normalizeTextAddRequestPayload = (textAddRequest = {}, fallbackText = '') => {
  if (!textAddRequest || typeof textAddRequest !== 'object') return null;
  const draftId = String(textAddRequest?.draftId || textAddRequest?.draft_id || '').trim();
  if (!draftId) return null;
  const text = String(textAddRequest?.text || fallbackText || '');
  if (!text.trim()) return null;
  const textStyles = validateTextStyleRanges(text, textAddRequest?.text_styles ?? textAddRequest?.textStyles);
  const startValue = Number(textAddRequest?.start);
  const start = Number.isFinite(startValue) ? startValue : 0;
  const endValue = Number(textAddRequest?.end);
  const end = Number.isFinite(endValue) && endValue > start ? endValue : start + 3;
  const font = String(textAddRequest?.font || '').trim();
  const fontColor = String(textAddRequest?.font_color || textAddRequest?.fontColor || '').trim();
  const fontSize = Number(textAddRequest?.font_size ?? textAddRequest?.fontSize);
  const letterSpacing = Number(textAddRequest?.letter_spacing ?? textAddRequest?.letterSpacing);
  const lineSpacing = Number(textAddRequest?.line_spacing ?? textAddRequest?.lineSpacing);
  const scaleX = Number(textAddRequest?.scale_x ?? textAddRequest?.scaleX);
  const scaleY = Number(textAddRequest?.scale_y ?? textAddRequest?.scaleY);
  const transformXPx = Number(textAddRequest?.transform_x_px ?? textAddRequest?.transformXPx);
  const transformYPx = Number(textAddRequest?.transform_y_px ?? textAddRequest?.transformYPx);
  const fixedWidth = Number(textAddRequest?.fixed_width_px ?? textAddRequest?.fixedWidthPx ?? textAddRequest?.fixed_width ?? textAddRequest?.fixedWidth);
  const fixedHeight = Number(textAddRequest?.fixed_height_px ?? textAddRequest?.fixedHeightPx ?? textAddRequest?.fixed_height ?? textAddRequest?.fixedHeight);
  const rotation = Number(textAddRequest?.rotation);
  const align = Number(textAddRequest?.align);
  const trackName = String(textAddRequest?.track_name || textAddRequest?.trackName || '').trim();
  const relativeIndex = Number(textAddRequest?.relative_index ?? textAddRequest?.relativeIndex);
  return {
    draft_id: draftId,
    text,
    start,
    end,
    ...(font ? { font } : {}),
    ...(fontColor ? { font_color: fontColor } : {}),
    ...(Number.isFinite(fontSize) && fontSize > 0 ? { font_size: fontSize } : {}),
    ...(textStyles.length ? { text_styles: textStyles } : {}),
    ...normalizeTextEffectParams(textAddRequest),
    ...(Number.isFinite(letterSpacing) ? { letter_spacing: letterSpacing } : {}),
    ...(Number.isFinite(lineSpacing) ? { line_spacing: lineSpacing } : {}),
    ...(Number.isFinite(scaleX) ? { scale_x: scaleX } : {}),
    ...(Number.isFinite(scaleY) ? { scale_y: scaleY } : {}),
    ...(Number.isFinite(transformXPx) ? { transform_x_px: transformXPx } : {}),
    ...(Number.isFinite(transformYPx) ? { transform_y_px: transformYPx } : {}),
    ...(Number.isFinite(fixedWidth) ? { fixed_width_px: fixedWidth } : {}),
    ...(Number.isFinite(fixedHeight) ? { fixed_height_px: fixedHeight } : {}),
    ...(Number.isFinite(rotation) ? { rotation } : {}),
    ...(typeof textAddRequest?.bold === 'boolean' ? { bold: textAddRequest.bold } : {}),
    ...(typeof textAddRequest?.italic === 'boolean' ? { italic: textAddRequest.italic } : {}),
    ...(typeof textAddRequest?.underline === 'boolean' ? { underline: textAddRequest.underline } : {}),
    ...(typeof textAddRequest?.vertical === 'boolean' ? { vertical: textAddRequest.vertical } : {}),
    ...(Number.isInteger(align) ? { align } : {}),
    ...(trackName ? { track_name: trackName } : {}),
    ...(Number.isInteger(relativeIndex) ? { relative_index: relativeIndex } : {})
  };
};
const normalizeDraftInspectRequestPayload = (draftInspectRequest = {}, requestId = '') => {
  if (!draftInspectRequest || typeof draftInspectRequest !== 'object') return null;
  const draftId = String(draftInspectRequest?.draftId || draftInspectRequest?.draft_id || '').trim();
  if (!draftId) return null;
  const requirement = String(
    draftInspectRequest?.requirement
    || draftInspectRequest?.inspectRequirement
    || draftInspectRequest?.query
    || ''
  ).trim();
  const resolvedRequestId = String(draftInspectRequest?.requestId || requestId || '').trim();
  return {
    draftId,
    ...(requirement ? { requirement } : {}),
    ...(resolvedRequestId ? { requestId: resolvedRequestId } : {})
  };
};
const resolveDraftRequestCover = (imageAttachmentPreviews = []) => {
  const firstImage = imageAttachmentPreviews.find((item) => (
    String(item?.fileType || '').toLowerCase().startsWith('image/')
  ));
  if (!firstImage) return '';
  return String(
    firstImage?.sourcePath
    || firstImage?.url
    || firstImage?.previewUrl
    || firstImage?.thumbnailUrl
    || ''
  ).trim();
};
const buildDraftRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  draftRequest = {},
  modelId = '',
}) => {
  const toolCallId = `draft_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-draft-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-management__create_draft',
    arguments: draftRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-management__create_draft',
          name: 'mcp__vectcut__draft-management__create_draft',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: draftRequest,
        status: 'pending'
      }
    }
  }];
};
const buildDraftDownloadRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  draftDownloadRequest = {},
  modelId = '',
}) => {
  const toolCallId = `draft_download_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-draft-download-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-download__download_draft',
    arguments: draftDownloadRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-download__download_draft',
          name: 'mcp__vectcut__draft-download__download_draft',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: draftDownloadRequest,
        status: 'pending'
      }
    }
  }];
};
const buildDraftExportRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  draftExportRequest = {},
  modelId = '',
}) => {
  const toolCallId = `draft_export_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-draft-export-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-download__export_draft',
    arguments: draftExportRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-download__export_draft',
          name: 'mcp__vectcut__draft-download__export_draft',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: draftExportRequest,
        status: 'pending'
      }
    }
  }];
};
const buildDraftModifyRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  draftModifyRequest = {},
  modelId = '',
}) => {
  const toolCallId = `draft_modify_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-draft-modify-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-management__modify_draft',
    arguments: draftModifyRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-management__modify_draft',
          name: 'mcp__vectcut__draft-management__modify_draft',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: draftModifyRequest,
        status: 'pending'
      }
    }
  }];
};
const buildTextAddRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  textAddRequest = {},
  modelId = '',
}) => {
  const toolCallId = `text_add_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-text-add-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-elements__add_text',
    arguments: textAddRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-elements__add_text',
          name: 'mcp__vectcut__draft-elements__add_text',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: textAddRequest,
        status: 'pending'
      }
    }
  }];
};
const buildPresetAddRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  presetAddRequest = {},
  modelId = '',
}) => {
  const toolCallId = `preset_add_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-preset-add-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-elements__add_preset',
    arguments: presetAddRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-elements__add_preset',
          name: 'mcp__vectcut__draft-elements__add_preset',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: presetAddRequest,
        status: 'pending'
      }
    }
  }];
};
const buildAudioAddRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  audioAddRequest = {},
  modelId = '',
}) => {
  const toolCallId = `audio_add_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-audio-add-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-elements__add_audio',
    arguments: audioAddRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-elements__add_audio',
          name: 'mcp__vectcut__draft-elements__add_audio',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: audioAddRequest,
        status: 'pending'
      }
    }
  }];
};
const buildImageAddRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  imageAddRequest = {},
  modelId = '',
}) => {
  const toolCallId = `image_add_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-image-add-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__draft-elements__add_image',
    arguments: imageAddRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__draft-elements__add_image',
          name: 'mcp__vectcut__draft-elements__add_image',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: imageAddRequest,
        status: 'pending'
      }
    }
  }];
};
const buildSpeechRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  speechRequest = {},
  modelId = '',
}) => {
  const toolCallId = `speech_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-speech-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__speech__generate_speech',
    arguments: speechRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__speech__generate_speech',
          name: 'mcp__vectcut__speech__generate_speech',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: speechRequest,
        status: 'pending'
      }
    }
  }];
};
const buildSeedAudioRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  seedAudioRequest = {},
  modelId = '',
}) => {
  const toolCallId = `seed_audio_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-seed-audio-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__sound__generate_seed_audio',
    arguments: seedAudioRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__sound__generate_seed_audio',
          name: 'mcp__vectcut__sound__generate_seed_audio',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: seedAudioRequest,
        status: 'pending'
      }
    }
  }];
};
const buildAiVideoRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  aiVideoRequest = {},
  modelId = '',
}) => {
  const toolCallId = `ai_video_request_${String(requestId || '').trim() || Date.now()}`;
  return [{
    id: `${assistantMessageId}-ai-video-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName: 'mcp__vectcut__video__generate_video',
    arguments: aiVideoRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: 'mcp__vectcut__video__generate_video',
          name: 'mcp__vectcut__video__generate_video',
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: aiVideoRequest,
        status: 'pending'
      }
    }
  }];
};
const buildImageGenerateRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  imageGenerateRequest = {},
  modelId = '',
}) => {
  const toolCallId = `image_generate_request_${String(requestId || '').trim() || Date.now()}`;
  const toolName = 'mcp__vectcut__image__generate_or_edit_image';
  return [{
    id: `${assistantMessageId}-image-generate-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName,
    arguments: imageGenerateRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: toolName,
          name: toolName,
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: imageGenerateRequest,
        status: 'pending'
      }
    }
  }];
};
const buildDigitalHumanRequestProcessingBlocks = ({
  assistantMessageId,
  requestId,
  digitalHumanRequest = {},
  modelId = '',
}) => {
  const toolCallId = `digital_human_request_${String(requestId || '').trim() || Date.now()}`;
  const mode = String(digitalHumanRequest?.mode || '').trim();
  const toolName = mode === 'lip_sync'
    ? 'mcp__vectcut__digital-human__create_lip_sync_digital_human'
    : mode === 'seedance'
      ? 'mcp__vectcut__digital-human__create_default_image_driven_digital_human'
      : 'mcp__vectcut__digital-human__create_omni_image_driven_digital_human';
  return [{
    id: `${assistantMessageId}-digital-human-tool`,
    messageId: assistantMessageId,
    type: 'tool',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'processing',
    model: modelId,
    toolId: toolCallId,
    toolName,
    arguments: digitalHumanRequest,
    metadata: {
      rawMcpToolResponse: {
        id: toolCallId,
        tool: {
          id: toolName,
          name: toolName,
          serverName: 'vectcut',
          serverId: 'vectcut',
          type: 'mcp'
        },
        arguments: digitalHumanRequest,
        status: 'pending'
      }
    }
  }];
};
const resolveQuickSkillDirectory = (appInfo, skillName = '') => {
  const resourcesPath = normalizeLocalPath(appInfo?.resourcesPath || '').trim();
  const normalizedSkillName = String(skillName || '').trim();
  if (!resourcesPath || !normalizedSkillName) return '';
  return joinLocalPath(resourcesPath, 'quick', 'skills', normalizedSkillName);
};

const canonicalizeChatModelId = (modelId = '') => {
  const normalized = String(modelId || '').trim();
  if (!normalized) return '';
  // Custom provider IDs namespace the selection; the model ID itself may contain colons.
  if (normalized.startsWith('custom-') && normalized.includes(':')) {
    return normalized.slice(normalized.indexOf(':') + 1);
  }
  const segments = normalized.split(':').map((item) => String(item || '').trim()).filter(Boolean);
  return segments.length >= 2 ? segments[segments.length - 1] : normalized;
};

const extractChatModelProvider = (modelId = '') => {
  const normalized = String(modelId || '').trim();
  if (!normalized || !normalized.includes(':')) return '';
  return String(normalized.split(':')[0] || '').trim();
};

const buildChatMessageModelMeta = (modelId, options = []) => {
  const rawModelId = String(modelId || '').trim();
  const normalizedModelId = canonicalizeChatModelId(rawModelId);
  if (!normalizedModelId) return undefined;
  const inferredProvider = extractChatModelProvider(rawModelId);
  const isCustom = inferredProvider.startsWith('custom-');
  const availableOptions = Array.isArray(options) ? options : [];
  const matched = availableOptions.find((item) => item?.value === rawModelId)
    || (!isCustom && availableOptions.find((item) => (
      !item?.isCustom
      && !String(item?.value || '').startsWith('custom-')
      && [item?.value, item?.id, item?.name]
        .map((value) => canonicalizeChatModelId(value))
        .includes(normalizedModelId)
    )));
  if (!matched) {
    return {
      id: normalizedModelId,
      name: normalizedModelId,
      provider: inferredProvider || 'vectcut',
    };
  }
  return {
    id: normalizedModelId,
    name: String(matched?.label || matched?.name || normalizedModelId).trim() || normalizedModelId,
    provider: isCustom ? inferredProvider : (String(matched?.provider_id || matched?.provider_type || inferredProvider || 'vectcut').trim() || 'vectcut'),
    pricing: !isCustom && matched?.pricing && typeof matched.pricing === 'object' ? { ...matched.pricing } : undefined,
    description: String(matched?.description || '').trim() || undefined,
  };
};

const normalizeMembershipSummary = (payload = {}) => {
  const membershipLevel = String(payload?.membership_level || '').trim().toLowerCase() || 'none';
  return {
    membershipLevel,
    isActive: Boolean(payload?.is_active) && membershipLevel !== 'none',
  };
};

const resolveMessageModelId = (rawModel, fallbackModelId = '') => {
  if (rawModel && typeof rawModel === 'object' && !Array.isArray(rawModel)) {
    return canonicalizeChatModelId(
      rawModel?.id
      || rawModel?.modelId
      || rawModel?.value
      || rawModel?.name
      || fallbackModelId
      || ''
    );
  }
  return canonicalizeChatModelId(rawModel || fallbackModelId || '');
};

const normalizeMessageModelMeta = (rawModel, fallbackModelId = '', options = []) => {
  let resolvedModelId = resolveMessageModelId(rawModel, fallbackModelId);
  if (!resolvedModelId) return undefined;

  const rawObject = rawModel && typeof rawModel === 'object' && !Array.isArray(rawModel)
    ? rawModel
    : null;
  const rawModelId = String(rawObject?.id || rawObject?.modelId || rawObject?.value || rawModel || fallbackModelId || '').trim();
  const customProvider = [
    rawObject?.provider, rawObject?.provider_id, rawObject?.provider_type,
    extractChatModelProvider(rawModelId), extractChatModelProvider(fallbackModelId)
  ].find((value) => String(value || '').startsWith('custom-'));
  if (customProvider) {
    resolvedModelId = rawModelId.startsWith(`${customProvider}:`)
      ? rawModelId.slice(rawModelId.indexOf(':') + 1)
      : rawModelId;
  }
  const selectionId = customProvider
    ? `${customProvider}:${resolvedModelId}`
    : rawModelId;
  const matchedMeta = buildChatMessageModelMeta(selectionId, options);
  if (!rawObject) {
    return matchedMeta;
  }

  return {
    id: resolvedModelId,
    name: String(rawObject?.name || matchedMeta?.name || resolvedModelId).trim() || resolvedModelId,
    provider: String(
      customProvider
      || rawObject?.provider
      || rawObject?.provider_id
      || rawObject?.provider_type
      || extractChatModelProvider(rawObject?.id || rawObject?.modelId || rawObject?.value || rawObject?.name || '')
      || matchedMeta?.provider
      || 'vectcut'
    ).trim() || 'vectcut',
    pricing: customProvider ? undefined : (rawObject?.pricing && typeof rawObject.pricing === 'object'
      ? { ...rawObject.pricing }
      : (matchedMeta?.pricing && typeof matchedMeta.pricing === 'object' ? { ...matchedMeta.pricing } : undefined)),
    description: String(rawObject?.description || matchedMeta?.description || '').trim() || undefined,
  };
};

const buildComparableModelMeta = (rawModel) => {
  if (!rawModel || typeof rawModel !== 'object' || Array.isArray(rawModel)) {
    return String(rawModel || '').trim();
  }
  return JSON.stringify({
    id: String(rawModel?.id || '').trim(),
    name: String(rawModel?.name || '').trim(),
    provider: String(rawModel?.provider || rawModel?.provider_id || rawModel?.provider_type || '').trim(),
    pricing: rawModel?.pricing && typeof rawModel.pricing === 'object' ? rawModel.pricing : undefined,
    description: String(rawModel?.description || '').trim()
  });
};

const tryParseJson = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const readBrowserToolUrl = (value) => {
  if (!value) return '';
  if (typeof value === 'string') {
    const normalized = String(value || '').trim();
    if (/^https?:\/\//i.test(normalized)) return normalized;
    return readBrowserToolUrl(tryParseJson(normalized));
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = readBrowserToolUrl(item);
      if (hit) return hit;
    }
    return '';
  }
  if (typeof value !== 'object') return '';

  const directCandidates = [
    value?.url,
    value?.currentUrl,
    value?.href,
    value?.uri,
    value?.link,
    value?.resource?.uri
  ];
  for (const candidate of directCandidates) {
    const normalized = String(candidate || '').trim();
    if (/^https?:\/\//i.test(normalized)) return normalized;
  }

  if (typeof value?.text === 'string') {
    const textHit = readBrowserToolUrl(value.text);
    if (textHit) return textHit;
  }
  if (Array.isArray(value?.content)) {
    const contentHit = readBrowserToolUrl(value.content);
    if (contentHit) return contentHit;
  }

  return '';
};

const readBrowserToolTitle = (value, fallbackUrl = '') => {
  if (!value) return fallbackUrl;
  if (typeof value === 'string') {
    const normalized = String(value || '').trim();
    if (!normalized) return fallbackUrl;
    if (!/^https?:\/\//i.test(normalized)) {
      const parsed = tryParseJson(normalized);
      if (parsed) return readBrowserToolTitle(parsed, fallbackUrl);
      return normalized;
    }
    return fallbackUrl || normalized;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = readBrowserToolTitle(item, fallbackUrl);
      if (hit && hit !== fallbackUrl) return hit;
    }
    return fallbackUrl;
  }
  if (typeof value !== 'object') return fallbackUrl;

  const directCandidates = [value?.title, value?.pageTitle, value?.name];
  for (const candidate of directCandidates) {
    const normalized = String(candidate || '').trim();
    if (normalized) return normalized;
  }
  if (typeof value?.text === 'string') {
    const textHit = readBrowserToolTitle(value.text, fallbackUrl);
    if (textHit && textHit !== fallbackUrl) return textHit;
  }
  if (Array.isArray(value?.content)) {
    const contentHit = readBrowserToolTitle(value.content, fallbackUrl);
    if (contentHit && contentHit !== fallbackUrl) return contentHit;
  }

  return fallbackUrl;
};

const isBrowserOpenToolBlock = (block = {}) => {
  const rawToolResponse = block?.metadata?.rawMcpToolResponse || {};
  const serverName = String(rawToolResponse?.tool?.serverName || '').trim().toLowerCase();
  const toolName = String(rawToolResponse?.tool?.name || block?.toolName || '').trim().toLowerCase();
  return (
    (serverName.includes('browser') && toolName === 'open')
    || toolName === 'browser:open'
    || toolName === 'mcp__vectcut__browser__open'
    || toolName === 'mcp__browser__open'
    || toolName === 'browser__open'
  );
};

const buildChatBrowserPreviewFromSession = (session) => {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (String(message?.role || '').toLowerCase() !== 'assistant') continue;
    const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
    for (let blockIndex = blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = blocks[blockIndex];
      if (!isBrowserOpenToolBlock(block)) continue;
      const rawToolResponse = block?.metadata?.rawMcpToolResponse || {};
      const url = readBrowserToolUrl(rawToolResponse?.response) || readBrowserToolUrl(rawToolResponse?.arguments);
      if (!url) continue;
      const title =
        readBrowserToolTitle(rawToolResponse?.response, '')
        || readBrowserToolTitle(rawToolResponse?.arguments, '')
        || url;
      const toolCallId = String(rawToolResponse?.id || block?.id || '').trim() || url;
      const previewIdentity = String(rawToolResponse?.id || '').trim() || toolCallId;
      return {
        key: `${String(session?.id || 'chat').trim()}:${previewIdentity}`,
        url,
        title
      };
    }
  }
  return null;
};

const buildChatBrowserPreviewFromBlocks = (blocks, scopeKey = 'chat') => {
  const normalizedBlocks = Array.isArray(blocks) ? blocks : [];
  for (let blockIndex = normalizedBlocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
    const block = normalizedBlocks[blockIndex];
    if (!isBrowserOpenToolBlock(block)) continue;
    const rawToolResponse = block?.metadata?.rawMcpToolResponse || {};
    const url = readBrowserToolUrl(rawToolResponse?.response) || readBrowserToolUrl(rawToolResponse?.arguments);
    if (!url) continue;
    const title =
      readBrowserToolTitle(rawToolResponse?.response, '')
      || readBrowserToolTitle(rawToolResponse?.arguments, '')
      || url;
    const toolCallId = String(rawToolResponse?.id || block?.id || '').trim() || url;
    const previewIdentity = String(rawToolResponse?.id || '').trim() || toolCallId;
    return {
      key: `${String(scopeKey || 'chat').trim()}:${previewIdentity}`,
      url,
      title
    };
  }
  return null;
};

const createChatId = () => `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createMessageId = () => `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const createRequestId = () =>
  (typeof globalThis?.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

const formatCreditsCount = (value) => {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return '--';
  if (numericValue >= 1000000) return `${(numericValue / 1000000).toFixed(2)}m`;
  if (numericValue >= 1000) return `${(numericValue / 1000).toFixed(2)}k`;
  if (Number.isInteger(numericValue)) return String(numericValue);
  return numericValue.toFixed(2).replace(/\.?0+$/, '');
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const syncLegacyUserMessageToRendererStore = ({
  topicId,
  assistantId,
  userMessage,
  images,
}) => {
  const state = appStore.getState();
  if (state?.messages?.entities?.[userMessage.id]) {
    return;
  }

  const textBlock = createMainTextBlock(userMessage.id, String(userMessage.content || ''), {
    status: MessageBlockStatus.SUCCESS,
  });
  const imageBlocks = (Array.isArray(images) ? images : []).map((image) =>
    createImageBlock(
      userMessage.id,
      {
        url: `data:${image.media_type};base64,${image.data}`,
      },
      {
        status: MessageBlockStatus.SUCCESS,
      }
    )
  );
  const blocks = [textBlock, ...imageBlocks];
  const rendererMessage = createMessage('user', topicId, assistantId, {
    id: userMessage.id,
    blocks: blocks.map((block) => block.id),
  });

  appStore.dispatch(newMessagesActions.addMessage({ topicId, message: rendererMessage }));
  appStore.dispatch(upsertManyBlocks(blocks));
};

const parseJwtPayload = (token) => {
  try {
    const base64Url = String(token || '').split('.')[1];
    if (!base64Url) return {};
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const normalized = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = decodeURIComponent(
      atob(normalized)
        .split('')
        .map((ch) => `%${(`00${ch.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join('')
    );
    return JSON.parse(json);
  } catch {
    return {};
  }
};

const getAgentApiKeyFromLoginState = async () => {
  try {
    // 与 http/client.js 一致：优先确保拿到当前有效 access token。
    const accessToken = await tokenStore.ensureValidAccessToken();
    if (typeof accessToken === 'string' && accessToken.trim()) {
      return accessToken.trim();
    }
  } catch (error) {
    logger.warn('Failed to resolve access token for agent runtime.', error);
  }
  const user = electronStore.get('user') || {};
  const claims = parseJwtPayload(tokenStore?.idToken || '');
  const namespaced = claims['https://open.vectcut.com/claims'] || claims['https://vectcut.com/claims'] || {};
  const appMetadata = claims.app_metadata || {};
  const userMetadata = claims.user_metadata || {};
  const candidates = [
    electronStore.get('auth.vectcut_api_key'),
    user.agentApiKey,
    user.vectcutApiKey,
    user.apiKey,
    claims.vectcut_api_key,
    claims.vectcutApiKey,
    claims.agent_api_key,
    claims.agentApiKey,
    claims.api_key,
    claims.apiKey,
    namespaced.vectcut_api_key,
    namespaced.agent_api_key,
    namespaced.api_key,
    appMetadata.vectcut_api_key,
    appMetadata.agent_api_key,
    appMetadata.api_key,
    userMetadata.vectcut_api_key,
    userMetadata.agent_api_key,
    userMetadata.api_key
  ];
  const hit = candidates.find((item) => typeof item === 'string' && item.trim());
  return hit ? hit.trim() : '';
};

const createEmptyChatSession = (options = {}) => {
  const now = Date.now();
  const workspacePath = normalizeLocalPath(options?.workspacePath || '').trim();
  const configuration = workspacePath
    ? {
      ...(options?.configuration && typeof options.configuration === 'object' ? options.configuration : {}),
      selected_workspace_path: workspacePath
    }
    : options?.configuration;
  return {
    id: createChatId(),
    title: DEFAULT_CHAT_TITLE,
    titleAutoGenerated: false,
    createdAt: now,
    updatedAt: now,
    lastUserMessageAt: 0,
    runtimeSessionId: '',
    runtimeAgentId: String(options?.runtimeAgentId || '').trim(),
    pinnedAudios: [],
    pinnedImages: [],
    pinnedVideos: [],
    accessible_paths: workspacePath ? [workspacePath] : [],
    configuration,
    historyLoaded: true,
    messages: [],
    model: String(options?.model || '').trim(),
    modelThinkingLevels: options?.modelThinkingLevels && typeof options.modelThinkingLevels === 'object' && !Array.isArray(options.modelThinkingLevels)
      ? { ...options.modelThinkingLevels }
      : {},
  };
};

const buildImmediateChatTitleFromUserMessage = (value = '') =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim();

const shouldRestoreBeginnerGuideInFreshChat = () => (
  !isBeginnerGuideCompleted() || isBeginnerGuideReopenPending()
);

const isFreshBeginnerGuideChatSession = (session) => {
  // Runtime prewarming is not user activity, including after history is restored lazily.
  return Array.isArray(session?.messages) && session.messages.length === 0
    && (!session.title || session.title === DEFAULT_CHAT_TITLE)
    && !session.lastUserMessageAt
    && (!session.runtimeSessionId || session.historyLoaded === true || session.lastUserMessageAt === 0);
};

const sortChatSessions = (sessions) => {
  return [...sessions].sort(compareChatSessionOrder);
};

const STREAMING_LIKE_BLOCK_STATUSES = ['pending', 'processing', 'streaming', 'running', 'invoking'];
const TERMINAL_TOOL_RUNTIME_STATUSES = ['done', 'error', 'cancelled'];
const INTERRUPTED_BLOCK_STATUSES = ['cancelled', 'canceled', 'paused', 'aborted', 'interrupted'];

const isStreamingLikeBlockStatus = (value) => (
  STREAMING_LIKE_BLOCK_STATUSES.includes(String(value || '').toLowerCase())
);

const isTerminalToolRuntimeStatus = (value) => (
  TERMINAL_TOOL_RUNTIME_STATUSES.includes(String(value || '').toLowerCase())
);

const isInterruptedBlockStatus = (value) => (
  INTERRUPTED_BLOCK_STATUSES.includes(String(value || '').toLowerCase())
);

const isStructuredBlockObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasStructuredBlocks = (blocks = []) => (
  Array.isArray(blocks) && blocks.some((block) => isStructuredBlockObject(block))
);

const buildAssistantDisplayContentFromBlocks = (blocks = []) => {
  const pieces = [];
  (Array.isArray(blocks) ? blocks : []).forEach((block) => {
    const type = String(block?.type || '').toLowerCase();
    const content = String(block?.content || '').trim();
    const compactedContent = String(block?.compactedContent || '').trim();
    if (!content && !compactedContent && type !== 'tool') return;
    if (type === 'thinking') {
      pieces.push(`<think>\n${content}\n</think>`);
      return;
    }
    if (type === 'main_text' || type === 'code') {
      pieces.push(content);
      return;
    }
    if (type === 'compact') {
      const compactSections = [];
      if (content) {
        compactSections.push(`## Conversation Compacted\n\n${content}`);
      }
      if (compactedContent) {
        compactSections.push(`### Compacted Content\n\n${compactedContent}`);
      }
      if (compactSections.length > 0) {
        pieces.push(compactSections.join('\n\n'));
      }
      return;
    }
    if (type === 'tool') {
      const raw = block?.metadata?.rawMcpToolResponse || {};
      const payload = {
        name: String(raw?.tool?.name || block?.toolName || 'tool'),
        args: (() => {
          try { return typeof raw?.arguments === 'string' ? raw.arguments : JSON.stringify(raw?.arguments ?? '', null, 2); } catch { return ''; }
        })(),
        result: (() => {
          try { return typeof raw?.response === 'string' ? raw.response : JSON.stringify(raw?.response ?? '', null, 2); } catch { return ''; }
        })(),
        status: String(raw?.status || block?.status || 'done')
      };
      pieces.push(`\`\`\`tool\n${JSON.stringify(payload, null, 2)}\n\`\`\``);
    }
  });
  return pieces.join('\n\n').trim();
};


const getAssistantSnapshotFromStore = (assistantMessageId) => {
  const state = appStore.getState();
  const message = state?.messages?.entities?.[assistantMessageId];
  if (!message) return null;
  const blockIds = Array.isArray(message?.blocks) ? message.blocks : [];
  const blocks = blockIds
    .map((id) => state?.messageBlocks?.entities?.[id])
    .filter(Boolean)
    .map((block) => {
      const raw = block?.metadata?.rawMcpToolResponse;
      const savedRaw = raw ? preserveAskUserQuestionInput(raw, state.userQuestions) : raw;
      return {
        ...block,
        type: String(block?.type || ''),
        status: String(block?.status || ''),
        ...(savedRaw !== raw ? { metadata: { ...block.metadata, rawMcpToolResponse: savedRaw } } : {})
      };
    });
  return {
    blocks,
    content: buildAssistantDisplayContentFromBlocks(blocks),
    tokenTelemetry: message?.tokenTelemetry ? structuredClone(message.tokenTelemetry) : undefined,
    usage: message?.usage ? { ...message.usage } : undefined,
    usageSteps: Array.isArray(message?.usageSteps) && message.usageSteps.length > 0
      ? structuredClone(message.usageSteps)
      : undefined,
    metrics: message?.metrics ? { ...message.metrics } : undefined,
    model: message?.model || undefined
  };
};

const finalizeStructuredBlocks = (blocks = [], { aborted = false } = {}) => {
  const nextBlockStatus = aborted ? 'cancelled' : 'error';
  return (Array.isArray(blocks) ? blocks : []).map((block) => {
    if (!block || typeof block !== 'object') return block;

    const nextBlock = { ...block };
    const status = String(nextBlock?.status || '').toLowerCase();
    const isStreamingLike = ['pending', 'processing', 'streaming', 'running', 'invoking'].includes(status);
    if (isStreamingLike) {
      nextBlock.status = nextBlockStatus;
    }

    const rawToolResponse = nextBlock?.metadata?.rawMcpToolResponse;
    const rawToolStatus = String(rawToolResponse?.status || '').toLowerCase();
    if (
      rawToolResponse
      && rawToolStatus
      && !['done', 'error', 'cancelled'].includes(rawToolStatus)
    ) {
      nextBlock.metadata = {
        ...nextBlock.metadata,
        rawMcpToolResponse: {
          ...rawToolResponse,
          status: aborted ? 'cancelled' : 'error'
        }
      };
    }

    return nextBlock;
  });
};

const sanitizePersistedToolResponse = (rawToolResponse = {}) => {
  if (!rawToolResponse || typeof rawToolResponse !== 'object') return rawToolResponse;
  const toolName = String(rawToolResponse?.tool?.name || 'tool');
  const rawResponse = rawToolResponse.responseRaw ?? rawToolResponse.response;
  const inlineResponse = limitInlineToolPayload(rawResponse, { label: `${toolName} 回包` });
  // 流式参数可能只以 JSON 字符串形式停留在 partialArguments 上；持久化前提升为 arguments，
  // 否则历史消息里的 AskUserQuestion 卡片会因拿不到问题内容而渲染成骨架占位。
  const promotedArguments =
    resolveToolArguments(rawToolResponse.arguments, rawToolResponse.partialArguments);
  return {
    ...rawToolResponse,
    arguments: sanitizeInlinePayload(promotedArguments, { label: `${toolName} 输入` }),
    partialArguments: undefined,
    response: inlineResponse,
    responseRaw: rawResponse,
    truncated: rawResponse !== undefined && rawResponse !== null && rawResponse !== inlineResponse
  };
};

const normalizeStructuredBlocksForPersistence = (blocks = [], { hasError = false, aborted = false, preservePendingQuestions = false } = {}) => {
  const nextBlockStatus = aborted ? 'cancelled' : (hasError ? 'error' : 'success');
  return (Array.isArray(blocks) ? blocks : []).reduce((acc, block) => {
    if (!block || typeof block !== 'object') return acc;

    const nextBlock = { ...block };
    const type = String(nextBlock?.type || '').toLowerCase();
    const content = String(nextBlock?.content || '').trim();
    const rawToolResponse = nextBlock?.metadata?.rawMcpToolResponse;

    if (
      type === 'unknown'
      && !content
      && !rawToolResponse
      && isStreamingLikeBlockStatus(nextBlock?.status)
    ) {
      return acc;
    }

    if (isStreamingLikeBlockStatus(nextBlock?.status)) {
      nextBlock.status = nextBlockStatus;
    }

    const rawToolStatus = String(rawToolResponse?.status || '').toLowerCase();
    if (rawToolResponse && rawToolStatus && !isTerminalToolRuntimeStatus(rawToolStatus)) {
      nextBlock.metadata = {
        ...nextBlock.metadata,
        rawMcpToolResponse: {
          ...sanitizePersistedToolResponse(rawToolResponse),
            status: aborted ? 'cancelled' : (hasError ? 'error' : 'done')
        }
      };
    } else if (rawToolResponse) {
      nextBlock.metadata = {
        ...nextBlock.metadata,
        rawMcpToolResponse: sanitizePersistedToolResponse(rawToolResponse)
      };
    }

    // History normalization must not finalize a question still waiting in the live runtime.
    const pendingQuestion = preservePendingQuestions && !hasError && !aborted && rawToolResponse
      ? restorePendingAskUserQuestion(rawToolResponse, appStore.getState().userQuestions)
      : rawToolResponse;
    if (pendingQuestion !== rawToolResponse) {
      nextBlock.status = 'streaming';
      nextBlock.metadata = {
        ...nextBlock.metadata,
        rawMcpToolResponse: {
          ...nextBlock.metadata.rawMcpToolResponse,
          status: pendingQuestion.status,
          arguments: pendingQuestion.arguments
        }
      };
    }

    if (typeof nextBlock.content === 'string') {
      nextBlock.content = limitInlineText(nextBlock.content, { label: '消息块内容' });
    } else if (nextBlock.content) {
      nextBlock.content = sanitizeInlinePayload(nextBlock.content, { label: '消息块内容' });
    }

    acc.push(nextBlock);
    return acc;
  }, []);
};

const hasInterruptedAssistantState = (message = {}) => {
  if (String(message?.role || '').toLowerCase() !== 'assistant') return false;
  if (Boolean(message?.aborted)) return true;
  if (isInterruptedBlockStatus(message?.status)) return true;
  if (String(message?.error?.category || '').toLowerCase() === 'aborted') return true;
  const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
  return blocks.some((block) => {
    if (!isStructuredBlockObject(block)) return false;
    if (isInterruptedBlockStatus(block?.status)) return true;
    return isInterruptedBlockStatus(block?.metadata?.rawMcpToolResponse?.status);
  });
};

const normalizePersistedChatMessage = (message = {}, modelOptions = [], { recovering = false, live = false } = {}) => {
  if (!message || typeof message !== 'object') return message;

  let nextMessage = message;
  const ensureCloned = () => {
    if (nextMessage === message) {
      nextMessage = { ...message };
    }
    return nextMessage;
  };

  const normalizedDirectContent = limitInlineText(nextMessage.content || '', { label: '会话消息内容' });
  if (normalizedDirectContent !== String(nextMessage.content || '')) {
    ensureCloned().content = normalizedDirectContent;
  }

  if (String(nextMessage?.role || '').toLowerCase() !== 'assistant') {
    return nextMessage;
  }

  if (live && nextMessage.storeAssistantMessageId) {
    return normalizeLiveMessageModel(nextMessage, modelOptions, normalizeMessageModelMeta);
  }

  if (nextMessage.storeAssistantMessageId !== null) {
    ensureCloned().storeAssistantMessageId = null;
  }
  if (Array.isArray(nextMessage.blocks)) {
    const structuredBlocks = nextMessage.blocks.filter((block) => isStructuredBlockObject(block));
    if (structuredBlocks.length === nextMessage.blocks.length) {
        const aborted = hasInterruptedAssistantState(nextMessage)
          || (recovering && !['success', 'completed'].includes(nextMessage.status)
            && (isStreamingLikeBlockStatus(nextMessage.status)
              || structuredBlocks.some((block) => isStreamingLikeBlockStatus(block.status))));
      const normalizedBlocks = normalizeStructuredBlocksForPersistence(structuredBlocks, {
          hasError: Boolean(nextMessage.error),
          aborted
      });
      if (JSON.stringify(normalizedBlocks) !== JSON.stringify(nextMessage.blocks)) {
        ensureCloned().blocks = normalizedBlocks;
      }
        if (aborted && nextMessage.aborted !== true) {
          ensureCloned().aborted = true;
        }
    }
  }

  if (!String(nextMessage.content || '').trim() && hasStructuredBlocks(nextMessage.blocks)) {
    const nextContent = buildAssistantDisplayContentFromBlocks(nextMessage.blocks);
    if (nextContent !== nextMessage.content) {
      ensureCloned().content = limitInlineText(nextContent, { label: '会话消息内容' });
    }
  }

  const normalizedModel = normalizeMessageModelMeta(nextMessage.model, nextMessage.modelId, modelOptions);
  const normalizedModelId = String(
    normalizedModel?.id || resolveMessageModelId(nextMessage.model, nextMessage.modelId)
  ).trim();
  if (
    buildComparableModelMeta(nextMessage.model) !== buildComparableModelMeta(normalizedModel)
    || String(nextMessage.modelId || '').trim() !== normalizedModelId
  ) {
    const target = ensureCloned();
    target.model = normalizedModel;
    target.modelId = normalizedModelId || undefined;
  }

  return nextMessage;
};

const shouldHydrateChatSessionFromHistory = (session) => {
  if (!session) return false;
  const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
  if (!runtimeSessionId) return false;
  return session.historyLoaded !== true;
};

const shouldPersistChatSessionMessages = (session) => {
  if (!session || !Array.isArray(session.messages)) return false;
  const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
  return !runtimeSessionId;
};

const serializeChatSessionsForPersistence = (sessions = [], modelOptions = []) => (
  (Array.isArray(sessions) ? sessions : []).map((session) => ({
    ...session,
    pinnedDrafts: normalizePinnedDrafts(session.pinnedDrafts),
    pinnedAudios: normalizePinnedAudios(session.pinnedAudios, session.runtimeSessionId),
    pinnedImages: normalizePinnedImages(session.pinnedImages, session.runtimeSessionId),
    pinnedVideos: normalizePinnedVideos(session.pinnedVideos, session.runtimeSessionId),
    lastUserMessageAt: session.lastUserMessageAt === 0 ? 0 : getChatSessionOrderTime(session),
    runtimeSessionId: String(session?.runtimeSessionId || '').trim(),
    historyLoaded: String(session?.runtimeSessionId || '').trim() ? false : session?.historyLoaded !== false,
    messages: shouldPersistChatSessionMessages(session)
      ? (Array.isArray(session?.messages)
          ? session.messages.map((message) => normalizePersistedChatMessage(message, modelOptions))
          : [])
      : []
  }))
);

const countVisibleAssistantMessages = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    return buildVisibleAssistantContent(message) ? count + 1 : count;
  }, 0)
);

const countMissingVisibleAssistantMessages = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    return buildVisibleAssistantContent(message) ? count : count + 1;
  }, 0)
);

const countStructuredAssistantBlocks = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
    return count + blocks.filter((block) => isStructuredBlockObject(block)).length;
  }, 0)
);

const countAssistantUsageSteps = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    const usageSteps = Array.isArray(message?.usageSteps) ? message.usageSteps : [];
    return count + usageSteps.length;
  }, 0)
);

const countAssistantUsageMessages = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    const hasUsage = Boolean(message?.usage);
    const hasUsageSteps = Array.isArray(message?.usageSteps) && message.usageSteps.length > 0;
    const hasCompletionMetrics = Number(message?.metrics?.completion_tokens || 0) > 0;
    return hasUsage || hasUsageSteps || hasCompletionMetrics ? count + 1 : count;
  }, 0)
);

const countAssistantPricedUsageMessages = (messages = []) => (
  (Array.isArray(messages) ? messages : []).reduce((count, message) => {
    if (String(message?.role || '').toLowerCase() !== 'assistant') return count;
    return message?.usage && message?.model?.pricing ? count + 1 : count;
  }, 0)
);

const HYDRATED_IMAGE_TOOL_NAMES = new Set([
  'generate_or_edit_image',
  'mcp__image__generate_or_edit_image',
  'mcp__vectcut__image__generate_or_edit_image',
  'generate_image',
  'mcp__image__generate_image',
  'mcp__vectcut__image__generate_image'
]);

const inferPersistedImageAttachmentFileType = (value = '') => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return 'image/png';

  const dataUrlMatch = normalized.match(/^data:(image\/[^;,]+)[;,]/i);
  if (dataUrlMatch?.[1]) {
    return dataUrlMatch[1];
  }

  if (normalized.includes('.jpg') || normalized.includes('.jpeg')) return 'image/jpeg';
  if (normalized.includes('.webp')) return 'image/webp';
  if (normalized.includes('.gif')) return 'image/gif';
  if (normalized.includes('.bmp')) return 'image/bmp';
  if (normalized.includes('.svg')) return 'image/svg+xml';
  if (normalized.includes('.avif')) return 'image/avif';
  return 'image/png';
};

const normalizePersistedImageAttachments = (attachments = []) => (
  (Array.isArray(attachments) ? attachments : []).reduce((acc, attachment, index) => {
    if (!attachment || typeof attachment !== 'object') return acc;
    const previewUrl = toMediaSrc(String(
      attachment?.previewUrl
      || attachment?.thumbnailUrl
      || attachment?.url
      || ''
    ).trim());
    if (!previewUrl) return acc;
    const fileType = String(attachment?.fileType || '').trim() || inferPersistedImageAttachmentFileType(previewUrl);
    acc.push({
      ...attachment,
      uid: String(attachment?.uid || `persisted-image-${index}`),
      name: String(attachment?.name || `图片 ${index + 1}`),
      fileType,
      url: toMediaSrc(String(attachment?.url || previewUrl).trim()),
      previewUrl,
      thumbnailUrl: toMediaSrc(String(attachment?.thumbnailUrl || previewUrl).trim()),
    });
    return acc;
  }, [])
);

const buildPersistedUserImageAttachmentsFromBlocks = (blocks = []) => (
  (Array.isArray(blocks) ? blocks : []).reduce((acc, block, index) => {
    if (!isStructuredBlockObject(block)) return acc;
    if (String(block?.type || '').toLowerCase() !== 'image') return acc;
    const previewUrl = toMediaSrc(String(block?.url || '').trim());
    if (!previewUrl) return acc;
    acc.push({
      uid: String(block?.id || `persisted-image-block-${index}`),
      name: `图片 ${acc.length + 1}`,
      fileType: inferPersistedImageAttachmentFileType(previewUrl),
      url: previewUrl,
      previewUrl,
      thumbnailUrl: previewUrl,
    });
    return acc;
  }, [])
);

const getPersistedUserImagePreviewSources = (message = {}) => (
  (Array.isArray(message?.imageAttachments) ? message.imageAttachments : []).reduce((acc, attachment) => {
    const previewUrl = String(
      attachment?.previewUrl
      || attachment?.thumbnailUrl
      || attachment?.url
      || ''
    ).trim();
    if (!previewUrl) return acc;
    acc.push(toMediaSrc(previewUrl));
    return acc;
  }, [])
);

const enhancePersistedImageGenerationArguments = (toolName, args, userPreviewSources = []) => {
  if (!HYDRATED_IMAGE_TOOL_NAMES.has(String(toolName || ''))) {
    return args;
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return args;
  }

  const referenceImages = [
    args.referenceImages,
    args.reference_images,
    args.sourceImages,
    args.source_images,
    args.referenceImage,
    args.reference_image,
    args.sourceImage,
    args.source_image,
    args.baseImage,
    args.base_image,
    args.editImage,
    args.edit_image
  ].reduce((acc, candidate) => {
    if (Array.isArray(candidate)) {
      candidate.forEach((item) => {
        if (typeof item === 'string' && item.trim()) {
          acc.push(item.trim());
        }
      });
      return acc;
    }
    if (typeof candidate === 'string' && candidate.trim()) {
      acc.push(candidate.trim());
    }
    return acc;
  }, []);
  if (!referenceImages.length || userPreviewSources.length === 0) {
    return args;
  }

  const existingPrepared = Array.isArray(args.reference_images_prepared) ? args.reference_images_prepared : [];
  const referenceImagesPrepared = referenceImages.reduce((acc, item, index) => {
    const originalInput = typeof item === 'string' ? item : String(item ?? '');
    const existingItem = existingPrepared[index];
    const previewUrl = String(
      existingItem?.previewUrl
      || existingItem?.preview_url
      || userPreviewSources[index]
      || ''
    ).trim();
    if (!previewUrl) {
      return acc;
    }
    acc.push({
      originalInput,
      submittedUrl: String(
        existingItem?.submittedUrl
        || existingItem?.submitted_url
        || originalInput
      ).trim() || originalInput,
      previewUrl,
      sourceKind: previewUrl.startsWith('file://') || previewUrl.startsWith('data:') ? 'local_file' : 'remote_url'
    });
    return acc;
  }, []);

  if (referenceImagesPrepared.length === 0) {
    return args;
  }

  return {
    ...args,
    reference_images_prepared: referenceImagesPrepared
  };
};

const enhancePersistedHydratedMessages = (messages = []) => {
  let latestUserImagePreviewSources = [];

  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (!message || typeof message !== 'object') return message;

    if (String(message?.role || '').toLowerCase() === 'user') {
      latestUserImagePreviewSources = getPersistedUserImagePreviewSources(message);
      return message;
    }

    if (!Array.isArray(message?.blocks) || message.blocks.length === 0) {
      return message;
    }

    let changed = false;
    const nextBlocks = message.blocks.map((block) => {
      if (!isStructuredBlockObject(block)) return block;
      const rawToolResponse = block?.metadata?.rawMcpToolResponse;
      const toolName = String(rawToolResponse?.tool?.name || block?.toolName || '').trim();
      if (isAskUserQuestionTool(toolName) && rawToolResponse) {
        // History may omit streamed arguments. Only reuse the exact same tool call,
        // never a different question card from this or another session.
        const existing = Object.values(appStore.getState().messageBlocks.entities).find((candidate) => (
          candidate?.messageId === message.id &&
          candidate?.metadata?.rawMcpToolResponse?.id === rawToolResponse.id
        ))?.metadata?.rawMcpToolResponse;
        const args = resolveToolArguments(rawToolResponse.arguments, rawToolResponse.partialArguments,
          existing?.arguments, existing?.partialArguments);
        if (args !== rawToolResponse.arguments) {
          changed = true;
          return { ...block, metadata: { ...block.metadata,
            rawMcpToolResponse: { ...rawToolResponse, arguments: args }
          } };
        }
      }
      if (!HYDRATED_IMAGE_TOOL_NAMES.has(toolName)) {
        return block;
      }

      const nextArguments = enhancePersistedImageGenerationArguments(
        toolName,
        rawToolResponse?.arguments,
        latestUserImagePreviewSources
      );
      if (nextArguments === rawToolResponse?.arguments) {
        return block;
      }

      changed = true;
      return {
        ...block,
        metadata: {
          ...block.metadata,
          rawMcpToolResponse: {
            ...rawToolResponse,
            arguments: nextArguments
          }
        }
      };
    });

    if (!changed) {
      return message;
    }

    return {
      ...message,
      blocks: nextBlocks
    };
  });
};

const hasUnstableAssistantToolBlocks = (messages = []) => {
  const seenToolCallIds = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (String(message?.role || '').toLowerCase() !== 'assistant') continue;
    const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
    for (const block of blocks) {
      if (!isStructuredBlockObject(block)) continue;
      const rawToolResponse = block?.metadata?.rawMcpToolResponse;
      const isToolBlock = String(block?.type || '').toLowerCase() === 'tool' || Boolean(rawToolResponse);
      if (!isToolBlock) continue;

      if (isStreamingLikeBlockStatus(block?.status) || isStreamingLikeBlockStatus(rawToolResponse?.status)) {
        return true;
      }

      const toolCallId = String(rawToolResponse?.id || '').trim();
      if (!toolCallId) continue;
      if (seenToolCallIds.has(toolCallId)) {
        return true;
      }
      seenToolCallIds.add(toolCallId);
    }
  }
  return false;
};

const shouldApplyHydratedMessages = ({
  currentMessages = [],
  hydratedMessages = []
}) => {
  const beforeMessageCount = Array.isArray(currentMessages) ? currentMessages.length : 0;
  const beforeVisibleAssistantCount = countVisibleAssistantMessages(currentMessages);
  const beforeMissingAssistantCount = countMissingVisibleAssistantMessages(currentMessages);
  const beforeStructuredAssistantBlockCount = countStructuredAssistantBlocks(currentMessages);
  const beforeAssistantUsageStepCount = countAssistantUsageSteps(currentMessages);
  const beforeAssistantUsageMessageCount = countAssistantUsageMessages(currentMessages);
  const beforePricedUsageMessageCount = countAssistantPricedUsageMessages(currentMessages);
  const beforeHasUnstableToolBlocks = hasUnstableAssistantToolBlocks(currentMessages);
  const afterVisibleAssistantCount = countVisibleAssistantMessages(hydratedMessages);
  const afterMissingAssistantCount = countMissingVisibleAssistantMessages(hydratedMessages);
  const afterStructuredAssistantBlockCount = countStructuredAssistantBlocks(hydratedMessages);
  const afterAssistantUsageStepCount = countAssistantUsageSteps(hydratedMessages);
  const afterAssistantUsageMessageCount = countAssistantUsageMessages(hydratedMessages);
  const afterPricedUsageMessageCount = countAssistantPricedUsageMessages(hydratedMessages);

  return (
    beforeMessageCount === 0
    || beforeVisibleAssistantCount === 0
    || afterMissingAssistantCount < beforeMissingAssistantCount
    || afterVisibleAssistantCount > beforeVisibleAssistantCount
    || afterStructuredAssistantBlockCount > beforeStructuredAssistantBlockCount
    || afterAssistantUsageStepCount > beforeAssistantUsageStepCount
    || afterAssistantUsageMessageCount > beforeAssistantUsageMessageCount
    || afterPricedUsageMessageCount > beforePricedUsageMessageCount
    || (beforeHasUnstableToolBlocks && afterVisibleAssistantCount > 0)
  );
};


const buildMessageContentFromBlocks = (blocks = []) => {
  const pieces = [];
  (Array.isArray(blocks) ? blocks : []).forEach((block) => {
    if (!isStructuredBlockObject(block)) return;
    const type = String(block?.type || '').toLowerCase();
    const content = String(block?.content || '').trim();
    if (!content) return;
    if (type === 'main_text' || type === 'code' || type === 'thinking') {
      pieces.push(content);
    }
  });
  return pieces.join('\n\n').trim();
};

const buildVisibleAssistantContent = (message = {}) => {
  const directContent = String(message?.content || '').trim();
  if (directContent) return directContent;
  const blocks = Array.isArray(message?.blocks) ? message.blocks : [];
  const structuredBlocks = blocks.filter((block) => isStructuredBlockObject(block));
  if (!structuredBlocks.length) return '';
  return buildAssistantDisplayContentFromBlocks(structuredBlocks).trim();
};

const isTimeoutLikeChatError = (error = {}) => {
  if (!error || typeof error !== 'object') return false;
  const normalized = [
    error?.category,
    error?.title,
    error?.message,
    error?.detail,
    error?.code
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');

  if (!normalized) return false;

  return (
    normalized.includes('timeout')
    || normalized.includes('timed out')
    || normalized.includes('请求超时')
    || normalized.includes('超时')
    || normalized.includes('first chunk')
  );
};

const hasTimedOutAssistant = (session = {}) => {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  return [...messages].some((message) => (
    String(message?.role || '').toLowerCase() === 'assistant'
    && isTimeoutLikeChatError(message?.error)
  ));
};

const findLatestTimedOutChatSession = (sessions = []) => (
  (Array.isArray(sessions) ? sessions : []).reduce((latest, session) => {
    if (!hasTimedOutAssistant(session)) return latest;
    if (!latest) return session;
    return Number(session?.updatedAt || 0) >= Number(latest?.updatedAt || 0) ? session : latest;
  }, null)
);

const toPersistedHistoryMessage = (persistedEntry, index, modelOptions = []) => {
  const sourceMessage = persistedEntry?.message || {};
  const role = String(sourceMessage?.role || '').toLowerCase() === 'assistant' ? 'assistant' : 'user';
  const sourceBlocks = Array.isArray(persistedEntry?.blocks) ? persistedEntry.blocks.filter((block) => isStructuredBlockObject(block)) : [];
  const normalizedBlocks = normalizeStructuredBlocksForPersistence(sourceBlocks, {
    preservePendingQuestions: true,
    hasError: Boolean(sourceMessage?.error),
    aborted: hasInterruptedAssistantState({
      ...sourceMessage,
      role,
      blocks: sourceBlocks
    })
  });
  const contentFromBlocks = role === 'assistant'
    ? buildAssistantDisplayContentFromBlocks(normalizedBlocks)
    : buildMessageContentFromBlocks(normalizedBlocks);
  const content = String(sourceMessage?.content || '').trim() || contentFromBlocks;
  const createdAt = sourceMessage?.createdAt || Date.now();
  const updatedAt = sourceMessage?.updatedAt || createdAt;
  const modelMeta = role === 'assistant'
    ? normalizeMessageModelMeta(sourceMessage?.model, sourceMessage?.modelId, modelOptions)
    : undefined;
  const modelId = String(
    modelMeta?.id || resolveMessageModelId(sourceMessage?.model, sourceMessage?.modelId)
  ).trim();
  const imageAttachments = role === 'user'
    ? (() => {
        const normalizedAttachments = normalizePersistedImageAttachments(sourceMessage?.imageAttachments);
        if (normalizedAttachments.length > 0) {
          return normalizedAttachments;
        }
        return buildPersistedUserImageAttachmentsFromBlocks(normalizedBlocks);
      })()
    : undefined;
  const draftRequest = role === 'user' && sourceMessage?.draftRequest && typeof sourceMessage.draftRequest === 'object'
    ? { ...sourceMessage.draftRequest }
    : undefined;
  const draftExportRequest = role === 'user' && sourceMessage?.draftExportRequest && typeof sourceMessage.draftExportRequest === 'object'
    ? { ...sourceMessage.draftExportRequest }
    : undefined;
  const draftDownloadRequest = role === 'user' && sourceMessage?.draftDownloadRequest && typeof sourceMessage.draftDownloadRequest === 'object'
    ? { ...sourceMessage.draftDownloadRequest }
    : undefined;
  const draftModifyRequest = role === 'user' && sourceMessage?.draftModifyRequest && typeof sourceMessage.draftModifyRequest === 'object'
    ? { ...sourceMessage.draftModifyRequest }
    : undefined;
  const textAddRequest = role === 'user' && sourceMessage?.textAddRequest && typeof sourceMessage.textAddRequest === 'object'
    ? { ...sourceMessage.textAddRequest }
    : undefined;
  const presetAddRequest = role === 'user' && sourceMessage?.presetAddRequest && typeof sourceMessage.presetAddRequest === 'object'
    ? { ...sourceMessage.presetAddRequest }
    : undefined;
  const imageAddRequest = role === 'user' && sourceMessage?.imageAddRequest && typeof sourceMessage.imageAddRequest === 'object'
    ? { ...sourceMessage.imageAddRequest }
    : undefined;
  const seedAudioRequest = role === 'user' && sourceMessage?.seedAudioRequest && typeof sourceMessage.seedAudioRequest === 'object'
    ? { ...sourceMessage.seedAudioRequest }
    : undefined;
  const draftInspectRequest = role === 'user' && sourceMessage?.draftInspectRequest && typeof sourceMessage.draftInspectRequest === 'object'
    ? { ...sourceMessage.draftInspectRequest }
    : undefined;
  const voiceConversionRequest = role === 'user' && sourceMessage?.voiceConversionRequest && typeof sourceMessage.voiceConversionRequest === 'object'
    ? { ...sourceMessage.voiceConversionRequest }
    : undefined;
  const digitalHumanRequest = role === 'user' && sourceMessage?.digitalHumanRequest && typeof sourceMessage.digitalHumanRequest === 'object'
    ? { ...sourceMessage.digitalHumanRequest }
    : undefined;
  const reversePromptRequest = role === 'user' && sourceMessage?.reversePromptRequest
    ? { ...sourceMessage.reversePromptRequest }
    : undefined;

  return {
    id: String(sourceMessage?.id || `persisted-${index}`),
    // Keep presentation boundaries when assistant fragments are reconstructed.
    ...Object.fromEntries(['askId', 'turnId', 'topicId', 'assistantId', 'groupId'].map(key => [key, sourceMessage?.[key]])),
    role,
    content: limitInlineText(content, { label: '历史消息内容' }),
    blocks: normalizedBlocks,
    ...(role === 'user' && imageAttachments.length > 0 ? { imageAttachments } : {}),
    ...(role === 'user' && draftRequest ? { draftRequest } : {}),
    ...(role === 'user' && draftExportRequest ? { draftExportRequest } : {}),
    ...(role === 'user' && draftDownloadRequest ? { draftDownloadRequest } : {}),
    ...(role === 'user' && draftModifyRequest ? { draftModifyRequest } : {}),
    ...(role === 'user' && textAddRequest ? { textAddRequest } : {}),
    ...(role === 'user' && presetAddRequest ? { presetAddRequest } : {}),
    ...(role === 'user' && imageAddRequest ? { imageAddRequest } : {}),
    ...Object.fromEntries(
      ['speechRequest', 'audioAddRequest', 'aiVideoRequest', 'imageGenerateRequest']
        .filter(key => role === 'user' && sourceMessage?.[key] && typeof sourceMessage[key] === 'object')
        .map(key => [key, { ...sourceMessage[key] }])
    ),
    ...(role === 'user' && seedAudioRequest ? { seedAudioRequest } : {}),
    ...(role === 'user' && draftInspectRequest ? { draftInspectRequest } : {}),
    ...(role === 'user' && voiceConversionRequest ? { voiceConversionRequest } : {}),
    ...(role === 'user' && digitalHumanRequest ? { digitalHumanRequest } : {}),
    ...(reversePromptRequest ? { reversePromptRequest } : {}),
    ...(role === 'user' && sourceMessage?.videoUnderstandRequest
      ? { videoUnderstandRequest: { ...sourceMessage.videoUnderstandRequest } } : {}),
    ...(role === 'user' && sourceMessage?.subtitleRecognitionRequest
      ? { subtitleRecognitionRequest: { ...sourceMessage.subtitleRecognitionRequest } } : {}),
    ...(role === 'user' && sourceMessage?.skillTemplateSource
      ? { skillTemplateSource: { ...sourceMessage.skillTemplateSource } } : {}),
    ...(role === 'user' && sourceMessage?.subtitleStoryboardRequest
      ? { subtitleStoryboardRequest: { ...sourceMessage.subtitleStoryboardRequest } } : {}),
    createdAt,
    updatedAt,
    status: sourceMessage.status,
    model: modelMeta,
    modelId: modelId || undefined,
    tokenTelemetry: sourceMessage?.tokenTelemetry ? structuredClone(sourceMessage.tokenTelemetry) : undefined,
    usage: sourceMessage?.usage ? { ...sourceMessage.usage } : undefined,
    usageSteps: Array.isArray(sourceMessage?.usageSteps)
      ? sourceMessage.usageSteps.map((usageStep) => ({ ...usageStep }))
      : undefined,
    metrics: sourceMessage?.metrics ? { ...sourceMessage.metrics } : undefined,
    error: sourceMessage?.error || null,
      aborted: hasInterruptedAssistantState({
        ...sourceMessage,
        role,
        blocks: normalizedBlocks
      }),
    storeAssistantMessageId: null
  };
};

const finalizeLatestTodoWriteInStore = (assistantMessageId) => {
  const state = appStore.getState();
  const message = state?.messages?.entities?.[assistantMessageId];
  const blockIds = Array.isArray(message?.blocks) ? message.blocks : [];
  if (!blockIds.length) return false;

  for (let index = blockIds.length - 1; index >= 0; index -= 1) {
    const block = state?.messageBlocks?.entities?.[blockIds[index]];
    const rawToolResponse = block?.metadata?.rawMcpToolResponse;
    const toolName = String(rawToolResponse?.tool?.name || block?.toolName || '');
    const todos = Array.isArray(rawToolResponse?.arguments?.todos) ? rawToolResponse.arguments.todos : null;
    if (toolName !== 'TodoWrite' || !todos?.length) continue;

    const incompleteTodos = todos.filter((todo) => todo?.status === 'pending' || todo?.status === 'in_progress');
    const updatedTodos = todos.map((todo) => {
      if (todo?.status === 'in_progress') {
        return { ...todo, status: 'completed' };
      }
      return todo;
    });

    let changed = updatedTodos.some((todo, todoIndex) => todo?.status !== todos[todoIndex]?.status);
    if (!changed && incompleteTodos.length === 1) {
      const targetIndex = todos.findIndex((todo) => todo?.status === 'pending' || todo?.status === 'in_progress');
      if (targetIndex >= 0) {
        updatedTodos[targetIndex] = { ...updatedTodos[targetIndex], status: 'completed' };
        changed = true;
      }
    }

    if (!changed) {
      return false;
    }

    appStore.dispatch(updateOneBlock({
      id: block.id,
      changes: {
        status: 'success',
        metadata: {
          ...block.metadata,
          rawMcpToolResponse: {
            ...rawToolResponse,
            status: 'done',
            arguments: {
              ...(rawToolResponse?.arguments || {}),
              todos: updatedTodos
            }
          }
        }
      }
    }));

    return true;
  }

  return false;
};

const HomePage = () => {
  const isFullscreen = useFullscreen();
  const [headerUser, setHeaderUser] = useState(() => electronStore.get('user') || {});
  const avatarSrc = headerUser?.avatar || LogoIcon;
  const userName = headerUser?.name || '';
  const [headerMembership, setHeaderMembership] = useState(() => normalizeMembershipSummary());
  const [todayCount, setTodayCount] = useState(null);
  const [creditsBalance, setCreditsBalance] = useState(null);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [selectedPane, setSelectedPane] = useState('chat');
  const [weChatWorkspacePath, setWeChatWorkspacePath] = useState('wechatclaw');
  const [weChatConnectOpen, setWeChatConnectOpen] = useState(false);
  useEffect(() => {
    let disposed = false;
    Promise.resolve().then(() => window.api?.getAppInfo?.()).then((info) => {
      if (!disposed && info?.appDataPath) {
        setWeChatWorkspacePath(joinLocalPath(info.appDataPath, 'Data', 'wechatclaw'));
      }
    }).catch((error) => logger.warn('[HomePage] WeChat workspace path unavailable', error));
    return () => { disposed = true; };
  }, []);
  const selectedPaneRef = useRef(selectedPane);
  useLayoutEffect(() => { selectedPaneRef.current = selectedPane; }, [selectedPane]);
  const isChatPane = selectedPane === 'chat';
  const isSkillPane = selectedPane === 'skill';
  const [selectedDraft, setSelectedDraft] = useState(null);
  const [selectedDrafts, setSelectedDrafts] = useState([]);
  const [draftListRefreshToken, setDraftListRefreshToken] = useState(0);
  const [downloadDualView, setDownloadDualView] = useState('downloading');
  const [downloadProject, setDownloadProject] = useState(null);
  const [selectedPreset, setSelectedPreset] = useState(null);
  // 用“选中项”驱动右侧展示
  const [selectedCompleted, setSelectedCompleted] = useState(null);
  const [selectedCompletedKey, setSelectedCompletedKey] = useState(null);
  const workspaceRenameVersionRef = useRef(0);
  const [chatSessions, setChatSessions] = useState(() => [createEmptyChatSession()]);
  const [activeChatId, setActiveChatId] = useState(null);
  // 流式回调的 effect 只依赖 canUseAgentRuntime，闭包里的 activeChatId 是旧的，用 ref 读取最新值。
  const activeChatIdRef = useRef(null);
  const activeChatSession = chatSessions.find((item) => item.id === activeChatId) || null;
  const [chatSending, setChatSending] = useState(false);
  const chatRetryPendingRef = useRef(new Set());
  const [chatSessionSendingMap, setChatSessionSendingMap] = useState({});
  const [chatSessionInFlightMap, setChatSessionInFlightMap] = useState({});
  const [chatSessionFulfilledMap, setChatSessionFulfilledMap] = useState({});
  // 红色“未读”圆点：任务（一轮对话）在用户没看着的时候结束的会话；localStorage 持久化，重启保留。
  const [chatSessionUnreadMap, setChatSessionUnreadMap] = useState(loadChatSessionUnreadMap);
  // 每个会话最近一次「任务结束」时间：用于吞掉前台完成后 headless 广播带来的重复结束信号。
  const lastTaskFinishedAtByRequestIdRef = useRef({});
  const [chatHistoryLoadingMap, setChatHistoryLoadingMap] = useState({});
  const [chatWorkspaceStatusMap, setChatWorkspaceStatusMap] = useState({});
  const [builtInChatModelOptions, setChatModelOptions] = useState(() => CHAT_MODELS.map((item) => toModelOption(item)));
  const customChatModels = useCustomChatModels();
  const officialDisabledModels = useOfficialModelPrefs();
  const chatModelOptions = useMemo(() => [
    ...builtInChatModelOptions.filter((option) => !officialDisabledModels.includes(option.value)),
    ...customChatModels.models.map(customModelToOption)
  ], [builtInChatModelOptions, customChatModels.models, officialDisabledModels]);
  // 「供应商→模型」两级选择器数据（对齐 ZCode）：内置供应商 + 各自定义供应商，
  // 每个供应商携带其启用模型的 value 列表；切换供应商即切换模型列表。
  const chatModelProviders = useMemo(
    () => buildChatModelProviders(builtInChatModelOptions, officialDisabledModels, customChatModels.providers),
    [builtInChatModelOptions, officialDisabledModels, customChatModels.providers]
  );
  const [chatModelListLoading, setChatModelListLoading] = useState(true);
  const [chatDefaultModel, setChatDefaultModel] = useState('');
  // 模型与思考强度绑定会话：切换会话时从目标会话恢复，修改只回写当前会话，
  // 会话之间互不影响；全新用户（会话无绑定模型）才回落到后台下发的默认模型。
  // 后端会话是渠道命令（/model、/think）与桌面共同的事实来源，两侧都写穿 + 采纳。
  const modelPreferenceSyncPendingRef = useRef(new Set());
  const syncModelPreferencesToBackend = useCallback((session, modelValue, levels) => {
    const payload = buildModelPreferenceUpdate(session, modelValue, levels);
    const update = window?.electronAPI?.cherryChatStream?.updateSession;
    if (!payload || typeof update !== 'function') return;
    modelPreferenceSyncPendingRef.current.add(payload.sessionId);
    void Promise.resolve(update({
      ...payload,
      agent_id: String(session?.runtimeAgentId || '').trim() || DEFAULT_RUNTIME_AGENT_ID
    })).then((result) => {
      if (!result?.ok) logger.warn('[HomePage] Failed to sync model preferences', result?.error);
    }).catch((error) => {
      logger.warn('[HomePage] Failed to sync model preferences', error);
    }).finally(() => {
      modelPreferenceSyncPendingRef.current.delete(payload.sessionId);
    });
  }, []);
  const setChatModel = useCallback((value) => {
    const selected = String(value || '').trim();
    if (!selected || !activeChatId) return;
    setChatSessions((prev) => prev.map((session) => (
      session.id === activeChatId && session.model !== selected
        ? { ...session, model: selected }
        : session
    )));
    // 同一 tick 内可能紧接着写穿思考强度；ref 要先于后端同步刷新，否则后一次写穿会把旧模型推回后端。
    chatSessionsRef.current = chatSessionsRef.current.map((session) => (
      session.id === activeChatId ? { ...session, model: selected } : session
    ));
    const current = chatSessionsRef.current.find((session) => session.id === activeChatId);
    syncModelPreferencesToBackend(current, selected, current?.modelThinkingLevels);
  }, [activeChatId, syncModelPreferencesToBackend]);
  const handleModelThinkingLevelChange = useCallback((modelId, level) => {
    if (!activeChatId) return;
    const current = chatSessionsRef.current.find((session) => session.id === activeChatId);
    const nextLevels = {
      ...(current?.modelThinkingLevels && typeof current.modelThinkingLevels === 'object' && !Array.isArray(current.modelThinkingLevels)
        ? current.modelThinkingLevels
        : {}),
      [modelId]: level
    };
    setChatSessions((prev) => prev.map((session) => {
      if (session.id !== activeChatId) return session;
      const current = session.modelThinkingLevels && typeof session.modelThinkingLevels === 'object' && !Array.isArray(session.modelThinkingLevels)
        ? session.modelThinkingLevels
        : {};
      if (current[modelId] === level) return session;
      return { ...session, modelThinkingLevels: { ...current, [modelId]: level } };
    }));
    chatSessionsRef.current = chatSessionsRef.current.map((session) => (
      session.id === activeChatId ? { ...session, modelThinkingLevels: nextLevels } : session
    ));
    syncModelPreferencesToBackend(current, current?.model, nextLevels);
  }, [activeChatId, syncModelPreferencesToBackend]);
  const [chatModel, selectChatModel] = useChatModelPreference({
    fallbackModel: CHAT_MODELS[0],
    options: chatModelOptions,
    defaultModel: chatDefaultModel,
    listLoaded: !customChatModels.loading && !chatModelListLoading,
    savedModel: activeChatSession?.model,
    onModelChange: setChatModel
  });
  const [modelThinkingLevels, onModelThinkingLevelChange] = useModelThinkingLevels({
    options: chatModelOptions,
    savedLevels: activeChatSession?.modelThinkingLevels,
    onLevelsChange: handleModelThinkingLevelChange
  });
  const [chatHistoryVisible, setChatHistoryVisible] = useState(false);
  const beginnerGuideDownloadPaneRef = useRef(null);
  const beginnerGuideSettingsPaneRef = useRef(null);
  const [chatHistoryAnimated, setChatHistoryAnimated] = useState(false);
  // 未发送草稿按会话隔离，保存在 Composer 的内存缓存里；这里只保留当前会话的输入值。
  const [chatDraftInput, updateChatDraftInput] = useState('');
  const chatDraftInputRef = useRef(chatDraftInput);
  const setChatDraftInput = useCallback((value) => {
    const next = String(typeof value === 'function' ? value(chatDraftInputRef.current) : value ?? '');
    chatDraftInputRef.current = next;
    updateChatDraftInput(next);
  }, []);

  const handleSkillGoChat = useCallback(async (skill) => {
    const name = String(skill?.name || skill?.folderName || '').trim();
    // Skills that ship an example.json usage template fill the chat input with
    // the example prompt and attach the example videos to the composer.
    const example = await loadSkillExample(skill);
    if (skill?.origin === 'template-market') {
      if (!example) throw new Error('该模板缺少有效的 example.json');
      // The composer snapshots the original input before replacing it with this template.
      const detail = { ...buildSkillExampleApplyDetail(example, name),
        originalInput: chatDraftInputRef.current, title: skill.name, fromHomepage: false };
      stashPendingSkillExample(detail);
      dispatchSkillExampleApply(detail);
      setSelectedPane('chat');
      return;
    }
    if (example) {
      const mention = name ? `@${name}` : '';
      setChatDraftInput([mention, example.prompt].filter(Boolean).join('\n'));
      const detail = buildSkillExampleApplyDetail(example, name);
      stashPendingSkillExample(detail);
      dispatchSkillExampleApply(detail);
      setSelectedPane('chat');
      return;
    }
    setChatDraftInput(name ? `@${name} ` : '');
    setSelectedPane('chat');
  }, []);

  const handleOpenSkillStore = useCallback(() => {
    setSelectedPane('skill');
  }, []);

  const handleSkillEdit = useCallback((skill) => {
    dispatchSkillExampleReset();
    const name = String(skill?.name || skill?.folderName || '').trim();
    setSelectedPane('chat');
    setChatDraftInput(name ? `修改@${name}技能，我想要` : '修改技能，我想要');
  }, []);

  const handleCreateSkillFromStore = useCallback(() => {
    setSelectedPane('chat');
    setChatDraftInput('请帮我创建一个可以实现「xxx」的 skill');
  }, []);
  const chatHistoryAnimTimerRef = useRef(null);
  const chatSessionsRef = useRef(chatSessions);
  const chatSessionsRestoredRef = useRef(false);
  const chatTitleGeneratingSessionIdsRef = useRef(new Set());
  const chatAgentSessionIdByChatIdRef = useRef(new Map());
  const chatIdByAgentSessionIdRef = useRef(new Map());
  const seenInputRequiredRequestIdsRef = useRef(new Set());
  const chatPendingByRequestIdRef = useRef(new Map());
  const queueCompletionRef = useRef(new Map());
  const finishQueuedRequest = (requestId, outcome) => {
    const pending = chatPendingByRequestIdRef.current.get(requestId);
    const completion = queueCompletionRef.current.get(requestId);
    const chatId = pending?.chatId || completion?.chatId;
    if (chatId) recordTaskFinished(chatId, outcome === 'complete' ? 'success' : outcome === 'error' ? 'error' : 'cancelled', requestId);
    const done = completion?.done;
    queueCompletionRef.current.delete(requestId);
    done?.(outcome);
    queueMicrotask(() => {
      if (!chatId || hasActiveChatRequest(chatId, chatPendingByRequestIdRef.current, queueCompletionRef.current)) return;
      const deferred = chatDeferredSessionChangeHydrateRef.current.get(chatId);
      if (!deferred) return;
      chatDeferredSessionChangeHydrateRef.current.delete(chatId);
      void hydratePersistedChatSessionFromHistory(deferred);
    });
  };

  const chatSnapshotThrottleByRequestIdRef = useRef(new Map());
  const chatEnsuringAgentSessionByChatIdRef = useRef(new Map());
  const chatHistoryHydratingRef = useRef(new Set());
  const chatHistoryHydrateSettledRef = useRef(new Set());
  const chatHistoryRefreshQueuedRef = useRef(new Map());
  const weChatDeliveryNotifierRef = useRef(null);
  if (!weChatDeliveryNotifierRef.current) {
    weChatDeliveryNotifierRef.current = createWeChatDeliveryNotifier((message) => window.toast?.warning?.(message));
  }
  const chatWorkspaceMetaHydratingRef = useRef(new Set());
  const chatWorkspaceHydrationSuppressedRef = useRef(new Set());
  const chatDeferredSessionChangeHydrateRef = useRef(new Map());
  // 微信入站回合：主进程持久化，渲染层只做临时展示；历史落库后由 turn-completed 广播触发替换。
  const weChatLiveBufferRef = useRef(new Map());
  const weChatEphemeralMessageIdsRef = useRef(new Map());
  const weChatSessionDiscoveryRef = useRef(null);
  // 删除函数声明在发现 effect 之后，effect 里只能通过最新值 ref 调用，避免陈旧闭包选错下一个活跃会话。
  const deleteChatSessionsByIdsRef = useRef(null);
  const chatPersistTimerRef = useRef(null);
  const lastPersistedRuntimeSessionIdsRef = useRef(new Set());
  const creditsBalanceMountedRef = useRef(true);
  const [chatTitleRenamingSessionIds, setChatTitleRenamingSessionIds] = useState([]);
  const [chatTitleNewlyRenamedSessionIds, setChatTitleNewlyRenamedSessionIds] = useState([]);
  const [chatWebPreview, setChatWebPreview] = useState(null);
  const [manualChatWebPreview, setManualChatWebPreview] = useState(null);
  const [chatWebPreviewDismissedKey, setChatWebPreviewDismissedKey] = useState('');
  const [chatInlinePreviewVisible, setChatInlinePreviewVisible] = useState(false);
  const homeContentRef = useRef(null);
  const handleInlinePreviewVisibilityChange = useCallback((visible) => {
    setChatInlinePreviewVisible(visible);
  }, []);
  const activeChatWebPreviewKeyRef = useRef('');
  const refreshHeaderMembership = useCallback(async () => {
    try {
      const payload = await getMembershipSummary();
      const normalized = normalizeMembershipSummary(payload);
      setHeaderMembership(normalized);
      return normalized;
    } catch (error) {
      logger.warn('Failed to load membership summary for header.', error);
      const fallback = normalizeMembershipSummary();
      setHeaderMembership(fallback);
      return fallback;
    }
  }, []);

  useEffect(() => {
    if (typeof electronStore.onDidChange !== 'function') {
      return undefined;
    }

    const dispose = electronStore.onDidChange('user', () => {
      setHeaderUser(electronStore.get('user') || {});
      void refreshHeaderMembership();
    });

    return () => {
      if (typeof dispose === 'function') {
        dispose();
      }
    };
  }, [refreshHeaderMembership]);
  const chatTitleRevealTimersRef = useRef(new Map());
  const creditsBalanceRef = useRef(null);
  const chatModelOptionsRef = useRef(chatModelOptions);
  const chatModelMetaRef = useRef(undefined);
  const canUseAgentRuntime = Boolean(
    window?.electronAPI?.cherryChatStream
    && typeof window.electronAPI.cherryChatStream.createSession === 'function'
  );

  const hydratePersistedChatSessionFromHistory = useCallback(async ({
    chatId,
    sessionId,
    reason = 'session-changed',
    // Metadata-only changes (model / thinking level / workspace rename) never alter
    // history; showing the loading overlay for them just makes an empty chat flicker.
    silent = false
  }) => {
    const normalizedChatId = String(chatId || '').trim();
    const normalizedSessionId = String(sessionId || '').trim();
    if (!normalizedChatId || !normalizedSessionId) return;
    if (!window?.ipc?.invoke && !window?.electron?.ipcRenderer?.invoke) {
      logger.warn('[HomePage][HistoryHydrate] bridge unavailable for persisted sync', {
        chatId: normalizedChatId,
        sessionId: normalizedSessionId,
        reason
      });
      return;
    }

    const hydrateKey = `${normalizedChatId}:${normalizedSessionId}`;
    if (chatHistoryHydratingRef.current.has(hydrateKey)) {
      chatHistoryRefreshQueuedRef.current.set(hydrateKey, { chatId: normalizedChatId, sessionId: normalizedSessionId, reason, silent });
      return;
    }
    if (hasActiveChatRequest(normalizedChatId, chatPendingByRequestIdRef.current, queueCompletionRef.current)) {
      chatDeferredSessionChangeHydrateRef.current.set(normalizedChatId, { chatId: normalizedChatId, sessionId: normalizedSessionId, reason, silent });
      chatHistoryHydrateSettledRef.current.delete(hydrateKey);
      return;
    }

    chatHistoryHydrateSettledRef.current.delete(hydrateKey);
    chatHistoryHydratingRef.current.add(hydrateKey);
    if (!silent) {
      setChatHistoryLoadingMap((prev) => (
        prev[normalizedChatId] ? prev : { ...prev, [normalizedChatId]: true }
      ));
    }
    try {
      const currentSessionAtHydrateStart = chatSessionsRef.current.find((item) => item.id === normalizedChatId);
      const beforeMessageIds = new Set(
        (Array.isArray(currentSessionAtHydrateStart?.messages) ? currentSessionAtHydrateStart.messages : [])
          .map((message) => String(message?.id || '').trim())
          .filter(Boolean)
      );
      const invoke = window?.ipc?.invoke
        ? (channel, payload) => window.ipc.invoke(channel, payload)
        : (channel, payload) => window.electron.ipcRenderer.invoke(channel, payload);
      const historicalMessages = await invoke(IpcChannel.AgentMessage_GetHistory, {
        sessionId: normalizedSessionId
      });
      if (hasActiveChatRequest(normalizedChatId, chatPendingByRequestIdRef.current, queueCompletionRef.current)) {
        chatDeferredSessionChangeHydrateRef.current.set(normalizedChatId, {
          chatId: normalizedChatId, sessionId: normalizedSessionId, reason, silent
        });
        return;
      }
      if (!Array.isArray(historicalMessages) || historicalMessages.length === 0) {
        setChatSessions((prev) => prev.map((item) => (
          item.id === normalizedChatId ? { ...item, historyLoaded: true } : item
        )));
        chatHistoryHydrateSettledRef.current.add(hydrateKey);
        return;
      }

      const hydratedMessages = enhancePersistedHydratedMessages(historicalMessages
        .map((entry, index) => toPersistedHistoryMessage(entry, index, chatModelOptionsRef.current))
        .filter((message) => message?.id));
      const hasAssistantContentOrUsage = hydratedMessages.some((message) => (
        message.role === 'assistant'
        && (
          String(message.content || '').trim()
          || message?.usage
          || (Array.isArray(message?.usageSteps) && message.usageSteps.length > 0)
          || Number(message?.metrics?.completion_tokens || 0) > 0
        )
      ));
      // A kill mid-turn can leave history with the user message but no assistant
      // reply. Still apply it when the in-memory chat has no assistant message
      // (e.g. right after a restart), so the persisted prompt is not dropped.
      const currentHasAssistantMessage = (Array.isArray(currentSessionAtHydrateStart?.messages)
        ? currentSessionAtHydrateStart.messages
        : []
      ).some((message) => String(message?.role || '').toLowerCase() === 'assistant');
      const hydratedHasUserContent = hydratedMessages.some((message) => (
        message.role === 'user' && String(message?.content || '').trim()
      ));
      if (!hasAssistantContentOrUsage && (currentHasAssistantMessage || !hydratedHasUserContent)) {
        return;
      }

      const currentSession = chatSessionsRef.current.find((item) => item.id === normalizedChatId);
      const currentMessages = Array.isArray(currentSession?.messages) ? currentSession.messages : [];
      if (!shouldApplyHydratedMessages({ currentMessages, hydratedMessages })) {
        chatHistoryHydrateSettledRef.current.add(hydrateKey);
        return;
      }

      setChatSessions((prev) => {
        const updated = prev.map((item) => {
          if (item.id !== normalizedChatId) return item;
          if (hasActiveChatRequest(normalizedChatId, chatPendingByRequestIdRef.current, queueCompletionRef.current)) return item;
          const currentMessages = Array.isArray(item.messages) ? item.messages : [];
          const hydratedMessageIds = new Set(
            hydratedMessages.map((message) => String(message?.id || '').trim()).filter(Boolean)
          );
          // 收集内存里 role=assistant 且带 error（网络失败等）的消息 id
          // 以及紧邻其前的 user 消息 id —— 这些消息因后端未落库，
          // hydrate 后会被 DB 结果覆盖丢失。此处显式保留它们。
          const failedTurnMessageIds = new Set();
          currentMessages.forEach((message, index) => {
            const messageId = String(message?.id || '').trim();
            if (!messageId) return;
            const hasError = Boolean(message?.error);
            if (!hasError) return;
            if (hydratedMessageIds.has(messageId)) return;
            failedTurnMessageIds.add(messageId);
            // 向前查找与该失败 assistant 最近的一条 user 消息
            for (let i = index - 1; i >= 0; i -= 1) {
              const prevMessage = currentMessages[i];
              const prevId = String(prevMessage?.id || '').trim();
              if (!prevId) continue;
              if (String(prevMessage?.role || '') === 'user') {
                if (!hydratedMessageIds.has(prevId)) failedTurnMessageIds.add(prevId);
                break;
              }
            }
          });
          // Preserve optimistic messages created after persisted hydrate started so
          // late session syncs do not wipe a freshly resent user turn.
          const locallyAddedMessages = currentMessages.filter((message) => {
            const messageId = String(message?.id || '').trim();
            if (!messageId) return false;
            if (hydratedMessageIds.has(messageId)) return false;
            if (failedTurnMessageIds.has(messageId)) return true;
            return !beforeMessageIds.has(messageId);
          });
          // 按内存中的原始顺序回填 message —— 失败的那一轮插入到 DB 消息之间正确位置
          if (failedTurnMessageIds.size > 0) {
            const orderedById = new Map(currentMessages.map((m, idx) => [String(m?.id || ''), idx]));
            const mergedMap = new Map();
            hydratedMessages.forEach((m) => {
              const id = String(m?.id || '');
              if (id) mergedMap.set(id, m);
            });
            locallyAddedMessages.forEach((m) => {
              const id = String(m?.id || '');
              if (id) mergedMap.set(id, m);
            });
            const merged = Array.from(mergedMap.values()).sort((a, b) => {
              const idxA = orderedById.has(String(a?.id || '')) ? orderedById.get(String(a?.id || '')) : Number.MAX_SAFE_INTEGER;
              const idxB = orderedById.has(String(b?.id || '')) ? orderedById.get(String(b?.id || '')) : Number.MAX_SAFE_INTEGER;
              return idxA - idxB;
            });
            return {
              ...item,
              historyLoaded: true,
              messages: merged
            };
          }
          return {
            ...item,
            historyLoaded: true,
            messages: [...preserveHydratedMessageBodies(hydratedMessages, currentMessages), ...locallyAddedMessages]
          };
        });
        return sortChatSessions(updated);
      });
      chatHistoryHydrateSettledRef.current.add(hydrateKey);
    } catch (error) {
      logger.warn('[HomePage][HistoryHydrate] failed persisted sync', {
        chatId: normalizedChatId,
        sessionId: normalizedSessionId,
        reason,
        error: error?.message || String(error)
      });
    } finally {
      chatHistoryHydratingRef.current.delete(hydrateKey);
      if (!silent) {
        setChatHistoryLoadingMap((prev) => {
          if (!(normalizedChatId in prev)) return prev;
          const next = { ...prev };
          delete next[normalizedChatId];
          return next;
        });
      }
      const queuedRefresh = chatHistoryRefreshQueuedRef.current.get(hydrateKey);
      chatHistoryRefreshQueuedRef.current.delete(hydrateKey);
      if (queuedRefresh && chatSessionsRef.current.some((session) => session.id === normalizedChatId)) {
        void hydratePersistedChatSessionFromHistory(queuedRefresh);
      }
    }
  }, []);

  // 暴露一个可复用的计数刷新方法
  const refreshTodayCount = () => {
    return countTodayDrafts()
      .then((res) => {
        const c = typeof res?.count === 'number' ? res.count : 0;
        setTodayCount(c); // 更新界面（第 23-24 行对应逻辑）
      })
      .catch(() => setTodayCount(0));
  };

  const refreshRechargeBalance = useCallback(async () => {
    if (creditsBalanceMountedRef.current) {
      setCreditsLoading(true);
    }

    try {
      const res = await getRechargeBalance();
      const nextBalance = res?.availableCredits ?? null;
      if (creditsBalanceMountedRef.current) {
        setCreditsBalance(nextBalance);
      }
      return nextBalance;
    } catch (error) {
      if (creditsBalanceMountedRef.current) {
        logger.warn('Failed to load recharge balance.', error);
        setCreditsBalance(null);
      }
      return null;
    } finally {
      if (creditsBalanceMountedRef.current) {
        setCreditsLoading(false);
      }
    }
  }, []);

  const refreshRechargeBalanceAfterPayment = useCallback(async () => {
    const previousBalance = creditsBalanceRef.current;
    let latestBalance = previousBalance;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      latestBalance = await refreshRechargeBalance();
      if (
        latestBalance != null
        && previousBalance != null
        && Number(latestBalance) !== Number(previousBalance)
      ) {
        return latestBalance;
      }
      if (latestBalance != null && previousBalance == null) {
        return latestBalance;
      }
      if (attempt < 4) {
        await wait(1200);
      }
    }

    return latestBalance;
  }, [refreshRechargeBalance]);

  const handleCreditsButtonClick = useCallback(async () => {
    await refreshRechargeBalance();
  }, [refreshRechargeBalance]);

  const handleDraftDeleted = async (deletedDraftOrDrafts) => {
    const deletedDrafts = Array.isArray(deletedDraftOrDrafts)
      ? deletedDraftOrDrafts.filter(Boolean)
      : [deletedDraftOrDrafts].filter(Boolean);
    const deletedIds = new Set(deletedDrafts.map((item) => item?.draft_id).filter(Boolean));
    let remainingDrafts = [];
    setSelectedDrafts((prev) => {
      remainingDrafts = prev.filter((item) => !deletedIds.has(item?.draft_id));
      return remainingDrafts;
    });
    setSelectedDraft((prev) => {
      if (prev?.draft_id && deletedIds.has(prev.draft_id)) {
        return remainingDrafts[remainingDrafts.length - 1] || null;
      }
      return prev;
    });
    setDraftListRefreshToken((prev) => prev + 1);
    await refreshTodayCount();
  };

  const handleDraftRenamed = useCallback(async (updatedDraft) => {
    const targetDraftId = String(updatedDraft?.draft_id || '').trim();
    const nextDraftName = String(updatedDraft?.draft_name || '').trim();
    if (!targetDraftId || !nextDraftName) return;

    setSelectedDrafts((prev) => prev.map((item) => (
      item?.draft_id === targetDraftId
        ? {
            ...item,
            ...updatedDraft,
            draft_name: nextDraftName,
          }
        : item
    )));

    setSelectedDraft((prev) => (
      prev?.draft_id === targetDraftId
        ? {
            ...prev,
            ...updatedDraft,
            draft_name: nextDraftName,
          }
        : prev
    ));

    setDraftListRefreshToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let mounted = true;
    countTodayDrafts()
      .then((res) => {
        const c = typeof res?.count === 'number' ? res.count : 0;
        if (mounted) setTodayCount(c);
      })
      .catch(() => {
        if (mounted) setTodayCount(0);
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    creditsBalanceRef.current = creditsBalance;
  }, [creditsBalance]);

  useEffect(() => {
    creditsBalanceMountedRef.current = true;
    void refreshRechargeBalance();
    return () => { creditsBalanceMountedRef.current = false; };
  }, [refreshRechargeBalance]);

  useEffect(() => {
    void refreshHeaderMembership();
  }, [refreshHeaderMembership]);

  useEffect(() => {
    try {
      const { ipcRenderer } = window.require('electron');
      const handlePaymentSuccess = async () => {
        const nextBalance = await refreshRechargeBalanceAfterPayment();
        await refreshHeaderMembership();
        const nextBalanceText = formatCreditsCount(nextBalance);
        window.toast?.success?.(`支付成功，当前积分 ${nextBalanceText}`);
      };

      ipcRenderer.on(IpcChannel.Payment_Success, handlePaymentSuccess);
      return () => {
        ipcRenderer.removeListener(IpcChannel.Payment_Success, handlePaymentSuccess);
      };
    } catch (error) {
      logger.warn('Failed to subscribe payment success events.', error);
      return undefined;
    }
  }, [refreshHeaderMembership, refreshRechargeBalanceAfterPayment]);

  useEffect(() => {
    activeChatWebPreviewKeyRef.current = String(
      manualChatWebPreview?.key || chatWebPreview?.key || ''
    ).trim();
  }, [chatWebPreview?.key, manualChatWebPreview?.key]);

  useEffect(() => {
    try {
      const { ipcRenderer } = window.require('electron');

      const handleEnsureBrowserPreview = (_event, payload = {}) => {
        const normalizedUrl = String(payload?.url || '').trim();
        if (!normalizedUrl) return;

        const normalizedTabId = String(payload?.tabId || '').trim();
        const normalizedKey = String(
          payload?.key || `browser-preview:${normalizedTabId || normalizedUrl}`
        ).trim();
        const normalizedTitle = String(payload?.title || normalizedUrl).trim() || normalizedUrl;

        setSelectedPane('chat');
        setManualChatWebPreview({
          key: normalizedKey,
          url: normalizedUrl,
          title: normalizedTitle,
          tabId: normalizedTabId || undefined
        });
      };

      const handleHideBrowserPreview = () => {
      };

      ipcRenderer.on(IpcChannel.BrowserPreview_EnsureVisible, handleEnsureBrowserPreview);
      ipcRenderer.on(IpcChannel.BrowserPreview_Hide, handleHideBrowserPreview);

      return () => {
        ipcRenderer.removeListener(IpcChannel.BrowserPreview_EnsureVisible, handleEnsureBrowserPreview);
        ipcRenderer.removeListener(IpcChannel.BrowserPreview_Hide, handleHideBrowserPreview);
      };
    } catch (error) {
      logger.warn('Failed to subscribe browser preview events.', error);
      return undefined;
    }
  }, []);

  useEffect(() => {
    try {
      const { ipcRenderer } = window.require('electron');
      const handleRestartBeginnerGuide = () => {
        const previewKey = activeChatWebPreviewKeyRef.current;
        if (previewKey) {
          setChatWebPreviewDismissedKey(previewKey);
        }
        setManualChatWebPreview(null);
        setChatWebPreview(null);
        setSelectedPane('chat');
        setChatHistoryVisible(false);
        handleCreateChatSession({ source: 'restart-beginner-guide' });
      };

      ipcRenderer.on('restart-beginner-guide', handleRestartBeginnerGuide);
      return () => {
        ipcRenderer.removeListener('restart-beginner-guide', handleRestartBeginnerGuide);
      };
    } catch (error) {
      logger.warn('Failed to subscribe restart beginner guide event.', error);
      return undefined;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const payload = await getChatModelList();
        if (cancelled) return;

        const iconMap = payload?.blackIconMap || {};
        const modelItems = Array.isArray(payload?.modelItems) ? payload.modelItems : [];
        const nextOptions = modelItems.length > 0
          ? modelItems
            .map((item) => {
              const modelId = String(item?.model_id || item?.value || '').trim();
              if (!modelId) return null;
              const modelName = String(item?.name || item?.label || modelId).trim() || modelId;
              return toModelOption(
                modelId,
                modelName,
                iconMap?.[modelId] || '',
                item?.read_image,
                item?.pricing,
                item?.price_text,
                item?.description,
                item?.badges,
                item
              );
            })
            .filter(Boolean)
          : (
            (Array.isArray(payload?.models) && payload.models.length > 0 ? payload.models : CHAT_MODELS)
              .map((name) => toModelOption(name, name, iconMap?.[name] || ''))
          );
        setChatModelOptions(nextOptions);
        setChatDefaultModel(String(payload?.defaultModel || '').trim());
      } catch (error) {
        logger.warn('Failed to load chat model list, fallback to built-in models.', error);
      } finally {
        if (!cancelled) setChatModelListLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const models = chatModelOptions?.length > 0 ? chatModelOptions : CHAT_MODELS;
    const initialApiKey = String(electronStore.get('auth.vectcut_api_key') || '').trim();
    const state = buildProvidersState(models, initialApiKey, customChatModels.models);
    window.store = {
      getState: () => state,
      dispatch: () => undefined
    };

  }, [chatModelOptions]);

  useEffect(() => {
    // Fast Refresh reruns effects while retaining messages and live controllers.
    if (chatSessionsRestoredRef.current) return;
    chatSessionsRestoredRef.current = true;
    // 旧版本模型/思考强度是全局 localStorage；一次性迁移为会话级配置。
    let legacyModel = '';
    let legacyLevels = null;
    try {
      legacyModel = String(localStorage.getItem(CHAT_MODEL_KEY) || '').trim();
      const parsedLevels = JSON.parse(localStorage.getItem(MODEL_THINKING_LEVELS_KEY) || 'null');
      legacyLevels = parsedLevels && typeof parsedLevels === 'object' && !Array.isArray(parsedLevels) ? parsedLevels : null;
    } catch (error) {
      logger.warn('Failed to read legacy chat model preferences.', error);
    }
    try {
      const storedSessions = electronStore.get(CHAT_STORAGE_KEY);
      const storedActiveId = electronStore.get(CHAT_ACTIVE_ID_KEY);
      const legacyRawSessions = localStorage.getItem(CHAT_STORAGE_KEY);
      const legacyRawActiveId = localStorage.getItem(CHAT_ACTIVE_ID_KEY);
      const parsed = Array.isArray(storedSessions)
        ? storedSessions
        : (storedSessions ? JSON.parse(storedSessions) : (legacyRawSessions ? JSON.parse(legacyRawSessions) : []));
      const resolvedActiveId = String(storedActiveId || legacyRawActiveId || '').trim();
      if (Array.isArray(parsed) && parsed.length > 0) {
        const normalized = parsed
          .filter((item) => item && typeof item === 'object' && item.id)
          .map((item) => {
            const runtimeSessionId = String(item.runtimeSessionId || '').trim();
            const accessiblePaths = Array.isArray(item.accessible_paths)
              ? item.accessible_paths.map((path) => normalizeLocalPath(path).trim()).filter(Boolean)
              : [];
            const configuration = item.configuration && typeof item.configuration === 'object' && !Array.isArray(item.configuration)
              ? { ...item.configuration }
              : undefined;
            const selectedWorkspacePath = normalizeLocalPath(
              configuration?.selected_workspace_path || ''
            ).trim();
            if (configuration) {
              if (selectedWorkspacePath) {
                configuration.selected_workspace_path = selectedWorkspacePath;
              } else {
                delete configuration.selected_workspace_path;
              }
            }
            const restoredMessages = runtimeSessionId
              ? []
              : (Array.isArray(item.messages)
                  ? item.messages.map((message) => normalizePersistedChatMessage(message, [], { recovering: true }))
                  : []);
            return {
              id: item.id,
              pinnedDrafts: normalizePinnedDrafts(item.pinnedDrafts),
              pinnedAudios: normalizePinnedAudios(item.pinnedAudios, runtimeSessionId),
              pinnedImages: normalizePinnedImages(item.pinnedImages, runtimeSessionId),
              pinnedVideos: normalizePinnedVideos(item.pinnedVideos, runtimeSessionId),
              title: item.title || DEFAULT_CHAT_TITLE,
              titleAutoGenerated: item.titleAutoGenerated === true,
              createdAt: Number(item.createdAt) || Date.now(),
              updatedAt: Number(item.updatedAt) || Date.now(),
              lastUserMessageAt: item.lastUserMessageAt === 0 ? 0 : getChatSessionOrderTime(item),
              runtimeSessionId,
              runtimeAgentId: String(item.runtimeAgentId || item.agent_id || '').trim(),
              accessible_paths: accessiblePaths,
              configuration,
              historyLoaded: runtimeSessionId ? false : true,
              messages: restoredMessages,
              model: String(item.model || '').trim() || legacyModel,
              modelThinkingLevels: item.modelThinkingLevels && typeof item.modelThinkingLevels === 'object' && !Array.isArray(item.modelThinkingLevels)
                ? item.modelThinkingLevels
                : (legacyLevels || {}),
            };
          });
        if (normalized.length > 0) {
          if (legacyRawSessions || legacyRawActiveId) {
            electronStore.set(CHAT_STORAGE_KEY, serializeChatSessionsForPersistence(normalized));
            electronStore.set(CHAT_ACTIVE_ID_KEY, resolvedActiveId || normalized[0].id);
            localStorage.removeItem(CHAT_STORAGE_KEY);
            localStorage.removeItem(CHAT_ACTIVE_ID_KEY);
          }
          localStorage.removeItem(CHAT_MODEL_KEY);
          localStorage.removeItem(MODEL_THINKING_LEVELS_KEY);
          let nextSessions = sortChatSessions(normalized);
          let nextActiveChatId = nextSessions.some((item) => item.id === resolvedActiveId)
            ? resolvedActiveId
            : nextSessions[0].id;

          const restoredActiveSession = nextSessions.find((item) => item.id === nextActiveChatId) || null;
          // 新手引导只接管空白会话，不能把用户上次的真实对话顶掉。
          if (shouldRestoreBeginnerGuideInFreshChat() && isFreshBeginnerGuideChatSession(restoredActiveSession)) {
            const freshGuideSession = nextSessions.find((item) => isFreshBeginnerGuideChatSession(item));
            if (freshGuideSession) {
              nextActiveChatId = freshGuideSession.id;
            } else {
              const timedOutSession = findLatestTimedOutChatSession(nextSessions);
              if (timedOutSession?.id) {
                nextActiveChatId = timedOutSession.id;
              } else {
                const nextFreshSession = createEmptyChatSession({ model: legacyModel, modelThinkingLevels: legacyLevels || {} });
                nextSessions = [nextFreshSession, ...nextSessions];
                nextActiveChatId = nextFreshSession.id;
              }
            }
            setSelectedPane('chat');
            setChatHistoryVisible(false);
          }

          // Seed the immediate-persist guard so restored sessions don't trigger
          // a redundant store rewrite on mount.
          nextSessions.forEach((session) => {
            const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
            if (runtimeSessionId) {
              lastPersistedRuntimeSessionIdsRef.current.add(runtimeSessionId);
            }
          });
          chatSessionsRef.current = nextSessions;
          setChatSessions(nextSessions);
          setActiveChatId(nextActiveChatId);
          return;
        }
      }
    } catch (error) {
      logger.warn('Failed to load chat sessions from persistence.', error);
    }
    if (legacyModel || legacyLevels) {
      // 有旧全局配置但没有持久化会话的老用户：把配置种进初始空会话。
      setChatSessions((prev) => prev.map((session) => (
        session.model || Object.keys(session.modelThinkingLevels || {}).length
          ? session
          : { ...session, model: legacyModel, modelThinkingLevels: legacyLevels || {} }
      )));
      localStorage.removeItem(CHAT_MODEL_KEY);
      localStorage.removeItem(MODEL_THINKING_LEVELS_KEY);
    }
    setActiveChatId((prev) => prev || chatSessions[0]?.id || null);
  }, []);

  useEffect(() => {
    if (!Array.isArray(chatModelOptions) || chatModelOptions.length === 0) return;
    setChatSessions((prev) => {
      let changed = false;
      const next = prev.map((session) => {
        const currentMessages = Array.isArray(session?.messages) ? session.messages : [];
        let sessionChanged = false;
        const nextMessages = currentMessages.map((message) => {
          const normalizedMessage = normalizePersistedChatMessage(message, chatModelOptions, { live: true });
          if (normalizedMessage !== message) {
            changed = true;
            sessionChanged = true;
          }
          return normalizedMessage;
        });
        return sessionChanged ? { ...session, messages: nextMessages } : session;
      });
      return changed ? next : prev;
    });
  }, [chatModelOptions]);

  useEffect(() => {
    if (chatPersistTimerRef.current) {
      clearTimeout(chatPersistTimerRef.current);
    }

    const writeChatSessionsToStore = () => {
      try {
        const persistedSessions = serializeChatSessionsForPersistence(chatSessions, chatModelOptions);
        electronStore.set(CHAT_STORAGE_KEY, persistedSessions);
        if (activeChatId) {
          electronStore.set(CHAT_ACTIVE_ID_KEY, activeChatId);
        }
        localStorage.removeItem(CHAT_STORAGE_KEY);
        localStorage.removeItem(CHAT_ACTIVE_ID_KEY);
        lastPersistedRuntimeSessionIdsRef.current = new Set(
          chatSessions
            .map((session) => String(session?.runtimeSessionId || '').trim())
            .filter(Boolean)
        );
      } catch (error) {
        logger.warn('Failed to persist chat sessions to electronStore.', error);
      } finally {
        chatPersistTimerRef.current = null;
      }
    };

    // runtimeSessionId is the only link between a chat entry and its persisted
    // history in the backend; losing it to a hard kill orphans the whole
    // conversation, so write it through immediately instead of debouncing.
    const hasNewRuntimeSessionId = chatSessions.some((session) => {
      const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
      return Boolean(runtimeSessionId) && !lastPersistedRuntimeSessionIdsRef.current.has(runtimeSessionId);
    });

    if (hasNewRuntimeSessionId) {
      writeChatSessionsToStore();
      return undefined;
    }

    chatPersistTimerRef.current = setTimeout(writeChatSessionsToStore, CHAT_PERSIST_DEBOUNCE_MS);

    return () => {
      if (chatPersistTimerRef.current) {
        clearTimeout(chatPersistTimerRef.current);
        chatPersistTimerRef.current = null;
      }
    };
  }, [chatSessions, activeChatId, chatModelOptions]);

  useLayoutEffect(() => {
    const nextChatToAgent = new Map();
    const nextAgentToChat = new Map();
    for (const session of chatSessions) {
      const chatId = String(session?.id || '').trim();
      const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
      if (!chatId || !runtimeSessionId) continue;
      nextChatToAgent.set(chatId, runtimeSessionId);
      nextAgentToChat.set(runtimeSessionId, chatId);
    }
    chatAgentSessionIdByChatIdRef.current = nextChatToAgent;
    chatIdByAgentSessionIdRef.current = nextAgentToChat;
  }, [chatSessions]);

  const updatePinnedDraftsForChat = useCallback((chatId, updater) => {
    setChatSessions((sessions) => sessions.map((session) => session.id === chatId
      ? { ...session, pinnedDrafts: updater(session.pinnedDrafts || []) } : session));
  }, []);

  useEffect(() => {
    let disposed = false;
    const unsubscribe = window.ipc?.on(IpcChannel.App_DraftCreated, (payload) => {
      const ownedEvent = resolvePinnedDraftEvent(payload, chatIdByAgentSessionIdRef.current);
      if (!ownedEvent) return;
      const { chatId, draft } = ownedEvent;
      updatePinnedDraftsForChat(chatId, (drafts) => mergePinnedDraft(drafts, draft));
      if (draft.status !== 'completed') return;
      searchDraft({ draft_id: draft.draftId }).then((response) => {
        if (disposed || !response?.draft) return;
        updatePinnedDraftsForChat(chatId, (drafts) => drafts.map((item) =>
          item.draftId === draft.draftId ? applyPinnedDraftMetadata(item, response.draft) : item));
      }).catch(() => {});
    });
    return () => { disposed = true; unsubscribe?.(); };
  }, [updatePinnedDraftsForChat]);

  useEffect(() => {
    const unsubscribe = window.ipc?.on(IpcChannel.App_AudioGenerated, (payload) => {
      const owned = resolvePinnedAudioEvent(payload, chatIdByAgentSessionIdRef.current);
      if (!owned) return;
      setChatSessions((sessions) => sessions.map((session) =>
        session.id === owned.chatId && session.runtimeSessionId === owned.audio.runtimeSessionId
          ? { ...session, pinnedAudios: mergePinnedAudio(session.pinnedAudios, owned.audio) }
          : session));
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const unsubscribe = window.ipc?.on(IpcChannel.App_ImageGenerated, (payload) => {
      const owned = resolvePinnedImageEvent(payload, chatIdByAgentSessionIdRef.current);
      if (!owned) return;
      setChatSessions((sessions) => sessions.map((session) =>
        session.id === owned.chatId && session.runtimeSessionId === owned.image.runtimeSessionId
          ? { ...session, pinnedImages: mergePinnedImage(session.pinnedImages, owned.image) }
          : session));
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const unsubscribe = window.ipc?.on('app:video-generated', (payload) => {
      const owned = resolvePinnedVideoEvent(payload, chatIdByAgentSessionIdRef.current);
      if (!owned) return;
      setChatSessions((sessions) => sessions.map((session) =>
        session.id === owned.chatId && session.runtimeSessionId === owned.video.runtimeSessionId
          ? { ...session, pinnedVideos: mergePinnedVideo(session.pinnedVideos, owned.video) }
          : session));
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const unsubscribe = window.ipc?.on('app:artifact-registered', (item) => {
      setChatSessions((sessions) => sessions.map((session) => mergeSessionArtifact(session, item)));
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    const session = activeChatSession;
    if (!session?.runtimeSessionId || !window.ipc?.invoke) return;
    let cancelled = false;
    const items = ['draft', 'video', 'image', 'audio'].flatMap((type) => {
      const field = { draft: 'pinnedDrafts', video: 'pinnedVideos', image: 'pinnedImages', audio: 'pinnedAudios' }[type];
      return (session[field] || []).filter((item) => !item.runtimeSessionId || item.runtimeSessionId === session.runtimeSessionId).map((item) => ({
        ...item, type, runtimeSessionId: session.runtimeSessionId, url: item.videoUrl || item.imageUrl || item.audioUrl
      }));
    });
    window.ipc.invoke('app:artifacts-sync', { sessionId: session.runtimeSessionId, items }).then((artifacts) => {
      if (cancelled || !Array.isArray(artifacts)) return;
      setChatSessions((sessions) => sessions.map((current) => {
        if (current.id !== session.id || current.runtimeSessionId !== session.runtimeSessionId) return current;
        return artifacts.reduce((next, item) => mergeSessionArtifact(next, item, true), current);
      }));
    }).catch((error) => console.warn('Artifact restore failed', error));
    return () => { cancelled = true; };
  }, [activeChatSession?.id, activeChatSession?.runtimeSessionId, activeChatSession?.pinnedDrafts?.length, activeChatSession?.pinnedProjects?.length, activeChatSession?.pinnedVideos?.length, activeChatSession?.pinnedImages?.length, activeChatSession?.pinnedAudios?.length]);

  const activeStreamingAssistantMessageId = useMemo(() => {
    const messages = Array.isArray(activeChatSession?.messages) ? activeChatSession.messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (String(message?.role || '').toLowerCase() !== 'assistant') continue;
      const storeAssistantMessageId = String(message?.storeAssistantMessageId || '').trim();
      if (storeAssistantMessageId) return storeAssistantMessageId;
    }
    return '';
  }, [activeChatSession]);
  const [latestStreamingChatBrowserPreview, setLatestStreamingChatBrowserPreview] = useState(null);
  useEffect(() => {
    if (!activeStreamingAssistantMessageId) {
      setLatestStreamingChatBrowserPreview(null);
      return undefined;
    }

    const syncStreamingPreview = () => {
      const snapshot = getAssistantSnapshotFromStore(activeStreamingAssistantMessageId);
      const nextPreview = buildChatBrowserPreviewFromBlocks(snapshot?.blocks, activeChatSession?.id || 'chat');
      setLatestStreamingChatBrowserPreview((prev) => {
        const prevKey = String(prev?.key || '').trim();
        const nextKey = String(nextPreview?.key || '').trim();
        if (!prev && !nextPreview) return prev;
        if (prevKey && prevKey === nextKey) return prev;
        return nextPreview;
      });
    };

    syncStreamingPreview();
    const unsubscribe = appStore.subscribe(syncStreamingPreview);
    return () => {
      unsubscribe?.();
    };
  }, [activeStreamingAssistantMessageId, activeChatSession?.id]);
  const latestChatBrowserPreview = useMemo(
    () => latestStreamingChatBrowserPreview || buildChatBrowserPreviewFromSession(activeChatSession),
    [activeChatSession, latestStreamingChatBrowserPreview]
  );
  const activeChatRuntimeSessionId = String(activeChatSession?.runtimeSessionId || '').trim();
  const chatModelMeta = useMemo(
    () => buildChatMessageModelMeta(chatModel, chatModelOptions),
    [chatModel, chatModelOptions]
  );
  useEffect(() => {
    chatModelOptionsRef.current = chatModelOptions;
  }, [chatModelOptions]);
  useEffect(() => {
    chatModelMetaRef.current = chatModelMeta;
  }, [chatModelMeta]);
  const activeChatSessionInFlight = Boolean(
    activeChatId && chatSessionInFlightMap[String(activeChatId || '').trim()]
  );
  const activeChatSessionPending = isChatSessionPending({
    isPending: activeChatSessionInFlight
  });
  const userQuestionRequests = useSyncExternalStore(
    appStore.subscribe,
    () => appStore.getState().userQuestions.requests
  );
  const deferActiveChatHistoryHydration = shouldDeferChatHistoryHydration({
    isPending: activeChatSessionPending,
    isAwaitingConfirmation: isChatSessionAwaitingConfirmation({
      runtimeSessionId: activeChatRuntimeSessionId,
      isPending: activeChatSessionPending
    }, userQuestionRequests),
    messageCount: Array.isArray(activeChatSession?.messages) ? activeChatSession.messages.length : 0
  });
  const activeChatSessionCompleted = isChatSessionCompleted({
    isPending: activeChatSessionPending,
    isFulfilled: Boolean(activeChatId && chatSessionFulfilledMap[String(activeChatId || '').trim()])
  });
  const activeChatMessagePaneSending = Boolean(
    activeChatSessionInFlight
  );
  const activeChatHistoryLoading = Boolean(
    activeChatId && chatHistoryLoadingMap[String(activeChatId || '').trim()]
  );
  const activeChatNeedsHistoryHydrate = Boolean(
    activeChatSession && shouldHydrateChatSessionFromHistory(activeChatSession)
  );
  const recoverTimedOutChatBeforeAutoCreate = useCallback(({ source = 'auto-create-chat', notify = true } = {}) => {
    const timedOutSession = findLatestTimedOutChatSession(chatSessionsRef.current);
    const chatId = String(timedOutSession?.id || '').trim();
    if (!chatId) {
      return null;
    }

    const runtimeSessionId = String(timedOutSession?.runtimeSessionId || '').trim();

    if (runtimeSessionId) {
      chatHistoryHydrateSettledRef.current.delete(`${chatId}:${runtimeSessionId}`);
      void hydratePersistedChatSessionFromHistory({
        chatId,
        sessionId: runtimeSessionId,
        reason: `blocked-auto-chat-create-after-timeout:${source}`
      });
    }

    if (notify) {
      window.toast?.warning?.(BLOCK_NEW_CHAT_AFTER_TIMEOUT_MESSAGE);
    }

    setSelectedPane('chat');
    setActiveChatId(chatId);
    return timedOutSession;
  }, [hydratePersistedChatSessionFromHistory]);

  useEffect(() => {
    if (!latestChatBrowserPreview) {
      setChatWebPreview(null);
      return;
    }
    if (latestChatBrowserPreview.key === chatWebPreviewDismissedKey) {
      setChatWebPreview(null);
      return;
    }
    setChatWebPreview((prev) => (
      prev?.key === latestChatBrowserPreview.key ? prev : latestChatBrowserPreview
    ));
  }, [latestChatBrowserPreview, chatWebPreviewDismissedKey]);
  const activeChatWebPreview = manualChatWebPreview || chatWebPreview;

  const { ready: previewWindowReady, layoutWidth: previewLayoutWidth } = usePreviewWindowReady({
    previewRequested: selectedPane === 'chat' && (Boolean(activeChatWebPreview?.url) || chatInlinePreviewVisible),
  });

  useEffect(() => {
    const api = window?.electronAPI?.agentSessionStream;
    if (!canUseAgentRuntime) return undefined;
    let disposed = false;
    const discovery = createWeChatSessionDiscovery({
      bridge: window.electronAPI.cherryChatStream,
      isActive: () => !disposed,
      importSession: (backendSession) => {
        const mergeSession = (list) => applyBackendModelPreferences(
          mergeBackendWeChatSession(list, backendSession), backendSession, chatModelOptionsRef.current
        );
        const next = mergeSession(chatSessionsRef.current);
        const session = next.find((item) => item.runtimeSessionId === String(backendSession.id || '').trim());
        if (!session) return undefined;
        chatSessionsRef.current = next;
        chatAgentSessionIdByChatIdRef.current.set(session.id, session.runtimeSessionId);
        chatIdByAgentSessionIdRef.current.set(session.runtimeSessionId, session.id);
        setChatSessions((prev) => sortChatSessions(mergeSession(prev)));
        void hydratePersistedChatSessionFromHistory({
          chatId: session.id, sessionId: session.runtimeSessionId, reason: 'wechat-discovery'
        });
        return session.id;
      },
    });
    const reportDiscoveryError = (error) => {
      if (!disposed) logger.warn('[HomePage] WeChat session discovery failed', error);
    };
    void discovery.discoverAll().catch(reportDiscoveryError);
    weChatSessionDiscoveryRef.current = discovery;

    const unsubscribe = api?.onSessionChanged?.((payload) => {
      const runtimeSessionId = String(payload?.sessionId || '').trim();
      if (!runtimeSessionId) return;
      if (payload?.reason === 'deleted') {
        const deletedChatId = chatIdByAgentSessionIdRef.current.get(runtimeSessionId);
        if (deletedChatId) deleteChatSessionsByIdsRef.current?.([deletedChatId]);
        return;
      }
      const chatId = chatIdByAgentSessionIdRef.current.get(runtimeSessionId);
      if (!chatId) {
        void discovery.discoverSession(runtimeSessionId).then((discoveredChatId) => {
          if (disposed || !discoveredChatId) return;
          if (payload?.reason === 'turn-started') {
            setChatSessionInFlight(discoveredChatId, true, 'wechat-discovery.turn-started');
            setChatSessionSending(discoveredChatId, true, 'wechat-discovery.turn-started');
          }
          if (payload?.headless && payload?.reason === 'turn-completed'
            && ['success', 'error', 'cancelled'].includes(payload?.outcome)) {
            recordTaskFinished(discoveredChatId, payload.outcome, payload.requestId || payload.turnId);
          }
        }).catch(reportDiscoveryError);
        return;
      }
      if (payload?.reason === 'token-stats') return;

      // 渠道命令改了模型/思考强度：采纳后端值，但让本地正在写穿的修改优先。
      if (payload?.reason === 'metadata' && !modelPreferenceSyncPendingRef.current.has(runtimeSessionId)) {
        void Promise.resolve(window.electronAPI.cherryChatStream.getSession(runtimeSessionId)).then((result) => {
          if (disposed || !result?.ok || !result.session) return;
          if (modelPreferenceSyncPendingRef.current.has(runtimeSessionId)) return;
          setChatSessions((prev) => applyBackendModelPreferences(prev, result.session, chatModelOptionsRef.current));
        }).catch(reportDiscoveryError);
      }

      if (payload?.reason === 'turn-started') {
        setChatSessionInFlight(chatId, true, 'session-changed.turn-started');
        setChatSessionSending(chatId, true, 'session-changed.turn-started');
        return;
      }

      // Headless also covers metadata updates (e.g. workspace rename), not just finished turns.
      if (payload?.headless && payload?.reason === 'turn-completed'
        && ['success', 'error', 'cancelled'].includes(payload?.outcome)) {
        recordTaskFinished(chatId, payload.outcome, payload.requestId || payload.turnId);
      }
      // 微信回合由主进程落库；成功广播到达即历史就绪，用持久化消息替换临时展示消息。
      if (payload?.headless && payload?.reason === 'turn-completed' && payload?.outcome === 'success') {
        dropWeChatEphemeralMessages(chatId, payload?.requestId);
      }

      const isMetadataOnly = payload?.reason === 'metadata';
      const hasPendingForSession = hasActiveChatRequest(chatId, chatPendingByRequestIdRef.current, queueCompletionRef.current);
      if (hasPendingForSession) {
        chatDeferredSessionChangeHydrateRef.current.set(chatId, {
          chatId,
          sessionId: runtimeSessionId,
          reason: payload?.headless ? 'session-changed.headless.deferred' : 'session-changed.deferred',
          silent: isMetadataOnly
        });
        chatHistoryHydrateSettledRef.current.delete(`${chatId}:${runtimeSessionId}`);
        return;
      }

      void hydratePersistedChatSessionFromHistory({
        chatId,
        sessionId: runtimeSessionId,
        reason: payload?.headless ? 'session-changed.headless' : 'session-changed',
        silent: isMetadataOnly
      });
    });
    return () => {
      disposed = true;
      weChatSessionDiscoveryRef.current = null;
      unsubscribe?.();
    };
  }, [canUseAgentRuntime, hydratePersistedChatSessionFromHistory]);

  useEffect(() => {
    if (!canUseAgentRuntime) return;
    if (selectedPane !== 'chat') return;
    if (!activeChatSession || !activeChatNeedsHistoryHydrate) return;
    if (deferActiveChatHistoryHydration) return;
    if (!window?.ipc?.invoke && !window?.electron?.ipcRenderer?.invoke) {
      logger.warn('[HomePage][HistoryHydrate] bridge unavailable', {
        chatId: activeChatSession?.id || '',
        sessionId: activeChatRuntimeSessionId
      });
      return;
    }

    const runtimeSessionId = activeChatRuntimeSessionId;
    if (!runtimeSessionId) return;

    const hydrateKey = `${activeChatSession.id}:${runtimeSessionId}`;
    if (chatHistoryHydratingRef.current.has(hydrateKey)) return;
    if (chatHistoryHydrateSettledRef.current.has(hydrateKey)) return;

    let cancelled = false;
    chatHistoryHydratingRef.current.add(hydrateKey);
    setChatHistoryLoadingMap((prev) => (
      prev[activeChatSession.id] ? prev : { ...prev, [activeChatSession.id]: true }
    ));
    void (async () => {
      try {
        const beforeMessageIds = new Set(
          (Array.isArray(activeChatSession.messages) ? activeChatSession.messages : [])
            .map((message) => String(message?.id || '').trim())
            .filter(Boolean)
        );
        const invoke = window?.ipc?.invoke
          ? (channel, payload) => window.ipc.invoke(channel, payload)
          : (channel, payload) => window.electron.ipcRenderer.invoke(channel, payload);
        const historicalMessages = await invoke(IpcChannel.AgentMessage_GetHistory, {
          sessionId: runtimeSessionId,
          warmContext: true
        });
        if (cancelled) return;
        if (hasActiveChatRequest(activeChatSession.id, chatPendingByRequestIdRef.current, queueCompletionRef.current)) {
          chatDeferredSessionChangeHydrateRef.current.set(activeChatSession.id, {
            chatId: activeChatSession.id, sessionId: runtimeSessionId, reason: 'active-history.deferred'
          });
          return;
        }
        if (!Array.isArray(historicalMessages) || historicalMessages.length === 0) {
          setChatSessions((prev) => prev.map((item) => (
            item.id === activeChatSession.id ? { ...item, historyLoaded: true } : item
          )));
          chatHistoryHydrateSettledRef.current.add(hydrateKey);
          return;
        }

        const hydratedMessages = enhancePersistedHydratedMessages(historicalMessages
          .map((entry, index) => toPersistedHistoryMessage(entry, index, chatModelOptions))
          .filter((message) => message?.id));
        const hasAssistantContentOrUsage = hydratedMessages.some((message) => (
          message.role === 'assistant'
          && (
            String(message.content || '').trim()
            || message?.usage
            || (Array.isArray(message?.usageSteps) && message.usageSteps.length > 0)
            || Number(message?.metrics?.completion_tokens || 0) > 0
          )
        ));
        // Same rule as hydratePersistedChatSessionFromHistory: allow user-only
        // history to hydrate when memory has no assistant message (restart case).
        const currentHasAssistantMessage = (Array.isArray(activeChatSession.messages)
          ? activeChatSession.messages
          : []
        ).some((message) => String(message?.role || '').toLowerCase() === 'assistant');
        const hydratedHasUserContent = hydratedMessages.some((message) => (
          message.role === 'user' && String(message?.content || '').trim()
        ));
        if (!hasAssistantContentOrUsage && (currentHasAssistantMessage || !hydratedHasUserContent)) {
          chatHistoryHydrateSettledRef.current.add(hydrateKey);
          return;
        }
        const shouldApplyHydration = shouldApplyHydratedMessages({
          currentMessages: activeChatSession.messages,
          hydratedMessages
        });
        if (!shouldApplyHydration) {
          chatHistoryHydrateSettledRef.current.add(hydrateKey);
          return;
        }

        setChatSessions((prev) => {
          const updated = prev.map((item) => {
            if (item.id !== activeChatSession.id) return item;
            if (hasActiveChatRequest(item.id, chatPendingByRequestIdRef.current, queueCompletionRef.current)) return item;
            if (!shouldHydrateChatSessionFromHistory(item)) return item;
            const currentMessages = Array.isArray(item.messages) ? item.messages : [];
            const hydratedMessageIds = new Set(
              hydratedMessages.map((message) => String(message?.id || '').trim()).filter(Boolean)
            );
            // Preserve optimistic messages added after hydrate started so a restart +
            // quick resend does not get overwritten by late-arriving history data.
            const locallyAddedMessages = currentMessages.filter((message) => {
              const messageId = String(message?.id || '').trim();
              if (!messageId) return false;
              if (hydratedMessageIds.has(messageId)) return false;
              return !beforeMessageIds.has(messageId);
            });
            return {
              ...item,
              historyLoaded: true,
              messages: [...preserveHydratedMessageBodies(hydratedMessages, currentMessages), ...locallyAddedMessages]
            };
          });
          return sortChatSessions(updated);
        });
        chatHistoryHydrateSettledRef.current.add(hydrateKey);
      } catch (error) {
        if (cancelled) return;
        logger.warn('[HomePage][HistoryHydrate] failed', {
          chatId: activeChatSession.id,
          sessionId: runtimeSessionId,
          error: error?.message || String(error)
        });
      } finally {
        chatHistoryHydratingRef.current.delete(hydrateKey);
        setChatHistoryLoadingMap((prev) => {
          if (!(activeChatSession.id in prev)) return prev;
          const next = { ...prev };
          delete next[activeChatSession.id];
          return next;
        });
        const queuedRefresh = chatHistoryRefreshQueuedRef.current.get(hydrateKey);
        chatHistoryRefreshQueuedRef.current.delete(hydrateKey);
        if (queuedRefresh && chatSessionsRef.current.some((session) => session.id === activeChatSession.id)) {
          void hydratePersistedChatSessionFromHistory(queuedRefresh);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    canUseAgentRuntime,
    selectedPane,
    activeChatId,
    activeChatRuntimeSessionId,
    activeChatNeedsHistoryHydrate,
    deferActiveChatHistoryHydration
  ]);
  const setChatSessionSending = (chatId, sending) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionSendingMap((prev) => {
      const nextValue = Boolean(sending);
      if (prev[id] === nextValue) return prev;
      return { ...prev, [id]: nextValue };
    });
  };
  const removeChatSessionSending = (chatId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionSendingMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const setChatSessionInFlight = (chatId, inFlight, reason = '') => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionInFlightMap((prev) => {
      const nextValue = Boolean(inFlight);
      if (prev[id] === nextValue) return prev;
      return { ...prev, [id]: nextValue };
    });
  };
  const removeChatSessionInFlight = (chatId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionInFlightMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const setChatSessionUnseen = (chatId, unseen) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionUnreadMap((prev) => {
      const nextValue = Boolean(unseen);
      if (prev[id] === nextValue) return prev;
      return { ...prev, [id]: nextValue };
    });
  };
  const removeChatSessionUnseen = (chatId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionUnreadMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const removeChatSessionFulfilled = (chatId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionFulfilledMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    removeChatSessionUnseen(id);
  };
  const setChatSessionFulfilled = (chatId, fulfilled, reason = '') => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatSessionFulfilledMap((prev) => {
      const nextValue = Boolean(fulfilled);
      if (prev[id] === nextValue) return prev;
      return { ...prev, [id]: nextValue };
    });
    // 完成信号统一落点：只有后台会话（非当前查看中）完成才标“待查看”，
    // 刚在眼前看完的对话切走后不应再显示圆点；选回会话或重新发送会清掉标记。
    if (!fulfilled && !reason.startsWith('chunk.')) removeChatSessionUnseen(id);
  };
  const recordTaskFinished = (chatId, outcome, requestId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    if (!['success', 'error'].includes(outcome)) return;
    const now = Date.now();
    const key = typeof requestId === 'string' ? requestId.trim() : '';
    if (key) {
      const previous = lastTaskFinishedAtByRequestIdRef.current[key];
      if (previous !== undefined && now - previous < CHAT_TASK_FINISHED_DEDUPE_MS) return;
      lastTaskFinishedAtByRequestIdRef.current[key] = now;
      for (const taskId of Object.keys(lastTaskFinishedAtByRequestIdRef.current)) {
        if (now - lastTaskFinishedAtByRequestIdRef.current[taskId] >= CHAT_TASK_FINISHED_DEDUPE_MS) delete lastTaskFinishedAtByRequestIdRef.current[taskId];
      }
    }
    const watching = selectedPaneRef.current === 'chat' && activeChatIdRef.current === id
      && isFocused() && document.visibilityState !== 'hidden';
    setChatSessionUnseen(id, !watching);
    void dispatchTaskFinishedNotification({
      chatId: id, outcome, ...(key ? { requestId: key } : {}),
      sessionTitle: chatSessionsRef.current.find((session) => session.id === id)?.title
    });
  };
  const dropWeChatEphemeralMessages = (chatId, requestId = '') => {
    const id = String(chatId || '').trim();
    const entry = weChatEphemeralMessageIdsRef.current.get(id);
    if (!entry) return;
    const requestKey = String(requestId || '').trim();
    if (requestKey && entry.requestId && entry.requestId !== requestKey) return;
    weChatEphemeralMessageIdsRef.current.delete(id);
    setChatSessions((prev) => prev.map((item) => (
      item.id === id
        ? {
          ...item,
          messages: (Array.isArray(item.messages) ? item.messages : []).filter((message) => (
            message.id !== entry.userMessageId && message.id !== entry.assistantMessageId
          ))
        }
        : item
    )));
  };
  const beginWeChatLiveTurn = (payload, chatId) => {
    const requestId = String(payload?.requestId || '').trim();
    const agentSessionId = String(payload?.sessionId || '').trim();
    if (!requestId || !agentSessionId || chatPendingByRequestIdRef.current.has(requestId)) return;
    const session = chatSessionsRef.current.find((item) => item.id === chatId);
    if (!session) return;
    const createdAt = Date.now();
    const userMessageId = createMessageId();
    const assistantMessageId = createMessageId();
    const images = Array.isArray(payload?.userMessage?.images) ? payload.userMessage.images : [];
    const imageAttachments = images
      .filter((image) => image && typeof image.data === 'string' && typeof image.media_type === 'string')
      .map((image, index) => ({
        uid: `${userMessageId}-img-${index}`,
        name: `微信图片 ${index + 1}`,
        fileType: image.media_type,
        url: `data:${image.media_type};base64,${image.data}`
      }));
    const userMessage = {
      id: userMessageId,
      role: 'user',
      content: String(payload?.userMessage?.text || ''),
      imageAttachments,
      createdAt,
      weChatLiveEphemeral: true
    };
    const modelId = String(session.model || chatModel || '').trim();
    const streamController = setupChannelStream(
      appStore.dispatch,
      appStore.getState,
      `home-chat-${chatId}`,
      String(session.runtimeAgentId || DEFAULT_RUNTIME_AGENT_ID),
      modelId,
      userMessageId,
      { persist: false }
    );
    const assistantMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      blocks: [],
      createdAt,
      model: normalizeMessageModelMeta(session.model, modelId, chatModelOptionsRef.current) || chatModelMeta,
      modelId,
      storeAssistantMessageId: streamController.assistantMessageId,
      retryStatusText: '',
      weChatLiveEphemeral: true
    };
    chatPendingByRequestIdRef.current.set(requestId, {
      chatId,
      agentSessionId,
      assistantMessageId,
      storeAssistantMessageId: streamController.assistantMessageId,
      streamController,
      hasReceivedVisibleText: false,
      weChatLive: true
    });
    weChatEphemeralMessageIdsRef.current.set(chatId, { userMessageId, assistantMessageId, requestId });
    const isFirstUserMessage = !(Array.isArray(session.messages) ? session.messages : [])
      .some((message) => message?.role === 'user' && String(message?.content || '').trim());
    if (isFirstUserMessage) {
      applyImmediateChatTitleFromFirstUserMessage(chatId, userMessage.content);
    }
    setChatSessions((prev) => {
      const updated = prev.map((item) => (
        item.id === chatId
          ? {
            ...item,
            updatedAt: createdAt,
            lastUserMessageAt: createdAt,
            messages: [...(Array.isArray(item.messages) ? item.messages : []), userMessage, assistantMessage]
          }
          : item
      ));
      return sortChatSessions(updated);
    });
    setChatSessionSending(chatId, true, 'wechat-live.user-message');
    setChatSessionInFlight(chatId, true, 'wechat-live.user-message');
    setChatSessionFulfilled(chatId, false, 'wechat-live.user-message');
    if (isFirstUserMessage) {
      void triggerAutoRenameSessionTitle(chatId, {
        messagesOverride: [userMessage],
        modelOverride: modelId,
        requireFirstUserMessageOnly: true
      });
    }
  };
  const removeChatHistoryLoading = (chatId) => {
    const id = String(chatId || '').trim();
    if (!id) return;
    setChatHistoryLoadingMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const setChatWorkspaceStatus = useCallback((chatId, statusText = '') => {
    const id = String(chatId || '').trim();
    if (!id) return;
    const nextStatusText = String(statusText || '').trim();
    setChatWorkspaceStatusMap((prev) => {
      const prevStatusText = String(prev[id] || '').trim();
      if (prevStatusText === nextStatusText) return prev;
      if (!nextStatusText) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return {
        ...prev,
        [id]: nextStatusText
      };
    });
  }, []);
  const updateChatMessage = useCallback((chatId, messageId, updates) => {
    if (!chatId || !messageId || !updates) return;
    setChatSessions((prev) => {
      const updated = prev.map((item) => {
        if (item.id !== chatId) return item;
        return {
          ...item,
          updatedAt: Date.now(),
          messages: item.messages.map((message) => (
            message.id === messageId
              ? {
                ...message,
                ...(typeof updates === 'function' ? updates(message) : updates),
                updatedAt: Date.now()
              }
              : message
          ))
        };
      });
      return sortChatSessions(updated);
    });
  }, []);
  const updateChatAssistantMessage = useCallback((chatId, assistantMessageId, updates) => {
    updateChatMessage(chatId, assistantMessageId, updates);
  }, [updateChatMessage]);
  const finalizeChatAssistantMessageLocally = useCallback(({
    chatId,
    assistantMessageId,
    storeAssistantMessageId
  }, {
    error = null,
    aborted = false
  } = {}) => {
    if (!chatId || !assistantMessageId) return;
    const snapshot = getAssistantSnapshotFromStore(storeAssistantMessageId || '');
    updateChatAssistantMessage(chatId, assistantMessageId, (message) => {
      // User cancellation stays terminal even when a late stream error arrives.
      const cancelled = aborted || hasInterruptedAssistantState(message);
      const terminalError = error || (cancelled ? message?.error : null);
      const turnError = shouldSuppressCancelledTurnError(terminalError, cancelled) ? null : terminalError;
      const sourceBlocks = snapshot?.blocks || message?.blocks || [];
      const nextBlocks = finalizeStructuredBlocks(sourceBlocks, { aborted: cancelled });
      const nextContent =
        snapshot?.content
        || buildAssistantDisplayContentFromBlocks(nextBlocks)
        || message?.content
        || '';
      const nextModel = normalizeMessageModelMeta(
        snapshot?.model || message?.model,
        snapshot?.model?.id || message?.modelId || chatModel,
        chatModelOptionsRef.current
      ) || message?.model || chatModelMetaRef.current || chatModelMeta;
      const nextModelId = String(
        nextModel?.id
        || resolveMessageModelId(snapshot?.model, message?.modelId || chatModel)
        || message?.modelId
        || chatModel
        || ''
      ).trim() || chatModel;
      return {
        ...message,
        storeAssistantMessageId: null,
        retryStatusText: '',
        content: nextContent,
        blocks: nextBlocks,
        tokenTelemetry: snapshot?.tokenTelemetry
          ? mergeTokenTelemetry(message?.tokenTelemetry, snapshot.tokenTelemetry)
          : message?.tokenTelemetry,
        usage: snapshot?.usage ? { ...snapshot.usage } : message?.usage,
        usageSteps: Array.isArray(snapshot?.usageSteps)
          ? snapshot.usageSteps.map((usageStep) => ({ ...usageStep }))
          : message?.usageSteps,
        metrics: snapshot?.metrics ? { ...snapshot.metrics } : message?.metrics,
        model: nextModel,
        modelId: nextModelId,
        error: turnError,
        aborted: Boolean(cancelled),
        updatedAt: Date.now()
      };
    });
  }, [chatModel, chatModelMeta, updateChatAssistantMessage]);
  const activeChatSending = Boolean(activeChatId) && isChatSessionPending({
    isPending: chatSessionInFlightMap[activeChatId]
  });
  const activeChatWorkspaceStatus = String(
    (activeChatId && chatWorkspaceStatusMap[String(activeChatId || '').trim()]) || ''
  ).trim();
  const isChatSessionSending = (chatId) => Boolean(chatId) && Boolean(chatSessionSendingMap[chatId]);
  const chatSessionsWithStatus = useMemo(
    () =>
      chatSessions.map((session) => ({
        ...session,
        isPending: Boolean(chatSessionInFlightMap[session.id]),
        isAwaitingConfirmation: isChatSessionAwaitingConfirmation({
          runtimeSessionId: session.runtimeSessionId,
          isPending: Boolean(chatSessionInFlightMap[session.id])
        }, userQuestionRequests),
        isFulfilled: Boolean(chatSessionFulfilledMap[session.id]),
        isCompleted: isChatSessionCompleted({
          isPending: Boolean(chatSessionInFlightMap[session.id]),
          isFulfilled: Boolean(chatSessionFulfilledMap[session.id])
        }),
        isUnseen: Boolean(chatSessionUnreadMap[session.id]),
      })),
    [chatSessions, chatSessionInFlightMap, chatSessionFulfilledMap, chatSessionUnreadMap, userQuestionRequests]
  );

  useLayoutEffect(() => {
    chatSessionsRef.current = chatSessions;
  }, [chatSessions]);

  useLayoutEffect(() => {
    activeChatIdRef.current = activeChatId;
    if (selectedPane === 'chat' && isFocused() && document.visibilityState !== 'hidden') {
      removeChatSessionUnseen(activeChatId);
    }
  }, [activeChatId, selectedPane]);

  useEffect(() => {
    const clearCurrent = () => {
      if (selectedPaneRef.current === 'chat' && isFocused() && document.visibilityState !== 'hidden') {
        removeChatSessionUnseen(activeChatIdRef.current);
      }
    };
    window.addEventListener('focus', clearCurrent);
    document.addEventListener('visibilitychange', clearCurrent);
    return () => {
      window.removeEventListener('focus', clearCurrent);
      document.removeEventListener('visibilitychange', clearCurrent);
    };
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(CHAT_UNREAD_STORAGE_KEY, JSON.stringify(chatSessionUnreadMap)); } catch { /* storage unavailable */ }
    const sendBadge = () => {
      const ipc = window.electron?.ipcRenderer || window.ipc;
      ipc?.send?.('notification:set-badge-count', Object.values(chatSessionUnreadMap).filter(Boolean).length);
    };
    sendBadge();
    return subscribeTaskNotificationPreferences(sendBadge);
  }, [chatSessionUnreadMap]);

  useEffect(() => {
    const ipc = window.electron?.ipcRenderer || window.ipc;
    const onClick = (_event, notification) => {
      const payload = notification || _event;
      const chatId = String(payload?.meta?.chatId || '').trim();
      if (!chatId || !chatSessionsRef.current.some((session) => session.id === chatId)) return;
      setSelectedPane('chat');
      setActiveChatId(chatId);
      removeChatSessionUnseen(chatId);
    };
    const dispose = ipc?.on?.('notification-click', onClick);
    return () => {
      if (typeof dispose === 'function') dispose();
      else ipc?.removeListener?.('notification-click', onClick);
    };
  }, []);

  useEffect(() => {
    const pendingSessions = chatSessions.filter((session) => {
      const chatId = String(session?.id || '').trim();
      const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
      const workspacePath = getSessionWorkspacePath(session);
      if (!chatId || !runtimeSessionId || workspacePath) return false;
      if (chatWorkspaceMetaHydratingRef.current.has(chatId)) return false;
      if (chatWorkspaceHydrationSuppressedRef.current.has(chatId)) return false;
      return true;
    });

    if (pendingSessions.length === 0) return undefined;

    let cancelled = false;

    pendingSessions.forEach((session) => {
      const chatId = String(session?.id || '').trim();
      const runtimeSessionId = String(session?.runtimeSessionId || '').trim();
      if (!chatId || !runtimeSessionId) return;

      const workspaceVersion = workspaceRenameVersionRef.current;
      chatWorkspaceMetaHydratingRef.current.add(chatId);
      void window.electronAPI.cherryChatStream.getSession(runtimeSessionId)
        .then((result) => {
          if (cancelled || workspaceVersion !== workspaceRenameVersionRef.current) return;
          const runtimeSession = result?.session || null;
          const accessiblePaths = Array.isArray(runtimeSession?.accessible_paths)
            ? runtimeSession.accessible_paths.map((path) => normalizeLocalPath(path).trim()).filter(Boolean)
            : [];
          const configuration = runtimeSession?.configuration && typeof runtimeSession.configuration === 'object'
            ? runtimeSession.configuration
            : undefined;
          const selectedWorkspacePath = normalizeLocalPath(
            configuration?.selected_workspace_path || accessiblePaths[0] || ''
          ).trim();
          if (chatWorkspaceHydrationSuppressedRef.current.has(chatId)) return;
          if (!selectedWorkspacePath && accessiblePaths.length === 0) return;

          setChatSessions((prev) => prev.map((item) => {
            if (item.id !== chatId || item.runtimeSessionId !== runtimeSessionId
              || workspaceVersion !== workspaceRenameVersionRef.current) return item;
            return {
              ...item,
              accessible_paths: accessiblePaths.length > 0 ? accessiblePaths : item.accessible_paths,
              configuration: configuration
                ? {
                  ...configuration,
                  ...(selectedWorkspacePath ? { selected_workspace_path: selectedWorkspacePath } : {})
                }
                : item.configuration,
              updatedAt: item.updatedAt
            };
          }));
        })
        .catch(() => {})
        .finally(() => {
          chatWorkspaceMetaHydratingRef.current.delete(chatId);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [chatSessions]);

  useEffect(() => {
    return () => {
      chatSnapshotThrottleByRequestIdRef.current.forEach((entry) => {
        if (entry?.timer) clearTimeout(entry.timer);
      });
      chatSnapshotThrottleByRequestIdRef.current.clear();
      if (chatPersistTimerRef.current) {
        clearTimeout(chatPersistTimerRef.current);
        chatPersistTimerRef.current = null;
      }
    };
  }, []);

  const triggerAutoRenameSessionTitle = async (sessionId, {
    messagesOverride = null,
    modelOverride = '',
    requireFirstUserMessageOnly = false
  } = {}) => {
    const id = String(sessionId || '').trim();
    if (!id) return;
    if (chatTitleGeneratingSessionIdsRef.current.has(id)) return;

    const session = chatSessionsRef.current.find((item) => item.id === id);
    if (!session && !Array.isArray(messagesOverride)) return;

    const currentTitle = String(session?.title || '').trim();
    if (currentTitle && currentTitle !== DEFAULT_CHAT_TITLE && !session?.titleAutoGenerated) return;

    const normalizedMessages = Array.isArray(messagesOverride)
      ? messagesOverride
      : (Array.isArray(session?.messages) ? session.messages : []);
    const userMessages = normalizedMessages.filter((item) => (
      item?.role === 'user'
      && String(item?.content || '').trim()
    ));
    if (userMessages.length === 0) {
      return;
    }
    if (requireFirstUserMessageOnly && userMessages.length !== 1) {
      return;
    }

    const latestAssistant = [...normalizedMessages].reverse().find((item) => item?.role === 'assistant');
    const summaryModel = resolveMessageModelId(
      modelOverride || latestAssistant?.model,
      modelOverride || latestAssistant?.modelId || chatModel
    );
    if (!summaryModel) {
      return;
    }

    chatTitleGeneratingSessionIdsRef.current.add(id);
    setChatTitleRenamingSessionIds((prev) => (prev.includes(id) ? prev : [...prev, id]));

    try {
      const { text, error } = await fetchMessagesSummary({
        messages: normalizedMessages,
        model: summaryModel
      });
      const nextTitle = String(text || '').trim();
      if (!nextTitle) {
        if (error) {
          logger.warn('[HomePage][TitleRename] failed', {
            sessionId: id,
            error,
            resolvedSummaryModel: summaryModel
          });
        }
        return;
      }

      let updated = false;
      setChatSessions((prev) => {
        const next = prev.map((item) => {
          if (item.id !== id) return item;
          const titleNow = String(item.title || '').trim();
          if (titleNow && titleNow !== DEFAULT_CHAT_TITLE && !item.titleAutoGenerated) return item;
          if (titleNow === nextTitle && item.titleAutoGenerated) return item;
          updated = true;
          return {
            ...item,
            title: nextTitle,
            titleAutoGenerated: true,
            updatedAt: Date.now()
          };
        });
        return updated ? sortChatSessions(next) : prev;
      });
      if (!updated) return;

      setChatTitleNewlyRenamedSessionIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      const oldTimer = chatTitleRevealTimersRef.current.get(id);
      if (oldTimer) clearTimeout(oldTimer);
      const timer = setTimeout(() => {
        setChatTitleRenamingSessionIds((prev) => prev.filter((item) => item !== id));
        setChatTitleNewlyRenamedSessionIds((prev) => prev.filter((item) => item !== id));
        chatTitleRevealTimersRef.current.delete(id);
      }, 1600);
      chatTitleRevealTimersRef.current.set(id, timer);
    } catch (error) {
      logger.warn('[HomePage][TitleRename] failed', {
        sessionId: id,
        error: error?.message || String(error)
      });
    } finally {
      chatTitleGeneratingSessionIdsRef.current.delete(id);
      setChatTitleRenamingSessionIds((prev) => prev.filter((item) => item !== id));
    }
  };


  const ensureAgentSessionForChat = async (chatId) => {
    if (!chatId || !canUseAgentRuntime) return '';

    const existingEnsure = chatEnsuringAgentSessionByChatIdRef.current.get(chatId);
    if (existingEnsure) return existingEnsure;

    const ensurePromise = (async () => {
      const subscribeToSession = async (agentSessionId) => {
        await window.electronAPI.cherryChatStream.subscribe(agentSessionId);
        return agentSessionId;
      };

      const targetChatSession = chatSessionsRef.current.find((item) => item.id === chatId) || null;
      const preferredWorkspacePath = getSessionWorkspacePath(targetChatSession);
      const persistedRuntimeSessionId = String(
        targetChatSession?.runtimeSessionId || ''
      ).trim();
      const cached = chatAgentSessionIdByChatIdRef.current.get(chatId) || persistedRuntimeSessionId;
      if (cached) {
        chatAgentSessionIdByChatIdRef.current.set(chatId, cached);
        chatIdByAgentSessionIdRef.current.set(cached, chatId);
        return subscribeToSession(cached, 'reuse');
      }

      const vectcutApiKey = await getAgentApiKeyFromLoginState();
      const models = chatModelOptions?.length > 0 ? chatModelOptions : CHAT_MODELS;
      const runtimeState = buildProvidersState(models, vectcutApiKey, customChatModels.models);
      window.store = {
        getState: () => runtimeState,
        dispatch: () => undefined
      };

      const created = await window.electronAPI.cherryChatStream.createSession({
        agent_id: targetChatSession?.runtimeAgentId || DEFAULT_RUNTIME_AGENT_ID,
        model: chatModel,
        accessible_paths: preferredWorkspacePath ? [preferredWorkspacePath] : [],
        configuration: {
          ...(preferredWorkspacePath ? { selected_workspace_path: preferredWorkspacePath } : {}),
          thinking_level: String(targetChatSession?.modelThinkingLevels?.[chatModel] || '').trim().toLowerCase(),
          env_vars: {
            VECTCUT_API_KEY: vectcutApiKey,
            VECTCUT_ANTHROPIC_API_BASE_URL
          }
        }
      });
      if (!created?.ok || !created?.session?.id) {
        throw new Error(created?.error || 'agent session create failed');
      }

      const agentSessionId = created.session.id;
      chatAgentSessionIdByChatIdRef.current.set(chatId, agentSessionId);
      chatIdByAgentSessionIdRef.current.set(agentSessionId, chatId);
      setChatSessions((prev) =>
        prev.map((item) => (item.id === chatId ? { ...item, runtimeSessionId: agentSessionId } : item))
      );

      return subscribeToSession(agentSessionId, 'create');
    })();

    chatEnsuringAgentSessionByChatIdRef.current.set(chatId, ensurePromise);
    try {
      return await ensurePromise;
    } finally {
      chatEnsuringAgentSessionByChatIdRef.current.delete(chatId);
    }
  };

  useEffect(() => {
    if (!canUseAgentRuntime) return;
    if (selectedPane !== 'chat') return;
    if (!activeChatId) return;

    let cancelled = false;
    void window.api?.getAppInfo?.().catch((error) => {
      logger.warn('[HomePage] prewarm app info failed', { error: error?.message || String(error) });
    });
    void (async () => {
      try {
        await ensureAgentSessionForChat(activeChatId);
        if (cancelled) return;
      } catch (error) {
        if (cancelled) return;
        logger.warn('[HomePage] prewarm session failed', {
          activeChatId,
          error: error?.message || String(error)
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canUseAgentRuntime, selectedPane, activeChatId, chatModel]);

  useEffect(() => {
    if (!canUseAgentRuntime || !window?.electronAPI?.cherryChatStream) return undefined;

    const offQuestionRequest = window.electronAPI.cherryChatStream.onQuestionRequest(async (payload) => {
      const requestId = String(payload?.requestId || '').trim();
      if (!requestId) return;
      const toolName = String(payload?.toolName || '').trim();
      const isAskUserQuestion = isAskUserQuestionTool(toolName);

      try {
        if (isAskUserQuestion) {
          if (!seenInputRequiredRequestIdsRef.current.has(requestId)) {
            seenInputRequiredRequestIdsRef.current.add(requestId);
            const runtimeSessionId = String(payload.toolCallId || '').split(':')[0];
            const chatId = chatIdByAgentSessionIdRef.current.get(runtimeSessionId);
            if (chatId) void dispatchTaskInputRequiredNotification({
              chatId, requestId,
              sessionTitle: chatSessionsRef.current.find((session) => session.id === chatId)?.title
            });
          }
          appStore.dispatch(userQuestionsActions.requestReceived(payload));
          // Store questions on the message before a denial/stream failure removes the request.
          for (const block of Object.values(appStore.getState().messageBlocks.entities)) {
            const raw = block?.metadata?.rawMcpToolResponse;
            if (!isAskUserQuestionTool(raw?.tool?.name) ||
                ![payload.toolCallId, ...(payload.toolCallIdAliases || [])].includes(raw.id)) continue;
            appStore.dispatch(updateOneBlock({ id: block.id, changes: {
              metadata: { ...block.metadata, rawMcpToolResponse: { ...raw,
                arguments: resolveToolArguments(raw.arguments, raw.partialArguments, payload.input)
              } }
            } }));
          }
          return;
        }

      } catch (error) {
        logger.error('[HomePage][UserQuestion] failed to send response', {
          requestId,
          error: error?.message || String(error)
        });
      }
    });

    const offQuestionResult = window.electronAPI.cherryChatStream.onQuestionResult((payload) => {
      appStore.dispatch(userQuestionsActions.requestResolved(payload));
    });

    const handleStreamPayload = (payload) => {
      const agentSessionId = payload?.sessionId;
      const requestId = String(payload?.requestId || '').trim();
      // Delivery can fail after complete has already retired the pending request.
      if (payload?.type === 'delivery-error') {
        weChatDeliveryNotifierRef.current(payload);
        return;
      }
      if (!agentSessionId) {
        logger.warn('[HomePage][StreamTrace] drop payload without sessionId', {
          requestId,
          payloadType: payload?.type || '',
          chunkType: payload?.chunk?.type || '',
          hasChunk: Boolean(payload?.chunk)
        });
        return;
      }
      const pending = requestId ? chatPendingByRequestIdRef.current.get(requestId) : undefined;
      // 微信入站回合（主进程持久化）：未知会话先缓冲并发现，user-message 到达时建立临时展示回合。
      if (!pending && payload?.mainPersisted) {
        const mappedChatId = chatIdByAgentSessionIdRef.current.get(agentSessionId);
        if (!mappedChatId) {
          const buffer = weChatLiveBufferRef.current.get(agentSessionId) || [];
          buffer.push(payload);
          if (buffer.length > 10000) buffer.shift();
          weChatLiveBufferRef.current.set(agentSessionId, buffer);
          void weChatSessionDiscoveryRef.current?.discoverSession(agentSessionId).then((discoveredChatId) => {
            const buffered = weChatLiveBufferRef.current.get(agentSessionId);
            if (!buffered) return;
            weChatLiveBufferRef.current.delete(agentSessionId);
            if (!discoveredChatId) return;
            for (const item of buffered) handleStreamPayload(item);
          }).catch((error) => {
            weChatLiveBufferRef.current.delete(agentSessionId);
            logger.warn('[HomePage] WeChat live session discovery failed', error);
          });
          return;
        }
        if (payload.type === 'user-message') {
          beginWeChatLiveTurn(payload, mappedChatId);
          return;
        }
      }
      if (pending || chatIdByAgentSessionIdRef.current.has(agentSessionId)) {
        weChatDeliveryNotifierRef.current(payload);
      }
      if (!pending) {
        const payloadType = String(payload?.type || '');
        const chunkType = String(payload?.chunk?.type || '');
        const mappedChatId = chatIdByAgentSessionIdRef.current.get(agentSessionId);
        const hasNewerPendingForSameChat = Boolean(
          mappedChatId
          && [...chatPendingByRequestIdRef.current.entries()].some(([pendingRequestId, item]) => (
            pendingRequestId !== requestId
            && item?.chatId === mappedChatId
          ))
        );
        if (mappedChatId && hasNewerPendingForSameChat) {
          if (['complete', 'error', 'cancelled'].includes(payloadType)) {
            recordTaskFinished(mappedChatId, payloadType === 'complete' ? 'success' : payloadType === 'cancelled' || String(payload?.error?.code || '').toUpperCase() === 'ABORTED' ? 'cancelled' : 'error', requestId);
            finishQueuedRequest(requestId, payloadType === 'complete' ? 'complete' : payloadType === 'error' ? 'error' : 'aborted');
          }
          return;
        }
        if (payloadType === 'started') {
          if (mappedChatId) {
            setChatSessionSending(mappedChatId, true, 'chunk.started.without-pending');
            setChatSessionInFlight(mappedChatId, true, 'chunk.started.without-pending');
            if (mappedChatId === activeChatId) setChatSending(true);
          }
        }
        if (mappedChatId && payloadType === 'stream-finished') {
          setChatSessionInFlight(mappedChatId, false, 'chunk.stream-finished.without-pending');
        }
        if (mappedChatId && payloadType === 'complete') {
          setChatSessionSending(mappedChatId, false, 'chunk.complete.without-pending');
          setChatSessionInFlight(mappedChatId, false, 'chunk.complete.without-pending');
          setChatSessionFulfilled(mappedChatId, true, 'chunk.complete.without-pending');
          recordTaskFinished(mappedChatId, 'success', requestId);
          if (mappedChatId === activeChatId) setChatSending(false);
        }
        if (mappedChatId && (payloadType === 'error' || payloadType === 'cancelled')) {
          setChatSessionSending(mappedChatId, false, `chunk.${payloadType}.without-pending`);
          setChatSessionInFlight(mappedChatId, false, `chunk.${payloadType}.without-pending`);
          setChatSessionFulfilled(mappedChatId, false, `chunk.${payloadType}.without-pending`);
          recordTaskFinished(mappedChatId, payloadType === 'cancelled' || String(payload?.error?.code || '').trim().toUpperCase() === 'ABORTED' ? 'cancelled' : 'error', requestId);
          if (mappedChatId === activeChatId) setChatSending(false);
        }
        const isToolRelated =
          chunkType.startsWith('tool-')
          || payloadType === 'started'
          || payloadType === 'stream-finished'
          || payloadType === 'complete'
          || payloadType === 'error'
          || payloadType === 'cancelled';
        if (isToolRelated) {
          if (mappedChatId && agentSessionId) {
            chatHistoryHydrateSettledRef.current.delete(`${mappedChatId}:${agentSessionId}`);
            void hydratePersistedChatSessionFromHistory({
              chatId: mappedChatId,
              sessionId: agentSessionId,
              reason: `drop-payload-without-pending:${payloadType || chunkType || 'unknown'}`
            });
          }
        }
        return;
      }
      const { chatId, assistantMessageId, streamController, storeAssistantMessageId } = pending;
      const throttleKey = requestId || `${chatId}:${assistantMessageId}`;
      const useRendererStoreStreaming = Boolean(storeAssistantMessageId);
      if (payload.type === 'started') {
        setChatSessionSending(chatId, true, 'chunk.started');
        setChatSessionInFlight(chatId, true, 'chunk.started');
        setChatSending(true);
        return;
      }
      const applySnapshot = (error = null) => {
        const snapshot = getAssistantSnapshotFromStore(storeAssistantMessageId || '');
        if (!snapshot) return;
        setChatSessions((prev) => {
          const updated = prev.map((item) => {
            if (item.id !== chatId) return item;
            return {
              ...item,
              updatedAt: Date.now(),
              messages: item.messages.map((message) => (
                message.id === assistantMessageId
                  ? (() => {
                    const nextModel = normalizeMessageModelMeta(
                      snapshot?.model || message.model,
                      snapshot?.model?.id || message.modelId || chatModel,
                      chatModelOptionsRef.current
                    ) || message.model || chatModelMetaRef.current || chatModelMeta;
                    const nextModelId = String(
                      nextModel?.id
                      || resolveMessageModelId(snapshot?.model, message.modelId || chatModel)
                      || message.modelId
                      || chatModel
                      || ''
                    ).trim() || chatModel;
                    return {
                      ...message,
                      content: snapshot.content || '',
                      blocks: snapshot.blocks || [],
                      tokenTelemetry: snapshot?.tokenTelemetry
                        ? mergeTokenTelemetry(message.tokenTelemetry, snapshot.tokenTelemetry)
                        : message.tokenTelemetry,
                      usage: snapshot?.usage ? { ...snapshot.usage } : message.usage,
                      usageSteps: Array.isArray(snapshot?.usageSteps)
                        ? snapshot.usageSteps.map((usageStep) => ({ ...usageStep }))
                        : message.usageSteps,
                      metrics: snapshot?.metrics ? { ...snapshot.metrics } : message.metrics,
                      model: nextModel,
                      modelId: nextModelId,
                      error,
                      updatedAt: Date.now()
                    };
                  })()
                  : message
              ))
            };
          });
          const sorted = sortChatSessions(updated);
          return sorted;
        });
      };
      const clearScheduledSnapshot = () => {
        const scheduled = chatSnapshotThrottleByRequestIdRef.current.get(throttleKey);
        if (scheduled?.timer) clearTimeout(scheduled.timer);
        chatSnapshotThrottleByRequestIdRef.current.delete(throttleKey);
      };
      const scheduleSnapshot = (error = null) => {
        if (!requestId) {
          applySnapshot(error);
          return;
        }
        const current = chatSnapshotThrottleByRequestIdRef.current.get(throttleKey) || {
          timer: null,
          lastAppliedAt: 0
        };
        const now = Date.now();
        const elapsedMs = now - current.lastAppliedAt;
        if (elapsedMs >= CHAT_SNAPSHOT_THROTTLE_MS && !current.timer) {
          chatSnapshotThrottleByRequestIdRef.current.set(throttleKey, {
            timer: null,
            lastAppliedAt: now
          });
          applySnapshot(error);
          return;
        }
        if (current.timer) return;
        const waitMs = Math.max(0, CHAT_SNAPSHOT_THROTTLE_MS - elapsedMs);
        const timer = setTimeout(() => {
          chatSnapshotThrottleByRequestIdRef.current.set(throttleKey, {
            timer: null,
            lastAppliedAt: Date.now()
          });
          applySnapshot(error);
        }, waitMs);
        chatSnapshotThrottleByRequestIdRef.current.set(throttleKey, {
          timer,
          lastAppliedAt: current.lastAppliedAt
        });
      };

        const finalizeAssistantMessage = ({ error = null, aborted = false } = {}) => {
          finalizeChatAssistantMessageLocally({
            chatId,
            assistantMessageId,
            storeAssistantMessageId
          }, {
            error,
            aborted
          });
          // Refresh accounting after queued finish-step events have reached Redux.
          void streamController?.finished?.then(() => {
            finalizeChatAssistantMessageLocally({ chatId, assistantMessageId, storeAssistantMessageId }, { error, aborted });
          });
        };

      if (payload.type === 'chunk') {
        const chunkType = String(payload?.chunk?.type || '');
        if (chunkType === 'retry-status') {
          updateChatAssistantMessage(chatId, assistantMessageId, {
            retryStatusText: String(payload?.chunk?.text || '').trim()
          });
          return;
        }

        streamController?.pushChunk(payload.chunk || {});
        const isVisibleAssistantTextChunk = chunkType === 'text-start' || chunkType === 'text-delta';
        if (isVisibleAssistantTextChunk) {
          updateChatAssistantMessage(chatId, assistantMessageId, {
            retryStatusText: ''
          });
        }
        if (isVisibleAssistantTextChunk && !pending.hasReceivedVisibleText) {
          pending.hasReceivedVisibleText = true;
          setChatSessionSending(chatId, false, `chunk.${chunkType}`);
          setChatSending(false);
        }
        if (!useRendererStoreStreaming) {
          scheduleSnapshot(null);
        }
        return;
      }

      if (payload.type === 'stream-finished') {
        clearScheduledSnapshot();
        if (!useRendererStoreStreaming) {
          applySnapshot(null);
        }
        updateChatAssistantMessage(chatId, assistantMessageId, { retryStatusText: '' });
        setChatSessionInFlight(chatId, false, 'chunk.stream-finished');
        return;
      }

      if (payload.type === 'error') {
        finishQueuedRequest(requestId, String(payload?.error?.code || '').toUpperCase() === 'ABORTED' ? 'aborted' : 'error');
        const errorMessage = String(payload?.error?.message || '');
        const errorCode = String(payload?.error?.code || '').trim().toUpperCase();
        if (errorCode === 'ABORTED') {
          clearScheduledSnapshot();
          streamController?.error(new DOMException('Request was aborted', 'AbortError'));
          finalizeAssistantMessage({ error: null, aborted: true });
          if (requestId) {
            chatPendingByRequestIdRef.current.delete(requestId);
          }
          updateChatAssistantMessage(chatId, assistantMessageId, { retryStatusText: '' });
          setChatSessionSending(chatId, false, 'chunk.error.aborted');
          setChatSessionInFlight(chatId, false, 'chunk.error.aborted');
          setChatSessionFulfilled(chatId, false, 'chunk.error.aborted');
          recordTaskFinished(chatId, 'cancelled', requestId);
          setChatSending(false);
          if (agentSessionId) {
            chatHistoryHydrateSettledRef.current.delete(`${chatId}:${agentSessionId}`);
            void hydratePersistedChatSessionFromHistory({
              chatId,
              sessionId: agentSessionId,
              reason: 'chunk.error.aborted'
            });
          }
          return;
        }
        if (/JWTTokenIsInvalid|invalid or expired jwt/i.test(errorMessage)) {
          if (requestId) {
            chatPendingByRequestIdRef.current.delete(requestId);
          }
          chatIdByAgentSessionIdRef.current.delete(agentSessionId);
          chatAgentSessionIdByChatIdRef.current.delete(chatId);
        }
        const normalizedError = normalizeChatError(payload?.error || new Error(payload?.error?.message || 'agent request failed'));
        clearScheduledSnapshot();
        streamController?.error(new Error(errorMessage || 'agent request failed'));
        finalizeAssistantMessage({ error: normalizedError, aborted: false });
        if (requestId) {
          chatPendingByRequestIdRef.current.delete(requestId);
        }
        updateChatAssistantMessage(chatId, assistantMessageId, { retryStatusText: '' });
        setChatSessionSending(chatId, false, 'chunk.error');
        setChatSessionInFlight(chatId, false, 'chunk.error');
        setChatSessionFulfilled(chatId, false, 'chunk.error');
        recordTaskFinished(chatId, 'error', requestId);
        setChatSending(false);
        // 发生流失败时，不再触发 hydratePersistedChatSessionFromHistory，
        // 避免异步拉取到未包含 error 字段的历史消息覆盖本地已展示的错误状态，
        // 导致错误信息在 UI 上一闪而过。
        return;
      }

      if (payload.type === 'cancelled') {
        if (pending.weChatLive) {
          // 微信会话忙等场景：回合未真正执行，移除临时展示而不是留下中断消息。
          streamController?.complete();
          if (requestId) {
            chatPendingByRequestIdRef.current.delete(requestId);
          }
          dropWeChatEphemeralMessages(chatId);
          setChatSessionSending(chatId, false, 'chunk.cancelled.wechat-live');
          setChatSessionInFlight(chatId, false, 'chunk.cancelled.wechat-live');
          if (activeChatIdRef.current === chatId) setChatSending(false);
          return;
        }
        finishQueuedRequest(requestId, 'aborted');
        clearScheduledSnapshot();
        streamController?.error(new DOMException('Request was aborted', 'AbortError'));
        finalizeAssistantMessage({ error: null, aborted: true });
        if (requestId) {
          chatPendingByRequestIdRef.current.delete(requestId);
        }
        updateChatAssistantMessage(chatId, assistantMessageId, { retryStatusText: '' });
        setChatSessionSending(chatId, false, 'chunk.cancelled');
        setChatSessionInFlight(chatId, false, 'chunk.cancelled');
        setChatSessionFulfilled(chatId, false, 'chunk.cancelled');
        recordTaskFinished(chatId, 'cancelled', requestId);
        setChatSending(false);
        if (agentSessionId) {
          chatHistoryHydrateSettledRef.current.delete(`${chatId}:${agentSessionId}`);
          void hydratePersistedChatSessionFromHistory({
            chatId,
            sessionId: agentSessionId,
            reason: 'chunk.cancelled'
          });
        }
        return;
      }

      if (payload.type === 'complete') {
        clearScheduledSnapshot();
        void completeAfterDrain(pending, () => {
          // A cancellation/error may have already retired this request while draining.
          if (chatPendingByRequestIdRef.current.get(requestId) !== pending) return;
          // Cancel any delayed snapshot first so a stale processing snapshot cannot
          // overwrite the finalized assistant message after completion.
          clearScheduledSnapshot();
          const finalSnapshot = getAssistantSnapshotFromStore(storeAssistantMessageId || '');
          const finalizedBlocks = normalizeStructuredBlocksForPersistence(
            finalSnapshot?.blocks || [],
            { hasError: false }
          );
          const finalizedContent =
            finalSnapshot?.content
            || buildAssistantDisplayContentFromBlocks(finalizedBlocks)
            || '';
          setChatSessions((prev) => {
            const updated = prev.map((item) => {
              if (item.id !== chatId) return item;
              return {
                ...item,
                updatedAt: Date.now(),
                messages: item.messages.map((message) => (
                  message.id === assistantMessageId
                    ? (() => {
                        const normalizedMessageBlocks = normalizeStructuredBlocksForPersistence(
                          message.blocks || [],
                          { hasError: false }
                        );
                        const nextModel = normalizeMessageModelMeta(
                          finalSnapshot?.model || message.model,
                          finalSnapshot?.model?.id || message.modelId || chatModel,
                          chatModelOptionsRef.current
                        ) || message.model || chatModelMetaRef.current || chatModelMeta;
                        const nextModelId = String(
                          nextModel?.id
                          || resolveMessageModelId(finalSnapshot?.model, message.modelId || chatModel)
                          || message.modelId
                          || chatModel
                          || ''
                        ).trim() || chatModel;
                        return {
                          ...message,
                          storeAssistantMessageId: null,
                          status: 'success',
                          content: finalizedContent || message.content || '',
                          blocks: finalizedBlocks.length > 0 ? finalizedBlocks : normalizedMessageBlocks,
                          tokenTelemetry: finalSnapshot?.tokenTelemetry
                            ? mergeTokenTelemetry(message.tokenTelemetry, finalSnapshot.tokenTelemetry)
                            : message.tokenTelemetry,
                          usage: finalSnapshot?.usage ? { ...finalSnapshot.usage } : message.usage,
                          usageSteps: Array.isArray(finalSnapshot?.usageSteps)
                            ? finalSnapshot.usageSteps.map((usageStep) => ({ ...usageStep }))
                            : message.usageSteps,
                          metrics: finalSnapshot?.metrics ? { ...finalSnapshot.metrics } : message.metrics,
                          model: nextModel,
                          modelId: nextModelId,
                          error: null,
                          updatedAt: Date.now()
                        };
                      })()
                    : message
                ))
              };
            });
            const sorted = sortChatSessions(updated);
            return sorted;
          });
          finalizeLatestTodoWriteInStore(storeAssistantMessageId || '');
          if (!ownsChatCompletion(chatPendingByRequestIdRef.current, requestId, pending)) {
            if (chatPendingByRequestIdRef.current.get(requestId) === pending) {
              chatPendingByRequestIdRef.current.delete(requestId);
            }
            finishQueuedRequest(requestId, 'complete');
            return;
          }
          if (requestId) {
            chatPendingByRequestIdRef.current.delete(requestId);
          }
          const deferredHydrate = chatDeferredSessionChangeHydrateRef.current.get(chatId);
          if (deferredHydrate && String(deferredHydrate?.sessionId || '').trim() === String(agentSessionId || '').trim()) {
            chatDeferredSessionChangeHydrateRef.current.delete(chatId);
            void hydratePersistedChatSessionFromHistory({
              chatId,
              sessionId: agentSessionId,
              reason: deferredHydrate.reason || 'session-changed.deferred'
            });
          }
          setChatSessionSending(chatId, false, 'chunk.complete');
          setChatSessionInFlight(chatId, false, 'chunk.complete');
          setChatSessionFulfilled(chatId, true, 'chunk.complete');
          recordTaskFinished(chatId, 'success', requestId);
          if (activeChatIdRef.current === chatId) setChatSending(false);
          finishQueuedRequest(requestId, 'complete');
        }).catch((error) => logger.error('[HomePage] stream completion failed', error));
      }
    };
    const offChunk = window.electronAPI.cherryChatStream.onChunk(handleStreamPayload);
    // Restore background turns as well as the active chat after effect teardown.
    // Subscribe only after the renderer listeners have been installed.
    const getSubscribedSessionIds = () => new Set([
      ...chatAgentSessionIdByChatIdRef.current.values(),
      ...Array.from(chatPendingByRequestIdRef.current.values(), (pending) => pending?.agentSessionId)
    ].filter(Boolean));
    for (const sessionId of getSubscribedSessionIds()) {
      void window.electronAPI.cherryChatStream.subscribe(sessionId).then((result) => {
        if (result?.success === false) throw new Error(result.error || 'stream subscription failed');
      }).catch((error) => {
        logger.warn('[HomePage] restore stream subscription failed', {
          sessionId,
          error: error?.message || String(error)
        });
      });
    }

    return () => {
      chatSnapshotThrottleByRequestIdRef.current.forEach((entry) => {
        if (entry?.timer) clearTimeout(entry.timer);
      });
      chatSnapshotThrottleByRequestIdRef.current.clear();
      if (typeof offQuestionRequest === 'function') offQuestionRequest();
      if (typeof offQuestionResult === 'function') offQuestionResult();
      if (typeof offChunk === 'function') offChunk();
      for (const sessionId of getSubscribedSessionIds()) {
        void window.electronAPI.cherryChatStream.unsubscribe(sessionId).catch((error) => {
          logger.warn('[HomePage] unsubscribe stream failed', {
            sessionId,
            error: error?.message || String(error)
          });
        });
      }
    };
  }, [canUseAgentRuntime]);

  const handleCreateChatSession = (metadata = {}) => {
    if (metadata?.source === 'wechat-menu-connect') {
      setWeChatConnectOpen(true);
      return;
    }
    if (metadata?.source === 'wechat-disconnect') {
      return disconnectWeChat(window.electronAPI?.wechatSettings, {
        onDisconnected: () => {
          setWeChatConnectOpen(false);
          window.toast?.success?.('已取消微信连接');
        },
        onError: (message) => window.toast?.warning?.(message)
      });
    }
    if (metadata?.source === 'wechat-connect') {
      return openWeChatChat(window.electronAPI?.wechatSettings, {
        openDialog: () => setWeChatConnectOpen(true),
        createChat: (connectedChannel) => handleCreateChatSession({
          ...metadata, source: 'chat-history-group-new', connectedChannel,
        }),
        onError: (message) => window.toast?.warning?.(message)
      });
    }
    const normalizeWorkspacePath = (value) => {
      const path = normalizeLocalPath(value || '').trim();
      return path.replace(/\/+$/, '') || (path.startsWith('/') ? '/' : '');
    };
    const normalizedWorkspacePath = normalizeWorkspacePath(metadata?.workspacePath);
    const sessions = chatSessionsRef.current.length ? chatSessionsRef.current : chatSessions;
    let weChatInheritance;
    try {
      weChatInheritance = getWeChatWorkspaceInheritance(sessions, normalizedWorkspacePath, activeChatId, metadata?.connectedChannel);
    } catch (error) {
      window.toast?.warning?.(error.message);
      return;
    }
    const canReuseSession = (session) => (
      isFreshBeginnerGuideChatSession(session)
      && !chatSessionSendingMap[session.id]
      && !chatSessionInFlightMap[session.id]
      && !chatWorkspaceStatusMap[session.id]
      && normalizeWorkspacePath(getSessionWorkspacePath(session)) === normalizedWorkspacePath
      && canReuseWeChatWorkspaceSession(session, weChatInheritance)
    );
    const reusableSession = sessions.find((session) => session.id === activeChatId && canReuseSession(session))
      || sessions.find(canReuseSession);
    if (reusableSession) {
      const nextIntroVersion = (Number(reusableSession.uploadCardIntroVersion) || 0) + 1;
      const resetIntro = (item) => item.id === reusableSession.id
        ? { ...item, uploadCardIntroVersion: nextIntroVersion }
        : item;
      chatSessionsRef.current = sessions.map(resetIntro);
      setChatSessions((prev) => prev.map(resetIntro));
      setActiveChatId(reusableSession.id);
      return reusableSession;
    }
    const session = createEmptyChatSession({
      workspacePath: normalizedWorkspacePath,
      ...weChatInheritance,
      model: activeChatSession?.model,
      modelThinkingLevels: activeChatSession?.modelThinkingLevels
    });
    // Keep rapid new-chat clicks from creating duplicates before the next render.
    chatSessionsRef.current = [session, ...sessions];
    setChatSessions((prev) => [session, ...prev]);
    setActiveChatId(session.id);
    setChatSessionSending(session.id, false, 'create-session');
    setChatSessionInFlight(session.id, false, 'create-session');
    setChatSessionFulfilled(session.id, false, 'create-session');
    return session;
  };

  const prepareQuickSkillTargetSession = useCallback(async (workspaceStatusText) => {
    let inheritedWorkspacePath = getSessionWorkspacePath(activeChatSession);
    if (!inheritedWorkspacePath) {
      const runtimeSessionId = String(activeChatSession?.runtimeSessionId || '').trim();
      if (runtimeSessionId) {
        const workspaceVersion = workspaceRenameVersionRef.current;
        const ensuredSession = await window.electronAPI.cherryChatStream.getSession(runtimeSessionId);
        if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
        const runtimeSession = ensuredSession?.session || null;
        inheritedWorkspacePath = getSessionWorkspacePath(runtimeSession);
        if (inheritedWorkspacePath && activeChatSession?.id) {
          setChatSessions((prev) => prev.map((item) => (
            item.id === activeChatSession.id && item.runtimeSessionId === runtimeSessionId
              && workspaceVersion === workspaceRenameVersionRef.current
              ? {
                ...item,
                runtimeSessionId,
                accessible_paths: Array.isArray(runtimeSession?.accessible_paths) ? runtimeSession.accessible_paths : item.accessible_paths,
                configuration: runtimeSession?.configuration && typeof runtimeSession.configuration === 'object'
                  ? runtimeSession.configuration
                  : item.configuration,
                updatedAt: Date.now()
              }
              : item
          )));
        }
      }
    }

    if (activeChatSession?.id && inheritedWorkspacePath) {
      const sessionId = activeChatSession.id;
      setChatSessionSending(sessionId, false, 'quick-bootstrap');
      setChatSessionInFlight(sessionId, false, 'quick-bootstrap');
      setChatSessionFulfilled(sessionId, false, 'quick-bootstrap');
      setChatWorkspaceStatus(sessionId, workspaceStatusText);
      return {
        session: activeChatSession,
        workspacePath: inheritedWorkspacePath,
        reusedCurrentSession: true
      };
    }

    const session = handleCreateChatSession({ source: 'quick-bootstrap' });
    setChatSessionSending(session.id, false, 'quick-bootstrap');
    setChatSessionInFlight(session.id, false, 'quick-bootstrap');
    setChatSessionFulfilled(session.id, false, 'quick-bootstrap');
    setChatWorkspaceStatus(session.id, AUTO_WORKSPACE_STATUS_TEXT);
    return {
      session,
      workspacePath: '',
      reusedCurrentSession: false
    };
  }, [
    activeChatSession,
    handleCreateChatSession,
    setChatSessionFulfilled,
    setChatSessionInFlight,
    setChatSessionSending,
    setChatSessions,
    setChatWorkspaceStatus
  ]);

  const handleBootstrapChildrensPictureBook = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备儿童绘本技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_CHILDRENS_PICTURE_BOOK_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位儿童绘本技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.dispatchEvent(new window.CustomEvent('childrens-book-skill-created', {
        detail: {
          workspacePath,
          sessionId: session.id
        }
      }));
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将儿童绘本技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建儿童绘本技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapLiveClipping = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备直播切片技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_LIVE_CLIPPING_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位直播切片技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将直播切片技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建直播切片技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapTravelGuide = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备旅游攻略技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_TRAVEL_GUIDE_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位旅游攻略技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将旅游攻略技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建旅游攻略技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapTrendyKoubo = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备网感口播技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_TRENDY_KOUBO_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位网感口播技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将网感口播技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建网感口播技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapSweaterSelling = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备毛衣带货口播技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_SWEATER_SELLING_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位毛衣带货口播技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将毛衣带货口播技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建毛衣带货口播技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapConvenienceStoreTour = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备便利店探店技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_CONVENIENCE_STORE_TOUR_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位便利店探店技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将便利店探店技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建便利店探店技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleBootstrapEducationKnowledge = useCallback(async () => {
    const target = await prepareQuickSkillTargetSession('正在准备教育知识讲解技能...');
    const session = target.session;

    try {
      const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
      const quickSkillDir = resolveQuickSkillDirectory(appInfo, QUICK_EDUCATION_KNOWLEDGE_SKILL_NAME);
      if (!quickSkillDir) {
        throw new Error('定位教育知识讲解技能目录失败');
      }

      const agentSessionId = await ensureAgentSessionForChat(session.id);
      let workspacePath = target.workspacePath;
      if (!workspacePath) {
        const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
        if (!workspaceParentDir) {
          throw new Error('创建新工作空间失败');
        }
        workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
        await window.api.file.mkdir(workspacePath);
        await seedWorkspaceSkeleton(workspacePath);
      }

      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      const configuration = ensuredSession?.session?.configuration && typeof ensuredSession.session.configuration === 'object'
        ? ensuredSession.session.configuration
        : {};
      const updateResult = await window.electronAPI.cherryChatStream.updateSession({
        sessionId: agentSessionId,
        agent_id: DEFAULT_RUNTIME_AGENT_ID,
        accessible_paths: [workspacePath],
        configuration: {
          ...configuration,
          selected_workspace_path: workspacePath
        }
      });
      if (!updateResult?.ok || !updateResult?.session) {
        throw new Error(updateResult?.error || '绑定新工作空间失败');
      }

      const copySkillResult = await window.electronAPI.agentSkills.copyDirectoryToWorkspace({
        directoryPath: quickSkillDir,
        workspace: workspacePath
      });
      if (!copySkillResult?.success) {
        throw new Error(copySkillResult?.error || '复制技能到工作空间失败');
      }

      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
      setChatSessions((prev) =>
        prev.map((item) => (
          item.id === session.id
            ? {
              ...item,
              runtimeSessionId: agentSessionId,
              accessible_paths: [workspacePath],
              configuration: {
                ...(item?.configuration && typeof item.configuration === 'object' ? item.configuration : {}),
                selected_workspace_path: workspacePath
              },
              updatedAt: Date.now()
            }
            : item
        ))
      );
      window.toast?.success?.(
        target.reusedCurrentSession
          ? '已将教育知识讲解技能添加到当前工作空间'
          : '已新建对话和工作空间，并创建教育知识讲解技能'
      );
    } catch (error) {
      window.toast?.error?.(error?.message || '快捷短语执行失败');
    } finally {
      setChatWorkspaceStatus(session.id, '');
    }
  }, [ensureAgentSessionForChat, prepareQuickSkillTargetSession, setChatWorkspaceStatus]);

  const handleSelectChatSession = (sessionId) => {
    setSelectedPane('chat');
    removeChatSessionUnseen(sessionId);
    setActiveChatId(sessionId);
    setChatSessionFulfilled(sessionId, false, 'select-session');
  };

  const deleteChatSessionsByIds = (sessionIds = []) => {
    const normalizedSessionIds = Array.from(new Set(
      (Array.isArray(sessionIds) ? sessionIds : []).map((sessionId) => String(sessionId || '').trim()).filter(Boolean)
    ));
    if (normalizedSessionIds.length === 0) return;

    const sessionIdSet = new Set(normalizedSessionIds);
    const runtimeSessions = normalizedSessionIds.map((sessionId) => {
      const session = chatSessionsRef.current.find((item) => item.id === sessionId);
      return {
        runtimeSessionId: String(session?.runtimeSessionId || '').trim(),
        agentId: String(session?.runtimeAgentId || '').trim()
      };
    }).filter((item) => item.runtimeSessionId);

    normalizedSessionIds.forEach((sessionId) => {
      sendQueue.clear(sessionId);
      for (const [requestId, pending] of chatPendingByRequestIdRef.current) {
        if (pending.chatId === sessionId) queueCompletionRef.current.delete(requestId);
      }
      const timer = chatTitleRevealTimersRef.current.get(sessionId);
      if (timer) {
        clearTimeout(timer);
        chatTitleRevealTimersRef.current.delete(sessionId);
      }
      removeChatHistoryLoading(sessionId);
      removeChatSessionSending(sessionId);
      removeChatSessionInFlight(sessionId);
      removeChatSessionFulfilled(sessionId);
      chatAgentSessionIdByChatIdRef.current.delete(sessionId);
      chatEnsuringAgentSessionByChatIdRef.current.delete(sessionId);
      chatHistoryHydratingRef.current.delete(sessionId);
      chatHistoryHydrateSettledRef.current.delete(sessionId);
      chatWorkspaceMetaHydratingRef.current.delete(sessionId);
      chatWorkspaceHydrationSuppressedRef.current.delete(sessionId);
      chatDeferredSessionChangeHydrateRef.current.delete(sessionId);
    });

    setChatTitleRenamingSessionIds((prev) => prev.filter((id) => !sessionIdSet.has(id)));
    setChatTitleNewlyRenamedSessionIds((prev) => prev.filter((id) => !sessionIdSet.has(id)));
    setChatWorkspaceStatusMap((prev) => {
      const next = { ...prev };
      let changed = false;
    normalizedSessionIds.forEach((sessionId) => {
      sendQueue.clear(sessionId);
      composerDraftCache.clear(sessionId);
      for (const [requestId, pending] of chatPendingByRequestIdRef.current) {
        if (pending.chatId === sessionId) queueCompletionRef.current.delete(requestId);
      }
        if (sessionId in next) {
          delete next[sessionId];
          changed = true;
        }
      });
      return changed ? next : prev;
    });

    runtimeSessions.forEach(({ runtimeSessionId, agentId }) => {
      chatIdByAgentSessionIdRef.current.delete(runtimeSessionId);
      if (canUseAgentRuntime) {
        void window.electronAPI.cherryChatStream.unsubscribe(runtimeSessionId);
        // Delete the backend row too; otherwise startup discovery re-imports it as 新对话.
        if (typeof window.electronAPI.cherryChatStream.deleteSession === 'function') {
          void window.electronAPI.cherryChatStream.deleteSession({
            sessionId: runtimeSessionId,
            ...(agentId ? { agent_id: agentId } : {})
          }).catch((error) => logger.warn('Failed to delete backend chat session', { runtimeSessionId, error }));
        }
      }
    });

    setChatSessions((prev) => {
      const remaining = prev.filter((item) => !sessionIdSet.has(String(item?.id || '').trim()));
      if (remaining.length === 0) {
        const next = createEmptyChatSession({
          model: activeChatSession?.model,
          modelThinkingLevels: activeChatSession?.modelThinkingLevels
        });
        setActiveChatId(next.id);
        return [next];
      }
      if (sessionIdSet.has(String(activeChatId || '').trim())) {
        setActiveChatId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleDeleteChatSession = (sessionId) => {
    deleteChatSessionsByIds([sessionId]);
  };
  deleteChatSessionsByIdsRef.current = deleteChatSessionsByIds;

  const handleRenameWorkspace = async (source, name) => {
    if (isWeChatWorkspace(source)) throw new Error('微信助手专用空间无法重命名');
    const normalizedSource = normalizeLocalPath(source).replace(/\/$/, '');
    const isRelatedPath = (value) => {
      const normalized = normalizeLocalPath(value).replace(/\/$/, '');
      return normalized && (normalized === normalizedSource || normalized.startsWith(`${normalizedSource}/`)
        || normalizedSource.startsWith(`${normalized}/`));
    };
    const hasRunningSession = chatSessionsRef.current.some((session) =>
      (chatSessionSendingMap[session.id] || chatSessionInFlightMap[session.id])
      && [...(session.accessible_paths || []), getSessionWorkspacePath(session)].some(isRelatedPath));
    if (hasRunningSession) {
      throw new Error('请等待该工作空间内运行中的会话结束后重命名');
    }
    if (typeof window.electronAPI?.cherryChatStream?.renameWorkspace !== 'function') {
      throw new Error('当前版本不支持重命名工作空间，请重启或更新应用');
    }
    workspaceRenameVersionRef.current += 1;
    let result;
    try {
      result = await window.electronAPI.cherryChatStream.renameWorkspace({ source, name });
    } finally {
      workspaceRenameVersionRef.current += 1;
    }
    if (!result?.ok) throw new Error(result?.error || '重命名失败');
    const remap = (value) => typeof value === 'string' && (value === source || value.startsWith(`${source}/`))
      ? result.target + value.slice(source.length) : value;
    // Pinned artifacts keep absolute file paths (filePath/videoUrl/imageUrl/audioUrl/cover);
    // without remapping them the artifact panel would point at the vanished old directory.
    const remapArtifactItem = (item) => {
      if (!item || typeof item !== 'object') return item;
      let changed = false;
      const next = { ...item };
      for (const [key, value] of Object.entries(item)) {
        const mapped = remap(value);
        if (mapped !== value) { next[key] = mapped; changed = true; }
      }
      return changed ? next : item;
    };
    const remapArtifacts = (items) => Array.isArray(items) ? items.map(remapArtifactItem) : items;
    setChatSessions((previous) => previous.map((session) => ({
      ...session,
      accessible_paths: session.accessible_paths?.map(remap),
      configuration: { ...session.configuration, selected_workspace_path: remap(session.configuration?.selected_workspace_path) },
      pinnedDrafts: remapArtifacts(session.pinnedDrafts),
      pinnedVideos: remapArtifacts(session.pinnedVideos),
      pinnedImages: remapArtifacts(session.pinnedImages),
      pinnedAudios: remapArtifacts(session.pinnedAudios),
      pinnedDocuments: remapArtifacts(session.pinnedDocuments)
    })));
    const store = readWorkspaceStore();
    writeWorkspaceStore({ ...store, library: store.library.map(remap), recent: store.recent.map(remap),
      accessTimes: Object.fromEntries(Object.entries(store.accessTimes || {}).map(([key, value]) => [remap(key), value])) });
    window.dispatchEvent(new CustomEvent('workspace-renamed', { detail: { source, target: result.target } }));
  };

  const handleDeleteWorkspace = async (workspacePath) => {
    if (isWeChatWorkspace(workspacePath)) {
      window.toast?.warning?.('微信助手专用空间无法删除');
      return;
    }
    const normalizedWorkspacePath = normalizeLocalPath(workspacePath).trim();
    if (!normalizedWorkspacePath) return;

    const activeWorkspacePath = getSessionWorkspacePath(activeChatSession);
    if (normalizeLocalPath(activeWorkspacePath).trim() === normalizedWorkspacePath) {
      window.toast?.warning?.('当前对话正在使用该工作空间，无法删除');
      return;
    }

    const workspaceName = normalizedWorkspacePath.split('/').filter(Boolean).pop() || normalizedWorkspacePath;
    const deleteContent = `将移除该工作空间及其对话记录（保留本地文件夹），确认删除「${workspaceName}」吗？`;
    // Modal.confirm content is static JSX; an uncontrolled checkbox reports through this ref.
    const deleteOptions = { deleteFolder: false };
    const confirmed = window?.modal?.confirm
      ? await new Promise((resolve) => {
          window.modal.confirm({
            title: '确认删除工作空间',
            content: (
              <div>
                <div>{`将移除该工作空间及其对话记录，确认删除「${workspaceName}」吗？`}</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    aria-label="同时删除本地文件夹"
                    defaultChecked={false}
                    onChange={(event) => { deleteOptions.deleteFolder = event.target.checked; }}
                  />
                  <span>同时删除本地文件夹（不可恢复）</span>
                </label>
              </div>
            ),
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

    try {
      if (deleteOptions.deleteFolder) {
        await window.api.file.deleteExternalDir(normalizedWorkspacePath);
      }
      const workspaceStore = readWorkspaceStore();
      writeWorkspaceStore(removeWorkspacePathFromStore(workspaceStore, normalizedWorkspacePath));
      const affectedChatIds = chatSessionsRef.current
        .filter((session) => normalizeLocalPath(getSessionWorkspacePath(session)).trim() === normalizedWorkspacePath)
        .map((session) => String(session?.id || '').trim())
        .filter(Boolean);
      deleteChatSessionsByIds(affectedChatIds);
      window.toast?.success?.('工作空间已删除');
    } catch (error) {
      window.toast?.error?.(error?.message || '删除工作空间失败');
    }
  };

  const handleRenameActiveChatTitle = (nextTitle) => {
    const normalized = String(nextTitle || '').trim() || DEFAULT_CHAT_TITLE;
    if (!activeChatId) return;
    const timer = chatTitleRevealTimersRef.current.get(activeChatId);
    if (timer) {
      clearTimeout(timer);
      chatTitleRevealTimersRef.current.delete(activeChatId);
    }
    setChatTitleRenamingSessionIds((prev) => prev.filter((id) => id !== activeChatId));
    setChatTitleNewlyRenamedSessionIds((prev) => prev.filter((id) => id !== activeChatId));
    setChatSessions((prev) => {
      const updated = prev.map((item) => {
        if (item.id !== activeChatId) return item;
        if ((item.title || '').trim() === normalized) return item;
        return {
          ...item,
          title: normalized,
          titleAutoGenerated: false,
          updatedAt: Date.now(),
        };
      });
      return sortChatSessions(updated);
    });
  };

  const applyImmediateChatTitleFromFirstUserMessage = useCallback((chatId, userMessageText = '') => {
    const id = String(chatId || '').trim();
    const nextTitle = buildImmediateChatTitleFromUserMessage(userMessageText);
    if (!id || !nextTitle) return;

    setChatSessions((prev) => {
      let updated = false;
      const next = prev.map((item) => {
        if (item.id !== id) return item;

        const currentTitle = String(item.title || '').trim();
        const userMessageCount = (Array.isArray(item.messages) ? item.messages : []).filter((message) => (
          message?.role === 'user' && String(message?.content || '').trim()
        )).length;
        const canReplaceCurrentTitle =
          !currentTitle
          || currentTitle === DEFAULT_CHAT_TITLE
          || item.titleAutoGenerated === true;

        if (userMessageCount > 0 || !canReplaceCurrentTitle || currentTitle === nextTitle) {
          return item;
        }

        updated = true;
        return {
          ...item,
          title: nextTitle,
          titleAutoGenerated: true,
          updatedAt: Date.now(),
        };
      });
      return updated ? sortChatSessions(next) : prev;
    });
  }, []);

  const executeReversePromptRequest = async ({ chatId, agentSessionId, requestId, userMessage, assistantMessageId, request, isSubtitle = false, isVideo = false }) => {
    const normalizedRequest = (isVideo ? normalizeVideoUnderstandRequest : isSubtitle ? normalizeSubtitleRecognitionRequest : normalizeReversePromptRequest)(request);
    const blocks = (isVideo ? buildVideoUnderstandBlocks : isSubtitle ? buildSubtitleRecognitionBlocks : buildReversePromptBlocks)({
      assistantMessageId, requestId, request: normalizedRequest, modelId: chatModel,
    });
    updateChatAssistantMessage(chatId, assistantMessageId, { blocks, content: '', error: null, aborted: false });
    chatPendingByRequestIdRef.current.set(requestId, { chatId, agentSessionId, assistantMessageId });
    try {
      const invoke = isSubtitle
        ? window.electronAPI.cherryChatStream.createSubtitleRecognitionRequest
        : window.electronAPI.cherryChatStream.createReversePromptRequest;
      const result = await invoke({
        sessionId: agentSessionId, requestId, createdAt: userMessage.createdAt,
        userMessageId: userMessage.id, assistantMessageId, userContent: userMessage.content,
        model: chatModel, [isVideo ? 'videoUnderstandRequest' : isSubtitle ? 'subtitleRecognitionRequest' : 'reversePromptRequest']: normalizedRequest,
      });
      // Cancellation removes this entry. A late tool response must not overwrite a stopped message.
      if (!chatPendingByRequestIdRef.current.has(requestId)) return;
      if (result?.aborted) {
        finishQueuedRequest(requestId, 'aborted');
        finalizeChatAssistantMessageLocally({ chatId, assistantMessageId }, { aborted: true });
        return;
      }
      if (result?.assistantBlocks) {
        updateChatAssistantMessage(chatId, assistantMessageId, { blocks: result.assistantBlocks });
      }
      if (!result?.ok) throw new Error(result?.error || (isVideo ? '逐帧拉片失败' : isSubtitle ? '字幕识别失败' : '反推提示词失败'));
      updateChatAssistantMessage(chatId, assistantMessageId, {
        content: result.assistantText, blocks: result.assistantBlocks,
        model: chatModelMeta, modelId: chatModel, storeAssistantMessageId: null, error: null,
      });
      chatHistoryHydrateSettledRef.current.delete(`${chatId}:${agentSessionId}`);
      void hydratePersistedChatSessionFromHistory({ chatId, sessionId: agentSessionId, reason: 'reverse-prompt.complete' });
      setChatSessionFulfilled(chatId, true, 'reverse-prompt.complete');
      recordTaskFinished(chatId, 'success', requestId);
      finishQueuedRequest(requestId, 'complete');
    } catch (error) {
      finishQueuedRequest(requestId, String(error?.code || '').toUpperCase() === 'ABORTED' || error?.name === 'AbortError' ? 'aborted' : 'error');
      if (chatPendingByRequestIdRef.current.has(requestId)) {
        finalizeChatAssistantMessageLocally({ chatId, assistantMessageId }, { error: normalizeChatError(error) });
      }
    } finally {
      if (chatPendingByRequestIdRef.current.has(requestId)) {
        chatPendingByRequestIdRef.current.delete(requestId);
        setChatSessionSending(chatId, false, 'reverse-prompt.complete');
        setChatSessionInFlight(chatId, false, 'reverse-prompt.complete');
        setChatSending(false);
      }
    }
  };

  const handleSendChatMessage = async (inputText, options = {}) => {
    // Defer only before any upload, optimistic message or session mutation.
    if (sendQueue.storageWaiting && options.onQueueComplete) {
      options.onQueueComplete('storage-waiting');
      return;
    }
    const requestModel = options.queueModel || chatModel;
    let text = String(inputText || '').trim();
    const videoUnderstandRequest = options?.videoUnderstandRequest
      ? normalizeVideoUnderstandRequest(options.videoUnderstandRequest) : null;
    const subtitleStoryboardRequest = options?.subtitleStoryboardRequest && typeof options.subtitleStoryboardRequest === 'object'
      ? { ...options.subtitleStoryboardRequest } : null;
    const subtitleRecognitionRequest = options?.subtitleRecognitionRequest
      ? normalizeSubtitleRecognitionRequest(options.subtitleRecognitionRequest) : null;
    const reversePromptRequest = options?.reversePromptRequest
      ? { ...options.reversePromptRequest }
      : null;
    const draftRequest = options?.draftRequest && typeof options.draftRequest === 'object'
      ? { ...options.draftRequest }
      : null;
    const draftModifyRequest = options?.draftModifyRequest && typeof options.draftModifyRequest === 'object'
      ? { ...options.draftModifyRequest }
      : null;
    const textAddRequest = options?.textAddRequest && typeof options.textAddRequest === 'object'
      ? { ...options.textAddRequest }
      : null;
    const presetAddRequest = options?.presetAddRequest && typeof options.presetAddRequest === 'object'
      ? { ...options.presetAddRequest }
      : null;
    const audioAddRequest = options?.audioAddRequest && typeof options.audioAddRequest === 'object'
      ? { ...options.audioAddRequest }
      : null;
    const imageAddRequest = options?.imageAddRequest && typeof options.imageAddRequest === 'object'
      ? { ...options.imageAddRequest }
      : null;
    const speechRequest = options?.speechRequest && typeof options.speechRequest === 'object'
      ? { ...options.speechRequest }
      : null;
    const voiceConversionRequest = options?.voiceConversionRequest && typeof options.voiceConversionRequest === 'object'
      ? { ...options.voiceConversionRequest }
      : null;
    const aiVideoRequest = options?.aiVideoRequest && typeof options.aiVideoRequest === 'object'
      ? { ...options.aiVideoRequest }
      : null;
    const imageGenerateRequest = options?.imageGenerateRequest && typeof options.imageGenerateRequest === 'object'
      ? { ...options.imageGenerateRequest }
      : null;
    const digitalHumanRequest = options?.digitalHumanRequest && typeof options.digitalHumanRequest === 'object'
      ? { ...options.digitalHumanRequest }
      : null;
    const draftExportRequest = options?.draftExportRequest && typeof options.draftExportRequest === 'object'
      ? { ...options.draftExportRequest }
      : null;
    const draftDownloadRequest = options?.draftDownloadRequest && typeof options.draftDownloadRequest === 'object'
      ? { ...options.draftDownloadRequest }
      : null;
    const draftInspectRequest = options?.draftInspectRequest && typeof options.draftInspectRequest === 'object'
      ? { ...options.draftInspectRequest }
      : null;
    const images = Array.isArray(options?.images)
      ? options.images.filter((item) => (
        item
        && typeof item === 'object'
        && typeof item.data === 'string'
        && typeof item.media_type === 'string'
      ))
      : [];
    let imageAttachmentPreviews = Array.isArray(options?.imageAttachmentPreviews)
      ? options.imageAttachmentPreviews.filter((item) => (
        item
        && typeof item === 'object'
        && typeof item.name === 'string'
        && typeof item.fileType === 'string'
        && (
          typeof item.url === 'string'
          || typeof item.previewUrl === 'string'
          || typeof item.thumbnailUrl === 'string'
        )
      ))
      : [];
    const pendingLocalAttachments = Array.isArray(options?.pendingLocalAttachments)
      ? options.pendingLocalAttachments.filter((item) => (
        item
        && typeof item === 'object'
        && typeof item.uid === 'string'
        && typeof item.name === 'string'
        && item.file
        && typeof item.file.arrayBuffer === 'function'
      ))
      : [];
    // Reject invalid queued requests before creating optimistic messages or starting session work.
    let seedAudioRequest = null;
    if (options.seedAudioRequest != null) {
      try {
        seedAudioRequest = normalizeSeedAudioSubmissionRequestPayload(options.seedAudioRequest, text);
        if (!seedAudioRequest) throw new Error('Invalid parameter: a Seed Audio request with text_prompt is required');
      } catch (error) {
        options.onQueueComplete?.('error');
        window.toast?.error?.(error.message);
        return false;
      }
    }
    if (!text) return;

    let targetSessionId = options.queueSessionId || activeChatId;
    if (!targetSessionId) {
      const recoveredSession = recoverTimedOutChatBeforeAutoCreate({ source: 'send-without-active-chat' });
      if (recoveredSession?.id) {
        targetSessionId = recoveredSession.id;
      } else {
        const created = handleCreateChatSession({ source: 'send-without-active-chat' });
        targetSessionId = created.id;
      }
    }
    options.onQueueSession?.(targetSessionId);
    if ([...chatPendingByRequestIdRef.current.values()].some((pending) => pending.chatId === targetSessionId) || isChatSessionSending(targetSessionId)) {
      options.onQueueComplete?.('error');
      return;
    }

    const existingSession = chatSessionsRef.current.find((item) => item.id === targetSessionId);
    const existingUserMessageCount = (Array.isArray(existingSession?.messages) ? existingSession.messages : []).filter((message) => (
      message?.role === 'user' && String(message?.content || '').trim()
    )).length;
    const shouldRequestTitleFromFirstUserMessage = existingUserMessageCount === 0;
    const requestId = createRequestId();
    queueCompletionRef.current.set(requestId, { done: options.onQueueComplete, chatId: targetSessionId });

    applyImmediateChatTitleFromFirstUserMessage(targetSessionId, text);

    // 工具面板请求自带任务态与错误气泡，失败后按原有流程展示，不把内容退回输入框。
    const isToolPanelRequest = Boolean(
      reversePromptRequest || subtitleRecognitionRequest || videoUnderstandRequest
      || digitalHumanRequest || voiceConversionRequest || seedAudioRequest || aiVideoRequest
      || imageGenerateRequest || draftRequest || draftModifyRequest || textAddRequest
      || presetAddRequest || audioAddRequest || imageAddRequest || speechRequest
      || draftExportRequest || draftDownloadRequest
    );
    // 只有失败会话仍是当前展示的会话，输入框才 mounted，退回草稿才安全。
    const canRestoreToComposer = typeof options.onSendUndelivered === 'function'
      && targetSessionId === activeChatIdRef.current;

    if (!canUseAgentRuntime) {
      recordTaskFinished(targetSessionId, 'error', requestId);
      finishQueuedRequest(requestId, 'error');
      if (!isToolPanelRequest && canRestoreToComposer) {
        // 运行时不可用同样意味着请求没有被接受：内容退回输入框，由渲染层提示网络错误。
        logger.error('Chat send failed: agent runtime unavailable');
        options.onSendUndelivered();
        return;
      }
      const normalizedError = normalizeChatError(new Error('agent runtime unavailable'));
      const assistantMessageId = createMessageId();
      const userMessage = {
        id: createMessageId(),
        role: 'user',
        content: text,
        imageAttachments: imageAttachmentPreviews,
        ...(options?.skillTemplateSource ? { skillTemplateSource: { ...options.skillTemplateSource } } : {}),
        ...(reversePromptRequest ? { reversePromptRequest: { ...reversePromptRequest, requestId } } : {}),
        ...(videoUnderstandRequest ? { videoUnderstandRequest: { ...videoUnderstandRequest, requestId } } : {}),
        ...(subtitleRecognitionRequest ? { subtitleRecognitionRequest: { ...subtitleRecognitionRequest, requestId } } : {}),
        ...(subtitleStoryboardRequest ? { subtitleStoryboardRequest: { ...subtitleStoryboardRequest, requestId } } : {}),
        ...(draftRequest ? { draftRequest: normalizeDraftRequestPayload(draftRequest) } : {}),
        ...(draftModifyRequest ? { draftModifyRequest: normalizeDraftModifyRequestPayload(draftModifyRequest) } : {}),
        ...(textAddRequest ? { textAddRequest: normalizeTextAddRequestPayload(textAddRequest, text) } : {}),
        ...(presetAddRequest ? { presetAddRequest: normalizePresetAddRequestPayload(presetAddRequest) } : {}),
        ...(audioAddRequest ? { audioAddRequest: normalizeAudioAddRequestPayload(audioAddRequest) } : {}),
        ...(imageAddRequest ? { imageAddRequest: normalizeImageAddRequestPayload(imageAddRequest) } : {}),
        ...(speechRequest ? { speechRequest: normalizeSpeechRequestPayload(speechRequest, text) } : {}),
        ...(seedAudioRequest ? { seedAudioRequest } : {}),
        ...(voiceConversionRequest ? { voiceConversionRequest: normalizeVoiceConversionRequestPayload(voiceConversionRequest) } : {}),
        ...(aiVideoRequest ? { aiVideoRequest: normalizeAiVideoRequestPayload(aiVideoRequest, text) } : {}),
        ...(imageGenerateRequest ? { imageGenerateRequest: normalizeImageGenerateRequestPayload(imageGenerateRequest, text) } : {}),
        ...(digitalHumanRequest ? { digitalHumanRequest: normalizeDigitalHumanRequestPayload(digitalHumanRequest, text) } : {}),
        ...(draftExportRequest ? { draftExportRequest: normalizeDraftExportRequestPayload(draftExportRequest) } : {}),
        ...(draftDownloadRequest ? { draftDownloadRequest: normalizeDraftDownloadRequestPayload(draftDownloadRequest) } : {}),
        ...(draftInspectRequest ? { draftInspectRequest: normalizeDraftInspectRequestPayload(draftInspectRequest, requestId) } : {}),
        createdAt: Date.now(),
      };
      const assistantMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        blocks: [],
        createdAt: Date.now(),
        model: chatModelMeta,
        modelId: requestModel,
        storeAssistantMessageId: null,
        retryStatusText: '',
        error: normalizedError,
      };
      setChatSessions((prev) => {
        const updated = prev.map((item) => {
          if (item.id !== targetSessionId) return item;
          return {
            ...item,
            updatedAt: Date.now(),
            lastUserMessageAt: userMessage.createdAt,
            messages: [...item.messages, userMessage, assistantMessage],
          };
        });
        return sortChatSessions(updated);
      });
      if (shouldRequestTitleFromFirstUserMessage) {
        void triggerAutoRenameSessionTitle(targetSessionId, {
          messagesOverride: [userMessage],
          modelOverride: requestModel,
          requireFirstUserMessageOnly: true
        });
      }
      return;
    }

    const assistantMessageId = createMessageId();
    let userMessage = null;
    let requestAccepted = false;
    try {
      setChatSessionSending(targetSessionId, true, 'send-start');
      setChatSessionInFlight(targetSessionId, true, 'send-start');
      setChatSessionFulfilled(targetSessionId, false, 'send-start');
      setChatSending(true);
      userMessage = {
        id: createMessageId(),
        role: 'user',
        content: text,
        imageAttachments: imageAttachmentPreviews,
        ...(options?.skillTemplateSource ? { skillTemplateSource: { ...options.skillTemplateSource } } : {}),
        ...(reversePromptRequest ? { reversePromptRequest: { ...reversePromptRequest, requestId } } : {}),
        ...(videoUnderstandRequest ? { videoUnderstandRequest: { ...videoUnderstandRequest, requestId } } : {}),
        ...(subtitleRecognitionRequest ? { subtitleRecognitionRequest: { ...subtitleRecognitionRequest, requestId } } : {}),
        ...(subtitleStoryboardRequest ? { subtitleStoryboardRequest: { ...subtitleStoryboardRequest, requestId } } : {}),
        ...(draftRequest ? { draftRequest: normalizeDraftRequestPayload(draftRequest) } : {}),
        ...(draftModifyRequest ? { draftModifyRequest: normalizeDraftModifyRequestPayload(draftModifyRequest) } : {}),
        ...(textAddRequest ? { textAddRequest: normalizeTextAddRequestPayload(textAddRequest, text) } : {}),
        ...(presetAddRequest ? { presetAddRequest: normalizePresetAddRequestPayload(presetAddRequest) } : {}),
        ...(audioAddRequest ? { audioAddRequest: normalizeAudioAddRequestPayload(audioAddRequest) } : {}),
        ...(imageAddRequest ? { imageAddRequest: normalizeImageAddRequestPayload(imageAddRequest) } : {}),
        ...(speechRequest ? { speechRequest: normalizeSpeechRequestPayload(speechRequest, text) } : {}),
        ...(seedAudioRequest ? { seedAudioRequest } : {}),
        ...(voiceConversionRequest ? { voiceConversionRequest: normalizeVoiceConversionRequestPayload(voiceConversionRequest) } : {}),
        ...(aiVideoRequest ? { aiVideoRequest: normalizeAiVideoRequestPayload(aiVideoRequest, text) } : {}),
        ...(imageGenerateRequest ? { imageGenerateRequest: normalizeImageGenerateRequestPayload(imageGenerateRequest, text) } : {}),
        ...(digitalHumanRequest ? { digitalHumanRequest: normalizeDigitalHumanRequestPayload(digitalHumanRequest, text) } : {}),
        ...(draftExportRequest ? { draftExportRequest: normalizeDraftExportRequestPayload(draftExportRequest) } : {}),
        ...(draftDownloadRequest ? { draftDownloadRequest: normalizeDraftDownloadRequestPayload(draftDownloadRequest) } : {}),
        ...(draftInspectRequest ? { draftInspectRequest: normalizeDraftInspectRequestPayload(draftInspectRequest, requestId) } : {}),
        createdAt: Date.now(),
      };
      const assistantMessage = {
        id: assistantMessageId,
        role: 'assistant',
        content: '',
        blocks: [],
        createdAt: Date.now(),
        model: chatModelMeta,
        modelId: requestModel,
        storeAssistantMessageId: null,
        retryStatusText: '',
      };
      setChatSessions((prev) => {
        const updated = prev.map((item) => {
          if (item.id !== targetSessionId) return item;
          return {
            ...item,
            updatedAt: Date.now(),
            lastUserMessageAt: userMessage.createdAt,
            messages: [...item.messages, userMessage, assistantMessage],
          };
        });
        return sortChatSessions(updated);
      });
      if (shouldRequestTitleFromFirstUserMessage) {
        void triggerAutoRenameSessionTitle(targetSessionId, {
          messagesOverride: [userMessage],
          modelOverride: requestModel,
          requireFirstUserMessageOnly: true
        });
      }

      const agentSessionId = await ensureAgentSessionForChat(targetSessionId);
      if (reversePromptRequest || subtitleRecognitionRequest) {
        await executeReversePromptRequest({
          chatId: targetSessionId, agentSessionId, requestId, userMessage, assistantMessageId,
          request: subtitleRecognitionRequest || reversePromptRequest, isSubtitle: Boolean(subtitleRecognitionRequest),
        });
        return;
      }
      const workspaceVersion = workspaceRenameVersionRef.current;
      const ensuredSession = await window.electronAPI.cherryChatStream.getSession(agentSessionId);
      if (workspaceVersion !== workspaceRenameVersionRef.current) throw new Error('工作空间信息已变更，请重试');
      let runtimeSession = ensuredSession?.session || null;
      if (!getSessionWorkspacePath(runtimeSession)) {
        setChatWorkspaceStatus(targetSessionId, AUTO_WORKSPACE_STATUS_TEXT);
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: AUTO_WORKSPACE_STATUS_TEXT
        });
        try {
          const appInfo = typeof window?.api?.getAppInfo === 'function' ? await window.api.getAppInfo() : null;
          const workspaceParentDir = resolveDefaultWorkspaceParentDir(appInfo, DEFAULT_RUNTIME_AGENT_ID);
          if (!workspaceParentDir) {
            throw new Error('创建默认工作空间失败');
          }
          const workspacePath = joinLocalPath(workspaceParentDir, await buildAutoWorkspaceName(workspaceParentDir));
          await window.api.file.mkdir(workspacePath);
          await seedWorkspaceSkeleton(workspacePath);

          const configuration = runtimeSession?.configuration && typeof runtimeSession.configuration === 'object'
            ? runtimeSession.configuration
            : {};
          const updateResult = await window.electronAPI.cherryChatStream.updateSession({
            sessionId: agentSessionId,
            agent_id: DEFAULT_RUNTIME_AGENT_ID,
            accessible_paths: [workspacePath],
            configuration: {
              ...configuration,
              selected_workspace_path: workspacePath
            }
          });
          if (!updateResult?.ok || !updateResult?.session) {
            throw new Error(updateResult?.error || '创建默认工作空间失败');
          }

          const workspaceStore = readWorkspaceStore();
          writeWorkspaceStore(markWorkspaceVisited(workspaceStore, workspacePath));
          runtimeSession = updateResult.session;
        } finally {
          setChatWorkspaceStatus(targetSessionId, '');
        }
      }

      let persistedPendingAttachmentEntries = [];
      if (pendingLocalAttachments.length > 0) {
        const persistedPendingAttachments = await persistPendingChatLocalAttachments({
          workspacePath: getSessionWorkspacePath(runtimeSession),
          imageAttachmentPreviews,
          pendingLocalAttachments,
        });
        persistedPendingAttachmentEntries = Array.isArray(persistedPendingAttachments.persistedEntries)
          ? persistedPendingAttachments.persistedEntries
          : [];
        imageAttachmentPreviews = persistedPendingAttachments.imageAttachmentPreviews;
        text = persistedPendingAttachments.replaceContentPlaceholders(text);
        updateChatMessage(targetSessionId, userMessage.id, {
          content: text,
          imageAttachments: imageAttachmentPreviews,
        });
      }

      syncLegacyUserMessageToRendererStore({
        topicId: `home-chat-${targetSessionId}`,
        assistantId: DEFAULT_RUNTIME_AGENT_ID,
        userMessage,
        images,
      });

      if (videoUnderstandRequest) {
        const request = {
          ...videoUnderstandRequest,
          videoUrls: videoUnderstandRequest.videoUrls.map((source) => {
            if (!source.startsWith('local-attachment:')) return source;
            const uid = source.slice('local-attachment:'.length);
            const entry = persistedPendingAttachmentEntries.find((item) => item.uid === uid);
            if (!entry) throw new Error('本地视频未能保存，请重新添加');
            return entry.sourcePath;
          }),
        };
        updateChatMessage(targetSessionId, userMessage.id, { videoUnderstandRequest: { ...request, requestId } });
        await executeReversePromptRequest({
          chatId: targetSessionId, agentSessionId, requestId,
          userMessage: { ...userMessage, content: text }, assistantMessageId, request, isVideo: true,
        });
        return;
      }

      if (digitalHumanRequest) {
        const requestWithLocalFiles = resolveDigitalHumanRequestLocalAttachmentUrls(
          digitalHumanRequest,
          persistedPendingAttachmentEntries
        );
        const resolvedDigitalHumanRequest = normalizeDigitalHumanRequestPayload(requestWithLocalFiles, text);
        if (!resolvedDigitalHumanRequest) {
          throw new Error('digital human request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          digitalHumanRequest: resolvedDigitalHumanRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildDigitalHumanRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            digitalHumanRequest: resolvedDigitalHumanRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directDigitalHumanResult = await window.electronAPI.cherryChatStream.createDigitalHumanRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          digitalHumanRequest: resolvedDigitalHumanRequest,
        });
        if (!directDigitalHumanResult?.ok) {
          throw new Error(directDigitalHumanResult?.error || 'digital human request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directDigitalHumanResult?.assistantText || '').trim(),
          blocks: Array.isArray(directDigitalHumanResult?.assistantBlocks) ? directDigitalHumanResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'digital-human-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'digital-human-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'digital-human-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'digital-human-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (voiceConversionRequest) {
        const voiceConversionRequestWithLocalFiles = resolveVoiceConversionRequestLocalAttachmentUrls(
          voiceConversionRequest,
          persistedPendingAttachmentEntries
        );
        const resolvedVoiceConversionRequest = normalizeVoiceConversionRequestPayload(voiceConversionRequestWithLocalFiles);
        if (!resolvedVoiceConversionRequest || !String(resolvedVoiceConversionRequest.voice_id || '').trim()) {
          throw new Error('voice conversion request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          voiceConversionRequest: resolvedVoiceConversionRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildVoiceConversionRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            voiceConversionRequest: resolvedVoiceConversionRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directVoiceConversionResult = await window.electronAPI.cherryChatStream.createVoiceConversionRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          voiceConversionRequest: resolvedVoiceConversionRequest,
        });
        if (!directVoiceConversionResult?.ok) {
          throw new Error(directVoiceConversionResult?.error || 'voice conversion request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directVoiceConversionResult?.assistantText || '').trim(),
          blocks: Array.isArray(directVoiceConversionResult?.assistantBlocks) ? directVoiceConversionResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'voice-conversion-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'voice-conversion-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'voice-conversion-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'voice-conversion-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (seedAudioRequest) {
        const resolvedSeedAudioRequest = resolveSeedAudioPendingReferences(seedAudioRequest, persistedPendingAttachmentEntries);
        updateChatMessage(targetSessionId, userMessage.id, {
          seedAudioRequest: resolvedSeedAudioRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildSeedAudioRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            seedAudioRequest: resolvedSeedAudioRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directSeedAudioResult = await window.electronAPI.cherryChatStream.createSeedAudioRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          seedAudioRequest: resolvedSeedAudioRequest,
        });
        if (!directSeedAudioResult?.ok) {
          throw new Error(directSeedAudioResult?.error || 'seed audio request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directSeedAudioResult?.assistantText || '').trim(),
          blocks: Array.isArray(directSeedAudioResult?.assistantBlocks) ? directSeedAudioResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'seed-audio-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'seed-audio-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'seed-audio-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'seed-audio-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (aiVideoRequest) {
        const aiVideoRequestWithLocalFiles = resolveAiVideoRequestLocalAttachmentUrls(
          aiVideoRequest,
          persistedPendingAttachmentEntries
        );
        const resolvedAiVideoRequest = normalizeAiVideoRequestPayload(aiVideoRequestWithLocalFiles, text);
        if (!resolvedAiVideoRequest || !Array.isArray(resolvedAiVideoRequest.content) || resolvedAiVideoRequest.content.length === 0) {
          throw new Error('ai video request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          aiVideoRequest: resolvedAiVideoRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildAiVideoRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            aiVideoRequest: resolvedAiVideoRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directAiVideoResult = await window.electronAPI.cherryChatStream.createAiVideoRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          aiVideoRequest: resolvedAiVideoRequest,
        });
        if (!directAiVideoResult?.ok) {
          throw new Error(directAiVideoResult?.error || 'ai video request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directAiVideoResult?.assistantText || '').trim(),
          blocks: Array.isArray(directAiVideoResult?.assistantBlocks) ? directAiVideoResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'ai-video-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'ai-video-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'ai-video-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'ai-video-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (imageGenerateRequest) {
        const imageGenerateRequestWithLocalFiles = resolveImageGenerateRequestLocalAttachmentUrls(
          imageGenerateRequest,
          persistedPendingAttachmentEntries
        );
        const resolvedImageGenerateRequest = normalizeImageGenerateRequestPayload(imageGenerateRequestWithLocalFiles, text);
        if (!resolvedImageGenerateRequest || !String(resolvedImageGenerateRequest.prompt || '').trim()) {
          throw new Error('image generate request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          imageGenerateRequest: resolvedImageGenerateRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildImageGenerateRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            imageGenerateRequest: resolvedImageGenerateRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directImageGenerateResult = await window.electronAPI.cherryChatStream.createImageGenerateRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          imageGenerateRequest: resolvedImageGenerateRequest,
        });
        if (!directImageGenerateResult?.ok) {
          throw new Error(directImageGenerateResult?.error || 'image generate request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directImageGenerateResult?.assistantText || '').trim(),
          blocks: Array.isArray(directImageGenerateResult?.assistantBlocks) ? directImageGenerateResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'image-generate-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'image-generate-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'image-generate-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'image-generate-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (draftRequest) {
        const { width, height } = parseDraftResolutionDimensions(draftRequest?.resolution);
        const resolvedDraftRequest = {
          action: 'create',
          width,
          height,
          name: String(draftRequest?.name || '').trim(),
          cover: resolveDraftRequestCover(imageAttachmentPreviews),
        };
        updateChatMessage(targetSessionId, userMessage.id, {
          draftRequest: resolvedDraftRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildDraftRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            draftRequest: resolvedDraftRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directDraftResult = await window.electronAPI.cherryChatStream.createDraftRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          draftRequest: resolvedDraftRequest,
        });
        if (!directDraftResult?.ok) {
          throw new Error(directDraftResult?.error || 'draft request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directDraftResult?.assistantText || '').trim(),
          blocks: Array.isArray(directDraftResult?.assistantBlocks) ? directDraftResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'draft-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'draft-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'draft-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'draft-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (draftModifyRequest) {
        const resolvedDraftModifyRequest = normalizeDraftModifyRequestPayload(draftModifyRequest, resolveDraftRequestCover(imageAttachmentPreviews));
        if (!resolvedDraftModifyRequest || !String(resolvedDraftModifyRequest.draftId || '').trim()) {
          throw new Error('draft modify request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          draftModifyRequest: resolvedDraftModifyRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildDraftModifyRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            draftModifyRequest: resolvedDraftModifyRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directDraftModifyResult = await window.electronAPI.cherryChatStream.createDraftModifyRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          draftModifyRequest: resolvedDraftModifyRequest,
        });
        if (!directDraftModifyResult?.ok) {
          throw new Error(directDraftModifyResult?.error || 'draft modify request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directDraftModifyResult?.assistantText || '').trim(),
          blocks: Array.isArray(directDraftModifyResult?.assistantBlocks) ? directDraftModifyResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'draft-modify-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'draft-modify-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'draft-modify-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'draft-modify-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (textAddRequest) {
        const resolvedTextAddRequest = normalizeTextAddRequestPayload(textAddRequest, text);
        if (!resolvedTextAddRequest || !String(resolvedTextAddRequest.draft_id || '').trim() || !String(resolvedTextAddRequest.text || '').trim()) {
          throw new Error('text add request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          textAddRequest: resolvedTextAddRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildTextAddRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            textAddRequest: resolvedTextAddRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directTextAddResult = await window.electronAPI.cherryChatStream.createTextAddRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          textAddRequest: resolvedTextAddRequest,
        });
        if (!directTextAddResult?.ok) {
          throw new Error(directTextAddResult?.error || 'text add request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directTextAddResult?.assistantText || '').trim(),
          blocks: Array.isArray(directTextAddResult?.assistantBlocks) ? directTextAddResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'text-add-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'text-add-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'text-add-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'text-add-request.complete');
        const succeeded = directTextAddResult.toolResponse?.success === true;
        recordTaskFinished(targetSessionId, succeeded ? 'success' : 'error', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, succeeded ? 'complete' : 'error');
        return;
      }

      if (presetAddRequest) {
        const resolvedPresetAddRequest = normalizePresetAddRequestPayload(presetAddRequest);
        if (!resolvedPresetAddRequest || !String(resolvedPresetAddRequest.draft_id || '').trim() || !String(resolvedPresetAddRequest.preset_id || '').trim()) {
          throw new Error('preset add request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          presetAddRequest: resolvedPresetAddRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildPresetAddRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            presetAddRequest: resolvedPresetAddRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directPresetAddResult = await window.electronAPI.cherryChatStream.createPresetAddRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          presetAddRequest: resolvedPresetAddRequest,
        });
        if (!directPresetAddResult?.ok) {
          throw new Error(directPresetAddResult?.error || 'preset add request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directPresetAddResult?.assistantText || '').trim(),
          blocks: Array.isArray(directPresetAddResult?.assistantBlocks) ? directPresetAddResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'preset-add-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'preset-add-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'preset-add-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'preset-add-request.complete');
        const succeeded = directPresetAddResult.toolResponse?.success === true;
        recordTaskFinished(targetSessionId, succeeded ? 'success' : 'error', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, succeeded ? 'complete' : 'error');
        return;
      }

      if (audioAddRequest) {
        const resolvedAudioAddRequest = normalizeAudioAddRequestPayload(audioAddRequest);
        const hasAudioSource = Boolean(String(resolvedAudioAddRequest?.audio_url || resolvedAudioAddRequest?.music_id || '').trim());
        if (!resolvedAudioAddRequest || !String(resolvedAudioAddRequest.draft_id || '').trim() || !hasAudioSource) {
          throw new Error('audio add request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          audioAddRequest: resolvedAudioAddRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildAudioAddRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            audioAddRequest: resolvedAudioAddRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directAudioAddResult = await window.electronAPI.cherryChatStream.createAudioAddRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          audioAddRequest: resolvedAudioAddRequest,
        });
        if (!directAudioAddResult?.ok) {
          throw new Error(directAudioAddResult?.error || 'audio add request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directAudioAddResult?.assistantText || '').trim(),
          blocks: Array.isArray(directAudioAddResult?.assistantBlocks) ? directAudioAddResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'audio-add-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'audio-add-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'audio-add-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'audio-add-request.complete');
        const succeeded = directAudioAddResult.toolResponse?.success === true;
        recordTaskFinished(targetSessionId, succeeded ? 'success' : 'error', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, succeeded ? 'complete' : 'error');
        return;
      }

      if (imageAddRequest) {
        const resolvedImageAddRequest = normalizeImageAddRequestPayload(imageAddRequest);
        if (!resolvedImageAddRequest || !String(resolvedImageAddRequest.draft_id || '').trim() || !String(resolvedImageAddRequest.image_url || '').trim()) {
          throw new Error('image add request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          imageAddRequest: resolvedImageAddRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildImageAddRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            imageAddRequest: resolvedImageAddRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directImageAddResult = await window.electronAPI.cherryChatStream.createImageAddRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          imageAddRequest: resolvedImageAddRequest,
        });
        if (!directImageAddResult?.ok) {
          throw new Error(directImageAddResult?.error || 'image add request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directImageAddResult?.assistantText || '').trim(),
          blocks: Array.isArray(directImageAddResult?.assistantBlocks) ? directImageAddResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'image-add-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'image-add-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'image-add-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'image-add-request.complete');
        const succeeded = directImageAddResult.toolResponse?.success === true;
        recordTaskFinished(targetSessionId, succeeded ? 'success' : 'error', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, succeeded ? 'complete' : 'error');
        return;
      }

      if (speechRequest) {
        const resolvedSpeechRequest = normalizeSpeechRequestPayload(speechRequest, text);
        if (!resolvedSpeechRequest || !String(resolvedSpeechRequest.text || '').trim()) {
          throw new Error('speech request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          speechRequest: resolvedSpeechRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildSpeechRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            speechRequest: resolvedSpeechRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directSpeechResult = await window.electronAPI.cherryChatStream.createSpeechRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          speechRequest: resolvedSpeechRequest,
        });
        if (!directSpeechResult?.ok) {
          throw new Error(directSpeechResult?.error || 'speech request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directSpeechResult?.assistantText || '').trim(),
          blocks: Array.isArray(directSpeechResult?.assistantBlocks) ? directSpeechResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'speech-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'speech-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'speech-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'speech-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (draftExportRequest) {
        const resolvedDraftExportRequest = normalizeDraftExportRequestPayload(draftExportRequest);
        if (!resolvedDraftExportRequest || !Array.isArray(resolvedDraftExportRequest.drafts) || resolvedDraftExportRequest.drafts.length === 0) {
          throw new Error('draft export request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          draftExportRequest: resolvedDraftExportRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildDraftExportRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            draftExportRequest: resolvedDraftExportRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directDraftExportResult = await window.electronAPI.cherryChatStream.createDraftExportRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          draftExportRequest: resolvedDraftExportRequest,
        });
        if (!directDraftExportResult?.ok) {
          throw new Error(directDraftExportResult?.error || 'draft export request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directDraftExportResult?.assistantText || '').trim(),
          blocks: Array.isArray(directDraftExportResult?.assistantBlocks) ? directDraftExportResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'draft-export-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'draft-export-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'draft-export-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'draft-export-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      if (draftDownloadRequest) {
        const resolvedDraftDownloadRequest = normalizeDraftDownloadRequestPayload(draftDownloadRequest);
        if (!resolvedDraftDownloadRequest || !Array.isArray(resolvedDraftDownloadRequest.drafts) || resolvedDraftDownloadRequest.drafts.length === 0) {
          throw new Error('draft download request failed');
        }
        updateChatMessage(targetSessionId, userMessage.id, {
          draftDownloadRequest: resolvedDraftDownloadRequest
        });
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          blocks: buildDraftDownloadRequestProcessingBlocks({
            assistantMessageId,
            requestId,
            draftDownloadRequest: resolvedDraftDownloadRequest,
            modelId: requestModel,
          }),
          content: '',
          error: null,
        });
        const directDraftDownloadResult = await window.electronAPI.cherryChatStream.createDraftDownloadRequest({
          sessionId: agentSessionId,
          requestId,
          createdAt: userMessage.createdAt,
          userMessageId: userMessage.id,
          assistantMessageId,
          userContent: text,
          model: requestModel,
          draftDownloadRequest: resolvedDraftDownloadRequest,
        });
        if (!directDraftDownloadResult?.ok) {
          throw new Error(directDraftDownloadResult?.error || 'draft download request failed');
        }

        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          content: String(directDraftDownloadResult?.assistantText || '').trim(),
          blocks: Array.isArray(directDraftDownloadResult?.assistantBlocks) ? directDraftDownloadResult.assistantBlocks : [],
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          error: null,
          updatedAt: Date.now(),
        });
        chatHistoryHydrateSettledRef.current.delete(`${targetSessionId}:${agentSessionId}`);
        void hydratePersistedChatSessionFromHistory({
          chatId: targetSessionId,
          sessionId: agentSessionId,
          reason: 'draft-download-request.complete'
        });
        setChatSessionSending(targetSessionId, false, 'draft-download-request.complete');
        setChatSessionInFlight(targetSessionId, false, 'draft-download-request.complete');
        setChatSessionFulfilled(targetSessionId, true, 'draft-download-request.complete');
        recordTaskFinished(targetSessionId, 'success', requestId);
        setChatSending(false);
        finishQueuedRequest(requestId, 'complete');
        return;
      }

      const streamController = setupChannelStream(
        appStore.dispatch,
        appStore.getState,
        `home-chat-${targetSessionId}`,
        DEFAULT_RUNTIME_AGENT_ID,
        requestModel,
        userMessage.id
      );
      updateChatAssistantMessage(targetSessionId, assistantMessageId, {
        storeAssistantMessageId: streamController.assistantMessageId
      });
      chatPendingByRequestIdRef.current.set(requestId, {
        chatId: targetSessionId,
        agentSessionId,
        assistantMessageId,
        storeAssistantMessageId: streamController.assistantMessageId,
        streamController,
        hasReceivedVisibleText: false
      });
      const result = await window.electronAPI.cherryChatStream.createMessage({
        sessionId: agentSessionId,
        content: text,
        createdAt: userMessage.createdAt,
        requestId,
        model: requestModel,
        // This is the submit-time snapshot, never the current model preference.
        ...(typeof options.thinkingLevel === 'string' ? { thinkingLevel: options.thinkingLevel } : {}),
        images,
        ...(options?.skillTemplateSource ? { skillTemplateSource: options.skillTemplateSource } : {}),
        ...(subtitleStoryboardRequest ? { subtitleStoryboardRequest: { ...subtitleStoryboardRequest, requestId } } : {}),
        ...(draftInspectRequest ? { draftInspectRequest: normalizeDraftInspectRequestPayload(draftInspectRequest, requestId) } : {})
      });
      if (!result?.ok) {
        throw Object.assign(new Error(result?.error || 'agent createMessage failed'), { code: result?.code });
      }
      requestAccepted = true;
    } catch (error) {
      const normalizedError = normalizeChatError(error);
      const isAborted = String(error?.code || '').toUpperCase() === 'ABORTED' || error?.name === 'AbortError';
      finishQueuedRequest(requestId, isAborted ? 'aborted' : 'error');
      logger.error('Chat send failed', normalizedError?.detail || error?.message || String(error));
      chatPendingByRequestIdRef.current.delete(requestId);
      setChatWorkspaceStatus(targetSessionId, '');
      setChatSessionSending(targetSessionId, false, 'send-catch');
      setChatSessionInFlight(targetSessionId, false, 'send-catch');
      recordTaskFinished(targetSessionId, isAborted ? 'cancelled' : 'error', requestId);
      if (!requestAccepted && !isToolPanelRequest && !isAborted && canRestoreToComposer) {
        // 请求没被模型接受：撤回本轮乐观消息，把草稿退回输入框，由渲染层提示网络错误。
        const rollbackIds = new Set([assistantMessageId, userMessage?.id].filter(Boolean));
        setChatSessions((prev) => prev.map((item) => (
          item.id !== targetSessionId
            ? item
            : { ...item, messages: item.messages.filter((message) => !rollbackIds.has(message?.id)) }
        )));
        options.onSendUndelivered();
        setChatSending(false);
        return;
      }
      if (!userMessage) {
        const failedUserMessage = {
          id: createMessageId(),
          role: 'user',
          content: text,
          imageAttachments: imageAttachmentPreviews,
          createdAt: Date.now(),
        };
        const failedAssistantMessage = {
          id: assistantMessageId,
          role: 'assistant',
          content: '',
          blocks: [],
          createdAt: Date.now(),
          model: chatModelMeta,
          modelId: requestModel,
          storeAssistantMessageId: null,
          retryStatusText: '',
          error: normalizedError,
        };
        setChatSessions((prev) => {
          const updated = prev.map((item) => {
            if (item.id !== targetSessionId) return item;
            return {
              ...item,
              updatedAt: Date.now(),
              lastUserMessageAt: failedUserMessage.createdAt,
              messages: [...item.messages, failedUserMessage, failedAssistantMessage],
            };
          });
          return sortChatSessions(updated);
        });
      } else {
        const draftMutation = draftRequest || draftModifyRequest || textAddRequest || presetAddRequest || audioAddRequest || imageAddRequest;
        updateChatAssistantMessage(targetSessionId, assistantMessageId, {
          ...(draftMutation ? { blocks: [] } : {}),
          error: normalizedError,
        });
      }
      setChatSending(false);
    }
  };

  const handleStopChatMessage = () => {
    if (canUseAgentRuntime) {
      const pendingEntries = [...chatPendingByRequestIdRef.current.entries()];
      const active = pendingEntries.find(([, item]) => item.chatId === activeChatId);
      if (active && active[1]?.agentSessionId) {
          recordTaskFinished(active[1].chatId, 'cancelled', active[0]);
          finalizeChatAssistantMessageLocally({
            chatId: active[1].chatId,
            assistantMessageId: active[1].assistantMessageId,
            storeAssistantMessageId: active[1].storeAssistantMessageId
          }, {
            error: null,
            aborted: true
          });
        void Promise.resolve(window.electronAPI.cherryChatStream.abort(active[1].agentSessionId)).catch((error) => {
          // Abort failure does not prove termination. Keep the request occupied
          // until its own terminal event so a fresh submission cannot overlap it.
          logger.error('Chat abort failed', error);
        });
        return;
      }
    }
  };

  const handleCopyAssistantMessage = async (message) => {
    const text = String(message?.content || '').trim();
    if (!text) {
      throw new Error('empty message');
    }
    await navigator.clipboard.writeText(text);
  };

  const handleOpenChatWebPreview = useCallback((preview) => {
    const normalizedKey = String(preview?.key || '').trim();
    const normalizedUrl = String(preview?.url || '').trim();
    if (!normalizedKey || !normalizedUrl) return;

    if (chatWebPreview?.key) {
      setChatWebPreviewDismissedKey(String(chatWebPreview.key));
    }
    setManualChatWebPreview(preview);
  }, [chatWebPreview]);

  const handleCloseChatWebPreview = useCallback(() => {
    if (manualChatWebPreview) {
      setManualChatWebPreview(null);
      return;
    }

    const previewKey = String(chatWebPreview?.key || '').trim();
    if (previewKey) {
      setChatWebPreviewDismissedKey(previewKey);
    }
    setChatWebPreview(null);
  }, [chatWebPreview?.key, manualChatWebPreview]);

  const handleRetryAssistantMessage = async (message) => {
    if (!activeChatId || !canUseAgentRuntime || isChatSessionSending(activeChatId)) return;
    const chatId = activeChatId;
    if (chatRetryPendingRef.current.has(chatId)) return;
    const session = chatSessionsRef.current.find((item) => item.id === chatId);
    if (!session) return;
    chatRetryPendingRef.current.add(chatId);
    try {
      await sendChatRetry(session.messages, message?.id, handleSendChatMessage);
    } finally {
      chatRetryPendingRef.current.delete(chatId);
    }
  };

  // 订阅当前下载任务的文件列表，映射为 DownloadList 所需的 project
  useEffect(() => {
    const unsubscribe = DownloadController.subscribeFileList(({ draft_id, draft_name, jobId, status, progress, message, fileList }) => {
      const active = Array.isArray(fileList) ? fileList.filter(f => f.status !== 'completed') : [];
      const totalDownloaded = active.reduce((sum, f) => sum + (Number(f.downloaded) || 0), 0);
      const totalTotal = active.reduce((sum, f) => sum + (Number(f.total) || 0), 0);
      const overallProgress = totalTotal > 0 ? Math.round((totalDownloaded / totalTotal) * 100) : Math.round(progress || 0);
      const normalizedStatus = status || 'downloading';
      const overallStatusText = message || (normalizedStatus === 'paused' ? '已暂停' : `已下载 ${overallProgress}%`);
      setDownloadProject({
        draftId: draft_id || '',
        draftName: draft_name || draft_id || '',
        jobId: jobId || null,
        status: normalizedStatus,
        overallProgress,
        overallStatusText,
        downloadFiles: active,
      });
    });
    return () => { typeof unsubscribe === 'function' && unsubscribe(); };
  }, []);

  // 新增：订阅进度，当当前任务结束（current 为空）时清空右侧项目
  useEffect(() => {
    const unsubscribe = DownloadController.subscribeProgress((snapshot) => {
      if (!snapshot?.current) {
        setDownloadProject(null);
      }
    });
    return () => { typeof unsubscribe === 'function' && unsubscribe(); };
  }, []);

  const getCompletedItemKey = (item, idx) => item?.jobId ?? item?.createdAt ?? item?.completedAt ?? `${item?.draft_id}-${idx}`;

  useEffect(() => {
    if (!selectedCompletedKey) return;

    const unsubscribe = DownloadController.subscribeProgress((snapshot) => {
      const nextCompleted = Array.isArray(snapshot?.completed) ? snapshot.completed : [];
      const matched = nextCompleted.find((item, idx) => getCompletedItemKey(item, idx) === selectedCompletedKey);
      setSelectedCompleted(matched || null);
      if (!matched) {
        setSelectedCompletedKey(null);
      }
    });

    return () => { typeof unsubscribe === 'function' && unsubscribe(); };
  }, [selectedCompletedKey]);

  // 构建“已完成”记录为 DownloadList 的 project（仅失败项需要列表）
  const buildProjectFromCompleted = (item) => {
    if (!item) return { draftName: '', overallProgress: 0, overallStatusText: '', downloadFiles: [], errorMessage: '' };
    const isSuccess = item.status === 'success';
    const list = isSuccess
      ? []
      : (Array.isArray(item.flatList)
          ? item.flatList
          : (Array.isArray(item.fileList) ? item.fileList.filter(f => f.status === 'failed') : []));
    const totalDownloaded = list.reduce((sum, f) => sum + (Number(f.downloaded) || 0), 0);
    const totalTotal = list.reduce((sum, f) => sum + (Number(f.total) || 0), 0);
    const overallProgress = isSuccess ? 100 : (totalTotal > 0 ? Math.round((totalDownloaded / totalTotal) * 100) : 0);
    const errorMessage = isSuccess ? '' : (mapDownloadErrorMessage(item.message) || '下载失败');
    return {
      draftId: item.draft_id || '',
      draftName: item.draft_name || item.draft_id || '',
      jobId: item.jobId || null,
      status: item.status || (isSuccess ? 'success' : 'failed'),
      overallProgress,
      overallStatusText: isSuccess ? '下载完成' : '下载失败',
      errorMessage,
      downloadFiles: list,
    };
  };

  let rightPanel = null;
  if (selectedPane === 'download') {
      if (downloadDualView === 'completed') {
          if (selectedCompleted) {
              if (selectedCompleted.status === 'success') {
                  rightPanel = <DraftDownloadSuccessPreview draft={selectedCompleted} />;
              } else {
                  rightPanel = <DownloadList project={buildProjectFromCompleted(selectedCompleted)} />;
              }
          }
      }
  }

  const handleToggleChatHistory = () => {
    if (chatHistoryAnimTimerRef.current) {
      clearTimeout(chatHistoryAnimTimerRef.current);
    }
    setChatHistoryAnimated(true);
    setChatHistoryVisible((v) => !v);
    chatHistoryAnimTimerRef.current = setTimeout(() => {
      setChatHistoryAnimated(false);
      chatHistoryAnimTimerRef.current = null;
    }, 320);
  };

  useEffect(() => {
    return () => {
      if (chatHistoryAnimTimerRef.current) {
        clearTimeout(chatHistoryAnimTimerRef.current);
      }
      chatTitleRevealTimersRef.current.forEach((timer) => {
        clearTimeout(timer);
      });
      chatTitleRevealTimersRef.current.clear();
    };
  }, [canUseAgentRuntime]);

  return (
    <div className="home-container" style={{ WebkitAppRegion: 'no-drag' }}>
        <WeChatConnectDialog open={weChatConnectOpen} onClose={() => setWeChatConnectOpen(false)}
          onConnected={() => {
            setWeChatConnectOpen(false);
            void handleCreateChatSession({ source: 'wechat-connect', workspacePath: weChatWorkspacePath });
          }} />
        <DailyCheckin onClaimed={refreshRechargeBalance} />
        <div className="home-header">
            <div className="header-avatar-wrapper">
              <img
                src={avatarSrc}
                alt="avatar"
                className="header-avatar"
                style={headerMembership.isActive ? { borderColor: MEMBER_COLOR } : undefined}
              />
              {headerMembership.isActive && (
                <img src={VipIcon} alt="vip" className="header-vip-badge" />
              )}
            </div>
            <span
              className="header-username"
              style={headerMembership.isActive ? { color: MEMBER_COLOR } : undefined}>
              {userName}
            </span>
            <span className="header-welcome">
              今天你创作了{todayCount != null ? todayCount : '…'}条视频
            </span>
        </div>
      {/* 主体三栏 */}
      <div
        className="home-content"
        ref={homeContentRef}
        style={previewLayoutWidth == null ? undefined : { width: previewLayoutWidth, right: 'auto' }}>
          <div className="left-pane column">
              <DPane
                selected={selectedPane}
                onSelect={setSelectedPane}
                downloadItemRef={beginnerGuideDownloadPaneRef}
                settingsItemRef={beginnerGuideSettingsPaneRef}
                credits={formatCreditsCount(creditsBalance)}
                creditsLoading={creditsLoading}
                onRefreshCredits={handleCreditsButtonClick}
              />
          </div>
          <div
            className={`center-pane column ${
            isChatPane ? 'center-pane--chat' : ''
          } ${
            isSkillPane ? 'center-pane--skill-hidden' : ''
          } ${
            isChatPane && chatHistoryAnimated ? 'center-pane--animate' : ''
          } ${
            isChatPane && !chatHistoryVisible ? 'center-pane--collapsed' : ''
            }`}
          >
            {selectedPane === 'draft' && (
              <DraftList
                onRefreshTodayCount={refreshTodayCount}
                onSelectDraft={setSelectedDraft}
                onSelectionChange={setSelectedDrafts}
                selectedId={selectedDraft?.draft_id}
                refreshToken={draftListRefreshToken}
              />
            )}
            {selectedPane === 'download' && (
              <DownloadDualList
                onViewChange={(v) => {
                    const prev = downloadDualView;
                    setDownloadDualView(v);
                    if (v === 'completed' && prev !== 'completed') {
                      setSelectedCompleted(null);
                      setSelectedCompletedKey(null);
                    }
                }}
                selectedCompletedKey={selectedCompletedKey}
                onSelectCompletedItem={(item, idx) => {
                  setSelectedCompleted(item);
                  setSelectedCompletedKey(getCompletedItemKey(item, idx));
                }}
              />
            )}
            {selectedPane === 'preset' && (
              <PresetList onSelect={setSelectedPreset} />
            )}
            {isChatPane && (
              <ChatHistoryList
                sessions={chatSessionsWithStatus}
                weChatWorkspacePath={weChatWorkspacePath}
                activeSessionId={activeChatId}
                onCreateSession={handleCreateChatSession}
                onSelectSession={handleSelectChatSession}
                onDeleteSession={handleDeleteChatSession}
                onDeleteWorkspace={handleDeleteWorkspace}
                onRenameWorkspace={handleRenameWorkspace}
                onCreateWorkspace={() => window.dispatchEvent(new CustomEvent('workspace-create-requested'))}
                visible={chatHistoryVisible}
              />
            )}
          </div>
          <div
            className={`right-pane column ${
            isChatPane ? 'right-pane--chat' : ''
          } ${
            isSkillPane ? 'right-pane--skill' : ''
          } ${
            isChatPane && !chatHistoryVisible ? 'right-pane--chat-collapsed' : ''
            }`}
          >
            {selectedPane === 'draft' && (selectedDraft || selectedDrafts.length > 0) ? (
              <DraftPreview
                draft={selectedDraft}
                drafts={selectedDrafts}
                onDeleteDraft={handleDraftDeleted}
                onRenameDraft={handleDraftRenamed}
              />
            ) : null}
            {selectedPane === 'preset' ? (
              <Preset preset={selectedPreset} />
            ) : null}
            {/* 下载中视图：显示当前下载详情 */}
            {selectedPane === 'download' && downloadDualView === 'downloading' ? (
              <DownloadList project={downloadProject || { draftName: '', overallProgress: 0, overallStatusText: '', downloadFiles: [] }} />
            ) : null}
            {isSkillPane ? (
              <SkillStorePage
                onGoChat={handleSkillGoChat}
                onEditSkill={handleSkillEdit}
                onCreateSkill={handleCreateSkillFromStore}
              />
            ) : null}
            {isChatPane ? (
              <div className="home-chat-panel">
              <Chat
                session={activeChatSession}
                agentId={activeChatSession?.runtimeAgentId || DEFAULT_RUNTIME_AGENT_ID}
                runtimeSessionId={activeChatSession?.runtimeSessionId || ''}
                sessionFulfilled={activeChatSessionCompleted}
                input={chatDraftInput}
                setInput={setChatDraftInput}
                onSendMessage={handleSendChatMessage}
                onStopSending={handleStopChatMessage}
                onCopyAssistantMessage={handleCopyAssistantMessage}
                onRetryAssistantMessage={handleRetryAssistantMessage}
                sending={activeChatMessagePaneSending || (!activeChatId && chatSending)}
                historyLoading={activeChatHistoryLoading}
                sessionSending={activeChatSending}
                model={chatModel}
                modelOptions={chatModelOptions}
                modelProviders={chatModelProviders}
                modelThinkingLevels={modelThinkingLevels}
                onModelThinkingLevelChange={onModelThinkingLevelChange}
                modelListLoading={chatModelListLoading && !customChatModels.models.some((item) => `${item.id}:${item.modelId}` === chatModel)}
                onOpenModelSettings={() => {
                  const { ipcRenderer } = window.require('electron');
                  ipcRenderer.send('open-settings-window', { tab: 'models' });
                }}
                onModelChange={selectChatModel}
                historyVisible={chatHistoryVisible}
                onToggleHistory={handleToggleChatHistory}
                onCreateSession={handleCreateChatSession}
                onEnsureRuntimeSession={() => activeChatId ? ensureAgentSessionForChat(activeChatId) : Promise.resolve('')}
                workspaceStatus={activeChatWorkspaceStatus}
                sessionTitle={activeChatSession?.title || DEFAULT_CHAT_TITLE}
                sessionTitleRenaming={
                  Boolean(activeChatId) && chatTitleRenamingSessionIds.includes(activeChatId)
                }
                sessionTitleNewlyRenamed={
                  Boolean(activeChatId) && chatTitleNewlyRenamedSessionIds.includes(activeChatId)
                }
                onRenameSessionTitle={handleRenameActiveChatTitle}
                userName={userName}
                userAvatar={avatarSrc}
                webPreview={activeChatWebPreview}
                previewWindowReady={previewWindowReady}
                onCloseWebPreview={handleCloseChatWebPreview}
                onOpenWebPreview={handleOpenChatWebPreview}
                onInlinePreviewVisibilityChange={handleInlinePreviewVisibilityChange}
                onQuickPromptAction={(action) => {
                  if (action === 'bootstrap-childrens-picture-book') {
                    return handleBootstrapChildrensPictureBook();
                  }
                  if (action === 'bootstrap-trendy-koubo') {
                    return handleBootstrapTrendyKoubo();
                  }
                  if (action === 'bootstrap-live-clipping') {
                    return handleBootstrapLiveClipping();
                  }
                  if (action === 'bootstrap-travel-guide') {
                    return handleBootstrapTravelGuide();
                  }
                  if (action === 'bootstrap-sweater-selling') {
                    return handleBootstrapSweaterSelling();
                  }
                  if (action === 'bootstrap-convenience-store-tour') {
                    return handleBootstrapConvenienceStoreTour();
                  }
                  if (action === 'bootstrap-education-knowledge') {
                    return handleBootstrapEducationKnowledge();
                  }
                  return Promise.resolve();
                }}
                onRefreshCredits={refreshRechargeBalance}
                onOpenSkillStore={handleOpenSkillStore}
                beginnerGuideDownloadPaneRef={beginnerGuideDownloadPaneRef}
                beginnerGuideSettingsPaneRef={beginnerGuideSettingsPaneRef}
              />
              </div>
            ) : null}
            {/* 已完成视图：仅在选中具体项后展示右侧内容 */}
            {rightPanel}
          </div>
      </div>
    </div>
  );
};

export default HomePage;
