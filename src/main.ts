/**
 * Add-on entry points. Every exported function becomes a global Apps Script function
 * (see scripts/build.mjs), referenced by name from the manifest and card actions.
 */
import { checkApply, planBcc } from './core/apply';
import { buildAudience } from './core/audience';
import { normalizeEmail } from './core/email';
import { searchGroups, visibleGroups } from './core/groups';
import { isAuthorizedUser } from './core/policy';
import { ResolutionTooLargeError, resolveMembership } from './core/resolver';
import type { Audience, GroupInfo, Policy } from './core/types';
import { adminDirectory, listAllGroups } from './gas/directory';
import { type AddonEvent, audit, createBccDraft, currentUser, draftRecipients, formInput, loadPolicy, param, timeZone } from './gas/env';
import { type AppState, type Mode, loadCachedGroups, loadState, saveCachedGroups, saveState } from './gas/state';
import { groupsCard } from './ui/groupsCard';
import { reviewCard } from './ui/reviewCard';
import { button, esc, messageCard, notify, plural, show, text } from './ui/widgets';

type Card = GoogleAppsScript.Card_Service.Card;
type Response = GoogleAppsScript.Card_Service.ActionResponse | GoogleAppsScript.Card_Service.UpdateDraftActionResponse;

interface Ctx {
  e: AddonEvent;
  user: string;
  policy: Policy;
  problems: string[];
  tz: string;
  state: AppState;
}

function context(e: AddonEvent, mode?: Mode): Ctx {
  const { policy, problems } = loadPolicy();
  const state = loadState(mode ?? 'compose');
  if (mode) state.mode = mode;
  return { e, user: currentUser(), policy, problems, tz: timeZone(e), state };
}

function unauthorizedCard(user: string): Card {
  audit('unauthorized', {});
  return messageCard(
    'Not available',
    `${esc(user || 'Your account')} is not authorized to use this add-on. Contact your administrator.`,
  );
}

function errorCard(err: unknown): Card {
  const msg = err instanceof Error ? err.message : String(err);
  audit('error', { message: msg.slice(0, 300) });
  return messageCard('Something went wrong', `${esc(msg)}<br><br>Your draft has not been changed.`, {
    label: 'Start again',
    fn: 'onReset',
  });
}

/** Wraps a trigger (returns a Card). */
function trigger(e: AddonEvent, mode: Mode, fn: (c: Ctx) => Card): Card {
  try {
    const c = context(e, mode);
    if (!isAuthorizedUser(c.user, c.policy)) return unauthorizedCard(c.user);
    return fn(c);
  } catch (err) {
    return errorCard(err);
  }
}

/** Wraps a button action (returns an ActionResponse). */
function act(e: AddonEvent, fn: (c: Ctx) => Response): Response {
  try {
    const c = context(e);
    if (!isAuthorizedUser(c.user, c.policy)) return show(unauthorizedCard(c.user));
    return fn(c);
  } catch (err) {
    return show(errorCard(err));
  }
}

function allGroups(c: Ctx): GroupInfo[] {
  let groups = loadCachedGroups();
  if (!groups) {
    groups = listAllGroups();
    saveCachedGroups(groups);
  }
  return visibleGroups(groups, c.policy.restrictedGroups);
}

function renderGroups(c: Ctx): Card {
  saveState(c.state);
  return groupsCard(c.state, searchGroups(allGroups(c), c.state.query), c.problems);
}

function audienceOf(c: Ctx): Audience | null {
  if (!c.state.resolution) return null;
  return buildAudience(c.state.resolution, { policy: c.policy, senderEmail: c.user, manualExclusions: c.state.manual });
}

function renderReview(c: Ctx, problems?: string[]): Card {
  const a = audienceOf(c);
  saveState(c.state);
  return a ? reviewCard(c.state, a, { tz: c.tz, problems }) : renderGroups(c);
}

function resolveFresh(c: Ctx): void {
  c.state.resolution = resolveMembership(
    c.state.selected.map((g) => g.email),
    adminDirectory,
    { restrictedGroups: c.policy.restrictedGroups, maxDepth: c.policy.maxNestingDepth, maxRecords: c.policy.maxMembershipRecords },
  );
}

// ---- Triggers -------------------------------------------------------------

export function onHomepage(e: AddonEvent): Card {
  return trigger(e, 'home', (c) => {
    c.state.resolution = undefined; // always re-resolve: membership must be current
    return renderGroups(c);
  });
}

export function onCompose(e: AddonEvent): Card {
  return trigger(e, 'compose', (c) => {
    c.state.resolution = undefined;
    return renderGroups(c);
  });
}

// ---- Group selection ------------------------------------------------------

export function onSearchGroups(e: AddonEvent): Response {
  return act(e, (c) => {
    c.state.query = formInput(e, 'q').slice(0, 200);
    return show(renderGroups(c));
  });
}

export function onAddGroup(e: AddonEvent): Response {
  return act(e, (c) => {
    const email = normalizeEmail(param(e, 'email'));
    const g = allGroups(c).find((x) => x.email === email);
    if (!g) return notify('That group is not available.');
    if (!c.state.selected.some((x) => x.email === email)) c.state.selected.push(g);
    c.state.resolution = undefined;
    return show(renderGroups(c));
  });
}

