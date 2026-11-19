import type { Config } from '../config';
import { ClaudeReviewer } from './claude-reviewer';
import { CodexReviewer } from './codex-reviewer';
import { FakeReviewer } from './fake-reviewer';
import type { Reviewers } from './reviewer';

/** The real reviewers, or scripted ones wherever the fake driver stands in for Claude Code. */
export function reviewersFor(config: Pick<Config, 'driver'>): Reviewers {
  if (config.driver === 'fake') return { codex: new FakeReviewer('codex'), claude: new FakeReviewer('claude') };
  return { codex: new CodexReviewer(), claude: new ClaudeReviewer() };
}
