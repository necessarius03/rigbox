import type { Agent, InstallScope } from './model';

// MCP servers from the official MCP Registry (registry.modelcontextprotocol.io), for Explore.

/** A value the user fills in before installing: an environment variable, a header, an argument, a URL part. */
export interface McpInput {
  /** Unique in its option: `env:NAME`, `header:Name`, `arg:<n>`, `var:name`. */
  id: string;
  kind: 'env' | 'header' | 'arg' | 'var';
  /** What it is called: the variable or header name, the flag (`--port`), or a hint for a positional argument. */
  name: string;
  description: string;
  required: boolean;
  secret: boolean;
  default: string | null;
  choices: string[];
}

/** One way to run a server: a package started on this machine, or a remote address. */
export interface McpOption {
  kind: 'package' | 'remote';
  transport: 'stdio' | 'http' | 'sse';
  /** npm, pypi, oci… for a package; the URL for a remote. */
  registryType: string | null;
  /** Package name, or the URL. */
  identifier: string;
  version: string | null;
  /** null when Rigbox can install it; otherwise why not (a runtime it does not run, a file it cannot fetch). */
  unsupported: 'registry_type' | null;
  inputs: McpInput[];
}

export interface McpCatalogItem {
  /** The registry name, e.g. `io.github.modelcontextprotocol/server-filesystem`. */
  id: string;
  title: string;
  description: string;
  version: string;
  repository: string | null;
  website: string | null;
  options: McpOption[];
  /** A short name for the agent's config, from the registry name. */
  suggestedName: string;
}

/**
 * An install from Explore. main fetches the server from the registry again and builds the command
 * itself: the renderer names the server, the option, where it goes and the values typed in.
 */
export interface McpInstallRequest {
  id: string;
  version: string;
  option: number;
  agent: Agent;
  /** Codex: user only. Claude Code: user, or local / project with a project key. Antigravity: user or project. */
  scope: InstallScope;
  project?: string;
  name: string;
  /** By input id. Empty values are left out. */
  values: Record<string, string>;
}
