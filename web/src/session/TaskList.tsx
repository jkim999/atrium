import type { Brief } from '@shared/schema';
import { Check, Circle, CircleDot } from 'lucide-react';

export type TaskListProps = { tasks: Brief['tasks'] };

const ICON = { completed: Check, in_progress: CircleDot, pending: Circle } as const;
const WORD = { completed: 'done', in_progress: 'in progress', pending: 'to do' } as const;

/** The agent's own task list, as it last wrote it. */
export function TaskList({ tasks }: TaskListProps) {
  if (tasks.length === 0) return null;
  const done = tasks.filter((task) => task.status === 'completed').length;
  return (
    <section className="brief__section">
      <h3 className="brief__label">{`Tasks · ${done} of ${tasks.length} done`}</h3>
      <ul className="tasks">
        {tasks.map((task, index) => {
          const Icon = ICON[task.status];
          return (
            <li key={`${index}:${task.text}`} className="tasks__item" data-status={task.status}>
              <Icon size={14} aria-hidden="true" />
              <span className="tasks__text">{task.text}</span>
              <span className={task.status === 'in_progress' ? 'tasks__state' : 'visually-hidden'}>{WORD[task.status]}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
