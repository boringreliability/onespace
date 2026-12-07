/**
 * v5 sub-plan 1, Task 9 (phase A) — asking for the pointer lock without noise
 * (DESIGN-1 §5.9 item 3: the resources screen re-locks on close, as the pause
 * sheet does on RESUME).
 *
 * Assumed surface, for the owner's approval (plan 1, Task 9 Interfaces):
 *
 *   // src/ui/pointerLock.ts
 *   export function requestPointerLockQuietly(el: { requestPointerLock?: () => unknown } | null): void;
 *
 * — what `Pause.requestLock` does today: ask once; a rejected promise (Chrome
 * refuses a re-lock for about a second after an Esc release) and a throw
 * (older engines) are swallowed; null or no method does nothing. Pause calls
 * it; registry.ts hands Resources the canvas (`ResourcesOptions.canvas`).
 *
 * The module does not exist yet: it is loaded by a path the type checker does
 * not follow, and every test first asserts the export it needs.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

type Lockable = { requestPointerLock?: () => unknown } | null;
interface Mod {
  requestPointerLockQuietly?: (el: Lockable) => void;
}

const MODULE = './pointerLock';
let mod: Mod = {};

beforeAll(async () => {
  mod = (await import(/* @vite-ignore */ MODULE).catch(() => ({}))) as Mod;
});

function quietly(el: Lockable): void {
  expect(typeof mod.requestPointerLockQuietly, 'src/ui/pointerLock.ts must export requestPointerLockQuietly').toBe('function');
  mod.requestPointerLockQuietly!(el);
}

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/**
 * Run `fn`, let the event loop turn a few times, and return every unhandled
 * rejection seen meanwhile. The runner's own listeners are set aside for the
 * duration, so a rejection fails this test (by its assertion), not the run.
 */
async function unhandledDuring(fn: () => void): Promise<unknown[]> {
  const seen: unknown[] = [];
  const saved = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  const on = (reason: unknown): void => void seen.push(reason);
  process.on('unhandledRejection', on);
  try {
    fn();
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  } finally {
    process.off('unhandledRejection', on);
    for (const l of saved) process.on('unhandledRejection', l as (...a: unknown[]) => void);
  }
  return seen;
}

describe('requestPointerLockQuietly (plan 1, Task 9)', () => {
  it('Given an element, When requestPointerLockQuietly(el), Then requestPointerLock is called exactly once, on that element', () => {
    const calls: unknown[] = [];
    const el = {
      requestPointerLock(this: unknown) {
        calls.push(this);
        return Promise.resolve();
      },
    };
    quietly(el);
    expect(calls).toEqual([el]);
  });

  it('Given requestPointerLock returns a rejected promise (Chrome right after an Esc release), Then nothing throws and no rejection goes unhandled', async () => {
    expect(typeof mod.requestPointerLockQuietly, 'src/ui/pointerLock.ts must export requestPointerLockQuietly').toBe('function');
    let calls = 0;
    const el = {
      requestPointerLock: () => {
        calls++;
        return Promise.reject(new Error('NotAllowedError (test)'));
      },
    };
    const seen = await unhandledDuring(() => expect(() => quietly(el)).not.toThrow());
    expect(calls).toBe(1);
    expect(seen).toEqual([]);
  });

  it('Given requestPointerLock throws (older engines), Then the throw is swallowed', () => {
    let calls = 0;
    const el = {
      requestPointerLock: () => {
        calls++;
        throw new Error('not supported (test)');
      },
    };
    expect(() => quietly(el)).not.toThrow();
    expect(calls).toBe(1);
  });

  it('Given requestPointerLock returns undefined (older engines), Then nothing throws', () => {
    expect(() => quietly({ requestPointerLock: () => undefined })).not.toThrow();
  });

  it('Given null, or an element without requestPointerLock, Then nothing happens and nothing throws', () => {
    expect(() => quietly(null)).not.toThrow();
    expect(() => quietly({})).not.toThrow();
  });

  it('Given the harness, When a rejection really goes unhandled, Then unhandledDuring sees it (the check above can fail)', async () => {
    const seen = await unhandledDuring(() => void Promise.reject(new Error('unhandled (test)')));
    expect(seen).toHaveLength(1);
  });
});

describe('Pause and the registry use it (source, plan 1, Task 9)', () => {
  it("Given Pause.ts, Then it imports requestPointerLockQuietly from the pointerLock module and calls it — it asks the canvas through nothing else", () => {
    const src = read('./Pause.ts');
    expect(src).toMatch(/import\s*\{[^}]*\brequestPointerLockQuietly\b[^}]*\}\s*from\s*'(?:\.\/pointerLock|@\/ui\/pointerLock)'/);
    expect(src).toMatch(/\brequestPointerLockQuietly\(/);
    expect(src).not.toMatch(/\.requestPointerLock\(/);
  });

  it('Given registry.ts, Then new Resources({ … }) is handed the canvas', () => {
    const src = read('../game/registry.ts');
    const at = src.indexOf('new Resources(');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(src.slice(at, src.indexOf('engine.add', at))).toMatch(/\bcanvas\b/);
  });
});
