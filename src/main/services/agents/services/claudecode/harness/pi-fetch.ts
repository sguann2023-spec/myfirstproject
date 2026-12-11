import { fetch as undiciFetch, Request as UndiciRequest, type RequestInit as UndiciRequestInit } from 'undici'
import { isVectcutApiUrl, withClientTypeHeader } from '@shared/network/clientMeta'

// Let undici resolve the current global dispatcher on every request. A private
// Agent (or a captured dispatcher) would bypass the application's proxy updates.
// pi/SDK options use DOM fetch types; undici supplies its own equivalent types.
export const sharedPiFetch: typeof globalThis.fetch = async (input, init) => {
  // Node's bundled Request and npm undici's Request have different brands.
  // Convert the former without dropping its body, headers or AbortSignal.
  const request = input instanceof globalThis.Request && !(input instanceof UndiciRequest)
    ? new UndiciRequest(input.url, input as unknown as UndiciRequestInit)
    : input
  // This transport bypasses the global fetch wrapper that tags official API requests.
  const requestInit = isVectcutApiUrl(request)
    ? {
        ...init,
        headers: withClientTypeHeader(init?.headers ?? (request instanceof UndiciRequest ? request.headers : undefined))
      }
    : init
  return undiciFetch(
    request as Parameters<typeof undiciFetch>[0],
    requestInit as UndiciRequestInit | undefined
  ) as unknown as Promise<Response>
}

/** Preserve caller-owned transports and their cancellation semantics unchanged. */
export function resolvePiFetch(customFetch?: typeof globalThis.fetch): typeof globalThis.fetch {
  return customFetch ?? sharedPiFetch
}
