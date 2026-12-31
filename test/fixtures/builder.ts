/**
 * Fluent builder for synthetic Claude Code transcripts. Output mirrors the shape
 * of real files (key names, `message.content` blocks, tool results as `user`
 * entries with a `tool_result` block plus top-level `toolUseResult`, top-level
 * `origin: { kind: 'human' }` on typed prompts only, `parentUuid` chaining).
 * All text is synthetic. The builder is stateful: each call appends and returns `this`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type TranscriptOptions = {
  cwd?: string;
  branch?: string;
  entrypoint?: string;
  start?: string; // ISO timestamp of the first entry
};

type Obj = Record<string, unknown>;
const SESSION_PLACEHOLDER = '__session__';
const STEP_MS = 10_000;
const MODEL = 'claude-sonnet-5-5';

/** Directory name Claude Code derives from a cwd: every non-alphanumeric becomes `-`. */
export const slugOf = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

export class TranscriptBuilder {
  private readonly entries: Obj[] = [];
  private readonly humanUuids: string[] = [];
  private readonly humanParents: (string | null)[] = [];
  private readonly opts: Required<TranscriptOptions>;
  private uuidCounter = 0;
  private tick = 0;
  private msgCounter = 0;
  private toolCounter = 0;
  private cursor: string | null = null;
  private inSidechain = false;
  private sharedMessageId: string | null = null;

  constructor(opts: TranscriptOptions = {}) {
    this.opts = {
      cwd: opts.cwd ?? '/work/demo',
      branch: opts.branch ?? 'main',
      entrypoint: opts.entrypoint ?? 'cli',
      start: opts.start ?? '2026-11-01T10:00:00.000Z',
    };
  }

  /**
   * Uuids of every entry created by `.human()`, in emission order. Prompts abandoned
   * by `.rewindTo()` are included.
   */
  get uuids(): string[] {
    return [...this.humanUuids];
  }

  /** Uuid of the most recent chained entry (the parent of whatever comes next). */
  get lastUuid(): string | null {
    return this.cursor;
  }

  get cwd(): string {
    return this.opts.cwd;
  }

  // ---- low-level helpers -------------------------------------------------

  private nextUuid(): string {
    this.uuidCounter += 1;
    return `00000000-0000-4000-8000-${String(this.uuidCounter).padStart(12, '0')}`;
  }

  private nextTimestamp(): string {
    const at = new Date(Date.parse(this.opts.start) + this.tick * STEP_MS);
    this.tick += 1;
    return at.toISOString();
  }

  private common(type: string, uuid: string): Obj {
    return {
      parentUuid: this.cursor,
      isSidechain: this.inSidechain,
      type,
      uuid,
      timestamp: this.nextTimestamp(),
      userType: 'external',
      entrypoint: this.opts.entrypoint,
      cwd: this.opts.cwd,
      sessionId: SESSION_PLACEHOLDER,
      version: '2.1.300',
      gitBranch: this.opts.branch,
    };
  }

  /** Append a chained entry; returns its uuid. */
  private push(entry: Obj): string {
    this.entries.push(entry);
    const uuid = entry.uuid as string;
    this.cursor = uuid;
    return uuid;
  }

  private userEntry(content: unknown, extra: Obj = {}): string {
    const uuid = this.nextUuid();
    return this.push({
      ...this.common('user', uuid),
      promptId: `prompt-${uuid.slice(-12)}`,
      message: { role: 'user', content },
      ...extra,
    });
  }

  private messageId(): string {
    if (this.sharedMessageId !== null) return this.sharedMessageId;
    this.msgCounter += 1;
    return `msg_${String(this.msgCounter).padStart(6, '0')}`;
  }

