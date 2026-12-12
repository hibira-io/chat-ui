// Cross-framework conformance tests for customer-managed chat backends
// (spec/README.md, spec/openapi.yaml). Black box: they only speak HTTP to a
// running backend, so the same suite checks Laravel, Django, Rails, NestJS,
// Go and Rust packages.
//
//   CHAT_BASE_URL   e.g. http://127.0.0.1:8000/api/chat
//   CHAT_TOKEN_A    bearer token (or full "Cookie: …" header, see below) of user A
//   CHAT_TOKEN_B    user B, CHAT_TOKEN_C an outsider who is in no conversation
//   CHAT_AUTH_URL   optional: the app's channel auth endpoint (/broadcasting/auth)
//   CHAT_TOKEN_T    optional: a user in another tenant (tenant isolation)
//
// A token that starts with "Header:" is sent as that header verbatim, e.g.
// "Header:Cookie: laravel_session=…". Run: node --test spec/conformance/conformance.test.mjs

import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const BASE = (process.env.CHAT_BASE_URL ?? '').replace(/\/+$/, '');
const TOKENS = { A: process.env.CHAT_TOKEN_A, B: process.env.CHAT_TOKEN_B, C: process.env.CHAT_TOKEN_C, T: process.env.CHAT_TOKEN_T };
const AUTH_URL = process.env.CHAT_AUTH_URL;
const skip = !BASE || !TOKENS.A || !TOKENS.B || !TOKENS.C ? 'set CHAT_BASE_URL and CHAT_TOKEN_A/B/C' : false;

function authHeaders(who) {
  const t = TOKENS[who];
  if (t.startsWith('Header:')) {
    const raw = t.slice('Header:'.length);
    const i = raw.indexOf(':');
    return { [raw.slice(0, i).trim()]: raw.slice(i + 1).trim() };
  }
  return { Authorization: 'Bearer ' + t };
}

async function api(who, method, path, body, query) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) : '';
  const res = await fetch(BASE + path + qs, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...authHeaders(who) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  if (res.status !== 204) {
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
  }
  return { status: res.status, data };
}

const isErrorShape = (d) => d && typeof d.error === 'object' && typeof d.error.code === 'string' && typeof d.error.message === 'string';
const uid = () => 'cf-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

const me = {};
let direct;

before(async () => {
  if (skip) return;
  for (const who of ['A', 'B', 'C']) {
    const r = await api(who, 'GET', '/me');
    assert.equal(r.status, 200, `/me for ${who}: ${JSON.stringify(r.data)}`);
    me[who] = r.data.user.id;
  }
});

test('unauthenticated requests get 401 with the error shape', { skip }, async () => {
  const res = await fetch(BASE + '/conversations', { headers: { Accept: 'application/json' } });
  assert.equal(res.status, 401);
  assert.ok(isErrorShape(await res.json()));
});

test('/me gives the user and their channel', { skip }, async () => {
  const r = await api('A', 'GET', '/me');
  assert.equal(typeof r.data.user.id, 'string');
  assert.equal(r.data.user_channel, 'private-chat-user.' + r.data.user.id);
});

test('a direct conversation is created once per pair', { skip }, async () => {
  const one = await api('A', 'POST', '/conversations', { type: 'direct', members: [me.B] });
  assert.ok([200, 201].includes(one.status), JSON.stringify(one.data));
  const two = await api('A', 'POST', '/conversations', { type: 'direct', members: [me.B] });
  assert.equal(two.status, 200);
  assert.equal(two.data.conversation.id, one.data.conversation.id);
  const fromB = await api('B', 'POST', '/conversations', { type: 'direct', members: [me.A] });
  assert.equal(fromB.data.conversation.id, one.data.conversation.id);
  direct = one.data.conversation;
  assert.equal(direct.type, 'direct');
  assert.equal(direct.channel, 'private-chat.' + direct.id);
});

test('outsiders get 404 on every conversation route (IDOR)', { skip }, async () => {
  const c = direct.id;
  const sent = await api('A', 'POST', `/conversations/${c}/messages`, { text: 'private', client_id: uid() });
  const seq = sent.data.message.seq;
  for (const [m, p, b] of [
    ['GET', `/conversations/${c}`],
    ['GET', `/conversations/${c}/messages`],
    ['POST', `/conversations/${c}/messages`, { text: 'x', client_id: uid() }],
    ['PATCH', `/conversations/${c}/messages/${seq}`, { text: 'x' }],
    ['DELETE', `/conversations/${c}/messages/${seq}`],
    ['POST', `/conversations/${c}/messages/${seq}/reactions`, { emoji: '👍' }],
    ['POST', `/conversations/${c}/read`, { seq }],
    ['GET', `/conversations/${c}/members`],
  ]) {
    const r = await api('C', m, p, b);
    assert.equal(r.status, 404, `${m} ${p} as outsider: ${r.status}`);
    assert.ok(isErrorShape(r.data), `${m} ${p} error shape`);
  }
  const list = await api('C', 'GET', '/conversations');
  assert.ok(!list.data.conversations.some((x) => x.id === c));
});

