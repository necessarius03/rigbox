import { z } from 'zod';
import { AGENTS } from './model';

// State records (§3.4): what the user wants, as opposed to the Index (what is installed).
// Defined now so identifiers and fields are right from v1 (§8.7); written from M2.

export const STATE_SCHEMA_VERSION = 1;

export const layerSchema = z.union([z.literal('user'), z.literal('device'), z.string().regex(/^team:[0-9a-f-]{36}$/)]);

export const updatedBySchema = z.object({ device: z.string().uuid(), user: z.string().min(1) });

export const desiredPackageSchema = z.object({
  schemaVersion: z.literal(STATE_SCHEMA_VERSION),
  id: z.string().uuid(),
  packageKey: z.string().min(3),
  layer: layerSchema,
  policy: z.enum(['required', 'recommended', 'blocked']).nullable(),
  source: z.object({ kind: z.string(), locator: z.string(), path: z.string().optional() }),
  pin: z.union([z.object({ commit: z.string() }), z.object({ version: z.string() }), z.null()]),
  status: z.enum(['present', 'absent']),
  scope: z.union([z.literal('user'), z.object({ project: z.string() })]),
  agents: z.array(z.enum(AGENTS)),
  enabled: z.boolean(),
  devices: z.union([
    z.object({ mode: z.literal('all') }),
    z.object({ mode: z.enum(['only', 'except']), ids: z.array(z.string().uuid()) }),
  ]),
  approvedHashes: z.array(z.string()),
  note: z.string(),
  updatedAt: z.string().datetime(),
  updatedBy: updatedBySchema,
});
export type DesiredPackage = z.infer<typeof desiredPackageSchema>;

export const dismissalSchema = z.object({
  schemaVersion: z.literal(STATE_SCHEMA_VERSION),
  id: z.string().uuid(),
  findingFingerprint: z.string(),
  reason: z.string(),
  status: z.enum(['present', 'absent']),
  updatedAt: z.string().datetime(),
  updatedBy: updatedBySchema,
});
export type Dismissal = z.infer<typeof dismissalSchema>;
