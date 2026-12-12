/** A chat message as your backend returns it (PROTOCOL.md). */
export interface ChatMessage {
  id?: string;
  /** Position in the conversation, increasing by one per message. */
  seq: number;
  /** The conversation's revision at this message's last change (PROTOCOL.md v1.1). */
  rev?: number;
  /** The sender's idempotency key. */
  client_id?: string | null;
  /** Who wrote it: "customer" for the person using the chat, anything else for your side. */
  sender: string;
  name?: string;
  text: string;
  created_at?: string;
  metadata?: AgentMetadata & Record<string, unknown>;
  /** "system" for a note from the service or your server (shown centered, no sender); "text" otherwise. */
  kind?: 'text' | 'system' | (string & {});
  /** When the text was last edited. */
  edited_at?: string;
  /** When the message was withdrawn: it is shown as removed. */
  deleted_at?: string;
  /** Emoji to the users who reacted with it. */
  reactions?: Record<string, string[]>;
  /** Files sent with the message; `url` downloads one for a while. */
  attachments?: ChatAttachment[];
  /** Roles that may see it (an internal note); empty or missing: everyone. */
  visible_to?: string[];
  /** The message this one quotes, as that message is now. */
  reply_to?: ChatQuote;
  /** Members the message mentions. */
  mentions?: string[];
  /** Set while the message is pinned. */
  pinned_at?: string;
  pinned_by?: string;
  /** Set on a forwarded copy: who wrote the original. */
  forwarded?: { sender?: string; name?: string };
  /** A preview of the first link in the text. */
  links?: ChatLinkPreview[];
}

/** The quoted message of a reply. */
export interface ChatQuote {
  seq: number;
  id?: string;
  sender?: string;
  name?: string;
  /** Up to 200 characters. */
  text?: string;
  /** The first file's name, when the quoted message had files. */
  attachment?: string;
  content_type?: string;
  /** The quoted message was deleted. */
  deleted?: boolean;
}

/** A link preview the server read from the page. */
export interface ChatLinkPreview {
  url: string;
  title?: string;
  description?: string;
  /** An https image. */
  image?: string;
  site?: string;
}

/** A file of a Chat API message. */
export interface ChatAttachment {
  id: string;
  name: string;
  content_type?: string;
  size?: number;
  url?: string;
}

/** Marks on an automatic reply. */
export interface AgentMetadata {
  /** Written by your agent. */
  assistant?: boolean;
  /** The agent passed the conversation to a person. */
  handoff?: boolean;
  /** Follow-up questions the customer can send with one tap. */
  suggestions?: string[];
}

export type AgentStep = 'reading' | 'account' | 'searching' | 'writing' | 'checking' | (string & {});

export interface ChatLabels {
  placeholder: string;
  send: string;
  typing: string;
  automatic: string;
  handoff: string;
  suggestions: string;
  copy: string;
  copied: string;
  copyCode: string;
  seen: string;
  /** Shown next to the time of an edited message. */
  edited: string;
  /** Shown in place of a withdrawn message. */
  removed: string;
  /** Reply button; the bar over the box ({name}); its close button. */
  reply: string;
  replyingTo: string;
  cancelReply: string;
  /** A quote whose message was deleted. */
  quoteRemoved: string;
  /** Badge on a pinned message. */
  pinned: string;
  /** Above a forwarded copy ({name}: who wrote the original). */
  forwardedFrom: string;
  /** The badge on a message only some roles see. */
  internalNote: string;
  /** On a translated message: shows the original text / the translation again. */
  showOriginal: string;
  showTranslation: string;
  empty: string;
  /** {n}: the most characters in one message. */
  tooLong: string;
  steps: Record<string, string>;
}

export type LabelOverrides = Partial<Omit<ChatLabels, 'steps'>> & { steps?: Record<string, string> };

export interface MarkdownOptions {
  /** The page's origin, for same-site links and images (defaults to location.origin in a browser). */
  origin?: string;
  /** Other origins whose images show inline ("*" for any). Others become links. */
  imageOrigins?: string[];
}

export type InlineNode =
  | string
  | { type: 'br' }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'del' | 'span'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'image'; src: string; alt: string }
  | { type: 'imagelink'; href: string; alt: string };

export type Block =
  | { type: 'p' | 'heading'; children: InlineNode[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'table'; align: ('left' | 'center' | 'right' | null)[]; head: InlineNode[][]; rows: InlineNode[][][] }
  | { type: 'hr' };

export interface ConversationState {
  messages: ChatMessage[];
  /** The conversation revision the page has caught up to (0 with a v1 backend). */
  rev: number;
  loading: boolean;
  error: unknown;
  /** The other side is writing. */
  typing: boolean;
  /** What the agent is doing while it writes. */
  step?: AgentStep;
  /** Anything else load() returned besides messages. */
  extra: Record<string, unknown>;
}

export interface ConversationOptions {
  /** Reads the messages after seq `after` from your backend. */
  load: (
    after: number,
    signal: AbortSignal,
    cursor: { rev: number },
  ) => Promise<{ messages: ChatMessage[]; changes?: ChatMessage[]; rev?: number } & Record<string, unknown>>;
  /** Sends the customer's message; return the stored message (or { message }). */
  send?: (text: string, extra?: Record<string, unknown>) => Promise<ChatMessage | { message: ChatMessage } | unknown>;
  /** A pusher-js instance pointed at your Hibira app. Without one it polls. */
  pusher?: unknown;
  /** The conversation's channel, e.g. "private-chat.c_123". */
  channel?: string;
  /** The sender value of the person using this page (default "customer"). */
  me?: string;
  pollMs?: number;
  livePollMs?: number;
  /** Hints other than message and typing. */
  onEvent?: (event: string, data: Record<string, unknown>) => void;
}

export interface Conversation {
  get(): ConversationState;
  subscribe(fn: (state: ConversationState) => void): () => void;
  /** Subscribes and starts reading; returns stop. */
  start(): () => void;
  stop(): void;
  refresh(): Promise<void>;
  added(message: ChatMessage): void;
  send(text: string, extra?: Record<string, unknown>): Promise<unknown>;
  hint(event: string, data?: Record<string, unknown>): void;
}
