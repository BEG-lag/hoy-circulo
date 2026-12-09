/**
 * Live contingency status, deployed on Vercel (scripts/build-vercel.ts). Reads
 * the CAMe communiqués when someone opens the app, so the answer does not depend
 * on a schedule. Vercel's CDN keeps each answer for 10 minutes. It receives no
 * plates or car data: the request carries nothing but the URL.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fetchContingencyStatus, type FetchOptions } from '../contingency/fetch.ts';
import type { ContingencyStatus } from '../contingency/status.ts';

/** Answers are also kept in memory, so odd query strings cannot hammer gob.mx. */
const MEMORY_MS = 5 * 60_000;

export type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createHandler(opts: FetchOptions = {}): Handler {
  let memory: { at: number; status: ContingencyStatus } | null = null;
  let pending: Promise<ContingencyStatus> | null = null;

  async function read(): Promise<ContingencyStatus> {
    if (memory && Date.now() - memory.at < MEMORY_MS) return memory.status;
    pending ??= fetchContingencyStatus({ attempts: 2, timeoutMs: 6_000, ...opts }).finally(() => {
      pending = null;
    });
    const status = await pending;
    memory = status.error ? null : { at: Date.now(), status };
    return status;
  }

  return async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      const status = await read();
      // A partial read is retried soon; a complete one lives 10 minutes.
      const seconds = status.error ? 60 : 600;
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.setHeader('Vercel-CDN-Cache-Control', `max-age=${seconds}, stale-while-revalidate=${status.error ? 0 : 300}`);
      res.statusCode = 200;
      res.end(JSON.stringify(status));
    } catch (error) {
      console.error(`CAMe archive could not be read: ${String(error)}`);
      res.setHeader('Cache-Control', 'no-store');
      res.statusCode = 503;
      res.end(JSON.stringify({ error: 'source-unavailable' }));
    }
  };
}

export default createHandler();
