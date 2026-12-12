# Hibira Chat specification: customer-managed backends (v1.1)

This folder is the shared contract for every **customer-managed** Hibira
Chat backend package (Laravel, Django, Rails, NestJS, Go, Rust, …) and for
the clients that talk to them (`@hibira-io/chat-ui`, Livewire, Filament,
mobile kits). It extends [PROTOCOL.md](../PROTOCOL.md) and does not replace
it.

- [openapi.yaml](openapi.yaml): the HTTP routes a backend serves.
- [schema.md](schema.md): the logical data model and its constraints.
- [conformance/](conformance/): one black-box test suite every backend runs.

中文摘要：這裡是「客戶自管」聊天後端的共用規格。訊息、對話、成員、已讀、表情、附件都存在客戶自己的資料庫；Hibira 只負責即時推播、私有頻道與在線狀態，頻道上只傳「有變更」的提示（seq、rev），不傳訊息內容。各框架套件（Laravel、Django、Rails、NestJS、Go、Rust…）都實作同一份 OpenAPI 與資料模型，並跑同一套相容性測試。

## Two chat modes

| | Managed Chat | Customer-managed Chat |
|---|---|---|
| Where messages live | Hibira's database | The customer's database, through the framework's ORM |
| API the app calls | Hibira Chat API (`/apps/{id}/chat`) | The customer's own routes (this spec) |
| Who authenticates users | Hibira user tokens issued by the app | The app's existing auth (session, token, guard) |
| Needs a Chat API subscription | Yes | No. Only Hibira Realtime (Channels) |
| What crosses Hibira | Message content | Hints only: `seq`, `rev`, user IDs |

A package exposes both through one service where the framework allows, with
an explicit driver (for example `HIBIRA_CHAT_DRIVER=local|managed`). The
drivers do not share a fake common interface: capabilities that differ are
listed in each package's compatibility table. A failure in local mode is an
error; it never falls back to Managed Chat.

## Message lifecycle

```
client ──HTTPS──▶ customer API ─▶ authenticate ─▶ authorize (member?)
                                   │
                         ┌─ DB transaction ───────────────────────┐
                         │ lock conversation row                  │
                         │ seq = last_seq + 1, rev = rev + 1      │
                         │ insert message (unique conv+seq,        │
                         │   unique conv+sender+client_id)        │
                         │ insert outbox row (channel, event,     │
                         │   hint payload)                        │
                         └─ commit ───────────────────────────────┘
                                   │ (after commit)
                         outbox worker ─▶ Hibira Realtime REST ─▶ subscribers
                                                                   │
                         subscribers ──HTTPS──▶ customer API (load after/rev)
```

## Delivery guarantees

- **Persist before publish.** A hint is written to the outbox in the same
  transaction as the change. Nothing is published for a rolled-back change.
- **At-least-once hints.** The outbox worker retries with exponential
  backoff (base 1 s, ×2, cap 5 min, jitter) up to `max_attempts` (default
  12), then marks the row dead (dead letter) and keeps it for inspection.
  A diagnostics command lists pending/dead counts.
- **Safe claiming.** Workers claim rows with a lease (`claimed_until`) using
  a conditional update, so two workers never publish the same row at the
  same time; a crashed worker's lease expires and another worker retries.
- **Duplicates and order do not matter.** Hints are idempotent: a page
  compares `seq`/`rev` with what it has. Out-of-order hints only cause an
  extra load. Exactly-once delivery is **not** claimed.
- **Recovery.** A page reloads on subscribe, on reconnect, when the tab
  becomes visible, and on a slow poll (60 s with a socket, 10 s without).
  `GET …/messages?after=&since_rev=` returns everything it missed,
  including edits, deletes and reactions.
- Realtime outages never lose messages: the database is the source of truth.
- Typing and presence are ephemeral and are not stored.

## Identity