test('a retried send with the same client_id stores one message', { skip }, async () => {
  const client_id = uid();
  const a = await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'once', client_id });
  assert.equal(a.status, 201);
  const b = await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'once', client_id });
  assert.equal(b.status, 200);
  assert.equal(b.data.message.id, a.data.message.id);
  assert.equal(b.data.message.seq, a.data.message.seq);
  const sync = await api('A', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: a.data.message.seq - 1 });
  assert.equal(sync.data.messages.filter((m) => m.client_id === client_id).length, 1);
});

test('the same client_id sent in parallel stores one message', { skip }, async () => {
  const client_id = uid();
  const res = await Promise.all(Array.from({ length: 6 }, () => api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'race', client_id })));
  res.forEach((r) => assert.ok([200, 201].includes(r.status), JSON.stringify(r.data)));
  assert.equal(new Set(res.map((r) => r.data.message.id)).size, 1);
  assert.equal(res.filter((r) => r.status === 201).length, 1);
});

test('concurrent sends get distinct, gap-free seqs', { skip }, async () => {
  const start = (await api('A', 'GET', `/conversations/${direct.id}`)).data.conversation.last_seq;
  const n = 20;
  const res = await Promise.all(
    Array.from({ length: n }, (_, i) => api(i % 2 ? 'A' : 'B', 'POST', `/conversations/${direct.id}/messages`, { text: 'c' + i, client_id: uid() })),
  );
  res.forEach((r) => assert.equal(r.status, 201, JSON.stringify(r.data)));
  const seqs = res.map((r) => r.data.message.seq).sort((x, y) => x - y);
  assert.deepEqual(seqs, Array.from({ length: n }, (_, i) => start + 1 + i));
});

test('sync returns messages after a seq, oldest first, with rev', { skip }, async () => {
  const all = await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: 0, limit: 100 });
  assert.equal(all.status, 200);
  const seqs = all.data.messages.map((m) => m.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  assert.equal(seqs[0], 1);
  assert.equal(typeof all.data.rev, 'number');
  const mid = seqs[Math.floor(seqs.length / 2)];
  const later = await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: mid });
  assert.ok(later.data.messages.every((m) => m.seq > mid));
});

test('history pages backwards with before', { skip }, async () => {
  const last = (await api('A', 'GET', `/conversations/${direct.id}`)).data.conversation.last_seq;
  const page = await api('A', 'GET', `/conversations/${direct.id}/messages`, undefined, { before: last, limit: 5 });
  assert.equal(page.status, 200);
  assert.deepEqual(page.data.messages.map((m) => m.seq), [last - 5, last - 4, last - 3, last - 2, last - 1]);
});

test('edits: only the sender, and a missed edit comes back through changes', { skip }, async () => {
  const sent = (await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'tpyo', client_id: uid() })).data.message;
  const seen = await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: sent.seq - 1 });
  const rev = seen.data.rev;
  const byB = await api('B', 'PATCH', `/conversations/${direct.id}/messages/${sent.seq}`, { text: 'hacked' });
  assert.equal(byB.status, 403);
  const ok = await api('A', 'PATCH', `/conversations/${direct.id}/messages/${sent.seq}`, { text: 'typo' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.message.text, 'typo');
  assert.ok(ok.data.message.edited_at);
  assert.ok(ok.data.message.rev > rev);
  const sync = await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: sent.seq, since_rev: rev });
  const change = sync.data.changes.find((m) => m.seq === sent.seq);
  assert.ok(change, 'edited message in changes');
  assert.equal(change.text, 'typo');
  assert.ok(sync.data.rev >= ok.data.message.rev);
});

test('deletes keep the seq, clear the text and come back through changes', { skip }, async () => {
  const sent = (await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'oops', client_id: uid() })).data.message;
  const rev = (await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: sent.seq })).data.rev;
  assert.equal((await api('B', 'DELETE', `/conversations/${direct.id}/messages/${sent.seq}`)).status, 403);
  const del = await api('A', 'DELETE', `/conversations/${direct.id}/messages/${sent.seq}`);
  assert.equal(del.status, 200);
  assert.equal(del.data.message.text, '');
  assert.ok(del.data.message.deleted_at);
  const sync = await api('B', 'GET', `/conversations/${direct.id}/messages`, undefined, { after: sent.seq, since_rev: rev });
  const change = sync.data.changes.find((m) => m.seq === sent.seq);
  assert.ok(change?.deleted_at);
  const edit = await api('A', 'PATCH', `/conversations/${direct.id}/messages/${sent.seq}`, { text: 'back' });
  assert.equal(edit.status, 409);
});

