import { describe, expect, it } from 'vitest';
import {
  cutStations, isCommand, isHumanPrompt, textOf, trailingToolCall,
} from '../../../server/brief/stations';
import { transcript } from '../../fixtures/builder';
import { fromBuilder, loadStandard, useStandardHome } from './helpers';

const homes = useStandardHome();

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
