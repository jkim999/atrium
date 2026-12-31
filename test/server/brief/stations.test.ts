import { describe, expect, it } from 'vitest';
import {
  cutStations, isCommand, isHumanPrompt, maskSecrets, promptOf, textOf, trailingToolCall,
} from '../../../server/brief/stations';
import { transcript } from '../../fixtures/builder';
import { fromBuilder, loadStandard, useStandardHome } from './helpers';

const homes = useStandardHome();

describe('what the owner typed that is not a prompt to Claude', () => {
  it('a !command is one command station; its output starts nothing', () => {
    const b = transcript().human('one').say('a').bash('uv run ledgerline entities', 'PEOPLE\n  Jane').say('That worked.');
    const cuts = cutStations(fromBuilder(b).chain);
    expect(cuts.map((c) => [c.kind, c.prompt])).toEqual([['prompt', 'one'], ['command', '! uv run ledgerline entities']]);
    expect(cuts[1]?.entries).toHaveLength(3);
  });

  it('a !command shows its text unescaped, and never the value of a secret it sets', () => {
    const b = transcript()
      .bash('grep -c &quot;a &amp;&amp; b&quot; &lt;file&gt;', '2')
      .bash('export OPENROUTER_API_KEY=sk-or-v1-abcdef0123456789 OTHER=fine', '')
      .bash('curl -H "Authorization: Bearer abc.def.ghi" https://example.test', '');
    expect(cutStations(fromBuilder(b).chain).map((c) => c.prompt)).toEqual([
      '! grep -c "a && b" <file>',
      '! export OPENROUTER_API_KEY=••• OTHER=fine',
      '! curl -H "Authorization: Bearer •••" https://example.test',
    ]);
  });

  it('pasted text keeps its words and loses its wrapper', () => {
    const b = transcript().human('does this make sense? \n\n<pasted_content id="f55d">\nOption 1, with three adjustments.\n</pasted_content>').say('Yes.');
    expect(cutStations(fromBuilder(b).chain)[0]?.prompt).toBe('does this make sense? \n\nOption 1, with three adjustments.');
  });
});

