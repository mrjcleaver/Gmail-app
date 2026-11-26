/**
 * Domain types for the Groups BCC Mailer.
 * Nothing in src/core depends on Google Apps Script, so it is unit-testable in Node.
 */

export interface GroupInfo {
  email: string;
  name: string;
  description?: string;
  directMembersCount?: number;
}

export type MemberType = 'USER' | 'GROUP' | 'CUSTOMER' | 'EXTERNAL' | 'OTHER';

/** One membership row as returned by a directory for a single group. */
export interface RawMember {
  email?: string;
  type: MemberType;
  role?: string;
  /** e.g. ACTIVE, SUSPENDED, ARCHIVED (not always present). */
  status?: string;
  /** e.g. ALL_MAIL, DAILY, DIGEST, NONE, DISABLED (not always present). */
  deliverySettings?: string;
}

/** Abstraction over the membership source. Throws on failure. */
export interface GroupDirectory {
  listMembers(groupEmail: string): RawMember[];
}

/** One (group-path, member) pair found during resolution. */
export interface MembershipRecord {
  rawEmail: string;
  email: string;
  type: MemberType;
  role?: string;
  status?: string;
  deliverySettings?: string;
  /** Group chain from the selected group down to the group that directly contains the member. */
  path: string[];
}

export interface UnresolvedGroup {
  group: string;
  reason: string;
  /** Chain of groups that led here; path[0] is the selected group. */
  path: string[];
}

export interface Resolution {
  resolvedAt: string;
  selectedGroups: string[];
  records: MembershipRecord[];
  unresolved: UnresolvedGroup[];
  emptyGroups: string[];
  cyclesDetected: string[];
  groupsExpanded: number;
}

export type ExclusionReason =
  | 'suppressed'
  | 'sender'
  | 'inactive'
  | 'delivery_off'
  | 'external_blocked'
  | 'manual';

export interface Recipient {
  email: string;
  /** Selected groups that contributed this recipient. */
  origins: string[];
  /** Groups that directly contain this recipient (differs from origins for nested groups). */
  via: string[];
  external: boolean;
}

export interface ExcludedRecipient extends Recipient {
  reason: ExclusionReason;
}

export interface InvalidRecord {
  value: string;
  group: string;
}

export interface Audience {
  resolvedAt: string;
  selectedGroups: string[];
  rawCount: number;
  uniqueCount: number;
  duplicatesRemoved: number;
  recipients: Recipient[];
  excluded: ExcludedRecipient[];
  invalid: InvalidRecord[];
  unresolved: UnresolvedGroup[];
  emptyGroups: string[];
  cyclesDetected: string[];
  complete: boolean;
  externalCount: number;
  fingerprint: string;
}

export interface Policy {
  /** Domains treated as internal. Empty: the sender's domain only. */
  internalDomains: string[];
  allowExternal: boolean;
  excludeSender: boolean;
  /** Whether members who switched off group email (NONE/DISABLED) are excluded. */
  excludeDeliveryOff: boolean;
  /** Mandatory exclusions: addresses or "@domain" entries. Users cannot override them. */
  suppressionList: string[];
  /** Groups that may not be listed or expanded. */
  restrictedGroups: string[];
  /** Who may use the add-on: addresses or "@domain" entries. Empty: everyone who installed it. */
  authorizedUsers: string[];
  maxRecipientsPerMessage: number;
  maxExternalPerMessage: number;
  maxNestingDepth: number;
  maxMembershipRecords: number;
}
