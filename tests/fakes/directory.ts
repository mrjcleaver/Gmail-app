import type { GroupDirectory, RawMember } from '../../src/core/types';

/** In-memory directory. A group mapped to an Error throws when listed. */
export class FakeDirectory implements GroupDirectory {
  calls: string[] = [];
  constructor(private groups: Record<string, RawMember[] | Error>) {}

  listMembers(group: string): RawMember[] {
    this.calls.push(group);
    const g = this.groups[group];
    if (g === undefined) throw new Error('Resource Not Found: groupKey');
    if (g instanceof Error) throw g;
    return g;
  }

  set(group: string, members: RawMember[] | Error): void {
    this.groups[group] = members;
  }
}

export const user = (email: string, extra: Partial<RawMember> = {}): RawMember => ({
  email,
  type: 'USER',
  status: 'ACTIVE',
  deliverySettings: 'ALL_MAIL',
  ...extra,
});
export const ext = (email: string): RawMember => ({ email, type: 'EXTERNAL' });
export const group = (email: string): RawMember => ({ email, type: 'GROUP' });

export const users = (prefix: string, n: number, start = 0, domain = 'org.test'): RawMember[] =>
  Array.from({ length: n }, (_, i) => user(`${prefix}${start + i}@${domain}`));
