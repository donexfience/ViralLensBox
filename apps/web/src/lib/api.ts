import type {
  ChatStreamEvent,
  ConversationDTO,
  DocumentDTO,
  DocumentVersionDTO,
  DynamicSuggestionDTO,
  MessageDTO,
  SystemHealthDTO,
  UserDTO,
} from '@virallens/shared';

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000';

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body && !(init.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export const api = {
  health: () => apiFetch<SystemHealthDTO>('/api/health'),

  me: () => apiFetch<{ user: UserDTO }>('/api/auth/me'),

  signup: (payload: { email: string; name: string; password: string }) =>
    apiFetch<{ user: UserDTO }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ user: UserDTO }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  deleteAccount: () => apiFetch<{ deleted: boolean }>('/api/account', { method: 'DELETE' }),

  listDocuments: () => apiFetch<{ documents: DocumentDTO[] }>('/api/documents'),

  getDocument: (id: string) =>
    apiFetch<{ document: DocumentDTO; versions: DocumentVersionDTO[] }>(`/api/documents/${id}`),

  uploadDocument: (file: File, targetDocumentId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (targetDocumentId) form.append('documentId', targetDocumentId);
    const endpoint = targetDocumentId
      ? `/api/documents/${targetDocumentId}/versions`
      : '/api/documents/upload';
    return apiFetch<{
      document: DocumentDTO;
      version: DocumentVersionDTO;
      deduplicated: boolean;
      isNewVersion: boolean;
    }>(endpoint, {
      method: 'POST',
      body: form,
    });
  },

  reindexDocument: (id: string) =>
    apiFetch<{ document: DocumentDTO }>(`/api/documents/${id}/reindex`, { method: 'POST' }),

  deleteDocument: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),

  documentDownloadUrl: (id: string, versionId?: string, inline = false, page?: number) => {
    const params = new URLSearchParams();
    if (versionId) params.set('versionId', versionId);
    if (inline) params.set('inline', '1');
    const qs = params.toString();
    const hash = inline && page ? `#page=${page}` : '';
    return `${API_BASE}/api/documents/${id}/download${qs ? `?${qs}` : ''}${hash}`;
  },

  listConversations: () => apiFetch<{ conversations: ConversationDTO[] }>('/api/conversations'),

  createConversation: (title?: string, scopeDocumentIds: string[] = []) =>
    apiFetch<{ conversation: ConversationDTO }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, scopeDocumentIds }),
    }),

  updateConversation: (id: string, scopeDocumentIds: string[], title?: string) =>
    apiFetch<{ conversation: ConversationDTO }>(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ scopeDocumentIds, title }),
    }),

  deleteConversation: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),

  getMessages: (conversationId: string) =>
    apiFetch<{ messages: MessageDTO[] }>(`/api/conversations/${conversationId}/messages`),

  getDynamicSuggestions: (scopeDocumentIds: string[] = [], avoidQuestions: string[] = []) =>
    apiFetch<{ suggestions: DynamicSuggestionDTO[] }>('/api/suggestions', {
      method: 'POST',
      body: JSON.stringify({ scopeDocumentIds, avoidQuestions }),
    }),

  getFollowUps: (conversationId: string) =>
    apiFetch<{ followUps: string[] }>(`/api/conversations/${conversationId}/followups`, {
      method: 'POST',
    }),

  async streamMessage(
    conversationId: string,
    content: string,
    scopeDocumentIds: string[],
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${API_BASE}/api/conversations/${conversationId}/messages?stream=1`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ content, scopeDocumentIds }),
      signal,
    });

    if (!res.ok || !res.body) {
      let msg = `Chat request failed (${res.status})`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        const lines = frame.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const parsed = JSON.parse(payload) as ChatStreamEvent;
            onEvent(parsed);
          } catch {
            // ignore malformed frame
          }
        }
      }
    }
  },
};
