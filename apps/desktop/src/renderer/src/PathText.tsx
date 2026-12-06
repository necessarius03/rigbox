/**
 * A file path that wraps only between folder names: each name (with its separator) is kept whole on
 * its line, and only a name longer than the whole line is broken.
 */
export function PathText({ path }: { path: string }) {
  return (
    <span className="path-text">
      {path.split(/(?<=[\\/])/).map((part, i) => (
        <span key={i} className="seg">{part}</span>
      ))}
    </span>
  );
}
