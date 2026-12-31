/**
 * Getting from `npm start` to the page: open the launch link in the owner's browser, and when
 * the port is taken, tell an Atrium that is already running from something else on that port.
 */
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PROOF_PATH, proofOf } from './http/proof';

export type OpenCommand = { file: string; args: string[] };

/** The command that opens a URL in the default browser, or null where there is none to name. */
export function openCommand(platform: NodeJS.Platform, url: string): OpenCommand | null {
  if (platform === 'darwin') return { file: 'open', args: [url] };
  if (platform === 'win32') return { file: 'cmd', args: ['/c', 'start', '', url] };
  if (platform === 'linux') return { file: 'xdg-open', args: [url] };
  return null;
}

/**
 * Open the browser only for a person who started Atrium by hand: a terminal on stdout, not CI,
 * and the built page (in dev Vite serves it on another port). `ATRIUM_OPEN` decides when set:
 * `0` never, `1` always.
 */
export function shouldOpen(env: NodeJS.ProcessEnv, stdout: { isTTY?: boolean }): boolean {
  if (env.ATRIUM_OPEN === '0') return false;
  if (env.ATRIUM_OPEN === '1') return true;
  if (env.ATRIUM_DEV === '1' || env.CI !== undefined) return false;
  return stdout.isTTY === true;
}

/** Best effort: a browser that does not open costs nothing, the link is printed either way. */
export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const command = openCommand(platform, url);
  if (command === null) return;
  execFile(command.file, command.args, (err) => {
    if (err) console.warn(`atrium: could not open the browser (${err.message}); use the link above.`);
  });
}

const PROBE_TIMEOUT_MS = 1500;
const ProofSchema = z.object({ app: z.literal('atrium'), proof: z.string().regex(/^[0-9a-f]{64}$/) });

function sameProof(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a, 'hex'), Buffer.from(b, 'hex')];
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Is the thing on this port an Atrium serving this home? It is asked to prove it holds this
 * home's token (see `http/proof.ts`); the token itself is never sent, since whatever holds the
 * port may be anything. Redirects are not followed.
 */
export async function alreadyRunning(port: number, token: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const nonce = randomBytes(16).toString('hex');
  try {
    const res = await fetcher(`http://127.0.0.1:${port}${PROOF_PATH}?nonce=${nonce}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.status !== 200) return false;
    const reply = ProofSchema.safeParse(await res.json());
    return reply.success && sameProof(reply.data.proof, proofOf(token, nonce));
  } catch {
    return false;
  }
}
