/** Small CardService helpers shared by all cards. */

export function esc(s: string | number | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function action(fn: string, params: Record<string, string> = {}): GoogleAppsScript.Card_Service.Action {
  return CardService.newAction().setFunctionName(fn).setParameters(params);
}

export function button(text: string, fn: string, params: Record<string, string> = {}, filled = false) {
  const b = CardService.newTextButton().setText(text).setOnClickAction(action(fn, params));
  if (filled) b.setTextButtonStyle(CardService.TextButtonStyle.FILLED);
  return b;
}

export function text(html: string): GoogleAppsScript.Card_Service.TextParagraph {
  return CardService.newTextParagraph().setText(html);
}

export function warn(html: string): GoogleAppsScript.Card_Service.TextParagraph {
  return text(`<font color="#b3261e">⚠ ${html}</font>`);
}

export function plural(n: number, one: string, many = one + 's'): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

export function formatTime(iso: string, tz: string): string {
  try {
    return Utilities.formatDate(new Date(iso), tz, 'MMM d, yyyy h:mm:ss a z');
  } catch {
    return iso;
  }
}

export function notify(message: string, card?: GoogleAppsScript.Card_Service.Card) {
  const b = CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(message));
  if (card) b.setNavigation(CardService.newNavigation().updateCard(card));
  return b.build();
}

export function show(card: GoogleAppsScript.Card_Service.Card) {
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(card)).build();
}

export function messageCard(title: string, html: string, back?: { label: string; fn: string }) {
  const section = CardService.newCardSection().addWidget(text(html));
  if (back) section.addWidget(button(back.label, back.fn));
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle(title)).addSection(section).build();
}
