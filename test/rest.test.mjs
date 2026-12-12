import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatClient, createConversation, conversationChannel, ChatBackendError } from '../index.js';

/** A fetch stand-in serving a tiny v1.1 backend from memory. */
function fakeBackend() {
  const calls = [];
  let rev = 0;
  const messages = [];
  const byClient = new Map();
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  async function fetch(url, init = {}) {
    const u = new URL(url, 'http://app.test');
    calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: init.headers, credentials: init.credentials });
    const m = u.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/messages(?:\/(\d+))?$/);
    if (!m) return json(404, { error: { code: 'not_found', message: 'Not found.' } });
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (!body.text) return json(422, { error: { code: 'invalid', message: 'Text is required.', details: { text: ['required'] } } });
      if (byClient.has(body.client_id)) return json(200, { message: byClient.get(body.client_id) });
      const msg = { id: 'm' + (messages.length + 1), seq: messages.length + 1, rev: ++rev, sender: '42', text: body.text, client_id: body.client_id };
      messages.push(msg);
      byClient.set(body.client_id, msg);
      return json(201, { message: msg });
    }
    if (init.method === 'PATCH') {
      const msg = messages[Number(m[2]) - 1];
      Object.assign(msg, { text: JSON.parse(init.body).text, rev: ++rev, edited_at: 'now' });
      return json(200, { message: msg });
    }
    const after = Number(u.searchParams.get('after') ?? 0);
    const since = Number(u.searchParams.get('since_rev') ?? 0);
    const limit = Number(u.searchParams.get('limit') ?? 50);
    const newer = messages.filter((x) => x.seq > after);
    const page = newer.slice(0, limit);
    return json(200, {
      messages: page,
      changes: messages.filter((x) => x.seq <= after && x.rev > since),
      rev,
      has_more: newer.length > page.length,
    });
  }
  return { fetch, calls, messages };
}

test('conversationChannel follows PROTOCOL.md', () => {
  assert.equal(conversationChannel('01J'), 'private-chat.01J');
});

test('send posts a client_id, and a retry with it returns the same message', async () => {
  const b = fakeBackend();
  const chat = createChatClient({ baseUrl: '/api/chat/', fetch: b.fetch, headers: () => ({ 'X-CSRF-TOKEN': 't' }) });
  const one = await chat.send('c1', 'hello', { client_id: 'k1' });
  const two = await chat.send('c1', 'hello', { client_id: 'k1' });
  assert.equal(one.message.seq, 1);
  assert.equal(two.message.id, one.message.id);
  assert.equal(b.messages.length, 1);
  assert.equal(b.calls[0].headers['X-CSRF-TOKEN'], 't');
  assert.equal(b.calls[0].credentials, 'same-origin');
  const auto = await chat.send('c1', 'again');
  assert.ok(auto.message.client_id, 'a client_id is made when none is given');
});

test('errors carry status and code', async () => {
  const b = fakeBackend();
  const chat = createChatClient({ baseUrl: '/api/chat', fetch: b.fetch });
  await assert.rejects(chat.send('c1', ''), (e) => e instanceof ChatBackendError && e.status === 422 && e.code === 'invalid' && e.details.text[0] === 'required');
  await assert.rejects(chat.conversation('c1'), (e) => e.status === 404 && e.code === 'not_found');
});

test('a page catches up with an edit it missed, through changes and rev', async () => {
  const b = fakeBackend();
  const chat = createChatClient({ baseUrl: '/api/chat', fetch: b.fetch });
  await chat.send('c1', 'tpyo', { client_id: 'a' });
  await chat.send('c1', 'second', { client_id: 'b' });
  const backend = chat.forConversation('c1');
  const conv = createConversation({ load: backend.load, send: backend.send, pollMs: 1e9 });
  conv.start();
  await conv.refresh();
  assert.deepEqual(conv.get().messages.map((m) => m.text), ['tpyo', 'second']);
  assert.equal(conv.get().rev, 2);
  await chat.edit('c1', 1, 'typo');
  // The hint was missed: a later load (poll, reconnect) still brings the edit.
  await conv.refresh();
  assert.deepEqual(conv.get().messages.map((m) => m.text), ['typo', 'second']);
  assert.equal(conv.get().rev, 3);
  const last = b.calls.filter((c) => c.method === 'GET').pop();
  assert.equal(last.query.after, '2');
  assert.equal(last.query.since_rev, '2');
  conv.stop();
});

test('a change hint with a newer rev makes the page load; an old one does not', async () => {
  let loads = 0;
  const conv = createConversation({
    load: async (_after, _signal, cursor) => {
      loads++;
      return { messages: [], rev: Math.max(cursor.rev, 5) };
    },
    pollMs: 1e9,
  });
  conv.start();
  await conv.refresh();
  const before = loads;
  conv.hint('message.updated', { seq: 1, rev: 5 });
  await conv.refresh();
  assert.equal(loads, before + 1, 'rev 5 is not newer than 5: only the explicit refresh loaded');
  conv.hint('message.deleted', { seq: 1, rev: 6 });
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(loads >= before + 2);
  conv.stop();
});

test('load pages through has_more', async () => {
  const b = fakeBackend();
  const chat = createChatClient({ baseUrl: '/api/chat', fetch: b.fetch, limit: 2 });
  for (let i = 0; i < 5; i++) await chat.send('c1', 'm' + i, { client_id: 'k' + i });
  const out = await chat.forConversation('c1').load(0, new AbortController().signal, { rev: 0 });
  assert.deepEqual(out.messages.map((m) => m.seq), [1, 2, 3, 4, 5]);
  assert.equal(out.rev, 5);
});

test('a v1 backend (no rev) keeps working', async () => {
  const conv = createConversation({ load: async () => ({ messages: [{ seq: 1, sender: 'agent', text: 'hi' }] }), pollMs: 1e9 });
  conv.start();
  await conv.refresh();
  assert.equal(conv.get().rev, 0);
  assert.equal(conv.get().messages.length, 1);
  conv.stop();
});