export function onRemoveGroup(e: AddonEvent): Response {
  return act(e, (c) => {
    const email = normalizeEmail(param(e, 'email'));
    c.state.selected = c.state.selected.filter((g) => g.email !== email);
    c.state.resolution = undefined;
    return show(renderGroups(c));
  });
}

export function onReset(e: AddonEvent): Response {
  return act(e, (c) => {
    c.state = { ...c.state, selected: [], manual: [], query: '', filter: '', page: 0, resolution: undefined, lastDraft: undefined };
    return show(renderGroups(c));
  });
}

export function onBackToGroups(e: AddonEvent): Response {
  return act(e, (c) => show(renderGroups(c)));
}

// ---- Review ---------------------------------------------------------------

export function onResolve(e: AddonEvent): Response {
  return act(e, (c) => {
    if (!c.state.selected.length) return notify('Select at least one group first.');
    try {
      resolveFresh(c);
    } catch (err) {
      if (err instanceof ResolutionTooLargeError) return notify(err.message);
      throw err;
    }
    c.state.page = 0;
    c.state.filter = '';
    const a = audienceOf(c)!;
    audit('audience_resolved', {
      groups: a.selectedGroups,
      rawCount: a.rawCount,
      unique: a.uniqueCount,
      recipients: a.recipients.length,
      excluded: a.excluded.length,
      unresolvedGroups: a.unresolved.length,
    });
    return show(renderReview(c));
  });
}

export function onFilter(e: AddonEvent): Response {
  return act(e, (c) => {
    c.state.filter = formInput(e, 'filter').slice(0, 200);
    c.state.page = 0;
    return show(renderReview(c));
  });
}

export function onPage(e: AddonEvent): Response {
  return act(e, (c) => {
    c.state.filter = formInput(e, 'filter').slice(0, 200) || c.state.filter;
    c.state.page = Math.max(0, parseInt(param(e, 'page'), 10) || 0);
    return show(renderReview(c));
  });
}

export function onExclude(e: AddonEvent): Response {
  return act(e, (c) => {
    const email = normalizeEmail(param(e, 'email'));
    if (email && !c.state.manual.includes(email)) c.state.manual.push(email);
    return show(renderReview(c));
  });
}

export function onRestore(e: AddonEvent): Response {
  return act(e, (c) => {
    const email = normalizeEmail(param(e, 'email'));
    c.state.manual = c.state.manual.filter((x) => x !== email);
    return show(renderReview(c));
  });
}

// ---- Confirm and apply ----------------------------------------------------

export function onConfirm(e: AddonEvent): Response {
  return act(e, (c) => {
    if (!c.state.selected.length) return show(renderGroups(c));
    const shownFingerprint = param(e, 'fp');

    // Membership must be current at confirmation (and authorization re-checked by Google).
    resolveFresh(c);
    const a = audienceOf(c)!;
    if (a.fingerprint !== shownFingerprint) {
      audit('audience_changed_on_confirm', { groups: a.selectedGroups });
      return notify(
        'Group membership changed since you reviewed it. Please check the updated list and confirm again.',
        renderReview(c),
      );
    }

    const isCompose = c.state.mode === 'compose';
    const existing = isCompose ? draftRecipients(e) : { to: [], cc: [], bcc: [], known: true };
    const check = checkApply(a, c.policy, existing, formInput(e, 'ack') === 'yes');
    if (!check.ok) {
      audit('apply_blocked', { groups: a.selectedGroups, recipients: a.recipients.length, problems: check.problems.length });
      return notify('Recipients were not added. See the problems at the top.', renderReview(c, check.problems));
    }

    const plan = planBcc(existing, a.recipients.map((r) => r.email));
    if (isCompose) {
      audit('recipients_applied', {
        groups: a.selectedGroups,
        added: plan.added.length,
        alreadyPresent: plan.alreadyPresent,
        complete: a.complete,
      });
      c.state.resolution = undefined;
      saveState(c.state);
      return CardService.newUpdateDraftActionResponseBuilder()
        .setUpdateDraftBccRecipientsAction(CardService.newUpdateDraftBccRecipientsAction().addUpdateBccRecipients(plan.bcc))
        .build();
    }

    // Home screen: create a new draft, but never twice for the same audience.
    if (c.state.lastDraft?.fingerprint !== a.fingerprint) {
      const d = createBccDraft(plan.bcc);
      c.state.lastDraft = { fingerprint: a.fingerprint, ...d };
      audit('draft_created', { groups: a.selectedGroups, recipients: plan.bcc.length, complete: a.complete });
    }
    saveState(c.state);
    return show(draftCreatedCard(c.state.lastDraft!.messageId, plan.bcc.length));
  });
}

function draftCreatedCard(messageId: string, count: number): Card {
  const url = `https://mail.google.com/mail/#drafts${messageId ? `?compose=${encodeURIComponent(messageId)}` : ''}`;
  const section = CardService.newCardSection()
    .addWidget(
      text(
        `A draft with ${plural(count, 'recipient')} in BCC is in your Drafts folder.<br>` +
          'Add a subject and message, check it, then press <b>Send</b> yourself. Nothing has been sent.',
      ),
    )
    .addWidget(CardService.newTextButton().setText('Open Drafts').setOpenLink(CardService.newOpenLink().setUrl(url)))
    .addWidget(button('Start again', 'onReset'));
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle('Draft created'))
    .addSection(section)
    .build();
}