describe('maskSecrets', () => {
  it.each([
    ['export API_KEY=abc123 OTHER=fine', 'export API_KEY=••• OTHER=fine'],
    ['KEY="abc def" next', 'KEY=••• next'],
    ['KEY="abc def', 'KEY=•••'],
    ['API_KEY="a\\"b c" next', 'API_KEY=••• next'],
    ["DB_PASSWORD='p w' x", 'DB_PASSWORD=••• x'],
    ['export TOKEN = abc next', 'export TOKEN = ••• next'],
    ['curl -H "authorization: bearer abc.def-123" u', 'curl -H "authorization: bearer •••" u'],
    ['curl -H "Authorization: Basic dXNlcjpwYXNz" u', 'curl -H "Authorization: Basic •••" u'],
    ['gh auth login --with-token ghp_abcdef', 'gh auth login --with-token •••'],
    ['tool --api-key=sk-123 --password hunter2 --verbose', 'tool --api-key=••• --password ••• --verbose'],
    ['curl -u sam:hunter2 https://example.test', 'curl -u sam:••• https://example.test'],
    ['apiKey=abc db_password=x GITHUB_TOKEN_2=y', 'apiKey=••• db_password=••• GITHUB_TOKEN_2=•••'],
  ])('%s', (command, masked) => {
    expect(maskSecrets(command)).toBe(masked);
  });

  it('leaves ordinary words alone', () => {
    const plain = [
      'Basic configuration of the keyboard', 'echo token', 'ls --keys', 'git log --author=sam', 'monkey=1', 'KEYBOARD=us',
      'train --tokenizer bert', 'TOKENS=5',
    ];
    for (const text of plain) expect(maskSecrets(text), text).toBe(text);
  });

  it('when a name could be either, it masks: a hidden sort key costs less than a shown secret', () => {
    expect(maskSecrets('sort --key=2')).toBe('sort --key=•••');
  });

  it('stays quick on text built to make a pattern backtrack', () => {
    const started = performance.now();
    maskSecrets('KEY'.repeat(40_000));
    maskSecrets(`${'A_KEY_'.repeat(20_000)} ${'Bearer '.repeat(20_000)}`);
    maskSecrets(`--token${' '.repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('pasted text', () => {
  const prompt = (text: string): string => promptOf({ type: 'user', message: { content: text } }, 'prompt');

  it('stays quick on long runs of spaces and on wrappers that never close', () => {
    const started = performance.now();
    expect(prompt(`pasted_content${' '.repeat(200_000)}end`)).toContain('end');
    prompt('<pasted_content '.repeat(20_000));
    prompt(`<pasted_content id="a">\n${'\t'.repeat(200_000)}</pasted_content>`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('a wrapper mentioned inside other text is removed only as a tag', () => {
    expect(prompt('what does pasted_content mean?')).toBe('what does pasted_content mean?');
    expect(prompt('a\n<pasted_content id="x">\nb\n</pasted_content>\nc')).toBe('a\nb\nc');
  });
});

describe('cutStations on standard sessions', () => {
  it('plain → 3 prompt stations', async () => {
    const { chain } = await loadStandard(homes(), 'plain');
    const cuts = cutStations(chain);
    expect(cuts.map((c) => c.kind)).toEqual(['prompt', 'prompt', 'prompt']);
    expect(cuts[0]?.prompt).toBe('Rename the handler in the app module and run the tests');
    expect(cuts.every((c) => !c.interrupted && c.apiError === undefined)).toBe(true);
  });

  it('interrupted → marker sets the flag and starts nothing', async () => {
    const { chain } = await loadStandard(homes(), 'interrupted');
    const cuts = cutStations(chain);
    expect(cuts).toHaveLength(2);
    expect(cuts[1]?.interrupted).toBe(true);
    expect(cuts[0]?.interrupted).toBe(false);
  });

  it('command → /name station, its stdout starts nothing', async () => {
    const { chain } = await loadStandard(homes(), 'command');
    const cuts = cutStations(chain);
    expect(cuts.map((c) => c.kind)).toEqual(['prompt', 'command', 'prompt']);
    expect(cuts[1]?.prompt).toBe('/help');
    expect(cuts[1]?.entries.some((e) => textOf(e).includes('<local-command-stdout>'))).toBe(true);
  });

  it('compacted → 4 stations across the boundary', async () => {
    const { chain } = await loadStandard(homes(), 'compacted');
    expect(cutStations(chain).map((c) => c.prompt)).toEqual([
      'Start the first change', 'Second request', 'Third request', 'Fourth request',
    ]);
  });

  it('apiError → last station carries the error', async () => {
    const { chain } = await loadStandard(homes(), 'apiError');
    const cuts = cutStations(chain);
    expect(cuts[1]?.apiError).toBe('rate_limit');
    expect(cuts[0]?.apiError).toBeUndefined();
  });

  it('rewound → only active-chain prompts', async () => {
    const { chain } = await loadStandard(homes(), 'rewound');
    expect(cutStations(chain).map((c) => c.prompt)).toEqual(['First prompt', 'Replacement prompt']);
  });

  it('sidechain entries never join a station', async () => {
    const { chain } = await loadStandard(homes(), 'sidechain');
    const cuts = cutStations(chain);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]?.entries.some((e) => e.isSidechain === true)).toBe(false);
  });
});

describe('fix round 2: SDK prompts and origin kinds', () => {
  it('programmatic (SDK-shaped prompt) → one prompt station', async () => {
    const { chain } = await loadStandard(homes(), 'programmatic');
    const cuts = cutStations(chain);
    expect(cuts.map((c) => [c.kind, c.prompt])).toEqual([['prompt', 'Run the batch job']]);
  });

  it('an SDK session yields a station per prompt, tool results stay inside', () => {
    const b = transcript({ entrypoint: 'sdk-cli' }).sdkPrompt('First task').say('ok')
      .tool('Bash', { command: 'ls' }, 'a b').sdkPrompt('[canvas] Second task').say('done');
    const cuts = cutStations(fromBuilder(b).chain);
    expect(cuts.map((c) => c.kind)).toEqual(['prompt', 'canvas']);
    expect(cuts[0]?.entries).toHaveLength(4);
  });

  it('origin { kind: "peer" } does not start a station; it stays in the current one', () => {
    const b = transcript().human('go').say('ok');
    const { chain } = fromBuilder(b);
    const last = chain.at(-1);
    const peer = {
      type: 'user', uuid: 'peer-1', parentUuid: last?.uuid, timestamp: '2026-11-01T11:00:00.000Z',
      origin: { kind: 'peer' }, message: { role: 'user', content: 'Message from another session' },
    };
    const cuts = cutStations([...chain, peer]);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]?.entries.at(-1)?.uuid).toBe('peer-1');
    expect(isHumanPrompt(peer)).toBe(false);
  });

  it('local-command stdout/stderr/caveat text with no origin does not start a station', () => {
    const b = transcript().sdkPrompt('go').say('ok');
    const { chain } = fromBuilder(b);
    const mk = (uuid: string, content: string) => ({ type: 'user', uuid, message: { role: 'user', content } });
    const extra = [
      mk('o1', '<local-command-stdout>out</local-command-stdout>'),
      mk('o2', '<local-command-stderr>err</local-command-stderr>'),
      mk('o3', '<local-command-caveat>Caveat</local-command-caveat>'),
      { ...mk('o4', 'Meta note'), isMeta: true },
      { ...mk('o5', '   '), promptSource: 'sdk' },
    ];
    const cuts = cutStations([...chain, ...extra]);
    expect(cuts).toHaveLength(1);
    expect(extra.every((e) => !isHumanPrompt(e))).toBe(true);
  });

  it('origin null counts like absent', () => {
    const e = { type: 'user', uuid: 'n1', origin: null, message: { content: [{ type: 'text', text: 'typed' }] } };
    expect(isHumanPrompt(e)).toBe(true);
  });
});

describe('cutStations edge cases', () => {
  it('[canvas] prompt → canvas kind', () => {
    const { chain } = fromBuilder(transcript().human('[canvas] What does node A do?').say('It routes.'));
    expect(cutStations(chain)[0]?.kind).toBe('canvas');
  });

  it('command with args → "/name args"', () => {
    const { chain } = fromBuilder(transcript().human('hi').command('/model', 'haiku', 'Set model'));
    expect(cutStations(chain)[1]?.prompt).toBe('/model haiku');
  });

  it('entries before the first station are dropped; empty chain → no stations', () => {
    const { chain } = fromBuilder(transcript().say('stray').human('go').say('ok'));
    const cuts = cutStations(chain);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]?.entries.map((e) => textOf(e))).toEqual(['go', 'ok']);
    expect(cutStations([])).toEqual([]);
  });

  it('station at comes from the start entry timestamp', () => {
    const { chain } = fromBuilder(transcript({ start: '2026-11-01T10:00:00.000Z' }).human('go'));
    expect(cutStations(chain)[0]?.at).toBe(Date.parse('2026-11-01T10:00:00.000Z'));
  });

  it('tolerates entries with missing or malformed message content', () => {
    const chain = [
      { type: 'user', uuid: 'a', origin: { kind: 'human' }, message: { content: 'hello' } },
      { type: 'assistant', uuid: 'b', message: null },
      { type: 'user', uuid: 'c', message: { content: 42 } },
      { type: 'assistant', uuid: 'd' },
    ];
    const cuts = cutStations(chain);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]?.entries).toHaveLength(4);
    expect(cuts[0]?.at).toBe(0);
  });
});

describe('helpers', () => {
  it('isHumanPrompt / isCommand / textOf', () => {
    const { chain } = fromBuilder(
      transcript().human('typed').tool('Read', { file_path: 'a' }, 'body').command('help', '', 'out').interrupt(),
    );
    const [prompt, call, result, cmd, out, marker] = chain;
    expect(isHumanPrompt(prompt!)).toBe(true);
    expect(isHumanPrompt(result!)).toBe(false);
    expect(isHumanPrompt(marker!)).toBe(false);
    expect(isCommand(cmd!)).toBe(true);
    expect(isCommand(out!)).toBe(false);
    expect(isHumanPrompt(cmd!)).toBe(false);
    expect(textOf(call!)).toBe('');
    expect(textOf(prompt!)).toBe('typed');
  });

  it('trailingToolCall finds an unanswered last call, not answered or interrupted ones', async () => {
    const asking = await loadStandard(homes(), 'asking');
    expect(trailingToolCall(asking.chain)?.name).toBe('AskUserQuestion');
    const plain = await loadStandard(homes(), 'plain');
    expect(trailingToolCall(plain.chain)).toBeNull();
    const interrupted = await loadStandard(homes(), 'interrupted');
    expect(trailingToolCall(interrupted.chain)).toBeNull();
    const after = fromBuilder(transcript().human('x').tool('Bash', { command: 'ls' }).human('never mind'));
    expect(trailingToolCall(after.chain)).toBeNull();
  });

  it('trailingToolCall sees the open call among parallel calls', () => {
    const b = transcript().human('x');
    b.sameMessage((m) => m.tool('Read', { file_path: 'a' }).tool('Bash', { command: 'make' }));
    const { chain } = fromBuilder(b);
    const pending = trailingToolCall(chain);
    expect(pending?.name).toBe('Bash');
    expect(typeof pending?.at).toBe('number');
  });
});
