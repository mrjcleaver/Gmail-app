/**
 * Checks before recipients are applied to a draft, and the BCC merge itself.
 */
import { normalizeEmail, parseAddressList } from './email';
import type { Audience, Policy } from './types';

export interface ExistingRecipients {
  to: string[];
  cc: string[];
  bcc: string[];
}

export interface BccPlan {
  /** Complete BCC list to write (existing BCC first, then new addresses). */
  bcc: string[];
  added: string[];
  alreadyPresent: number;
}

/** Combines the draft's current recipients with the audience; never drops existing BCC. */
export function planBcc(existing: ExistingRecipients, newEmails: string[]): BccPlan {
  const existingBcc = dedupe(parseAddressList(existing.bcc));
  const visible = new Set([...parseAddressList(existing.to), ...parseAddressList(existing.cc)]);
  const present = new Set([...existingBcc, ...visible]);
  const added: string[] = [];
  let alreadyPresent = 0;
  for (const raw of newEmails) {
    const e = normalizeEmail(raw);
    if (present.has(e)) {
      alreadyPresent++;
      continue;
    }
    present.add(e);
    added.push(e);
  }
  return { bcc: [...existingBcc, ...added], added, alreadyPresent };
}

export interface ApplyCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Validates an audience before applying it. Blocks rather than truncating (LIM-003).
 * `incompleteAcknowledged` must be true to apply an audience with unresolved groups.
 */
export function checkApply(
  audience: Audience,
  policy: Policy,
  existing: ExistingRecipients,
  incompleteAcknowledged: boolean,
): ApplyCheck {
  const problems: string[] = [];
  const plan = planBcc(existing, audience.recipients.map((r) => r.email));
  const existingCount = new Set([
    ...parseAddressList(existing.to),
    ...parseAddressList(existing.cc),
    ...parseAddressList(existing.bcc),
  ]).size;
  const total = existingCount + plan.added.length;

  if (audience.recipients.length === 0) {
    problems.push('The audience has no eligible recipients, so there is nothing to add.');
  }
  if (!audience.complete && !incompleteAcknowledged) {
    problems.push(
      'Some groups could not be fully resolved. Tick “I understand this audience is incomplete” to continue anyway.',
    );
  }
  if (total > policy.maxRecipientsPerMessage) {
    problems.push(
      `This message would have ${total} recipients, but the limit is ${policy.maxRecipientsPerMessage} per message. ` +
        'Nothing was added. Remove recipients or groups, or send to fewer groups at a time.',
    );
  }
  const externalAdded = audience.recipients.filter((r) => r.external && plan.added.includes(r.email)).length;
  if (externalAdded > policy.maxExternalPerMessage) {
    problems.push(
      `This would add ${externalAdded} external recipients, but the limit is ${policy.maxExternalPerMessage} per message. Nothing was added.`,
    );
  }
  return { ok: problems.length === 0, problems };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}
