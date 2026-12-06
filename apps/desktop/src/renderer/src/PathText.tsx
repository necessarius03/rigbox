/**
 * A file path that wraps only between folder names: each name (with its separator) is kept whole on
 * its line, and only a name longer than the whole line is broken.
 */
export function PathText({ path }: { path: string }) {
  // Claude Code writes some Windows paths with forward slashes (C:/Users/...): shown like the rest, with backslashes.
  const shown = /^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\//g, '\\') : path;
  return (
    <span className="path-text">
      {shown.split(/(?<=[\\/])/).map((part, i) => (
        <span key={i} className="seg">{part}</span>
      ))}
    </span>
  );
}
