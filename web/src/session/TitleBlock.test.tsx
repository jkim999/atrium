import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeEntry } from '../test-fixtures';
import { TitleBlock } from './TitleBlock';

const standingText = (partial: Parameters<typeof makeEntry>[0]): string => {
  const { container } = render(
    <TitleBlock entry={makeEntry(partial)} renaming={false} onRenaming={() => {}} onRename={() => {}} error={null} now={0} />,
  );
  return container.querySelector('.ses-title-block__standing')?.textContent ?? '';
};

describe('TitleBlock', () => {
  it('does not say the state twice when the sentence opens with it', () => {
    expect(standingText({ attention: 'working', standing: 'Working — Reading the index.' })).toBe('WorkingReading the index.');
  });

  it('leaves a sentence that opens with other words alone', () => {
    expect(standingText({ attention: 'ready', standing: 'Finished — The tests pass.' })).toBe('ReadyFinished — The tests pass.');
    expect(standingText({ attention: 'working', standing: 'Working on the parser' })).toBe('WorkingWorking on the parser');
  });
});
