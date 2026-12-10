import type { SerializedError } from '@renderer/types/error'
import { isSessionStartTimeout } from '../../../shared/chatError'

export interface ErrorClassification {
  category:
    | 'auth'
    | 'auth_session'
    | 'aborted'
    | 'model'
    | 'quota'
    | 'context_length'
    | 'payload'
    | 'request'
    | 'network'
    | 'proxy'
    | 'stream'
    | 'startup_timeout'
    | 'content'
    | 'server'
    | 'deprecated'
    | 'knowledge'
    | 'ocr'
    | 'mcp'
    | 'parse'
    | 'unknown'
  i18nKey: string
  navTarget: string | null
}

// Only explicit monetary/points failures qualify for payment, not generic quota or throttling.
export function isInsufficientBalanceError(error?: SerializedError): boolean {
  const text = `${error?.message ?? ''} ${error?.code ?? ''}`
  return /\binsufficient[\s_]+(?:remaining[\s_]+)?(?:balance|points?|credits?)\b|\b(?:balance|points?|credits?)[\s_]+(?:is[\s_]+)?insufficient\b|(?:余额|餘額|积分|積分|剩余点数|剩餘點數|点数|點數)不足/i.test(text)
}

export function getHttpErrorStatus(error?: SerializedError): number | undefined {
  const status = error?.statusCode ?? error?.status
  const numeric = typeof status === 'number' ? status : typeof status === 'string' && /^[45]\d{2}$/.test(status) ? Number(status) : undefined
  if (numeric !== undefined && Number.isInteger(numeric) && numeric >= 400 && numeric < 600) return numeric
  // PI may preserve only the SDK message, without structured HTTP status fields.
  const message = error?.message?.trim() ?? ''
  const match = message.match(/^([45]\d{2})(?:\s+status code\b|\s*:)/i) ??
    message.match(/\b(?:http(?:\s+status)?|status(?:\s+code)?)\s*[:=]?\s*([45]\d{2})\b/i)
  return match ? Number(match[1]) : undefined
}

