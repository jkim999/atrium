import type { Ref } from 'react';
import { projectsOf, useSessions } from '../state/sessions';
import { Button } from '../ui/Button';
import './new-session.css';

const ALL = '';

export type FiltersProps = { projectRef?: Ref<HTMLSelectElement> };

/** Project, plus the two kinds of session hidden by default. Turning either on refetches the index. */
export function Filters({ projectRef }: FiltersProps) {
  const entries = useSessions((state) => state.entries);
  const filters = useSessions((state) => state.filters);
  const setFilters = useSessions((state) => state.setFilters);
  const known = projectsOf(entries);
  // Keep a selected project listed even when its last visible session has gone.
  const projects = filters.project && !known.includes(filters.project) ? [filters.project, ...known] : known;

  return (
    <div className="filters" role="group" aria-label="Filters">
      <select
        ref={projectRef}
        className="net-field net-field--select net-field--sm"
        aria-label="Project"
        aria-keyshortcuts="/"
        value={filters.project ?? ALL}
        onChange={(event) => void setFilters({ project: event.target.value === ALL ? null : event.target.value })}
      >
        <option value={ALL}>All projects</option>
        {projects.map((project) => (
          <option key={project} value={project}>{project}</option>
        ))}
      </select>
      <Button
        size="sm"
        variant="quiet"
        aria-pressed={filters.programmatic}
        onClick={() => void setFilters({ programmatic: !filters.programmatic })}
      >
        Batch runs
      </Button>
      <Button
        size="sm"
        variant="quiet"
        aria-pressed={filters.archived}
        onClick={() => void setFilters({ archived: !filters.archived })}
      >
        Archived
      </Button>
    </div>
  );
}
