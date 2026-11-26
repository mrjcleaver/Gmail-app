/**
 * Minimal simulation of the Apps Script runtime, enough to execute dist/Code.js in a Node VM.
 * CardService is a recording proxy: every builder call is logged so tests can inspect cards.
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export type Call = { method: string; args: unknown[] };

function recorder(log: Call[]): unknown {
  const make = (): unknown =>
    new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === 'then') return undefined;
        if (prop === Symbol.toPrimitive) return () => '[builder]';
        return new Proxy(function () {}, {
          apply(_t2, _this, args) {
            log.push({ method: String(prop), args });
            return make();
          },
          get(_t2, inner) {
            return `${String(prop)}.${String(inner)}`; // enum values, e.g. TextButtonStyle.FILLED
          },
        });
      },
    });
  return make();
}

export interface FakeGroup {
  email: string;
  name: string;
  members: { email?: string; type: string; status?: string; delivery_settings?: string }[];
}

export interface GasEnv {
  log: Call[];
  drafts: string[];
  console: string[];
  call(fn: string, event?: Record<string, unknown>): unknown;
  texts(): string[];
  groups: Record<string, FakeGroup | Error>;
}

export function loadAddon(opts: { user: string; groups: Record<string, FakeGroup | Error>; policy?: object }): GasEnv {
  const log: Call[] = [];
  const drafts: string[] = [];
  const consoleOut: string[] = [];
  const cache = new Map<string, string>();
  const env: GasEnv = {
    log,
    drafts,
    console: consoleOut,
    groups: opts.groups,
    call: () => undefined,
    texts: () => log.flatMap((c) => c.args.filter((a): a is string => typeof a === 'string')),
  };

  const page = <T>(items: T[], token?: string) => {
    const start = Number(token ?? 0);
    const next = start + 200 < items.length ? String(start + 200) : undefined;
    return { items: items.slice(start, start + 200), next };
  };

  const sandbox: Record<string, unknown> = {
    console: { log: (s: string) => consoleOut.push(s) },
    CardService: recorder(log),
    CacheService: {
      getUserCache: () => ({
        get: (k: string) => cache.get(k) ?? null,
        getAll: (ks: string[]) => Object.fromEntries(ks.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
        putAll: (o: Record<string, string>) => Object.entries(o).forEach(([k, v]) => cache.set(k, v)),
        removeAll: (ks: string[]) => ks.forEach((k) => cache.delete(k)),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => (k === 'POLICY' && opts.policy ? JSON.stringify(opts.policy) : null),
      }),
    },
    Session: { getActiveUser: () => ({ getEmail: () => opts.user }), getScriptTimeZone: () => 'UTC' },
    Utilities: {
      sleep: () => undefined,
      formatDate: (d: Date) => d.toISOString(),
      base64EncodeWebSafe: (s: string) => Buffer.from(s).toString('base64url'),
    },
    AdminDirectory: {
      Groups: {
        list: (q: { pageToken?: string }) => {
          const all = Object.values(env.groups).filter((g): g is FakeGroup => !(g instanceof Error));
          const p = page(all, q.pageToken);
          return {
            groups: p.items.map((g) => ({ email: g.email, name: g.name, directMembersCount: String(g.members.length) })),
            nextPageToken: p.next,
          };
        },
      },
      Members: {
        list: (key: string, q: { pageToken?: string }) => {
          const g = env.groups[key];
          if (!g) throw new Error('Resource Not Found: groupKey');
          if (g instanceof Error) throw g;
          const p = page(g.members, q.pageToken);
          return { members: p.items, nextPageToken: p.next };
        },
      },
    },
    Gmail: {
      Users: {
        Drafts: {
          create: (body: { message: { raw: string } }) => {
            drafts.push(Buffer.from(body.message.raw, 'base64url').toString());
            return { id: `d${drafts.length}`, message: { id: `m${drafts.length}` } };
          },
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync('dist/Code.js', 'utf8'), sandbox);

  env.call = (fn, event = {}) => {
    const f = sandbox[fn];
    if (typeof f !== 'function') throw new Error(`No global function ${fn}`);
    return f(event);
  };
  return env;
}

export function event(opts: {
  params?: Record<string, string>;
  inputs?: Record<string, string>;
  bcc?: string[];
  to?: string[];
}): Record<string, unknown> {
  const formInputs = Object.fromEntries(
    Object.entries(opts.inputs ?? {}).map(([k, v]) => [k, { stringInputs: { value: [v] } }]),
  );
  return {
    commonEventObject: { parameters: opts.params ?? {}, formInputs, timeZone: { id: 'UTC' } },
    gmail: { toRecipients: opts.to ?? [], ccRecipients: [], bccRecipients: opts.bcc ?? [] },
  };
}
