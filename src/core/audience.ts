/**
 * Turns resolved membership into a reviewed audience: dedupe, apply mandatory
 * policy, then the user's manual exclusions. Pure functions only.
 */
import { effectiveInternalDomains } from './policy';
import { isInternal, isValidEmail, matchesAddressOrDomain, normalizeEmail } from './email';
import type {
  Audience,
  ExcludedRecipient,
  ExclusionReason,
  InvalidRecord,
  Policy,
  Recipient,
  Resolution,
} from './types';

export interface AudienceContext {
  policy: Policy;
  senderEmail: string;
  manualExclusions: string[];
}

export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  suppressed: 'On the organization’s suppression list',
  sender: 'You (the sender)',
  inactive: 'Account suspended or archived',
  delivery_off: 'Has switched off email from all of their groups',
  external_blocked: 'External address (external recipients are not permitted)',
  manual: 'Removed by you',
};

/** Reasons a user may not override. */
export const MANDATORY_REASONS: ExclusionReason[] = ['suppressed', 'inactive', 'delivery_off', 'external_blocked'];

const INACTIVE = new Set(['SUSPENDED', 'ARCHIVED']);
const DELIVERY_OFF = new Set(['NONE', 'DISABLED']);

interface Aggregate {
  email: string;
  origins: Set<string>;
  via: Set<string>;
  inactive: boolean;
  /** True while every membership path has delivery switched off. */
  deliveryOffEverywhere: boolean;
}

export function buildAudience(res: Resolution, ctx: AudienceContext): Audience {
  const { policy } = ctx;
  const sender = normalizeEmail(ctx.senderEmail);
  const internalDomains = effectiveInternalDomains(policy, sender);
  const manual = new Set(ctx.manualExclusions.map(normalizeEmail));
  const byEmail = new Map<string, Aggregate>();
  const invalid: InvalidRecord[] = [];
  let validRecords = 0;

  for (const r of res.records) {
    const directGroup = r.path[r.path.length - 1];
    if (!isValidEmail(r.email)) {
      invalid.push({ value: r.rawEmail || '(no address)', group: directGroup });
      continue;
    }
    validRecords++;
    let agg = byEmail.get(r.email);
    if (!agg) {
      agg = { email: r.email, origins: new Set(), via: new Set(), inactive: false, deliveryOffEverywhere: true };
      byEmail.set(r.email, agg);
    }
    agg.origins.add(r.path[0]);
    agg.via.add(directGroup);
    if (r.status && INACTIVE.has(r.status.toUpperCase())) agg.inactive = true;
    const off = !!r.deliverySettings && DELIVERY_OFF.has(r.deliverySettings.toUpperCase());
    if (!off) agg.deliveryOffEverywhere = false;
  }

  const recipients: Recipient[] = [];
  const excluded: ExcludedRecipient[] = [];
  for (const agg of byEmail.values()) {
    const rec: Recipient = {
      email: agg.email,
      origins: [...agg.origins].sort(),
      via: [...agg.via].sort(),
      external: !isInternal(agg.email, internalDomains),
    };
    const reason = exclusionReason(agg, rec, { policy, sender, manual });
    if (reason) excluded.push({ ...rec, reason });
    else recipients.push(rec);
  }
  recipients.sort(byAddress);
  excluded.sort(byAddress);

  return {
    resolvedAt: res.resolvedAt,
    selectedGroups: res.selectedGroups,
    rawCount: res.records.length,
    uniqueCount: byEmail.size,
    duplicatesRemoved: validRecords - byEmail.size,
    recipients,
    excluded,
    invalid,
    unresolved: res.unresolved,
    emptyGroups: res.emptyGroups,
    cyclesDetected: res.cyclesDetected,
    complete: res.unresolved.length === 0,
    externalCount: recipients.filter((r) => r.external).length,
    fingerprint: fingerprint(recipients.map((r) => r.email)),
  };
}

function exclusionReason(
  agg: Aggregate,
  rec: Recipient,
  c: { policy: Policy; sender: string; manual: Set<string> },
): ExclusionReason | null {
  if (matchesAddressOrDomain(agg.email, c.policy.suppressionList)) return 'suppressed';
  if (c.policy.excludeSender && agg.email === c.sender) return 'sender';
  if (agg.inactive) return 'inactive';
  if (c.policy.excludeDeliveryOff && agg.deliveryOffEverywhere) return 'delivery_off';
  if (rec.external && !c.policy.allowExternal) return 'external_blocked';
  if (c.manual.has(agg.email)) return 'manual';
  return null;
}

function byAddress(a: { email: string }, b: { email: string }): number {
  return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
}

/** Order-independent fingerprint of the final recipient set (FNV-1a, 32-bit) plus count. */
export function fingerprint(emails: string[]): string {
  let h = 0x811c9dc5;
  for (const e of [...emails].sort()) {
    for (let i = 0; i < e.length; i++) {
      h ^= e.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= 0x0a;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${emails.length}-${h.toString(16)}`;
}

export function filterRecipients<T extends Recipient>(list: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((r) => r.email.includes(q) || r.origins.some((o) => o.includes(q)) || r.via.some((v) => v.includes(q)));
}

export function excludedByReason(a: Audience): Partial<Record<ExclusionReason, number>> {
  const out: Partial<Record<ExclusionReason, number>> = {};
  for (const e of a.excluded) out[e.reason] = (out[e.reason] ?? 0) + 1;
  return out;
}
