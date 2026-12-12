# chat-ui

A small, open-source chat interface for support conversations where an AI agent answers first and a person steps in when needed. It shows what the agent is doing while it writes, renders safe Markdown, offers follow-up questions, and marks when a conversation is handed to your team.

![A support conversation with an automatic reply, a code block and suggested follow-up questions](art/thread-en-desktop-light.png)

| Agent steps (zh-TW, mobile) | Handed to a person (ja, dark) |
| --- | --- |
| ![Agent steps while a reply is written](art/steps-zh-TW-mobile-light.png) | ![A reply marked as passed to the team](art/handoff-ja-mobile-dark.png) |

- **Agent steps**: "Reading your question", "Looking at your account", "Writing a reply"… shown live, from hints your backend sends.
- **Safe Markdown**: parsed into elements, never HTML. Only http(s), mailto and same-site links; images show inline only from origins you allow.
- **Follow-up suggestions**: up to three short questions the customer can send with one tap.
- **Handoff**: a reply can say it was passed to a person, and the badge shows it.
- **Typewriter reveal**, copy buttons on replies and code blocks, a "Seen" marker.
- **Seven languages** built in: en, zh-TW, zh-CN, ja, ko, th, vi.
- **Small**: about 9 KB of JavaScript and 2 KB of CSS gzipped, no runtime dependencies. React is an optional peer.

