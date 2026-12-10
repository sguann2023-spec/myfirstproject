import type { SerializedError } from '@renderer/types/error'
import { describe, expect, it } from 'vitest'

import { classifyError, getHttpErrorStatus, isInsufficientBalanceError } from '../errorClassifier'
import { normalizeChatError } from '../../../../shared/chatError'

function makeError(overrides: Partial<SerializedError> = {}): SerializedError {
  return { name: 'Error', message: 'test error', stack: null, ...overrides }
}

describe('classifyError', () => {
  it.each([
    { code: 'SESSION_MESSAGE_START_TIMEOUT', message: 'Session message stream did not start within 15000ms' },
    { code: 'SESSION_MESSAGE_START_TIMEOUT', message: '' },
    { message: 'SESSION_MESSAGE_START_TIMEOUT' },
    { message: 'Session message stream did not start within 15000ms' },
    { message: 'Response stream interrupted', detail: 'SESSION_MESSAGE_START_TIMEOUT' },
    { message: '', detail: 'Session message stream did not start within 15000ms' }
  ])('recognizes startup timeouts before stream/network heuristics: %j', fields => {
    const error = makeError(fields)
    expect(classifyError(error)).toEqual({
      category: 'startup_timeout', i18nKey: 'error.diagnosis.startup_timeout', navTarget: null
    })
    const normalized = normalizeChatError(error)
    expect(normalized.category).toBe('startup_timeout')
    expect(normalized.code).toBe('SESSION_MESSAGE_START_TIMEOUT')
    expect(classifyError(makeError(normalized)).category).toBe('startup_timeout')
  })

  it('keeps actual interrupted streams and ordinary timeouts distinct', () => {
    expect(classifyError(makeError({ message: 'Response stream interrupted' })).category).toBe('stream')
    expect(classifyError(makeError({ message: 'Request timed out' })).i18nKey).toBe('error.diagnosis.timeout')
    expect(normalizeChatError({ message: 'Request timeout' }).category).toBe('network')
  })
  it('returns unknown for undefined error', () => {
    const result = classifyError(undefined)
    expect(result.category).toBe('unknown')
    expect(result.navTarget).toBeNull()
  })

  it('returns unknown for empty error', () => {
    const result = classifyError(makeError({ message: '' }))
    expect(result.category).toBe('unknown')
  })

  it.each(['400 status code (no body)', 'HTTP 400 Bad Request', '400: Bad Request'])('recognizes SDK HTTP errors without structured status: %s', message => {
    const error = makeError({ message })
    expect(getHttpErrorStatus(error)).toBe(400)
    expect(classifyError(error).i18nKey).toBe('error.diagnosis.request_rejected')
    expect(classifyError(error).category).not.toBe('network')
  })

  it('uses structured HTTP status before message text and ignores unrelated numbers', () => {
    expect(getHttpErrorStatus(makeError({ statusCode: 503, message: '400 status code (no body)' }))).toBe(503)
    expect(getHttpErrorStatus(makeError({ message: 'Read 400 lines' }))).toBeUndefined()
    expect(getHttpErrorStatus(undefined)).toBeUndefined()
    expect(classifyError(makeError({ message: '503 status code (no body)' })).category).toBe('server')
  })

  // Auth
  it('classifies 401 as auth', () => {
    const result = classifyError(makeError({ statusCode: 401 }))
    expect(result.category).toBe('auth')
    expect(result.navTarget).toBe('/settings/provider')
  })

  it('classifies 401 as auth with providerId in navTarget', () => {
    const result = classifyError(makeError({ statusCode: 401 }), 'openai')
    expect(result.category).toBe('auth')
    expect(result.navTarget).toBe('/settings/provider?id=openai')
  })

  it('classifies rejected refresh tokens as a re-login requirement', () => {
    const result = classifyError(makeError({
      statusCode: 400,
      message: 'Token refresh failed (400): {"error":"invalid_grant","error_description":"Refresh Token 无效或已过期"}'
    }), 'qwen')
    expect(result.category).toBe('auth_session')
    expect(result.i18nKey).toBe('error.diagnosis.session_expired')
    expect(result.navTarget).toBe('/settings/provider?id=qwen')
  })

  it('classifies 403 as auth', () => {
    const result = classifyError(makeError({ statusCode: 403 }))
    expect(result.category).toBe('auth')
  })

  it.each([
    '403: {"code":null,"message":"上游服务暂时不可用，请稍后重试或联系客服 / Upstream service is temporarily unavailable, please retry later or contact support","param":"","type":"billing_error"}',
    '403: {"code":"bad_response_status_code","message":"上游服务暂时不可用，请稍后重试或联系客服 / Upstream service is temporarily unavailable, please retry later or contact support","param":"","type":"bad_response_status_code"}'
  ])('classifies gateway upstream outage as server, not invalid API key: %s', (message) => {
    const result = classifyError(makeError({ statusCode: 403, message }))
    expect(result.category).toBe('server')
    expect(result.i18nKey).toBe('error.diagnosis.server')
    expect(result.navTarget).toBeNull()
  })

  it('classifies invalid_api_key message as auth', () => {
    const result = classifyError(makeError({ message: 'invalid_api_key: key is expired' }))
    expect(result.category).toBe('auth')
  })

  it('classifies forbidden message as auth', () => {
    const result = classifyError(makeError({ message: 'Forbidden: access denied' }))
    expect(result.category).toBe('auth')
  })

  // Model
  it('classifies 404 as model', () => {
    const result = classifyError(makeError({ statusCode: 404 }))
    expect(result.category).toBe('model')
  })

  it('classifies model_not_found message as model', () => {
    const result = classifyError(makeError({ message: 'model_not_found: gpt-5' }))
    expect(result.category).toBe('model')
  })

  // Quota
  it.each([
    '400: {"error":{"message":"Insufficient remaining points (剩余点数不足)","type":"invalid_request_error"}}',
    'Insufficient balance', 'insufficient_balance', 'Insufficient credits',
    '余额不足', '积分不足', '餘額不足', '剩餘點數不足'
  ])('recognizes explicit balance failures: %s', (message) => {
    const error = makeError({ statusCode: 400, message })
    expect(isInsufficientBalanceError(error)).toBe(true)
    expect(classifyError(error).i18nKey).toBe('error.diagnosis.quota')
  })

  it.each(['rate limit exceeded', 'rate_limit', 'quota exhausted', 'insufficient_quota', 'insufficient_user_quota'])('does not offer payment for generic quota: %s', (message) => {
    const error = makeError({ statusCode: 429, message })
    expect(isInsufficientBalanceError(error)).toBe(false)
    expect(classifyError(error).category).toBe('quota')
  })

  it('recognizes explicit balance codes without a message', () => {
    expect(isInsufficientBalanceError(makeError({ message: '', code: 'insufficient_balance' }))).toBe(true)
    expect(isInsufficientBalanceError(undefined)).toBe(false)
  })
  it('classifies 429 as quota', () => {
    const result = classifyError(makeError({ statusCode: 429 }))
    expect(result.category).toBe('quota')
  })

  it('prefers an explicit upstream quota error over a generic HTTP 403', () => {
    const result = classifyError(makeError({
      statusCode: 403,
      message: '403: {"code":"insufficient_user_quota","message":"Insufficient balance, please top up."}'
    }))
    expect(result.category).toBe('quota')
    expect(result.i18nKey).toBe('error.diagnosis.quota')
  })

  it('classifies rate_limit message as quota', () => {
    const result = classifyError(makeError({ message: 'rate limit exceeded' }))
    expect(result.category).toBe('quota')
  })

  it('classifies insufficient_quota message as quota', () => {
    const result = classifyError(makeError({ message: 'insufficient_quota' }))
    expect(result.category).toBe('quota')
  })

  it('classifies friendly compaction fuse message as context_length', () => {
    const result = classifyError(
      makeError({
        message: '当前对话上下文过长。为了节约您的 token 消耗，已停止本次请求。请开启新对话后继续执行任务。'
      })
    )
    expect(result.category).toBe('context_length')
  })

  // Network
  it.each(['Connection error.', 'Connection failed.', 'connection error'])('classifies %s as network', (message) => {
    expect(classifyError(makeError({ message })).category).toBe('network')
  })

  it('keeps MCP connection errors distinct from network errors', () => {
    expect(classifyError(makeError({ message: 'MCP connection error.' })).category).toBe('mcp')
  })

  it('classifies econnrefused as network', () => {
    const result = classifyError(makeError({ message: 'connect ECONNREFUSED 127.0.0.1:443' }))
    expect(result.category).toBe('network')
    expect(result.navTarget).toBe('/settings/general')
  })

  it('classifies timeout as network', () => {
    const result = classifyError(makeError({ message: 'Request timeout after 30000ms' }))
    expect(result.category).toBe('network')
    expect(result.i18nKey).toBe('error.diagnosis.timeout')
  })

  it.each([
    { message: 'Request timed out.' },
    { name: 'APIConnectionTimeoutError', message: '' },
    { i18nKey: 'request_timeout', message: '' },
    { code: 'ETIMEDOUT', message: '' },
    { statusCode: 504, message: '' }
  ])('explains timeout errors from structured fields: %j', (error) => {
    expect(classifyError(makeError(error)).i18nKey).toBe('error.diagnosis.timeout')
  })

  it.each([
    { message: 'No response' },
    { message: 'Empty response from provider' },
    { i18nKey: 'no_response', message: '' }
  ])('explains empty responses: %j', (error) => {
    expect(classifyError(makeError(error)).i18nKey).toBe('error.diagnosis.empty_response')
  })

  it('recognizes structured connection errors without a message', () => {
    expect(classifyError(makeError({ name: 'APIConnectionError', message: '' })).category).toBe('network')
    expect(classifyError(makeError({ code: 'ECONNREFUSED', message: '' })).category).toBe('network')
  })

  it('recognizes explicitly paused requests', () => {
    expect(classifyError(makeError({ i18nKey: 'stream_paused', message: '' })).category).toBe('aborted')
  })

  it('classifies fetch failed as network', () => {
    const result = classifyError(makeError({ message: 'fetch failed' }))
    expect(result.category).toBe('network')
  })

  // Content filter
  it('classifies 400 + content_filter as content', () => {
    const result = classifyError(makeError({ statusCode: 400, message: 'content_filter triggered' }))
    expect(result.category).toBe('content')
    expect(result.navTarget).toBeNull()
  })

  it('does not classify content_filter without 400 status', () => {
    const result = classifyError(makeError({ message: 'content_filter triggered' }))
    expect(result.category).not.toBe('content')
  })

  it('classifies provider usage-policy moderation rejections as content without a status', () => {
    const result = classifyError(makeError({
      message: 'Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt'
    }))
    expect(result.category).toBe('content')
    expect(result.i18nKey).toBe('error.diagnosis.content')
    expect(result.navTarget).toBeNull()
  })

  it('classifies content_policy_violation codes as content', () => {
    const result = classifyError(makeError({ code: 'content_policy_violation', message: '' }))
    expect(result.category).toBe('content')
  })

  // Server
  it('classifies 500 as server', () => {
    const result = classifyError(makeError({ statusCode: 500 }))
    expect(result.category).toBe('server')
  })

  it('classifies 503 as server', () => {
    const result = classifyError(makeError({ statusCode: 503 }))
    expect(result.category).toBe('server')
  })

  // Knowledge
  it('classifies embedding error as knowledge', () => {
    const result = classifyError(makeError({ message: 'embedding model failed' }))
    expect(result.category).toBe('knowledge')
    expect(result.navTarget).toBe('/knowledge')
  })

  it('classifies knowledge base error as knowledge', () => {
    const result = classifyError(makeError({ message: 'knowledge base not found' }))
    expect(result.category).toBe('knowledge')
  })

  it('does not match plain "knowledge" without "base"', () => {
    const result = classifyError(makeError({ message: 'some knowledge issue' }))
    expect(result.category).not.toBe('knowledge')
  })

  // OCR
  it('classifies ocr error', () => {
    const result = classifyError(makeError({ message: 'OCR engine not initialized' }))
    expect(result.category).toBe('ocr')
    expect(result.navTarget).toBeNull()
  })

  // MCP
  it('classifies mcp server error', () => {
    const result = classifyError(makeError({ message: 'MCP server failed to start' }))
    expect(result.category).toBe('mcp')
    expect(result.navTarget).toBe('/settings/mcp/servers')
  })

  it('classifies mcp connection error', () => {
    const result = classifyError(makeError({ message: 'MCP connection refused' }))
    expect(result.category).toBe('mcp')
  })

  it('does not match plain "mcp" without qualifier', () => {
    const result = classifyError(makeError({ message: 'something mcp related' }))
    expect(result.category).not.toBe('mcp')
  })

  // Status as string
  it('handles status as string', () => {
    const result = classifyError(makeError({ status: '401' }))
    expect(result.category).toBe('auth')
  })
})
