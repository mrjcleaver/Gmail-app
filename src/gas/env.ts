/** Apps Script environment helpers: event parsing, policy, current user, audit log, drafts. */
import { parsePolicy, type ParsedPolicy } from '../core/policy';
import type { ExistingRecipients } from '../core/apply';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const Gmail: any;
export type AddonEvent = any;

export function formInput(e: AddonEvent, name: string): string {
  const v = e?.commonEventObject?.formInputs?.[name]?.stringInputs?.value;
  if (Array.isArray(v)) return v[0] ?? '';
  return e?.formInput?.[name] ?? '';
}

export function param(e: AddonEvent, name: string): string {
  return e?.commonEventObject?.parameters?.[name] ?? e?.parameters?.[name] ?? '';
}

export function timeZone(e: AddonEvent): string {
  return e?.commonEventObject?.timeZone?.id || Session.getScriptTimeZone() || 'UTC';
}

/** Recipients of the draft being composed (requires draftAccess METADATA). */
export function draftRecipients(e: AddonEvent): ExistingRecipients & { known: boolean } {
  const g = e?.gmail ?? e?.draftMetadata ?? {};
  const known = Array.isArray(g.toRecipients) || Array.isArray(g.ccRecipients) || Array.isArray(g.bccRecipients);
  return { to: g.toRecipients ?? [], cc: g.ccRecipients ?? [], bcc: g.bccRecipients ?? [], known };
}

export function currentUser(): string {
  return (Session.getActiveUser().getEmail() || '').toLowerCase();
}

export function loadPolicy(): ParsedPolicy {
  return parsePolicy(PropertiesService.getScriptProperties().getProperty('POLICY'));
}

/**
 * Operational record (Cloud Logging / Executions). Holds counts and group addresses only:
 * never recipient addresses or message content.
 */
export function audit(event: string, data: Record<string, unknown>): void {
  console.log(JSON.stringify({ app: 'groups-bcc-mailer', event, user: currentUser(), at: new Date().toISOString(), ...data }));
}

/** Creates an empty draft with the given BCC list. Only the gmail.compose scope is needed. */
export function createBccDraft(bcc: string[]): { draftId: string; messageId: string } {
  const headers = [
    `Bcc: ${bcc.join(',\r\n ')}`,
    'Subject: ',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    '',
  ].join('\r\n');
  const draft = Gmail.Users.Drafts.create({ message: { raw: Utilities.base64EncodeWebSafe(headers) } }, 'me');
  return { draftId: draft.id, messageId: draft.message?.id ?? '' };
}
