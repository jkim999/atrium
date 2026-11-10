import type { Brief } from '@shared/schema';
import { Stamp } from './Stamp';
import { baseName, dirName, plural, relativePath } from './format';

export type FilesTouchedProps = { files: Brief['files']; cwd: string };

type Group = { dir: string; files: { path: string; name: string; edits: number }[] };

function byDirectory(files: Brief['files'], cwd: string): Group[] {
  const groups = new Map<string, Group['files']>();
  for (const file of files) {
    const path = relativePath(file.path, cwd);
    const dir = dirName(path);
    groups.set(dir, [...(groups.get(dir) ?? []), { path: file.path, name: baseName(path), edits: file.edits }]);
  }
  return [...groups.entries()]
    .map(([dir, list]) => ({ dir, files: list }))
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

/** Files the session edited, grouped by directory, with how many times each was edited. */
export function FilesTouched({ files, cwd }: FilesTouchedProps) {
  return (
    <section className="ses-brief__section">
      <Stamp as="h3" className="ses-brief__label" parts={files.length === 0 ? ['Files touched'] : ['Files touched', files.length]} />
      {files.length === 0 && <p className="ses-brief__quiet">No files edited yet.</p>}
      {byDirectory(files, cwd).map((group) => (
        <div key={group.dir} className="ses-files" role="group" aria-label={group.dir}>
          <p className="ses-files__dir" aria-hidden="true">{group.dir}</p>
          <ul>
            {group.files.map((file) => (
              <li key={file.path} className="ses-files__file">
                <span className="ses-files__name truncate" title={file.path}>{file.name}</span>
                <span className="ses-files__edits">{plural(file.edits, 'edit')}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
