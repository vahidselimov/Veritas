/** One JSON file per user. Reads and writes are synchronous, so two requests cannot interleave in this process. */
import fs from 'node:fs';
import { applyChange, parseLibrary, type LibraryChange, type LibraryData } from '@/lib/library';
import { dataPath, writeFileWhole } from '@/lib/data-dir';

function fileFor(userId: string): string {
  if (!/^[\w-]{1,64}$/.test(userId)) throw new Error('Invalid user id.');
  return dataPath('library', `${userId}.json`);
}

export function readLibrary(userId: string): LibraryData {
  const file = fileFor(userId);
  return parseLibrary(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
}

export function changeLibrary(userId: string, changes: LibraryChange[]): LibraryData {
  const next = changes.reduce(applyChange, readLibrary(userId));
  writeFileWhole(fileFor(userId), JSON.stringify(next));
  return next;
}
