/**
 * Sets `[plugins."<id>"] enabled = <bool>` in Codex's config.toml by editing only that one line.
 * Everything else in the file (comments, order, spacing, other settings) stays byte for byte.
 * A TOML library would re-serialise the whole file and lose the user's formatting.
 */
export function setCodexPluginEnabled(text: string, id: string, enabled: boolean): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const value = enabled ? 'true' : 'false';
  const quoted = id.replace(/[\\"]/g, (c) => `\\${c}`);
  const isHeader = (l: string) => {
    const m = /^\s*\[\s*plugins\s*\.\s*(?:"((?:[^"\\]|\\.)*)"|([A-Za-z0-9_-]+))\s*\]\s*(#.*)?$/.exec(l);
    return m ? (m[1] ?? m[2])?.replace(/\\(.)/g, '$1') === id : false;
  };
  const start = lines.findIndex(isHeader);

  if (start === -1) {
    // Append a new table, keeping exactly one blank line before it.
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (lines.length) lines.push('');
    lines.push(`[plugins."${quoted}"]`, `enabled = ${value}`, '');
    return lines.join(eol);
  }

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  for (let i = start + 1; i < end; i++) {
    const m = /^(\s*enabled\s*=\s*)(true|false)(\s*(#.*)?)$/.exec(lines[i]!);
    if (m) {
      lines[i] = `${m[1]}${value}${m[3]}`;
      return lines.join(eol);
    }
  }
  lines.splice(start + 1, 0, `enabled = ${value}`);
  return lines.join(eol);
}