It works with any backend. Messages live in your database and are read over HTTPS; a realtime channel on [Hibira](https://hibira.io) (or any Pusher-compatible service) only carries hints, so a missed event costs a poll, never a message. See [PROTOCOL.md](PROTOCOL.md).

## Install

```sh
npm install @hibira-io/chat-ui pusher-js
```

## React

```jsx
import { useEffect } from 'react';
import Pusher from 'pusher-js';
import { Chat, createConversation } from '@hibira-io/chat-ui/react';
import '@hibira-io/chat-ui/styles.css';

const pusher = new Pusher('YOUR_APP_KEY', { wsHost: 'ws.hibira.io', forceTLS: true, cluster: '' });

const conversation = createConversation({
  pusher,
  channel: `private-conversation-${conversationId}`,
  load: (after, signal) => fetch(`/api/conversations/${conversationId}/messages?after=${after}`, { signal }).then((r) => r.json()),
  send: (text) =>
    fetch(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }).then((r) => r.json()),
});

export function SupportChat() {
  useEffect(() => conversation.start(), []);
  return <Chat conversation={conversation} locale="ja" />;
}
```

`load(after)` returns `{ messages: [...] }` with every message whose `seq` is greater than `after`. A message looks like:

```js
{
  seq: 12,
  sender: 'agent',            // or 'customer'; `me` (default "customer") is the person on this page
  text: 'Here is how to **rotate** a key…',
  created_at: '2026-10-31T09:00:00Z',
  metadata: { assistant: true, suggestions: ['How do I revoke the old key?'] },
}
```

The pieces are exported on their own too: `ChatThread` (controlled: pass `messages`, `typing`, `step`, `onSend`), `Markdown`, `AgentSteps`, `Suggestions`, `CopyButton` and `useReveal`.

## Without a framework

```js
import { createConversation, parseMarkdown } from '@hibira-io/chat-ui';

const conversation = createConversation({ pusher, channel, load, send });
conversation.subscribe((state) => render(state)); // { messages, loading, error, typing, step }
conversation.start();
```

`parseMarkdown(text, { origin, imageOrigins })` returns a plain block tree you can render with anything.

## Your own backend (customer-managed chat)

Keep every message in your own database and serve it from your own routes;
Hibira only carries the "something changed" hints. Backend packages such as
`hibira-io/laravel` (`HIBIRA_CHAT_DRIVER=local`) serve the routes in
[spec/openapi.yaml](spec/openapi.yaml); any backend that passes the
[conformance suite](spec/conformance/) works.

```js
import { createChatClient, createConversation } from '@hibira-io/chat-ui';

const chat = createChatClient({
  baseUrl: '/api/chat',
  headers: () => ({ 'X-CSRF-TOKEN': document.querySelector('meta[name=csrf-token]').content }),
});
const { channel, load, send } = chat.forConversation(conversationId);
const conversation = createConversation({ pusher, channel, me: String(userId), load, send });
conversation.start();
await chat.edit(conversationId, 7, 'Fixed');   // others catch up through rev
```

Edits, deletes and reactions that a page missed while offline come back on
its next load (`changes` + `rev`, PROTOCOL.md v1.1). Test your own backend:

```sh
CHAT_BASE_URL=http://127.0.0.1:8000/api/chat CHAT_TOKEN_A=… CHAT_TOKEN_B=… CHAT_TOKEN_C=… \
  npx -y @hibira-io/chat-ui hibira-chat-conformance
```

## Hibira Chat API

With the [Hibira Chat API](https://hibira.io) Hibira stores the messages, so
you write no `load` or `send` routes. Your server creates conversations and
gives each signed-in user a **user token** (an HS256 JWT signed with the app
secret, `{ sub, exp }`); the page talks to Hibira directly.

```jsx
import Pusher from 'pusher-js';
import { createChatClient } from '@hibira-io/chat-ui/hibira';
import { Chat, useChatConversation } from '@hibira-io/chat-ui/react';

const client = createChatClient({ appId: 'your-app-id', tokenUrl: '/hibira/token' });
const pusher = new Pusher('your-key', { wsHost: 'ws.hibira.io', userAuthentication: { endpoint: '/pusher/user-auth' } });
pusher.signin(); // Chat API events arrive on the user's own channel

function Trip({ userId }) {
  const conversation = useChatConversation(client, 'trip-1', { pusher, me: userId });
  return <Chat conversation={conversation} me={userId} locale="zh-TW" />;
}
```

The client does the rest of the API as the token's user: `conversations()`
(with `unread`), `messages()`, `search(id, q)`, `send(id, { text, attachments })`,
`edit()`, `remove()`, `react(id, seq, emoji, on)`, `read()`, `typing()`,
`report()` and `upload(id, file)` (presigned, up to 25 MB). Edits, deletes and
reactions from other members update the thread live through `pusher.user`.

Replies, mentions, pins, forwards and link previews:

```js
await client.send(id, { text: 'Gate 4, see you there', reply_to: 12, mentions: ['bo'] });
await client.pin(id, 12);            // unpin(id, 12); pins(id) lists them
await client.forward(id, 'other-conversation', 7); // copies text and files
await client.send(id, { text: 'https://example.com', link_preview: false });
```

A reply carries `reply_to` (the quoted message as it is now: `name`, `text`,
`deleted`), a mention notifies the member even when their push setting is
offline-only, and the first link gets `links[0]` (`title`, `description`,
`image`, `site`) a moment after sending. `<ChatThread>` shows quotes (a click
scrolls to the original), link cards, "Pinned" and "Forwarded from" marks,
and a reply button on each message; `onSend(text, { reply_to })` receives the
quoted seq (`replies={false}` hides the button).

The thread shows what the Chat API stores: system messages (`kind: "system"`,
such as "Bo joined") as a centered line, withdrawn messages as removed, an
"edited" mark, reactions, attachments as download links, and internal notes
(messages with `visible_to` roles) with their own badge. Members without that
role never receive internal notes.

**Translation.** Set each user's language once and messages from members who
write in another language arrive translated: pass the same `language` to the
conversation and the thread shows the translation, with a "Show original"
toggle on each translated message.

```js
await client.setLanguage('ja'); // the user's language, a BCP 47 tag
const conversation = useChatConversation(client, 'trip-1', { pusher, me: userId, language: 'ja' });
```

`client.translate(id, seq, language)` translates one message on request, and
`inLanguage(message, language)` gives a message as a reader of that language
sees it (`text` is the translation, `original_text` the original). The
translations come with the Chat add-ons; see the Chat API reference.

**Voice and video calls.** Members of a conversation can call each other,
one to one or up to 8 people. `@hibira-io/chat-ui/calls` does the WebRTC
side in the browser (and on React Native with `react-native-webrtc`): it
publishes the microphone and camera and plays the other participants as they
join. Hibira keeps who is in the call and runs the media servers.

```js
import { startCall, joinCall, onCallEvents } from '@hibira-io/chat-ui/calls';

// Ring the other members (they get chat.call, or a push when offline).
const call = await startCall(client, 'trip-1', { pusher, video: true });

// Or answer a call someone else started.
onCallEvents(pusher, async ({ action, call: c }) => {
  if (action === 'started' && c.started_by !== userId) showIncoming(c);
});
const answered = await joinCall(client, 'trip-1', callId, { pusher });

call.on(() => {
  me.srcObject = call.localStream;
  for (const [user, stream] of call.remoteStreams) videoFor(user).srcObject = stream;
});
await call.setMuted(true);
await call.setCamera(false);
await call.leave();
```

`client.declineCall(id, callId)` declines, and `client.activeCall(id)` reads
the call in progress. An ended call leaves a system message in the thread
(`metadata.type: "call"`). Call minutes come with every Chat plan; see the
Chat API reference.

For a visitor who is not a member yet, your server can ask the Chat API for a
token limited to one conversation (`POST /apps/{appId}/chat/tokens` with
`conversation_id` and `join: true`); `createChatClient` uses it like any other
user token.

## Server (Node)

```js
import Pusher from 'pusher';
import { createChatServer, agentMetadata } from '@hibira-io/chat-ui/server';

const pusher = new Pusher({ appId, key, secret, host: 'api.hibira.io', useTLS: true });
const chat = createChatServer({ pusher });

const typing = chat.agentTyping(channel);       // "Reading your question", repeated every 4 s
typing.step('account');                         // "Looking at your account"
const answer = await yourAgent(question);
typing.step('writing');
typing.step('checking');
const msg = await db.saveMessage({
  sender: 'agent',
  text: answer.text,
  metadata: agentMetadata({ handoff: answer.handoff, suggestions: answer.suggestions }),
});
typing.stop();
await chat.message(channel, { seq: msg.seq, from: 'agent' });
```

`agentMetadata` keeps at most three short suggestions and drops any with links, line breaks or markup, since the customer sends them as their own words. Only send the steps your agent really goes through.

## Styling

Every color is a CSS variable on `.hb-chat`:

```css
.hb-chat {
  --hb-chat-accent: #3e63dd;
  --hb-chat-radius: 10px;
  --hb-chat-max-height: 480px;
}
```

Dark mode follows `prefers-color-scheme`, or set `data-theme="dark"` / `"light"` on any ancestor. Labels can be overridden one by one with `labels={{ handoff: 'With our support team' }}`.

## Safety

- Message text is never inserted as HTML.
- Links open only for `http:`, `https:`, `mailto:` and same-site paths, with `rel="noopener noreferrer"`.
- Images render inline only from `origin` and `imageOrigins`; any other image becomes a plain link, so a message cannot make the page load third-party content.
- Treat replies from your agent as untrusted text, like any customer message.

## 中文摘要

**客戶自管聊天（0.7.0）**：`createChatClient({ baseUrl })` 直接讀寫你自己後端的聊天路由（規格見 spec/），訊息只存在你的資料庫，Hibira 頻道只傳 seq/rev 提示；離線時錯過的編輯、刪除、表情回應，下次載入就會補齊。

`@hibira-io/chat-ui` 提供 AI 客服／代理人聊天介面（Markdown、代理步驟、真人轉接），以及 Hibira Chat API 的用戶端。0.5.0 新增語音與視訊通話：`@hibira-io/chat-ui/calls` 的 `startCall()`、`joinCall()` 會發布麥克風與鏡頭並播放其他參與者，支援瀏覽器與 React Native（`react-native-webrtc`）。0.6.0 新增引用回覆（`reply_to`）、@提及（`mentions`）、釘選（`pin`／`unpin`／`pins`）、轉傳（`forward`）與連結預覽（`links`），`<ChatThread>` 會顯示引用、連結卡片、釘選與轉傳標記，並在每則訊息旁提供回覆按鈕。

## License

MIT © Hibira
