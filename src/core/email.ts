/** Email address helpers. */

const EMAIL_RE =
  /^[^\s@<>(),;:"[\]\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export function normalizeEmail(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value);
}

export function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? '' : email.slice(at + 1).toLowerCase();
}

/** Extracts the address from forms like `Name <a@b.org>` or `a@b.org`. */
export function extractAddress(value: string): string {
  const m = /<([^>]+)>/.exec(value);
  return normalizeEmail(m ? m[1] : value);
}

/** Splits a header-style list ("a@x, B <b@y>") into normalized addresses. */
export function parseAddressList(values: string[] | string | undefined | null): string[] {
  if (!values) return [];
  const list = Array.isArray(values) ? values : [values];
  const out: string[] = [];
  for (const v of list) {
    for (const part of String(v).split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
      const addr = extractAddress(part);
      if (addr) out.push(addr);
    }
  }
  return out;
}

/** True when `email` matches an entry that is either a full address or "@domain". */
export function matchesAddressOrDomain(email: string, entries: string[]): boolean {
  const e = normalizeEmail(email);
  const d = '@' + domainOf(e);
  return entries.some((raw) => {
    const entry = normalizeEmail(raw);
    return entry === e || (entry.startsWith('@') && entry === d);
  });
}

export function isInternal(email: string, internalDomains: string[]): boolean {
  const d = domainOf(email);
  return internalDomains.some((x) => normalizeEmail(x).replace(/^@/, '') === d);
}