export function classifyError(error?: SerializedError, providerId?: string): ErrorClassification {
  if (!error) {
    return { category: 'unknown', i18nKey: 'error.diagnosis.unknown', navTarget: null }
  }

  const numStatus = getHttpErrorStatus(error)
  const msg = ((error.message as string) || '').toLowerCase()
  const code = String((error as Record<string, unknown>).code ?? '').toLowerCase()
  const name = String(error.name ?? '').toLowerCase()
  const i18nKey = String(error.i18nKey ?? '')
  const providerSuffix = providerId ? `?id=${providerId}` : ''

  // User/system aborted requests
  if (
    code === 'aborted' ||
    code === 'aborterror' ||
    code === 'err_canceled' ||
    code === 'cancelled' ||
    name === 'aborterror' ||
    i18nKey === 'stream_paused' ||
    msg.includes('request was aborted') ||
    msg.includes('request aborted') ||
    msg.includes('aborted by user') ||
    msg.includes('signal is aborted') ||
    msg.includes('operation was aborted')
  ) {
    return { category: 'aborted', i18nKey: 'error.diagnosis.aborted', navTarget: null }
  }

  // Startup watchdog failures are not interrupted responses or network timeouts.
  // Match persisted detail as well as code/message before generic stream heuristics.
  if (isSessionStartTimeout(error)) {
    return { category: 'startup_timeout', i18nKey: 'error.diagnosis.startup_timeout', navTarget: null }
  }

  // OAuth refresh-token rejection means the user must authorize the provider again.
  // Refresh endpoints commonly report this as HTTP 400 + invalid_grant.
  if (
    msg.includes('invalid_grant') ||
    ((msg.includes('refresh token') || msg.includes('refresh_token')) &&
      (msg.includes('invalid') || msg.includes('expired') || msg.includes('revoked')))
  ) {
    return {
      category: 'auth_session',
      i18nKey: 'error.diagnosis.session_expired',
      navTarget: `/settings/provider${providerSuffix}`
    }
  }

  // Some gateways return billing failures as HTTP 403. Prefer the explicit
  // upstream quota code/message over the generic HTTP auth classification.
  if (
    isInsufficientBalanceError(error) ||
    numStatus === 429 ||
    msg.includes('quota') ||
    msg.includes('rate_limit') ||
    msg.includes('rate limit') ||
    msg.includes('insufficient_balance') ||
    msg.includes('insufficient balance') ||
    msg.includes('insufficient_quota') ||
    msg.includes('insufficient_user_quota')
  ) {
    return { category: 'quota', i18nKey: 'error.diagnosis.quota', navTarget: `/settings/provider${providerSuffix}` }
  }

  // The VectCut gateway reports transient upstream outages as HTTP 403 with
  // type "billing_error" / "上游服务暂时不可用". This is a server-side issue the
  // user cannot fix by reconfiguring their API key, so do not label it as auth.
  if (
    code === 'billing_error' ||
    msg.includes('billing_error') ||
    msg.includes('上游服务暂时不可用') ||
    msg.includes('upstream service is temporarily unavailable')
  ) {
    return { category: 'server', i18nKey: 'error.diagnosis.server', navTarget: null }
  }

  // Auth errors (401/403)
  if (
    numStatus === 401 ||
    numStatus === 403 ||
    msg.includes('invalid_api_key') ||
    msg.includes('authentication') ||
    msg.includes('unauthorized') ||
    msg.includes('forbidden')
  ) {
    return { category: 'auth', i18nKey: 'error.diagnosis.auth', navTarget: `/settings/provider${providerSuffix}` }
  }

  // Model not found (404)
  if (
    numStatus === 404 ||
    msg.includes('model_not_found') ||
    msg.includes('model not found') ||
    msg.includes('model does not exist')
  ) {
    return { category: 'model', i18nKey: 'error.diagnosis.model', navTarget: `/settings/provider${providerSuffix}` }
  }

  // Tool schema errors are rejected before model usage, so do not present them as quota/billing issues.
  if (
    msg.includes('invalid_function_parameters') ||
    msg.includes('invalid schema for function') ||
    (msg.includes('function.parameters') && msg.includes('invalid_request_error'))
  ) {
    return { category: 'mcp', i18nKey: 'error.diagnosis.tool_schema', navTarget: '/settings/mcp/servers' }
  }

  // Context length exceeded
  if (
    msg.includes('context_length_exceeded') ||
    msg.includes('too many tokens') ||
    msg.includes('maximum context length') ||
    msg.includes('上下文过长') ||
    msg.includes('repeated claude auto-compaction loop')
  ) {
    return { category: 'context_length', i18nKey: 'error.diagnosis.context_length', navTarget: null }
  }

  // Payload too large (413)
  if (numStatus === 413 || msg.includes('payload too large') || msg.includes('request entity too large')) {
    return { category: 'payload', i18nKey: 'error.diagnosis.payload', navTarget: null }
  }

  // Timeouts and empty responses have actionable messages even without a raw message.
  if (
    i18nKey === 'request_timeout' ||
    numStatus === 408 ||
    numStatus === 504 ||
    name.includes('timeout') ||
    code === 'etimedout' ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('timed out')
  ) {
    return { category: 'network', i18nKey: 'error.diagnosis.timeout', navTarget: null }
  }

  if (
    i18nKey === 'no_response' ||
    msg === 'no_response' ||
    /\b(no response|empty response|no output generated)\b/.test(msg)
  ) {
    return { category: 'unknown', i18nKey: 'error.diagnosis.empty_response', navTarget: null }
  }

  // Network errors
  if (
    /^connection (error|failed)\.?$/i.test(msg.trim()) ||
    name === 'apiconnectionerror' ||
    ['econnrefused', 'enotfound', 'enetunreach', 'err_network'].includes(code) ||
    msg.includes('econnrefused') ||
    msg.includes('network') ||
    msg.includes('fetch failed') ||
    msg.includes('enotfound')
  ) {
    return { category: 'network', i18nKey: 'error.diagnosis.network', navTarget: '/settings/general' }
  }

  // Proxy / SSL certificate errors
  if (
    msg.includes('proxy') ||
    msg.includes('socks') ||
    msg.includes('certificate') ||
    msg.includes('self-signed') ||
    msg.includes('unable_to_verify_leaf_signature')
  ) {
    return { category: 'proxy', i18nKey: 'error.diagnosis.proxy', navTarget: '/settings/general' }
  }

  // Stream interrupted
  if (msg.includes('econnreset') || msg.includes('stream') || msg.includes('connection reset')) {
    return { category: 'stream', i18nKey: 'error.diagnosis.stream', navTarget: null }
  }

  // Content filter / provider moderation rejections. OpenAI reports usage-policy
  // flags as "Invalid prompt ... flagged ..." (often without a usable status),
  // so explicit policy signals must not depend on HTTP 400.
  if (
    code === 'content_policy_violation' ||
    msg.includes('content_policy') ||
    msg.includes('usage policy') ||
    msg.includes('content management policy') ||
    msg.includes('responsibleaipolicyviolation') ||
    (msg.includes('invalid prompt') && msg.includes('flagged')) ||
    (numStatus === 400 && (msg.includes('content_filter') || msg.includes('safety')))
  ) {
    return { category: 'content', i18nKey: 'error.diagnosis.content', navTarget: null }
  }

  // Server errors (5xx)
  if (numStatus && numStatus >= 500) {
    return { category: 'server', i18nKey: 'error.diagnosis.server', navTarget: null }
  }

  // Model deprecated / retired
  if (msg.includes('deprecated') || msg.includes('retired') || msg.includes('sunset') || msg.includes('decommission')) {
    return {
      category: 'deprecated',
      i18nKey: 'error.diagnosis.deprecated',
      navTarget: `/settings/provider${providerSuffix}`
    }
  }

  // Knowledge base / embedding
  if (msg.includes('embedding') || msg.includes('vectorize') || msg.includes('knowledge base')) {
    return { category: 'knowledge', i18nKey: 'error.diagnosis.knowledge', navTarget: '/knowledge' }
  }

  // OCR errors
  if (msg.includes('ocr') || msg.includes('engine not initialized') || msg.includes('recognition failed')) {
    return { category: 'ocr', i18nKey: 'error.diagnosis.ocr', navTarget: null }
  }

  // MCP errors
  if (msg.includes('mcp server') || msg.includes('mcp connection') || msg.includes('mcp error')) {
    return { category: 'mcp', i18nKey: 'error.diagnosis.mcp', navTarget: '/settings/mcp/servers' }
  }

  if (numStatus === 400) {
    return { category: 'request', i18nKey: 'error.diagnosis.request_rejected', navTarget: null }
  }

  // Response parse errors
  if (
    msg.includes('json') ||
    msg.includes('unexpected token') ||
    msg.includes('invalid response') ||
    msg.includes('parse error')
  ) {
    return { category: 'parse', i18nKey: 'error.diagnosis.parse', navTarget: null }
  }

  return { category: 'unknown', i18nKey: 'error.diagnosis.unknown', navTarget: null }
}
