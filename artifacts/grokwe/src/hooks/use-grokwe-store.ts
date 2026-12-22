import { useEffect, useState } from 'react';

export type MessageRole = 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface GrokweStore {
  chats: ChatThread[];
  activeId: string | null;
  notes: string[];
  notesInContext: boolean;
}

const STORAGE_KEY = 'grokwe.private-space.v1';

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string'
    && (item.role === 'user' || item.role === 'assistant')
    && typeof item.content === 'string'
    && typeof item.createdAt === 'string';
}

function isChat(value: unknown): value is ChatThread {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string'
    && typeof item.title === 'string'
    && Array.isArray(item.messages)
    && item.messages.every(isMessage)
    && typeof item.updatedAt === 'string';
}

function readStore(): GrokweStore {
  const empty: GrokweStore = { chats: [], activeId: null, notes: [], notesInContext: true };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    const value = parsed as Record<string, unknown>;
    const chats = Array.isArray(value.chats) ? value.chats.filter(isChat) : [];
    const activeId = typeof value.activeId === 'string' && chats.some((chat) => chat.id === value.activeId)
      ? value.activeId
      : chats[0]?.id ?? null;
    const notes = Array.isArray(value.notes)
      ? value.notes.filter((note): note is string => typeof note === 'string').slice(0, 50)
      : [];
    return {
      chats,
      activeId,
      notes,
      notesInContext: typeof value.notesInContext === 'boolean' ? value.notesInContext : true,
    };
  } catch {
    return empty;
  }
}

export function useGrokweStore() {
  const [store, setStore] = useState<GrokweStore>(readStore);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Storage can be unavailable in private browsing or full. The app remains usable for this session.
    }
  }, [store]);

  return { store, setStore };
}

export function makeId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
