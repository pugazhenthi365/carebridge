import type { ApiErrorBody } from '@carebridge/shared';

/**
 * Thin fetch wrapper. All calls go to the same-origin `/api` path:
 * Vite proxies it in development and a Vercel rewrite proxies it in
 * production, so the session cookie is always first-party.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function api<T>(path: string, init: { method?: Method; body?: unknown } = {}): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      credentials: 'include',
      // FormData sets its own multipart boundary header.
      headers: init.body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
}

/** First field-level message of a validation error, for compact inline display. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const details = err.details as { path: string; message: string }[] | undefined;
    if (err.code === 'VALIDATION_ERROR' && Array.isArray(details) && details[0]) return `${details[0].path ? `${details[0].path}: ` : ''}${details[0].message}`;
    return err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}
