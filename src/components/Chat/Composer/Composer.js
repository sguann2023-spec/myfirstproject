import AttachmentUploadCards from './AttachmentUploadCards';
import useAttachmentPrompt from './useAttachmentPrompt';
import useUploadCardVisibility from './useUploadCardVisibility';
import { getConversationPlaceholder } from './conversationPlaceholder';
import { buildAttachmentPurposeGroups, buildPurposeAttachmentReferences, normalizeAttachmentPurpose } from './attachmentPurpose';
import { createDirectoryUpload, isDirectoryUpload, isLocalDirectory } from './directoryAttachment';
import ThinkingLevelSlider from './ThinkingLevelSlider';
import { thinkingSendOptions } from './thinkingLevels';
import { useAgent } from '@renderer/hooks/agents/useAgent';
import { CloseOutlined } from '@ant-design/icons';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { mergeRestoredQueueOptions, restoreQueueComposerDraft, sendQueue } from '../sendQueue';
import { buildTextStyleRanges } from '../../../shared/textTypography';
import { buildTextEffectParams } from '../../../shared/textEffects';
import { buildTextPlacementParams } from '../../../shared/textPlacement';
import { buildDigitalHumanRequestTextPrompt } from '../../../shared/digitalHumanRequest';
import { toMediaSrc } from '../../../shared/mediaSrc.js';
import { mergeAttributes, Node } from '@tiptap/core';
import Mention from '@tiptap/extension-mention';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { StarterKit } from '@tiptap/starter-kit';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import { Button, Empty, Popover, Select, Tooltip, Upload as AntUpload, message } from 'antd';
import { ArrowUp, Check, ChevronLeft, ChevronRight, CirclePause, File, FileAudio, FileVideo, Flame, Folder, FolderOpen, Loader2, Plus, Upload as UploadIcon } from 'lucide-react';
import './Composer.css';
import { ProviderLogo } from '../../ProviderLogo.jsx';
import { getVideoGenerationCapabilities } from '../../../api/chat';
import { getProjectPricing } from '../../../api/pricing';
import { getTtsSpeechPrice } from '../../../api/tts';
import { trackEvent } from '../../../shared/analytics';
import SkillTemplateIcon from '../../../../public/skill-template.svg';
import Point2Icon from '../../../../public/point2.svg';
import ChatModelsTipIcon from '../../../../public/chat_models_tip.svg';
import { getCurrentChannelBrandConfig } from '../../../../channel-branding/runtime';
import {
  getDefaultAiWritePresetId,
  getAiWriteFields,
  getAiWritePresetById,
} from './AiWriteToolDetail/presetOptions';
import AiWriteToolDetail from './AiWriteToolDetail/index';
import RevertPrompt, { REVERT_PROMPT_HINT, getRevertPromptSendState } from '../../RevertPrompt/index';
import PartSplitToolDetail from '../../PartSplitToolDetail/index';
import { ChatTaskContext } from '../ChatShell/ChatTaskContext';
import ToolArea from './ToolArea/index';
import composerDraftCache from './composerDraftCache';
import TemplatePickerDialog from '../../../page/TemplateEditPage/TemplatePickerDialog';
import DigitalHumanToolDetail from './DigitalHumanToolDetail/index';
import ImagePanToolDetail from './ImagePanToolDetail/index';
import LocalFilePreviewList from './LocalFilePreviewList/index';
import FileReferenceImagePreview, { isReferenceImage, ReferenceImage } from './FileReferenceImagePreview';
import { usePresetReferences } from './usePresetReferences';
import { filterTreeNodesByQuery, replaceLazyTreeChildren, scheduleReferenceRoots, loadLocalReferenceTree } from './referenceTree';
import {
  collectVisibleTreeFiles,
  createLocalReferenceFile,
  getBaseName,
  getFileExtension,
  guessFileTypeFromName,
  normalizePath,
  resolveListedEntryPath,
  tryGetNativeFilePath
} from './referenceFiles';
import { ReferencePanelContent } from './ReferenceCategoryPanel';
import { PresetReference } from './PresetReference';
import { PresetText } from './presetText';
import { getReferencePanelPosition } from './referencePanelPosition';
import { useReferenceCatalog } from './referenceCatalog';
import {
  SKILL_EXAMPLE_APPLY_EVENT,
  SKILL_EXAMPLE_RESET_EVENT,
  buildSkillExampleGroupSlotId,
  clearPendingSkillExample,
  consumePendingSkillExample,
  formatSkillExampleCountHint,
  formatSkillExampleDuration,
  formatSkillExampleEstimatedUsage,
  getSkillExampleUploadAccept,
  buildSkillExamplePrompt,
  buildSkillMentionHighlightRegex,
  getSkillExampleValidationError,
  probeSkillExampleMedia,
  resolveSkillExampleModel,
  resolveSkillExampleThinkingLevel
} from './skillExample';
import VideoToolDetail from './VideoToolDetail/index';
import VideoDetailTool from '../../VideoDetailTool/index';
import ImageAddDetailTool, {
  buildImageAddRequestParams,
  buildImageAddSettingsPrompt,
  DEFAULT_IMAGE_ADD_SETTINGS,
  getImageAddToolSendState
} from '../../ImageAddDetailTool/index';
import { VIDEO_UNDERSTAND_HINT, buildVideoUnderstandRequest, getVideoUnderstandSendState } from '../../../shared/videoUnderstand';
import VoiceSquareToolDetail, { getInitialSelectedVoiceLibraryItem } from './VoiceSquareToolDetail/index';
import VoiceLib, { useVoiceLib } from './VoiceLib/index';
import TTSToolDetail from '../../TTSToolDetail/index';
import DraftToolDetail, { getDraftToolSendState } from '../../DraftToolDetail/index';
import DraftDownloadToolDetail, { getDraftDownloadToolSendState } from '../../DraftDownloadToolDetail/index';
import DraftInspectToolDetail, { getDraftInspectToolSendState } from '../../DraftInspectToolDetail/index';
import DraftModifyToolDetail, { getDraftModifyToolSendState } from '../../DraftModifyToolDetail/index';
import RecognizationSubtitleToolDetail, {
  buildRecognizationSubtitlePrompt,
  buildSubtitleRecognitionRequest,
  DEFAULT_SUBTITLE_SETTINGS,
  getRecognizationSubtitleToolSendState,
} from '../../RecognizationSubtitleToolDetail/index';
import TextAddDetail, {
  buildTextAddSettingsPrompt,
  DEFAULT_TEXT_ADD_SETTINGS,
  getTextAddToolSendState
} from '../../TextAddDetail/index';
import PresetAddDetail, {
  buildPresetAddRequestParams,
  buildPresetAddSettingsPrompt,
  DEFAULT_PRESET_ADD_SETTINGS,
  getPresetAddToolSendState
} from '../../PresetAddDetail/index';
import AudioAddToolDetail, {
  buildAudioAddRequestParams,
  buildAudioAddSettingsPrompt,
  DEFAULT_AUDIO_ADD_SETTINGS,
  getAudioAddToolSendState
} from '../../AudioAddToolDetail/index';
import MusicGenerateToolDetail, {
  MUSIC_GENERATE_PRICE_QUERY,
  buildMusicGeneratePriceState,
  buildMusicGenerateRequestParams,
  getMusicGenerateToolSendState
} from '../../MusicGenerateToolDetail/index';
import VoiceConversationTool, {
  buildVoiceConversionRequestParams,
  getVoiceConversionToolSendState,
  VOICE_CONVERSION_SOURCE_SLOT_ID,
  VOICE_CONVERSION_VOICE_SLOT_ID,
} from '../../VoiceConversationTool/index';
import { normalizeMemberProvider } from '../../../constants/member';
import {
  MUSIC_IMAGE_ACCEPT, buildMusicReferences, getMusicReferenceRules,
  getMusicReferenceKind, getMusicReferenceCounts, getMusicReferenceError,
} from '../../../shared/musicGenerateReferences';
import { normalizeSeedAudioSubmissionRequestPayload } from '../../../shared/seedAudioRequest';

const MUSIC_REFERENCE_RULES = getMusicReferenceRules();

const { shell } = window.require('electron');

const CHAT_MODEL_ANALYTICS_EVENTS = new Map([
  ['claude-opus-5-5', { exposure: 'claude_opus_5_5_expore', click: 'claude_opus_5_5_click' }],
  ['claude-haiku-5-5', { exposure: 'claude_haiku_5_5_expore', click: 'claude_haiku_5_5_click' }],
  ['gpt-6.1-sol', { exposure: 'gpt_6_1_sol_expore', click: 'gpt_6_1_sol_click' }],
  ['gpt-6-luna', { exposure: 'gpt_6_luna_expore', click: 'gpt_6_luna_click' }],
  ['deepseek-v4.1-flash', { exposure: 'deepseek_v4_1_flash_expore', click: 'deepseek_v4_1_flash_click' }],
  ['qwen3.8-flash', { exposure: 'qwen_3_8_flash_expore', click: 'qwen_3_8_flash_click' }],
  ['gemini-3.8-flash', { exposure: 'gemini_3_8_flash_expore', click: 'gemini_3_8_flash_click' }],
  ['gemini-4-argon', { exposure: 'gemini_4_argon_expore', click: 'gemini_4_argon_click' }],
]);
const MAX_UPLOAD_COUNT = 100;
const SKILL_MENTION_CLOSE_DELAY = 120;
const MENTION_PANEL_DEFAULT_WIDTH = 180;
const MENTION_PANEL_EDGE_OFFSET = 4;
const MODEL_HOVER_CARD_WIDTH = 240;
const MODEL_HOVER_CARD_GAP = 20;
// 内置供应商（流光剪辑）在供应商切换菜单中的品牌标识。
const OFFICIAL_PROVIDER_LOGO = getCurrentChannelBrandConfig().runtimeAssets.aboutLogo;
const MODEL_HOVER_CARD_VIEWPORT_MARGIN = 8;
const TOOL_BAR_SCROLL_STEP = 220;
const TOOL_BAR_MIN_RIGHT_GAP = 32;
const TOOL_BAR_NAV_VISIBILITY_THRESHOLD = 24;
const AI_WRITE_TOOL_PREFIX = 'ai-write:';
const VOICE_CONVERSION_AUDIO_PROJECT_ID = '99';
const VOICE_CONVERSION_VIDEO_PROJECT_ID = '100';
const getWorkspaceConfig = (session) => {
  const config = session?.configuration && typeof session.configuration === 'object'
    ? session.configuration
    : {};
  const lockedPath = normalizePath(config?.selected_workspace_path || session?.accessible_paths?.[0] || '');
  const recentPaths = Array.isArray(config?.recent_workspace_paths)
    ? config.recent_workspace_paths.map((item) => normalizePath(item)).filter(Boolean)
    : [];
  return { lockedPath, recentPaths };
};

