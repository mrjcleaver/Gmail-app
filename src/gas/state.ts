/**
 * Short-lived per-user working state, kept in the user cache (never persisted).
 * Values are chunked because CacheService caps each value at 100 KB.
 */
import type { GroupInfo, Resolution } from '../core/types';

export type Mode = 'compose' | 'home';

export interface AppState {
  mode: Mode;
  selected: GroupInfo[];
  query: string;
  manual: string[];
  page: number;
  filter: string;
  resolution?: Resolution;
  /** Draft created from the home screen for this exact audience (prevents duplicate drafts on retry). */
  lastDraft?: { fingerprint: string; draftId: string; messageId: string };
}

const TTL_SECONDS = 20 * 60;
const CHUNK = 90_000;

export function emptyState(mode: Mode): AppState {
  return { mode, selected: [], query: '', manual: [], page: 0, filter: '' };
}

export interface KeyValueCache {
  get(key: string): string | null;
  getAll(keys: string[]): Record<string, string>;
  putAll(values: Record<string, string>, ttl: number): void;
  removeAll(keys: string[]): void;
}

export function putChunked(cache: KeyValueCache, key: string, value: unknown, ttl = TTL_SECONDS): void {
  const json = JSON.stringify(value);
  const parts: Record<string, string> = {};
  let n = 0;
  for (let i = 0; i < json.length; i += CHUNK) parts[`${key}:${n++}`] = json.slice(i, i + CHUNK);
  parts[`${key}:n`] = String(n);
  cache.putAll(parts, ttl);
}

export function getChunked<T>(cache: KeyValueCache, key: string): T | null {
  const n = Number(cache.get(`${key}:n`));
  if (!n) return null;
  const keys = Array.from({ length: n }, (_, i) => `${key}:${i}`);
  const got = cache.getAll(keys);
  if (keys.some((k) => got[k] == null)) return null; // partially evicted: treat as missing
  try {
    return JSON.parse(keys.map((k) => got[k]).join('')) as T;
  } catch {
    return null;
  }
}

function userCache(): KeyValueCache {
  return CacheService.getUserCache() as unknown as KeyValueCache;
}

export function loadState(mode: Mode): AppState {
  const s = getChunked<AppState>(userCache(), 'state');
  return s ?? emptyState(mode);
}

export function saveState(state: AppState): void {
  putChunked(userCache(), 'state', state);
}

export function loadCachedGroups(): GroupInfo[] | null {
  return getChunked<GroupInfo[]>(userCache(), 'groups');
}

export function saveCachedGroups(groups: GroupInfo[]): void {
  putChunked(userCache(), 'groups', groups, 10 * 60);
}
