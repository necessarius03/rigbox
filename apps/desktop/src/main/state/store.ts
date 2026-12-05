import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';

/**
 * State (§3.4): what the user decided, one JSON file per record, so a later ServerStateStore can
 * sync records one by one. Records are never deleted, only tombstoned (`status: 'absent'`).
 */
export interface StateStore {
  list<S extends z.ZodTypeAny>(kind: string, schema: S): z.infer<S>[];
  put(kind: string, record: { id: string }): void;
}

export class LocalFileStateStore implements StateStore {
  constructor(private dir: string) {}

  list<S extends z.ZodTypeAny>(kind: string, schema: S): z.infer<S>[] {
    const dir = path.join(this.dir, kind);
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
    const out: z.infer<S>[] = [];
    for (const f of files.sort()) {
      try {
        const parsed = schema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
        if (parsed.success) out.push(parsed.data);
      } catch {
        /* a bad record is skipped, never fatal */
      }
    }
    return out;
  }

  put(kind: string, record: { id: string }): void {
    if (!/^[0-9a-f-]{36}$/.test(record.id)) throw new Error('bad record id');
    const dir = path.join(this.dir, kind);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${record.id}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(record, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }
}
