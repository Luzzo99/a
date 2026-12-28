import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ComputerRequestOutput } from '@jarvis/types';
import { type Folders } from './folders';
import { isHeavy } from './files';

type Project = ComputerRequestOutput<'projects'>['projects'][number];

const MOST = 80;

/** What a project is made of, from the files at its root. */
const KINDS: readonly (readonly [RegExp, string])[] = [
  [/^package\.json$/i, 'Node.js'],
  [/^tsconfig.*\.json$/i, 'TypeScript'],
  [/\.(?:sln|slnx|csproj|fsproj|vbproj)$/i, '.NET'],
  [/^(?:pyproject\.toml|requirements.*\.txt|setup\.py|pipfile)$/i, 'Python'],
  [/^cargo\.toml$/i, 'Rust'],
  [/^go\.mod$/i, 'Go'],
  [/^(?:pom\.xml|build\.gradle(?:\.kts)?)$/i, 'Java'],
  [/^composer\.json$/i, 'PHP'],
  [/^gemfile$/i, 'Ruby'],
  [/^pubspec\.yaml$/i, 'Flutter'],
  [/^cmakelists\.txt$|\.vcxproj$/i, 'C++'],
  [/\.uproject$/i, 'Unreal'],
  [/^projectsettings$/i, 'Unity'],
  [/^(?:docker-compose|compose)\.ya?ml$|^dockerfile$/i, 'Docker'],
  [/^index\.html?$/i, 'pagina web'],
];

/** The projects in the authorised folders, from the most recent. */
export async function findProjects(folders: Folders): Promise<{ projects: Project[] }> {
  const found = new Map<string, Project>();
  for (const { path: root } of folders.all()) {
    const own = await describe(root);
    if (own) {
      found.set(own.path, own);
      continue;
    }
    for (const child of await foldersIn(root)) {
      const project = await describe(child);
      if (project) {
        found.set(project.path, project);
        continue;
      }
      // Grouped by customer, by year, by language…
      for (const inner of await foldersIn(child)) {
        const nested = await describe(inner);
        if (nested) found.set(nested.path, nested);
      }
    }
  }
  const projects = [...found.values()].sort((one, other) =>
    other.modifiedAt.localeCompare(one.modifiedAt),
  );
  return { projects: projects.slice(0, MOST) };
}

async function foldersIn(folder: string): Promise<string[]> {
  const items = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return items
    .filter((item) => item.isDirectory() && !item.name.startsWith('.') && !isHeavy(item.name))
    .slice(0, 200)
    .map((item) => path.join(folder, item.name));
}

async function describe(folder: string): Promise<Project | null> {
  const names = await readdir(folder).catch((): string[] => []);
  const kinds = KINDS.filter(([pattern]) => names.some((name) => pattern.test(name))).map(
    ([, kind]) => kind,
  );
  const repository = names.includes('.git');
  if (!repository && kinds.length === 0) return null;
  const marks = [
    folder,
    ...(repository ? ['index', 'HEAD'].map((name) => path.join(folder, '.git', name)) : []),
  ];
  const times = await Promise.all(
    marks.map((mark) =>
      stat(mark).then(
        (info) => info.mtimeMs,
        () => 0,
      ),
    ),
  );
  return {
    path: folder,
    name: path.basename(folder),
    branch: repository ? await branchOf(folder) : null,
    kinds,
    modifiedAt: new Date(Math.max(...times)).toISOString(),
  };
}

async function branchOf(folder: string): Promise<string | null> {
  const head = await readFile(path.join(folder, '.git', 'HEAD'), 'utf8').catch(() => '');
  return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? null;
}
