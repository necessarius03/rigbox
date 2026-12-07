// Edits to Codex's config.toml that touch only the lines they are about. Everything else in the
// file (comments, order, spacing, other settings) stays byte for byte: a TOML library would
// re-serialise the whole file and lose the user's formatting.

type Table = 'plugins' | 'mcp_servers';

/** The dotted key of a `[a."b.c".d]` table header, or null for any other line (an array table too). */
export function tableKey(line: string): string[] | null {
  const m = /^\s*\[(?!\[)(.*)\]\s*(#.*)?$/.exec(line);
  if (!m) return null;
  const src = m[1]!;
  const out: string[] = [];
  let i = 0;
  const skip = () => {
    while (src[i] === ' ' || src[i] === '\t') i++;
  };
  while (true) {
    skip();
    if (src[i] === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) i++;
        s += src[i++];
      }
      if (src[i++] !== '"') return null;
      out.push(s);
    } else if (src[i] === "'") {
      const end = src.indexOf("'", i + 1);
      if (end < 0) return null;
      out.push(src.slice(i + 1, end));
      i = end + 1;
    } else {
      const m2 = /^[A-Za-z0-9_-]+/.exec(src.slice(i));
      if (!m2) return null;
      out.push(m2[0]);
      i += m2[0].length;
    }
    skip();
    if (i >= src.length) return out;
    if (src[i++] !== '.') return null;
  }
}

const quote = (id: string) => `"${id.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
const split = (text: string) => ({ eol: text.includes('\r\n') ? '\r\n' : '\n', lines: text.split(/\r?\n/) });
const isTable = (line: string, table: Table, id: string) => {
  const k = tableKey(line);
  return !!k && k.length === 2 && k[0] === table && k[1] === id;
};
/** The table's lines: from its header to the next header that is not one of its own sub-tables. */
function block(lines: string[], table: Table, id: string): { start: number; end: number; own: number } | null {
  const start = lines.findIndex((l) => isTable(l, table, id));
  if (start === -1) return null;
  let own = lines.length; // end of the table itself, before any sub-table
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (!/^\s*\[/.test(lines[i]!)) continue;
    const k = tableKey(lines[i]!);
    if (own === lines.length) own = i;
    if (k && k.length > 2 && k[0] === table && k[1] === id) continue; // [mcp_servers.x.env]
    end = i;
    break;
  }
  return { start, end, own: Math.min(own, end) };
}

/** Sets `enabled = <bool>` in `[<table>."<id>"]`. A missing plugin table is added; a missing server is an error. */
export function setCodexEnabled(text: string, table: Table, id: string, enabled: boolean): string {
  const { eol, lines } = split(text);
  const value = enabled ? 'true' : 'false';
  const b = block(lines, table, id);

  if (!b) {
    if (table === 'mcp_servers') throw new Error(`[mcp_servers.${id}] is not in config.toml`);
    // Append a new table, keeping exactly one blank line before it.
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (lines.length) lines.push('');
    lines.push(`[${table}.${quote(id)}]`, `enabled = ${value}`, '');
    return lines.join(eol);
  }
  for (let i = b.start + 1; i < b.own; i++) {
    const m = /^(\s*enabled\s*=\s*)(true|false)(\s*(#.*)?)$/.exec(lines[i]!);
    if (m) {
      lines[i] = `${m[1]}${value}${m[3]}`;
      return lines.join(eol);
    }
  }
  lines.splice(b.start + 1, 0, `enabled = ${value}`);
  return lines.join(eol);
}

export const setCodexPluginEnabled = (text: string, id: string, enabled: boolean) => setCodexEnabled(text, 'plugins', id, enabled);

/** Takes `[mcp_servers."<id>"]` and its sub-tables out. Returns the new text and the lines removed, to put back. */
export function removeCodexServer(text: string, id: string): { text: string; removed: string } {
  const { eol, lines } = split(text);
  const b = block(lines, 'mcp_servers', id);
  if (!b) throw new Error(`[mcp_servers.${id}] is not in config.toml`);
  let end = b.end;
  while (end > b.start + 1 && lines[end - 1]!.trim() === '') end--; // blank lines before the next table stay
  const removed = lines.slice(b.start, end);
  lines.splice(b.start, end - b.start);
  // Do not leave two blank lines where the table was.
  if (b.start > 0 && lines[b.start - 1]?.trim() === '' && lines[b.start]?.trim() === '') lines.splice(b.start, 1);
  return { text: lines.join(eol), removed: removed.join('\n') };
}

/** Puts a removed server table back, at the end of the file. */
export function restoreCodexServer(text: string, id: string, removed: string): string {
  const { eol, lines } = split(text);
  if (block(lines, 'mcp_servers', id)) throw new Error(`[mcp_servers.${id}] is already in config.toml`);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (lines.length) lines.push('');
  lines.push(...removed.split(/\r?\n/), '');
  return lines.join(eol);
}
