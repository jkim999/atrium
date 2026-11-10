/**
 * Temp Claude/Atrium homes and the standard set of synthetic sessions.
 *
 * standardHome(claudeHome) writes these sessions (ids fixed, see STANDARD_IDS).
 * Counts are exact; later tests assert against them. "H" = human turns (`.human()`).
 *
 * name         cwd          branch   entry    H  tool calls, in order                          edited paths
 * -----------  -----------  -------  -------  -  --------------------------------------------  ------------------------------
 * plain        /work/alpha  main     cli      3  T1 Edit, Edit, Bash("npm test")               src/app.ts x2, src/util.ts x1
 *                                                T2 Read(src/app.ts), Read(src/util.ts), Grep
 *                                                T3 Edit
 *              totals: 3 edits, 2 reads, 1 command, 1 search; all answered, no errors; aiTitle "Tidy the app module"
 * interrupted  /work/alpha  main     cli      2  T1 Read(src/app.ts) answered                  none
 *                                                T2 Bash("sleep 600") unanswered, then the interrupt marker (last entry)
 * command      /work/alpha  main     cli      2  none                                          none
 *              stations: prompt, command("/help"), prompt (the command output starts no station)
 * compacted    /work/alpha  main     cli      4  T1 Edit(src/a.ts)   T4 Edit(src/b.ts)         src/a.ts, src/b.ts
 *              T1, T2, compact boundary + summary, T3, T4; aiTitle "Compaction demo"
 * apiError     /work/beta   feat/x   cli      2  none                                          none
 *              last entry is an assistant API error (error "rate_limit")
 * rewound      /work/alpha  main     cli      3  none                                          none
 *              uuids = all 3 human uuids in emission order; uuids[1] is the abandoned prompt; uuids[2] is its sibling
 *              (same parentUuid: the first reply). Active chain humans: [uuids[0], uuids[2]]
 * asking       /work/beta   feat/x   cli      1  AskUserQuestion unanswered (last entry)       none
 *              one question ("Which database should it use?"), options SQLite and Postgres
 * recap        /work/gamma  main     cli      2  none                                          none
 *              awaySummary is the last entry; customTitle "Recap demo"
 * programmatic /work/gamma  main     sdk-cli  1  none                                          none
 *              the prompt has the SDK shape (`.sdkPrompt`: no origin, promptSource 'sdk')
 * truncated    /work/gamma  main     cli      2  none                                          none
 *              4 entries written, last line cut in half with no newline: reader sees 3 entries, 0 unreadable
 * sidechain    /work/gamma  main     cli      1  Agent (answered), TodoWrite (answered, 3 todos) none
 *              plus 3 sidechain entries (say, Read call, Read result) that are not on the active chain
 *
 * plain (turn 1) and compacted (turn 2) have one `attachment` entry between the human entry and the reply,
 * inside the parent chain (uuid-bearing, ignored type); they shift later uuids/timestamps by one entry.
 *
 * Registry entries are not part of standardHome; use writeRegistryEntry.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TranscriptBuilder, transcript } from './builder';

export type Homes = { claudeHome: string; atriumHome: string; cleanup: () => void };

export function makeHomes(): Homes {
  const root = mkdtempSync(join(tmpdir(), 'atrium-test-'));
  const claudeHome = join(root, 'claude');
  const atriumHome = join(root, 'atrium');
  mkdirSync(claudeHome, { recursive: true });
  mkdirSync(atriumHome, { recursive: true });
  return { claudeHome, atriumHome, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export const STANDARD_IDS = {
  plain: '11111111-1111-4111-8111-111111111111',
  interrupted: '22222222-2222-4222-8222-222222222222',
  command: '33333333-3333-4333-8333-333333333333',
  compacted: '44444444-4444-4444-8444-444444444444',
  apiError: '55555555-5555-4555-8555-555555555555',
  rewound: '66666666-6666-4666-8666-666666666666',
  asking: '77777777-7777-4777-8777-777777777777',
  recap: '88888888-8888-4888-8888-888888888888',
  programmatic: '99999999-9999-4999-8999-999999999999',
  truncated: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  sidechain: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
} as const;

export type StandardName = keyof typeof STANDARD_IDS;

const edit = (b: TranscriptBuilder, file: string): TranscriptBuilder =>
  b.tool('Edit', { file_path: file, old_string: 'before', new_string: 'after' }, `Updated ${file}`);

function plain(): TranscriptBuilder {
  const b = transcript({ cwd: '/work/alpha' }).aiTitle('Tidy the app module');
  b.human('Rename the handler in the app module and run the tests').attachment().say('Renaming it now.');
  edit(b, 'src/app.ts');
  edit(b, 'src/app.ts');
  b.tool('Bash', { command: 'npm test', description: 'Run tests' }, '12 passed').say('Renamed and tests pass.');
  b.human('Where else is the handler used?').say('Let me look.');
  b.tool('Read', { file_path: 'src/app.ts' }, 'export const handler = 1;');
  b.tool('Read', { file_path: 'src/util.ts' }, 'export const util = 2;');
  b.tool('Grep', { pattern: 'handler' }, 'src/app.ts:1').say('Only the app module uses it.');
  b.human('Update the util to match').say('On it.');
  edit(b, 'src/util.ts');
  return b.say('Util updated.');
}

function interrupted(): TranscriptBuilder {
  const b = transcript({ cwd: '/work/alpha' });
  b.human('Read the app module').say('Reading.');
  b.tool('Read', { file_path: 'src/app.ts' }, 'export const handler = 1;').say('Done reading.');
  b.human('Now run the slow job').say('Starting it.');
  return b.tool('Bash', { command: 'sleep 600' }).interrupt();
}

function command(): TranscriptBuilder {
  return transcript({ cwd: '/work/alpha' })
    .human('Hello there')
    .say('Hi.')
    .command('help', '', 'Available commands: synthetic')
    .human('Carry on')
    .say('Carrying on.');
}

function compacted(): TranscriptBuilder {
  const b = transcript({ cwd: '/work/alpha' }).aiTitle('Compaction demo');
  b.human('Start the first change').say('Working.');
  edit(b, 'src/a.ts');
  b.say('First change done.');
  b.human('Second request').attachment().say('Second done.');
  b.compact('Synthetic summary of the earlier conversation.');
  b.human('Third request').say('Third done.');
  b.human('Fourth request').say('Working.');
  edit(b, 'src/b.ts');
  return b.say('Fourth done.');
}

const apiError = (): TranscriptBuilder =>
  transcript({ cwd: '/work/beta', branch: 'feat/x' })
    .human('First question')
    .say('First answer.')
    .human('Second question')
    .apiError('rate_limit');

function rewound(): TranscriptBuilder {
  const b = transcript({ cwd: '/work/alpha' });
  b.human('First prompt').say('First reply.');
  b.human('Prompt that will be abandoned').say('Reply on the abandoned branch.');
  b.rewindTo(1);
  return b.human('Replacement prompt').say('Reply on the new branch.');
}

const asking = (): TranscriptBuilder =>
  transcript({ cwd: '/work/beta', branch: 'feat/x' })
    .human('Set up storage')
    .say('I need a decision first.')
    .tool('AskUserQuestion', {
      questions: [
        {
          question: 'Which database should it use?',
          header: 'Database',
          multiSelect: false,
          options: [
            { label: 'SQLite', description: 'Single file' },
            { label: 'Postgres', description: 'Server' },
          ],
        },
      ],
    });

const recap = (): TranscriptBuilder =>
  transcript({ cwd: '/work/gamma' })
    .customTitle('Recap demo')
    .human('Draft the outline')
    .say('Outline drafted.')
    .human('Expand section one')
    .say('Expanded.')
    .awaySummary('While you were away the outline was drafted and section one expanded.');

const programmatic = (): TranscriptBuilder =>
  transcript({ cwd: '/work/gamma', entrypoint: 'sdk-cli' }).sdkPrompt('Run the batch job').say('Batch complete.');

const truncated = (): TranscriptBuilder =>
  transcript({ cwd: '/work/gamma' })
    .human('First prompt')
    .say('First reply.')
    .human('Second prompt')
    .say('Second reply that is cut off mid-line.');

function sidechain(): TranscriptBuilder {
  const b = transcript({ cwd: '/work/gamma' });
  b.human('Investigate with a helper').say('Delegating.');
  b.sidechain((s) => {
    s.say('Helper is searching.').tool('Read', { file_path: 'src/helper.ts' }, 'helper source');
  });
  b.tool('Agent', { description: 'Investigate', prompt: 'Look around' }, 'Helper finished.');
  b.tool(
    'TodoWrite',
    {
      todos: [
        { content: 'Write tests', status: 'completed', activeForm: 'Writing tests' },
        { content: 'Implement', status: 'in_progress', activeForm: 'Implementing' },
        { content: 'Review', status: 'pending', activeForm: 'Reviewing' },
      ],
    },
    'Todos updated',
  );
  return b.say('Investigation complete.');
}

/** Write the standard sessions under `claudeHome`; returns name -> sessionId. */
export function standardHome(claudeHome: string): Record<StandardName, string> {
  const builders: Record<StandardName, TranscriptBuilder> = {
    plain: plain(),
    interrupted: interrupted(),
    command: command(),
    compacted: compacted(),
    apiError: apiError(),
    rewound: rewound(),
    asking: asking(),
    recap: recap(),
    programmatic: programmatic(),
    truncated: truncated(),
    sidechain: sidechain(),
  };
  for (const name of Object.keys(builders) as StandardName[]) {
    (builders[name] as TranscriptBuilder).write(claudeHome, STANDARD_IDS[name], {
      truncateLast: name === 'truncated',
    });
  }
  return { ...STANDARD_IDS };
}

export type RegistryFixture = {
  pid: number;
  sessionId: string;
  cwd?: string;
  status?: string;
  procStart?: string;
  name?: string;
  entrypoint?: string;
};

/** Write `<claudeHome>/sessions/<pid>.json` the way Claude Code does. */
export function writeRegistryEntry(claudeHome: string, entry: RegistryFixture): string {
  const dir = join(claudeHome, 'sessions');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${entry.pid}.json`);
  writeFileSync(path, JSON.stringify({ cwd: '/work/alpha', status: 'idle', entrypoint: 'cli', ...entry }));
  return path;
}
