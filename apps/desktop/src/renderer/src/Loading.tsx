// Something is on its way: a spinner for short waits, grey rows where a list or file will appear.

export const Spinner = () => <span className="spinner" aria-hidden />;

export function Loading({ text }: { text: string }) {
  return (
    <div className="loading" role="status">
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
