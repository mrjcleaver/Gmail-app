/** End-to-end run of the built add-on (dist/Code.js) in a simulated Apps Script runtime. */
import { execSync } from 'node:child_process';
import { beforeAll, describe, expect, it } from 'vitest';
import { type FakeGroup, event, loadAddon } from '../fakes/gas';

beforeAll(() => {
  execSync('node scripts/build.mjs', { stdio: 'pipe' });
});

const u = (email: string, extra = {}) => ({ email, type: 'USER', status: 'ACTIVE', delivery_settings: 'ALL_MAIL', ...extra });
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => u(`${prefix}${i}@org.test`));

function fixture(): Record<string, FakeGroup | Error> {
  return {
    'volunteers@org.test': {
      email: 'volunteers@org.test',
      name: 'Volunteers',
      members: [u('me@org.test'), u('ann@org.test'), u('bob@org.test'), { email: 'mentors@org.test', type: 'GROUP' }],
    },
    'mentors@org.test': {
      email: 'mentors@org.test',
      name: 'Mentors',
      members: [u('bob@org.test'), u('cat@org.test'), { email: 'pal@gmail.com', type: 'EXTERNAL' }],
    },
    'big@org.test': { email: 'big@org.test', name: 'Big list', members: many('m', 450) },
  };
}

function bccWritten(env: ReturnType<typeof loadAddon>): string[] | undefined {
  const call = env.log.filter((c) => c.method === 'addUpdateBccRecipients').pop();
  return call?.args[0] as string[] | undefined;
}

describe('add-on flow in compose', () => {
  it('search → add → review → remove → confirm writes BCC, keeping existing BCC', () => {
    const env = loadAddon({ user: 'me@org.test', groups: fixture() });
    env.call('onCompose', event({}));
    expect(env.texts()).toContain('BCC group members');

    env.call('onSearchGroups', event({ inputs: { q: 'volun' } }));
    env.call('onAddGroup', event({ params: { email: 'volunteers@org.test' } }));
    env.call('onResolve', event({}));
    expect(env.texts()).toContain('Add 4 to BCC'); // ann, bob, cat, pal (me excluded, bob deduped)

    env.call('onExclude', event({ params: { email: 'cat@org.test' } }));
    const confirm = env.log.filter((c) => c.method === 'setParameters' && (c.args[0] as { fp?: string }).fp).pop()!;
    const fp = (confirm.args[0] as { fp: string }).fp;
    expect(env.texts()).toContain('Add 3 to BCC');

    env.call('onConfirm', event({ params: { fp }, bcc: ['keep@org.test'], to: ['ann@org.test'] }));
    expect(bccWritten(env)).toEqual(['keep@org.test', 'bob@org.test', 'pal@gmail.com']);
    const audit = env.console.map((s) => JSON.parse(s));
    expect(audit.map((a) => a.event)).toContain('recipients_applied');
    expect(env.console.join()).not.toContain('pal@gmail.com'); // no recipient addresses in logs
    expect(env.texts()).not.toContain('Something went wrong');
  });

  it('asks for reconfirmation when membership changes before confirm', () => {
    const groups = fixture();
    const env = loadAddon({ user: 'me@org.test', groups });
    env.call('onCompose', event({}));
    env.call('onAddGroup', event({ params: { email: 'mentors@org.test' } }));
    env.call('onResolve', event({}));
    const fp = (env.log.filter((c) => c.method === 'setParameters' && (c.args[0] as { fp?: string }).fp).pop()!
      .args[0] as { fp: string }).fp;
    (groups['mentors@org.test'] as FakeGroup).members.push(u('new@org.test'));
    env.call('onConfirm', event({ params: { fp } }));
    expect(bccWritten(env)).toBeUndefined();
    expect(env.texts().some((t) => t.includes('membership changed'))).toBe(true);
  });

  it('blocks an incomplete audience until acknowledged, and over-limit audiences entirely', () => {
    const groups = fixture();
    groups['secret@org.test'] = new Error('Not Authorized to access this resource/api');
    (groups['mentors@org.test'] as FakeGroup).members.push({ email: 'secret@org.test', type: 'GROUP' });
    const env = loadAddon({ user: 'me@org.test', groups, policy: { maxRecipientsPerMessage: 400 } });
    env.call('onCompose', event({}));
    env.call('onAddGroup', event({ params: { email: 'mentors@org.test' } }));
    env.call('onResolve', event({}));
    const fpOf = () =>
      (env.log.filter((c) => c.method === 'setParameters' && (c.args[0] as { fp?: string }).fp).pop()!.args[0] as {
        fp: string;
      }).fp;
    env.call('onConfirm', event({ params: { fp: fpOf() } }));
    expect(bccWritten(env)).toBeUndefined();
    env.call('onConfirm', event({ params: { fp: fpOf() }, inputs: { ack: 'yes' } }));
    expect(bccWritten(env)).toEqual(['bob@org.test', 'cat@org.test', 'pal@gmail.com']);

    env.call('onReset', event({}));
    env.call('onAddGroup', event({ params: { email: 'big@org.test' } }));
    env.call('onResolve', event({}));
    const before = env.log.filter((c) => c.method === 'addUpdateBccRecipients').length;
    env.call('onConfirm', event({ params: { fp: fpOf() } }));
    expect(env.log.filter((c) => c.method === 'addUpdateBccRecipients').length).toBe(before);
    expect(env.texts().some((t) => t.includes('limit is 400'))).toBe(true);
  });
});

describe('add-on flow from the Gmail home screen', () => {
  it('creates one draft with BCC, and does not duplicate it on retry', () => {
    const env = loadAddon({ user: 'me@org.test', groups: fixture() });
    env.call('onHomepage', event({}));
    env.call('onAddGroup', event({ params: { email: 'big@org.test' } }));
    env.call('onResolve', event({}));
    const fp = (env.log.filter((c) => c.method === 'setParameters' && (c.args[0] as { fp?: string }).fp).pop()!
      .args[0] as { fp: string }).fp;
    env.call('onConfirm', event({ params: { fp } }));
    env.call('onConfirm', event({ params: { fp } }));
    expect(env.drafts).toHaveLength(1);
    expect(env.drafts[0]).toMatch(/^Bcc: m0@org\.test,\r\n m100@org\.test,\r\n m101@org\.test/);
    expect(env.drafts[0].match(/@org\.test/g)).toHaveLength(450);
  });
});

describe('access control', () => {
  it('refuses unauthorized users and hides restricted groups', () => {
    const denied = loadAddon({ user: 'x@else.test', groups: fixture(), policy: { authorizedUsers: ['@org.test'] } });
    denied.call('onCompose', event({}));
    expect(denied.texts().some((t) => t.includes('not authorized'))).toBe(true);

    const env = loadAddon({ user: 'me@org.test', groups: fixture(), policy: { restrictedGroups: ['mentors@org.test'] } });
    env.call('onCompose', event({}));
    expect(env.texts()).not.toContain('Mentors');
    env.call('onAddGroup', event({ params: { email: 'mentors@org.test' } }));
    expect(env.texts()).toContain('That group is not available.');
  });
});
