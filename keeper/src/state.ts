// SPDX-License-Identifier: MIT
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Small JSON file. Written to a temporary file first, so a crash cannot leave half of it. */
export class JsonFile<T> {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  read(): T | undefined {
    try {
      return JSON.parse(readFileSync(this.path, 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  write(value: T): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(`${this.path}.tmp`, JSON.stringify(value));
    renameSync(`${this.path}.tmp`, this.path);
  }
}
