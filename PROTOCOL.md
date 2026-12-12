# Chat protocol v1

How the `@hibira-io/chat-ui` components talk to your backend and to a
[Hibira](https://hibira.io) channel. Any backend can implement it; the
`server` helpers do the channel side for Node.

## Principles

- **Your backend stores messages.** Pages read them over HTTPS from your
  routes (the `load` and `send` functions you pass to `createConversation`).
- **The channel carries hints only**: small events that say "something
  changed". A page that misses one catches up on its next poll, so a lost
  event never loses a message, and message text never crosses the socket.
- One channel per conversation. Use a private channel (for example
  `private-chat.{conversationId}`) and authorize only the people in it.

## Message

```json
{
  "id": "msg_01",
  "seq": 7,
  "sender": "agent",
  "name": "Support",
  "text": "Markdown text",
  "created_at": "2026-10-31T12:00:00Z",
  "metadata": { "assistant": true, "suggestions": ["Is there a free plan?"] }
}
```

| Field | Meaning |
| --- | --- |
| `seq` | Position in the conversation, increasing by one. Pages ask for messages after the last `seq` they have. |
| `sender` | `customer` for the person using the chat (the page's `me`), anything else for your side (`agent`, `operator`, ...). |
| `text` | Markdown. Pages render it without HTML (see the README). |
| `metadata.assistant` | `true` on a reply your agent wrote: shown as an automatic reply. |
| `metadata.handoff` | `true` when the agent passed the conversation to a person. |
| `metadata.suggestions` | Up to 3 follow-up questions; the customer sends one with a tap. Clean them with `cleanSuggestions()`. |

## Routes (yours)

- `load(after)`: return `{ messages: Message[] }` with the messages whose
  `seq > after`, oldest first. Anything else you return (status, read
  marks) shows up as `state.extra`.
- `send(text)`: store the customer's message and return it (or
  `{ message }`). Then send the `message` hint.

## Events on the conversation's channel

| Event | Data | Sent when |
| --- | --- | --- |
| `message` | `{ "seq": 7, "from": "agent" }` | A message was stored. Pages read what they have not seen. |
| `typing` | `{ "from": "agent", "step": "writing" }` | Someone is writing. Repeat every ~4 s while it lasts; pages hide it after 8 s without one, or when that side's message arrives. |
| anything else | your data | Passed to `onEvent` (status changes, read marks, ...). |

### Agent steps

While your agent writes a reply, send `typing` with a `step` each time it
moves on. Pages show the steps so far with a check and the current one with
a spinner. Send only steps your agent really takes:

| Step | Shown as (en) |
| --- | --- |
| `reading` | Reading your question |
| `account` | Looking at your account |
| `searching` | Searching our docs |
| `writing` | Writing a reply |
| `checking` | Checking the reply |

Other step names show as plain typing unless you add labels for them
(`labels.steps`).

## v1.1: changes, recovery and customer-managed backends

v1.1 adds what a page needs to recover **edits, deletions and reactions**
it missed, and the routes a full chat backend serves. Everything is
optional and backward compatible: a v1 backend keeps working with a v1.1
page, and a v1 page ignores the new fields.

The full HTTP contract is [spec/openapi.yaml](spec/openapi.yaml); the data
model, delivery guarantees and security rules are in [spec/](spec/README.md).

### Revisions

Every conversation has a `rev`: a number that goes up by at least one on
every change to it (a new message, an edit, a delete, a reaction). Each
message carries the `rev` of its last change.

```json
{ "id": "01J…", "seq": 7, "rev": 12, "sender": "42", "text": "Fixed typo",
  "edited_at": "2026-12-12T03:00:00Z", "deleted_at": null,
  "reactions": { "👍": ["42", "7"] }, "reply_to": 5 }
```

| Field | Meaning |
| --- | --- |
| `rev` | The conversation's revision when this message last changed. |
| `edited_at` / `deleted_at` | When the text was changed / the message withdrawn. A deleted message keeps its `seq` with empty `text`. |
| `reactions` | Emoji → user IDs, in the order they reacted. |
| `reply_to` | The `seq` of the message this one quotes. |
| `client_id` | The sender's idempotency key (see Sending). |

### Loading

`load(after, signal, { rev })` now also gets the page's `rev`. Return:

```json
{ "messages": [ … seq > after, oldest first … ],
  "changes":  [ … messages with seq <= after and rev > since … ],
  "rev": 14, "has_more": false }
```

The page replaces its copy of each message in `changes` and keeps `rev`.
If `changes` had to be cut short, return the `rev` of the last change
included, so the next load continues from there.

### Change hints

| Event | Data | Sent when |
| --- | --- | --- |
| `message` | `{ "seq": 7, "from": "42", "rev": 12 }` | A message was stored (v1 plus `rev`). |
| `message.updated` | `{ "seq": 7, "rev": 13 }` | A message's text or metadata changed. |
| `message.deleted` | `{ "seq": 7, "rev": 14 }` | A message was withdrawn. |
| `reaction` | `{ "seq": 7, "rev": 15 }` | A reaction was added or removed. |
| `read` | `{ "user": "42", "seq": 7 }` | A member read up to `seq`. |
| `member.removed` | `{ "user": "42" }` | A member left or was removed. The backend also stops authorizing them (see spec/README.md "Revoked access"). |

A page that receives any event whose `rev` is newer than its own loads.
Hints never carry message text, names or attachments.

### Sending

Send `client_id` (a UUID made by the page) with each message. A backend
that already stored a message with the same sender and `client_id` returns
that message again with status 200 instead of storing a second one, so a
retry after a timeout never doubles a message.

### Per-user channel

Conversation lists update through `private-chat-user.{userId}`:
`conversation` `{ "id": "…", "rev": 14 }` when a conversation the user is in
changes, and `conversation.removed` `{ "id": "…" }` when they lose access.
