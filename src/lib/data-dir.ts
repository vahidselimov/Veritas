import fs from 'node:fs';
import path from 'node:path';

/** Accounts and what they keep. In the Docker package this is a volume (VERITAS_DATA_DIR). */
export const dataPath = (...parts: string[]) =>
  path.join(process.env.VERITAS_DATA_DIR || path.join(process.cwd(), '.veritas-cloud'), ...parts);

/** Replaces a file in one step, so a crash never leaves half of it. */
export function writeFileWhole(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, file);
}
