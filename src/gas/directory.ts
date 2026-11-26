/**
 * Google Admin SDK Directory adapter (Apps Script "AdminDirectory" advanced service).
 * The signed-in user's own credentials are used, so Google enforces their admin privileges;
 * a custom admin role with only "Groups > Read" is enough.
 */
import { normalizeEmail } from '../core/email';
import type { GroupDirectory, GroupInfo, MemberType, RawMember } from '../core/types';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const AdminDirectory: any;

const MAX_GROUPS = 10000;
const TRANSIENT = /rate limit|quota|backend error|internal error|service unavailable|timed? ?out|\b(429|500|502|503|504)\b/i;

export class DirectoryAccessError extends Error {
  constructor(cause: unknown) {
    super(
      'Your account cannot read your organization’s group directory. Ask a Google Workspace ' +
        'administrator to assign you an admin role that includes only the “Groups → Read” privilege. ' +
        `(Details: ${cause instanceof Error ? cause.message : String(cause)})`,
    );
    this.name = 'DirectoryAccessError';
  }
}

export function withRetry<T>(fn: () => T, attempts = 4, sleep: (ms: number) => void = (ms) => Utilities.sleep(ms)): T {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (i >= attempts - 1 || !TRANSIENT.test(msg)) throw err;
      sleep(400 * 2 ** i + Math.floor(Math.random() * 200));
    }
  }
}

/** Lists every group in the customer that the user can read. */
export function listAllGroups(): GroupInfo[] {
  const out: GroupInfo[] = [];
  let pageToken: string | undefined;
  try {
    do {
      const resp = withRetry(() =>
        AdminDirectory.Groups.list({ customer: 'my_customer', maxResults: 200, orderBy: 'email', pageToken }),
      );
      for (const g of resp.groups ?? []) {
        out.push({
          email: normalizeEmail(g.email),
          name: g.name || g.email,
          description: g.description || undefined,
          directMembersCount: g.directMembersCount != null ? Number(g.directMembersCount) : undefined,
        });
      }
      pageToken = resp.nextPageToken;
    } while (pageToken && out.length < MAX_GROUPS);
  } catch (err) {
    throw new DirectoryAccessError(err);
  }
  return out;
}

const TYPES: Record<string, MemberType> = { USER: 'USER', GROUP: 'GROUP', CUSTOMER: 'CUSTOMER', EXTERNAL: 'EXTERNAL' };

export const adminDirectory: GroupDirectory = {
  listMembers(groupEmail: string): RawMember[] {
    const out: RawMember[] = [];
    let pageToken: string | undefined;
    do {
      const resp = withRetry(() => AdminDirectory.Members.list(groupEmail, { maxResults: 200, pageToken }));
      for (const m of resp.members ?? []) {
        out.push({
          email: m.email,
          type: TYPES[String(m.type).toUpperCase()] ?? 'OTHER',
          role: m.role,
          status: m.status,
          deliverySettings: m.delivery_settings,
        });
      }
      pageToken = resp.nextPageToken;
    } while (pageToken);
    return out;
  },
};
