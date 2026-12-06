import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const language = z.enum(['vi', 'en']);
const theme = z.enum(['light', 'dark', 'system']);
export const settingsSchema = z.object({
  language: language.default('vi'),
  theme: theme.default('light'),
  /** Absolute project folders to scan. Device-local: paths differ between machines. */
  projects: z.array(z.string()).default([]),
  /** Look for newer skills and plugins once a day. */
  autoCheckUpdates: z.boolean().default(true),
  /** How Skill Studio reaches a model: the installed Claude Code or Codex, or the user's Claude API key. */
  /** 'cli' was the name for Claude Code before Codex became a choice too. */
  studioEngine: z.preprocess((v) => (v === 'cli' ? 'claude' : v), z.enum(['claude', 'codex', 'api'])).default('claude'),
});
export type Settings = z.infer<typeof settingsSchema>;
/** No defaults here: a patch must only change the keys it names. Projects and the Studio engine change through their own handlers. */
export const settingsPatchSchema = z
  .object({ language: language.optional(), theme: theme.optional(), autoCheckUpdates: z.boolean().optional() })
  .strict();

/** App preferences for this device, in userData/settings.json. Not synced. */
export class SettingsStore {
  private file: string;
  private value: Settings;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'settings.json');
    let raw: unknown = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      /* first run */
    }
    const parsed = settingsSchema.safeParse(raw);
    this.value = parsed.success ? parsed.data : settingsSchema.parse({});
  }

  get(): Settings {
    return { ...this.value };
  }

  setProjects(projects: string[]): Settings {
    return this.update({ projects });
  }

  update(patch: Partial<Settings>): Settings {
    this.value = settingsSchema.parse({ ...this.value, ...patch });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.value, null, 2));
    fs.renameSync(tmp, this.file); // atomic replace
    return this.get();
  }
}
