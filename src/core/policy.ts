/** Organization policy: defaults and validation of admin-supplied configuration. */
import { isValidEmail, matchesAddressOrDomain, normalizeEmail } from './email';
import type { Policy } from './types';

export const DEFAULT_POLICY: Policy = {
  internalDomains: [],
  allowExternal: true,
  excludeSender: true,
  excludeDeliveryOff: true,
  suppressionList: [],
  restrictedGroups: [],
  authorizedUsers: [],
  // Google Workspace: 2,000 recipients per message, of which at most 500 external.
  maxRecipientsPerMessage: 2000,
  maxExternalPerMessage: 500,
  maxNestingDepth: 10,
  maxMembershipRecords: 50000,
};

export interface ParsedPolicy {
  policy: Policy;
  /** Problems found in the configuration (shown to the user so nothing fails silently). */
  problems: string[];
}

/** Parses the POLICY JSON. Invalid fields fall back to defaults and are reported. */
export function parsePolicy(json: string | null | undefined): ParsedPolicy {
  const problems: string[] = [];
  const policy: Policy = { ...DEFAULT_POLICY };
  if (!json || !json.trim()) return { policy, problems };

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { policy, problems: ['POLICY is not valid JSON; defaults are in use.'] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { policy, problems: ['POLICY must be a JSON object; defaults are in use.'] };
  }
  const obj = raw as Record<string, unknown>;
  const known = new Set(Object.keys(DEFAULT_POLICY));
  for (const key of Object.keys(obj)) {
    if (!known.has(key)) problems.push(`Unknown policy setting “${key}” was ignored.`);
  }

  for (const key of ['allowExternal', 'excludeSender', 'excludeDeliveryOff'] as const) {
    if (key in obj) {
      if (typeof obj[key] === 'boolean') policy[key] = obj[key] as boolean;
      else problems.push(`“${key}” must be true or false.`);
    }
  }

  const numbers = [
    ['maxRecipientsPerMessage', 1, 10000],
    ['maxExternalPerMessage', 0, 10000],
    ['maxNestingDepth', 1, 50],
    ['maxMembershipRecords', 1, 500000],
  ] as const;
  for (const [key, min, max] of numbers) {
    if (key in obj) {
      const v = obj[key];
      if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) policy[key] = v;
      else problems.push(`“${key}” must be a whole number from ${min} to ${max}.`);
    }
  }

  const lists = ['internalDomains', 'suppressionList', 'restrictedGroups', 'authorizedUsers'] as const;
  for (const key of lists) {
    if (!(key in obj)) continue;
    const v = obj[key];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      problems.push(`“${key}” must be a list of text values.`);
      continue;
    }
    const cleaned: string[] = [];
    for (const item of v as string[]) {
      const n = normalizeEmail(item);
      if (!n) continue;
      const ok =
        key === 'internalDomains'
          ? /^@?[a-z0-9.-]+\.[a-z]{2,}$/.test(n)
          : isValidEmail(n) || (key !== 'restrictedGroups' && /^@[a-z0-9.-]+\.[a-z]{2,}$/.test(n));
      if (ok) cleaned.push(key === 'internalDomains' ? n.replace(/^@/, '') : n);
      else problems.push(`“${item}” in “${key}” is not a valid entry and was ignored.`);
    }
    policy[key] = cleaned;
  }
  return { policy, problems };
}

export function isAuthorizedUser(email: string, policy: Policy): boolean {
  if (!email) return false;
  if (policy.authorizedUsers.length === 0) return true;
  return matchesAddressOrDomain(email, policy.authorizedUsers);
}

/** Internal domains default to the sender's own domain. */
export function effectiveInternalDomains(policy: Policy, senderEmail: string): string[] {
  if (policy.internalDomains.length) return policy.internalDomains;
  const at = senderEmail.lastIndexOf('@');
  return at < 0 ? [] : [senderEmail.slice(at + 1).toLowerCase()];
}
