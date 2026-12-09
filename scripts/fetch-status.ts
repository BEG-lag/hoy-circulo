/**
 * Reads the CAMe press archive on gob.mx, finds the latest contingency
 * communiqué and writes public/status.json, the backup the app uses when the
 * live function (src/server/status.ts) does not answer.
 *
 *   node scripts/fetch-status.ts [--out public/status.json]
 *
 * Runs in GitHub Actions (see .github/workflows/deploy.yml). It never fails the
 * build: when the source cannot be read it keeps the previous status, with its
 * old date, so the app knows it is not confirmed but does not lose the
 * restrictions already announced.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DEFAULT_USER_AGENT, fetchContingencyStatus } from '../src/contingency/fetch.ts';
import { emptyStatus, pickFreshest, type ContingencyStatus } from '../src/contingency/status.ts';

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outArg = outIndex >= 0 ? args[outIndex + 1] : undefined;
const OUT = resolve(outArg ?? resolve(import.meta.dirname, '../public/status.json'));

async function previous(): Promise<ContingencyStatus | null> {
  try {
    return pickFreshest([JSON.parse(await readFile(OUT, 'utf8')) as unknown], new Date());
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  let status: ContingencyStatus;
  try {
    status = await fetchContingencyStatus({ userAgent: process.env.STATUS_USER_AGENT ?? DEFAULT_USER_AGENT });
  } catch (error) {
    const message = `fetch-failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
    console.warn(message);
    const kept = await previous();
    if (kept) {
      console.log(`status.json kept as it was (checked ${kept.checkedAt ?? 'never'})`);
      return;
    }
    status = { ...emptyStatus(message), checkedAt: new Date().toISOString() };
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(status, null, 2)}\n`);
  const summary = [
    `state=${status.state}`,
    status.phase ? `phase=${status.phase}` : null,
    status.communique ? `latest="${status.communique.title}" (${status.communique.date})` : null,
    `restrictions=${status.restrictions.length}`,
    status.error ? `error=${status.error}` : null,
  ]
    .filter(Boolean)
    .join(' ');
  console.log(`status.json written: ${summary}`);
}

await main();
