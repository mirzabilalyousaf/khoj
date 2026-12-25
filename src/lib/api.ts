// Typed API client for KHOJ /api/v1 — session token held strictly in JS memory

let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  code: string;
  status: number;
  details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    formData?: FormData;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  if (!options.formData && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api/v1${path}`, {
    method: options.method || (options.body !== undefined || options.formData ? 'POST' : 'GET'),
    headers,
    body: options.formData ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    signal: options.signal,
  });

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `Request failed (${res.status}).`,
      json?.error?.details || {},
    );
  }
  return json.data as T;
}

export async function downloadPrivateAttachment(attachmentId: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;
  const res = await fetch(`/api/v1/attachments/${attachmentId}`, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Unable to download private attachment.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Authenticated SSE stream reader using fetch (keeps Bearer token out of URL query strings)
export function subscribeRealtime(
  onEvent: (eventType: string, data: unknown) => void,
): () => void {
  if (!memoryToken) return () => {};
  const controller = new AbortController();

  (async () => {
    try {
      const res = await fetch('/api/v1/events', {
        headers: { Authorization: `Bearer ${memoryToken}` },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          let eventType = 'message';
          let dataLine = '';
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (dataLine) {
            try {
              onEvent(eventType, JSON.parse(dataLine));
            } catch {
              // ignore non-json heartbeat
            }
          }
        }
      }
    } catch {
      // Closed or offline; polling/refresh fallback remains active
    }
  })();

  return () => controller.abort();
}
