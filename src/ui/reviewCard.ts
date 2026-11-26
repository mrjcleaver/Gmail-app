/** Card 2: review, refine and confirm the resolved audience. */
import { EXCLUSION_LABELS, MANDATORY_REASONS, excludedByReason, filterRecipients } from '../core/audience';
import type { Audience, ExclusionReason, Recipient } from '../core/types';
import type { AppState } from '../gas/state';
import { button, esc, formatTime, plural, text, warn } from './widgets';

export const PAGE_SIZE = 25;
const MAX_EXCLUDED_SHOWN = 100;

export interface ReviewOptions {
  tz: string;
  /** Problems found by the last confirm attempt (limits, incompleteness...). */
  problems?: string[];
}

function originLabel(r: Recipient): string {
  const via = r.via.filter((v) => !r.origins.includes(v));
  return `From ${r.origins.join(', ')}${via.length ? ` (via ${via.join(', ')})` : ''}`;
}

export function reviewCard(state: AppState, a: Audience, opts: ReviewOptions) {
  const card = CardService.newCardBuilder().setHeader(
    CardService.newCardHeader()
      .setTitle('Review recipients')
      .setSubtitle(`${plural(a.recipients.length, 'recipient')} · resolved ${formatTime(a.resolvedAt, opts.tz)}`),
  );

  if (opts.problems?.length) {
    const s = CardService.newCardSection().setHeader('Cannot add recipients yet');
    opts.problems.forEach((p) => s.addWidget(warn(esc(p))));
    card.addSection(s);
  }

  // Summary (REC-001..005, REC-013)
  const counts = excludedByReason(a);
  const summary = CardService.newCardSection().setHeader('Summary');
  summary.addWidget(text(`<b>Groups:</b> ${a.selectedGroups.map(esc).join(', ')}`));
  const lines = [
    `Membership records retrieved: <b>${a.rawCount}</b>`,
    `Duplicates removed: <b>${a.duplicatesRemoved}</b>`,
    `Unique addresses: <b>${a.uniqueCount}</b>`,
    `Excluded: <b>${a.excluded.length}</b>`,
    ...(Object.keys(counts) as ExclusionReason[]).map((r) => `&nbsp;&nbsp;• ${esc(EXCLUSION_LABELS[r])}: ${counts[r]}`),
    `Final recipients: <b>${a.recipients.length}</b> (${a.externalCount} external)`,
  ];
  summary.addWidget(text(lines.join('<br>')));
  card.addSection(summary);

  // Warnings (REC-012, MEM-011, MEM-013)
  const warnings = CardService.newCardSection().setHeader('Warnings');
  let hasWarnings = false;
  if (!a.complete) {
    hasWarnings = true;
    warnings.addWidget(warn('<b>This audience is incomplete.</b> These groups could not be fully resolved:'));
    for (const u of a.unresolved) {
      const via = u.path.length > 1 ? ` (inside ${esc(u.path.slice(0, -1).join(' → '))})` : '';
      warnings.addWidget(text(`• <b>${esc(u.group)}</b>${via}: ${esc(u.reason)}`));
    }
    warnings.addWidget(
      CardService.newSelectionInput()
        .setType(CardService.SelectionInputType.CHECK_BOX)
        .setFieldName('ack')
        .addItem('I understand this audience is incomplete', 'yes', false),
    );
  }
  if (a.invalid.length) {
    hasWarnings = true;
    const list = a.invalid.slice(0, 20).map((i) => `${esc(i.value)} (in ${esc(i.group)})`).join('<br>');
    warnings.addWidget(warn(`${plural(a.invalid.length, 'unusable address', 'unusable addresses')} skipped:<br>${list}`));
  }
  for (const g of a.emptyGroups) {
    hasWarnings = true;
    warnings.addWidget(warn(`${esc(g)} has no members.`));
  }
  if (a.externalCount) {
    hasWarnings = true;
    warnings.addWidget(warn(`${plural(a.externalCount, 'recipient is', 'recipients are')} outside your organization.`));
  }
  if (a.cyclesDetected.length) {
    hasWarnings = true;
    warnings.addWidget(text(`<i>Circular group nesting was found and handled safely: ${esc(a.cyclesDetected[0])}</i>`));
  }
  if (hasWarnings) card.addSection(warnings);

  card.addSection(recipientSection(state, a));
  const excluded = excludedSection(a);
  if (excluded) card.addSection(excluded);

  const isCompose = state.mode === 'compose';
  const primary = isCompose
    ? `Add ${a.recipients.length} to BCC`
    : `Create draft with ${a.recipients.length} in BCC`;
  card.setFixedFooter(
    CardService.newFixedFooter()
      .setPrimaryButton(button(primary, 'onConfirm', { fp: a.fingerprint }, true))
      .setSecondaryButton(button('Back to groups', 'onBackToGroups')),
  );
  return card.build();
}

// Recipient list (REC-006..011)
function recipientSection(state: AppState, a: Audience) {
  const s = CardService.newCardSection().setHeader(`Recipients (${a.recipients.length})`);
  s.addWidget(
    CardService.newTextInput().setFieldName('filter').setTitle('Search recipients or groups').setValue(state.filter),
  );
  s.addWidget(button('Search', 'onFilter'));
  const list = filterRecipients(a.recipients, state.filter);
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, state.page), pages - 1);
  const slice = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  if (!slice.length) s.addWidget(text('<i>No recipients match.</i>'));
  for (const r of slice) {
    const w = CardService.newDecoratedText()
      .setText(esc(r.email))
      .setBottomLabel(esc(originLabel(r)))
      .setWrapText(true)
      .setButton(button('Remove', 'onExclude', { email: r.email }));
    if (r.external) w.setTopLabel('EXTERNAL');
    s.addWidget(w);
  }
  if (list.length > PAGE_SIZE) {
    const from = page * PAGE_SIZE + 1;
    s.addWidget(text(`Showing ${from}–${from + slice.length - 1} of ${list.length}`));
    const nav = CardService.newButtonSet();
    if (page > 0) nav.addButton(button('‹ Previous', 'onPage', { page: String(page - 1) }));
    if (page < pages - 1) nav.addButton(button('Next ›', 'onPage', { page: String(page + 1) }));
    s.addWidget(nav);
  }
  return s;
}

// Excluded recipients, with restore for manual removals only (REC-009, CON-004/005)
function excludedSection(a: Audience) {
  if (!a.excluded.length) return null;
  const s = CardService.newCardSection()
    .setHeader(`Excluded (${a.excluded.length})`)
    .setCollapsible(true)
    .setNumUncollapsibleWidgets(0);
  for (const r of a.excluded.slice(0, MAX_EXCLUDED_SHOWN)) {
    const w = CardService.newDecoratedText()
      .setText(esc(r.email))
      .setBottomLabel(esc(EXCLUSION_LABELS[r.reason]))
      .setWrapText(true);
    if (r.reason === 'manual') w.setButton(button('Restore', 'onRestore', { email: r.email }));
    else if (MANDATORY_REASONS.includes(r.reason)) w.setTopLabel('REQUIRED BY POLICY');
    s.addWidget(w);
  }
  if (a.excluded.length > MAX_EXCLUDED_SHOWN) {
    s.addWidget(text(`<i>…and ${a.excluded.length - MAX_EXCLUDED_SHOWN} more.</i>`));
  }
  return s;
}
