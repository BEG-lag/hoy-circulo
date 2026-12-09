import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchContingencyStatus } from '../src/contingency/fetch.ts';
import { parseStatus, pickFreshest } from '../src/contingency/status.ts';
import { createHandler } from '../src/server/status.ts';

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, 'fixtures', name), 'utf8');
const ARCHIVE = fixture('came-archivo-2026-11-17.js');
const now = () => new Date('2026-11-17T19:00:00Z');

/** A fetch that answers from memory and counts the calls. */
function fakeFetch(answer: (url: string) => Response) {
  return vi.fn<typeof fetch>((input) => Promise.resolve(answer(input instanceof Request ? input.url : input.toString())));
}

const ok = () => fakeFetch(() => new Response(ARCHIVE));
const down = () => fakeFetch(() => new Response('', { status: 503 }));

describe('reading the CAMe archive', () => {
  it('builds the status', async () => {
    const status = await fetchContingencyStatus({ fetch: ok(), now });
    expect(status).toMatchObject({ state: 'none', error: null, communique: { kind: 'suspende' } });
  });

  it('retries, then throws when the archive cannot be read', async () => {
    const fetch = down();
    await expect(fetchContingencyStatus({ fetch, now, attempts: 2 })).rejects.toThrow('HTTP 503');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('flags a communiqué that could not be read instead of failing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = '$("#prensa").append("<time datetime=\\"2026-12-08 15:00:00\\">x</time><h2>SE ACTIVA CONTINGENCIA AMBIENTAL</h2><a href=\\"/comisionambiental/prensa/x\\">y</a>");';
    const fetch = fakeFetch((url) => (url.includes('/archivo/') ? new Response(run) : new Response('', { status: 500 })));
    const status = await fetchContingencyStatus({ fetch, now: () => new Date('2026-12-08T22:00:00Z'), attempts: 1 });
    expect(status).toMatchObject({ state: 'active', error: 'communique-not-fetched', restrictions: [] });
    vi.restoreAllMocks();
  });
});

describe('live function', () => {
  let server: Server | null = null;
  afterEach(() => {
    server?.close();
    server = null;
    vi.restoreAllMocks();
  });

  async function start(fetchImpl: typeof fetch): Promise<string> {
    const handler = createHandler({ fetch: fetchImpl, now, attempts: 1 });
    const s = createServer((req, res) => void handler(req, res));
    server = s;
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}/status.json`;
  }

  it('answers a valid status that any site can read, cached 10 minutes', async () => {
    const res = await fetch(await start(ok()));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('vercel-cdn-cache-control')).toContain('max-age=600');
    expect(parseStatus(await res.json())?.state).toBe('none');
  });

  it('does not ask gob.mx again for every request', async () => {
    const source = ok();
    const url = await start(source);
    await Promise.all([fetch(url), fetch(`${url}?a=1`)]);
    await fetch(`${url}?a=2`);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('says so, uncached, when gob.mx is down, so the app uses the backup', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await fetch(await start(down()));
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(parseStatus(await res.json())).toBeNull();
  });

  it('only accepts reads', async () => {
    expect((await fetch(await start(ok()), { method: 'POST' })).status).toBe(405);
  });
});

describe('choosing between live, backup and saved', () => {
  const at = (checkedAt: string | null, extra: object = {}) => ({ schema: 1, checkedAt, state: 'none', restrictions: [], error: null, ...extra });

  it('takes the most recently checked', () => {
    const pick = pickFreshest([at('2026-11-17T18:00:00Z'), at('2026-11-17T18:50:00Z'), null], now());
    expect(pick?.checkedAt).toBe('2026-11-17T18:50:00Z');
  });

  it('ignores failed reads, invalid data and dates in the future', () => {
    const good = at('2026-11-17T10:00:00Z', { state: 'active' });
    const failed = at('2026-11-17T18:59:00Z', { state: 'unknown', error: 'fetch-failed: HTTP 503' });
    expect(pickFreshest([failed, good, at('2026-11-18T18:00:00Z'), at(null), 'x'], now())?.state).toBe('active');
    expect(pickFreshest([failed, undefined], now())).toBeNull();
  });
});
