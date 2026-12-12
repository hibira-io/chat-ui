import type { ChatMessage } from './types.js';

/** The channel a conversation's hints go to: "private-chat.{id}". */
export function conversationChannel(id: string, prefix?: string): string;
/** A random idempotency key for a send. */
export function clientId(): string;

export class ChatBackendError extends Error {
  status: number;
  code: 'invalid' | 'unauthenticated' | 'forbidden' | 'not_found' | 'conflict' | 'too_large' | 'rate_limited' | (string & {});
  details?: unknown;
}

export interface ChatClientOptions {
  /** Your backend's chat prefix, e.g. "/api/chat" (spec/openapi.yaml). */
  baseUrl: string;
  fetch?: typeof fetch;
  /** Extra headers per request: a bearer token, CSRF token, ... */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Default "same-origin" (session cookies). */
  credentials?: RequestCredentials;
  /** Messages per sync page (max 100). */
  limit?: number;
}

export interface SyncResult {
  messages: ChatMessage[];
  changes?: ChatMessage[];
  rev: number;
  last_seq?: number;
  has_more?: boolean;
}

type Json = Record<string, any>;

export interface ChatClient {
  request(method: string, path: string, options?: { query?: Record<string, unknown>; body?: unknown; signal?: AbortSignal; form?: FormData }): Promise<Json>;
  conversations(options?: { cursor?: string; limit?: number; signal?: AbortSignal }): Promise<{ conversations: Json[]; next_cursor?: string | null }>;
  conversation(id: string, options?: { signal?: AbortSignal }): Promise<{ conversation: Json }>;
  createConversation(body: { type: 'direct' | 'group'; members: string[]; title?: string; visibility?: 'private' | 'public'; metadata?: Json }): Promise<{ conversation: Json }>;
  sync(id: string, options?: { after?: number; rev?: number; limit?: number; signal?: AbortSignal }): Promise<SyncResult>;
  history(id: string, options: { before: number; limit?: number; signal?: AbortSignal }): Promise<{ messages: ChatMessage[] }>;
  send(id: string, text: string, extra?: { client_id?: string; reply_to?: number; metadata?: Json; attachments?: string[] }): Promise<{ message: ChatMessage }>;
  edit(id: string, seq: number, text: string): Promise<{ message: ChatMessage }>;
  remove(id: string, seq: number): Promise<{ message: ChatMessage }>;
  react(id: string, seq: number, emoji: string): Promise<{ message: ChatMessage }>;
  unreact(id: string, seq: number, emoji: string): Promise<{ message: ChatMessage }>;
  read(id: string, seq: number): Promise<{ last_read_seq: number; unread: number }>;
  typing(id: string): Promise<Json>;
  search(id: string, q: string, options?: { signal?: AbortSignal }): Promise<{ messages: ChatMessage[] }>;
  members(id: string): Promise<{ members: Json[] }>;
  addMember(id: string, userId: string, role?: 'admin' | 'member'): Promise<Json>;
  removeMember(id: string, userId: string): Promise<Json>;
  upload(id: string, file: Blob, name?: string): Promise<{ attachment: Json }>;
  /** load() and send() for createConversation(), plus the conversation's channel. */
  forConversation(id: string): {
    channel: string;
    load: (after: number, signal: AbortSignal, cursor: { rev: number }) => Promise<SyncResult & Json>;
    send: (text: string, extra?: Json) => Promise<{ message: ChatMessage }>;
  };
}

/** A client for a customer-managed chat backend (your own routes, your database). */
export function createChatClient(options: ChatClientOptions): ChatClient;
