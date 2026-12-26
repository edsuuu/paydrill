import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export interface StaticFile {
  type: string;
  content: Buffer;
}

export class StaticFiles {
  private readonly files = new Map<string, string>();

  /** A lista é montada na subida: caminho que não está nela não chega ao disco. */
  constructor(directory: string) {
    if (!existsSync(directory)) {
      return;
    }
    for (const name of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
      if (CONTENT_TYPES[extname(name)]) {
        this.files.set(`/${name.split(sep).join('/')}`, join(directory, name));
      }
    }
    const index = this.files.get('/index.html');
    if (index) {
      this.files.set('/', index);
    }
  }

  async read(path: string): Promise<StaticFile | null> {
    const file = this.files.get(path);
    if (!file) {
      return null;
    }
    return { type: CONTENT_TYPES[extname(file)] ?? 'application/octet-stream', content: await readFile(file) };
  }
}
