/**
 * Membership resolution: expands selected groups (recursively) into membership records.
 * Never silently drops anything: every group that cannot be read is reported as unresolved.
 */
import { normalizeEmail } from './email';
import type { GroupDirectory, MembershipRecord, RawMember, Resolution, UnresolvedGroup } from './types';

export interface ResolveOptions {
  restrictedGroups: string[];
  maxDepth: number;
  maxRecords: number;
  now?: () => Date;
}

export class ResolutionTooLargeError extends Error {
  constructor(limit: number) {
    super(
      `More than ${limit} membership records were found. The audience is too large to resolve safely; ` +
        'select fewer or smaller groups.',
    );
    this.name = 'ResolutionTooLargeError';
  }
}

type Listing = { members: RawMember[] } | { error: string };

export function describeDirectoryError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/not authori[sz]ed|forbidden|403|permission/i.test(msg)) {
    return 'You are not permitted to view the members of this group.';
  }
  if (/not found|404|resource not found/i.test(msg)) return 'Group not found.';
  return `Membership could not be retrieved: ${msg}`;
}

export function resolveMembership(
  selected: string[],
  directory: GroupDirectory,
  opts: ResolveOptions,
): Resolution {
  const now = opts.now ?? (() => new Date());
  const restricted = new Set(opts.restrictedGroups.map(normalizeEmail));
  const roots = unique(selected.map(normalizeEmail).filter(Boolean));
  const listings = new Map<string, Listing>();
  const records: MembershipRecord[] = [];
  const unresolved: UnresolvedGroup[] = [];
  const unresolvedSeen = new Set<string>();
  const emptyGroups: string[] = [];
  const cycles = new Set<string>();

  const markUnresolved = (group: string, reason: string, path: string[]) => {
    const key = `${group}|${reason}`;
    if (unresolvedSeen.has(key)) return;
    unresolvedSeen.add(key);
    unresolved.push({ group, reason, path });
  };

  const list = (group: string): Listing => {
    let l = listings.get(group);
    if (!l) {
      if (restricted.has(group)) {
        l = { error: 'This group is restricted by your organization’s policy.' };
      } else {
        try {
          l = { members: directory.listMembers(group) };
        } catch (err) {
          l = { error: describeDirectoryError(err) };
        }
      }
      listings.set(group, l);
    }
    return l;
  };

  const walk = (group: string, path: string[]): void => {
    const listing = list(group);
    if ('error' in listing) {
      markUnresolved(group, listing.error, path);
      return;
    }
    if (listing.members.length === 0 && path.length === 1) emptyGroups.push(group);
    for (const m of listing.members) {
      if (m.type === 'GROUP') {
        const child = normalizeEmail(m.email);
        if (!child) {
          markUnresolved(group, 'Contains a nested group with no address.', path);
        } else if (path.includes(child)) {
          cycles.add([...path, child].join(' → '));
        } else if (path.length >= opts.maxDepth) {
          markUnresolved(child, `Nested deeper than ${opts.maxDepth} levels; not expanded.`, [...path, child]);
        } else {
          walk(child, [...path, child]);
        }
      } else if (m.type === 'CUSTOMER') {
        markUnresolved(
          group,
          'Contains “all users in the organization”, which this add-on does not expand.',
          path,
        );
      } else {
        records.push({
          rawEmail: m.email ?? '',
          email: normalizeEmail(m.email),
          type: m.type,
          role: m.role,
          status: m.status,
          deliverySettings: m.deliverySettings,
          path,
        });
        if (records.length > opts.maxRecords) throw new ResolutionTooLargeError(opts.maxRecords);
      }
    }
  };

  for (const root of roots) walk(root, [root]);

  return {
    resolvedAt: now().toISOString(),
    selectedGroups: roots,
    records,
    unresolved,
    emptyGroups,
    cyclesDetected: [...cycles],
    groupsExpanded: [...listings.values()].filter((l) => 'members' in l).length,
  };
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
