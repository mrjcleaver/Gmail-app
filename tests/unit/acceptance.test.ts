/** Acceptance scenarios from Requirements.md §16, run against the pure core. */
import { describe, expect, it } from 'vitest';
import { buildAudience } from '../../src/core/audience';
import { checkApply, planBcc } from '../../src/core/apply';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { resolveMembership } from '../../src/core/resolver';
import type { Policy } from '../../src/core/types';
import { FakeDirectory, ext, group, user, users } from '../fakes/directory';

const SENDER = 'me@org.test';
const NONE = { to: [], cc: [], bcc: [] };

function run(dir: FakeDirectory, selected: string[], policy: Partial<Policy> = {}, manual: string[] = []) {
  const p = { ...DEFAULT_POLICY, ...policy };
  const res = resolveMembership(selected, dir, {
    restrictedGroups: p.restrictedGroups,
    maxDepth: p.maxNestingDepth,
    maxRecords: p.maxMembershipRecords,
  });
  return { audience: buildAudience(res, { policy: p, senderEmail: SENDER, manualExclusions: manual }), policy: p };
}

describe('§16 acceptance criteria', () => {
  it('group with 100 eligible members gives 100 unique BCC recipients', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 100) });
    const { audience, policy } = run(dir, ['a@org.test']);
    expect(audience.recipients).toHaveLength(100);
    expect(checkApply(audience, policy, NONE, false).ok).toBe(true);
    expect(planBcc(NONE, audience.recipients.map((r) => r.email)).bcc).toHaveLength(100);
  });

  it('two groups of 100 with 30 overlapping gives 170 unique recipients', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 100), 'b@org.test': users('u', 100, 70) });
    const { audience } = run(dir, ['a@org.test', 'b@org.test']);
    expect(audience.recipients).toHaveLength(170);
    expect(audience.rawCount).toBe(200);
    expect(audience.duplicatesRemoved).toBe(30);
    const shared = audience.recipients.find((r) => r.email === 'u75@org.test')!;
    expect(shared.origins).toEqual(['a@org.test', 'b@org.test']);
  });

  it('nested group members are included and keep their originating group', () => {
    const dir = new FakeDirectory({
      'top@org.test': [user('x@org.test'), group('mid@org.test')],
      'mid@org.test': [group('leaf@org.test'), user('y@org.test')],
      'leaf@org.test': [user('z@org.test')],
    });
    const { audience } = run(dir, ['top@org.test']);
    expect(audience.recipients.map((r) => r.email)).toEqual(['x@org.test', 'y@org.test', 'z@org.test']);
    const z = audience.recipients.find((r) => r.email === 'z@org.test')!;
    expect(z.origins).toEqual(['top@org.test']);
    expect(z.via).toEqual(['leaf@org.test']);
    expect(audience.complete).toBe(true);
  });

  it('circular group relationships resolve safely, each group listed once', () => {
    const dir = new FakeDirectory({
      'a@org.test': [user('x@org.test'), group('b@org.test')],
      'b@org.test': [user('y@org.test'), group('a@org.test')],
    });
    const { audience } = run(dir, ['a@org.test', 'b@org.test']);
    expect(audience.recipients).toHaveLength(2);
    expect(audience.cyclesDetected.length).toBeGreaterThan(0);
    expect(dir.calls.sort()).toEqual(['a@org.test', 'b@org.test']);
  });

  it('sender is excluded when configured, and kept when not', () => {
    const dir = new FakeDirectory({ 'a@org.test': [user(SENDER), user('x@org.test')] });
    expect(run(dir, ['a@org.test']).audience.recipients.map((r) => r.email)).toEqual(['x@org.test']);
    expect(run(dir, ['a@org.test'], { excludeSender: false }).audience.recipients).toHaveLength(2);
  });

  it('external members are flagged, and blocked when policy forbids them', () => {
    const dir = new FakeDirectory({ 'a@org.test': [user('x@org.test'), ext('friend@gmail.com')] });
    const allowed = run(dir, ['a@org.test']).audience;
    expect(allowed.externalCount).toBe(1);
    const blocked = run(dir, ['a@org.test'], { allowExternal: false }).audience;
    expect(blocked.recipients).toHaveLength(1);
    expect(blocked.excluded[0]).toMatchObject({ email: 'friend@gmail.com', reason: 'external_blocked' });
  });

  it('inaccessible group discloses nothing and is reported unresolved', () => {
    const dir = new FakeDirectory({ 'secret@org.test': new Error('Not Authorized to access this resource/api') });
    const { audience, policy } = run(dir, ['secret@org.test']);
    expect(audience.recipients).toHaveLength(0);
    expect(audience.complete).toBe(false);
    expect(audience.unresolved[0].reason).toMatch(/not permitted/);
    expect(checkApply(audience, policy, NONE, true).ok).toBe(false); // nothing to add
  });

  it('inaccessible nested group makes the audience explicitly incomplete', () => {
    const dir = new FakeDirectory({
      'a@org.test': [user('x@org.test'), group('hidden@org.test')],
      'hidden@org.test': new Error('403 Forbidden'),
    });
    const { audience, policy } = run(dir, ['a@org.test']);
    expect(audience.complete).toBe(false);
    expect(audience.unresolved[0]).toMatchObject({ group: 'hidden@org.test', path: ['a@org.test', 'hidden@org.test'] });
    expect(checkApply(audience, policy, NONE, false).ok).toBe(false);
    expect(checkApply(audience, policy, NONE, true).ok).toBe(true);
  });

  it('removing an individual removes them; restoring brings them back', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 3) });
    const removed = run(dir, ['a@org.test'], {}, ['u1@org.test']).audience;
    expect(removed.recipients.map((r) => r.email)).not.toContain('u1@org.test');
    expect(removed.excluded).toEqual([expect.objectContaining({ email: 'u1@org.test', reason: 'manual' })]);
    const restored = run(dir, ['a@org.test'], {}, []).audience;
    expect(restored.recipients.map((r) => r.email)).toContain('u1@org.test');
  });

  it('a suppressed recipient stays excluded even if not manually removed', () => {
    const dir = new FakeDirectory({ 'a@org.test': [user('x@org.test'), user('stop@org.test'), user('k@kids.test')] });
    const { audience } = run(dir, ['a@org.test'], { suppressionList: ['stop@org.test', '@kids.test'] });
    expect(audience.recipients.map((r) => r.email)).toEqual(['x@org.test']);
    expect(audience.excluded.every((e) => e.reason === 'suppressed')).toBe(true);
  });

  it('exceeding the recipient limit blocks instead of truncating', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 30) });
    const { audience, policy } = run(dir, ['a@org.test'], { maxRecipientsPerMessage: 25 });
    const check = checkApply(audience, policy, NONE, false);
    expect(check.ok).toBe(false);
    expect(check.problems[0]).toMatch(/limit is 25/);
  });

  it('retrying an apply does not duplicate recipients', () => {
    const emails = ['a@org.test', 'b@org.test'];
    const first = planBcc(NONE, emails);
    const second = planBcc({ to: [], cc: [], bcc: first.bcc }, emails);
    expect(second.bcc).toEqual(first.bcc);
    expect(second.added).toHaveLength(0);
  });

  it('membership change before confirmation changes the fingerprint', () => {
    const dir = new FakeDirectory({ 'a@org.test': users('u', 5) });
    const before = run(dir, ['a@org.test']).audience;
    dir.set('a@org.test', users('u', 6));
    const after = run(dir, ['a@org.test']).audience;
    expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(run(dir, ['a@org.test']).audience.fingerprint).toBe(after.fingerprint);
  });

  it('applying to an existing draft keeps existing recipients and skips duplicates', () => {
    const plan = planBcc(
      { to: ['Boss <boss@org.test>'], cc: [], bcc: ['keep@org.test'] },
      ['boss@org.test', 'keep@org.test', 'new@org.test'],
    );
    expect(plan.bcc).toEqual(['keep@org.test', 'new@org.test']);
    expect(plan.alreadyPresent).toBe(2);
  });

  it('handles 5,000+ members across nested groups', () => {
    const groups: Record<string, ReturnType<typeof users>> = { 'all@org.test': [] };
    for (let g = 0; g < 10; g++) {
      groups['all@org.test'].push(group(`team${g}@org.test`));
      groups[`team${g}@org.test`] = users('m', 600, g * 500); // overlapping ranges
    }
    const { audience } = run(new FakeDirectory(groups), ['all@org.test'], { maxRecipientsPerMessage: 10000 });
    expect(audience.rawCount).toBe(6000);
    expect(audience.recipients).toHaveLength(5100);
  });
});