const escapeRegExp = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const getSkillStableId = (skill) => String(
  skill?.id || skill?.folderName || skill?.filename || skill?.name || ''
).trim();
const getSkillMentionLabel = (skill) => String(
  skill?.name || skill?.folderName || skill?.filename || skill?.id || ''
).trim();
const getMentionText = (attrs = {}) => `@${attrs.label || attrs.id || ''}`;
const getFileReferenceText = (attrs = {}) => {
  const sourcePath = String(attrs?.sourcePath || '').trim();
  if (sourcePath) return sourcePath;
  return `#${attrs.name || '文件'}`;
};
const toDisplayFileUrl = (value = '') => {
  const normalized = normalizePath(value).trim();
  if (!normalized) return '';
  if (/^(data:|https?:\/\/|file:\/\/)/i.test(normalized)) return normalized;
  const pathname = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return encodeURI(`file://${pathname}`);
};
const getFileDisplayName = (file = {}) => file.name || '文件';
const isBlobLike = (value) => (
  Boolean(value)
  && typeof value === 'object'
  && typeof value.size === 'number'
  && typeof value.type === 'string'
  && typeof value.slice === 'function'
);
const isFileLike = (value) => (
  isBlobLike(value)
  && typeof value.name === 'string'
);
const DIGITAL_HUMAN_VIDEO_SLOT_ID = 'digital-human-video';
const DIGITAL_HUMAN_SELECTED_VOICE_ID_SLOT_ID = 'digital-human-selected-voice-id';
const VOICE_SQUARE_SELECTED_VOICE_ID_SLOT_ID = 'voice-square-selected-voice-id';
const VOICE_SQUARE_TEXT_MAX_LENGTH = 1500;
const VOICE_SQUARE_TEXT_TEMPLATES = [
  {
    label: '吵架',
    content: '那你另请高明啊，你找我干嘛！我告诉你，你也不是什么好东西！',
  },
  {
    label: '暧昧悄悄话',
    content: '当然可以啦，你知道吗，我真的很喜欢你的声音。你说话的时候，声音特别温柔，特别好听，每次听到你的声音，我都觉得心里暖暖的，特别舒服。',
  },
  {
    label: '四川话',
    content: '四川话涵盖的词汇、句子很多呢，以下举一些例子：“你吃饭没有”用四川话说就是“你吃莽莽没得”（“莽莽”常指饭） 。 “什么”常说“啥子”。 “没关系”是“莫得事”。 “很好”可以说“好得很”或者“巴适得板”。你想知道四川话里具体哪个词或者哪句话怎么说呀？',
  },
  {
    label: '北京话',
    content: '嘿哟，您可算来了！我这儿眼巴巴等着您好久啦，咱北京人儿就讲究个实在，就盼着跟您唠唠嗑儿呢！',
  },
  {
    label: '回答上下文',
    content: '北京…因为我来，这是第二次，上一次是在一…八年还是什么时候来过一次但是时间很短也没有时间去，真正的去游历，所以北京对我来说…只是…还存在一种想象之中啊，嗯没有太多的，直观的体验。',
  },
];
const DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_NODE = 'digitalHumanScriptPlaceholder';
const DIGITAL_HUMAN_MOTION_PLACEHOLDER_NODE = 'digitalHumanMotionPlaceholder';
const AI_WRITE_FIELD_PLACEHOLDER_NODE = 'aiWriteFieldPlaceholder';
const DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_TEXT = '请输入文案';
const AI_WRITE_FIELD_PLACEHOLDER_TEXT = '请输入';
const DIGITAL_HUMAN_MODE_STORAGE_KEY = 'chat-panel:digital-human-mode';
const IMAGE_PAN_MODEL_STORAGE_KEY = 'chat-panel:image-pan-model';
const IMAGE_PAN_RESOLUTION_STORAGE_KEY = 'chat-panel:image-pan-resolution';
const DRAFT_RESOLUTION_STORAGE_KEY = 'chat-panel:draft-resolution';
const VIDEO_MODEL_STORAGE_KEY = 'chat-panel:video-model';
const VIDEO_GENERATION_MODE_STORAGE_KEY = 'chat-panel:video-generation-mode';
const VIDEO_RESOLUTION_STORAGE_KEY = 'chat-panel:video-resolution';
const VIDEO_DURATION_STORAGE_KEY = 'chat-panel:video-duration';
const VIDEO_GENERATE_AUDIO_STORAGE_KEY = 'chat-panel:video-generate-audio';
const VIDEO_SEEDANCE_OFFLINE_STORAGE_KEY = 'chat-panel:video-seedance-offline';
const VIDEO_SUPER_RESOLVE_STORAGE_KEY = 'chat-panel:video-super-resolve';
const DEFAULT_DIGITAL_HUMAN_MODE = 'seedance-avatar';
const DIGITAL_HUMAN_IMAGE_DRIVE_MODES = new Set(['jimeng-avatar', 'seedance-avatar']);
const DIGITAL_HUMAN_OPTION_VALUES = new Set(['seedance-avatar', 'jimeng-avatar', 'lips']);
const DEFAULT_IMAGE_PAN_MODEL = 'seedream-4.5';
const DEFAULT_IMAGE_PAN_RESOLUTION = '1440x2560';
const DEFAULT_DRAFT_RESOLUTION = '1920x1080';
const DEFAULT_VIDEO_MODEL = 'seedance-2.0';
const DEFAULT_VIDEO_GENERATION_MODE = 'text_to_video';
const DEFAULT_VIDEO_RESOLUTION = '720x1280';
const DEFAULT_VIDEO_DURATION = 5;
const DEFAULT_VIDEO_GENERATE_AUDIO = true;
const DEFAULT_VIDEO_SEEDANCE_OFFLINE = false;
const DEFAULT_VIDEO_SUPER_RESOLVE = false;
const VIDEO_GENERATION_MODE_VALUES = new Set(['text_to_video', 'first_frame', 'first_last_frame', 'reference']);
const VIDEO_GENERATION_MODE_LABELS = {
  text_to_video: '文生视频',
  first_frame: '首帧生成',
  first_last_frame: '首尾帧',
  reference: '参考生成',
};
const IMAGE_PAN_UPLOAD_MAX_COUNT = 10;
const IMAGE_PAN_PLACEHOLDER_CONFIG = [
  { key: 'image_pan', label: '图片', kind: 'image' },
];
const DRAFT_UPLOAD_MAX_COUNT = 1;
const DRAFT_PLACEHOLDER_CONFIG = [
  { key: 'draft_cover', label: '封面', kind: 'image' },
];
const DRAFT_MODIFY_PLACEHOLDER_CONFIG = [
  { key: 'draft_cover', label: '新封面', kind: 'image' },
];
const MUSIC_GENERATE_PLACEHOLDER_CONFIG = [
  { key: 'music_reference_image', label: '参考图片', kind: 'image' },
  { key: 'music_reference_audio', label: '参考音频', kind: 'audio' },
  { key: 'music_reference_voice_id', label: '音色ID', kind: 'voice' },
];
const VOICE_CONVERSION_UPLOAD_MAX_COUNT = 2;
const VOICE_CONVERSION_PLACEHOLDER_CONFIG = [
  { key: VOICE_CONVERSION_SOURCE_SLOT_ID, label: '音频/视频', kind: 'media' },
  { key: VOICE_CONVERSION_VOICE_SLOT_ID, label: '音色ID', kind: 'voice' },
];
const VIDEO_REFERENCE_UPLOAD_MAX_COUNT = 10;
const VIDEO_FRAME_SLOT_ORDER = {
  first_frame: 0,
  last_frame: 1,
};
const VIDEO_GENERATION_PLACEHOLDER_CONFIG = {
  first_frame: [
    { key: 'first_frame', label: '首帧图', kind: 'image' },
  ],
  first_last_frame: [
    { key: 'first_frame', label: '首帧图', kind: 'image' },
    { key: 'last_frame', label: '尾帧图', kind: 'image' },
  ],
  reference: [
    { key: 'reference', label: `参考内容`, kind: 'file' },
  ],
};
const DIGITAL_HUMAN_UPLOAD_MAX_COUNT = 1;
const DIGITAL_HUMAN_VIDEO_MAX_SIZE_MB = 500;
const DIGITAL_HUMAN_VIDEO_MAX_SIZE_BYTES = DIGITAL_HUMAN_VIDEO_MAX_SIZE_MB * 1024 * 1024;
const DIGITAL_HUMAN_VIDEO_MIN_DURATION_SECONDS = 10;
const DIGITAL_HUMAN_VIDEO_MAX_DURATION_SECONDS = 150;
const DIGITAL_HUMAN_SCRIPT_MIN_LENGTH = 30;
const DIGITAL_HUMAN_LIPS_SCRIPT_MAX_LENGTH = 650;
const DIGITAL_HUMAN_SEEDANCE_SCRIPT_MAX_LENGTH = 650;
const DIGITAL_HUMAN_JIMENG_SCRIPT_MAX_LENGTH = 200;
const DIGITAL_HUMAN_PLACEHOLDER_CONFIG = [
  { key: DIGITAL_HUMAN_VIDEO_SLOT_ID, label: '人物视频', kind: 'video' },
];
const DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT = '画面中人物正在进行拍摄一个口播视频，自然的说话。人物在口播过程中，有着自然的摆头、张嘴、眼神变化以及手势的动作，在重点或者疑问的时候，他的表情甚至更加细微的表现出来强调或者疑问等等情感。视频的音频部分完全由他的口播声音构成，没有其他对话或杂音。严禁画面中出现文字。'
const FILE_SLOT_PLACEHOLDER = '请输入';
const normalizeDigitalHumanMode = (value) => {
  const normalizedValue = String(value || '').trim();
  return DIGITAL_HUMAN_OPTION_VALUES.has(normalizedValue) ? normalizedValue : DEFAULT_DIGITAL_HUMAN_MODE;
};
const isDigitalHumanImageDriveMode = (value) => DIGITAL_HUMAN_IMAGE_DRIVE_MODES.has(String(value || '').trim());
const isSeedanceDigitalHumanMode = (value) => String(value || '').trim() === 'seedance-avatar';
const isDigitalHumanLipsMode = (value) => String(value || '').trim() === 'lips';
const readPersistedDigitalHumanMode = () => {
  try {
    return normalizeDigitalHumanMode(localStorage.getItem(DIGITAL_HUMAN_MODE_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_DIGITAL_HUMAN_MODE;
  }
};
const normalizeDigitalHumanAvatarTitle = (value) => {
  return String(value || '').trim();
};
const normalizeDigitalHumanAvatarCoverUrl = (value) => {
  return String(value || '').trim();
};
const normalizeDigitalHumanAvatarVoiceId = (value) => {
  return String(value || '').trim();
};

const normalizeImagePanModel = (value) => {
  const normalizedValue = String(value || '').trim();
  return normalizedValue || DEFAULT_IMAGE_PAN_MODEL;
};

const normalizeImagePanResolution = (value) => {
  const normalizedValue = String(value || '').trim();
  return normalizedValue || DEFAULT_IMAGE_PAN_RESOLUTION;
};

const readPersistedImagePanModel = () => {
  try {
    return normalizeImagePanModel(localStorage.getItem(IMAGE_PAN_MODEL_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_IMAGE_PAN_MODEL;
  }
};

const readPersistedImagePanResolution = () => {
  try {
    return normalizeImagePanResolution(localStorage.getItem(IMAGE_PAN_RESOLUTION_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_IMAGE_PAN_RESOLUTION;
  }
};
const normalizeDraftResolution = (value) => {
  const normalizedValue = String(value || '').trim().toLowerCase();
  return /^\d+x\d+$/.test(normalizedValue) ? normalizedValue : DEFAULT_DRAFT_RESOLUTION;
};
const readPersistedDraftResolution = () => {
  try {
    return normalizeDraftResolution(localStorage.getItem(DRAFT_RESOLUTION_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_DRAFT_RESOLUTION;
  }
};

const normalizeVideoModel = (value) => {
  const normalizedValue = String(value || '').trim();
  return normalizedValue || DEFAULT_VIDEO_MODEL;
};

const normalizeVideoGenerationMode = (value) => {
  const normalizedValue = String(value || '').trim();
  return VIDEO_GENERATION_MODE_VALUES.has(normalizedValue) ? normalizedValue : DEFAULT_VIDEO_GENERATION_MODE;
};

const normalizeVideoResolution = (value) => {
  const normalizedValue = String(value || '').trim();
  return normalizedValue || DEFAULT_VIDEO_RESOLUTION;
};

const readPersistedVideoModel = () => {
  try {
    return normalizeVideoModel(localStorage.getItem(VIDEO_MODEL_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_VIDEO_MODEL;
  }
};

const readPersistedVideoGenerationMode = () => {
  try {
    return normalizeVideoGenerationMode(localStorage.getItem(VIDEO_GENERATION_MODE_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_VIDEO_GENERATION_MODE;
  }
};

const readPersistedVideoResolution = () => {
  try {
    return normalizeVideoResolution(localStorage.getItem(VIDEO_RESOLUTION_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_VIDEO_RESOLUTION;
  }
};

const normalizeVideoDuration = (value) => {
  const parsedValue = Number(value);
  return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : DEFAULT_VIDEO_DURATION;
};

const readPersistedVideoDuration = () => {
  try {
    return normalizeVideoDuration(localStorage.getItem(VIDEO_DURATION_STORAGE_KEY));
  } catch (error) {
    return DEFAULT_VIDEO_DURATION;
  }
};

const normalizeBooleanStorageValue = (value, fallback = false) => {
  if (typeof value === 'boolean') return value;
  if (value === null || typeof value === 'undefined') return fallback;
  const normalizedValue = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalizedValue)) return true;
  if (['false', '0', 'no', 'off'].includes(normalizedValue)) return false;
  return fallback;
};

const isImageFileType = (fileType = '') => String(fileType || '').toLowerCase().startsWith('image/');
const isVideoFileType = (fileType = '') => String(fileType || '').toLowerCase().startsWith('video/');
const isAudioFileType = (fileType = '') => String(fileType || '').toLowerCase().startsWith('audio/');
const getResolvedUploadFileType = (file = {}) => {
  const explicitType = String(file?.type || file?.originFileObj?.type || '').trim();
  if (explicitType) return explicitType;
  return guessFileTypeFromName(file?.name || file?.originFileObj?.name || '');
};
const isSupportedVideoReferenceFile = (file = {}) => {
  const resolvedType = getResolvedUploadFileType(file);
  return isImageFileType(resolvedType) || isVideoFileType(resolvedType) || isAudioFileType(resolvedType);
};
const isVideoFrameSlotId = (value) => Object.prototype.hasOwnProperty.call(VIDEO_FRAME_SLOT_ORDER, String(value || '').trim());
const sortItemsByVideoFrameSlot = (items = []) => (
  [...items].sort((left, right) => {
    const leftSlotId = String(left?.slotId || '').trim();
    const rightSlotId = String(right?.slotId || '').trim();
    const leftOrder = Object.prototype.hasOwnProperty.call(VIDEO_FRAME_SLOT_ORDER, leftSlotId)
      ? VIDEO_FRAME_SLOT_ORDER[leftSlotId]
      : Number.MAX_SAFE_INTEGER;
    const rightOrder = Object.prototype.hasOwnProperty.call(VIDEO_FRAME_SLOT_ORDER, rightSlotId)
      ? VIDEO_FRAME_SLOT_ORDER[rightSlotId]
      : Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder;
  })
);
const getVideoModeUploadLimit = (mode, capability = null) => {
  const normalizedMode = normalizeVideoGenerationMode(mode);
  const audioReferenceDisabled = capability?.max_audio_reference_count === 0;
  const validateReferenceFile = (file) => isSupportedVideoReferenceFile(file)
    && (!audioReferenceDisabled || !isAudioFileType(getResolvedUploadFileType(file)));
  if (normalizedMode === 'first_frame') {
    return {
      maxCount: 1,
      imageOnly: true,
      typeErrorMessage: '首帧生成模式仅支持上传图片',
    };
  }
  if (normalizedMode === 'first_last_frame') {
    return {
      maxCount: 2,
      imageOnly: true,
      typeErrorMessage: '首尾帧模式仅支持上传图片',
    };
  }
  if (normalizedMode === 'reference') {
    return {
      maxCount: VIDEO_REFERENCE_UPLOAD_MAX_COUNT,
      imageOnly: false,
      accept: audioReferenceDisabled ? 'image/*,video/*' : 'image/*,video/*,audio/*',
      validateFile: validateReferenceFile,
      typeErrorMessage: audioReferenceDisabled
        ? '当前模型仅支持上传图片、视频参考，不支持音频'
        : '参考生成模式仅支持上传图片、视频、音频',
    };
  }
  return {
    maxCount: MAX_UPLOAD_COUNT,
    imageOnly: false,
    accept: audioReferenceDisabled ? 'image/*,video/*' : undefined,
    validateFile: audioReferenceDisabled ? validateReferenceFile : null,
    typeErrorMessage: audioReferenceDisabled ? '当前模型仅支持上传图片、视频参考，不支持音频' : '',
  };
};

const readPersistedVideoGenerateAudio = () => {
  try {
    return normalizeBooleanStorageValue(localStorage.getItem(VIDEO_GENERATE_AUDIO_STORAGE_KEY), DEFAULT_VIDEO_GENERATE_AUDIO);
  } catch (error) {
    return DEFAULT_VIDEO_GENERATE_AUDIO;
  }
};

const readPersistedVideoSeedanceOffline = () => {
  try {
    return normalizeBooleanStorageValue(localStorage.getItem(VIDEO_SEEDANCE_OFFLINE_STORAGE_KEY), DEFAULT_VIDEO_SEEDANCE_OFFLINE);
  } catch (error) {
    return DEFAULT_VIDEO_SEEDANCE_OFFLINE;
  }
};

const readPersistedVideoSuperResolve = () => {
  try {
    return normalizeBooleanStorageValue(localStorage.getItem(VIDEO_SUPER_RESOLVE_STORAGE_KEY), DEFAULT_VIDEO_SUPER_RESOLVE);
  } catch (error) {
    return DEFAULT_VIDEO_SUPER_RESOLVE;
  }
};
const buildVideoOptionPromptSegments = ({
  capability = null,
  generateAudio = true,
  seedanceOffline = false,
  superResolve = false,
} = {}) => {
  if (!capability || typeof capability !== 'object') return [];

  const segments = [];
  // This legacy capability controls silent output, not audio-generation support.
  if (capability.generate_audio_supported) {
    segments.push(generateAudio
      ? '输出有声音（generate_audio=true，不启用静音）'
      : '输出静音视频（generate_audio=false，模型支持关闭声音）');
  } else if (capability.generate_audio_supported === false) {
    segments.push('模型不支持关闭声音（不代表不能生成声音，不要据此设置 generate_audio=false）');
  }
  if (capability.seedance_offline_supported) {
    segments.push(seedanceOffline ? '开启闲时生成' : '关闭闲时生成');
  }
  if (capability.super_resolve_supported) {
    segments.push(superResolve ? '开启超分' : '关闭超分');
  }
  return segments;
};
const resolveAiVideoMediaUrl = (file = {}) => {
  const directUrl = String(file?.url || file?.sourcePath || '').trim();
  if (directUrl) return directUrl;
  const uid = String(file?.uid || '').trim();
  return uid ? `local-attachment:${uid}` : '';
};
const buildAiVideoContentItem = (file = {}, generationMode = DEFAULT_VIDEO_GENERATION_MODE, index = 0) => {
  const url = resolveAiVideoMediaUrl(file);
  if (!url) return null;
  const fileType = String(file?.fileType || '').toLowerCase();
  if (fileType.startsWith('image/')) {
    const slotId = String(file?.slotId || '').trim();
    const role = slotId || (generationMode === 'first_frame'
      ? 'first_frame'
      : generationMode === 'first_last_frame'
        ? (index === 0 ? 'first_frame' : 'last_frame')
        : 'reference_image');
    return { type: 'image_url', image_url: { url }, role };
  }
  if (fileType.startsWith('video/')) return { type: 'video_url', video_url: { url }, role: 'reference_video' };
  if (fileType.startsWith('audio/')) return { type: 'audio_url', audio_url: { url }, role: 'reference_audio' };
  return null;
};
const buildAiVideoRequestPayload = ({
  prompt = '',
  uploadedFiles = [],
  model = DEFAULT_VIDEO_MODEL,
  generationMode = DEFAULT_VIDEO_GENERATION_MODE,
  resolution = DEFAULT_VIDEO_RESOLUTION,
  duration = DEFAULT_VIDEO_DURATION,
  generateAudio = DEFAULT_VIDEO_GENERATE_AUDIO,
  seedanceOffline = DEFAULT_VIDEO_SEEDANCE_OFFLINE,
  superResolve = DEFAULT_VIDEO_SUPER_RESOLVE,
  capability = null,
} = {}) => {
  const normalizedGenerationMode = normalizeVideoGenerationMode(generationMode);
  const mediaContent = (Array.isArray(uploadedFiles) ? uploadedFiles : [])
    .map((file, index) => buildAiVideoContentItem(file, normalizedGenerationMode, index))
    .filter(Boolean);
  const content = [
    { type: 'text', text: String(prompt || '').trim() },
    ...mediaContent,
  ].filter((item) => item.type !== 'text' || item.text);
  return {
    model: normalizeVideoModel(model),
    generationMode: normalizedGenerationMode,
    resolution: normalizeVideoResolution(resolution),
    gen_duration: normalizeVideoDuration(duration),
    content,
    ...(capability?.generate_audio_supported ? { generate_audio: Boolean(generateAudio) } : {}),
    ...(capability?.seedance_offline_supported ? { enable_seedance_offline: Boolean(seedanceOffline) } : {}),
    ...(capability?.super_resolve_supported ? { super_resolve: Boolean(superResolve) } : {}),
  };
};
const resolveImageGenerateReferenceUrl = (file = {}) => {
  const directUrl = String(file?.url || file?.sourcePath || '').trim();
  if (directUrl) return directUrl;
  const uid = String(file?.uid || '').trim();
  return uid ? `local-attachment:${uid}` : '';
};
const buildImageGenerateRequestPayload = ({
  prompt = '',
  uploadedFiles = [],
  model = DEFAULT_IMAGE_PAN_MODEL,
  resolution = DEFAULT_IMAGE_PAN_RESOLUTION,
} = {}) => {
  const referenceImages = (Array.isArray(uploadedFiles) ? uploadedFiles : [])
    .filter((file) => isImageFileType(file?.fileType))
    .map(resolveImageGenerateReferenceUrl)
    .filter(Boolean);

  return {
    prompt: String(prompt || '').trim(),
    model: normalizeImagePanModel(model),
    size: normalizeImagePanResolution(resolution),
    composeDraft: false,
    ...(referenceImages.length ? { referenceImages } : {}),
  };
};
const createFileReferenceAttrs = (file = {}, overrides = {}) => ({
  uid: overrides.uid ?? file.uid ?? '',
  name: overrides.name ?? file.name ?? '',
  url: overrides.url ?? file.url ?? '',
  fileType: overrides.fileType ?? file.fileType ?? '',
  thumbnailUrl: overrides.thumbnailUrl ?? file.thumbnailUrl ?? file.url ?? '',
  previewUrl: overrides.previewUrl ?? file.previewUrl ?? file.url ?? '',
  localThumbUrl: overrides.localThumbUrl ?? file.localThumbUrl ?? '',
  localPreviewUrl: overrides.localPreviewUrl ?? file.localPreviewUrl ?? file.localThumbUrl ?? '',
  durationLabel: overrides.durationLabel ?? file.durationLabel ?? '',
  durationSeconds: overrides.durationSeconds ?? file.durationSeconds ?? 0,
  templateSlot: Boolean(overrides.templateSlot ?? file.templateSlot),
  slotId: overrides.slotId ?? file.slotId ?? '',
  slotLabel: overrides.slotLabel ?? file.slotLabel ?? '',
  acceptedKind: overrides.acceptedKind ?? file.acceptedKind ?? '',
  placeholderText: overrides.placeholderText ?? file.placeholderText ?? FILE_SLOT_PLACEHOLDER,
  sourcePath: overrides.sourcePath ?? file.sourcePath ?? '',
  sourceType: overrides.sourceType ?? file.sourceType ?? '',
  sourceLabel: overrides.sourceLabel ?? file.sourceLabel ?? '',
  purpose: normalizeAttachmentPurpose(overrides.purpose ?? file.purpose),
});
const readFileAsDataUrl = (file) => new Promise((resolve, reject) => {
  if (!isBlobLike(file)) {
    reject(new Error('INVALID_FILE'));
    return;
  }
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(reader.error || new Error('READ_FILE_FAILED'));
  reader.readAsDataURL(file);
});
const getFileReferenceNodeText = (attrs = {}) => {
  if (attrs?.uid) {
    return getFileReferenceText(attrs);
  }
  if (attrs?.slotId === DIGITAL_HUMAN_SELECTED_VOICE_ID_SLOT_ID) {
    return `[${attrs?.placeholderText || attrs?.name || '音色id'}]`;
  }
  if (attrs?.slotId === VOICE_SQUARE_SELECTED_VOICE_ID_SLOT_ID) {
    return `[${attrs?.placeholderText || attrs?.name || '音色'}]`;
  }
  return `[${attrs?.placeholderText || FILE_SLOT_PLACEHOLDER}]`;
};
const createDigitalHumanScriptPlaceholderExtension = () => {
  const DigitalHumanScriptPlaceholderNodeView = ({ editor, getPos, node }) => (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="chat-panel__digital-human-script-placeholder-node"
    >
      <button
        type="button"
        className="chat-panel__digital-human-script-placeholder"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const position = typeof getPos === 'function' ? getPos() : null;
          if (typeof position !== 'number') return;

          const transaction = editor.state.tr.deleteRange(position, position + node.nodeSize);
          transaction.setSelection(TextSelection.create(transaction.doc, position));
          editor.view.dispatch(transaction.scrollIntoView());
          editor.view.focus();
        }}
      >
        {node?.attrs?.text || DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_TEXT}
      </button>
    </NodeViewWrapper>
  );

  return Node.create({
    name: DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_NODE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: false,

    addAttributes() {
      return {
        text: { default: DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_TEXT },
      };
    },

    parseHTML() {
      return [{ tag: 'span[data-type="digital-human-script-placeholder"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        'span',
        mergeAttributes(HTMLAttributes, {
          'data-type': 'digital-human-script-placeholder',
          class: 'chat-panel__digital-human-script-placeholder-node',
        }),
        ['span', { class: 'chat-panel__digital-human-script-placeholder' }, HTMLAttributes.text || DIGITAL_HUMAN_SCRIPT_PLACEHOLDER_TEXT],
      ];
    },

    renderText() {
      return '';
    },

    addNodeView() {
      return ReactNodeViewRenderer(DigitalHumanScriptPlaceholderNodeView);
    },
  });
};
const createDigitalHumanMotionPlaceholderExtension = () => {
  const DigitalHumanMotionPlaceholderNodeView = ({ editor, getPos, node }) => (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="chat-panel__digital-human-script-placeholder-node"
    >
      <button
        type="button"
        className="chat-panel__digital-human-script-placeholder"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const position = typeof getPos === 'function' ? getPos() : null;
          if (typeof position !== 'number') return;

          const text = String(node?.attrs?.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT);
          const replacementText = `[${text}]`;
          const transaction = editor.state.tr.insertText(
            replacementText,
            position,
            position + node.nodeSize
          );
          transaction.setSelection(
            TextSelection.create(transaction.doc, position + replacementText.length - 1)
          );
          editor.view.dispatch(transaction.scrollIntoView());
          editor.view.focus();
        }}
      >
        [{node?.attrs?.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT}]
      </button>
    </NodeViewWrapper>
  );

  return Node.create({
    name: DIGITAL_HUMAN_MOTION_PLACEHOLDER_NODE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: false,

    addAttributes() {
      return {
        text: { default: DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT },
      };
    },

    parseHTML() {
      return [{ tag: 'span[data-type="digital-human-motion-placeholder"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      const text = HTMLAttributes.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT;
      return [
        'span',
        mergeAttributes(HTMLAttributes, {
          'data-type': 'digital-human-motion-placeholder',
          class: 'chat-panel__digital-human-script-placeholder-node',
        }),
        ['span', { class: 'chat-panel__digital-human-script-placeholder' }, `[${text}]`],
      ];
    },

    renderText({ node }) {
      return `[${node?.attrs?.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT}]`;
    },

    addNodeView() {
      return ReactNodeViewRenderer(DigitalHumanMotionPlaceholderNodeView);
    },
  });
};
const createAiWriteFieldPlaceholderExtension = () => {
  const AiWriteFieldPlaceholderNodeView = ({ editor, getPos, node }) => (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className="chat-panel__ai-write-field-placeholder-node"
    >
      <button
        type="button"
        className="chat-panel__ai-write-field-placeholder"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const position = typeof getPos === 'function' ? getPos() : null;
          if (typeof position !== 'number') return;

          const transaction = editor.state.tr.deleteRange(position, position + node.nodeSize);
          transaction.setSelection(TextSelection.create(transaction.doc, position));
          editor.view.dispatch(transaction.scrollIntoView());
          editor.view.focus();
        }}
      >
        {node?.attrs?.text || AI_WRITE_FIELD_PLACEHOLDER_TEXT}
      </button>
    </NodeViewWrapper>
  );

  return Node.create({
    name: AI_WRITE_FIELD_PLACEHOLDER_NODE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: false,

    addAttributes() {
      return {
        text: { default: AI_WRITE_FIELD_PLACEHOLDER_TEXT },
      };
    },

    parseHTML() {
      return [{ tag: 'span[data-type="ai-write-field-placeholder"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        'span',
        mergeAttributes(HTMLAttributes, {
          'data-type': 'ai-write-field-placeholder',
          class: 'chat-panel__ai-write-field-placeholder-node',
        }),
        ['span', { class: 'chat-panel__ai-write-field-placeholder' }, HTMLAttributes.text || AI_WRITE_FIELD_PLACEHOLDER_TEXT],
      ];
    },

    renderText() {
      return '';
    },

    addNodeView() {
      return ReactNodeViewRenderer(AiWriteFieldPlaceholderNodeView);
    },
  });
};
const buildAiWriteEditorDocument = (presetId = getDefaultAiWritePresetId()) => {
  const preset = getAiWritePresetById(presetId);
  const fields = getAiWriteFields(presetId);
  const instructionText = String(preset?.instruction || '').trim() || `根据下面信息生成${preset.label}：`;

  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: instructionText },
        ],
      },
      ...fields.map((fieldLabel) => ({
        type: 'paragraph',
        content: [
          { type: 'text', text: `${fieldLabel}：[` },
          {
            type: AI_WRITE_FIELD_PLACEHOLDER_NODE,
            attrs: {
              text: AI_WRITE_FIELD_PLACEHOLDER_TEXT,
            },
          },
          { type: 'text', text: ']' },
        ],
      })),
    ],
  };
};
const formatMediaDuration = (durationInSeconds) => {
  const totalSeconds = Math.max(0, Math.floor(Number(durationInSeconds) || 0));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};
const normalizeMediaDurationSeconds = (value) => {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue > 0 ? numericValue : 0;
};
const formatPointCost = (value) => {
  const normalized = Number(value);
  if (!Number.isFinite(normalized)) return '';
  return `${Number(normalized.toFixed(2)).toString()}积分`;
};
const collectProjectPricingEntries = (value, results = []) => {
  if (!value || typeof value !== 'object') return results;
  if (Array.isArray(value)) {
    value.forEach((item) => collectProjectPricingEntries(item, results));
    return results;
  }
  const projectId = value.project_id ?? value.projectId ?? value.id;
  const unitPrice = value.resource_points_per_unit ?? value.unit_price ?? value.unitPrice;
  if (projectId !== undefined && unitPrice !== undefined) {
    results.push(value);
  }
  Object.values(value).forEach((item) => {
    if (item && typeof item === 'object') collectProjectPricingEntries(item, results);
  });
  return results;
};
const normalizeProjectPricingEntry = (entry = null) => {
  if (!entry || typeof entry !== 'object') return null;
  const unitPrice = Number(entry.resource_points_per_unit ?? entry.unit_price ?? entry.unitPrice);
  if (!Number.isFinite(unitPrice)) return null;
  return {
    projectId: String(entry.project_id ?? entry.projectId ?? entry.id ?? '').trim(),
    projectName: String(entry.project_name ?? entry.projectName ?? entry.name ?? '').trim(),
    unitPrice,
    priceUnit: String(entry.price_unit ?? entry.priceUnit ?? '').trim(),
  };
};
const findProjectPricingEntry = (pricingPayload, projectId) => {
  const targetProjectId = String(projectId || '').trim();
  if (!targetProjectId) return null;
  return normalizeProjectPricingEntry(
    collectProjectPricingEntries(pricingPayload).find((item) => (
      String(item?.project_id ?? item?.projectId ?? item?.id ?? '').trim() === targetProjectId
    ))
  );
};
const buildVoiceConversionPriceState = ({ pricingPayload = null, sourceFile = null } = {}) => {
  const sourceFileType = String(sourceFile?.fileType || '').toLowerCase();
  const isVideoSource = sourceFileType.startsWith('video/');
  const audioPrice = findProjectPricingEntry(pricingPayload, VOICE_CONVERSION_AUDIO_PROJECT_ID);
  const videoPrice = findProjectPricingEntry(pricingPayload, VOICE_CONVERSION_VIDEO_PROJECT_ID);
  const activePrice = isVideoSource ? videoPrice : audioPrice;
  const durationSeconds = normalizeMediaDurationSeconds(sourceFile?.durationSeconds);
  if (activePrice && durationSeconds > 0) {
    const billingMinutes = Math.max(1, Math.ceil(durationSeconds / 60));
    const total = activePrice.unitPrice * billingMinutes;
    return {
      text: formatPointCost(total),
      title: `预估消耗 ${formatPointCost(total)}，按 ${billingMinutes} 分钟计费，不足一分钟按一分钟计算，实际费用以结算为准`,
    };
  }
  if (activePrice) {
    const priceUnit = activePrice.priceUnit || '分钟';
    return {
      text: `${Number(activePrice.unitPrice.toFixed(2)).toString()}积分/${priceUnit}`,
      title: `${activePrice.projectName || '变声'} 单价：${Number(activePrice.unitPrice.toFixed(2)).toString()}积分/${priceUnit}，按媒体时长向上取整计费`,
    };
  }
  if (audioPrice || videoPrice) {
    const parts = [
      audioPrice ? `音频 ${Number(audioPrice.unitPrice.toFixed(2)).toString()}积分/${audioPrice.priceUnit || '分钟'}` : '',
      videoPrice ? `视频 ${Number(videoPrice.unitPrice.toFixed(2)).toString()}积分/${videoPrice.priceUnit || '分钟'}` : '',
    ].filter(Boolean);
    return { text: '按时长计费', title: parts.join('，') };
  }
  return { text: '', title: '' };
};
const createLocalObjectUrl = (file) => {
  if (!isFileLike(file) || typeof URL?.createObjectURL !== 'function') return '';
  try {
    return URL.createObjectURL(file);
  } catch (error) {
    return '';
  }
};
const revokeLocalObjectUrl = (value) => {
  if (!value || typeof URL?.revokeObjectURL !== 'function') return;
  try {
    URL.revokeObjectURL(value);
  } catch (error) {
    // noop
  }
};
const readMediaMetadata = (mediaUrl, tagName = 'video') => new Promise((resolve) => {
  if (!mediaUrl || typeof document === 'undefined') {
    resolve({ durationLabel: '', durationSeconds: 0 });
    return;
  }

  const element = document.createElement(tagName === 'audio' ? 'audio' : 'video');
  let settled = false;
  const timeout = setTimeout(() => finish(), 15000);
  const cleanup = () => {
    element.removeAttribute('src');
    element.load?.();
  };
  const finish = (value = {}) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    element.onloadedmetadata = null;
    element.onerror = null;
    cleanup();
    resolve({
      durationLabel: String(value?.durationLabel || '').trim(),
      durationSeconds: normalizeMediaDurationSeconds(value?.durationSeconds),
    });
  };

  element.preload = 'metadata';
  element.onloadedmetadata = () => {
    const durationSeconds = normalizeMediaDurationSeconds(element.duration);
    finish({
      durationLabel: formatMediaDuration(durationSeconds),
      durationSeconds,
    });
  };
  element.onerror = () => {
    finish({ durationLabel: '', durationSeconds: 0 });
  };
  element.src = mediaUrl;
});
const getFileKindFromType = (fileType = '') => {
  if (String(fileType).startsWith('image/')) return 'image';
  if (String(fileType).startsWith('video/')) return 'video';
  if (String(fileType).startsWith('audio/')) return 'audio';
  return 'file';
};
const createLocalAttachmentEntry = async (rawFile = {}, { validateMusicAudio = false, purpose = '', allowDirectories = false } = {}) => {
  const targetFile = isFileLike(rawFile) || isDirectoryUpload(rawFile) ? rawFile : rawFile?.originFileObj;
  const uid = rawFile?.uid || targetFile?.uid || `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  if (!targetFile) return null;

  const sourcePath = normalizePath(
    targetFile?.path
    || rawFile?.path
    || tryGetNativeFilePath(targetFile)
    || tryGetNativeFilePath(rawFile)
    || targetFile?.webkitRelativePath
    || rawFile?.webkitRelativePath
    || ''
  ).trim();
  if (await isLocalDirectory(targetFile, sourcePath, window?.api?.file)) {
    if (!allowDirectories) {
      message.error('当前模式不支持文件夹，请选择文件');
      return null;
    }
    const fileMeta = createLocalReferenceFile({
      rootPath: sourcePath,
      node: { name: targetFile.name, type: 'directory' },
      sourceType: 'local',
    });
    return {
      uploadItem: { uid, name: fileMeta.name, type: fileMeta.fileType, size: 0, status: 'done' },
      fileMeta: { ...fileMeta, uid, purpose: normalizeAttachmentPurpose(purpose) },
    };
  }
  const localObjectUrl = createLocalObjectUrl(targetFile);
  const fileType = getResolvedUploadFileType(rawFile);
  const kind = getFileKindFromType(fileType);
  let mediaMetadata = localObjectUrl && (kind === 'video' || kind === 'audio')
    ? await readMediaMetadata(localObjectUrl, kind === 'audio' ? 'audio' : 'video')
    : { durationLabel: '', durationSeconds: 0 };
  if (validateMusicAudio && kind === 'audio' && !mediaMetadata.durationSeconds && sourcePath) {
    try {
      const { execFile } = window.require('child_process');
      const ffprobePath = window.require('ffprobe-static').path.replace('app.asar/', 'app.asar.unpacked/');
      const durationSeconds = await new Promise((resolve, reject) => {
        execFile(ffprobePath, [
          '-v', 'error', '-show_entries', 'format=duration',
          '-of', 'default=noprint_wrappers=1:nokey=1', sourcePath,
        ], { timeout: 10000 }, (error, stdout) => {
          if (error) reject(error);
          else resolve(normalizeMediaDurationSeconds(Number(String(stdout).trim())));
        });
      });
      mediaMetadata = { durationSeconds, durationLabel: formatMediaDuration(durationSeconds) };
    } catch (error) {
      // Unreadable audio is rejected below instead of skipping duration validation.
    }
  }
  if (validateMusicAudio && kind === 'audio' && !mediaMetadata.durationSeconds) {
    revokeLocalObjectUrl(localObjectUrl);
    message.error('无法读取参考音频时长，请转换为 wav/mp3 后重新上传');
    return null;
  }

  return {
    uploadItem: {
      uid,
      name: targetFile?.name || rawFile?.name || '附件',
      type: fileType,
      size: targetFile?.size || rawFile?.size || 0,
      originFileObj: targetFile,
      status: 'done',
    },
    fileMeta: {
      uid,
      name: targetFile?.name || rawFile?.name || '附件',
      url: '',
      fileType,
      thumbnailUrl: localObjectUrl,
      previewUrl: localObjectUrl,
      localThumbUrl: localObjectUrl,
      localPreviewUrl: localObjectUrl,
      durationLabel: mediaMetadata.durationLabel,
      durationSeconds: mediaMetadata.durationSeconds,
      size: targetFile?.size || rawFile?.size || 0,
      sourcePath,
      sourceType: 'local',
      purpose: normalizeAttachmentPurpose(purpose),
    },
  };
};
const TEMPLATE_MEDIA_ROLE_LABELS = {
  first_frame: '首帧',
  last_frame: '尾帧',
  reference_image: '参考图片',
  reference_video: '参考视频',
  reference_audio: '参考音频',
};
const getRemoteMediaUrlFileName = (value = '') => {
  const normalizedValue = String(value || '').trim();
  if (!normalizedValue) return '';
  try {
    const parsedUrl = new URL(normalizedValue);
    return decodeURIComponent(getBaseName(parsedUrl.pathname || ''));
  } catch (_error) {
    const basename = getBaseName(normalizedValue.split('?')[0] || '');
    try {
      return decodeURIComponent(basename);
    } catch {
      return basename;
    }
  }
};
const getTemplateMediaTypeByContentItem = (item = {}) => {
  const itemType = String(item?.type || '').trim();
  if (itemType === 'image_url') return 'image/jpeg';
  if (itemType === 'video_url') return 'video/mp4';
  if (itemType === 'audio_url') return 'audio/mpeg';
  return '';
};
const getTemplateMediaUrlByContentItem = (item = {}) => {
  const itemType = String(item?.type || '').trim();
  if (itemType === 'image_url') return String(item?.image_url?.url || '').trim();
  if (itemType === 'video_url') return String(item?.video_url?.url || '').trim();
  if (itemType === 'audio_url') return String(item?.audio_url?.url || '').trim();
  return '';
};
const createRemoteAttachmentEntry = async ({ uid, name, url, fileType, sourceType = 'remote', sourceLabel = '' } = {}) => {
  const normalizedUrl = String(url || '').trim();
  if (!normalizedUrl) return null;
  const resolvedName = String(name || '').trim() || getRemoteMediaUrlFileName(normalizedUrl) || '附件';
  const resolvedFileType = String(fileType || '').trim() || guessFileTypeFromName(resolvedName);
  const kind = getFileKindFromType(resolvedFileType);
  const mediaMetadata = sourceType === 'skill_example'
    ? await probeSkillExampleMedia(normalizedUrl, kind)
    : kind === 'video'
    ? await readMediaMetadata(normalizedUrl, 'video')
    : kind === 'audio'
      ? await readMediaMetadata(normalizedUrl, 'audio')
      : { durationLabel: '', durationSeconds: 0 };

  return {
    uid: String(uid || '').trim() || `remote:${normalizedUrl}`,
    name: resolvedName,
    url: normalizedUrl,
    fileType: resolvedFileType,
    thumbnailUrl: normalizedUrl,
    previewUrl: normalizedUrl,
    localThumbUrl: '',
    localPreviewUrl: '',
    durationLabel: mediaMetadata.durationLabel,
    durationSeconds: mediaMetadata.durationSeconds,
    ...(mediaMetadata.mediaError ? { mediaError: mediaMetadata.mediaError } : {}),
    sourcePath: normalizedUrl,
    sourceType,
    sourceLabel,
  };
};
const createVideoTemplateAttachmentEntries = async (template = {}) => {
  const contentItems = Array.isArray(template?.content) ? template.content : [];
  const mediaItems = contentItems.filter((item) => ['image_url', 'video_url', 'audio_url'].includes(String(item?.type || '').trim()));
  const entries = await Promise.all(mediaItems.map(async (item, index) => {
    const url = getTemplateMediaUrlByContentItem(item);
    if (!url) return null;

    const role = String(item?.role || '').trim();
    const roleLabel = TEMPLATE_MEDIA_ROLE_LABELS[role] || '素材';
    const fileNameFromUrl = getRemoteMediaUrlFileName(url);
    const fallbackExtension = getFileExtension(fileNameFromUrl);
    const resolvedName = fallbackExtension ? `${roleLabel}.${fallbackExtension}` : roleLabel;
    const guessedFileType = guessFileTypeFromName(fileNameFromUrl);

    return createRemoteAttachmentEntry({
      uid: `video-template:${template?.id || 'template'}:${role || 'media'}:${index}`,
      name: resolvedName,
      url,
      fileType: guessedFileType !== 'text/plain' ? guessedFileType : getTemplateMediaTypeByContentItem(item),
      sourceType: 'video_template',
      sourceLabel: String(template?.id || '').trim(),
    });
  }));

  return entries.filter(Boolean);
};
const createDigitalHumanTemplateAttachmentEntry = async (template = {}) => {
  const url = String(template?.sourceVideo || '').trim();
  if (!url) return null;
  const fileNameFromUrl = getRemoteMediaUrlFileName(url);
  const fallbackExtension = getFileExtension(fileNameFromUrl);
  const attachment = await createRemoteAttachmentEntry({
    uid: `digital-human-template:${template?.value || template?.id || 'template'}:source-video`,
    name: fallbackExtension ? `人物视频.${fallbackExtension}` : '人物视频',
    url,
    fileType: 'video/mp4',
    sourceType: 'digital_human_template',
    sourceLabel: String(template?.value || template?.id || '').trim(),
  });
  return attachment
    ? {
        ...attachment,
        slotId: DIGITAL_HUMAN_VIDEO_SLOT_ID,
        status: 'done',
        percent: 100,
      }
    : null;
};
const createMusicGenerateTemplateAttachmentEntries = async (template = {}) => {
  const entries = [];
  const templateId = String(template?.id || 'template').trim();
  const referenceAudioUrls = Array.isArray(template?.referenceAudioUrls) ? template.referenceAudioUrls : [];

  for (let i = 0; i < referenceAudioUrls.length; i += 1) {
    const url = String(referenceAudioUrls[i] || '').trim();
    if (!url) continue;
    const fileNameFromUrl = getRemoteMediaUrlFileName(url);
    const fallbackExtension = getFileExtension(fileNameFromUrl);
    const indexSuffix = referenceAudioUrls.length > 1 ? ` ${i + 1}` : '';
    const resolvedName = fallbackExtension ? `参考音频${indexSuffix}.${fallbackExtension}` : `参考音频${indexSuffix}`;
    const guessedFileType = guessFileTypeFromName(fileNameFromUrl);
    const audioEntry = await createRemoteAttachmentEntry({
      uid: `music-template:${templateId}:audio:${i}`,
      name: resolvedName.trim(),
      url,
      fileType: guessedFileType !== 'text/plain' ? guessedFileType : 'audio/wav',
      sourceType: 'music_template',
      sourceLabel: templateId,
    });
    if (audioEntry) {
      entries.push({ ...audioEntry, slotId: 'music_reference_audio' });
    }
  }

  return entries;
};
const createImageTemplateAttachmentEntries = async (template = {}) => {
  const contentItems = Array.isArray(template?.content) ? template.content : [];
  const contentReferenceItems = contentItems.filter((item) => (
    String(item?.type || '').trim() === 'image_url'
    && String(item?.role || '').trim() === 'reference_image'
  ));
  const contentEntries = await Promise.all(contentReferenceItems.map(async (item, index) => {
    const url = getTemplateMediaUrlByContentItem(item);
    if (!url) return null;

    const fileNameFromUrl = getRemoteMediaUrlFileName(url);
    const fallbackExtension = getFileExtension(fileNameFromUrl);
    const resolvedName = fallbackExtension ? `参考图片${index + 1}.${fallbackExtension}` : `参考图片${index + 1}`;
    const guessedFileType = guessFileTypeFromName(fileNameFromUrl);

    return createRemoteAttachmentEntry({
      uid: `image-template:${template?.id || 'template'}:reference_image:${index}`,
      name: resolvedName,
      url,
      fileType: guessedFileType !== 'text/plain' ? guessedFileType : 'image/jpeg',
      sourceType: 'image_template',
      sourceLabel: String(template?.id || '').trim(),
    });
  }));
  const normalizedContentEntries = contentEntries.filter(Boolean);
  if (normalizedContentEntries.length > 0) {
    return normalizedContentEntries;
  }

  const referenceImageUrls = Array.isArray(template?.referenceImageUrls)
    ? template.referenceImageUrls.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];
  const urlEntries = await Promise.all(referenceImageUrls.map(async (url, index) => {
    const fileNameFromUrl = getRemoteMediaUrlFileName(url);
    const fallbackExtension = getFileExtension(fileNameFromUrl);
    const resolvedName = fallbackExtension ? `参考图片${index + 1}.${fallbackExtension}` : `参考图片${index + 1}`;
    const guessedFileType = guessFileTypeFromName(fileNameFromUrl);

    return createRemoteAttachmentEntry({
      uid: `image-template:${template?.id || 'template'}:reference_image_url:${index}`,
      name: resolvedName,
      url,
      fileType: guessedFileType !== 'text/plain' ? guessedFileType : 'image/jpeg',
      sourceType: 'image_template',
      sourceLabel: String(template?.id || '').trim(),
    });
  }));

  return urlEntries.filter(Boolean);
};
const isSkillExampleGroupSlotId = (slotId) => String(slotId || '').startsWith('skill-example-group:');
const createSkillExampleAttachmentEntries = async (detail = {}, onInitialEntries) => {
  const videos = Array.isArray(detail?.videos) ? detail.videos : [];
  const images = Array.isArray(detail?.images) ? detail.images : [];
  const audios = Array.isArray(detail?.audios) ? detail.audios : [];
  const media = [...videos.map((file) => ({ ...file, kind: 'video' })), ...images.map((file) => ({ ...file, kind: 'image' })), ...audios.map((file) => ({ ...file, kind: 'audio' }))];
  const groups = Array.isArray(detail?.groups) ? detail.groups : [];
  const skillName = String(detail?.skillName || '').trim();
  const groupById = new Map(groups.map((group) => [buildSkillExampleGroupSlotId(group?.id, group?.kind), group]));

  const initialEntries = media.map((video, index) => {
    const url = String(video?.url || '').trim() || String(video?.uri || '').trim();
    if (!url) return null;
    const group = groupById.get(buildSkillExampleGroupSlotId(video?.groupId, video.kind)) || null;
    const groupId = String(video?.groupId || group?.id || '').trim();
    const groupLabel = String(video?.groupLabel || group?.label || '').trim() || '分镜';
    const filename = String(video?.filename || '').trim();
    const extension = filename.includes('.') ? filename.split('.').pop() : video.kind === 'image' ? 'png' : video.kind === 'audio' ? 'mp3' : 'mp4';
    // Group labels are UI-only: send the original media filename to the agent.
    const resolvedName = filename
      ? filename
      : `${groupLabel}-${index + 1}.${extension}`;

    return {
      uid: `skill-example:${skillName || 'skill'}:${video.kind}:${groupId}:${index}:${video?.id || index}`,
      name: resolvedName,
      url,
      fileType: video.kind === 'image'
        ? (guessFileTypeFromName(filename || getRemoteMediaUrlFileName(url)).startsWith('image/')
          ? guessFileTypeFromName(filename || getRemoteMediaUrlFileName(url)) : 'image/png')
        : video.kind === 'audio' ? 'audio/mpeg' : 'video/mp4',
      sourceType: 'skill_example',
      sourceLabel: skillName,
      slotId: buildSkillExampleGroupSlotId(groupId, video.kind),
      slotLabel: groupLabel,
      thumbnailUrl: url,
      previewUrl: url,
      sourcePath: url,
      localThumbUrl: '',
      localPreviewUrl: '',
      durationSeconds: Number(video?.durationSeconds) || 0,
      durationLabel: video?.durationSeconds ? formatSkillExampleDuration(video.durationSeconds) : '',
    };
  }).filter(Boolean);

  // 先显示模版自带的信息，不等待媒体解码或网络探测。
  onInitialEntries?.(initialEntries);
  const entries = await Promise.all(initialEntries.map(async (initial) => {
    const entry = await createRemoteAttachmentEntry(initial);
    return entry ? {
      ...initial,
      ...entry,
      durationLabel: String(entry.durationLabel || '').trim() || initial.durationLabel,
    } : null;
  }));

  return entries.filter(Boolean);
};
const renderFilePreviewContent = (file = {}, className = '') => {
  if (isReferenceImage(file)) return <ReferenceImage file={file} className={className} />;

  const previewUrl = file.localPreviewUrl || file.localThumbUrl || file.previewUrl || file.thumbnailUrl || file.url;
  const kind = getFileKindFromType(file.fileType);

  if (!previewUrl) {
    return (
      <div className={`chat-panel__file-ref-preview chat-panel__file-ref-preview--empty ${className}`.trim()}>
        暂无预览
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className={`chat-panel__file-ref-preview ${className}`.trim()}>
        <div className="chat-panel__file-ref-preview-title">{getFileDisplayName(file)}</div>
        <video className="chat-panel__file-ref-preview-video" src={previewUrl} controls muted playsInline />
      </div>
    );
  }

  if (kind === 'audio') {
    return (
      <div className={`chat-panel__file-ref-preview chat-panel__file-ref-preview--audio ${className}`.trim()}>
        <div className="chat-panel__file-ref-preview-title">{getFileDisplayName(file)}</div>
        <audio className="chat-panel__file-ref-preview-audio" src={previewUrl} controls preload="metadata" />
      </div>
    );
  }

  return (
    <div className={`chat-panel__file-ref-preview chat-panel__file-ref-preview--empty ${className}`.trim()}>
      暂不支持预览
    </div>
  );
};
const FileReferenceButton = ({ file, ...props }) => {
  const button = <button type="button" {...props} />;
  return isReferenceImage(file) ? (
    <FileReferenceImagePreview file={file} renderPreview={renderFilePreviewContent}>
      {button}
    </FileReferenceImagePreview>
  ) : button;
};
const renderFileThumb = (file = {}, options = {}) => {
  const previewUrl = file.localThumbUrl || file.localPreviewUrl || file.thumbnailUrl || file.previewUrl || file.url;
  const kind = getFileKindFromType(file.fileType);
  const showDuration = options.showDuration !== false;
  if (file.fileType === 'inode/directory') return <Folder className="chat-panel__file-ref-thumb-icon" />;

  if (previewUrl && kind === 'image') {
    return <img className="chat-panel__file-ref-thumb-image" src={previewUrl} alt={getFileDisplayName(file)} />;
  }

  if (previewUrl && kind === 'video') {
    return (
      <>
        <video
          className="chat-panel__file-ref-thumb-video"
          src={previewUrl}
          muted
          playsInline
          preload="metadata"
        />
        {showDuration && file.durationLabel ? (
          <span className="chat-panel__file-ref-thumb-duration">{file.durationLabel}</span>
        ) : null}
      </>
    );
  }

  if (kind === 'video') {
    return <FileVideo className="chat-panel__file-ref-thumb-icon" />;
  }

  if (kind === 'audio') {
    return <FileAudio className="chat-panel__file-ref-thumb-icon" />;
  }

  return <File className="chat-panel__file-ref-thumb-icon" />;
};
const getEditorPlainText = (editor) => {
  if (!editor || editor.isDestroyed) return '';
  return editor.getText({ blockSeparator: '\n' });
};
const getAiWriteTemplateCompletionState = (editor, presetId = getDefaultAiWritePresetId()) => {
  const fields = getAiWriteFields(presetId);

  if (!editor || editor.isDestroyed) {
    return {
      filledCount: 0,
      totalCount: fields.length,
      isComplete: false,
    };
  }

  const paragraphs = [];
  editor.state.doc.forEach((node) => {
    if (node.type?.name === 'paragraph') {
      paragraphs.push(node);
    }
  });

  const fieldParagraphs = paragraphs.slice(1, fields.length + 1);
  let filledCount = 0;

  fieldParagraphs.forEach((paragraph, index) => {
    const fieldLabel = String(fields[index] || '').trim();
    if (!fieldLabel) return;

    let hasPlaceholder = false;
    let paragraphText = '';

    paragraph.forEach((child) => {
      if (child.type?.name === AI_WRITE_FIELD_PLACEHOLDER_NODE) {
        hasPlaceholder = true;
        return;
      }
      if (child.type?.name === 'text' || child.type?.name === 'presetReference') {
        paragraphText += getInlineNodeText(child);
      }
    });

    const normalizedFieldValue = paragraphText
      .replace(new RegExp(`^${escapeRegExp(fieldLabel)}：\\s*\\[`), '')
      .replace(/\]\s*$/, '')
      .trim();

    if (!hasPlaceholder && normalizedFieldValue.length > 0) {
      filledCount += 1;
    }
  });

  return {
    filledCount,
    totalCount: fields.length,
    isComplete: fields.length > 0 && filledCount === fields.length,
  };
};
const getInlineNodeText = (node) => {
  if (!node) return '';
  if (node.type?.name === 'mention') {
  }
  if (node.type?.name === DIGITAL_HUMAN_MOTION_PLACEHOLDER_NODE) {
    return `[${node?.attrs?.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT}]`;
  }
  if (node.type?.name === 'presetReference') return node.attrs.insertText;
  if (node.type?.name === 'fileReference') {
    return getFileReferenceNodeText(node.attrs);
  }
  return node.text || node.textContent || '';
};
const syncTemplateFileReferenceNode = (editorInstance, slotId, targetFile) => {
  if (!editorInstance || editorInstance.isDestroyed || !slotId || !targetFile?.uid) return false;

  let changed = false;
  const transaction = editorInstance.state.tr;

  editorInstance.state.doc.descendants((node, pos) => {
    if (node.type?.name !== 'fileReference') return true;
    if (node.attrs?.slotId !== slotId) return true;

    transaction.setNodeMarkup(pos, undefined, createFileReferenceAttrs(targetFile, {
      templateSlot: true,
      slotId,
      slotLabel: node.attrs?.slotLabel,
      acceptedKind: node.attrs?.acceptedKind,
      placeholderText: node.attrs?.placeholderText,
    }));
    changed = true;
    return true;
  });

  if (changed) {
    editorInstance.view.dispatch(transaction);
  }

  return changed;
};

const createFileReferenceExtension = ({ uploadedFilesRef, requestUploadPickerRef }) => {
  const FileReferenceNodeView = ({ node, selected, updateAttributes }) => {
    const file = node?.attrs || {};
    const isTemplateSlot = Boolean(file.templateSlot);
    const isPinnedVoiceReference = (
      file.slotId === DIGITAL_HUMAN_SELECTED_VOICE_ID_SLOT_ID ||
      file.slotId === VOICE_SQUARE_SELECTED_VOICE_ID_SLOT_ID
    );
    const getAvailableFiles = React.useCallback(() => {
      return Array.isArray(uploadedFilesRef.current) ? uploadedFilesRef.current : [];
    }, [uploadedFilesRef]);

    const handleSelectFile = React.useCallback((targetFile) => {
      updateAttributes(createFileReferenceAttrs(targetFile, {
        templateSlot: true,
        slotId: file.slotId,
        slotLabel: file.slotLabel,
        placeholderText: file.placeholderText,
      }));
    }, [file.placeholderText, file.slotId, file.slotLabel, updateAttributes]);

    const renderPickerContent = () => {
      const availableFiles = getAvailableFiles().filter((item) => {
        if (!file.acceptedKind) return true;
        return getFileKindFromType(item?.fileType) === file.acceptedKind;
      });
      return (
        <div className={availableFiles.length === 0 ? 'chat-panel__skill-mention-panel--empty-upload' : ''}>
          <div className="chat-panel__skill-mention-list">
          {availableFiles.length > 0 ? (
            <>
              {availableFiles.map((item) => (
                <button
                  key={item.uid || item.url || item.name}
                  type="button"
                  className="chat-panel__skill-mention-item chat-panel__file-reference-item"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSelectFile(item)}
                >
                  <span className="chat-panel__file-reference-item-thumb">
                    {renderFileThumb(item)}
                  </span>
                  <span className="chat-panel__file-reference-item-main">
                    <span className="chat-panel__skill-mention-name">{getFileDisplayName(item)}</span>
                  </span>
                </button>
              ))}
            </>
          ) : (
            <div className="chat-panel__skill-mention-empty chat-panel__skill-mention-empty--upload">
              <Empty
                description="你还没有选择过本地文件"
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                className="chat-panel__skill-mention-empty-state"
              />
              <Button
                type="default"
                className="chat-panel__skill-mention-empty-action"
                icon={<Plus className="chat-panel__skill-mention-empty-action-icon" />}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => requestUploadPickerRef.current && requestUploadPickerRef.current(file.slotId, event.currentTarget)}
              >
                选择文件
              </Button>
            </div>
          )}
          </div>
        </div>
      );
    };

    const nodeContent = file.uid ? (
      <span className="chat-panel__file-ref-chip">
        <span className="chat-panel__file-ref-thumb">
          {renderFileThumb(file, { showDuration: false })}
        </span>
        <span className="chat-panel__file-ref-label">{getFileDisplayName(file)}</span>
      </span>
    ) : (
      <span className="chat-panel__input-mention-token">[{file.placeholderText || FILE_SLOT_PLACEHOLDER}]</span>
    );

    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className={`chat-panel__file-ref-node ${selected ? 'is-selected' : ''}`}
      >
        {isPinnedVoiceReference ? nodeContent : !isTemplateSlot && isReferenceImage(file) ? (
          <FileReferenceImagePreview file={file} renderPreview={renderFilePreviewContent} placement="top">
            {nodeContent}
          </FileReferenceImagePreview>
        ) : (
          <Popover
            trigger="hover"
            placement="topLeft"
            classNames={{ root: 'chat-panel__file-ref-preview-popover' }}
            content={isTemplateSlot ? renderPickerContent : renderFilePreviewContent(file)}
          >
            {nodeContent}
          </Popover>
        )}
      </NodeViewWrapper>
    );
  };

  return Node.create({
    name: 'fileReference',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        uid: { default: '' },
        name: { default: '' },
        url: { default: '' },
        fileType: { default: '' },
        thumbnailUrl: { default: '' },
        previewUrl: { default: '' },
        localThumbUrl: { default: '' },
        localPreviewUrl: { default: '' },
        durationLabel: { default: '' },
        durationSeconds: { default: 0 },
        templateSlot: { default: false },
        slotId: { default: '' },
        slotLabel: { default: '' },
        acceptedKind: { default: '' },
        placeholderText: { default: FILE_SLOT_PLACEHOLDER },
        sourcePath: { default: '' },
        sourceType: { default: '' },
        sourceLabel: { default: '' },
        purpose: { default: '' },
      };
    },

    parseHTML() {
      return [{ tag: 'span[data-type="file-reference"]' }];
    },

    renderHTML({ HTMLAttributes }) {
      return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'file-reference' }), getFileReferenceNodeText(HTMLAttributes)];
    },

    renderText({ node }) {
      return getFileReferenceNodeText(node.attrs);
    },

    addNodeView() {
      return ReactNodeViewRenderer(FileReferenceNodeView);
    },
  });
};

const getActiveMentionStateFromSelection = (selection) => {
  if (!selection?.$from) {
    return null;
  }

  const { from, $from } = selection;
  const blockTextBeforeCursor = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
  const atIndex = blockTextBeforeCursor.lastIndexOf('@');
  const hashIndex = blockTextBeforeCursor.lastIndexOf('#');
  const triggerIndex = Math.max(atIndex, hashIndex);

  if (triggerIndex < 0) {
    return null;
  }

  const symbol = blockTextBeforeCursor.charAt(triggerIndex);
  const query = blockTextBeforeCursor.slice(triggerIndex + 1);
  if (symbol === '#' && /^[a-f\d]{6}(?:[a-f\d]{2})?(?:\W|$)/i.test(query)) return null;
  if (/[\s@#\uFFFC]/.test(query) || (symbol === '@' && /[,!?;:，。！？；：]/.test(query))) {
    return null;
  }

  return {
    open: true,
    symbol,
    query,
    start: $from.start() + triggerIndex,
    end: from,
  };
};

const getActiveMentionState = (editorInstance) => {
  if (!editorInstance || editorInstance.isDestroyed) {
    return null;
  }
  return getActiveMentionStateFromSelection(editorInstance.state.selection);
};

const getMentionPanelPosition = (editorInstance, containerElement, panelElement, symbol) => {
  if (!editorInstance || editorInstance.isDestroyed || !containerElement) {
    return {
      left: MENTION_PANEL_EDGE_OFFSET,
      top: 8,
    };
  }

  try {
    const { from } = editorInstance.state.selection;
    const caretCoordinates = editorInstance.view.coordsAtPos(from);
    const containerRect = containerElement.getBoundingClientRect();
    if (symbol === '#') {
      const chat = containerElement.closest('.chat-panel__content')?.getBoundingClientRect();
      const position = getReferencePanelPosition(caretCoordinates, {
        left: Math.max(0, containerRect.left) + MENTION_PANEL_EDGE_OFFSET,
        right: Math.min(window.innerWidth, containerRect.right) - MENTION_PANEL_EDGE_OFFSET,
        top: Math.max(0, chat?.top ?? 0) + 8,
        bottom: Math.min(window.innerHeight, chat?.bottom ?? window.innerHeight) - 8,
      });
      return { ...position, left: position.left - containerRect.left, top: position.top - containerRect.top };
    }
    const panelWidth = panelElement?.offsetWidth || MENTION_PANEL_DEFAULT_WIDTH;
    const maxLeft = Math.max(
      MENTION_PANEL_EDGE_OFFSET,
      containerRect.width - panelWidth - MENTION_PANEL_EDGE_OFFSET
    );

    return {
      left: Math.min(
        Math.max(MENTION_PANEL_EDGE_OFFSET, caretCoordinates.left - containerRect.left),
        maxLeft
      ),
      top: Math.max(8, caretCoordinates.top - containerRect.top),
    };
  } catch (error) {
    return {
      left: MENTION_PANEL_EDGE_OFFSET,
      top: 8,
    };
  }
};

const insertInlineNodeAtView = (view, activeMentionState, nodeName, attrs) => {
  if (!view || !activeMentionState || !nodeName) return false;

  const inlineNodeType = view.state.schema.nodes[nodeName];
  if (!inlineNodeType) return false;

  const inlineNode = inlineNodeType.create(attrs);
  const fragment = Fragment.fromArray([inlineNode, view.state.schema.text(' ')]);
  const cursorPosition = activeMentionState.start + fragment.size;
  const transaction = view.state.tr.replaceWith(activeMentionState.start, activeMentionState.end, fragment);
  transaction.setSelection(TextSelection.create(transaction.doc, cursorPosition));

  view.dispatch(transaction.scrollIntoView());
  view.focus();
  return true;
};

const insertSkillMentionAtView = (view, activeMentionState, mentionLabel) => {
  if (!mentionLabel) return false;
  return insertInlineNodeAtView(view, activeMentionState, 'mention', {
    id: mentionLabel,
    label: mentionLabel,
  });
};

const insertFileReferenceAtView = (view, activeMentionState, file) => {
  if (!file?.uid) return false;
  return insertInlineNodeAtView(view, activeMentionState, 'fileReference', createFileReferenceAttrs(file));
};

const insertPresetReferenceAtView = (view, activeMentionState, item) => {
  if (!item?.insertText) return false;
  return insertInlineNodeAtView(view, activeMentionState, 'presetReference', item);
};

const serializeEditorBlock = (node, buildMarkdownLink, referencedFileUids) => {
  if (!node) return '';

  let output = '';
  node.forEach((child) => {
    if (child.type?.name === 'text' || child.type?.name === 'presetReference') {
      output += getInlineNodeText(child);
      return;
    }

    if (child.type?.name === 'mention') {
      output += getMentionText(child.attrs);
      return;
    }

    if (child.type?.name === 'fileReference') {
      if (child.attrs?.uid) {
        referencedFileUids.add(child.attrs.uid);
      }
      if (child.attrs?.slotId === DIGITAL_HUMAN_SELECTED_VOICE_ID_SLOT_ID) {
        output += child.attrs?.uid || child.attrs?.name || '音色id';
        return;
      }
      output += child.attrs?.url
        ? buildMarkdownLink(child.attrs.name || '附件', child.attrs.url)
        : getFileReferenceNodeText(child.attrs);
      return;
    }

    if (child.type?.name === DIGITAL_HUMAN_MOTION_PLACEHOLDER_NODE) {
      output += `[${child.attrs?.text || DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT}]`;
      return;
    }

    if (child.type?.name === 'hardBreak') {
      output += '\n';
      return;
    }

    output += serializeEditorBlock(child, buildMarkdownLink, referencedFileUids);
  });

  return output;
};

const serializeEditorMessage = (editor, buildMarkdownLink) => {
  if (!editor || editor.isDestroyed) {
    return { text: '', referencedFileUids: new Set() };
  }

  const referencedFileUids = new Set();
  const lines = [];
  editor.state.doc.forEach((block) => {
    lines.push(serializeEditorBlock(block, buildMarkdownLink, referencedFileUids));
  });

  return {
    text: lines.join('\n').trim(),
    referencedFileUids,
  };
};

const buildEditorDocument = (value, mentionRegex) => {
  const text = String(value || '');
  const lines = text.split('\n');

  const content = lines.map((line) => {
    if (!line) {
      return { type: 'paragraph' };
    }

    if (!mentionRegex) {
      return {
        type: 'paragraph',
        content: [{ type: 'text', text: line }],
      };
    }

    const inlineContent = [];
    let lastIndex = 0;
    mentionRegex.lastIndex = 0;
    let match = mentionRegex.exec(line);

    while (match) {
      const matchText = match[0];
      const matchIndex = match.index;
      const label = matchText.slice(1);

      if (matchIndex > lastIndex) {
        inlineContent.push({
          type: 'text',
          text: line.slice(lastIndex, matchIndex),
        });
      }

      inlineContent.push({
        type: 'mention',
        attrs: {
          id: label,
          label,
        },
      });

      lastIndex = matchIndex + matchText.length;
      match = mentionRegex.exec(line);
    }

    if (lastIndex < line.length) {
      inlineContent.push({
        type: 'text',
        text: line.slice(lastIndex),
      });
    }

    return inlineContent.length > 0
      ? { type: 'paragraph', content: inlineContent }
      : { type: 'paragraph' };
  });

  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph' }],
  };
};

const mapDocPositionToTextOffset = (editor, targetPosition) => {
  if (!editor || editor.isDestroyed) return 0;

  const { doc } = editor.state;
  let textOffset = 0;
  let result = null;

  doc.forEach((block, blockOffset, blockIndex) => {
    if (result !== null) return;

    const blockStart = blockOffset + 1;
    const blockEnd = blockStart + block.content.size;

    if (targetPosition <= blockStart) {
      result = textOffset;
      return;
    }

    block.forEach((child, childOffset) => {
      if (result !== null) return;

      const childStart = blockStart + childOffset;
      const childText = getInlineNodeText(child);
      const childLength = childText.length;

      if (child.isText) {
        const childEnd = childStart + childLength;
        if (targetPosition <= childEnd) {
          result = textOffset + Math.max(0, targetPosition - childStart);
          return;
        }
      } else {
        const childEnd = childStart + child.nodeSize;
        if (targetPosition <= childEnd) {
          result = textOffset + (targetPosition <= childStart ? 0 : childLength);
          return;
        }
      }

      textOffset += childLength;
    });

    if (result !== null) return;

    if (targetPosition <= blockEnd) {
      result = textOffset;
      return;
    }

    if (blockIndex < doc.childCount - 1) {
      textOffset += 1;
      if (targetPosition <= blockOffset + block.nodeSize) {
        result = textOffset;
      }
    }
  });

  if (result !== null) return result;
  return textOffset;
};

const mapTextOffsetToDocPosition = (editor, targetOffset) => {
  if (!editor || editor.isDestroyed) return 0;

  const text = getEditorPlainText(editor);
  const clampedOffset = Math.max(0, Math.min(Number(targetOffset) || 0, text.length));
  const { doc } = editor.state;
  let currentOffset = 0;
  let result = doc.content.size;

  doc.forEach((block, blockOffset, blockIndex) => {
    if (result !== doc.content.size) return;

    const blockStart = blockOffset + 1;
    const blockEnd = blockStart + block.content.size;

    if (clampedOffset <= currentOffset) {
      result = blockStart;
      return;
    }

    block.forEach((child, childOffset) => {
      if (result !== doc.content.size) return;

      const childStart = blockStart + childOffset;
      const childText = getInlineNodeText(child);
      const childLength = childText.length;

      if (child.isText) {
        if (clampedOffset <= currentOffset + childLength) {
          result = childStart + (clampedOffset - currentOffset);
          return;
        }
      } else {
        if (clampedOffset <= currentOffset) {
          result = childStart;
          return;
        }
        if (clampedOffset <= currentOffset + childLength) {
          result = childStart + child.nodeSize;
          return;
        }
      }

      currentOffset += childLength;
    });

    if (result !== doc.content.size) return;

    if (clampedOffset <= currentOffset) {
      result = blockEnd;
      return;
    }

    if (blockIndex < doc.childCount - 1) {
      if (clampedOffset <= currentOffset + 1) {
        result = blockEnd;
        return;
      }
      currentOffset += 1;
    }
  });

  return result;
};

const getVoiceSquareToolSendState = ({ input }) => {
  const text = String(input || '').trim();
  if (!text) {
    return { canSend: false, disabledReason: '必须输入一段文案' };
  }
  if (text.length > VOICE_SQUARE_TEXT_MAX_LENGTH) {
    return { canSend: false, disabledReason: `文案不能超过 ${VOICE_SQUARE_TEXT_MAX_LENGTH} 字` };
  }
  return { canSend: true };
};

const getDigitalHumanToolSendState = ({
  input,
  uploadedFiles = [],
  selectedMode = DEFAULT_DIGITAL_HUMAN_MODE,
  selectedAvatar = null,
}) => {
  const text = String(input || '').trim();
  if (!text) {
    return { canSend: false, disabledReason: '请输入数字人口播文案', isComplete: false };
  }

  const textLength = Array.from(text).length;
  const scriptModeLabel = isDigitalHumanLipsMode(selectedMode)
    ? '口型驱动'
    : isSeedanceDigitalHumanMode(selectedMode)
      ? '图片驱动'
      : '即梦图片驱动';
  const scriptMaxLength = isDigitalHumanLipsMode(selectedMode)
    ? DIGITAL_HUMAN_LIPS_SCRIPT_MAX_LENGTH
    : isSeedanceDigitalHumanMode(selectedMode)
      ? DIGITAL_HUMAN_SEEDANCE_SCRIPT_MAX_LENGTH
      : DIGITAL_HUMAN_JIMENG_SCRIPT_MAX_LENGTH;
  if (textLength < DIGITAL_HUMAN_SCRIPT_MIN_LENGTH || textLength > scriptMaxLength) {
    return {
      canSend: false,
      disabledReason: `${scriptModeLabel}文案需为 ${DIGITAL_HUMAN_SCRIPT_MIN_LENGTH}–${scriptMaxLength} 字，当前 ${textLength} 字`,
      isComplete: false,
    };
  }

  if (isDigitalHumanLipsMode(selectedMode)) {
    const hasVideoFile = (Array.isArray(uploadedFiles) ? uploadedFiles : []).some((item) => (
      String(item?.slotId || '').trim() === DIGITAL_HUMAN_VIDEO_SLOT_ID && isVideoFileType(item?.fileType)
    ));
    if (!hasVideoFile) {
      return { canSend: false, disabledReason: '请上传人物视频', isComplete: false };
    }
  } else {
    const hasAvatar = Boolean(
      normalizeDigitalHumanAvatarVoiceId(selectedAvatar?.voice_id)
      && normalizeDigitalHumanAvatarCoverUrl(selectedAvatar?.cover_url)
    );
    if (!hasAvatar) {
      return { canSend: false, disabledReason: '数字形象加载中，请稍候', isComplete: false };
    }
  }

  return { canSend: true, isComplete: true };
};

// 后端以「热度N」字符串徽章下发热度；前端拆出热度值渲染为红色 Flame 图标，其余徽章仍按促销文本展示。
const HEAT_BADGE_PATTERN = /^热度\s*(\d+)$/;
const MAX_HEAT_FLAMES = 5;
const parseModelHeatBadges = (badges) => {
  let heat = 0;
  const promoBadges = [];
  (Array.isArray(badges) ? badges : []).forEach((badge) => {
    const text = String(badge || '').trim();
    if (!text) return;
    const matched = text.match(HEAT_BADGE_PATTERN);
    if (matched) heat = Math.max(heat, Number(matched[1]));
    else promoBadges.push(text);
  });
  return { heat: Math.min(heat, MAX_HEAT_FLAMES), badges: promoBadges };
};

const renderHeatFlames = (heat) => (heat > 0 ? (
  <span className="chat-panel__model-option-heat" title={`热度${heat}`} aria-label={`热度${heat}`}>
    {Array.from({ length: heat }, (_, index) => (
      <Flame key={index} className="chat-panel__model-option-heat-icon" fill="currentColor" strokeWidth={1} aria-hidden="true" />
    ))}
  </span>
) : null);

// 悬浮卡行内关键对齐样式走 inline，确保不受客户端 CSS 缓存差异影响，文字确定性垂直居中。
const POPOVER_ROW_STYLE = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 };
const POPOVER_CELL_STYLE = { display: 'inline-flex', alignItems: 'center', height: 18, lineHeight: '18px' };
// 数字墨迹重心天然偏上，客户端观感偏高；按验收用 margin 将数值下移 2px 做光学补偿。
const POPOVER_VALUE_STYLE = { ...POPOVER_CELL_STYLE, marginTop: 4 };

const Composer = ({
  agentId,
  runtimeSessionId,
  session: sessionProp = null,
  sessionHasUserMessages = false,
  sessionFulfilled = false,
  historyLoading = false,
  beginnerGuideAiToolAreaRef = null,
  beginnerGuideModelPickerRef = null,
  beginnerGuideInputAreaRef = null,
  inputRef,
  restoreQueuedDraftRef,
  storageSendWaiting = false,
  input,
  setInput,
  handleSend,
  handleStop,
  sending = false,
  sessionSending = false,
  model,
  modelOptions = [],
  modelProviders = [],
  modelThinkingLevels = {},
  onModelThinkingLevelChange,
  modelListLoading = false,
  onModelChange,
  onOpenModelSettings,
  formatModelDisplayName,
}) => {
  const { agent } = useAgent(agentId || null);
  const [runtimeSession, setRuntimeSession] = React.useState(null);
  const session = runtimeSession || sessionProp;
  const [hasSkillMention, setHasSkillMention] = React.useState(false);
  const { visible: uploadCardsEligible, dismiss: dismissUploadCards } = useUploadCardVisibility({
    sessionId: sessionProp?.id || runtimeSessionId,
    resetVersion: sessionProp?.uploadCardIntroVersion || 0,
    hasUserMessages: sessionHasUserMessages,
    historyLoading,
    toolActive: hasSkillMention,
  });
  const restoredQueueOptionsRef = React.useRef(null);
  const [hasRestoredQueueDraft, setHasRestoredQueueDraft] = React.useState(false);
  const restoredQueueOwnerRef = React.useRef(null);
  const [uploadFileList, setUploadFileList] = React.useState([]);
  const [uploadedFileMeta, setUploadedFileMeta] = React.useState([]);
  const [skillExampleGroups, setSkillExampleGroups] = React.useState([]);
  const [skillExample, setSkillExample] = React.useState(null);
  const skillExampleEstimatedUsageText = formatSkillExampleEstimatedUsage(skillExample?.displayInfo?.estimated_usage);
  const [skillExampleLoading, setSkillExampleLoading] = React.useState(false);
  const [skillExampleError, setSkillExampleError] = React.useState('');
  const [activeSkillExampleSlot, setActiveSkillExampleSlot] = React.useState('');
  const skillExampleSnapshotRef = React.useRef(null);
  const skillExampleGenerationRef = React.useRef(0);
  const skillExampleUploadReservationsRef = React.useRef(new Map());
  const [skillExampleUploadsPending, setSkillExampleUploadsPending] = React.useState(0);
  const applySkillExampleRef = React.useRef(null);
  const skillExampleDetailRef = React.useRef(null);

  const [activeTool, setActiveTool] = React.useState(null);
  const [selectedAiWritePresetId, setSelectedAiWritePresetId] = React.useState(() => getDefaultAiWritePresetId());
  const [selectedDigitalHumanMode, setSelectedDigitalHumanMode] = React.useState(() => readPersistedDigitalHumanMode());
  const [selectedDigitalHumanAvatar, setSelectedDigitalHumanAvatar] = React.useState(null);
  const [selectedDigitalHumanPackagingTemplate, setSelectedDigitalHumanPackagingTemplate] = React.useState('');
  const [selectedImagePanModel, setSelectedImagePanModel] = React.useState(() => readPersistedImagePanModel());
  const [selectedImagePanResolution, setSelectedImagePanResolution] = React.useState(() => readPersistedImagePanResolution());
  const [selectedDraftResolution, setSelectedDraftResolution] = React.useState(() => readPersistedDraftResolution());
  const [selectedDraftDownloadIds, setSelectedDraftDownloadIds] = React.useState([]);
  const [selectedDraftModifyIds, setSelectedDraftModifyIds] = React.useState([]);
  const [selectedDraftInspectIds, setSelectedDraftInspectIds] = React.useState([]);
  const [selectedTextAddDraftIds, setSelectedTextAddDraftIds] = React.useState([]);
  const [textAddSettings, setTextAddSettings] = React.useState(DEFAULT_TEXT_ADD_SETTINGS);
  const [textAddInput, setTextAddInput] = React.useState('');
  const [selectedPresetAddDraftIds, setSelectedPresetAddDraftIds] = React.useState([]);
  const [selectedPresetAddPreset, setSelectedPresetAddPreset] = React.useState(null);
  const [presetAddSettings, setPresetAddSettings] = React.useState(DEFAULT_PRESET_ADD_SETTINGS);
  const [selectedAudioAddDraftIds, setSelectedAudioAddDraftIds] = React.useState([]);
  const [audioAddSettings, setAudioAddSettings] = React.useState(DEFAULT_AUDIO_ADD_SETTINGS);
  const [selectedImageAddDraftIds, setSelectedImageAddDraftIds] = React.useState([]);
  const [imageAddSettings, setImageAddSettings] = React.useState(DEFAULT_IMAGE_ADD_SETTINGS);
  const [subtitleSettings, setSubtitleSettings] = React.useState(DEFAULT_SUBTITLE_SETTINGS);
  const [partSplitDialogOpen, setPartSplitDialogOpen] = React.useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = React.useState(false);
  const { openSubtitleStoryboard } = React.useContext(ChatTaskContext);
  React.useEffect(() => {
    if (!partSplitDialogOpen || !openSubtitleStoryboard) return;
    openSubtitleStoryboard('');
    setPartSplitDialogOpen(false);
  }, [partSplitDialogOpen, openSubtitleStoryboard]);
  const subtitleSendingRef = React.useRef(false);
  const [selectedVideoModel, setSelectedVideoModel] = React.useState(() => readPersistedVideoModel());
  const [selectedVideoGenerationMode, setSelectedVideoGenerationMode] = React.useState(() => readPersistedVideoGenerationMode());
  const [selectedVideoResolution, setSelectedVideoResolution] = React.useState(() => readPersistedVideoResolution());
  const [selectedVideoDuration, setSelectedVideoDuration] = React.useState(() => readPersistedVideoDuration());
  const [selectedVideoGenerateAudio, setSelectedVideoGenerateAudio] = React.useState(() => readPersistedVideoGenerateAudio());
  const [selectedVideoSeedanceOffline, setSelectedVideoSeedanceOffline] = React.useState(() => readPersistedVideoSeedanceOffline());
  const [selectedVideoSuperResolve, setSelectedVideoSuperResolve] = React.useState(() => readPersistedVideoSuperResolve());
  const [videoCapabilityModels, setVideoCapabilityModels] = React.useState([]);
  const [selectedVoiceLibraryItem, setSelectedVoiceLibraryItem] = React.useState(() =>
    getInitialSelectedVoiceLibraryItem()
  );
  const [voiceConversionPricing, setVoiceConversionPricing] = React.useState(null);
  const [musicGenerateQuote, setMusicGenerateQuote] = React.useState(null);
  const [voiceLibraryAnchorElement, setVoiceLibraryAnchorElement] = React.useState(null);
  const musicVoicePickHandlerRef = React.useRef(null);
  const musicVoiceLib = useVoiceLib({
    lockedProvider: 'volc2.0',
    onPick: (item) => {
      musicVoicePickHandlerRef.current?.(item);
    },
  });
  const voiceConversionVoiceLib = useVoiceLib({
    lockedProvider: 'elevenlabs',
    onPick: (item) => {
      musicVoicePickHandlerRef.current?.(item);
    },
  });
  const MUSIC_REFERENCE_VOICE_SLOT_ID = 'music_reference_voice_id';
  const [selectedSpeechModel, setSelectedSpeechModel] = React.useState('');
  const [modelPickerOpen, setModelPickerOpen] = React.useState(false);
  const [modelPickerEpoch, setModelPickerEpoch] = React.useState(0);
  const modelPickerOpenRef = React.useRef(false);
  const modelPickerDismissedRef = React.useRef(false);
  // 供应商切换弹层（对齐 ZCode 触发器右箭头二级菜单）。
  const [providerMenuOpen, setProviderMenuOpen] = React.useState(false);
  const [hoveredModelCard, setHoveredModelCard] = React.useState(null);
  const [skillsLoading, setSkillsLoading] = React.useState(true);
  const [skillsError, setSkillsError] = React.useState('');
  const [skills, setSkills] = React.useState([]);
  const [workspaceReferenceTrees, setWorkspaceReferenceTrees] = React.useState({});
  const referenceGeneration = React.useRef(0);
  const pendingReferenceFolders = React.useRef(new Set());
  const [referenceRootStatus, setReferenceRootStatus] = React.useState({});
  const [referenceFolderStatus, setReferenceFolderStatus] = React.useState({});
  const [referenceTreesLoading, setReferenceTreesLoading] = React.useState(false);
  const [referenceTreesError, setReferenceTreesError] = React.useState('');
  const [expandedReferenceNodeKeys, setExpandedReferenceNodeKeys] = React.useState(() => new Set());
  const [mentionState, setMentionState] = React.useState({
    open: false,
    symbol: '',
    query: '',
    start: -1,
    end: -1,
    activeIndex: 0,
  });
  const { t } = useTranslation();
  const [referenceTab, setReferenceTab] = React.useState('files');
  const referencePresetTab = referenceTab !== 'files';
  React.useEffect(() => {
    const invalidate = () => {
      setWorkspaceReferenceTrees({});
      setExpandedReferenceNodeKeys(new Set());
      setMentionState((previous) => ({ ...previous, open: false }));
    };
    window.addEventListener('workspace-renamed', invalidate);
    return () => window.removeEventListener('workspace-renamed', invalidate);
  }, []);
  const [mentionPanelPosition, setMentionPanelPosition] = React.useState({
    left: MENTION_PANEL_EDGE_OFFSET,
    top: 8,
  });
  const mentionCloseTimerRef = React.useRef(null);
  const dragCounterRef = React.useRef(0);
  const latestInputRef = React.useRef(String(input || ''));
  const pendingSkillExamplePromptRef = React.useRef(null);
  const queueFilesForUploadRef = React.useRef(() => {});
  const latestMentionStateRef = React.useRef(mentionState);
  const latestFilteredSkillsRef = React.useRef([]);
  const latestSkillsRef = React.useRef(skills);
  const latestUploadedFileMetaRef = React.useRef(uploadedFileMeta);
  const latestReferenceSuggestionItemsRef = React.useRef([]);
  const latestReferencePresetItemsRef = React.useRef([]);
  const latestReferenceTabRef = React.useRef('files');
  // 会话草稿缓存需要读取最新的工具/附件状态，统一走 ref 快照，避免闭包过期。
  const draftStateRef = React.useRef({});
  const draftSessionIdRef = React.useRef(String(sessionProp?.id || '').trim());
  const restoringDraftRef = React.useRef(false);
  const handleSendWithAttachmentsRef = React.useRef(() => {});
  const mentionPanelPointerDownRef = React.useRef(false);
  const requestUploadPickerRef = React.useRef(() => {});
  const toolbarUploadTriggerRef = React.useRef(null);
  const referenceUploadTriggerRef = React.useRef(null);
  const materialUploadTriggerRef = React.useRef(null);
  const musicPlaceholderUploadInputRef = React.useRef(null);
  const pendingTemplateSlotAutoReferenceRef = React.useRef('');
  const inputWrapRef = React.useRef(null);
  const mentionPanelRef = React.useRef(null);
  const modelHoverCardRef = React.useRef(null);
  const modelHoverCloseTimer = React.useRef(null);
  const cancelModelHoverClose = React.useCallback(() => clearTimeout(modelHoverCloseTimer.current), []);
  React.useEffect(() => () => clearTimeout(modelHoverCloseTimer.current), []);
  const toolContentScrollRef = React.useRef(null);
  const toolBarRef = React.useRef(null);
  const toolLeftRef = React.useRef(null);
  const toolRightRef = React.useRef(null);
  const [isDragActive, setIsDragActive] = React.useState(false);
  const [toolContentScrollState, setToolContentScrollState] = React.useState({
    isOverflowing: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
  const [toolContentMaxWidth, setToolContentMaxWidth] = React.useState(null);
  React.useEffect(() => {
    let active = true;
    getProjectPricing()
      .then((result) => {
        if (active) setVoiceConversionPricing(result || null);
      })
      .catch(() => {
        if (active) setVoiceConversionPricing(null);
      });
    return () => { active = false; };
  }, []);
  React.useEffect(() => {
    if (activeTool !== 'music-generate') return;
    let active = true;
    setMusicGenerateQuote(null);
    getTtsSpeechPrice(MUSIC_GENERATE_PRICE_QUERY)
      .then((quote) => {
        if (active) setMusicGenerateQuote(quote);
      })
      .catch(() => {
        if (active) setMusicGenerateQuote(null);
      });
    return () => { active = false; };
  }, [activeTool]);
  const workspaceConfig = React.useMemo(() => getWorkspaceConfig(session), [session]);
  const primarySkillWorkdir = React.useMemo(
    () => workspaceConfig.lockedPath,
    [workspaceConfig.lockedPath]
  );
  const workspaceReferenceRootLabel = React.useMemo(
    () => getBaseName(primarySkillWorkdir) || '工作空间',
    [primarySkillWorkdir]
  );
  const videoCapabilityMap = React.useMemo(() => videoCapabilityModels.reduce((acc, item) => {
    const key = String(item?.model || '').trim();
    if (!key) return acc;
    acc[key] = item;
    return acc;
  }, {}), [videoCapabilityModels]);
  const activeVideoCapability = React.useMemo(
    () => videoCapabilityMap[String(selectedVideoModel || '').trim()] || null,
    [selectedVideoModel, videoCapabilityMap]
  );
  const inputPlaceholder =
    activeTool === 'digital-human'
      ? '请输入文案'
      : activeTool === 'draft'
        ? '输入草稿名'
        : activeTool === 'draft-modify'
          ? '输入新草稿名'
        : activeTool === 'reverse-prompt'
          ? REVERT_PROMPT_HINT
        : activeTool === 'video-understand'
          ? VIDEO_UNDERSTAND_HINT
        : activeTool === 'text-add'
          ? ''
        : activeTool === 'preset-add'
          ? ''
        : activeTool === 'image-add'
          ? ''
        : activeTool === 'draft-inspect'
          ? '输入你想查看草稿的内容，例如查看某个文案的字体或者查看图片是否是画中画'
        : activeTool === 'draft-export'
          ? ''
        : activeTool === 'image-pan'
          ? '描述你想要的图片，或者选择本地图片后修改'
        : activeTool === 'voice-square'
          ? '请输入文案'
        : activeTool === 'music-generate'
          ? '描述你想生成的音频，例如人声、音乐、环境声和音效'
        : activeTool === 'voice-conversion'
          ? '选择音频/视频和音色ID后发送'
          : activeTool === 'ai-video'
            ? '描述你想要的视频'
            : getConversationPlaceholder({
              messages: sessionProp?.messages || [],
              sending: sessionSending || sending,
              historyLoading,
              fulfilled: sessionFulfilled,
            });
  const isDefaultAttachmentMode = !activeTool && !skillExample && skillExampleGroups.length === 0;
  const attachmentPurposeGroups = React.useMemo(() => (
    isDefaultAttachmentMode ? buildAttachmentPurposeGroups(uploadedFileMeta) : null
  ), [isDefaultAttachmentMode, uploadedFileMeta]);
  const [activeAttachmentPurposeGroup, setActiveAttachmentPurposeGroup] = React.useState('');
  const showAttachmentUploadCards = uploadCardsEligible && isDefaultAttachmentMode && !attachmentPurposeGroups
    && uploadFileList.length === 0 && uploadedFileMeta.length === 0
    && !templatePickerOpen && !partSplitDialogOpen;
  const inputEditorHidden = ['text-add', 'recognize-subtitle', 'audio-add', 'image-add', 'voice-conversion'].includes(activeTool);
  const showVoiceSquareTextTemplates = activeTool === 'voice-square' && !String(input || '').trim();

  requestUploadPickerRef.current = (slotId = '', anchorElement = null) => {
    pendingTemplateSlotAutoReferenceRef.current = slotId || '';
    const exampleGroup = !activeTool && skillExampleGroups.find((group) => group.slotId === (slotId || activeSkillExampleSlot));
    if (exampleGroup) pendingTemplateSlotAutoReferenceRef.current = exampleGroup.slotId;
    if (exampleGroup && musicPlaceholderUploadInputRef.current) {
      const inputEl = musicPlaceholderUploadInputRef.current;
      inputEl.setAttribute('accept', getSkillExampleUploadAccept(exampleGroup.kind));
      inputEl.value = '';
      inputEl.click();
      return;
    }
    if ((activeTool === 'music-generate' || activeTool === 'voice-conversion' || activeTool === 'digital-human') && slotId) {
      const placeholderConfig = activeTool === 'voice-conversion'
        ? VOICE_CONVERSION_PLACEHOLDER_CONFIG
        : activeTool === 'digital-human'
          ? DIGITAL_HUMAN_PLACEHOLDER_CONFIG
          : MUSIC_GENERATE_PLACEHOLDER_CONFIG;
      const placeholder = placeholderConfig.find((item) => String(item.key) === String(slotId));
      const slotKind = placeholder?.kind;
      if (slotKind === 'voice') {
        setVoiceLibraryAnchorElement(anchorElement || inputWrapRef.current);
        const targetVoiceLib = activeTool === 'voice-conversion' ? voiceConversionVoiceLib : musicVoiceLib;
        targetVoiceLib.setVoiceLibraryOpen?.(true);
        return;
      }
      const slotAccept = activeTool === 'music-generate'
        ? slotKind === 'audio' ? MUSIC_REFERENCE_RULES.audioAccept : MUSIC_IMAGE_ACCEPT
        : slotKind === 'audio'
        ? 'audio/*'
        : slotKind === 'image'
          ? 'image/*'
          : slotKind === 'video'
            ? 'video/*'
          : slotKind === 'media'
            ? 'audio/*,video/*'
          : '';
      const inputEl = musicPlaceholderUploadInputRef.current;
      if (inputEl) {
        if (slotAccept) inputEl.setAttribute('accept', slotAccept);
        else inputEl.removeAttribute('accept');
        inputEl.value = '';
        inputEl.click();
        return;
      }
    }
    toolbarUploadTriggerRef.current?.click?.();
  };

  const handleMusicPlaceholderInputChange = React.useCallback((event) => {
    const picked = Array.from(event?.target?.files || []);
    event.target.value = '';
    if (picked.length === 0) return;
    queueFilesForUploadRef.current?.(picked);
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    const loadVideoCapabilities = async () => {
      try {
        const result = await getVideoGenerationCapabilities({ includePrices: true });
        const models = Array.isArray(result?.models) ? result.models : [];
        if (!cancelled) {
          setVideoCapabilityModels(models);
        }
      } catch (_error) {
        if (!cancelled) {
          setVideoCapabilityModels([]);
        }
      }
    };

    void loadVideoCapabilities();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    const loadRuntimeSession = async () => {
      const targetSessionId = String(runtimeSessionId || '').trim();
      if (!targetSessionId || typeof window?.electronAPI?.cherryChatStream?.getSession !== 'function') {
        setRuntimeSession(null);
        return;
      }
      try {
        const result = await window.electronAPI.cherryChatStream.getSession(targetSessionId);
        if (cancelled) return;
        setRuntimeSession(result?.ok ? result.session || null : null);
      } catch (_error) {
        if (!cancelled) {
          setRuntimeSession(null);
        }
      }
    };

    void loadRuntimeSession();
    return () => {
      cancelled = true;
    };
  }, [runtimeSessionId]);

  React.useEffect(() => {
    const api = window?.electronAPI?.agentSessionStream;
    const targetSessionId = String(runtimeSessionId || '').trim();
    if (!targetSessionId || typeof api?.onSessionChanged !== 'function') return undefined;

    return api.onSessionChanged((payload) => {
      if (payload?.reason === 'token-stats') return;
      if (String(payload?.sessionId || '').trim() !== targetSessionId) return;
      void (async () => {
        try {
          const result = await window.electronAPI.cherryChatStream.getSession(targetSessionId);
          setRuntimeSession(result?.ok ? result.session || null : null);
        } catch (_error) {
          setRuntimeSession(null);
        }
      })();
    });
  }, [runtimeSessionId]);

  React.useEffect(() => {
    let cancelled = false;
    let removeSkillsChangedListener = null;
    const loadSkills = async () => {
      const api = window?.electronAPI?.agentSkills;
      if (!runtimeSessionId && !agentId) {
        if (!cancelled) {
          setSkills([]);
          setSkillsError('');
          setSkillsLoading(false);
        }
        return;
      }
      if (!api || typeof api.listLocal !== 'function') {
        if (!cancelled) {
          setSkills([]);
          setSkillsError('技能服务不可用');
          setSkillsLoading(false);
        }
        return;
      }

      setSkillsLoading(true);
      setSkillsError('');
      try {
        const result = await api.listLocal({ workdir: '__global_skills__' });
        if (cancelled) return;
        if (!result?.ok) {
          setSkills([]);
          setSkillsError(result?.error || '加载技能失败');
          return;
        }
        const nextSkills = Array.isArray(result.skills) ? result.skills : [];
        const normalizedSkills = nextSkills.map((skill) => {
          const localSkillRoot = normalizePath(String(skill?.path || '').trim());

          return localSkillRoot ? { ...skill, __skillRoot: localSkillRoot } : skill;
        });
        setSkills(normalizedSkills);
      } catch (error) {
        if (!cancelled) {
          setSkills([]);
          setSkillsError(error?.message || '加载技能失败');
        }
      } finally {
        if (!cancelled) {
          setSkillsLoading(false);
        }
      }
    };
    const handleSkillStoreUpdated = () => {
      void loadSkills();
    };
    window.addEventListener('skill-store-updated', handleSkillStoreUpdated);
    loadSkills();
    const api = window?.electronAPI?.agentSkills;
    if (agentId && api && typeof api.onChanged === 'function') {
      void api.subscribeChanges({ agentId }).catch(() => {});
      removeSkillsChangedListener = api.onChanged((payload) => {
        if (payload?.agentId && payload.agentId !== agentId) return;
        void loadSkills();
      });
    }
    return () => {
      cancelled = true;
      if (typeof removeSkillsChangedListener === 'function') {
        removeSkillsChangedListener();
      }
      if (agentId && api && typeof api.unsubscribeChanges === 'function') {
        void api.unsubscribeChanges({ agentId }).catch(() => {});
      }
      window.removeEventListener('skill-store-updated', handleSkillStoreUpdated);
    };
  }, [agentId, runtimeSessionId]);

  React.useEffect(() => () => {
    if (mentionCloseTimerRef.current) {
      window.clearTimeout(mentionCloseTimerRef.current);
    }
  }, []);

  React.useEffect(() => {
    latestInputRef.current = String(input || '');
  }, [input]);

  const closeMentionPanel = React.useCallback(() => {
    setMentionState((prev) => ({ ...prev, open: false, symbol: '', query: '', start: -1, end: -1, activeIndex: 0 }));
  }, []);

  const cancelMentionClose = React.useCallback(() => {
    if (mentionCloseTimerRef.current) {
      window.clearTimeout(mentionCloseTimerRef.current);
      mentionCloseTimerRef.current = null;
    }
  }, []);

  const mentionHighlightRegex = React.useMemo(() => {
    return buildSkillMentionHighlightRegex([
      ...skills.map((skill) => getSkillMentionLabel(skill)), skillExample?.skillName,
    ]);
  }, [skills, skillExample?.skillName]);

  const updateMentionPanelPosition = React.useCallback((editorInstance, symbol) => {
    const next = getMentionPanelPosition(editorInstance, inputWrapRef.current, mentionPanelRef.current, symbol);
    setMentionPanelPosition((prev) => (
      prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height
        ? prev
        : next
    ));
  }, []);

  const setReferenceIndex = React.useCallback((activeIndex) => {
    setMentionState((previous) => ({ ...previous, activeIndex }));
  }, []);

  const syncMentionState = React.useCallback((editorInstance) => {
    const nextMentionState = getActiveMentionState(editorInstance);
    if (!nextMentionState) {
      closeMentionPanel();
      return;
    }

    updateMentionPanelPosition(editorInstance, nextMentionState.symbol);
    setMentionState((prev) => ({
      ...prev,
      ...nextMentionState,
      activeIndex: prev.open && prev.symbol === nextMentionState.symbol && prev.query === nextMentionState.query ? prev.activeIndex : 0,
    }));
  }, [closeMentionPanel, updateMentionPanelPosition]);

  const filteredSkills = React.useMemo(() => {
    if (mentionState.symbol !== '@') return skills;
    const query = String(mentionState.query || '').trim().toLowerCase();
    if (!query) return skills;
    return skills.filter((skill) => getSkillMentionLabel(skill).toLowerCase().startsWith(query));
  }, [mentionState.query, mentionState.symbol, skills]);

  const filteredUploadedFiles = React.useMemo(() => {
    const query = String(mentionState.query || '').trim().toLowerCase();
    const source = Array.isArray(uploadedFileMeta) ? uploadedFileMeta : [];
    if (mentionState.symbol !== '#') return source;
    if (!query) return source;
    return source.filter((file) => (
      String(file?.name || '').toLowerCase().includes(query)
    ));
  }, [mentionState.query, mentionState.symbol, uploadedFileMeta]);

  React.useLayoutEffect(() => {
    latestMentionStateRef.current = mentionState;
  }, [mentionState]);

  React.useEffect(() => {
    latestFilteredSkillsRef.current = filteredSkills;
  }, [filteredSkills]);

  React.useEffect(() => {
    latestSkillsRef.current = skills;
  }, [skills]);

  React.useEffect(() => {
    latestUploadedFileMetaRef.current = uploadedFileMeta;
  }, [uploadedFileMeta]);

  // 未发送草稿按会话隔离：切走时把文本、附件、快捷工具状态存进内存缓存，
  // 切回时原样恢复；不持久化，发送成功即清除。
  const chatSessionId = String(sessionProp?.id || '').trim();
  draftStateRef.current = {
    input,
    uploadFileList,
    uploadedFileMeta,
    activeTool,
    selectedAiWritePresetId,
    selectedDraftResolution,
    selectedDraftDownloadIds,
    selectedDraftModifyIds,
    selectedDraftInspectIds,
    selectedTextAddDraftIds,
    textAddSettings,
    textAddInput,
    selectedPresetAddDraftIds,
    selectedPresetAddPreset,
    presetAddSettings,
    selectedAudioAddDraftIds,
    audioAddSettings,
    selectedImageAddDraftIds,
    imageAddSettings,
    subtitleSettings,
    selectedImagePanModel,
    selectedImagePanResolution,
    selectedVideoModel,
    selectedVideoGenerationMode,
    selectedVideoResolution,
    selectedVideoDuration,
    selectedVideoGenerateAudio,
    selectedVideoSeedanceOffline,
    selectedVideoSuperResolve,
    selectedDigitalHumanMode,
    selectedDigitalHumanAvatar,
    selectedDigitalHumanPackagingTemplate,
    selectedVoiceLibraryItem,
    selectedSpeechModel,
    skillExample,
    skillExampleGroups,
    activeSkillExampleSlot,
    skillExampleSnapshot: skillExampleSnapshotRef.current,
    skillExampleDetail: skillExampleDetailRef.current,
    restoredQueueOptions: restoredQueueOptionsRef.current,
    restoredQueueOwner: restoredQueueOwnerRef.current,
    hasRestoredQueueDraft,
  };

  React.useEffect(() => {
    const generation = ++referenceGeneration.current;
    pendingReferenceFolders.current.clear();
    if (!mentionState.open || mentionState.symbol !== '#') return undefined;
    setWorkspaceReferenceTrees({});
    setExpandedReferenceNodeKeys(new Set());
    setReferenceFolderStatus({});
    setReferenceTreesLoading(true);
    setReferenceTreesError('');
    const query = String(mentionState.query || '').trim();
    const roots = [
      ...(primarySkillWorkdir ? [{
        key: `workspace-root:${primarySkillWorkdir}`,
        id: primarySkillWorkdir,
        setter: setWorkspaceReferenceTrees,
        load: () => loadLocalReferenceTree(primarySkillWorkdir, { excludeClaude: true, query }),
      }] : []),
    ];
    setReferenceRootStatus(Object.fromEntries(roots.map((root) => [root.key, '加载中...'])));
    const cancel = scheduleReferenceRoots(roots, {
      isCurrent: () => generation === referenceGeneration.current,
      publish: (key, nodes) => {
        const root = roots.find((item) => item.key === key);
        root.setter((prev) => ({ ...prev, [root.id]: nodes }));
        setReferenceRootStatus((prev) => ({ ...prev, [key]: '' }));
      },
      fail: (key, error) => {
        const text = error?.message || '加载引用失败';
        setReferenceRootStatus((prev) => ({ ...prev, [key]: `加载失败：${text}` }));
        setReferenceTreesError((prev) => prev ? `${prev}；${text}` : text);
      },
      complete: () => setReferenceTreesLoading(false),
    }, query ? 200 : 0);
    return () => { cancel(); referenceGeneration.current += 1; };
  }, [mentionState.open, mentionState.symbol, mentionState.query, primarySkillWorkdir]);

  const loadReferenceFolder = React.useCallback(async (node, rootPath, key) => {
    if (node.children !== undefined || pendingReferenceFolders.current.has(key)) return;
    const generation = referenceGeneration.current;
    pendingReferenceFolders.current.add(key);
    setReferenceFolderStatus((prev) => ({ ...prev, [key]: '加载中...' }));
    try {
      const children = await loadLocalReferenceTree(resolveListedEntryPath(rootPath, node.path));
      if (generation !== referenceGeneration.current) return;
      const update = (nodes) => replaceLazyTreeChildren(nodes, node.path, children);
      setWorkspaceReferenceTrees((prev) => Object.fromEntries(Object.entries(prev).map(([id, nodes]) =>
        [id, id === rootPath ? update(nodes) : nodes])));
      setReferenceFolderStatus((prev) => ({ ...prev, [key]: '' }));
    } catch (error) {
      if (generation === referenceGeneration.current) setReferenceFolderStatus((prev) => ({ ...prev, [key]: '加载失败，点击箭头重试' }));
    } finally {
      if (generation === referenceGeneration.current) pendingReferenceFolders.current.delete(key);
    }
  }, []);

  const updateToolContentScrollState = React.useCallback(() => {
    const element = toolContentScrollRef.current;
    if (!element) return;

    const maxScrollLeft = Math.max(0, element.scrollWidth - element.clientWidth);
    const isOverflowing = maxScrollLeft > TOOL_BAR_NAV_VISIBILITY_THRESHOLD;
    const nextState = {
      isOverflowing,
      canScrollLeft: isOverflowing && element.scrollLeft > 1,
      canScrollRight: isOverflowing && element.scrollLeft < maxScrollLeft - 1,
    };

    setToolContentScrollState((prev) => (
      prev.isOverflowing === nextState.isOverflowing
      && prev.canScrollLeft === nextState.canScrollLeft
      && prev.canScrollRight === nextState.canScrollRight
        ? prev
        : nextState
    ));
  }, []);

  const updateToolContentMaxWidth = React.useCallback(() => {
    const toolBarElement = toolBarRef.current;
    const toolRightElement = toolRightRef.current;
    if (!toolBarElement || !toolRightElement) return;

    const toolBarStyle = window.getComputedStyle(toolBarElement);
    const toolBarGap = Number.parseFloat(toolBarStyle.columnGap || toolBarStyle.gap || '0') || 0;
    const nextWidth = Math.max(
      0,
      toolBarElement.clientWidth
      - toolRightElement.offsetWidth
      - toolBarGap
      - TOOL_BAR_MIN_RIGHT_GAP
    );

    setToolContentMaxWidth((prev) => (
      Math.abs((prev || 0) - nextWidth) < 1 ? prev : nextWidth
    ));
  }, []);

  React.useEffect(() => {
    const element = toolContentScrollRef.current;
    if (!element) return undefined;

    updateToolContentScrollState();
    element.addEventListener('scroll', updateToolContentScrollState, { passive: true });

    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => {
        updateToolContentScrollState();
      });
      observer.observe(element);
      if (element.firstElementChild) {
        observer.observe(element.firstElementChild);
      }
    }

    window.addEventListener('resize', updateToolContentScrollState);

    return () => {
      element.removeEventListener('scroll', updateToolContentScrollState);
      observer?.disconnect();
      window.removeEventListener('resize', updateToolContentScrollState);
    };
  }, [activeTool, updateToolContentScrollState]);

  React.useEffect(() => {
    const toolBarElement = toolBarRef.current;
    const toolLeftElement = toolLeftRef.current;
    const toolRightElement = toolRightRef.current;
    if (!toolBarElement || !toolLeftElement || !toolRightElement) return undefined;

    updateToolContentMaxWidth();
    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => {
        updateToolContentMaxWidth();
      });
      observer.observe(toolBarElement);
      observer.observe(toolLeftElement);
      observer.observe(toolRightElement);
    }

    window.addEventListener('resize', updateToolContentMaxWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateToolContentMaxWidth);
    };
  }, [activeTool, model, updateToolContentMaxWidth]);

  const handleToolContentScroll = React.useCallback((direction) => {
    const element = toolContentScrollRef.current;
    if (!element) return;

    element.scrollBy({
      left: direction * TOOL_BAR_SCROLL_STEP,
      behavior: 'smooth',
    });
  }, []);

  const fileReferenceExtension = React.useMemo(() => (
    createFileReferenceExtension({
      uploadedFilesRef: latestUploadedFileMetaRef,
      requestUploadPickerRef,
    })
  ), []);
  const aiWriteFieldPlaceholderExtension = React.useMemo(
    () => createAiWriteFieldPlaceholderExtension(),
    []
  );
  const digitalHumanScriptPlaceholderExtension = React.useMemo(
    () => createDigitalHumanScriptPlaceholderExtension(),
    []
  );
  const digitalHumanMotionPlaceholderExtension = React.useMemo(
    () => createDigitalHumanMotionPlaceholderExtension(),
    []
  );

  React.useEffect(() => () => {
    [...latestUploadedFileMetaRef.current, ...(skillExampleSnapshotRef.current?.files || [])].forEach((item) => {
      revokeLocalObjectUrl(item?.localThumbUrl);
    });
  }, []);

  const referenceQuery = React.useMemo(
    () => String(mentionState.query || '').trim().toLowerCase(),
    [mentionState.query]
  );
  const presetReferences = usePresetReferences(mentionState.open && mentionState.symbol === '#', referenceQuery);
  const presetReferenceFiles = React.useMemo(() => presetReferences.items.map((node) => (
    createLocalReferenceFile({ rootPath: presetReferences.root, node, sourceType: 'preset', sourceLabel: '剪映预设' })
  )), [presetReferences.items, presetReferences.root]);
  const filteredWorkspaceReferenceNodes = React.useMemo(
    () => filterTreeNodesByQuery(workspaceReferenceTrees[primarySkillWorkdir] || [], referenceQuery),
    [primarySkillWorkdir, referenceQuery, workspaceReferenceTrees]
  );
  const filteredLocalReferenceFiles = React.useMemo(() => {
    const forceExpanded = Boolean(referenceQuery);
    const localFiles = [];

    const workspaceRootNodeKey = `workspace-root:${primarySkillWorkdir}`;
    if (primarySkillWorkdir) localFiles.push(createLocalReferenceFile({ rootPath: primarySkillWorkdir, node: { path: '', name: workspaceReferenceRootLabel, type: 'directory' }, sourceType: 'workspace', sourceLabel: workspaceReferenceRootLabel }));
    if (primarySkillWorkdir && (forceExpanded || expandedReferenceNodeKeys.has(workspaceRootNodeKey))) {
      localFiles.push(
        ...collectVisibleTreeFiles(filteredWorkspaceReferenceNodes, primarySkillWorkdir, workspaceRootNodeKey, expandedReferenceNodeKeys, {
          forceExpanded,
          sourceType: 'workspace',
          sourceLabel: workspaceReferenceRootLabel,
        })
      );
    }

    localFiles.push(...presetReferenceFiles);

    return localFiles;
  }, [
    expandedReferenceNodeKeys,
    presetReferenceFiles,
    filteredWorkspaceReferenceNodes,
    primarySkillWorkdir,
    referenceQuery,
    workspaceReferenceRootLabel,
  ]);
  const referenceCatalog = useReferenceCatalog(
    mentionState.open && mentionState.symbol === '#', referenceTab, referenceQuery, t
  );
  const referencePresetItems = referenceCatalog.items;
  const activeSuggestionItems = mentionState.symbol === '#'
    ? (referencePresetTab
      ? referencePresetItems
      : [...filteredUploadedFiles, ...filteredLocalReferenceFiles])
    : filteredSkills;

  React.useLayoutEffect(() => {
    latestReferenceSuggestionItemsRef.current = filteredLocalReferenceFiles;
  }, [filteredLocalReferenceFiles]);

  React.useLayoutEffect(() => {
    latestReferencePresetItemsRef.current = referencePresetItems;
    latestReferenceTabRef.current = referenceTab;
  }, [referencePresetItems, referenceTab]);

  React.useEffect(() => {
    if (!mentionState.open) return;
    if (activeSuggestionItems.length === 0) {
      setMentionState((prev) => ({ ...prev, activeIndex: 0 }));
      return;
    }
    if (mentionState.activeIndex > activeSuggestionItems.length - 1) {
      setMentionState((prev) => ({ ...prev, activeIndex: 0 }));
    }
  }, [activeSuggestionItems.length, mentionState.activeIndex, mentionState.open]);

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        codeBlock: false,
        horizontalRule: false,
        link: false,
      }),
      Mention.extend({
        renderText({ node }) {
          return getMentionText(node.attrs);
        },
        renderHTML({ node, HTMLAttributes }) {
          return [
            'span',
            mergeAttributes(HTMLAttributes, {
              'data-type': 'mention',
              class: 'chat-panel__input-mention-token chat-panel__input-mention-token--skill',
            }),
            getMentionText(node.attrs),
          ];
        },
      }).configure({
        HTMLAttributes: {
          class: 'chat-panel__input-mention-token chat-panel__input-mention-token--skill',
        },
      }),
      aiWriteFieldPlaceholderExtension,
      digitalHumanScriptPlaceholderExtension,
      digitalHumanMotionPlaceholderExtension,
      fileReferenceExtension,
      PresetReference,
      PresetText.configure({ t }),
    ],
    editorProps: {
      attributes: {
        class: 'chat-panel__input-prosemirror',
      },
      handleKeyDown: (view, event) => {
        if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return false;
        const selectionMention = getActiveMentionStateFromSelection(view.state.selection);
        // Escape leaves the literal # in the document, but its suggestions are no longer visible.
        const liveMentionState = selectionMention?.symbol === '#' && !latestMentionStateRef.current.open
          ? null
          : selectionMention;
        const liveFilteredSkills = liveMentionState?.symbol === '@'
          ? latestSkillsRef.current.filter((skill) => {
            const liveQuery = String(liveMentionState.query || '').trim().toLowerCase();
            if (!liveQuery) return true;
            return getSkillMentionLabel(skill).toLowerCase().startsWith(liveQuery);
          })
          : [];
        const liveSuggestionItems = liveMentionState?.symbol === '#'
          ? (latestReferenceTabRef.current !== 'files'
            ? latestReferencePresetItemsRef.current
            : [...latestUploadedFileMetaRef.current.filter((file) => {
              const liveQuery = String(liveMentionState.query || '').trim().toLowerCase();
              if (!liveQuery) return true;
              return String(file?.name || '').toLowerCase().includes(liveQuery);
            }), ...latestReferenceSuggestionItemsRef.current])
          : liveFilteredSkills;

        if (liveMentionState?.open) {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setMentionState((prev) => ({
              ...prev,
              activeIndex: liveSuggestionItems.length > 0 ? (prev.activeIndex + 1) % liveSuggestionItems.length : 0,
            }));
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            setMentionState((prev) => ({
              ...prev,
              activeIndex: liveSuggestionItems.length > 0
                ? (prev.activeIndex - 1 + liveSuggestionItems.length) % liveSuggestionItems.length
                : 0,
            }));
            return true;
          }
          if ((event.key === 'Enter' || event.key === 'Tab') && liveSuggestionItems.length > 0) {
            event.preventDefault();
            const activeIndex = latestMentionStateRef.current?.activeIndex || 0;
            const activeItem = liveSuggestionItems[activeIndex] || liveSuggestionItems[0];

            if (liveMentionState.symbol === '@') {
              if (insertSkillMentionAtView(view, liveMentionState, getSkillMentionLabel(activeItem))) {
                closeMentionPanel();
                return true;
              }
            }

            if (liveMentionState.symbol === '#') {
              if (latestReferenceTabRef.current !== 'files') {
                if (insertPresetReferenceAtView(view, liveMentionState, activeItem)) {
                  closeMentionPanel();
                  return true;
                }
              } else if (insertFileReferenceAtView(view, liveMentionState, activeItem)) {
                closeMentionPanel();
                return true;
              }
            }
          }
          if (event.key === 'Escape' || (liveMentionState.symbol === '#' && event.key === 'Enter' && !event.shiftKey)) {
            event.preventDefault();
            closeMentionPanel();
            return true;
          }
        }

        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          handleSendWithAttachmentsRef.current();
          return true;
        }

        return false;
      },
      handlePaste: (_, event) => {
        const clipboardItems = Array.from(event.clipboardData?.items || []);
        const files = clipboardItems
          .filter((item) => item.kind === 'file')
          .map((item) => item.getAsFile())
          .filter(Boolean);
        const fallbackFiles = Array.from(event.clipboardData?.files || []).filter(Boolean);
        const pastedFiles = files.length > 0 ? files : fallbackFiles;
        if (pastedFiles.length === 0) return false;
        event.preventDefault();
        queueFilesForUploadRef.current(pastedFiles, { followActivePurpose: true });
        return true;
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      const nextText = getEditorPlainText(currentEditor);
      if (pendingSkillExamplePromptRef.current === null && nextText !== latestInputRef.current) {
        latestInputRef.current = nextText;
        setInput(nextText);
      }
      syncMentionState(currentEditor);
    },
    onSelectionUpdate: ({ editor: currentEditor }) => {
      syncMentionState(currentEditor);
    },
    onBlur: () => {
      if (mentionPanelPointerDownRef.current) {
        mentionPanelPointerDownRef.current = false;
        return;
      }
      mentionCloseTimerRef.current = window.setTimeout(() => {
        closeMentionPanel();
      }, SKILL_MENTION_CLOSE_DELAY);
    },
    onFocus: ({ editor: currentEditor }) => {
      cancelMentionClose();
      syncMentionState(currentEditor);
    },
  });

  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;
    const syncSkillUsage = () => {
      let found = false;
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'mention') found = true;
      });
      setHasSkillMention(found);
    };
    syncSkillUsage();
    editor.on('transaction', syncSkillUsage);
    return () => editor.off('transaction', syncSkillUsage);
  }, [editor]);

  const captureComposerDraft = React.useCallback(() => {
    const state = draftStateRef.current;
    return {
      ...state,
      document: editor && !editor.isDestroyed ? editor.getJSON() : null,
    };
  }, [editor]);

  const restoreComposerDraft = React.useCallback((draft) => {
    const state = draft || {};
    setUploadFileList(Array.isArray(state.uploadFileList) ? state.uploadFileList : []);
    setUploadedFileMeta(Array.isArray(state.uploadedFileMeta) ? state.uploadedFileMeta : []);
    setActiveTool(state.activeTool || null);
    setSelectedAiWritePresetId(state.selectedAiWritePresetId || getDefaultAiWritePresetId());
    setSelectedDraftResolution(state.selectedDraftResolution || readPersistedDraftResolution());
    setSelectedDraftDownloadIds(state.selectedDraftDownloadIds || []);
    setSelectedDraftModifyIds(state.selectedDraftModifyIds || []);
    setSelectedDraftInspectIds(state.selectedDraftInspectIds || []);
    setSelectedTextAddDraftIds(state.selectedTextAddDraftIds || []);
    setTextAddSettings(state.textAddSettings || DEFAULT_TEXT_ADD_SETTINGS);
    setTextAddInput(state.textAddInput || '');
    setSelectedPresetAddDraftIds(state.selectedPresetAddDraftIds || []);
    setSelectedPresetAddPreset(state.selectedPresetAddPreset || null);
    setPresetAddSettings(state.presetAddSettings || DEFAULT_PRESET_ADD_SETTINGS);
    setSelectedAudioAddDraftIds(state.selectedAudioAddDraftIds || []);
    setAudioAddSettings(state.audioAddSettings || DEFAULT_AUDIO_ADD_SETTINGS);
    setSelectedImageAddDraftIds(state.selectedImageAddDraftIds || []);
    setImageAddSettings(state.imageAddSettings || DEFAULT_IMAGE_ADD_SETTINGS);
    setSubtitleSettings(state.subtitleSettings || DEFAULT_SUBTITLE_SETTINGS);
    setSelectedImagePanModel(state.selectedImagePanModel || readPersistedImagePanModel());
    setSelectedImagePanResolution(state.selectedImagePanResolution || readPersistedImagePanResolution());
    setSelectedVideoModel(state.selectedVideoModel || readPersistedVideoModel());
    setSelectedVideoGenerationMode(state.selectedVideoGenerationMode || readPersistedVideoGenerationMode());
    setSelectedVideoResolution(state.selectedVideoResolution || readPersistedVideoResolution());
    setSelectedVideoDuration(state.selectedVideoDuration || readPersistedVideoDuration());
    setSelectedVideoGenerateAudio(state.selectedVideoGenerateAudio ?? readPersistedVideoGenerateAudio());
    setSelectedVideoSeedanceOffline(state.selectedVideoSeedanceOffline ?? readPersistedVideoSeedanceOffline());
    setSelectedVideoSuperResolve(state.selectedVideoSuperResolve ?? readPersistedVideoSuperResolve());
    setSelectedDigitalHumanMode(state.selectedDigitalHumanMode || readPersistedDigitalHumanMode());
    setSelectedDigitalHumanAvatar(state.selectedDigitalHumanAvatar || null);
    setSelectedDigitalHumanPackagingTemplate(state.selectedDigitalHumanPackagingTemplate || '');
    setSelectedVoiceLibraryItem(state.selectedVoiceLibraryItem || getInitialSelectedVoiceLibraryItem());
    setSelectedSpeechModel(state.selectedSpeechModel || '');
    setSkillExample(state.skillExample || null);
    setSkillExampleGroups(Array.isArray(state.skillExampleGroups) ? state.skillExampleGroups : []);
    setActiveSkillExampleSlot(state.activeSkillExampleSlot || '');
    setSkillExampleLoading(false);
    setSkillExampleUploadsPending(0);
    setSkillExampleError('');
    skillExampleSnapshotRef.current = state.skillExampleSnapshot || null;
    skillExampleDetailRef.current = state.skillExampleDetail || null;
    pendingSkillExamplePromptRef.current = null;
    pendingSkillExampleModelRef.current = null;
    pendingTemplateSlotAutoReferenceRef.current = '';
    restoredQueueOptionsRef.current = state.restoredQueueOptions || null;
    restoredQueueOwnerRef.current = state.restoredQueueOwner || null;
    setHasRestoredQueueDraft(Boolean(state.hasRestoredQueueDraft));
    const nextInput = String(state.input || '');
    latestInputRef.current = nextInput;
    // 先标记再提交输入，确保 input 同步 effect 跳过本次纯文本重建。
    restoringDraftRef.current = true;
    setInput(nextInput);
    if (editor && !editor.isDestroyed) {
      const document = state.document || buildEditorDocument(nextInput, mentionHighlightRegex);
      editor.commands.setContent(document, { emitUpdate: false });
      editor.commands.blur();
    }
    closeMentionPanel();
  }, [editor, mentionHighlightRegex, closeMentionPanel, setInput]);

  React.useEffect(() => {
    const previousSessionId = draftSessionIdRef.current;
    if (previousSessionId === chatSessionId) return;
    draftSessionIdRef.current = chatSessionId;
    if (previousSessionId) {
      composerDraftCache.save(previousSessionId, captureComposerDraft());
    }
    restoreComposerDraft(composerDraftCache.take(chatSessionId));
  }, [chatSessionId, captureComposerDraft, restoreComposerDraft]);

  React.useEffect(() => {
    if (!mentionState.open || !editor || editor.isDestroyed) return undefined;

    let frame;
    const schedulePositionUpdate = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => updateMentionPanelPosition(editor, mentionState.symbol));
    };

    const scrollElement = editor.view.dom;
    const wrap = inputWrapRef.current;
    let observer;
    if (mentionState.symbol === '#' && wrap && typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(schedulePositionUpdate);
      observer.observe(wrap);
      const chat = wrap.closest('.chat-panel__content');
      if (chat) observer.observe(chat);
    }
    schedulePositionUpdate();
    scrollElement.addEventListener('scroll', schedulePositionUpdate);
    window.addEventListener('resize', schedulePositionUpdate);

    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      scrollElement.removeEventListener('scroll', schedulePositionUpdate);
      window.removeEventListener('resize', schedulePositionUpdate);
    };
  }, [editor, mentionState.open, mentionState.symbol, updateMentionPanelPosition]);

  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // 会话切换恢复草稿时已直接写入完整 document（含文件引用节点），
    // 这里跳过一次，避免用纯文本重建覆盖富文本内容。
    if (restoringDraftRef.current) {
      restoringDraftRef.current = false;
      return;
    }

    const currentText = getEditorPlainText(editor);
    const nextText = String(input || '');
    // A template can be applied between commits while input still contains the prior prompt.
    const pendingPrompt = pendingSkillExamplePromptRef.current;
    if (pendingPrompt !== null && nextText !== pendingPrompt) return;
    pendingSkillExamplePromptRef.current = null;
    if (currentText === nextText) return;

    const selection = {
      start: mapDocPositionToTextOffset(editor, editor.state.selection.from),
      end: mapDocPositionToTextOffset(editor, editor.state.selection.to),
    };

    editor.commands.setContent(buildEditorDocument(nextText, mentionHighlightRegex), { emitUpdate: false });

    const nextPlainText = getEditorPlainText(editor);
    const nextSelectionEnd = Math.min(selection.end, nextPlainText.length);
    const nextSelectionStart = Math.min(selection.start, nextSelectionEnd);
    const from = mapTextOffsetToDocPosition(editor, nextSelectionStart);
    const to = mapTextOffsetToDocPosition(editor, nextSelectionEnd);
    editor.commands.setTextSelection({ from, to });
  }, [editor, input, mentionHighlightRegex]);

  const attachmentPromptSessionReady = draftSessionIdRef.current === chatSessionId;
  useAttachmentPrompt({
    editor,
    files: uploadedFileMeta,
    enabled: isDefaultAttachmentMode && attachmentPromptSessionReady && pendingSkillExamplePromptRef.current === null,
    sessionId: chatSessionId,
    getText: getEditorPlainText,
    setText: (text) => {
      latestInputRef.current = text;
      setInput(text);
    },
    buildDocument: (text) => buildEditorDocument(text, mentionHighlightRegex),
  });

  React.useEffect(() => {
    if (!inputRef) return undefined;

    const controller = {
      insertLocalFileReference: (entry) => {
        if (!editor || editor.isDestroyed || !entry?.rootPath || !entry?.node) return false;
        const { from, to } = editor.state.selection;
        return insertFileReferenceAtView(editor.view, { start: from, end: to }, createLocalReferenceFile(entry));
      },
      insertDraftReference: (draft) => {
        if (!editor || editor.isDestroyed || !String(draft?.draftId || '').trim()) return false;
        const title = String(draft?.title || '').trim() || String(draft.draftId);
        const cover = draft?.cover ? toMediaSrc(draft.cover) : '';
        const { from, to } = editor.state.selection;
        return insertFileReferenceAtView(editor.view, { start: from, end: to }, {
          uid: `draft:${draft.draftId}`,
          name: title,
          // The draft id is the reference text; the title only labels the chip.
          sourcePath: String(draft.draftId),
          sourceType: 'draft',
          sourceLabel: '草稿',
          ...(cover ? { fileType: 'image/png', thumbnailUrl: cover, previewUrl: cover } : {}),
        });
      },
      focus: () => {
        if (!editor || editor.isDestroyed) return;
        editor.commands.focus();
      },
      blur: () => {
        editor?.view?.dom?.blur?.();
      },
      isFocused: () => Boolean(editor && !editor.isDestroyed && editor.isFocused),
      getSelectionRange: () => {
        if (!editor || editor.isDestroyed) {
          return { start: 0, end: 0 };
        }
        return {
          start: mapDocPositionToTextOffset(editor, editor.state.selection.from),
          end: mapDocPositionToTextOffset(editor, editor.state.selection.to),
        };
      },
      setSelectionRange: (start, end = start) => {
        if (!editor || editor.isDestroyed) return;
        const from = mapTextOffsetToDocPosition(editor, start);
        const to = mapTextOffsetToDocPosition(editor, end);
        editor.chain().focus().setTextSelection({ from, to }).run();
      },
      get value() {
        return getEditorPlainText(editor);
      },
      get selectionStart() {
        return this.getSelectionRange().start;
      },
      get selectionEnd() {
        return this.getSelectionRange().end;
      },
    };

    inputRef.current = controller;

    return () => {
      if (inputRef.current === controller) {
        inputRef.current = null;
      }
    };
  }, [editor, inputRef]);

  const insertSkillMention = React.useCallback((skill) => {
    const mentionLabel = getSkillMentionLabel(skill);
    if (!editor || editor.isDestroyed || !mentionLabel || mentionState.start < 0 || mentionState.end < mentionState.start) return;

    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: mentionState.start, to: mentionState.end },
        [
          {
            type: 'mention',
            attrs: {
              id: mentionLabel,
              label: mentionLabel,
            },
          },
          {
            type: 'text',
            text: ' ',
          },
        ]
      )
      .run();
    closeMentionPanel();
  }, [closeMentionPanel, dismissUploadCards, editor, mentionState.end, mentionState.start]);

  const insertPresetReference = React.useCallback((item) => {
    const { start, end } = latestMentionStateRef.current;
    if (!editor || editor.isDestroyed || start < 0 || end < start) return;
    if (insertPresetReferenceAtView(editor.view, { start, end }, item)) closeMentionPanel();
  }, [closeMentionPanel, editor]);

  const insertFileReference = React.useCallback((file) => {
    if (!editor || editor.isDestroyed || !file?.uid || mentionState.start < 0 || mentionState.end < mentionState.start) return;

    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: mentionState.start, to: mentionState.end },
        [
          {
            type: 'fileReference',
            attrs: createFileReferenceAttrs(file),
          },
          {
            type: 'text',
            text: ' ',
          },
        ]
      )
      .run();
    closeMentionPanel();
  }, [closeMentionPanel, dismissUploadCards, editor, mentionState.end, mentionState.start]);

  const toggleReferenceNodeExpanded = React.useCallback((nodeKey) => {
    if (!nodeKey || referenceQuery) return;
    setExpandedReferenceNodeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(nodeKey)) {
        next.delete(nodeKey);
      } else {
        next.add(nodeKey);
      }
      return next;
    });
  }, [referenceQuery]);

  const activeSuggestionUid = mentionState.symbol === '#'
    ? activeSuggestionItems[mentionState.activeIndex]?.uid || ''
    : '';

  const renderReferenceTreeNodes = React.useCallback((
    nodes,
    rootPath,
    scopeKey,
    depth = 1,
    sourceType = 'workspace',
    sourceLabel = ''
  ) => {
    if (!Array.isArray(nodes) || nodes.length === 0) return null;

    const forceExpanded = Boolean(referenceQuery);

    return nodes.map((node) => {
      const compositeKey = `${scopeKey}:${node.path}`;
      const isDirectory = node.type === 'directory';
      const isExpanded = forceExpanded || expandedReferenceNodeKeys.has(compositeKey);
      const localFile = createLocalReferenceFile({ rootPath, node, sourceType, sourceLabel });
      const isActive = localFile?.uid && activeSuggestionUid === localFile.uid;

      return (
        <React.Fragment key={compositeKey}>
          <FileReferenceButton
            file={localFile}
            className={`chat-panel__reference-tree-item ${isDirectory ? 'is-directory' : 'is-file'} ${isActive ? 'active' : ''}`.trim()}
            style={{ '--reference-depth': depth }}
            onMouseDown={(event) => {
              event.preventDefault();
              insertFileReference(localFile);
            }}
          >
            <span
              className={`chat-panel__reference-tree-toggle ${isExpanded ? 'is-expanded' : ''}`.trim()}
              role={isDirectory ? 'button' : undefined}
              aria-label={isDirectory ? `展开 ${node.name}` : undefined}
              onMouseDown={isDirectory ? (event) => {
                event.preventDefault(); event.stopPropagation();
                toggleReferenceNodeExpanded(compositeKey);
                void loadReferenceFolder(node, rootPath, compositeKey, sourceType);
              } : undefined}
            >
              {isDirectory ? <ChevronRight size={12} /> : null}
            </span>
            <span className="chat-panel__reference-tree-icon" aria-hidden="true">
              {isDirectory
                ? (isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />)
                : <File size={14} />}
            </span>
            <span className="chat-panel__reference-tree-label">{node.name}</span>
          </FileReferenceButton>
          {isDirectory && isExpanded && Array.isArray(node.children) && node.children.length === 0 ? <div className="chat-panel__reference-empty">{referenceQuery ? '没有匹配的文件' : '空文件夹'}</div> : null}
          {isDirectory && isExpanded && referenceFolderStatus[compositeKey] ? <div className="chat-panel__reference-empty">{referenceFolderStatus[compositeKey]}</div> : null}
          {isDirectory && isExpanded && Array.isArray(node.children)
            ? renderReferenceTreeNodes(
              node.children,
              rootPath,
              compositeKey,
              depth + 1,
              sourceType,
              sourceLabel
            )
            : null}
        </React.Fragment>
      );
    });
  }, [activeSuggestionUid, expandedReferenceNodeKeys, insertFileReference, referenceQuery, toggleReferenceNodeExpanded, loadReferenceFolder, referenceFolderStatus]);

  const renderReferenceRoot = React.useCallback((rootNodeKey, label, nodes, rootPath, sourceType) => {
    const rootFile = createLocalReferenceFile({ rootPath, node: { path: '', name: label, type: 'directory' }, sourceType, sourceLabel: label });
    const hasNodes = Array.isArray(nodes) && nodes.length > 0;
    const forceExpanded = Boolean(referenceQuery);
    const isExpanded = forceExpanded || expandedReferenceNodeKeys.has(rootNodeKey);

    return (
      <React.Fragment key={rootNodeKey}>
        <button
          type="button"
          className={`chat-panel__reference-tree-item chat-panel__reference-tree-item--root ${activeSuggestionUid === rootFile.uid ? 'active' : ''}`}
          onMouseDown={(event) => {
            event.preventDefault();
            insertFileReference(rootFile);
          }}
        >
          <span
            className={`chat-panel__reference-tree-toggle ${isExpanded ? 'is-expanded' : ''}`.trim()}
            role="button"
            aria-label={`展开 ${label}`}
            onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); toggleReferenceNodeExpanded(rootNodeKey); }}
          >
            <ChevronRight size={12} />
          </span>
          <span className="chat-panel__reference-tree-icon" aria-hidden="true">
            {isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
          </span>
          <span className="chat-panel__reference-tree-label">{label}</span>
        </button>
        {isExpanded && hasNodes ? (
          <div className="chat-panel__reference-tree-children">
            {renderReferenceTreeNodes(nodes, rootPath, rootNodeKey, 1, sourceType, label)}
          </div>
        ) : null}
        {isExpanded && referenceRootStatus[rootNodeKey] ? (
          <div className="chat-panel__reference-empty">{referenceRootStatus[rootNodeKey]}</div>
        ) : null}
        {isExpanded && !hasNodes && referenceRootStatus[rootNodeKey] === '' ? (
          <div className="chat-panel__reference-empty">{referenceQuery ? '没有匹配的文件' : '没有可引用的文件'}</div>
        ) : null}
      </React.Fragment>
    );
  }, [activeSuggestionUid, insertFileReference, expandedReferenceNodeKeys, referenceQuery, renderReferenceTreeNodes, toggleReferenceNodeExpanded, referenceRootStatus]);

  const handleOpenPricingDoc = (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      shell.openExternal('https://docs.vectcut.com/7834799m0');
    } catch (error) {
      window.open('https://docs.vectcut.com/7834799m0', '_blank');
    }
  };

  const formatModelOptionPrice = (value) => {
    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) {
      return numericValue.toFixed(1);
    }
    return String(value || '')
      .replace(/\/\s*千token/gi, '')
      .replace(/\/\s*百万tokens/gi, '')
      .replace(/\/\s*1,?000,?000\s*tokens/gi, '')
      .replace(/[,\s]+$/g, '')
      .trim();
  };

  const formatModelOptionPriceMultiplier = (value) => {
    const rawValue = String(value || '').trim();
    if (!rawValue) return '';
    const normalizedValue = rawValue.replace(/x$/i, '').trim();
    const numericValue = Number(normalizedValue);
    if (Number.isFinite(numericValue)) {
      return `${numericValue.toFixed(2)}x`;
    }
    const matchedValue = normalizedValue.match(/-?\d+(?:\.\d+)?/);
    if (!matchedValue) return '';
    const parsedValue = Number(matchedValue[0]);
    return Number.isFinite(parsedValue) ? `${parsedValue.toFixed(2)}x` : '';
  };

  // 后端对免费模型下发空的倍率文本，但价格字段全为 0，此时仍应展示 0.00x。
  const isFreeModelPricing = (pricing) => {
    if (!pricing || typeof pricing !== 'object') return false;
    const points = Object.entries(pricing)
      .filter(([key]) => key.endsWith('resource_points_per_unit'))
      .map(([, value]) => value)
      .filter((value) => typeof value === 'number' && Number.isFinite(value));
    return points.length > 0 && points.every((value) => value === 0);
  };

  const resolveModelOptionPriceMultiplier = (item) => {
    if (!item || typeof item !== 'object') return '';
    const rawValue = [item?.price_multiplier_text, item?.pricing?.price_multiplier_text]
      .map((value) => String(value ?? '').trim())
      .find(Boolean) || '';
    return formatModelOptionPriceMultiplier(rawValue) || (isFreeModelPricing(item?.pricing) ? '0.00x' : '');
  };

  const renderModelOptionPopoverContent = (text, description = '', priceMultiplier = '', option) => {
    const parsed = parseModelHeatBadges(option?.badges);
    const heat = Math.min(MAX_HEAT_FLAMES, Math.max(Number(option?.heat) || 0, parsed.heat));
    const badges = parsed.badges;
    if (!description && !priceMultiplier && !option?.thinking_levels?.length && !heat && !badges.length) {
      return null;
    }
    return (
      <div className="chat-panel__model-option-popover">
        <div className="chat-panel__model-option-popover-title">{text}</div>
        {description ? (
          <div className="chat-panel__model-option-popover-description">{description}</div>
        ) : null}
        {badges.length ? (
          <div className="chat-panel__model-option-popover-tags">
            {badges.map((badge) => (
              <span
                key={badge}
                className="chat-panel__model-option-tag chat-panel__model-option-tag--promo"
              >
                {badge}
              </span>
            ))}
          </div>
        ) : null}
        {heat > 0 ? (
          <div className="chat-panel__model-option-popover-heat" style={POPOVER_ROW_STYLE}>
            <span style={POPOVER_CELL_STYLE}>热度</span>
            {renderHeatFlames(heat)}
          </div>
        ) : null}
        {priceMultiplier ? (
          <div className="chat-panel__model-option-popover-multiplier" style={POPOVER_ROW_STYLE}>
            <span style={POPOVER_CELL_STYLE}>消耗速度</span>
            <span style={POPOVER_VALUE_STYLE}>{priceMultiplier} 倍率</span>
          </div>
        ) : null}
        <ThinkingLevelSlider option={option} value={modelThinkingLevels[option?.value]} onChange={(modelId, level) => {
          onModelThinkingLevelChange?.(modelId, level);
          if (modelId !== model) onModelChange?.(modelId);
        }} />
      </div>
    );
  };

  const renderModelOptionInner = (text, icon, badges = [], priceMultiplier = '', heat = 0, isSelected = false) => (
    <span className="chat-panel__model-option">
      <span className="chat-panel__model-option-leading">
        <span className="chat-panel__model-option-main">
          {icon ? <img className="chat-panel__model-option-icon" src={icon} alt="" /> : null}
          <span className="chat-panel__model-option-text">{text}</span>
        </span>
        <span className="chat-panel__model-option-tags">
          {renderHeatFlames(heat)}
          {Array.isArray(badges) ? badges.map((badge) => (
            <span
              key={badge}
              className="chat-panel__model-option-tag chat-panel__model-option-tag--promo"
            >
              {badge}
            </span>
          )) : null}
        </span>
      </span>
      {priceMultiplier ? (
        <span className="chat-panel__model-option-multiplier">{priceMultiplier}</span>
      ) : null}
    </span>
  );

  const renderSelectedModelLabel = (text, icon) => (
    <span className="chat-panel__model-option-main chat-panel__model-option-main--selected">
      {icon ? <img className="chat-panel__model-option-icon" src={icon} alt="" /> : null}
      <span className="chat-panel__model-option-text">{text}</span>
    </span>
  );

  const computeModelHoverCardPosition = React.useCallback((anchorRect, cardSize = {}) => {
    const viewportWidth = window.innerWidth || 0;
    const viewportHeight = window.innerHeight || 0;
    const cardWidth = Number(cardSize?.width) || MODEL_HOVER_CARD_WIDTH;
    const cardHeight = Number(cardSize?.height) || 0;
    let left = anchorRect.left - cardWidth - MODEL_HOVER_CARD_GAP;
    if (left < MODEL_HOVER_CARD_VIEWPORT_MARGIN) {
      left = anchorRect.right + MODEL_HOVER_CARD_GAP;
    }
    const maxLeft = Math.max(MODEL_HOVER_CARD_VIEWPORT_MARGIN, viewportWidth - cardWidth - MODEL_HOVER_CARD_VIEWPORT_MARGIN);
    left = Math.min(Math.max(MODEL_HOVER_CARD_VIEWPORT_MARGIN, left), maxLeft);

    let top = anchorRect.top;
    const maxTop = Math.max(MODEL_HOVER_CARD_VIEWPORT_MARGIN, viewportHeight - cardHeight - MODEL_HOVER_CARD_VIEWPORT_MARGIN);
    top = Math.min(Math.max(MODEL_HOVER_CARD_VIEWPORT_MARGIN, top), maxTop);

    return { left, top };
  }, []);

  const clearHoveredModelCard = React.useCallback(() => {
    clearTimeout(modelHoverCloseTimer.current);
    setHoveredModelCard(null);
  }, []);

  const dismissModelPicker = React.useCallback(() => {
    modelPickerDismissedRef.current = true;
    modelPickerOpenRef.current = false;
    clearHoveredModelCard();
    setProviderMenuOpen(false);
    setModelPickerOpen(false);
    setModelPickerEpoch(epoch => epoch + 1);
  }, [clearHoveredModelCard]);

  const scheduleModelHoverClose = React.useCallback(() => {
    clearTimeout(modelHoverCloseTimer.current);
    modelHoverCloseTimer.current = setTimeout(() => {
      if (!modelHoverCardRef.current?.contains(document.activeElement)) setHoveredModelCard(null);
    }, 300);
  }, []);

  const showHoveredModelCard = React.useCallback((optionMeta, currentTarget) => {
    if (!modelPickerOpenRef.current || modelPickerDismissedRef.current || !optionMeta?.value || !currentTarget) return;
    cancelModelHoverClose();
    const anchorRect = currentTarget.getBoundingClientRect();
    const normalizedAnchorRect = {
      top: anchorRect.top,
      right: anchorRect.right,
      bottom: anchorRect.bottom,
      left: anchorRect.left,
    };
    const nextPosition = computeModelHoverCardPosition(normalizedAnchorRect, { width: MODEL_HOVER_CARD_WIDTH });
    setHoveredModelCard({
      key: String(optionMeta.value),
      option: optionMeta,
      text: String(optionMeta.displayText || optionMeta.value || '').trim(),
      description: String(optionMeta.description || '').trim(),
      priceMultiplier: String(optionMeta.priceMultiplier || '').trim(),
      anchorRect: normalizedAnchorRect,
      left: nextPosition.left,
      top: nextPosition.top,
    });
  }, [computeModelHoverCardPosition, cancelModelHoverClose]);

  React.useLayoutEffect(() => {
    if (!hoveredModelCard || !modelHoverCardRef.current) return;
    const cardRect = modelHoverCardRef.current.getBoundingClientRect();
    const nextPosition = computeModelHoverCardPosition(hoveredModelCard.anchorRect, {
      width: cardRect.width,
      height: cardRect.height,
    });
    if (Math.abs(nextPosition.left - hoveredModelCard.left) < 1 && Math.abs(nextPosition.top - hoveredModelCard.top) < 1) {
      return;
    }
    setHoveredModelCard((current) => {
      if (!current || current.key !== hoveredModelCard.key) return current;
      return { ...current, left: nextPosition.left, top: nextPosition.top };
    });
  }, [computeModelHoverCardPosition, hoveredModelCard]);

  React.useEffect(() => {
    if (!modelPickerOpen) return undefined;
    const handleViewportChange = () => {
      clearHoveredModelCard();
    };
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [clearHoveredModelCard, modelPickerOpen]);

  React.useEffect(() => {
    if (!modelPickerOpen) return undefined;
    const closeFromOutside = (event) => {
      if (modelHoverCardRef.current?.contains(event.target)
        || event.target?.closest?.('.chat-panel__model-picker-wrap, .chat-panel__model-picker-popup, .chat-panel__provider-menu-overlay')) return;
      dismissModelPicker();
    };
    document.addEventListener('pointerdown', closeFromOutside, true);
    return () => document.removeEventListener('pointerdown', closeFromOutside, true);
  }, [modelPickerOpen, dismissModelPicker]);

  React.useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && modelPickerOpenRef.current) dismissModelPicker();
    };
    window.addEventListener('blur', dismissModelPicker);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('blur', dismissModelPicker);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dismissModelPicker]);

  const availableModelOptions = React.useMemo(() => (
    (Array.isArray(modelOptions) ? modelOptions : [])
      .map((item) => {
        if (typeof item === 'string') {
          const displayText = formatModelDisplayName(item);
          return {
            value: item,
            label: displayText,
            displayText,
            icon: '',
            heat: 0,
            description: '',
            badges: [],
            selectedLabel: renderSelectedModelLabel(displayText, null),
          };
        }
        const value = item?.value;
        const labelText = item?.label || item?.name || item?.value || item?.id || '';
        const displayText = formatModelDisplayName(labelText);
        const icon = item?.icon || item?.iconUrl || item?.black_icon || '';
        const priceMultiplier = item?.isCustom ? '' : resolveModelOptionPriceMultiplier(item);
        const { heat, badges } = parseModelHeatBadges(item?.badges);
        return value ? {
          thinking_levels: item?.thinking_levels,
          thinking_default: item?.thinking_default,
          isCustom: Boolean(item?.isCustom),
          value,
          label: displayText,
          displayText,
          icon,
          heat,
          description: String(item?.description || '').trim(),
          badges,
          priceMultiplier,
          selectedLabel: renderSelectedModelLabel(displayText, icon),
        } : null;
      })
      .filter(Boolean)
  ), [modelOptions]);

  const selectedModelConfig = (Array.isArray(modelOptions) ? modelOptions : []).find((item) => {
    if (!item || typeof item !== 'object') return false;
    const candidateValue = String(item?.value || item?.id || item?.name || '').trim();
    return candidateValue && candidateValue === String(model || '').trim();
  }) || null;
  const selectedModelSupportsReadImage = Boolean(selectedModelConfig?.read_image);
  const normalizedSelectedVideoGenerationMode = React.useMemo(
    () => normalizeVideoGenerationMode(selectedVideoGenerationMode),
    [selectedVideoGenerationMode]
  );
  const videoModeUploadLimit = React.useMemo(
    () => getVideoModeUploadLimit(normalizedSelectedVideoGenerationMode, activeVideoCapability),
    [normalizedSelectedVideoGenerationMode, activeVideoCapability]
  );
  const imagePanUploadLimit = React.useMemo(() => ({
    maxCount: IMAGE_PAN_UPLOAD_MAX_COUNT,
    imageOnly: true,
    accept: 'image/*',
    validateFile: null,
    typeErrorMessage: '图片模式仅支持上传图片',
  }), []);
  const draftUploadLimit = React.useMemo(() => ({
    maxCount: DRAFT_UPLOAD_MAX_COUNT,
    imageOnly: true,
    accept: 'image/*',
    validateFile: null,
    typeErrorMessage: '新草稿仅支持上传封面图',
  }), []);
  const musicGenerateUploadLimit = React.useMemo(() => ({
    maxCount: MUSIC_REFERENCE_RULES.maxAudio,
    imageOnly: false,
    accept: `${MUSIC_IMAGE_ACCEPT},${MUSIC_REFERENCE_RULES.audioAccept}`,
    validateFile: null,
    typeErrorMessage: '',
  }), []);
  const voiceConversionUploadLimit = React.useMemo(() => ({
    maxCount: VOICE_CONVERSION_UPLOAD_MAX_COUNT,
    imageOnly: false,
    accept: 'audio/*,video/*',
    validateFile: (file) => {
      const fileType = getResolvedUploadFileType(file);
      return isAudioFileType(fileType) || isVideoFileType(fileType);
    },
    typeErrorMessage: '变声仅支持上传音频或视频',
  }), []);
  const digitalHumanUploadLimit = React.useMemo(() => ({
    maxCount: DIGITAL_HUMAN_UPLOAD_MAX_COUNT,
    imageOnly: false,
    accept: 'video/*',
    validateFile: (file) => isVideoFileType(getResolvedUploadFileType(file)),
    typeErrorMessage: '人物视频仅支持上传视频文件',
  }), []);
  const activeUploadLimit = React.useMemo(() => {
    if (activeTool === 'video-understand') return {
      maxCount: MAX_UPLOAD_COUNT, imageOnly: false, accept: 'video/*',
      validateFile: (file) => isVideoFileType(getResolvedUploadFileType(file)),
      typeErrorMessage: '逐帧拉片仅支持上传视频文件',
    };
    if (activeTool === 'ai-video') return videoModeUploadLimit;
    if (activeTool === 'image-pan') return imagePanUploadLimit;
    if (activeTool === 'draft' || activeTool === 'draft-modify') return draftUploadLimit;
    if (activeTool === 'music-generate') return musicGenerateUploadLimit;
    if (activeTool === 'voice-conversion') return voiceConversionUploadLimit;
    if (activeTool === 'digital-human' && isDigitalHumanLipsMode(selectedDigitalHumanMode)) return digitalHumanUploadLimit;
    return {
      maxCount: MAX_UPLOAD_COUNT,
      imageOnly: false,
      accept: undefined,
      validateFile: null,
      typeErrorMessage: '',
    };
  }, [activeTool, digitalHumanUploadLimit, draftUploadLimit, imagePanUploadLimit, musicGenerateUploadLimit, selectedDigitalHumanMode, videoModeUploadLimit, voiceConversionUploadLimit]);
  const uploadAccept = React.useMemo(() => {
    if (!activeTool) {
      const group = skillExampleGroups.find((item) => item.slotId === activeSkillExampleSlot);
      if (group) return getSkillExampleUploadAccept(group.kind);
    }
    if (activeUploadLimit.imageOnly) return 'image/*';
    return activeUploadLimit.accept;
  }, [activeUploadLimit, activeTool, skillExampleGroups, activeSkillExampleSlot]);
  const imagePanUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'image-pan') return [];
    const uploadedImageCount = uploadedFileMeta.filter((item) => isImageFileType(item?.fileType)).length;
    return uploadedImageCount >= IMAGE_PAN_UPLOAD_MAX_COUNT ? [] : IMAGE_PAN_PLACEHOLDER_CONFIG;
  }, [activeTool, uploadedFileMeta]);
  const draftUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'draft' && activeTool !== 'draft-modify') return [];
    const uploadedImageCount = uploadedFileMeta.filter((item) => isImageFileType(item?.fileType)).length;
    if (uploadedImageCount >= DRAFT_UPLOAD_MAX_COUNT) return [];
    return activeTool === 'draft-modify' ? DRAFT_MODIFY_PLACEHOLDER_CONFIG : DRAFT_PLACEHOLDER_CONFIG;
  }, [activeTool, uploadedFileMeta]);
  const videoUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'ai-video') return [];

    if (normalizedSelectedVideoGenerationMode === 'reference') {
      return uploadedFileMeta.length >= VIDEO_REFERENCE_UPLOAD_MAX_COUNT
        ? []
        : VIDEO_GENERATION_PLACEHOLDER_CONFIG.reference;
    }

    const configuredSlots = VIDEO_GENERATION_PLACEHOLDER_CONFIG[normalizedSelectedVideoGenerationMode] || [];
    if (configuredSlots.length === 0) return [];

    const occupiedSlotIds = new Set(
      uploadedFileMeta
        .filter((item) => isImageFileType(item?.fileType))
        .map((item) => String(item?.slotId || '').trim())
        .filter(Boolean)
    );
    if (occupiedSlotIds.size > 0) {
      return configuredSlots.filter((item) => !occupiedSlotIds.has(String(item?.key || '').trim()));
    }

    const uploadedImageCount = uploadedFileMeta.filter((item) => isImageFileType(item?.fileType)).length;
    return configuredSlots.slice(Math.min(uploadedImageCount, configuredSlots.length));
  }, [activeTool, normalizedSelectedVideoGenerationMode, uploadedFileMeta]);
  const videoPreviewSlotOrder = React.useMemo(() => {
    if (activeTool !== 'ai-video') return [];
    return (VIDEO_GENERATION_PLACEHOLDER_CONFIG[normalizedSelectedVideoGenerationMode] || []).map((item) => item.key);
  }, [activeTool, normalizedSelectedVideoGenerationMode]);
  const referenceVideoDurationSeconds = React.useMemo(() => {
    if (activeTool !== 'ai-video' || normalizedSelectedVideoGenerationMode !== 'reference') return 0;
    return uploadedFileMeta.reduce((total, item) => {
      const fileType = String(item?.fileType || '').trim().toLowerCase();
      if (!fileType.startsWith('video/')) return total;
      const durationSeconds = normalizeMediaDurationSeconds(item?.durationSeconds);
      return total + durationSeconds;
    }, 0);
  }, [activeTool, normalizedSelectedVideoGenerationMode, uploadedFileMeta]);
  const musicGenerateUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'music-generate') return [];
    const counts = getMusicReferenceCounts(uploadedFileMeta);
    const hasAudioRoom = counts.audio + counts.voice < MUSIC_REFERENCE_RULES.maxAudio;
    return MUSIC_GENERATE_PLACEHOLDER_CONFIG.filter((item) => {
      if (item.kind === 'audio') return !counts.image && hasAudioRoom;
      if (item.kind === 'image') return !counts.audio && !counts.voice && counts.image < 1;
      return !counts.image && counts.voice < 1 && hasAudioRoom;
    });
  }, [activeTool, uploadedFileMeta]);
  const musicGeneratePriceState = React.useMemo(() => (
    buildMusicGeneratePriceState(musicGenerateQuote)
  ), [musicGenerateQuote]);
  const voiceConversionUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'voice-conversion') return [];
    const occupiedSlotIds = new Set(
      uploadedFileMeta
        .map((item) => String(item?.slotId || '').trim())
        .filter(Boolean)
    );
    if (uploadedFileMeta.length >= VOICE_CONVERSION_UPLOAD_MAX_COUNT) return [];
    return VOICE_CONVERSION_PLACEHOLDER_CONFIG.filter(
      (item) => !occupiedSlotIds.has(String(item.key || '').trim())
    );
  }, [activeTool, uploadedFileMeta]);
  const digitalHumanUploadPlaceholders = React.useMemo(() => {
    if (activeTool !== 'digital-human' || !isDigitalHumanLipsMode(selectedDigitalHumanMode)) return [];
    const hasVideo = uploadedFileMeta.some((item) => String(item?.slotId || '').trim() === DIGITAL_HUMAN_VIDEO_SLOT_ID);
    return hasVideo ? [] : DIGITAL_HUMAN_PLACEHOLDER_CONFIG;
  }, [activeTool, selectedDigitalHumanMode, uploadedFileMeta]);
  const voiceConversionSourceFile = React.useMemo(() => (
    uploadedFileMeta.find((item) => String(item?.slotId || '').trim() === VOICE_CONVERSION_SOURCE_SLOT_ID) || null
  ), [uploadedFileMeta]);
  const voiceConversionPriceState = React.useMemo(() => (
    buildVoiceConversionPriceState({
      pricingPayload: voiceConversionPricing,
      sourceFile: voiceConversionSourceFile,
    })
  ), [voiceConversionPricing, voiceConversionSourceFile]);
  const activeUploadPlaceholders = React.useMemo(() => {
    if (activeTool === 'ai-video') return videoUploadPlaceholders;
    if (activeTool === 'image-pan') return imagePanUploadPlaceholders;
    if (activeTool === 'draft' || activeTool === 'draft-modify') return draftUploadPlaceholders;
    if (activeTool === 'music-generate') return musicGenerateUploadPlaceholders;
    if (activeTool === 'voice-conversion') return voiceConversionUploadPlaceholders;
    if (activeTool === 'digital-human') return digitalHumanUploadPlaceholders;
    return [];
  }, [activeTool, digitalHumanUploadPlaceholders, draftUploadPlaceholders, imagePanUploadPlaceholders, musicGenerateUploadPlaceholders, videoUploadPlaceholders, voiceConversionUploadPlaceholders]);
  const activePreviewSlotOrder = React.useMemo(() => {
    if (activeTool === 'ai-video') return videoPreviewSlotOrder;
    if (activeTool === 'voice-conversion') return VOICE_CONVERSION_PLACEHOLDER_CONFIG.map((item) => item.key);
    if (activeTool === 'digital-human') return DIGITAL_HUMAN_PLACEHOLDER_CONFIG.map((item) => item.key);
    return [];
  }, [activeTool, videoPreviewSlotOrder]);

  // Skill-example attachments render as labeled fill-in groups: the group
  // label plus its count constraint doubles as the hint for what to upload.
  const skillExampleFileGroups = React.useMemo(() => {
    if (skillExampleGroups.length === 0) return null;
    const skillExampleFiles = uploadedFileMeta.filter(
      (item) => String(item?.sourceType || '').trim() === 'skill_example'
    );
    return skillExampleGroups.map((group) => {
      const groupFiles = skillExampleFiles.filter(
        (item) => String(item?.slotId || '').trim() === group.slotId
      );
      const canAddMore = !group.maxCount || groupFiles.length < group.maxCount;
      return {
        key: group.slotId,
        label: group.label,
        countHint: group.countHint,
        description: group.description,
        count: groupFiles.length,
        invalid: !skillExampleLoading && Boolean(getSkillExampleValidationError([group], uploadedFileMeta)),
        placeholder: canAddMore ? { key: group.slotId, kind: group.kind, label: `添加${{ image: '图片', video: '视频', audio: '音频' }[group.kind]}` } : null,
        files: groupFiles
      };
    });
  }, [skillExampleGroups, uploadedFileMeta, skillExampleLoading]);
  const nonSkillExampleFileMeta = React.useMemo(() => (
    skillExampleFileGroups
      ? uploadedFileMeta.filter((item) => String(item?.sourceType || '').trim() !== 'skill_example')
      : uploadedFileMeta
  ), [skillExampleFileGroups, uploadedFileMeta]);

  const visiblePreviewFiles = attachmentPurposeGroups
    ? nonSkillExampleFileMeta.filter((file) => !normalizeAttachmentPurpose(file.purpose))
    : nonSkillExampleFileMeta;

  // 「供应商→模型」两级选择（对齐 ZCode）：活跃供应商直接由当前会话模型推导，
  // 切换供应商即选中该供应商首个模型，模型列表随之切换，无需额外的状态同步。
  // 供应商数据未就绪（prop 为空/热更时序）时，从模型选项回退推导内置/自定义两组，
  // 保证右箭头供应商切换入口在有模型时恒可见。
  const effectiveModelProviders = React.useMemo(() => {
    if (Array.isArray(modelProviders) && modelProviders.length > 0) {
      const availableValues = new Set(availableModelOptions.map(option => option.value));
      return modelProviders
        .map(provider => ({
          ...provider,
          modelValues: (provider.modelValues || []).filter(value => availableValues.has(value)),
        }))
        .filter(provider => provider.modelValues.length > 0);
    }
    const builtinValues = availableModelOptions.filter(option => !option.isCustom).map(option => option.value);
    const customValues = availableModelOptions.filter(option => option.isCustom).map(option => option.value);
    const groups = [];
    if (builtinValues.length > 0) groups.push({ id: 'builtin', name: '流光剪辑', kind: 'official', badge: '官方', modelValues: builtinValues });
    if (customValues.length > 0) groups.push({ id: 'custom', name: '自定义模型', kind: 'custom', badge: 'API', modelValues: customValues });
    return groups;
  }, [modelProviders, availableModelOptions]);
  const activeProvider = React.useMemo(() => {
    if (effectiveModelProviders.length === 0) return null;
    const current = String(model || '').trim();
    return effectiveModelProviders.find(provider => Array.isArray(provider.modelValues) && provider.modelValues.includes(current)) || effectiveModelProviders[0];
  }, [effectiveModelProviders, model]);
  const providerModelOptions = React.useMemo(() => {
    if (!activeProvider) return availableModelOptions;
    const allowed = new Set(activeProvider.modelValues || []);
    return availableModelOptions.filter(option => allowed.has(option.value));
  }, [activeProvider, availableModelOptions]);
  const switchProvider = (provider) => {
    setProviderMenuOpen(false);
    clearHoveredModelCard();
    const first = (provider.modelValues || [])[0];
    if (first && first !== model) onModelChange && onModelChange(first);
  };
  const providerPickerHeader = modelPickerOpen && activeProvider && providerModelOptions.length > 0 ? (
    <Popover
      open={providerMenuOpen}
      destroyOnHidden
      onOpenChange={(open) => {
        if (open && (!modelPickerOpenRef.current || modelPickerDismissedRef.current)) return;
        setProviderMenuOpen(open);
        if (open) {
          clearHoveredModelCard();
        }
      }}
      trigger="hover"
      mouseEnterDelay={0.15}
      mouseLeaveDelay={0.2}
      placement="rightTop"
      arrow={false}
      overlayClassName="chat-panel__provider-menu-overlay"
      getPopupContainer={() => document.body}
      zIndex={1100}
      content={(
        <div
          className="chat-panel__provider-menu"
          role="menu"
          aria-label="切换供应商"
          onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
        >
          {effectiveModelProviders.map((provider, index) => {
            const isActive = activeProvider?.id === provider.id;
            return (
              <React.Fragment key={provider.id}>
                {index > 0 && effectiveModelProviders[index - 1].kind !== provider.kind ? <div className="chat-panel__provider-menu-divider" /> : null}
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={isActive}
                  className={`chat-panel__provider-menu-item${isActive ? ' active' : ''}`}
                  onClick={() => switchProvider(provider)}
                >
                  {provider.kind === 'official' ? (
                    <img className="chat-panel__provider-menu-logo" src={OFFICIAL_PROVIDER_LOGO} alt="" />
                  ) : (
                    <ProviderLogo className="chat-panel__provider-menu-logo" logoKey={provider.logoKey} name={provider.name} size={16} />
                  )}
                  <span className="chat-panel__provider-menu-name">{provider.name}</span>
                  <span className="chat-panel__provider-menu-badge">{provider.badge}</span>
                </button>
              </React.Fragment>
            );
          })}
          <div className="chat-panel__provider-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="chat-panel__provider-menu-manage"
            onClick={() => {
              dismissModelPicker();
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
              onOpenModelSettings?.();
            }}
          >
            管理模型
          </button>
        </div>
      )}
    >
      <button
        type="button"
        className="chat-panel__provider-switch"
        aria-label="切换供应商"
        aria-haspopup="menu"
        aria-expanded={providerMenuOpen}
      >
        <span className="chat-panel__model-group-title">
          <span>{activeProvider.name}</span>
          {activeProvider.kind === 'official' ? (
            <Tooltip
              placement="right"
              classNames={{ root: 'chat-panel__model-tip-overlay' }}
              title={(
                <span className="chat-panel__model-tip-text">
                  由 <span className="chat-panel__model-tip-brand">流光剪辑</span> 提供的模型列表
                </span>
              )}
            >
              <img className="chat-panel__model-tip-icon" src={ChatModelsTipIcon} alt="模型计费说明" />
            </Tooltip>
          ) : null}
        </span>
        <ChevronRight className="chat-panel__provider-switch-arrow" size={16} aria-hidden="true" />
      </button>
    </Popover>
  ) : null;
  const buildMarkdownFileLink = (name, url) => {
    const safeName = String(name || '附件')
      .replace(/\\/g, '\\\\')
      .replace(/\]/g, '\\]');
    return `[${safeName}](${url})`;
  };
  const buildAttachmentReferenceText = (file = {}) => {
    const directUrl = String(file?.url || '').trim();
    if (directUrl) {
      return buildMarkdownFileLink(file.name, directUrl);
    }

    const localUrl = toDisplayFileUrl(file?.sourcePath);
    if (localUrl) {
      return buildMarkdownFileLink(file.name, localUrl);
    }

    return getFileReferenceText(file);
  };
  const hasSelectedLocalFile = uploadFileList.length > 0;
  const digitalHumanCompletionState = React.useMemo(
    () => getDigitalHumanToolSendState({
      input,
      uploadedFiles: uploadedFileMeta,
      selectedMode: selectedDigitalHumanMode,
      selectedAvatar: selectedDigitalHumanAvatar,
    }),
    [input, selectedDigitalHumanAvatar, selectedDigitalHumanMode, uploadedFileMeta]
  );
  const aiWriteCompletionState = React.useMemo(
    () => getAiWriteTemplateCompletionState(editor, selectedAiWritePresetId),
    [editor, input, selectedAiWritePresetId]
  );
  const defaultSendState = React.useMemo(() => ({
    canSend: String(input || '').trim().length > 0 || hasSelectedLocalFile
  }), [input, hasSelectedLocalFile]);
  const toolSendState = React.useMemo(() => {
    const context = {
      input: activeTool === 'text-add' ? textAddInput : input,
      hasSelectedLocalFile,
      uploadedFiles: uploadedFileMeta,
      selectedDraftIds: activeTool === 'draft-export'
        ? selectedDraftDownloadIds
        : activeTool === 'preset-add'
          ? selectedPresetAddDraftIds
        : activeTool === 'audio-add'
          ? selectedAudioAddDraftIds
        : activeTool === 'image-add'
          ? selectedImageAddDraftIds
        : activeTool === 'text-add'
          ? selectedTextAddDraftIds
        : activeTool === 'draft-inspect'
          ? selectedDraftInspectIds
          : selectedDraftModifyIds
    };
    switch (activeTool) {
      case 'recognize-subtitle':
        return getRecognizationSubtitleToolSendState(subtitleSettings);
      case 'draft':
        return getDraftToolSendState(context);
      case 'draft-export':
        return getDraftDownloadToolSendState(context);
      case 'text-add':
        return getTextAddToolSendState(context);
      case 'preset-add':
        return getPresetAddToolSendState({ ...context, selectedPreset: selectedPresetAddPreset });
      case 'audio-add':
        return getAudioAddToolSendState({ ...context, settings: audioAddSettings });
      case 'image-add':
        return getImageAddToolSendState({ ...context, settings: imageAddSettings });
      case 'draft-inspect':
        return getDraftInspectToolSendState(context);
      case 'draft-modify':
        return getDraftModifyToolSendState(context);
      case 'reverse-prompt':
        return getRevertPromptSendState(context);
      case 'video-understand':
        return getVideoUnderstandSendState(context);
      case 'voice-square':
        return getVoiceSquareToolSendState(context);
      case 'music-generate':
        return getMusicGenerateToolSendState(context);
      case 'voice-conversion':
        return getVoiceConversionToolSendState(context);
      case 'digital-human':
        return digitalHumanCompletionState;
      default:
        return defaultSendState;
    }
  }, [
    activeTool,
    defaultSendState,
    hasSelectedLocalFile,
    input,
    textAddInput,
    selectedPresetAddDraftIds,
    selectedPresetAddPreset,
    selectedAudioAddDraftIds,
    audioAddSettings,
    selectedImageAddDraftIds,
    imageAddSettings,
    subtitleSettings,
    selectedDraftDownloadIds,
    selectedTextAddDraftIds,
    selectedDraftInspectIds,
    selectedDraftModifyIds,
    uploadedFileMeta,
    digitalHumanCompletionState
  ]);
  const skillExampleMediaLoading = Boolean(skillExample) && (skillExampleLoading || skillExampleUploadsPending > 0);
  const skillExampleValidationError = skillExample
    ? skillExampleError || getSkillExampleValidationError(skillExampleGroups, uploadedFileMeta, skillExampleMediaLoading) : '';
  const canSend = Boolean(toolSendState?.canSend) && !skillExampleValidationError && !skillExampleMediaLoading;
  const sendDisabledReason = modelListLoading
    ? '正在获取可用模型'
    : skillExampleValidationError || (!canSend ? String(toolSendState?.disabledReason || '').trim() : '');
  const isDigitalHumanSendBlocked = activeTool === 'digital-human' && !digitalHumanCompletionState.isComplete;
  const isAiWriteSendBlocked = activeTool === 'ai-write' && !aiWriteCompletionState.isComplete;
  const isSendDisabled = !canSend || modelListLoading || isDigitalHumanSendBlocked || isAiWriteSendBlocked;

  const removeLocalFile = React.useCallback((uid) => {
    setUploadFileList((prev) => prev.filter((item) => item.uid !== uid));
    setUploadedFileMeta((prev) => {
      const removedItem = prev.find((item) => item.uid === uid);
      revokeLocalObjectUrl(removedItem?.localThumbUrl);
      return prev.filter((item) => item.uid !== uid);
    });
  }, []);

  const queueFilesForUpload = React.useCallback(async (files = [], { purpose = '', followActivePurpose = false } = {}) => {
    if (skillExampleLoading) return;
    // Generic input drops and paste only follow a purpose tab when the dual reference/material
    // input already exists; otherwise attach plainly so the tabs are never auto-opened.
    const requestedPurpose = followActivePurpose
      ? (attachmentPurposeGroups
        ? normalizeAttachmentPurpose(
          (activeAttachmentPurposeGroup || attachmentPurposeGroups.find((group) => group.count > 0)?.key || '').split(':')[1]
        ) || 'material'
        : '')
      : purpose;
    const attachmentPurpose = !activeTool && !skillExample && skillExampleGroups.length === 0
      ? normalizeAttachmentPurpose(requestedPurpose)
      : '';
    const normalizedFiles = files.filter((item) => isFileLike(item) || isDirectoryUpload(item));
    if (normalizedFiles.length === 0) return;
    const pendingSlotId = attachmentPurpose ? '' : String(pendingTemplateSlotAutoReferenceRef.current || '').trim();
    const exampleSlotId = pendingSlotId || activeSkillExampleSlot;
    // Skill-example group slots: append matching local media into the
    // labeled group (fill-in), enforcing the group's max_count.
    const skillExamplePendingGroup = !activeTool && isSkillExampleGroupSlotId(exampleSlotId)
      ? skillExampleGroups.find((group) => group.slotId === exampleSlotId)
      : null;
    if (skillExamplePendingGroup) {
      pendingTemplateSlotAutoReferenceRef.current = '';
      const groupMediaFiles = normalizedFiles.filter(
        (file) => String(getResolvedUploadFileType(file) || '').startsWith(`${skillExamplePendingGroup.kind}/`)
      );
      if (groupMediaFiles.length === 0) {
        message.error(`「${skillExamplePendingGroup.label}」仅支持${{ image: '图片', video: '视频', audio: '音频' }[skillExamplePendingGroup.kind]}文件`);
        return;
      }
      const groupSlotId = skillExamplePendingGroup.slotId;
      const currentGroupCount = uploadedFileMeta.filter(
        (item) => String(item?.slotId || '').trim() === groupSlotId
      ).length;
      const maxCount = skillExamplePendingGroup.maxCount;
      const generation = skillExampleGenerationRef.current;
      const reservationKey = `${generation}:${groupSlotId}`;
      const reserved = skillExampleUploadReservationsRef.current.get(reservationKey) || 0;
      const allowedCount = maxCount ? Math.max(0, maxCount - currentGroupCount - reserved) : groupMediaFiles.length;
      if (allowedCount === 0) {
        message.error(`${skillExamplePendingGroup.label}最多添加${maxCount}个文件`);
        return;
      }
      if (groupMediaFiles.length > allowedCount) {
        message.error(`${skillExamplePendingGroup.label}最多添加${maxCount}个文件，已保留前${allowedCount}个`);
      }
      const accepted = groupMediaFiles.slice(0, allowedCount);
      skillExampleUploadReservationsRef.current.set(reservationKey, reserved + accepted.length);
      setSkillExampleUploadsPending((count) => count + accepted.length);
      let groupEntries;
      try {
        groupEntries = (await Promise.all(accepted.map((file) => createLocalAttachmentEntry(file)))).filter(Boolean);
      } catch (error) {
        message.error(error?.message || '添加素材失败，请重试');
        return;
      } finally {
        skillExampleUploadReservationsRef.current.set(reservationKey,
          Math.max(0, (skillExampleUploadReservationsRef.current.get(reservationKey) || 0) - accepted.length));
        if (generation === skillExampleGenerationRef.current) setSkillExampleUploadsPending((count) => Math.max(0, count - accepted.length));
      }
      if (generation !== skillExampleGenerationRef.current) {
        groupEntries.forEach((entry) => revokeLocalObjectUrl(entry.fileMeta?.localThumbUrl));
        return;
      }
      if (groupEntries.length === 0) return;

      setUploadFileList((prev) => [
        ...prev,
        ...groupEntries.map((item) => ({ ...item.uploadItem, slotId: groupSlotId }))
      ]);
      setUploadedFileMeta((prev) => [
        ...prev,
        ...groupEntries.map((item) => ({
          ...item.fileMeta,
          slotId: groupSlotId,
          slotLabel: skillExamplePendingGroup.label,
          sourceType: 'skill_example'
        }))
      ]);
      return;
    }

    const isPendingVideoFrameSlot = activeTool === 'ai-video' && isVideoFrameSlotId(pendingSlotId);
    const shouldAutoFillDigitalHumanVideo = activeTool === 'digital-human'
      && isDigitalHumanLipsMode(selectedDigitalHumanMode)
      && !pendingSlotId
      && !uploadedFileMeta.some((item) => String(item?.slotId || '').trim() === DIGITAL_HUMAN_VIDEO_SLOT_ID);
    const shouldAutoFillVoiceConversionSource = activeTool === 'voice-conversion'
      && !pendingSlotId
      && !uploadedFileMeta.some((item) => String(item?.slotId || '').trim() === VOICE_CONVERSION_SOURCE_SLOT_ID);
    if (activeTool === 'voice-conversion' && !pendingSlotId && !shouldAutoFillVoiceConversionSource) {
      message.error('请点击音色ID槽位选择音色，或先移除已有源文件后重新上传');
      return;
    }
    const activePendingSlotId = shouldAutoFillDigitalHumanVideo
      ? DIGITAL_HUMAN_VIDEO_SLOT_ID
      : shouldAutoFillVoiceConversionSource
        ? VOICE_CONVERSION_SOURCE_SLOT_ID
        : pendingSlotId;
    const musicPendingPlaceholder = activeTool === 'music-generate' && pendingSlotId
      ? MUSIC_GENERATE_PLACEHOLDER_CONFIG.find((item) => String(item.key) === pendingSlotId)
      : null;
    const voiceConversionPendingPlaceholder = activeTool === 'voice-conversion' && activePendingSlotId
      ? VOICE_CONVERSION_PLACEHOLDER_CONFIG.find((item) => String(item.key) === activePendingSlotId)
      : null;
    const digitalHumanPendingPlaceholder = activeTool === 'digital-human' && activePendingSlotId
      ? DIGITAL_HUMAN_PLACEHOLDER_CONFIG.find((item) => String(item.key) === activePendingSlotId)
      : null;
    const activePendingPlaceholder = musicPendingPlaceholder || voiceConversionPendingPlaceholder || digitalHumanPendingPlaceholder;
    const activeSlotKind = activePendingPlaceholder?.kind;

    const { imageOnly, maxCount, typeErrorMessage, validateFile } = activeUploadLimit;
    const slotFilteredFiles = activeSlotKind === 'audio'
      ? normalizedFiles.filter((item) => String(getResolvedUploadFileType(item) || '').toLowerCase().startsWith('audio/'))
      : activeSlotKind === 'image'
        ? normalizedFiles.filter((item) => isImageFileType(getResolvedUploadFileType(item)))
        : activeSlotKind === 'video'
          ? normalizedFiles.filter((item) => isVideoFileType(getResolvedUploadFileType(item)))
        : activeSlotKind === 'media'
          ? normalizedFiles.filter((item) => {
            const fileType = getResolvedUploadFileType(item);
            return isAudioFileType(fileType) || isVideoFileType(fileType);
          })
        : normalizedFiles;
    if (slotFilteredFiles.length !== normalizedFiles.length) {
      message.error(activeSlotKind === 'audio' ? '参考音频只能上传音频文件' : activeSlotKind === 'video' ? '人物视频只能上传视频文件' : activeSlotKind === 'media' ? '变声源文件只能上传音频或视频' : '参考图片只能上传图片文件');
    }
    const musicValidatedFiles = [];
    if (activeTool === 'music-generate') {
      slotFilteredFiles.forEach((file) => {
        const error = getMusicReferenceError(file, [...uploadedFileMeta, ...musicValidatedFiles]);
        if (error) message.error(error);
        else musicValidatedFiles.push(file);
      });
    }
    const typeFilteredFiles = activeTool === 'music-generate' ? musicValidatedFiles : imageOnly
      ? slotFilteredFiles.filter((item) => isImageFileType(getResolvedUploadFileType(item)))
      : typeof validateFile === 'function'
        ? slotFilteredFiles.filter((item) => validateFile(item))
        : slotFilteredFiles;
    if (typeFilteredFiles.length !== slotFilteredFiles.length) {
      message.error(typeErrorMessage);
    }
    if (typeFilteredFiles.length === 0) return;

    const currentCount = imageOnly
      ? uploadedFileMeta.filter((item) => isImageFileType(item?.fileType)).length
      : uploadedFileMeta.length;
    const availableSlots = Math.max(0, maxCount - currentCount);
    const acceptedFiles = [];

    let hasOverflow = false;

    typeFilteredFiles.forEach((file) => {
      if (acceptedFiles.length >= availableSlots) {
        hasOverflow = true;
        return;
      }
      acceptedFiles.push(file);
    });

    if (hasOverflow) {
      message.error(activeTool === 'music-generate' || activeTool === 'ai-video' || activeTool === 'image-pan' || activeTool === 'draft' || activeTool === 'draft-modify' || activeTool === 'voice-conversion' || activeTool === 'digital-human'
        ? `当前模式最多上传 ${maxCount} 个文件`
        : `最多选择 ${MAX_UPLOAD_COUNT} 个文件`);
    }
    if (acceptedFiles.length === 0) return;
    const isDigitalHumanPendingSlot = Boolean(digitalHumanPendingPlaceholder) && activeSlotKind === 'video';
    const isSingleFileSlot = isPendingVideoFrameSlot || Boolean(voiceConversionPendingPlaceholder) || isDigitalHumanPendingSlot;
    const resolvedAcceptedFiles = isSingleFileSlot ? acceptedFiles.slice(0, 1) : acceptedFiles;
    if (isSingleFileSlot && acceptedFiles.length > 1) {
      message.error(isPendingVideoFrameSlot ? '当前槽位一次只能上传 1 张图片' : '当前槽位一次只能上传 1 个文件');
    }


    const uploadableFiles = isDigitalHumanPendingSlot
      ? resolvedAcceptedFiles.filter((file) => Number(file?.size || file?.originFileObj?.size || 0) <= DIGITAL_HUMAN_VIDEO_MAX_SIZE_BYTES)
      : resolvedAcceptedFiles;
    if (uploadableFiles.length !== resolvedAcceptedFiles.length) {
      message.error(`人物视频大小不能超过 ${DIGITAL_HUMAN_VIDEO_MAX_SIZE_MB}MB`);
    }
    if (uploadableFiles.length === 0) return;

    const createdEntries = (await Promise.all(
      uploadableFiles.map((file) => createLocalAttachmentEntry(
        file, {
          validateMusicAudio: activeTool === 'music-generate', purpose: attachmentPurpose,
          allowDirectories: !activeTool && !skillExample && skillExampleGroups.length === 0,
        }
      ))
    )).filter(Boolean);
    const nextEntries = isDigitalHumanPendingSlot
      ? createdEntries.filter((item) => {
        const durationSeconds = normalizeMediaDurationSeconds(item?.fileMeta?.durationSeconds);
        const isDurationValid = durationSeconds >= DIGITAL_HUMAN_VIDEO_MIN_DURATION_SECONDS
          && durationSeconds <= DIGITAL_HUMAN_VIDEO_MAX_DURATION_SECONDS;
        if (!isDurationValid) {
          revokeLocalObjectUrl(item?.fileMeta?.localThumbUrl);
        }
        return isDurationValid;
      })
      : activeTool === 'music-generate'
        ? createdEntries.filter((item) => {
          const error = getMusicReferenceError(item.fileMeta);
          if (error) {
            message.error(error);
            revokeLocalObjectUrl(item.fileMeta.localThumbUrl);
          }
          return !error;
        })
        : createdEntries;
    if (isDigitalHumanPendingSlot && nextEntries.length !== createdEntries.length) {
      message.error(`人物视频时长需在 ${DIGITAL_HUMAN_VIDEO_MIN_DURATION_SECONDS} 秒到 ${DIGITAL_HUMAN_VIDEO_MAX_DURATION_SECONDS} 秒之间`);
    }
    if (nextEntries.length === 0) return;
    if (attachmentPurpose) setActiveAttachmentPurposeGroup(`attachment-purpose:${attachmentPurpose}`);

    const isMusicPendingSlot = Boolean(musicPendingPlaceholder) && (activeSlotKind === 'audio' || activeSlotKind === 'image');
    const isVoiceConversionPendingSlot = Boolean(voiceConversionPendingPlaceholder) && activeSlotKind === 'media';
    const shouldBindPendingSlot = isMusicPendingSlot || isVoiceConversionPendingSlot || isDigitalHumanPendingSlot;
    const nextUploadItems = nextEntries.map((item) => (
      isPendingVideoFrameSlot
        ? { ...item.uploadItem, slotId: activePendingSlotId }
        : shouldBindPendingSlot
          ? { ...item.uploadItem, slotId: activePendingSlotId }
          : activeTool === 'music-generate'
            ? { ...item.uploadItem, slotId: getMusicReferenceKind(item.fileMeta) === 'audio' ? 'music_reference_audio' : 'music_reference_image' }
            : item.uploadItem
    ));
    const nextFileMeta = nextEntries.map((item) => (
      isPendingVideoFrameSlot
        ? { ...item.fileMeta, slotId: activePendingSlotId, slotLabel: TEMPLATE_MEDIA_ROLE_LABELS[activePendingSlotId] || '' }
        : shouldBindPendingSlot
          ? { ...item.fileMeta, slotId: activePendingSlotId, slotLabel: activePendingPlaceholder?.label || '' }
          : activeTool === 'music-generate'
            ? { ...item.fileMeta, slotId: getMusicReferenceKind(item.fileMeta) === 'audio' ? 'music_reference_audio' : 'music_reference_image' }
            : item.fileMeta
    ));

    setUploadFileList((prev) => {
      if (!isPendingVideoFrameSlot && !isVoiceConversionPendingSlot && !isDigitalHumanPendingSlot) return [...prev, ...nextUploadItems];
      const retainedItems = prev.filter((item) => String(item?.slotId || '').trim() !== activePendingSlotId);
      return isPendingVideoFrameSlot ? sortItemsByVideoFrameSlot([...retainedItems, ...nextUploadItems]) : [...retainedItems, ...nextUploadItems];
    });
    setUploadedFileMeta((prev) => {
      if (!isPendingVideoFrameSlot && !isVoiceConversionPendingSlot && !isDigitalHumanPendingSlot) return [...prev, ...nextFileMeta];
      const replacedItem = prev.find((item) => String(item?.slotId || '').trim() === activePendingSlotId);
      revokeLocalObjectUrl(replacedItem?.localThumbUrl);
      const retainedItems = prev.filter((item) => String(item?.slotId || '').trim() !== activePendingSlotId);
      return isPendingVideoFrameSlot ? sortItemsByVideoFrameSlot([...retainedItems, ...nextFileMeta]) : [...retainedItems, ...nextFileMeta];
    });

    if (activePendingSlotId && nextFileMeta[0]) {
      syncTemplateFileReferenceNode(editor, activePendingSlotId, nextFileMeta[0]);
      pendingTemplateSlotAutoReferenceRef.current = '';
    }
  }, [activeTool, activeUploadLimit, editor, selectedDigitalHumanMode, sessionSending, skillExample, skillExampleGroups, uploadedFileMeta, activeSkillExampleSlot, skillExampleLoading, attachmentPurposeGroups, activeAttachmentPurposeGroup]);

  const handleBeforeUpload = React.useCallback((file, batchFileList = [], purpose = '') => {
    const normalizedBatch = Array.isArray(batchFileList) && batchFileList.length > 0
      ? batchFileList
      : [file];
    if (normalizedBatch[0]?.uid !== file?.uid) {
      return AntUpload.LIST_IGNORE;
    }
    queueFilesForUpload(normalizedBatch, { purpose });
    return AntUpload.LIST_IGNORE;
  }, [queueFilesForUpload]);

  React.useEffect(() => {
    queueFilesForUploadRef.current = queueFilesForUpload;
  }, [queueFilesForUpload]);

  const folderPickerContextRef = React.useRef(null);
  folderPickerContextRef.current = { runtimeSessionId, activeTool, skillExample };
  const handleSelectMaterialFolder = React.useCallback(async () => {
    const context = folderPickerContextRef.current;
    try {
      const selectFolder = window?.api?.file?.selectFolder;
      if (typeof selectFolder !== 'function') {
        message.error('当前环境不支持选择本地文件夹');
        return;
      }
      const path = await selectFolder({ title: '添加素材文件夹' });
      const current = folderPickerContextRef.current;
      if (!path || current.runtimeSessionId !== context.runtimeSessionId
        || current.activeTool !== context.activeTool || current.skillExample !== context.skillExample) return;
      const directory = createDirectoryUpload(path);
      if (directory) await queueFilesForUploadRef.current([directory], { purpose: 'material' });
    } catch (error) {
      message.error(error?.message || '添加素材文件夹失败，请重试');
    }
  }, []);

  const hasDraggedFiles = React.useCallback((event) => {
    const dataTransferTypes = Array.from(event?.dataTransfer?.types || []);
    return dataTransferTypes.includes('Files');
  }, []);

  const resetDragState = React.useCallback(() => {
    dragCounterRef.current = 0;
    setIsDragActive(false);
  }, []);

  const handleInputDragEnter = React.useCallback((event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragActive(true);
  }, [hasDraggedFiles, sessionSending]);

  const handleInputDragOver = React.useCallback((event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragActive) {
      setIsDragActive(true);
    }
  }, [hasDraggedFiles, isDragActive, sessionSending]);

  const handleInputDragLeave = React.useCallback((event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragActive(false);
    }
  }, [hasDraggedFiles, sessionSending]);

  const handleInputDrop = React.useCallback((event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const droppedFiles = Array.from(event.dataTransfer?.files || []).filter(Boolean);
    resetDragState();
    if (droppedFiles.length === 0) return;
    queueFilesForUpload(droppedFiles, { followActivePurpose: true });
  }, [hasDraggedFiles, queueFilesForUpload, resetDragState, sessionSending]);

  const collectImagePayloads = React.useCallback(async () => {
    if (!selectedModelSupportsReadImage) return [];
    const uploadedImageTypesByUid = new Map(
      uploadedFileMeta
        .filter((item) => String(item?.fileType || '').toLowerCase().startsWith('image/'))
        .map((item) => [String(item.uid || '').trim(), String(item.fileType || '').trim()])
    );
    const imageFiles = uploadFileList
      .filter((item) => item?.status !== 'removed')
      .map((item) => ({
        uid: String(item?.uid || '').trim(),
        file: item?.originFileObj || item,
        fileType: String(item?.type || item?.originFileObj?.type || '').trim(),
      }))
      .filter((item) => isFileLike(item.file))
      .filter((item) => {
        const mimeType = uploadedImageTypesByUid.get(item.uid) || item.fileType;
        return mimeType.toLowerCase().startsWith('image/');
      });
    if (imageFiles.length === 0) return [];
    const payloads = [];
    for (let index = 0; index < imageFiles.length; index += 2) {
      const batch = await Promise.all(imageFiles.slice(index, index + 2).map(async ({ uid, file, fileType }) => {
        const dataUrl = await readFileAsDataUrl(file);
        const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
        return data ? { uid, data, media_type: uploadedImageTypesByUid.get(uid) || fileType || 'image/png' } : null;
      }));
      payloads.push(...batch.filter(Boolean));
    }
    return payloads;
  }, [selectedModelSupportsReadImage, uploadFileList, uploadedFileMeta]);

  React.useLayoutEffect(() => {
    if (!restoreQueuedDraftRef) return;
    restoreQueuedDraftRef.current = item => {
      if (sendAdmissionRef.current || input.trim() || uploadFileList.length || uploadedFileMeta.length
        || activeUploadPlaceholders.length || activeTool || skillExample || restoredQueueOptionsRef.current) {
        message.warning('请先发送或清空当前草稿（包括附件和工具），再修改队列消息');
        return false;
      }
      if (!editor || editor.isDestroyed) return false;
      const draft = restoreQueueComposerDraft(item, buildEditorDocument, createFileReferenceAttrs);
      editor.commands.setContent(draft.document, { emitUpdate: false });
      const restoredText = getEditorPlainText(editor);
      pendingSkillExamplePromptRef.current = restoredText;
      setUploadedFileMeta(draft.files);
      setUploadFileList(draft.uploads);
      restoredQueueOptionsRef.current = item.options || {};
      restoredQueueOwnerRef.current = { runtimeSessionId, agentId };
      setHasRestoredQueueDraft(true);
      setInput(restoredText);
      requestAnimationFrame(() => inputRef.current?.focus());
      return true;
    };
    return () => { restoreQueuedDraftRef.current = null; };
  });

  const handleSendWithAttachments = async () => {
    if (isSendDisabled) return;
    const thinkingSnapshot = {
      model,
      ...thinkingSendOptions(selectedModelConfig, modelThinkingLevels[model], restoredQueueOptionsRef.current),
    };
    if (restoredQueueOptionsRef.current && (restoredQueueOwnerRef.current?.runtimeSessionId !== runtimeSessionId
      || restoredQueueOwnerRef.current?.agentId !== agentId)) {
      message.warning('恢复的队列任务属于其他会话，请返回原会话或清除恢复的任务参数');
      return;
    }
    if (restoredQueueOptionsRef.current && activeTool) {
      message.warning('请先退出当前工具，或清除恢复的任务参数后再发送');
      return;
    }
    if (activeTool === 'recognize-subtitle') {
      if (subtitleSendingRef.current || !handleSend) return;
      subtitleSendingRef.current = true;
      try {
        // Subtitle media/settings are independent of the chat editor and its attachments.
        const accepted = await handleSend(buildRecognizationSubtitlePrompt(subtitleSettings), {
          subtitleRecognitionRequest: buildSubtitleRecognitionRequest(subtitleSettings),
          images: [],
          imageAttachmentPreviews: [],
          pendingLocalAttachments: [],
        });
        if (!accepted) return;
        dismissUploadCards();
        setActiveTool(null);
        setSubtitleSettings(DEFAULT_SUBTITLE_SETTINGS);
      } catch {
        message.error('发送失败，请重试');
      } finally {
        subtitleSendingRef.current = false;
      }
      return;
    }
    let imagePayloads = [];
    try {
      imagePayloads = await collectImagePayloads();
    } catch (error) {
      console.warn('[Composer] failed to collect image payloads', error);
    }
    // The hidden chat editor is not the source of text-add/preset-add content or references.
    const serializedMessage = activeTool === 'text-add' || activeTool === 'preset-add' || activeTool === 'audio-add' || activeTool === 'image-add'
      ? { text: textAddInput, referencedFileUids: new Set() }
      : serializeEditorMessage(editor, buildMarkdownFileLink);
    const hasMultimodalImages = selectedModelSupportsReadImage && imagePayloads.length > 0;
    const imagePayloadByUid = new Map(imagePayloads.map((item) => [item.uid, item]));
    const imageAttachmentPreviews = hasMultimodalImages
      ? uploadedFileMeta
        .filter((item) => String(item?.fileType || '').toLowerCase().startsWith('image/'))
        .map((item) => {
          const payload = imagePayloadByUid.get(String(item?.uid || '').trim());
          const dataUrl = payload ? `data:${payload.media_type};base64,${payload.data}` : item.previewUrl;
          return createFileReferenceAttrs(item, {
            thumbnailUrl: dataUrl ? '' : item.thumbnailUrl,
            previewUrl: dataUrl || item.previewUrl,
            localThumbUrl: '',
            localPreviewUrl: ''
          });
        })
      : [];
    const uploadFileByUid = new Map(
      uploadFileList
        .filter((item) => item?.status !== 'removed')
        .map((item) => [String(item?.uid || '').trim(), item?.originFileObj || item])
    );
    const pendingLocalAttachments = uploadedFileMeta
      .filter((item) => !String(item?.url || '').trim() && (
        !String(item?.sourcePath || '').trim()
        || (activeTool === 'music-generate' && ['audio', 'image'].includes(getMusicReferenceKind(item)))
      ))
      .map((item) => ({
        uid: String(item?.uid || '').trim(),
        name: String(item?.name || '').trim(),
        fileType: String(item?.fileType || '').trim(),
        purpose: normalizeAttachmentPurpose(item?.purpose),
        file: uploadFileByUid.get(String(item?.uid || '').trim()),
      }))
      .filter((item) => item.uid && item.name && isFileLike(item.file));
    const remainingLocalReferences = buildPurposeAttachmentReferences(uploadedFileMeta, {
      referencedFileUids: serializedMessage.referencedFileUids,
      buildReference: buildAttachmentReferenceText,
    });
    const draftCoverReferences = activeTool === 'draft' || activeTool === 'draft-modify'
      ? uploadedFileMeta
        .filter((item) => !serializedMessage.referencedFileUids.has(item.uid))
        .filter((item) => String(item?.fileType || '').toLowerCase().startsWith('image/'))
        .map((item) => buildAttachmentReferenceText(item))
      : [];
    const text = activeTool === 'text-add'
      ? textAddInput
      : activeTool === 'voice-square'
      ? serializedMessage.text || String(input || '').trim()
      : serializedMessage.text || String(input || '').trim();
    const combined = [text, ...remainingLocalReferences].filter(Boolean).join('\n');
    if (activeTool !== 'draft' && activeTool !== 'draft-export' && activeTool !== 'draft-inspect' && activeTool !== 'draft-modify' && activeTool !== 'text-add' && activeTool !== 'preset-add' && activeTool !== 'audio-add' && activeTool !== 'image-add' && activeTool !== 'voice-conversion' && !combined) return;
    const selectedTextAddDraftId = String(selectedTextAddDraftIds?.[0] || '').trim();
    const selectedPresetAddDraftId = String(selectedPresetAddDraftIds?.[0] || '').trim();
    const selectedPresetAddPresetId = String(selectedPresetAddPreset?.preset_id || '').trim();
    const presetAddRequestParams = buildPresetAddRequestParams(presetAddSettings);
    const selectedAudioAddDraftId = String(selectedAudioAddDraftIds?.[0] || '').trim();
    const audioAddRequestParams = buildAudioAddRequestParams(audioAddSettings);
    const selectedImageAddDraftId = String(selectedImageAddDraftIds?.[0] || '').trim();
    const imageAddRequestParams = buildImageAddRequestParams(imageAddSettings);
    const musicGenerateRequestParams = activeTool === 'music-generate' ? buildMusicGenerateRequestParams(text) : null;
    const voiceConversionRequestParams = buildVoiceConversionRequestParams(uploadedFileMeta);
    const musicGenerateVoiceIds = [];
    if (musicGenerateRequestParams) {
      const referencesPayload = buildMusicReferences(uploadedFileMeta, new Set(pendingLocalAttachments.map((item) => item.uid)));
      referencesPayload.forEach((item) => {
        if (item.voice_id) musicGenerateVoiceIds.push(item.voice_id);
      });
      if (referencesPayload.length > 0) {
        musicGenerateRequestParams.references = referencesPayload;
      }
    }
    const selectedDraftInspectId = String(selectedDraftInspectIds?.[0] || '').trim();
    const selectedDraftModifyId = String(selectedDraftModifyIds?.[0] || '').trim();
    const videoOptionPromptSegments = buildVideoOptionPromptSegments({
      capability: activeVideoCapability,
      generateAudio: selectedVideoGenerateAudio,
      seedanceOffline: selectedVideoSeedanceOffline,
      superResolve: selectedVideoSuperResolve,
    });
    const aiVideoRequestPayload = activeTool === 'ai-video'
      ? buildAiVideoRequestPayload({
        prompt: text,
        uploadedFiles: uploadedFileMeta,
        model: selectedVideoModel,
        generationMode: selectedVideoGenerationMode,
        resolution: selectedVideoResolution,
        duration: selectedVideoDuration,
        generateAudio: selectedVideoGenerateAudio,
        seedanceOffline: selectedVideoSeedanceOffline,
        superResolve: selectedVideoSuperResolve,
        capability: activeVideoCapability,
      })
      : null;
    const imageGenerateRequestPayload = activeTool === 'image-pan'
      ? buildImageGenerateRequestPayload({
        prompt: text,
        uploadedFiles: uploadedFileMeta,
        model: selectedImagePanModel,
        resolution: selectedImagePanResolution,
      })
      : null;
    const digitalHumanVideoFile = activeTool === 'digital-human'
      ? uploadedFileMeta.find((item) => String(item?.slotId || '').trim() === DIGITAL_HUMAN_VIDEO_SLOT_ID)
      : null;
    const selectedDigitalHumanVoiceId = String(
      selectedVoiceLibraryItem?.global_voice_id || selectedVoiceLibraryItem?.voice_id || ''
    ).trim();
    const shouldUseTemplateImageVoice = Boolean(
      selectedDigitalHumanPackagingTemplate
      && isDigitalHumanImageDriveMode(selectedDigitalHumanMode)
      && selectedDigitalHumanVoiceId
    );
    const digitalHumanVoiceId = shouldUseTemplateImageVoice
      ? selectedDigitalHumanVoiceId
      : isDigitalHumanImageDriveMode(selectedDigitalHumanMode)
        ? normalizeDigitalHumanAvatarVoiceId(selectedDigitalHumanAvatar?.voice_id)
        : selectedDigitalHumanVoiceId;
    const digitalHumanVoiceProvider = normalizeMemberProvider(
      isDigitalHumanImageDriveMode(selectedDigitalHumanMode)
        ? 'elevenlabs'
        : (
          selectedVoiceLibraryItem?.price_provider
          || selectedVoiceLibraryItem?.providers
          || selectedVoiceLibraryItem?.provider
        )
    );
    const digitalHumanRequestPayload = activeTool === 'digital-human'
      ? {
        mode: isDigitalHumanLipsMode(selectedDigitalHumanMode)
          ? 'lip_sync'
          : isSeedanceDigitalHumanMode(selectedDigitalHumanMode)
            ? 'seedance'
            : 'omni',
        copywriting: text,
        voice_id: digitalHumanVoiceId,
        voice_provider: digitalHumanVoiceProvider,
        ...(selectedDigitalHumanPackagingTemplate
          ? { packaging_template: selectedDigitalHumanPackagingTemplate }
          : {}),
        ...(isDigitalHumanImageDriveMode(selectedDigitalHumanMode)
          ? { image_url: normalizeDigitalHumanAvatarCoverUrl(selectedDigitalHumanAvatar?.cover_url) }
          : {
            video_url: String(
              digitalHumanVideoFile?.url
              || digitalHumanVideoFile?.sourcePath
              || digitalHumanVideoFile?.previewUrl
              || (digitalHumanVideoFile?.uid ? `local-attachment:${digitalHumanVideoFile.uid}` : '')
              || ''
            ).trim()
          }),
        ...(selectedDigitalHumanMode === 'jimeng-avatar'
          ? {
            prompt: DIGITAL_HUMAN_IMAGE_DRIVE_MOTION_TEXT,
            output_resolution: 1080
          }
          : {}),
      }
      : null;
    const nextMessage =
      activeTool === 'voice-square'
        ? `将说话内容: [${combined}] 利用音色${selectedVoiceLibraryItem?.global_voice_id || '默认音色'}合成语音。`
        : activeTool === 'digital-human'
          ? buildDigitalHumanRequestTextPrompt(digitalHumanRequestPayload)
        : activeTool === 'draft'
          ? [
            `请创建一个新草稿，分辨率 ${selectedDraftResolution}。`,
            text ? `草稿名：${text}` : '',
            draftCoverReferences.length > 0 ? `封面图：${draftCoverReferences.join('\n')}` : '',
          ].filter(Boolean).join('\n')
        : activeTool === 'draft-modify'
          ? [
            '请修改当前草稿。',
            selectedDraftModifyId ? `草稿ID：${selectedDraftModifyId}` : '',
            text ? `草稿名：${text}` : '',
            draftCoverReferences.length > 0 ? `封面图：${draftCoverReferences.join('\n')}` : '',
          ].filter(Boolean).join('\n')
        : activeTool === 'text-add'
          ? [
            '请向当前草稿添加文本。',
            selectedTextAddDraftId ? `草稿ID：${selectedTextAddDraftId}` : '',
            text ? `文本内容：${text}` : '',
            buildTextAddSettingsPrompt(textAddSettings),
          ].filter(Boolean).join('\n')
        : activeTool === 'preset-add'
          ? [
            '请向当前草稿添加预设。',
            selectedPresetAddDraftId ? `草稿ID：${selectedPresetAddDraftId}` : '',
            selectedPresetAddPresetId ? `预设ID：${selectedPresetAddPresetId}` : '',
            buildPresetAddSettingsPrompt(presetAddSettings),
          ].filter(Boolean).join('\n')
        : activeTool === 'audio-add'
          ? [
            '请向当前草稿添加音频。',
            selectedAudioAddDraftId ? `草稿ID：${selectedAudioAddDraftId}` : '',
            buildAudioAddSettingsPrompt(audioAddSettings),
          ].filter(Boolean).join('\n')
        : activeTool === 'image-add'
          ? [
            '请向当前草稿添加图片。',
            selectedImageAddDraftId ? `草稿ID：${selectedImageAddDraftId}` : '',
            buildImageAddSettingsPrompt(imageAddSettings),
          ].filter(Boolean).join('\n')
        : activeTool === 'music-generate'
          ? [
            `请调用 mcp__vectcut__sound__generate_seed_audio 生成音频，提示词：${combined}`,
            musicGenerateVoiceIds.length > 0
              ? `参考音色ID（voice_id）：${musicGenerateVoiceIds.join('、')}`
              : '',
          ].filter(Boolean).join('\n')
        : activeTool === 'voice-conversion'
          ? [
            '请进行变声处理。',
            voiceConversionRequestParams?.audio_url ? `audio_url：${voiceConversionRequestParams.audio_url}` : '',
            voiceConversionRequestParams?.video_url ? `video_url：${voiceConversionRequestParams.video_url}` : '',
            voiceConversionRequestParams?.voice_id ? `voice_id：${voiceConversionRequestParams.voice_id}` : '',
          ].filter(Boolean).join('\n')
        : activeTool === 'draft-inspect'
          ? [
            '请查看当前草稿。',
            selectedDraftInspectId ? `草稿ID：${selectedDraftInspectId}` : '',
            text ? `查看要求：${text}` : '',
          ].filter(Boolean).join('\n')
        : activeTool === 'draft-export'
          ? [
            '请导出以下草稿：',
            ...selectedDraftDownloadIds.map((draftId) => `- ${draftId}`),
          ].join('\n')
        : activeTool === 'image-pan'
          ? `请使用模型 ${selectedImagePanModel}，分辨率 ${selectedImagePanResolution} 生成图片：${combined}`
        : activeTool === 'reverse-prompt'
          ? `请反推以下视频的文案提示词：\n${text}`
        : activeTool === 'video-understand'
          ? `请逐帧拉片，按时间线理解以下视频的画面内容：\n${combined}`
          : activeTool === 'ai-video'
            ? [
              `请使用模型 ${selectedVideoModel}`,
              `生成方式 ${VIDEO_GENERATION_MODE_LABELS[normalizeVideoGenerationMode(selectedVideoGenerationMode)] || VIDEO_GENERATION_MODE_LABELS[DEFAULT_VIDEO_GENERATION_MODE]}`,
              `分辨率 ${selectedVideoResolution}`,
              `时长 ${selectedVideoDuration} 秒`,
              ...videoOptionPromptSegments,
            ].join('，') + ` 生成视频提示词：${combined}`
        : combined;
    closeMentionPanel();
    if (skillExample?.fromHomepage) trackEvent('quick_skill_send_click', { title: skillExample.title || skillExample.skillName });
    let restoredOptions = restoredQueueOptionsRef.current;
    if (restoredOptions?.seedAudioRequest != null) {
      try {
        const seedAudioRequest = normalizeSeedAudioSubmissionRequestPayload(restoredOptions.seedAudioRequest, nextMessage);
        if (!seedAudioRequest) throw new Error('Invalid parameter: a Seed Audio request with text_prompt is required');
        restoredOptions = { ...restoredOptions, seedAudioRequest };
      } catch (error) {
        message.error(error.message);
        return;
      }
    }
    const composerDraft = { document: editor.getJSON(), files: uploadedFileMeta, uploads: uploadFileList };
    const accepted = handleSend && handleSend(nextMessage, restoredOptions ? mergeRestoredQueueOptions(restoredOptions, {
      composerDraft,
      images: imagePayloads.map(({ data, media_type }) => ({ data, media_type })),
      imageAttachmentPreviews,
      pendingLocalAttachments,
    }) : {
      ...thinkingSnapshot,
      composerDraft,
      skillTemplateSource: skillExample?.quickSource || null,
      videoUnderstandRequest: activeTool === 'video-understand'
        ? buildVideoUnderstandRequest({ input: text, uploadedFiles: uploadedFileMeta })
        : null,
      reversePromptRequest: activeTool === 'reverse-prompt'
        ? { shareText: text.trim() }
        : null,
      draftRequest: activeTool === 'draft'
        ? {
          action: 'create',
          name: text,
          resolution: selectedDraftResolution,
        }
        : null,
      draftInspectRequest: activeTool === 'draft-inspect'
        ? {
          draftId: String(selectedDraftInspectIds?.[0] || '').trim(),
          requirement: text,
        }
        : null,
      draftModifyRequest: activeTool === 'draft-modify'
        ? {
          draftId: String(selectedDraftModifyIds?.[0] || '').trim(),
          ...(text ? { name: text } : {}),
        }
        : null,
      textAddRequest: activeTool === 'text-add'
        ? {
          draftId: String(selectedTextAddDraftIds?.[0] || '').trim(),
          text,
          ...buildTextPlacementParams(textAddSettings),
          font: String(textAddSettings?.font || '').trim(),
          fontSize: Number(textAddSettings?.fontSize || 24) || 24,
          textStyles: buildTextStyleRanges(text, textAddSettings),
          ...buildTextEffectParams(textAddSettings),
          fontColor: String(textAddSettings?.color || '#FFFFFF').trim().toUpperCase(),
          letterSpacing: Number(textAddSettings?.letterSpacing || 0) || 0,
          lineSpacing: Number(textAddSettings?.lineSpacing || 0) || 0,
          scaleX: (Number(textAddSettings?.scaleXPercent ?? DEFAULT_TEXT_ADD_SETTINGS.scaleXPercent) || DEFAULT_TEXT_ADD_SETTINGS.scaleXPercent) / 100,
          scaleY: (Number(textAddSettings?.scaleYPercent ?? DEFAULT_TEXT_ADD_SETTINGS.scaleYPercent) || DEFAULT_TEXT_ADD_SETTINGS.scaleYPercent) / 100,
          transformXPx: Number(textAddSettings?.positionX ?? DEFAULT_TEXT_ADD_SETTINGS.positionX) || DEFAULT_TEXT_ADD_SETTINGS.positionX,
          transformYPx: Number(textAddSettings?.positionY ?? DEFAULT_TEXT_ADD_SETTINGS.positionY) || DEFAULT_TEXT_ADD_SETTINGS.positionY,
          ...(typeof textAddSettings?.fixedWidth === 'number' && Number.isFinite(textAddSettings.fixedWidth)
            ? { fixedWidthPx: Number(textAddSettings.fixedWidth) }
            : {}),
          ...(typeof textAddSettings?.fixedHeight === 'number' && Number.isFinite(textAddSettings.fixedHeight)
            ? { fixedHeightPx: Number(textAddSettings.fixedHeight) }
            : {}),
          rotation: Number(textAddSettings?.rotation ?? DEFAULT_TEXT_ADD_SETTINGS.rotation) || DEFAULT_TEXT_ADD_SETTINGS.rotation,
          bold: Boolean(textAddSettings?.styles?.bold),
          italic: Boolean(textAddSettings?.styles?.italic),
          underline: Boolean(textAddSettings?.styles?.underline),
          vertical: Boolean(
            textAddSettings?.align === 'top'
            || textAddSettings?.align === 'vertical-center'
            || textAddSettings?.align === 'bottom'
          ),
          align:
            textAddSettings?.align === 'left'
              ? 0
              : textAddSettings?.align === 'right'
                ? 2
                : textAddSettings?.align === 'top'
                  ? 3
                  : textAddSettings?.align === 'bottom'
                    ? 4
                    : 1,
        }
        : null,
      presetAddRequest: activeTool === 'preset-add'
        ? {
          draftId: selectedPresetAddDraftId,
          presetId: selectedPresetAddPresetId,
          ...presetAddRequestParams,
        }
        : null,
      audioAddRequest: activeTool === 'audio-add'
        ? {
          draftId: selectedAudioAddDraftId,
          ...audioAddRequestParams,
        }
        : null,
      imageAddRequest: activeTool === 'image-add'
        ? {
          draftId: selectedImageAddDraftId,
          ...imageAddRequestParams,
        }
        : null,
      speechRequest: activeTool === 'voice-square'
        ? {
          text,
          provider: normalizeMemberProvider(
            selectedVoiceLibraryItem?.price_provider
            || selectedVoiceLibraryItem?.providers
            || selectedVoiceLibraryItem?.provider
          ),
          ...(String(selectedSpeechModel || '').trim() ? { model: String(selectedSpeechModel).trim() } : {}),
          voice_id: String(selectedVoiceLibraryItem?.global_voice_id || selectedVoiceLibraryItem?.voice_id || '').trim(),
          only_tts: true,
        }
        : null,
      seedAudioRequest: musicGenerateRequestParams,
      voiceConversionRequest: activeTool === 'voice-conversion'
        ? voiceConversionRequestParams
        : null,
      aiVideoRequest: activeTool === 'ai-video'
        ? aiVideoRequestPayload
        : null,
      imageGenerateRequest: activeTool === 'image-pan'
        ? imageGenerateRequestPayload
        : null,
      digitalHumanRequest: activeTool === 'digital-human'
        ? digitalHumanRequestPayload
        : null,
      draftExportRequest: activeTool === 'draft-export'
        ? {
          drafts: selectedDraftDownloadIds.map((draftId) => ({
            draftId
          }))
        }
        : null,
      images: imagePayloads.map(({ data, media_type }) => ({ data, media_type })),
      imageAttachmentPreviews,
      pendingLocalAttachments
    });
    if (!accepted) return;
    dismissUploadCards();
    composerDraftCache.clear(chatSessionId);
    restoredQueueOptionsRef.current = null;
    setHasRestoredQueueDraft(false);
    if (skillExample) {
      ++skillExampleGenerationRef.current;
      skillExampleUploadReservationsRef.current.clear();
      // Sending consumes the template; only explicit exit restores the saved draft.
      (skillExampleSnapshotRef.current?.files || []).forEach((item) => revokeLocalObjectUrl(item?.localThumbUrl));
      skillExampleSnapshotRef.current = null;
      skillExampleDetailRef.current = null;
      pendingSkillExamplePromptRef.current = null;
      clearPendingSkillExample();
      setSkillExample(null);
      setSkillExampleGroups([]);
      setActiveSkillExampleSlot('');
      setSkillExampleLoading(false);
      setSkillExampleUploadsPending(0);
      setSkillExampleError('');
      pendingSkillExampleModelRef.current = null;
      pendingTemplateSlotAutoReferenceRef.current = '';
    }
    if (activeTool === 'text-add') {
      exitTextAddMode();
    }
    if (activeTool) {
      setActiveTool(null);
    }
    setSelectedDraftDownloadIds([]);
    setSelectedTextAddDraftIds([]);
    setSelectedPresetAddDraftIds([]);
    setSelectedPresetAddPreset(null);
    setPresetAddSettings(DEFAULT_PRESET_ADD_SETTINGS);
    setSelectedAudioAddDraftIds([]);
    setAudioAddSettings(DEFAULT_AUDIO_ADD_SETTINGS);
    setSelectedDraftInspectIds([]);
    setSelectedDraftModifyIds([]);
    setUploadFileList([]);
    setUploadedFileMeta((prev) => {
      prev.forEach((item) => {
        revokeLocalObjectUrl(item?.localThumbUrl);
      });
      return [];
    });
  };

  const sendAdmissionRef = React.useRef(false);
  const attemptSendWithAttachments = React.useCallback(() => {
    if (sendAdmissionRef.current) return;
    if (sessionSending && !canSend) return;
    if (isSendDisabled) {
      if (sendDisabledReason) {
        message.warning(sendDisabledReason);
      }
      return;
    }
    const finishPreparation = sendQueue.beginPreparation();
    if (!finishPreparation) return;
    sendAdmissionRef.current = true;
    Promise.resolve(handleSendWithAttachments()).catch(() => { message.error('发送失败，请重试'); }).finally(() => {
      finishPreparation();
      sendAdmissionRef.current = false;
    });
  }, [handleSendWithAttachments, handleStop, isSendDisabled, sendDisabledReason, sessionSending, canSend]);

  React.useEffect(() => {
    handleSendWithAttachmentsRef.current = attemptSendWithAttachments;
  }, [attemptSendWithAttachments]);

  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const shouldDisableInput = activeTool === 'draft-export' || activeTool === 'text-add' || activeTool === 'recognize-subtitle' || activeTool === 'audio-add' || activeTool === 'image-add' || activeTool === 'voice-conversion';
    editor.setEditable(!shouldDisableInput);
    if (shouldDisableInput) {
      if (activeTool === 'draft-export') {
        latestInputRef.current = '';
        setInput('');
        editor.commands.clearContent();
      } else {
        editor.commands.blur();
      }
    }
    return () => {
      if (!editor || editor.isDestroyed) return;
      editor.setEditable(true);
    };
  }, [activeTool, editor, setInput]);

  React.useEffect(() => {
    try {
      localStorage.setItem(IMAGE_PAN_MODEL_STORAGE_KEY, normalizeImagePanModel(selectedImagePanModel));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedImagePanModel]);

  React.useEffect(() => {
    try {
      localStorage.setItem(IMAGE_PAN_RESOLUTION_STORAGE_KEY, normalizeImagePanResolution(selectedImagePanResolution));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedImagePanResolution]);

  React.useEffect(() => {
    try {
      localStorage.setItem(DRAFT_RESOLUTION_STORAGE_KEY, normalizeDraftResolution(selectedDraftResolution));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedDraftResolution]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_MODEL_STORAGE_KEY, normalizeVideoModel(selectedVideoModel));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoModel]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_GENERATION_MODE_STORAGE_KEY, normalizeVideoGenerationMode(selectedVideoGenerationMode));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoGenerationMode]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_RESOLUTION_STORAGE_KEY, normalizeVideoResolution(selectedVideoResolution));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoResolution]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_DURATION_STORAGE_KEY, String(normalizeVideoDuration(selectedVideoDuration)));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoDuration]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_GENERATE_AUDIO_STORAGE_KEY, String(Boolean(selectedVideoGenerateAudio)));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoGenerateAudio]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_SEEDANCE_OFFLINE_STORAGE_KEY, String(Boolean(selectedVideoSeedanceOffline)));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoSeedanceOffline]);

  React.useEffect(() => {
    try {
      localStorage.setItem(VIDEO_SUPER_RESOLVE_STORAGE_KEY, String(Boolean(selectedVideoSuperResolve)));
    } catch (error) {
      // Ignore local storage persistence failures.
    }
  }, [selectedVideoSuperResolve]);

  const enterTextAddMode = React.useCallback(() => {
    setTextAddInput('');
    setActiveTool('text-add');
  }, []);

  const exitTextAddMode = React.useCallback(() => {
    setTextAddInput('');
  }, []);

  const applyAiWriteTemplate = React.useCallback((presetId) => {
    if (!editor || editor.isDestroyed) return;
    editor.commands.setContent(buildAiWriteEditorDocument(presetId), false);
    editor.commands.focus('end');
  }, [editor]);

  const handleAiWritePresetSelect = React.useCallback((presetId) => {
    const resolvedPresetId = getAiWritePresetById(presetId)?.id || getDefaultAiWritePresetId();
    if (resolvedPresetId === 'subtitle-storyboard') {
      setPartSplitDialogOpen(true);
      closeMentionPanel();
      return;
    }
    if (resolvedPresetId === 'recognize-subtitle') {
      setSubtitleSettings(DEFAULT_SUBTITLE_SETTINGS);
      setActiveTool('recognize-subtitle');
      closeMentionPanel();
      return;
    }
    setSelectedAiWritePresetId(resolvedPresetId);
    if (resolvedPresetId === 'add-text') {
      enterTextAddMode();
      return;
    }
    if (resolvedPresetId === 'reverse-prompt') {
      setActiveTool('reverse-prompt');
      latestInputRef.current = '';
      setInput('');
      if (editor && !editor.isDestroyed) {
        editor.commands.clearContent();
        editor.commands.focus('end');
      }
      return;
    }
    setActiveTool('ai-write');
    applyAiWriteTemplate(resolvedPresetId);
  }, [applyAiWriteTemplate, closeMentionPanel, enterTextAddMode, editor, setInput]);

  const handleImageTemplateApply = React.useCallback((prompt) => {
    setInput(String(prompt || ''));
    if (!editor || editor.isDestroyed) return;
    window.requestAnimationFrame(() => {
      if (!editor || editor.isDestroyed) return;
      editor.commands.focus('end');
    });
  }, [editor, setInput]);

  const handleVoiceSquareTemplateApply = React.useCallback((content) => {
    const nextText = String(content || '');
    latestInputRef.current = nextText;
    setInput(nextText);
    if (!editor || editor.isDestroyed) return;
    editor.commands.setContent(buildEditorDocument(nextText, mentionHighlightRegex), { emitUpdate: false });
    editor.commands.focus('end');
  }, [editor, mentionHighlightRegex, setInput]);

  const handleImageTemplateMediaApply = React.useCallback(async (template) => {
    const nextTemplateAttachments = await createImageTemplateAttachmentEntries(template);
    setUploadedFileMeta((prev) => {
      const retainedItems = (Array.isArray(prev) ? prev : []).filter((item) => String(item?.sourceType || '').trim() !== 'image_template');
      return [...retainedItems, ...nextTemplateAttachments];
    });
  }, []);

  const handleMusicGenerateTemplateMediaApply = React.useCallback(async (template) => {
    const nextTemplateAttachments = await createMusicGenerateTemplateAttachmentEntries(template);
    setUploadedFileMeta((prev) => {
      const retainedItems = (Array.isArray(prev) ? prev : []).filter((item) => String(item?.sourceType || '').trim() !== 'music_template');
      const accepted = [...retainedItems];
      nextTemplateAttachments.forEach((item) => {
        const error = getMusicReferenceError(item, accepted);
        if (error) message.error(error);
        else accepted.push(item);
      });
      return accepted;
    });
  }, []);

  musicVoicePickHandlerRef.current = (item) => {
    const voiceId = String(item?.global_voice_id || item?.voice_id || '').trim();
    if (!voiceId) return;
    const voiceName = String(item?.title || item?.name || voiceId).trim() || voiceId;
    if (activeTool === 'music-generate') {
      const error = getMusicReferenceError({ kind: 'voice_id' }, uploadedFileMeta.filter((entry) => getMusicReferenceKind(entry) !== 'voice'));
      if (error) {
        message.error(error);
        return;
      }
    }
    const voiceSlotId = activeTool === 'voice-conversion' ? VOICE_CONVERSION_VOICE_SLOT_ID : MUSIC_REFERENCE_VOICE_SLOT_ID;
    const virtualAttachment = {
      uid: `${activeTool === 'voice-conversion' ? 'voice-conversion' : 'music'}-voice:${voiceId}:${Date.now()}`,
      kind: 'voice_id',
      slotId: voiceSlotId,
      name: voiceName,
      voiceId,
      sourceType: activeTool === 'voice-conversion' ? 'voice_conversion_voice_pick' : 'music_voice_pick',
      sourceLabel: voiceId,
      fileType: 'application/x-voice-id',
      status: 'done',
      percent: 100,
    };
    setUploadedFileMeta((prev) => {
      const retained = (Array.isArray(prev) ? prev : []).filter(
        (x) => String(x?.slotId || '') !== voiceSlotId
      );
      return [...retained, virtualAttachment];
    });
    try {
      syncTemplateFileReferenceNode(editor, voiceSlotId, virtualAttachment);
    } catch (error) {
      console.warn('[Composer] failed to sync voice id reference node', error);
    }
  };

  const handleVideoTemplateMediaApply = React.useCallback(async (template) => {
    const nextTemplateAttachments = await createVideoTemplateAttachmentEntries(template);
    setUploadedFileMeta((prev) => {
      const retainedItems = (Array.isArray(prev) ? prev : []).filter((item) => String(item?.sourceType || '').trim() !== 'video_template');
      return [...retainedItems, ...nextTemplateAttachments];
    });
  }, []);

  const handleDigitalHumanTemplateMediaApply = React.useCallback(async (template) => {
    const nextTemplateAttachment = await createDigitalHumanTemplateAttachmentEntry(template);
    setUploadedFileMeta((prev) => {
      const retainedItems = (Array.isArray(prev) ? prev : []).filter(
        (item) => String(item?.sourceType || '').trim() !== 'digital_human_template'
      );
      return nextTemplateAttachment
        ? [...retainedItems, nextTemplateAttachment]
        : retainedItems;
    });
  }, []);

  const pendingSkillExampleModelRef = React.useRef(null);
  const applySkillExampleModel = React.useCallback((detail) => {
    if (modelListLoading || !modelOptions.length) return false;
    const resolved = resolveSkillExampleModel(detail.model, modelOptions, model);
    if (!resolved) return false;
    onModelChange?.(resolved);
    const level = resolveSkillExampleThinkingLevel(detail.thinkingLevel, modelOptions.find((option) => option.value === resolved));
    if (level !== undefined) onModelThinkingLevelChange?.(resolved, level);
    return true;
  }, [model, modelListLoading, modelOptions, onModelChange, onModelThinkingLevelChange]);
  React.useEffect(() => {
    const pending = pendingSkillExampleModelRef.current;
    if (pending && applySkillExampleModel(pending)) pendingSkillExampleModelRef.current = null;
  }, [applySkillExampleModel]);

  const exitSkillExample = React.useCallback(() => {
    ++skillExampleGenerationRef.current;
    setSkillExampleUploadsPending(0);
    skillExampleUploadReservationsRef.current.clear();
    const saved = skillExampleSnapshotRef.current;
    skillExampleSnapshotRef.current = null;
    skillExampleDetailRef.current = null;
    setSkillExample(null);
    setSkillExampleGroups([]);
    setActiveSkillExampleSlot('');
    setSkillExampleLoading(false);
    setSkillExampleError('');
    pendingSkillExampleModelRef.current = null;
    pendingTemplateSlotAutoReferenceRef.current = '';
    uploadedFileMeta.filter((item) => item.sourceType === 'skill_example').forEach((item) => revokeLocalObjectUrl(item.localThumbUrl));
    if (!saved) return;
    pendingSkillExamplePromptRef.current = saved.input;
    setInput(saved.input);
    latestInputRef.current = saved.input;
    setUploadFileList(saved.uploads);
    setUploadedFileMeta(saved.files);
    setActiveTool(saved.activeTool);
    onModelChange?.(saved.model);
    if (editor && !editor.isDestroyed && saved.document) editor.commands.setContent(saved.document, { emitUpdate: false });
  }, [editor, onModelChange, setInput, uploadedFileMeta]);

  React.useEffect(() => {
    const reset = () => {
      ++skillExampleGenerationRef.current;
      skillExampleUploadReservationsRef.current.clear();
      [...latestUploadedFileMetaRef.current, ...(skillExampleSnapshotRef.current?.files || [])]
        .forEach((item) => revokeLocalObjectUrl(item?.localThumbUrl));
      skillExampleSnapshotRef.current = null;
      skillExampleDetailRef.current = null;
      pendingSkillExampleModelRef.current = null;
      pendingSkillExamplePromptRef.current = null;
      pendingTemplateSlotAutoReferenceRef.current = '';
      clearPendingSkillExample();
      setSkillExample(null);
      setSkillExampleGroups([]);
      setActiveSkillExampleSlot('');
      setSkillExampleLoading(false);
      setSkillExampleUploadsPending(0);
      setSkillExampleError('');
      setUploadFileList([]);
      setUploadedFileMeta([]);
      setActiveTool(null);
      latestInputRef.current = '';
      setInput('');
      if (editor && !editor.isDestroyed) editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }] }, { emitUpdate: false });
      closeMentionPanel();
    };
    window.addEventListener(SKILL_EXAMPLE_RESET_EVENT, reset);
    return () => window.removeEventListener(SKILL_EXAMPLE_RESET_EVENT, reset);
  }, [editor, setInput, closeMentionPanel]);

  const applySkillExampleDetail = React.useCallback(async (detail) => {
    skillExampleDetailRef.current = detail;
    const generation = ++skillExampleGenerationRef.current;
    setSkillExampleUploadsPending(0);
    skillExampleUploadReservationsRef.current.clear();
    if (!skillExampleSnapshotRef.current) {
      skillExampleSnapshotRef.current = { input, document: editor?.getJSON(),
        uploads: uploadFileList, files: uploadedFileMeta, activeTool, model };
    } else {
      uploadedFileMeta.filter((item) => item.sourceType === 'skill_example').forEach((item) => revokeLocalObjectUrl(item.localThumbUrl));
    }
    setActiveTool(null);
    setSkillExample(detail);
    setSkillExampleLoading(true);
    setSkillExampleError('');
    const groups = (detail.groups || []).map((group) => ({ ...group,
      kind: ['image', 'audio'].includes(group.kind) ? group.kind : 'video',
      slotId: buildSkillExampleGroupSlotId(group.id, group.kind), countHint: formatSkillExampleCountHint(group) }));
    setSkillExampleGroups(groups);
    setActiveSkillExampleSlot(groups[0]?.slotId || '');
    pendingTemplateSlotAutoReferenceRef.current = '';
    setUploadFileList([]);
    const prompt = buildSkillExamplePrompt(detail.prompt, detail.skillName);
    pendingSkillExamplePromptRef.current = prompt;
    setInput(prompt);
    latestInputRef.current = prompt;
    if (editor && !editor.isDestroyed) {
      editor.commands.setContent(buildEditorDocument(prompt, detail.skillName
        ? buildSkillMentionHighlightRegex([detail.skillName]) : mentionHighlightRegex), { emitUpdate: false });
      editor.commands.focus('end');
    }
    pendingSkillExampleModelRef.current = applySkillExampleModel(detail) ? null : detail;
    try {
      const entries = await createSkillExampleAttachmentEntries(detail, setUploadedFileMeta);
      if (generation !== skillExampleGenerationRef.current) return;
      const entriesByUid = new Map(entries.map((entry) => [entry.uid, entry]));
      setUploadedFileMeta((files) => files.map((file) => entriesByUid.get(file.uid) || file));
    } catch (error) {
      if (generation === skillExampleGenerationRef.current) setSkillExampleError('示例素材加载失败，请重试');
    } finally {
      if (generation === skillExampleGenerationRef.current) setSkillExampleLoading(false);
    }
  }, [activeTool, applySkillExampleModel, dismissUploadCards, editor, input, mentionHighlightRegex, model, setInput, uploadFileList, uploadedFileMeta]);
  applySkillExampleRef.current = applySkillExampleDetail;
  React.useEffect(() => {
    const apply = (event) => {
      clearPendingSkillExample();
      void applySkillExampleRef.current?.(event.detail);
    };
    window.addEventListener(SKILL_EXAMPLE_APPLY_EVENT, apply);
    const pending = consumePendingSkillExample() || skillExampleDetailRef.current;
    if (pending) void applySkillExampleRef.current?.(pending);
    return () => {
      ++skillExampleGenerationRef.current;
      window.removeEventListener(SKILL_EXAMPLE_APPLY_EVENT, apply);
    };
  }, []);


  const skillExampleSessionRef = React.useRef(runtimeSessionId);
  React.useEffect(() => {
    const previous = skillExampleSessionRef.current;
    skillExampleSessionRef.current = runtimeSessionId;
    if (previous && previous !== runtimeSessionId) pendingSkillExamplePromptRef.current = null;
    // 技能示例草稿已随会话草稿缓存保存/恢复，这里不再做会话级清理。
  }, [runtimeSessionId]);

  const handleToolSelect = React.useCallback((toolId) => {
    const normalizedToolId = String(toolId || '').trim();
    if (normalizedToolId === 'template-new') {
      setTemplatePickerOpen(true);
      return;
    }
    if (normalizedToolId.startsWith(AI_WRITE_TOOL_PREFIX)) {
      handleAiWritePresetSelect(normalizedToolId.slice(AI_WRITE_TOOL_PREFIX.length));
      return;
    }

    if (normalizedToolId === 'ai-write') {
      handleAiWritePresetSelect(selectedAiWritePresetId);
      return;
    }

    const nextTool = activeTool === toolId ? null : toolId;
    if (activeTool === 'text-add' && nextTool !== 'text-add') {
      exitTextAddMode();
    }
    if (nextTool === 'text-add') {
      enterTextAddMode();
      return;
    }
    setActiveTool(nextTool);
    if (!editor || editor.isDestroyed) return;
    if (nextTool === 'voice-square') {
      latestInputRef.current = '';
      setInput('');
      editor.commands.clearContent();
      editor.commands.focus('end');
      return;
    }
    if (nextTool === 'digital-human') {
      setSelectedDigitalHumanPackagingTemplate('');
      latestInputRef.current = '';
      setInput('');
      editor.commands.clearContent();
      editor.commands.focus('end');
      return;
    }
    if (nextTool === 'draft-export') {
      latestInputRef.current = '';
      setInput('');
      editor.commands.clearContent();
    }
  }, [activeTool, dismissUploadCards, editor, enterTextAddMode, exitTextAddMode, handleAiWritePresetSelect, selectedAiWritePresetId, setInput]);

  const handleToolDetailBack = React.useCallback(() => {
    if (activeTool === 'text-add') {
      exitTextAddMode();
    }
    setActiveTool(null);
    setSubtitleSettings(DEFAULT_SUBTITLE_SETTINGS);
    setSelectedDraftDownloadIds([]);
    setSelectedDraftInspectIds([]);
    setSelectedTextAddDraftIds([]);
    setSelectedPresetAddDraftIds([]);
    setSelectedPresetAddPreset(null);
    setPresetAddSettings(DEFAULT_PRESET_ADD_SETTINGS);
  }, [activeTool, exitTextAddMode]);

  return (
    <div
      className={`chat-panel__composer${isDragActive ? ' drag-active' : ''}`}
      data-active-tool={skillExample ? 'skill-example' : activeTool || 'chat'}
      onDragEnter={handleInputDragEnter}
      onDragOver={handleInputDragOver}
      onDragLeave={handleInputDragLeave}
      onDrop={handleInputDrop}
    >
      {isDragActive ? (
        <div className="chat-panel__drag-upload-overlay" aria-hidden="true">
          <div className="chat-panel__drag-upload-card">
            <UploadIcon className="chat-panel__drag-upload-icon" />
            <div className="chat-panel__drag-upload-text">将文件拖放到此处以添加到你的消息中</div>
          </div>
        </div>
      ) : null}
      <TemplatePickerDialog open={templatePickerOpen} onClose={() => setTemplatePickerOpen(false)}
        onSelect={(selection) => {
          window.ipc.send('open-template-edit-window', selection);
          setTemplatePickerOpen(false);
        }} />
      {!openSubtitleStoryboard ? <PartSplitToolDetail
        key={primarySkillWorkdir}
        open={partSplitDialogOpen}
        workspacePath={primarySkillWorkdir}
        onClose={() => setPartSplitDialogOpen(false)}
      /> : null}
      <div className="chat-panel__editor">
        <AntUpload
          multiple
          accept={uploadAccept}
          beforeUpload={handleBeforeUpload}
          showUploadList={false}
          style={{ display: 'none' }}
        >
          <span ref={toolbarUploadTriggerRef} />
        </AntUpload>
        {[
          ['reference', referenceUploadTriggerRef],
          ['material', materialUploadTriggerRef],
        ].map(([purpose, triggerRef]) => (
          <AntUpload
            key={purpose}
            multiple
            accept={uploadAccept}
            beforeUpload={(file, batch) => handleBeforeUpload(file, batch, purpose)}
            showUploadList={false}
            style={{ display: 'none' }}
          >
            <span ref={triggerRef} />
          </AntUpload>
        ))}
        <input
          ref={musicPlaceholderUploadInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleMusicPlaceholderInputChange}
        />
        <VoiceLib controller={musicVoiceLib} hideTrigger anchorElement={voiceLibraryAnchorElement} placement="topLeft" />
        <VoiceLib controller={voiceConversionVoiceLib} hideTrigger anchorElement={voiceLibraryAnchorElement} placement="topLeft" />
        {skillExampleError ? <div role="alert">{skillExampleError}<button onClick={() => void applySkillExampleDetail(skillExample)}>重试</button></div> : null}
        <LocalFilePreviewList
          files={visiblePreviewFiles}
          placeholders={activeUploadPlaceholders}
          slotOrder={activePreviewSlotOrder}
          fileGroups={attachmentPurposeGroups || skillExampleFileGroups}
          activeGroupKey={attachmentPurposeGroups ? activeAttachmentPurposeGroup || attachmentPurposeGroups.find((group) => group.count > 0)?.key : activeSkillExampleSlot}
          onActiveGroupChange={(slotId) => {
            if (attachmentPurposeGroups) {
              setActiveAttachmentPurposeGroup(slotId);
              return;
            }
            pendingTemplateSlotAutoReferenceRef.current = '';
            setActiveSkillExampleSlot(slotId);
          }}
          onRemove={(file) => removeLocalFile(file?.uid)}
          onAddFolder={attachmentPurposeGroups ? handleSelectMaterialFolder : undefined}
          onAddFile={(placeholder, anchorElement) => {
            const purpose = normalizeAttachmentPurpose(placeholder?.purpose);
            if (purpose) {
              const trigger = purpose === 'reference' ? referenceUploadTriggerRef : materialUploadTriggerRef;
              trigger.current?.click();
              return;
            }
            requestUploadPickerRef.current(placeholder?.key || '', anchorElement);
          }}
        />
        <div
          ref={toolBarRef}
          className="chat-panel__tool-bar"
        >
          <div ref={toolLeftRef} className="chat-panel__tool-left">
            <div
              className="chat-panel__tool-content-shell"
              style={toolContentMaxWidth !== null ? { maxWidth: `${toolContentMaxWidth}px` } : undefined}
            >
              <div
                className={[
                  'chat-panel__tool-content-viewport',
                  toolContentScrollState.isOverflowing ? 'is-overflowing' : '',
                  toolContentScrollState.canScrollLeft ? 'can-scroll-left' : '',
                  toolContentScrollState.canScrollRight ? 'can-scroll-right' : '',
                ].filter(Boolean).join(' ')}
              >
                <div ref={toolContentScrollRef} className="chat-panel__tool-content-scroll">
                  {skillExample ? (
                    <div className="chat-panel__tool-detail-area">
                      <Tooltip title="点击退出">
                        <span className="chat-panel__tool-tooltip-trigger">
                          <button
                            type="button"
                            className="chat-panel__tool-button chat-panel__tool-button--active"
                            aria-label="使用技能"
                            title="使用技能"
                            aria-pressed="true"
                            onClick={exitSkillExample}
                          >
                            <img className="chat-panel__tool-icon chat-panel__skill-template-icon" src={SkillTemplateIcon} alt="" aria-hidden="true" />
                            <span className="chat-panel__tool-text chat-panel__tool-text--active">使用技能</span>
                            <CloseOutlined className="chat-panel__tool-close-icon" aria-hidden="true" />
                          </button>
                        </span>
                      </Tooltip>
                      {skillExampleEstimatedUsageText ? (
                        <span
                          className="chat-panel__skill-template-price"
                          title="积分消耗为预估值，实际消耗以执行结果为准"
                        >
                          <img className="chat-panel__skill-template-price-icon" src={Point2Icon} alt="" aria-hidden="true" />
                          <span>{skillExampleEstimatedUsageText}</span>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {!skillExample ? <>

                  {activeTool === 'recognize-subtitle' ? (
                    <RecognizationSubtitleToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      onSettingsChange={setSubtitleSettings}
                    />
                  ) : activeTool === 'text-add' ? (
                    <TextAddDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      inputText={textAddInput}
                      onInputTextChange={setTextAddInput}
                      selectedDraftIds={selectedTextAddDraftIds}
                      onSelectedDraftIdsChange={setSelectedTextAddDraftIds}
                      onSettingsChange={setTextAddSettings}
                    />
                  ) : activeTool === 'preset-add' ? (
                    <PresetAddDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedPresetAddDraftIds}
                      onSelectedDraftIdsChange={setSelectedPresetAddDraftIds}
                      selectedPreset={selectedPresetAddPreset}
                      onSelectedPresetChange={setSelectedPresetAddPreset}
                      onSettingsChange={setPresetAddSettings}
                    />
                  ) : activeTool === 'audio-add' ? (
                    <AudioAddToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedAudioAddDraftIds}
                      onSelectedDraftIdsChange={setSelectedAudioAddDraftIds}
                      onSettingsChange={setAudioAddSettings}
                    />
                  ) : activeTool === 'image-add' ? (
                    <ImageAddDetailTool
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedImageAddDraftIds}
                      onSelectedDraftIdsChange={setSelectedImageAddDraftIds}
                      onSettingsChange={setImageAddSettings}
                    />
                  ) : activeTool === 'reverse-prompt' ? (
                    <RevertPrompt disabled={false} onBack={handleToolDetailBack} />
                  ) : activeTool === 'video-understand' ? (
                    <VideoDetailTool disabled={false} onBack={handleToolDetailBack} />
                  ) : activeTool === 'ai-write' ? (
                    <AiWriteToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedPresetId={selectedAiWritePresetId}
                      onPresetSelect={handleAiWritePresetSelect}
                    />
                  ) : activeTool === 'draft' ? (
                    <DraftToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedResolution={selectedDraftResolution}
                      onResolutionChange={setSelectedDraftResolution}
                    />
                  ) : activeTool === 'draft-export' ? (
                    <DraftDownloadToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedDraftDownloadIds}
                      onSelectedDraftIdsChange={setSelectedDraftDownloadIds}
                    />
                  ) : activeTool === 'draft-inspect' ? (
                    <DraftInspectToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedDraftInspectIds}
                      onSelectedDraftIdsChange={setSelectedDraftInspectIds}
                    />
                  ) : activeTool === 'draft-modify' ? (
                    <DraftModifyToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedDraftIds={selectedDraftModifyIds}
                      onSelectedDraftIdsChange={setSelectedDraftModifyIds}
                    />
                  ) : activeTool === 'voice-square' ? (
                    <TTSToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      onSelectedVoiceChange={setSelectedVoiceLibraryItem}
                      selectedModel={selectedSpeechModel}
                      onModelChange={setSelectedSpeechModel}
                      inputText={input}
                    />
                  ) : activeTool === 'music-generate' ? (
                    <MusicGenerateToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      onPromptChange={handleImageTemplateApply}
                      onTemplateMediaChange={handleMusicGenerateTemplateMediaApply}
                      priceState={musicGeneratePriceState}
                    />
                  ) : activeTool === 'voice-conversion' ? (
                    <VoiceConversationTool
                      disabled={false}
                      onBack={handleToolDetailBack}
                      priceState={voiceConversionPriceState}
                    />
                  ) : activeTool === 'voice-clone' ? (
                    <VoiceSquareToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      onSelectedVoiceChange={setSelectedVoiceLibraryItem}
                      cloneOnly
                    />
                  ) : activeTool === 'digital-human' ? (
                    <DigitalHumanToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      onModeChange={setSelectedDigitalHumanMode}
                      onSelectedAvatarChange={setSelectedDigitalHumanAvatar}
                      onSelectedVoiceChange={setSelectedVoiceLibraryItem}
                      onPackagingTemplateChange={setSelectedDigitalHumanPackagingTemplate}
                      onPromptChange={handleVoiceSquareTemplateApply}
                      onTemplateMediaChange={handleDigitalHumanTemplateMediaApply}
                    />
                  ) : activeTool === 'image-pan' ? (
                    <ImagePanToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedModel={selectedImagePanModel}
                      selectedResolution={selectedImagePanResolution}
                      onModelChange={setSelectedImagePanModel}
                      onResolutionChange={setSelectedImagePanResolution}
                      onPromptChange={handleImageTemplateApply}
                      onTemplateMediaChange={handleImageTemplateMediaApply}
                    />
                  ) : activeTool === 'ai-video' ? (
                    <VideoToolDetail
                      disabled={false}
                      onBack={handleToolDetailBack}
                      selectedModel={selectedVideoModel}
                      selectedGenerationMode={selectedVideoGenerationMode}
                      selectedResolution={selectedVideoResolution}
                      selectedDuration={selectedVideoDuration}
                      selectedGenerateAudio={selectedVideoGenerateAudio}
                      selectedSeedanceOffline={selectedVideoSeedanceOffline}
                      selectedSuperResolve={selectedVideoSuperResolve}
                      referenceVideoDurationSeconds={referenceVideoDurationSeconds}
                      onModelChange={setSelectedVideoModel}
                      onGenerationModeChange={setSelectedVideoGenerationMode}
                      onResolutionChange={setSelectedVideoResolution}
                      onDurationChange={setSelectedVideoDuration}
                      onGenerateAudioChange={setSelectedVideoGenerateAudio}
                      onSeedanceOfflineChange={setSelectedVideoSeedanceOffline}
                      onSuperResolveChange={setSelectedVideoSuperResolve}
                      onPromptChange={handleImageTemplateApply}
                      onTemplateMediaChange={handleVideoTemplateMediaApply}
                    />
                  ) : (
                    <ToolArea
                      toolAreaRef={beginnerGuideAiToolAreaRef}
                      disabled={false}
                      onSelect={handleToolSelect}
                    />
                  )}
                  </> : null}
                </div>
              </div>
              <div className="chat-panel__tool-content-nav-group" aria-hidden={!toolContentScrollState.isOverflowing}>
                <button
                  type="button"
                  className={`chat-panel__tool-content-nav ${toolContentScrollState.canScrollLeft ? 'is-visible' : ''}`}
                  aria-label="向左查看工具"
                  onClick={() => handleToolContentScroll(-1)}
                  disabled={!toolContentScrollState.canScrollLeft}
                >
                  <ChevronLeft className="chat-panel__tool-content-nav-icon" />
                </button>
                <button
                  type="button"
                  className={`chat-panel__tool-content-nav ${toolContentScrollState.canScrollRight ? 'is-visible' : ''}`}
                  aria-label="向右查看工具"
                  onClick={() => handleToolContentScroll(1)}
                  disabled={!toolContentScrollState.canScrollRight}
                >
                  <ChevronRight className="chat-panel__tool-content-nav-icon" />
                </button>
              </div>
            </div>
          </div>
          <div ref={toolRightRef} className="chat-panel__tool-right">
            <div
              ref={beginnerGuideModelPickerRef}
              className="chat-panel__model-picker-wrap"
              onPointerDownCapture={() => { modelPickerDismissedRef.current = false; }}
              onKeyDownCapture={() => { modelPickerDismissedRef.current = false; }}
            >
              <Select
                key={modelPickerEpoch}
                size="small"
                variant="borderless"
                placement="topRight"
                className="chat-panel__model-picker chat-panel__model-picker--chat"
                listHeight={256}
                virtual={false}
                value={model}
                options={providerModelOptions}
                optionLabelProp="selectedLabel"
                suffixIcon={null}
                loading={modelListLoading}
                onChange={(value) => {
                  const modelId = String(value || '').trim().toLowerCase();
                  const events = CHAT_MODEL_ANALYTICS_EVENTS.get(modelId);
                  if (events) {
                    trackEvent(events.click, { source: 'chat_model_picker', model: modelId });
                  }
                  onModelChange && onModelChange(value);
                }}
                onOpenChange={(open) => {
                  if (!open && modelHoverCardRef.current?.contains(document.activeElement)) return;
                  if (open && modelPickerDismissedRef.current) return;
                  modelPickerOpenRef.current = open;
                  setModelPickerOpen(open);
                  if (open) {
                    setProviderMenuOpen(false);
                    const availableModelIds = new Set(availableModelOptions.map((item) => String(item?.value || '').trim().toLowerCase()));
                    CHAT_MODEL_ANALYTICS_EVENTS.forEach((events, modelId) => {
                      if (availableModelIds.has(modelId)) {
                        trackEvent(events.exposure, { source: 'chat_model_picker', model: modelId });
                      }
                    });
                  }
                  if (!open) {
                    dismissModelPicker();
                  }
                }}
                open={modelPickerOpen}
                classNames={{ popup: { root: 'chat-panel__model-picker-popup' } }}
                popupRender={(menu) => modelPickerOpen ? (
                  <div className="chat-panel__model-picker-content" data-provider-open={providerMenuOpen}>
                    <div className="chat-panel__model-picker-header">{providerPickerHeader}</div>
                    <div
                      className="chat-panel__model-picker-list"
                      onPointerEnter={() => setProviderMenuOpen(false)}
                      onMouseEnter={() => setProviderMenuOpen(false)}
                    >{menu}</div>
                  </div>
                ) : null}
                popupMatchSelectWidth={false}
                getPopupContainer={(trigger) => trigger.parentElement}
                optionRender={(option) => {
                  const optionMeta = option?.data || {};
                  const optionValue = String(optionMeta?.value || '').trim();
                  const displayText = String(optionMeta?.displayText || optionValue).trim();
                  const icon = optionMeta?.icon || '';
                  const badges = Array.isArray(optionMeta?.badges) ? optionMeta.badges : [];
                  const priceMultiplier = String(optionMeta?.priceMultiplier || '').trim();
                  const heat = Number(optionMeta?.heat) || 0;
                  const optionContent = renderModelOptionInner(displayText, icon, badges, priceMultiplier, heat, optionValue === String(model || '').trim());
                  return (
                    <div
                      className="chat-panel__model-option-trigger"
                      onPointerEnter={optionValue ? (event) => showHoveredModelCard(optionMeta, event.currentTarget) : undefined}
                      onPointerLeave={optionValue ? scheduleModelHoverClose : undefined}
                      onFocus={optionValue ? (event) => showHoveredModelCard(optionMeta, event.currentTarget) : undefined}
                      tabIndex={optionValue ? 0 : undefined}
                    >
                      {optionContent}
                    </div>
                  );
                }}
              />

            </div>
            <Tooltip title={storageSendWaiting ? '等待存储就绪' : !sessionSending && isSendDisabled && sendDisabledReason ? sendDisabledReason : null}>
              <span>
                <button
                  type="button"
                  className={`chat-panel__send-btn ${isSendDisabled && !(sessionSending && !canSend) && !storageSendWaiting ? 'disabled' : ''} ${sessionSending && !canSend && !storageSendWaiting ? 'stopping' : ''}`}
                  onClick={sessionSending && !canSend && !storageSendWaiting ? handleStop : attemptSendWithAttachments}
                  disabled={modelListLoading && !sessionSending}
                  aria-label={storageSendWaiting ? '等待存储就绪' : sessionSending && !canSend ? '停止生成' : modelListLoading ? '正在获取可用模型' : sessionSending ? '加入待发送队列' : '发送消息'}
                  aria-busy={storageSendWaiting || modelListLoading}
                  aria-disabled={sessionSending ? false : isSendDisabled}
                >
                  {storageSendWaiting || modelListLoading
                    ? <Loader2 className="chat-panel__send-icon loading" />
                    : sessionSending && !canSend
                      ? <CirclePause className="chat-panel__send-icon stop" />
                      : <ArrowUp className="chat-panel__send-icon" />}
                </button>
              </span>
            </Tooltip>
          </div>
        </div>
        <div
          ref={(node) => {
            inputWrapRef.current = node;
            if (beginnerGuideInputAreaRef) {
              beginnerGuideInputAreaRef.current = node;
            }
          }}
          className={`chat-panel__input-wrap ${showAttachmentUploadCards ? 'chat-panel__input-wrap--with-upload-cards' : ''} ${inputEditorHidden ? 'chat-panel__input-wrap--hidden' : ''} ${mentionState.open && (mentionState.symbol === '#' || mentionState.symbol === '@') ? 'chat-panel__input-wrap--mention-open' : ''}`}
        >
          {mentionState.open && (
            (mentionState.symbol === '@')
            || (mentionState.symbol === '#')
          ) ? (
            <div
              ref={mentionPanelRef}
              className={`chat-panel__skill-mention-panel ${mentionState.symbol === '#' ? 'chat-panel__skill-mention-panel--file-tree' : ''}`}
              style={mentionPanelPosition}
              onMouseDown={(event) => {
                if (mentionState.symbol === '#') event.preventDefault();
                mentionPanelPointerDownRef.current = true;
                cancelMentionClose();
                window.setTimeout(() => {
                  mentionPanelPointerDownRef.current = false;
                }, 0);
              }}
            >
              {mentionState.symbol === '@' ? (
                <div className="chat-panel__skill-mention-list">
                  {skillsLoading ? <div className="chat-panel__skill-mention-empty">加载技能中...</div> : null}
                  {!skillsLoading && skillsError ? (
                    <div className="chat-panel__skill-mention-empty">{skillsError}</div>
                  ) : null}
                  {!skillsLoading && !skillsError && filteredSkills.length === 0 ? (
                    <div className="chat-panel__skill-mention-empty">没有匹配的技能</div>
                  ) : null}
                  {!skillsLoading && !skillsError && filteredSkills.map((skill, index) => {
                    const label = getSkillMentionLabel(skill);
                    const isActive = index === mentionState.activeIndex;
                    return (
                      <button
                        key={getSkillStableId(skill)}
                        type="button"
                        className={`chat-panel__skill-mention-item ${isActive ? 'active' : ''}`}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          insertSkillMention(skill);
                        }}
                      >
                        <span className="chat-panel__skill-mention-name">{label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <ReferencePanelContent
                  tab={referenceTab}
                  onTabChange={setReferenceTab}
                  query={referenceQuery}
                  items={activeSuggestionItems}
                  catalog={referenceCatalog}
                  activeIndex={mentionState.activeIndex}
                  onActiveIndexChange={setReferenceIndex}
                  onSelect={insertPresetReference}
                >
                  {!referencePresetTab && <>
                    {referenceTreesLoading ? <div className="chat-panel__skill-mention-empty">加载文件中...</div> : null}
                    {!referenceTreesLoading && referenceTreesError ? (
                      <div className="chat-panel__skill-mention-empty">{referenceTreesError}</div>
                    ) : null}
                    <div className="chat-panel__reference-section">
                      <div className="chat-panel__reference-section-header">
                        <span className="chat-panel__reference-section-title">本地文件</span>
                        <AntUpload
                          multiple
                          accept={uploadAccept}
                          beforeUpload={handleBeforeUpload}
                          showUploadList={false}
                          disabled={false}
                        >
                          <Button
                            type="default"
                            size="small"
                            className="chat-panel__reference-upload-action"
                            icon={<Plus className="chat-panel__skill-mention-empty-action-icon" />}
                          >
                            选择
                          </Button>
                        </AntUpload>
                      </div>
                      {filteredUploadedFiles.length === 0 ? (
                        <div className="chat-panel__reference-empty">
                          {uploadedFileMeta.length === 0 ? '暂无本地文件' : '没有匹配的本地文件'}
                        </div>
                      ) : null}
                      {filteredUploadedFiles.map((file, index) => {
                        const isActive = activeSuggestionUid
                          ? activeSuggestionUid === file.uid
                          : index === mentionState.activeIndex;
                        return (
                          <FileReferenceButton
                            key={file.uid || file.url || file.name}
                            file={file}
                            className={`chat-panel__skill-mention-item chat-panel__file-reference-item ${isActive ? 'active' : ''}`}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              insertFileReference(file);
                            }}
                          >
                            <span className="chat-panel__file-reference-item-thumb">
                              {renderFileThumb(file)}
                            </span>
                            <span className="chat-panel__file-reference-item-main">
                              <span className="chat-panel__skill-mention-name">{getFileDisplayName(file)}</span>
                            </span>
                          </FileReferenceButton>
                        );
                      })}
                    </div>
                    {primarySkillWorkdir ? (
                      <div className="chat-panel__reference-section">
                        <div className="chat-panel__reference-section-title">工作空间</div>
                        {renderReferenceRoot(
                          `workspace-root:${primarySkillWorkdir}`,
                          workspaceReferenceRootLabel,
                          filteredWorkspaceReferenceNodes,
                          primarySkillWorkdir,
                          'workspace'
                        )}
                      </div>
                    ) : null}
                    <div className="chat-panel__reference-section">
                      <div className="chat-panel__reference-section-title">剪映预设</div>
                      {presetReferenceFiles.map((file) => (
                        <button
                          key={file.uid}
                          type="button"
                          className={`chat-panel__reference-tree-item${activeSuggestionUid === file.uid ? ' active' : ''}`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => insertFileReference(file)}
                        >
                          <Folder className="chat-panel__reference-tree-icon" size={14} />
                          <span className="chat-panel__reference-tree-label">{file.name}</span>
                        </button>
                      ))}
                      {!presetReferences.root ? (
                        <div className="chat-panel__reference-empty">请先在设置中配置预设目录</div>
                      ) : null}
                      {presetReferences.root && !presetReferences.loading && !presetReferences.error && presetReferenceFiles.length === 0 ? (
                        <div className="chat-panel__reference-empty">{referenceQuery ? '没有匹配的剪映预设' : '暂无本地剪映预设'}</div>
                      ) : null}
                      {presetReferences.error ? <div className="chat-panel__reference-empty" role="alert">{presetReferences.error}</div> : null}
                      {presetReferences.loading || presetReferences.hasMore || presetReferences.error ? (
                        <button
                          type="button"
                          className="chat-panel__reference-load-more"
                          disabled={presetReferences.loading}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={presetReferences.loadMore}
                        >
                          {presetReferences.loading ? '加载中...' : presetReferences.error ? '重试' : '加载更多'}
                        </button>
                      ) : null}
                    </div>
                  </>}
                </ReferencePanelContent>
              )}
            </div>
          ) : null}
          {showAttachmentUploadCards ? (
            <AttachmentUploadCards
              onSelectFolder={handleSelectMaterialFolder}
              onSelect={(purpose) => {
                const trigger = purpose === 'reference' ? referenceUploadTriggerRef : materialUploadTriggerRef;
                trigger.current?.click();
              }}
              onDropFiles={(files, purpose) => {
                resetDragState();
                queueFilesForUpload(files, { purpose });
              }}
            />
          ) : null}
          <div className={`chat-panel__input-editor${inputEditorHidden ? ' chat-panel__input-editor--hidden' : ''}${showVoiceSquareTextTemplates ? ' chat-panel__input-editor--with-voice-templates' : ''}`}>
            <EditorContent
              editor={editor}
              className="chat-panel__input chat-panel__input--tiptap"
              style={{ '--input-placeholder': JSON.stringify(String(input || '').length ? '' : inputPlaceholder).replace(/\\r\\n|\\r|\\n/g, '\\a ') }}
            />
            {showVoiceSquareTextTemplates ? (
              <div className="chat-panel__voice-template-list" aria-label="AI朗读模板文案">
                {VOICE_SQUARE_TEXT_TEMPLATES.map((template) => (
                  <button
                    key={template.label}
                    type="button"
                    className="chat-panel__voice-template-chip"
                    disabled={false}
                    title={template.content}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => handleVoiceSquareTemplateApply(template.content)}
                  >
                    {template.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {modelPickerOpen && hoveredModelCard ? (
        <div
          ref={modelHoverCardRef}
          className="chat-panel__model-hover-card"
          onPointerEnter={cancelModelHoverClose}
          onPointerLeave={scheduleModelHoverClose}
          onPointerDown={(event) => { event.stopPropagation(); event.nativeEvent.stopImmediatePropagation(); }}
          onMouseDown={(event) => { if (event.target.tagName !== 'INPUT') event.preventDefault(); event.stopPropagation(); }}
          onClick={(event) => event.stopPropagation()}
          onFocus={cancelModelHoverClose}
          onBlur={scheduleModelHoverClose}
          onKeyDown={(event) => { if (event.key === 'Escape') dismissModelPicker(); }}
          style={{
            left: `${hoveredModelCard.left}px`,
            top: `${hoveredModelCard.top}px`,
          }}
        >
          {renderModelOptionPopoverContent(
            hoveredModelCard.text,
            hoveredModelCard.description,
            hoveredModelCard.priceMultiplier,
            hoveredModelCard.option,
          )}
        </div>
      ) : null}
    </div>
  );
};

export default Composer;