  private assistantEntry(block: Obj, stopReason: string, extra: Obj = {}, model = MODEL): string {
    const uuid = this.nextUuid();
    return this.push({
      ...this.common('assistant', uuid),
      message: {
        model,
        id: this.messageId(),
        type: 'message',
        role: 'assistant',
        content: [block],
        stop_reason: stopReason,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
      requestId: `req_${String(this.msgCounter).padStart(6, '0')}`,
      ...extra,
    });
  }

  private systemEntry(subtype: string, extra: Obj, parent?: string | null): string {
    const uuid = this.nextUuid();
    const base = this.common('system', uuid);
    return this.push({
      ...base,
      ...(parent !== undefined && { parentUuid: parent }),
      subtype,
      isMeta: false,
      ...extra,
    });
  }

  // ---- conversation ------------------------------------------------------

  human(text: string): this {
    this.humanParents.push(this.cursor);
    const uuid = this.userEntry(text, { permissionMode: 'default', origin: { kind: 'human' } });
    this.humanUuids.push(uuid);
    return this;
  }

  /**
   * A prompt sent through the SDK: string content, no `origin`, `promptSource: 'sdk'`.
   * Counted in `.uuids` and usable with `rewindTo` like `.human()`.
   */
  sdkPrompt(text: string): this {
    this.humanParents.push(this.cursor);
    const uuid = this.userEntry(text, { promptSource: 'sdk' });
    this.humanUuids.push(uuid);
    return this;
  }

  say(text: string): this {
    this.assistantEntry({ type: 'text', text }, 'end_turn');
    return this;
  }

  think(text: string): this {
    this.assistantEntry({ type: 'thinking', thinking: text, signature: 'sig-synthetic' }, 'end_turn');
    return this;
  }

  /**
   * Run `fn` so every say/think/tool inside shares one `message.id`, modelling one
   * API response that Claude Code wrote as several consecutive entries.
   */
  sameMessage(fn: (b: this) => void): this {
    const outer = this.sharedMessageId;
    this.sharedMessageId = outer ?? this.messageId();
    try {
      fn(this);
    } finally {
      this.sharedMessageId = outer;
    }
    return this;
  }

  /** A tool call; omit `result` to leave it unanswered. */
  tool(name: string, input: Obj, result?: string, opts: { error?: boolean } = {}): this {
    this.toolCounter += 1;
    const toolUseId = `toolu_${String(this.toolCounter).padStart(6, '0')}`;
    const callUuid = this.assistantEntry(
      { type: 'tool_use', id: toolUseId, name, input },
      'tool_use',
    );
    if (result === undefined) return this;
    const isError = opts.error === true;
    this.userEntry(
      [{ tool_use_id: toolUseId, type: 'tool_result', content: result, is_error: isError }],
      { toolUseResult: toolUseResultOf(name, input, result, isError), sourceToolAssistantUUID: callUuid },
    );
    return this;
  }

  interrupt(): this {
    this.userEntry([{ type: 'text', text: '[Request interrupted by user]' }]);
    return this;
  }

  /** Slash-command echo followed by its local-command output entry. */
  command(name: string, args: string, stdout: string): this {
    const bare = name.replace(/^\//, '');
    this.userEntry(
      `<command-name>/${bare}</command-name>\n<command-message>${bare}</command-message>\n<command-args>${args}</command-args>`,
    );
    this.userEntry(`<local-command-stdout>${stdout}</local-command-stdout>`);
    return this;
  }

  /**
   * A `!command` typed in the terminal (bash mode): the input echo has no `origin`, its output
   * follows as a second user entry. Output text is XML-escaped, as the CLI writes it.
   */
  bash(command: string, stdout: string, stderr = ''): this {
    this.userEntry(`<bash-input>${command}</bash-input>`);
    this.userEntry(`<bash-stdout>${stdout}</bash-stdout><bash-stderr>${stderr}</bash-stderr>`, { turnOrigin: 'human' });
    return this;
  }

  /** compact_boundary (parentUuid null, logicalParentUuid = previous entry) + summary user entry. */
  compact(summaryText: string): this {
    const before = this.cursor;
    this.systemEntry(
      'compact_boundary',
      {
        logicalParentUuid: before,
        content: 'Conversation compacted',
        level: 'info',
        compactMetadata: { trigger: 'manual', preTokens: 90000, postTokens: 4000 },
      },
      null,
    );
    this.userEntry(summaryText, { isCompactSummary: true, isVisibleInTranscriptOnly: true });
    return this;
  }

  apiError(code: string): this {
    this.assistantEntry(
      { type: 'text', text: `API Error: ${code}` },
      'stop_sequence',
      { error: code, isApiErrorMessage: true },
      '<synthetic>',
    );
    return this;
  }

  awaySummary(text: string): this {
    this.systemEntry('away_summary', { content: text });
    return this;
  }

  /** Any other chained `system` entry, e.g. `turn_duration`, `informational`, `local_command`. */
  system(subtype: string, extra: Obj = {}): this {
    this.systemEntry(subtype, extra);
    return this;
  }

  aiTitle(title: string): this {
    this.entries.push({ type: 'ai-title', aiTitle: title, sessionId: SESSION_PLACEHOLDER });
    return this;
  }

  customTitle(title: string): this {
    this.entries.push({ type: 'custom-title', customTitle: title, sessionId: SESSION_PLACEHOLDER });
    return this;
  }

  /** Entries made inside `fn` have `isSidechain: true`; the main chain resumes afterwards. */
  sidechain(fn: (b: this) => void): this {
    return this.sidechainRun(fn);
  }

  private sidechainRun(fn: (b: this) => void): this {
    const resume = this.cursor;
    const was = this.inSidechain;
    this.inSidechain = true;
    try {
      fn(this);
    } finally {
      this.inSidechain = was;
      this.cursor = resume;
    }
    return this;
  }

  /**
   * Rewind to before human turn `humanIndex`: the next entries become a sibling branch
   * of that human entry (same `parentUuid`), leaving the old branch in the file.
   * Models "the owner rewound to before turn N and typed a different turn N".
   */
  rewindTo(humanIndex: number): this {
    if (humanIndex < 0 || humanIndex >= this.humanParents.length) {
      throw new Error(`rewindTo: no human entry at index ${humanIndex}`);
    }
    this.cursor = this.humanParents[humanIndex] ?? null;
    return this;
  }

  /** An `attachment` entry (carries a uuid and sits inside the parent chain). */
  attachment(payload: Obj = { type: 'todo_reminder', content: [] }): this {
    const uuid = this.nextUuid();
    const { parentUuid, isSidechain, ...rest } = this.common('attachment', uuid);
    this.push({ parentUuid, isSidechain, attachment: payload, ...rest });
    return this;
  }

  /** Append an object verbatim (no chaining, no timestamp, no uuid handling). */
  raw(obj: Obj): this {
    this.entries.push(obj);
    return this;
  }

  // ---- output ------------------------------------------------------------

  lines(sessionId = '00000000-0000-4000-8000-0000000000ff'): string[] {
    return this.entries.map((e) =>
      JSON.stringify(e.sessionId === SESSION_PLACEHOLDER ? { ...e, sessionId } : e),
    );
  }

  /** Write `<claudeHome>/projects/<slug>/<sessionId>.jsonl` and return its path. */
  write(claudeHome: string, sessionId: string, opts: { truncateLast?: boolean } = {}): string {
    const dir = join(claudeHome, 'projects', slugOf(this.opts.cwd));
    mkdirSync(dir, { recursive: true });
    const lines = this.lines(sessionId);
    let body = lines.map((l) => `${l}\n`).join('');
    if (opts.truncateLast === true && lines.length > 0) {
      const last = lines[lines.length - 1] as string;
      body = lines.slice(0, -1).map((l) => `${l}\n`).join('') + last.slice(0, Math.floor(last.length / 2));
    }
    const path = join(dir, `${sessionId}.jsonl`);
    writeFileSync(path, body);
    return path;
  }
}

function toolUseResultOf(name: string, input: Obj, result: string, isError: boolean): unknown {
  if (isError) return `Error: ${result}`;
  if (name === 'Bash') {
    return { stdout: result, stderr: '', interrupted: false, isImage: false, noOutputExpected: false };
  }
  if (name === 'Edit' || name === 'Write') {
    return { filePath: input.file_path, ...(name === 'Edit' && { oldString: input.old_string, newString: input.new_string }) };
  }
  if (name === 'Read') return { type: 'text', file: { filePath: input.file_path, content: result } };
  return { content: result };
}

export const transcript = (opts?: TranscriptOptions): TranscriptBuilder => new TranscriptBuilder(opts);
