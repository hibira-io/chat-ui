import type { ChatMessage, Conversation } from './types.js';

export const DEFAULT_HOST: string;
export const CHAT_EVENTS: readonly string[];

export interface ChatClientOptions {
  /** The Hibira app ID. */
  appId: string;
  /** The user token, or a function returning one; called again before it expires and after a 401. */
  token?: string | (() => string | Promise<string>);
  /** Instead of token: a URL on your site that answers { token }. */
  tokenUrl?: string;
  /** The HTTP API host (default api.hibira.io); may include http://. */
  host?: string;
  fetch?: typeof fetch;
}

export interface Attachment {
  id: string;
  name: string;
  content_type: string;
  size: number;
  /** A download link, valid for an hour. */
  url?: string;
}

/** A message of the Hibira Chat API. */
export interface ChatApiMessage extends ChatMessage {
  id: string;
  kind?: string;
  created_at: string;
  edited_at?: string;
  deleted_at?: string;
  /** Each emoji and the members who reacted, in order. */
  reactions?: Record<string, string[]>;
  attachments?: Attachment[];
  /** The language the text is written in (BCP 47), once it was translated. */
  language?: string;
  /** The text translated into each member's language, by language tag. */
  translations?: Record<string, string>;
  /** Set by inLanguage(): the original text when text is a translation. */
  original_text?: string;
}

export interface ChatApiConversation {
  id: string;
  name?: string;
  metadata?: Record<string, unknown>;
  members: { user_id: string; read_seq: number }[];
  last_seq: number;
  created_at: string;
  updated_at: string;
  /** In conversations(): last_seq minus the user's read_seq. */
  unread?: number;
}

export interface SendInput {
  text?: string;
  name?: string;
  metadata?: Record<string, unknown>;
  attachments?: Attachment[] | { id: string }[];
  /** The seq of a message to quote. */
  reply_to?: number;
  /** Members to mention (user IDs, up to 50): they are notified even when push is offline-only. */
  mentions?: string[];
  /** Send a copy of a message from another conversation the user is in. */
  forward?: { conversation: string; seq: number };
  /** false: no preview of the first link. */
  link_preview?: boolean;
}

export interface Report {
  id: string;
  conversation_id: string;
  seq: number;
  reported_by: string;
  reason: string;
  message: ChatApiMessage;
}

type Opts = { signal?: AbortSignal };