Users are the application's own users. Packages store user IDs as strings
(max 64 chars), so integer, big integer, UUID, ULID and string keys all
work. An **identity resolver** maps the app's user to `{ id, name,
avatar_url? }` and back; the default reads the auth user's primary key and
`name`. Packages never create a user table.

## Authorization

- Every conversation route requires an authenticated user and membership
  (`left_at` null). Non-members get **404** (not 403) so IDs cannot be
  probed (IDOR).
- Private channel auth (`/broadcasting/auth` or the framework's equivalent)
  for `private-chat.{id}` succeeds only for current members;
  `private-chat-user.{id}` only for that user.
- Only the sender may edit; the sender or a conversation `owner`/`admin`
  may delete. Roles: `owner`, `admin`, `member`.
- Apps may add a policy hook (framework-native: Laravel Gate/Policy, Django
  permissions, Pundit, Nest guards) that can deny any action.

### Revoked access

When a member is removed: the membership row gets `left_at`; the outbox
sends `member.removed` on the conversation channel and
`conversation.removed` on the user's channel; packages call Hibira's
REST API to terminate the user's connections where the app uses
`pusher:signin` user IDs, and otherwise rely on the following guarantee:
**every later API call returns 404 and every later channel auth fails**,
and hints carry no content, so a stale subscription reveals nothing but
`seq`/`rev` numbers.

## Tenant isolation

Conversations have an optional `tenant_id`. When the app sets a tenant
resolver, every query is scoped by it and a conversation from another
tenant is a 404, even for a user ID that exists in both. Channel auth
applies the same scope. Channel names need no tenant part because
conversation IDs are globally unique ULIDs.

## Errors

```json
{ "error": { "code": "not_found", "message": "Conversation not found." } }
```

| Status | Codes |
|---|---|
| 400 | `invalid` (with `details` per field) |
| 401 | `unauthenticated` |
| 403 | `forbidden` (member, but the action is not allowed) |
| 404 | `not_found` |
| 409 | `conflict` (e.g. editing a deleted message) |
| 413 | `too_large` |
| 422 | `invalid` (framework validation, same shape) |
| 429 | `rate_limited` (with `Retry-After`) |

## Pagination and ordering

- Messages are ordered by `seq` (gap-free per conversation, starts at 1).
- `after` + `since_rev` for sync, `before` for history; `limit` ≤ 100.
- Conversation lists use an opaque `cursor` and order by last activity.
- `GET …/messages` with neither `after` nor `before` means `after=0`.
- Sending a message moves the sender's `last_read_seq` to that message, so
  your own messages never count as unread.
- A direct conversation is unique per tenant and pair: store one
  `direct_key` (for example a hash of the tenant and the sorted user IDs) in
  a single unique column. A composite unique index with a nullable
  `tenant_id` does not stop duplicates on most databases.

## Content and data protection

- `text` is Markdown, max 4,000 characters by default; clients render it
  without HTML (chat-ui's renderer does).
- Attachments use the app's configured storage (Laravel disk, Django
  storage, Active Storage …) and are downloaded through an authorized route
  or a short-lived signed URL. Never a public bucket URL.
- Hibira receives only hints. Anything that sends content to an external
  service (push previews, AI replies, translation) is **off by default** and
  documented as such.
- Packages must not log message bodies or tokens.
- Rate limits: defaults 30 sends/min/user, 120 reads/min/user.

## Versioning

The spec is versioned with PROTOCOL.md (`v1.1`). Responses may include a
`X-Hibira-Chat-Spec: 1.1` header. New fields are additive; removing or
changing a field requires `v2` routes.

## Feature levels

| Level | Features |
|---|---|
| Core (required) | direct + group conversations, membership + roles, send, history, sync, edit, delete, read receipts, unread counts, typing, idempotent send, outbox |
| Extended (optional, listed per package) | replies, reactions, mentions, pins, forwarding, attachments, search, system messages, metadata, archive/mute, blocking, moderation reports, export/delete, retention |
| Integrations (opt-in) | push notifications, AI replies, AI streaming, handoff, translation, calls |
