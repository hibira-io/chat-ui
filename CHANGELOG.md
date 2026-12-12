# Changelog

## 0.7.0

- Customer-managed chat (PROTOCOL.md v1.1, spec/): messages stay in your
  own database and are read from your own routes. New
  `@hibira-io/chat-ui/rest` (also from the main entry): `createChatClient({
  baseUrl })` for the routes in spec/openapi.yaml, with `forConversation(id)`
  giving `load`/`send` for `createConversation()`.
- `createConversation()` keeps the conversation's `rev`, passes it to
  `load(after, signal, { rev })` and applies `changes` it returns, so edits,
  deletes and reactions missed while offline show up on the next load. Any
  hint with a newer `rev` (`message.updated`, `message.deleted`,
  `reaction`, ...) triggers a load. v1 backends are unaffected.
- `spec/`: shared specification for customer-managed backends (OpenAPI,
  logical schema, delivery guarantees, security rules) and a black-box
  conformance suite (`hibira-chat-conformance`) every backend package runs.

## 0.6.0

- Replies, mentions, pins, forwards and link previews (Hibira Chat API):
  `send()` takes `reply_to`, `mentions`, `forward` and `link_preview`; the
  client gains `pin()`, `unpin()`, `pins()` and `forward()`. Messages carry
  `reply_to`, `mentions`, `pinned_at`, `forwarded` and `links`.
- `<ChatThread>` shows the quote of a reply (click to scroll to it), a
  preview card for the first link, "Pinned" and "Forwarded from" marks, and
  a reply button on each message; `onSend(text, { reply_to })`. New labels
  `reply`, `replyingTo`, `cancelReply`, `quoteRemoved`, `pinned`,
  `forwardedFrom` in all seven languages.
- `createConversation().send(text, extra)` passes `extra` to your `send`.

## 0.5.0

- Voice and video calls (Hibira Chat API): `@hibira-io/chat-ui/calls` with
  `startCall()`, `joinCall()` and `onCallEvents()`. A call session publishes
  the microphone and camera, subscribes to the other participants by user
  ID as they join and leave, and offers `setMuted()`, `setCamera()` and
  `leave()`. Works with the browser's WebRTC or `react-native-webrtc`
  (`rtc` option).
- The client gains `startCall`, `activeCall`, `joinCall`, `declineCall`,
  `leaveCall`, `callTracks`, `closeCallTracks`, `renegotiate`, `callState`
  and `callHeartbeat`; `CHAT_EVENTS` includes `chat.call`, which
  `chatConversation()` passes to `onEvent`.

## 0.4.0

- Translation (Hibira Chat API): `client.setLanguage(tag)` and `client.me()`
  for the user's language, `client.translate(id, seq, language)` for one
  message on request, and `inLanguage(message, language)`.
  `chatConversation()` and `useChatConversation()` take `language`: the
  thread then shows each message's translation into it, with a "Show
  original" / "Show translation" toggle.
- New labels `showOriginal` and `showTranslation` in all seven languages.
- `ChatApiMessage` types `language`, `translations` and `original_text`.

## 0.3.0

- The thread shows more of what the Chat API stores: system messages
  (`kind: "system"`) as a centered line, withdrawn messages as "Message
  removed", an "edited" mark, reactions, attachments as download links
  (http and https only), and internal notes (`visible_to`) with their own
  badge. System messages never count as the last reply for suggestions or
  "Seen".
- New labels `edited`, `removed` and `internalNote` in all seven languages.
- `ChatMessage` types `kind`, `edited_at`, `deleted_at`, `reactions`,
  `attachments` and `visible_to`.

## 0.2.0

- `@hibira-io/chat-ui/hibira`: a client for the Hibira Chat API's user routes
  (`createChatClient`): conversations with unread counts, messages, search,
  send, edit, delete, reactions, read receipts, typing, reports and
  attachment uploads, with a user token (string, function or `tokenUrl`,
  renewed before it expires and after a 401).
- `chatConversation()` and the React hook `useChatConversation()`: a Chat API
  conversation for `<Chat>`, kept live from `pusher.user` events.

## 0.1.0

First release.

- Chat protocol v1 ([PROTOCOL.md](PROTOCOL.md)): your backend stores the
  messages, the Hibira channel carries `message` and `typing` hints, with the
  agent's steps.
- Markdown for chat messages as data (`parseMarkdown`), rendered without HTML:
  safe links only, images inline only from allowed origins.
- `createConversation()`: messages kept current from hints, with polling as
  the safety net.
- React `ChatThread` and `Chat`: agent steps, replies revealed as typed,
  follow-up suggestions, copy buttons, handoff badge, reply box; seven
  languages, light and dark.
- Server helpers: `createChatServer()` (hints and `agentTyping()` steps),
  `cleanSuggestions()`, `agentMetadata()`.
