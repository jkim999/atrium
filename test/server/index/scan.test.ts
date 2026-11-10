import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseTranscriptPath, scanTranscripts } from '../../../server/index/scan';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'atrium-scan-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('parseTranscriptPath', () => {
  it('accepts only <slug>/<uuid>.jsonl', () => {
    expect(parseTranscriptPath(root, join(root, 'slug', `${A}.jsonl`))).toEqual({ id: A, slug: 'slug' });
    expect(parseTranscriptPath(root, join(root, 'slug', 'agent-abc.jsonl'))).toBeNull();
    expect(parseTranscriptPath(root, join(root, 'slug', A, 'subagents', 'agent-x.jsonl'))).toBeNull();
    expect(parseTranscriptPath(root, join(root, `${A}.jsonl`))).toBeNull();
    expect(parseTranscriptPath(root, join(root, 'slug', `${A}.json`))).toBeNull();
  });
});

describe('scanTranscripts', () => {
  it('lists valid transcripts newest first and ignores everything else', async () => {
    mkdirSync(join(root, 's1', A, 'subagents'), { recursive: true });
    mkdirSync(join(root, 's2'));
    writeFileSync(join(root, 's1', `${A}.jsonl`), '');
    writeFileSync(join(root, 's2', `${B}.jsonl`), '');
    writeFileSync(join(root, 's1', A, 'subagents', 'agent-1.jsonl'), '');
    writeFileSync(join(root, 's1', 'agent-zzz.jsonl'), '');
    writeFileSync(join(root, 's1', 'notes.txt'), '');
    utimesSync(join(root, 's1', `${A}.jsonl`), 1000, 1000);
    utimesSync(join(root, 's2', `${B}.jsonl`), 2000, 2000);
    expect((await scanTranscripts(root)).map((f) => f.id)).toEqual([B, A]);
  });

  it('returns nothing for a missing directory', async () => {
    expect(await scanTranscripts(join(root, 'nope'))).toEqual([]);
  });
});
