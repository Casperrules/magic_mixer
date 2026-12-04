import type {
  AuthUser,
  ExportResponse,
  HealthResponse,
  MediaAsset,
  TimelineProject,
  TokenResponse,
  UsageMetrics,
} from '../types/timeline';

export class PaymentRequiredError extends Error {
  amountCents: number;
  currency: string;
  filename: string;

  constructor(message: string, amountCents: number, currency: string, filename: string) {
    super(message);
    this.name = 'PaymentRequiredError';
    this.amountCents = amountCents;
    this.currency = currency;
    this.filename = filename;
  }
}

let accessToken: string | null = null;
let csrfToken: string | null = null;
let refreshPromise: Promise<TokenResponse | null> | null = null;
let onAuthExpired: (() => void) | null = null;

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

export function setAuthExpiredHandler(handler: () => void): void {
  onAuthExpired = handler;
}

export function clearTokens(): void {
  accessToken = null;
  csrfToken = null;
}

function applySession(data: TokenResponse): void {
  accessToken = data.access_token;
  csrfToken = data.csrf_token;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

async function tryRefresh(): Promise<TokenResponse | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const tokenForCsrf = csrfToken || readCookie('csrf_token');
      if (!tokenForCsrf) return null;
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-CSRF-Token': tokenForCsrf,
        },
      });
      if (!res.ok) {
        clearTokens();
        return null;
      }
      const data = (await res.json()) as TokenResponse;
      applySession(data);
      return data;
    } catch {
      clearTokens();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function authFetch(input: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const res = await fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retry) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return authFetch(input, init, false);
    }
    onAuthExpired?.();
  }
  return res;
}

export const apiClient = {
  async health(): Promise<HealthResponse> {
    const res = await fetch('/api/health');
    return handleResponse<HealthResponse>(res);
  },

  async register(username: string, password: string): Promise<TokenResponse> {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await handleResponse<TokenResponse>(res);
    applySession(data);
    return data;
  },

  async login(username: string, password: string): Promise<TokenResponse> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await handleResponse<TokenResponse>(res);
    applySession(data);
    return data;
  },

  async refreshSession(): Promise<TokenResponse | null> {
    return tryRefresh();
  },

  async logout(): Promise<void> {
    const tokenForCsrf = csrfToken || readCookie('csrf_token');
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: tokenForCsrf ? { 'X-CSRF-Token': tokenForCsrf } : {},
      });
    } finally {
      clearTokens();
    }
  },

  async me(): Promise<AuthUser> {
    const res = await authFetch('/api/auth/me');
    return handleResponse<AuthUser>(res);
  },

  async metrics(): Promise<UsageMetrics> {
    const res = await authFetch('/api/metrics');
    return handleResponse<UsageMetrics>(res);
  },

  async ingestUrl(url: string, label?: string, tag = 'Song'): Promise<MediaAsset> {
    const res = await authFetch('/api/ingest/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, label: label || undefined, tag }),
    });
    return handleResponse<MediaAsset>(res);
  },

  async ingestUpload(
    file: File | Blob,
    filename: string,
    label?: string,
    tag = 'Song',
    sourceType: 'upload' | 'recording' = 'upload'
  ): Promise<MediaAsset> {
    const form = new FormData();
    form.append('file', file, filename);
    if (label) form.append('label', label);
    form.append('tag', tag);
    form.append('source_type', sourceType);

    const res = await authFetch('/api/ingest/upload', {
      method: 'POST',
      body: form,
    });
    return handleResponse<MediaAsset>(res);
  },

  async fetchMediaArrayBuffer(assetId: string): Promise<ArrayBuffer> {
    const res = await authFetch(`/api/media/${assetId}`);
    if (!res.ok) throw new Error(`Failed to load audio ${assetId} (${res.status})`);
    return res.arrayBuffer();
  },

  async loadProject(): Promise<TimelineProject> {
    const res = await authFetch('/api/project');
    return handleResponse<TimelineProject>(res);
  },

  async saveProject(project: TimelineProject): Promise<{ status: string }> {
    const res = await authFetch('/api/project/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(project),
    });
    return handleResponse<{ status: string }>(res);
  },

  async exportMixtape(project: TimelineProject): Promise<ExportResponse> {
    const res = await authFetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(project),
    });
    return handleResponse<ExportResponse>(res);
  },

  async downloadExport(downloadUrl: string, filename: string): Promise<void> {
    const res = await authFetch(downloadUrl);
    if (res.status === 402) {
      let msg = 'Payment required to download this mixtape.';
      let cents = 199;
      let currency = 'USD';
      try {
        const body = await res.json();
        const detail = body?.detail;
        if (detail && typeof detail === 'object') {
          msg = detail.message || msg;
          cents = detail.amount_cents ?? cents;
          currency = detail.currency ?? currency;
        }
      } catch {
        // ignore parse error
      }
      throw new PaymentRequiredError(msg, cents, currency, filename);
    }
    if (!res.ok) {
      throw new Error(`Download failed (${res.status}): login required`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
};
