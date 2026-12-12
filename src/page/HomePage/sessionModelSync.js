const text = (value) => String(value ?? '').trim();

const asLevelMap = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/**
 * Sessions store `provider:modelId`; the desktop picker uses the bare model id for
 * official models and `providerId:modelId` for custom ones. Map through the option
 * list so both sides always address the same option.
 */
export function toDesktopModelValue(backendModel, options = []) {
  const model = text(backendModel);
  if (!model) return '';
  const list = Array.isArray(options) ? options : [];
  const match = list.find((option) => text(option?.value) === model)
    || list.find((option) => text(option?.value) && model.endsWith(`:${text(option.value)}`));
  return match ? text(match.value) : '';
}

/**
 * Adopt model/thinking choices pushed from a channel command. Only the session's
 * current model carries a level, so a missing `thinking_level` key leaves the
 * desktop's per-model map untouched (legacy sessions seed it on their next change).
 */
export function applyBackendModelPreferences(sessions, backendSession, options = []) {
  const runtimeSessionId = text(backendSession?.id);
  if (!runtimeSessionId || !Array.isArray(sessions)) return sessions;
  const modelValue = toDesktopModelValue(backendSession?.model, options);
  const configuration = backendSession?.configuration;
  const hasLevel = Boolean(configuration) && typeof configuration === 'object'
    && Object.prototype.hasOwnProperty.call(configuration, 'thinking_level');
  const level = hasLevel ? text(configuration.thinking_level).toLowerCase() : '';
  let changed = false;
  const next = sessions.map((session) => {
    if (text(session?.runtimeSessionId) !== runtimeSessionId) return session;
    const patch = {};
    if (modelValue && session.model !== modelValue) patch.model = modelValue;
    if (modelValue && hasLevel) {
      const levels = asLevelMap(session.modelThinkingLevels);
      if (levels[modelValue] !== level) patch.modelThinkingLevels = { ...levels, [modelValue]: level };
    }
    if (!Object.keys(patch).length) return session;
    changed = true;
    return { ...session, ...patch };
  });
  return changed ? next : sessions;
}

/** Payload for writing a desktop model/thinking change back to the session. */
export function buildModelPreferenceUpdate(session, modelValue, levels) {
  const sessionId = text(session?.runtimeSessionId);
  const model = text(modelValue);
  if (!sessionId || !model) return null;
  return {
    sessionId,
    model,
    configuration: { thinking_level: text(asLevelMap(levels)[model]).toLowerCase() }
  };
}