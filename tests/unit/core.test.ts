import { describe, expect, it } from 'vitest';
import { buildAudience, filterRecipients, fingerprint } from '../../src/core/audience';
import { isValidEmail, parseAddressList } from '../../src/core/email';
import { DEFAULT_POLICY, isAuthorizedUser, parsePolicy } from '../../src/core/policy';
import { ResolutionTooLargeError, resolveMembership } from '../../src/core/resolver';
import { FakeDirectory, group, user, users } from '../fakes/directory';

const opts = { restrictedGroups: [], maxDepth: 10, maxRecords: 1000 };
const ctx = { policy: DEFAULT_POLICY, senderEmail: 'me@org.test', manualExclusions: [] };

describe('email helpers', () => {
  it('validates and parses addresses', () => {
    expect(isValidEmail('a.b+c@x.org')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('a@b')).toBe(false);
    expect(parseAddressList(['"Doe, Jane" <JANE@x.org>, b@y.org', 'c@z.org'])).toEqual([
      'jane@x.org',
      'b@y.org',
      'c@z.org',
    ]);
  });
});

describe('resolver', () => {
  it('reports invalid addresses instead of dropping them silently', () => {
    const dir = new FakeDirectory({ 'a@org.test': [user('ok@org.test'), user('broken'), { type: 'USER' }] });
    const a = buildAudience(resolveMembership(['a@org.test'], dir, opts), ctx);
    expect(a.recipients).toHaveLength(1);
    expect(a.invalid.map((i) => i.value)).toEqual(['broken', '(no address)']);
  });

  it('reports empty groups and missing groups', () => {
    const dir = new FakeDirectory({ 'empty@org.test': [] });
    const r = resolveMembership(['empty@org.test', 'gone@org.test'], dir, opts);
    expect(r.emptyGroups).toEqual(['empty@org.test']);
    expect(r.unresolved[0]).toMatchObject({ group: 'gone@org.test', reason: 'Group not found.' });
  });

  it('does not expand restricted groups, even when nested', () => {
    const dir = new FakeDirectory({
      'a@org.test': [group('sensitive@org.test')],
      'sensitive@org.test': [user('kid@org.test')],
    });
    const r = resolveMembership(['a@org.test'], dir, { ...opts, restrictedGroups: ['sensitive@org.test'] });
    expect(r.records).toHaveLength(0);
    expect(dir.calls).toEqual(['a@org.test']);
    expect(r.unresolved[0].reason).toMatch(/restricted/);
  });

  it('marks "all users in organization" members as unresolved', () => {
    const dir = new FakeDirectory({ 'a@org.test': [{ type: 'CUSTOMER' }] });
    expect(resolveMembership(['a@org.test'], dir, opts).unresolved).toHaveLength(1);
  });

  it('stops at the nesting depth limit and says so', () => {
    const dir = new FakeDirectory({
      'g0@org.test': [group('g1@org.test')],
      'g1@org.test': [group('g2@org.test')],
      'g2@org.test': [user('deep@org.test')],
    });
    const r = resolveMembership(['g0@org.test'], dir, { ...opts, maxDepth: 2 });
    expect(r.records).toHaveLength(0);
    expect(r.unresolved[0].group).toBe('g2@org.test');
  });

  it('refuses rather than truncates when the record limit is exceeded', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 20) });
    expect(() => resolveMembership(['a@org.test'], dir, { ...opts, maxRecords: 10 })).toThrow(
      ResolutionTooLargeError,
    );
  });
});

describe('audience', () => {
  it('excludes suspended accounts and people with delivery off everywhere', () => {
    const dir = new FakeDirectory({
      'a@org.test': [
        user('susp@org.test', { status: 'SUSPENDED' }),
        user('quiet@org.test', { deliverySettings: 'NONE' }),
        user('half@org.test', { deliverySettings: 'NONE' }),
      ],
      'b@org.test': [user('half@org.test', { deliverySettings: 'DIGEST' })],
    });
    const a = buildAudience(resolveMembership(['a@org.test', 'b@org.test'], dir, opts), ctx);
    expect(a.recipients.map((r) => r.email)).toEqual(['half@org.test']);
    expect(a.excluded.map((e) => [e.email, e.reason])).toEqual([
      ['quiet@org.test', 'delivery_off'],
      ['susp@org.test', 'inactive'],
    ]);
    const inc = buildAudience(resolveMembership(['a@org.test'], dir, opts), {
      ...ctx,
      policy: { ...DEFAULT_POLICY, excludeDeliveryOff: false },
    });
    expect(inc.recipients.map((r) => r.email)).toEqual(['half@org.test', 'quiet@org.test']);
  });

  it('fingerprint ignores order and filter matches email or group', () => {
    expect(fingerprint(['b', 'a'])).toBe(fingerprint(['a', 'b']));
    const list = [
      { email: 'ann@x.org', origins: ['team@x.org'], via: ['team@x.org'], external: false },
      { email: 'bob@y.org', origins: ['board@x.org'], via: ['board@x.org'], external: true },
    ];
    expect(filterRecipients(list, 'BOARD')).toHaveLength(1);
    expect(filterRecipients(list, '')).toHaveLength(2);
  });
});

describe('policy parsing', () => {
  it('uses defaults for missing or invalid config and reports problems', () => {
    expect(parsePolicy(undefined).problems).toEqual([]);
    expect(parsePolicy('{bad').problems[0]).toMatch(/not valid JSON/);
    const p = parsePolicy(
      JSON.stringify({
        allowExternal: 'no',
        maxRecipientsPerMessage: 100,
        suppressionList: ['X@Org.test', '@kids.test', 'junk'],
        internalDomains: ['@Org.test'],
        colour: 'blue',
      }),
    );
    expect(p.policy.allowExternal).toBe(true);
    expect(p.policy.maxRecipientsPerMessage).toBe(100);
    expect(p.policy.suppressionList).toEqual(['x@org.test', '@kids.test']);
    expect(p.policy.internalDomains).toEqual(['org.test']);
    expect(p.problems).toHaveLength(3);
  });

  it('authorizes by address or domain', () => {
    const policy = { ...DEFAULT_POLICY, authorizedUsers: ['@org.test', 'guest@else.test'] };
    expect(isAuthorizedUser('a@org.test', policy)).toBe(true);
    expect(isAuthorizedUser('guest@else.test', policy)).toBe(true);
    expect(isAuthorizedUser('x@else.test', policy)).toBe(false);
    expect(isAuthorizedUser('anyone@x.org', DEFAULT_POLICY)).toBe(true);
  });
});
