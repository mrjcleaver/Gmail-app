/** Group search over the list of groups the user may see. */
import { normalizeEmail } from './email';
import type { GroupInfo } from './types';

/** Removes policy-restricted groups so they are not disclosed or selectable. */
export function visibleGroups(groups: GroupInfo[], restricted: string[]): GroupInfo[] {
  const r = new Set(restricted.map(normalizeEmail));
  return groups.filter((g) => !r.has(normalizeEmail(g.email)));
}

/** Case-insensitive match on name, email or description; name/email-prefix matches first. */
export function searchGroups(groups: GroupInfo[], query: string): GroupInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...groups].sort((a, b) => a.name.localeCompare(b.name));
  const scored: { g: GroupInfo; s: number }[] = [];
  for (const g of groups) {
    const name = g.name.toLowerCase();
    const email = g.email.toLowerCase();
    let s = -1;
    if (name.startsWith(q) || email.startsWith(q)) s = 0;
    else if (name.includes(q) || email.includes(q)) s = 1;
    else if ((g.description ?? '').toLowerCase().includes(q)) s = 2;
    if (s >= 0) scored.push({ g, s });
  }
  return scored.sort((a, b) => a.s - b.s || a.g.name.localeCompare(b.g.name)).map((x) => x.g);
}
