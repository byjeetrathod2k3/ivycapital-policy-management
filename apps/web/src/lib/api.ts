export class ApiError extends Error {
  status: number;
  details?: unknown;
  correlationId?: string;

  constructor(message: string, status: number, details?: unknown, correlationId?: string) {
    super(message);
    this.status = status;
    this.details = details;
    this.correlationId = correlationId;
  }
}

async function fetchWithAutoRefresh(url: string, options: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
  });

  if (res.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/refresh')) {
    const refreshRes = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    });
    if (refreshRes.ok) {
      return fetch(url, {
        ...options,
        credentials: 'include',
      });
    }
  }
  return res;
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit & { rawBody?: boolean } = {},
): Promise<T> {
  const url = path.startsWith('/api/v1') ? path : `/api/v1${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetchWithAutoRefresh(url, { ...options, headers });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      json?.error?.message || `HTTP ${res.status}`,
      res.status,
      json?.error?.details,
      json?.error?.correlationId,
    );
  }
  return (json && 'data' in json ? json.data : json) as T;
}

export async function apiRequestWithMeta<T = any>(
  path: string,
): Promise<{
  data: T;
  meta?: { page: number; pageSize: number; total: number; totalPages: number };
  summary?: Record<string, any>;
}> {
  const url = path.startsWith('/api/v1') ? path : `/api/v1${path.startsWith('/') ? path : `/${path}`}`;
  const res = await fetchWithAutoRefresh(url, {});
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      json?.error?.message || `HTTP ${res.status}`,
      res.status,
      json?.error?.details,
      json?.error?.correlationId,
    );
  }
  return { data: json.data as T, meta: json.meta, summary: json.summary };
}
