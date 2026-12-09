/**
 * Fetches the CAMe press archive and the communiqués it needs, and builds the
 * status. Shared by the scheduled script (scripts/fetch-status.ts) and by the
 * live function (src/server/status.ts). Runs in Node; no DOM APIs.
 */
import { buildStatus, communiquesToFetch, parseArchive } from './parse.ts';
import { CAME_ARCHIVE_URL, type ContingencyStatus } from './status.ts';

export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; contingency-status-bot/1.0)';

export interface FetchOptions {
  readonly now?: () => Date;
  readonly fetch?: typeof fetch;
  readonly attempts?: number;
  readonly timeoutMs?: number;
  readonly userAgent?: string;
}

async function get(url: string, opts: FetchOptions): Promise<string> {
  const { attempts = 3, timeoutMs = 20_000, userAgent = DEFAULT_USER_AGENT } = opts;
  const doFetch = opts.fetch ?? fetch;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await doFetch(url, {
        headers: { 'User-Agent': userAgent, Accept: 'text/html,application/javascript,*/*' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.text();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Throws when the archive itself cannot be read; a missing communiqué is flagged in `error`. */
export async function fetchContingencyStatus(opts: FetchOptions = {}): Promise<ContingencyStatus> {
  const items = parseArchive(await get(`${CAME_ARCHIVE_URL}?idiom=es`, opts));
  const pages = new Map<string, string>();
  await Promise.all(
    communiquesToFetch(items).map(async (url) => {
      try {
        pages.set(url, await get(`${url}?idiom=es`, opts));
      } catch (error) {
        console.warn(`Could not read ${url}: ${String(error)}`);
      }
    }),
  );
  return buildStatus(items, pages, opts.now?.() ?? new Date());
}
