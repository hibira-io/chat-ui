// A client for a customer-managed chat backend: your own application's
// chat routes (spec/openapi.yaml), served by a Hibira chat package such as
// hibira-io/laravel's local driver, or by your own code. Messages live in
// your database and are read over HTTPS; the Hibira channel only carries
// hints (PROTOCOL.md). Nothing here talks to the Hibira Chat API.

/** The channel a conversation's hints go to (PROTOCOL.md). */
export const conversationChannel = (id, prefix = 'private-chat.') => prefix + id;

/** How many pages one load() reads before it lets the next poll go on. */
const MAX_PAGES = 10;

export class ChatBackendError extends Error {
  /**
   * @param {string} message
   * @param {{ status: number, code?: string, details?: any }} info
   */
  constructor(message, info) {
    super(message);
    this.name = 'ChatBackendError';
    this.status = info.status;
    this.code = info.code ?? 'error';
    this.details = info.details;
  }
}

/** A random id for idempotent sends (`client_id`). */
export function clientId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

/**
 * @param {{
 *   baseUrl: string,
 *   fetch?: typeof fetch,
 *   headers?: () => Record<string, string> | Promise<Record<string, string>>,
 *   credentials?: RequestCredentials,
 *   limit?: number,
 * }} options
 */
export function createChatClient(options) {
  if (!options?.baseUrl) throw new TypeError('createChatClient() needs a baseUrl, such as "/api/chat".');
  let base = String(options.baseUrl);
  while (base.endsWith('/')) base = base.slice(0, -1);
  const f = options.fetch ?? globalThis.fetch?.bind(globalThis);
  if (!f) throw new TypeError('createChatClient() needs fetch.');
  const limit = options.limit ?? 100;

  async function call(method, path, { query, body, signal, form } = {}) {
    const qs = query
      ? '?' +
        Object.entries(query)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
          .join('&')
      : '';
    const headers = { Accept: 'application/json', ...((await options.headers?.()) ?? {}) };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await f(base + path + (qs.length > 1 ? qs : ''), {
      method,
      headers,
      body: payload,
      signal,
      credentials: options.credentials ?? 'same-origin',
    });
    if (res.status === 204) return {};
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const e = data?.error ?? {};
      throw new ChatBackendError(e.message || `Chat request failed (${res.status})`, { status: res.status, code: e.code, details: e.details });
    }
    return data;
  }

  const seg = (v) => encodeURIComponent(String(v));
  const conv = (id) => `/conversations/${seg(id)}`;

  const client = {
    request: call,
    /** The signed-in user's conversations, latest activity first. */
    conversations: ({ cursor, limit: n, signal } = {}) => call('GET', '/conversations', { query: { cursor, limit: n }, signal }),
    conversation: (id, { signal } = {}) => call('GET', conv(id), { signal }),
    createConversation: (body) => call('POST', '/conversations', { body }),
    /** Messages after `after` plus changes since `rev` (spec "Sync"). */
    sync: (id, { after = 0, rev = 0, limit: n = limit, signal } = {}) =>
      call('GET', conv(id) + '/messages', { query: { after, since_rev: rev, limit: n }, signal }),
    /** Older messages, for scrolling back: the `limit` before `before`. */
    history: (id, { before, limit: n = 50, signal } = {}) => call('GET', conv(id) + '/messages', { query: { before, limit: n }, signal }),
    send: (id, text, extra = {}) =>
      call('POST', conv(id) + '/messages', { body: { client_id: extra.client_id ?? clientId(), text, ...extra } }),
    edit: (id, seq, text) => call('PATCH', conv(id) + `/messages/${seg(seq)}`, { body: { text } }),
    remove: (id, seq) => call('DELETE', conv(id) + `/messages/${seg(seq)}`),
    react: (id, seq, emoji) => call('POST', conv(id) + `/messages/${seg(seq)}/reactions`, { body: { emoji } }),
    unreact: (id, seq, emoji) => call('DELETE', conv(id) + `/messages/${seg(seq)}/reactions`, { query: { emoji } }),
    read: (id, seq) => call('POST', conv(id) + '/read', { body: { seq } }),
    typing: (id) => call('POST', conv(id) + '/typing', { body: {} }),
    search: (id, q, { signal } = {}) => call('GET', conv(id) + '/search', { query: { q }, signal }),
    members: (id) => call('GET', conv(id) + '/members'),
    addMember: (id, user_id, role) => call('POST', conv(id) + '/members', { body: { user_id, role } }),
    removeMember: (id, user_id) => call('DELETE', conv(id) + `/members/${seg(user_id)}`),
    upload: (id, file, name) => {
      const form = new FormData();
      form.append('file', file, name ?? file?.name);
      return call('POST', conv(id) + '/attachments', { form });
    },

    /**
     * load() and send() for createConversation(), so the components read
     * and write this conversation in your database.
     * @param {string} id
     */
    forConversation(id) {
      return {
        channel: conversationChannel(id),
        async load(after, signal, cursor) {
          let messages = [];
          let changes = [];
          let rev = cursor?.rev ?? 0;
          let from = after;
          let extra = {};
          for (let page = 0; page < MAX_PAGES; page++) {
            const out = await client.sync(id, { after: from, rev, signal });
            const { messages: m = [], changes: c = [], rev: r, has_more, ...rest } = out;
            messages = messages.concat(m);
            changes = changes.concat(c);
            if (typeof r === 'number') rev = Math.max(rev, r);
            extra = { ...extra, ...rest };
            if (!has_more) break;
            if (m.length) from = m[m.length - 1].seq;
          }
          return { ...extra, messages, changes, rev };
        },
        send: (text, more) => client.send(id, text, more),
      };
    },
  };
  return client;
}
