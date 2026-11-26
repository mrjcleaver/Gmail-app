/** Card 1: search for groups and build the selection. */
import type { GroupInfo } from '../core/types';
import type { AppState } from '../gas/state';
import { button, esc, plural, text, warn } from './widgets';

const MAX_RESULTS = 20;

export function groupsCard(state: AppState, matches: GroupInfo[], configProblems: string[]) {
  const card = CardService.newCardBuilder().setHeader(
    CardService.newCardHeader()
      .setTitle('BCC group members')
      .setSubtitle('Recipients are added individually to BCC. Nothing is sent until you press Send.'),
  );

  if (configProblems.length) {
    const s = CardService.newCardSection().setHeader('Configuration problems');
    configProblems.forEach((p) => s.addWidget(warn(esc(p))));
    card.addSection(s);
  }

  const selected = new Set(state.selected.map((g) => g.email));
  const sel = CardService.newCardSection().setHeader(`Selected groups (${state.selected.length})`);
  if (!state.selected.length) sel.addWidget(text('<i>No groups selected yet. Search below and press Add.</i>'));
  for (const g of state.selected) {
    sel.addWidget(
      CardService.newDecoratedText()
        .setText(esc(g.name))
        .setBottomLabel(esc(g.email))
        .setWrapText(true)
        .setButton(button('Remove', 'onRemoveGroup', { email: g.email })),
    );
  }
  if (state.selected.length) {
    sel.addWidget(
      CardService.newButtonSet()
        .addButton(button('Review recipients', 'onResolve', {}, true))
        .addButton(button('Clear', 'onReset')),
    );
  }
  card.addSection(sel);

  const search = CardService.newCardSection().setHeader('Find groups');
  search.addWidget(
    CardService.newTextInput()
      .setFieldName('q')
      .setTitle('Name, email or description')
      .setValue(state.query)
      .setOnChangeAction(CardService.newAction().setFunctionName('onSearchGroups')),
  );
  search.addWidget(button('Search', 'onSearchGroups'));
  if (!matches.length) {
    search.addWidget(text(state.query ? `<i>No groups match “${esc(state.query)}”.</i>` : '<i>No groups found.</i>'));
  }
  for (const g of matches.slice(0, MAX_RESULTS)) {
    const details = [g.email];
    if (g.directMembersCount != null) details.push(plural(g.directMembersCount, 'direct member'));
    const w = CardService.newDecoratedText()
      .setText(esc(g.name))
      .setBottomLabel(esc(details.join(' · ')))
      .setWrapText(true);
    if (g.description) w.setTopLabel(esc(g.description.slice(0, 80)));
    if (selected.has(g.email)) w.setButton(button('Remove', 'onRemoveGroup', { email: g.email }));
    else w.setButton(button('Add', 'onAddGroup', { email: g.email }));
    search.addWidget(w);
  }
  if (matches.length > MAX_RESULTS) {
    search.addWidget(text(`<i>Showing ${MAX_RESULTS} of ${matches.length} groups. Type more to narrow the list.</i>`));
  }
  card.addSection(search);
  return card.build();
}