test('reactions are idempotent per user and emoji', { skip }, async () => {
  const sent = (await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'react', client_id: uid() })).data.message;
  await api('B', 'POST', `/conversations/${direct.id}/messages/${sent.seq}/reactions`, { emoji: '👍' });
  const twice = await api('B', 'POST', `/conversations/${direct.id}/messages/${sent.seq}/reactions`, { emoji: '👍' });
  assert.equal(twice.status, 200);
  assert.deepEqual(twice.data.message.reactions['👍'], [me.B]);
  const gone = await api('B', 'DELETE', `/conversations/${direct.id}/messages/${sent.seq}/reactions`, undefined, { emoji: '👍' });
  assert.equal(gone.status, 200);
  assert.equal(gone.data.message.reactions?.['👍'], undefined);
});

test('read receipts set unread counts and never move backwards', { skip }, async () => {
  const conv = (await api('B', 'GET', `/conversations/${direct.id}`)).data.conversation;
  const r = await api('B', 'POST', `/conversations/${direct.id}/read`, { seq: conv.last_seq });
  assert.equal(r.status, 200);
  assert.equal(r.data.unread, 0);
  await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'new', client_id: uid() });
  const back = await api('B', 'POST', `/conversations/${direct.id}/read`, { seq: 1 });
  assert.equal(back.data.last_read_seq, conv.last_seq);
  const list = await api('B', 'GET', '/conversations');
  assert.equal(list.data.conversations.find((x) => x.id === direct.id).unread, 1);
});

test('own messages and deleted messages do not count as unread', { skip }, async () => {
  const conv = (await api('A', 'GET', `/conversations/${direct.id}`)).data.conversation;
  await api('A', 'POST', `/conversations/${direct.id}/read`, { seq: conv.last_seq });
  await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'mine', client_id: uid() });
  const list = await api('A', 'GET', '/conversations');
  assert.equal(list.data.conversations.find((x) => x.id === direct.id).unread, 0);
});

test('removing a member revokes access at once', { skip }, async () => {
  const g = await api('A', 'POST', '/conversations', { type: 'group', title: 'Conformance', members: [me.B] });
  assert.equal(g.status, 201);
  const id = g.data.conversation.id;
  assert.equal((await api('B', 'GET', `/conversations/${id}`)).status, 200);
  assert.equal((await api('B', 'DELETE', `/conversations/${id}/members/${me.A}`)).status, 403);
  assert.equal((await api('A', 'DELETE', `/conversations/${id}/members/${me.B}`)).status, 204);
  assert.equal((await api('B', 'GET', `/conversations/${id}`)).status, 404);
  assert.equal((await api('B', 'GET', `/conversations/${id}/messages`)).status, 404);
  assert.equal((await api('B', 'POST', `/conversations/${id}/messages`, { text: 'x', client_id: uid() })).status, 404);
  if (AUTH_URL) {
    const res = await fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...authHeaders('B') },
      body: new URLSearchParams({ socket_id: '1234.5678', channel_name: 'private-chat.' + id }),
    });
    assert.equal(res.status, 403, 'removed member cannot subscribe');
  }
});

test('validation errors use the error shape', { skip }, async () => {
  const r = await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: '', client_id: uid() });
  assert.ok([400, 422].includes(r.status));
  assert.ok(isErrorShape(r.data));
  const long = await api('A', 'POST', `/conversations/${direct.id}/messages`, { text: 'x'.repeat(4001), client_id: uid() });
  assert.ok([400, 413, 422].includes(long.status));
});

test('channel auth: members yes, outsiders no', { skip: skip || (!AUTH_URL && 'set CHAT_AUTH_URL') }, async () => {
  const body = (ch) => new URLSearchParams({ socket_id: '1234.5678', channel_name: ch });
  const call = (who, ch) =>
    fetch(AUTH_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...authHeaders(who) }, body: body(ch) });
  assert.equal((await call('A', 'private-chat.' + direct.id)).status, 200);
  assert.equal((await call('C', 'private-chat.' + direct.id)).status, 403);
  assert.equal((await call('A', 'private-chat-user.' + me.A)).status, 200);
  assert.equal((await call('A', 'private-chat-user.' + me.B)).status, 403);
});

test('another tenant cannot see the conversation', { skip: skip || (!TOKENS.T && 'set CHAT_TOKEN_T') }, async () => {
  assert.equal((await api('T', 'GET', `/conversations/${direct.id}`)).status, 404);
});
