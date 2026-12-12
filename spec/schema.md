# Logical schema (v1.1)

Physical schemas follow each ORM's conventions (types, timestamps, naming)
as long as the constraints below hold. All tables take an optional prefix
(default `chat_`). User IDs are strings (≤ 64) so any key type works.

## chat_conversations

| Column | Type | Notes |
|---|---|---|
| id | ULID (26) PK | Globally unique; used in channel names. |
| tenant_id | string null | Indexed. Scopes every query when a tenant resolver is set. |
| type | `direct` \| `group` | `direct` has exactly two members and a unique `direct_key`. |
| direct_key | string null, **unique** (with tenant_id) | Sorted member IDs, so a pair has one direct conversation. |
| title | string null | |
| visibility | `private` \| `public` | Public groups can be joined by any authenticated user of the tenant. |
| metadata | JSON null | App's own data. |
| last_seq | bigint, default 0 | Highest message seq. |
| rev | bigint, default 0 | Bumped on every change. |
| last_message_at | timestamp null | Indexed (lists sort by it). |
| created_by | string null | |
| created_at / updated_at | timestamps | |

## chat_conversation_members

| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| conversation_id | FK → conversations, cascade | |
| user_id | string(64) | **unique (conversation_id, user_id)**; index (user_id, left_at) |
| role | `owner` \| `admin` \| `member` | |
| last_read_seq | bigint default 0 | Read receipt. Unread = messages with seq > last_read_seq, not own, not deleted, not system. |
| muted_until | timestamp null | |
| archived_at | timestamp null | Per-member archive. |
| joined_at / left_at | timestamps | `left_at` set = no access. Rows are kept for audit. |

(The brief's `chat_read_receipts` is folded into `last_read_seq`; a
separate table is allowed if a package needs per-message receipts.)

## chat_messages

| Column | Type | Notes |
|---|---|---|
| id | ULID PK | |
| conversation_id | FK, cascade | |
| seq | bigint | **unique (conversation_id, seq)**, allocated under a row lock on the conversation. |
| rev | bigint | index (conversation_id, rev) for sync. |
| sender_id | string(64) null | null for system messages. |
| kind | `text` \| `system` | |
| text | text | Empty after delete. |
| metadata | JSON null | |
| reply_to_seq | bigint null | |
| forwarded_from | JSON null | `{conversation_id, seq}` |
| client_id | string(64) null | **unique (conversation_id, sender_id, client_id)** — idempotency. |
| edited_at / deleted_at | timestamps null | Soft delete keeps seq. |
| created_at | timestamp | |

## chat_reactions

`message_id` FK cascade, `user_id`, `emoji` (≤ 32), `created_at`;
**unique (message_id, user_id, emoji)**.

## chat_attachments

`id` ULID, `conversation_id` FK, `message_id` FK null (set on send),
`uploader_id`, `disk`, `path`, `name`, `mime`, `size`, `created_at`.
Unattached uploads older than 24 h are pruned.

## chat_mentions

`message_id` FK cascade, `user_id`; unique pair. Used for notifications.

## chat_pins

`conversation_id`, `message_id`, `pinned_by`, `created_at`; unique
(conversation_id, message_id); max 50 per conversation.

## chat_moderations

`id`, `conversation_id`, `message_id` null, `reporter_id`, `reason`,
`status` (`open`/`resolved`/`dismissed`), timestamps.

## chat_blocks

`user_id`, `blocked_id`, `created_at`; unique pair. A block stops new
direct messages between the two.

## chat_outbox

| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| channel | string | e.g. `private-chat.01J…` |
| event | string | e.g. `message` |
| payload | JSON | Hint only. Never message text. |
| attempts | int default 0 | |
| available_at | timestamp | index (published_at, dead_at, available_at) |
| claimed_until | timestamp null | Lease. |
| published_at | timestamp null | |
| dead_at | timestamp null | Dead letter after max attempts. |
| last_error | string(500) null | Error class/HTTP status only. |
| created_at | timestamp | Published rows are pruned after 24 h by default. |

## Retention

Packages ship a prune command: published outbox rows (24 h), unattached
uploads (24 h), and optionally messages older than a configured age per
conversation type. Pruning never runs automatically against app data
unless the app schedules it.
