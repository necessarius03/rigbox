// Something is on its way: a spinner for short waits, grey rows where a list or file will appear.

export const Spinner = () => <span className="spinner" aria-hidden />;

/** inline: a spinner and a line of text that sit in a row (next to a button), not a panel-filling block. */
export function Loading({ text, inline }: { text: string; inline?: boolean }) {
  return (
    <div className={inline ? 'loading-inline' : 'loading'} role="status">
      <Spinner />
      <span>{text}</span>
    </div>
  );
}

const WIDTHS = [72, 54, 86, 40, 66, 78, 48, 60, 90, 35, 70, 58];

export function SkeletonRows({ n, code }: { n: number; code?: boolean }) {
  return (
    <div className={`skeleton-rows${code ? ' code' : ''}`} aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="skeleton" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
      ))}
    </div>
  );
}