export interface ChatClient {
  /** The token's user (sub), once a token is known. */
  user(): string;
  conversations(options?: { limit?: number; before?: string } & Opts): Promise<{ conversations: ChatApiConversation[]; next: string }>;
  conversation(id: string, options?: Opts): Promise<ChatApiConversation>;
  messages(id: string, options?: { after?: number; last?: number; limit?: number } & Opts): Promise<{ messages: ChatApiMessage[]; last_seq: number }>;
  search(id: string, q: string, options?: { before?: number | string; limit?: number } & Opts): Promise<{ messages: ChatApiMessage[]; next: string }>;
  send(id: string, message: string | SendInput): Promise<{ message: ChatApiMessage; push?: { users: number; error?: string } }>;
  edit(id: string, seq: number, change: string | { text?: string; metadata?: Record<string, unknown> }): Promise<ChatApiMessage>;
  remove(id: string, seq: number): Promise<ChatApiMessage>;
  /** Pins a message for everyone (at most 50 per conversation). */
  pin(id: string, seq: number): Promise<ChatApiMessage>;
  unpin(id: string, seq: number): Promise<ChatApiMessage>;
  /** Pinned messages, newest pin first. */
  pins(id: string, options?: Opts): Promise<ChatApiMessage[]>;
  /** Sends a copy (text and files) of message seq of conversation from into conversation id. */
  forward(id: string, from: string, seq: number, extra?: Omit<SendInput, 'forward'>): Promise<{ message: ChatApiMessage }>;
  react(id: string, seq: number, emoji: string, on?: boolean): Promise<ChatApiMessage>;
  report(id: string, seq: number, reason?: string): Promise<Report>;
  read(id: string, seq: number): Promise<{ read_seq: number }>;
  typing(id: string, typing?: boolean): Promise<unknown>;
  /** The user's settings. */
  me(options?: Opts): Promise<{ user_id: string; language: string | null }>;
  /** Sets the user's language (BCP 47, such as 'ja' or 'zh-TW'; null for none). */
  setLanguage(language: string | null): Promise<{ user_id: string; language: string | null }>;
  /** Translates one message into language and returns it with the translation. */
  translate(id: string, seq: number, language: string): Promise<ChatApiMessage>;
  /** Uploads a File or Blob (up to 25 MB); send the result in a message's attachments. */
  upload(id: string, file: Blob & { name?: string }, options?: { name?: string }): Promise<Attachment>;
  /** Starts a call, or returns the one in progress (created: false). */
  startCall(id: string, options?: { video?: boolean; metadata?: Record<string, unknown> }): Promise<{ call: Call; created: boolean }>;
  /** The conversation's call in progress, or null. */
  activeCall(id: string, options?: Opts): Promise<Call | null>;
  joinCall(id: string, callId: string): Promise<{ call: Call; ice_servers: { urls: string[]; username?: string; credential?: string }[]; heartbeat_seconds: number; video: boolean }>;
  declineCall(id: string, callId: string): Promise<unknown>;
  leaveCall(id: string, callId: string): Promise<unknown>;
  callTracks(id: string, callId: string, body: CallTracksRequest): Promise<CallTracksAnswer>;
  closeCallTracks(id: string, callId: string, body: { mids: string[]; session_description?: SessionDescription; force?: boolean }): Promise<Partial<CallTracksAnswer>>;
  renegotiate(id: string, callId: string, answer: SessionDescription): Promise<unknown>;
  callState(id: string, callId: string, state: { audio_muted?: boolean; video_muted?: boolean }): Promise<{ call: Call }>;
  callHeartbeat(id: string, callId: string): Promise<{ call: Call }>;
}

export interface SessionDescription {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface CallParticipant {
  user_id: string;
  joined_at: string;
  seen_at: string;
  tracks: { name: string; kind: 'audio' | 'video' | 'screen' }[];
  audio_muted?: boolean;
  video_muted?: boolean;
}

/** A call in a conversation (chat.call events and the call routes). */
export interface Call {
  id: string;
  app_id: string;
  conversation_id: string;
  started_by: string;
  video: boolean;
  created_at: string;
  answered_at?: string;
  participants: CallParticipant[];
  declined?: string[];
  metadata?: Record<string, unknown>;
  ended_at?: string;
  end_reason?: 'ended' | 'missed' | 'declined' | 'server' | 'limit';
}

export interface CallTracksRequest {
  session_description?: SessionDescription;
  tracks: ({ location: 'local'; mid: string; name: string; kind: 'audio' | 'video' | 'screen' } | { location: 'remote'; publisher: string; name: string })[];
}

export interface CallTracksAnswer {
  session_description?: SessionDescription;
  requires_immediate_renegotiation?: boolean;
  tracks: { mid?: string; name?: string; publisher?: string; error_code?: string; error_description?: string }[];
}

export class ChatApiError extends Error {
  status: number;
  constructor(status: number, message?: string);
}

export function createChatClient(options: ChatClientOptions): ChatClient;
export function tokenUser(token: string): string;
export function inLanguage<M extends { text?: string; translations?: Record<string, string>; deleted_at?: string }>(message: M, language?: string): M & { original_text?: string };
export function onChatEvents(pusher: unknown, handler: (event: string, data: any) => void): () => void;

export interface ChatConversationOptions {
  /** A pusher-js instance signed in as the user (pusher.signin()). Without one it polls. */
  pusher?: unknown;
  /** The user ID (default: the token's sub). */
  me?: string;
  /** Show each message translated into this language when it has a translation. */
  language?: string;
  pollMs?: number;
  livePollMs?: number;
  /** chat.read, chat.conversation, chat.left and chat.deleted for this conversation. */
  onEvent?: (event: string, data: any) => void;
}

export function chatConversation(client: ChatClient, id: string, options?: ChatConversationOptions): Conversation;
