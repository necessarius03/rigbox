/** One line of a diff: kept, removed from the old text, or added in the new one. */
export interface DiffLine {
  op: 'same' | 'del' | 'add';
  text: string;
  /** 1-based line numbers; absent on the side the line is not in. */
  oldNo?: number;
  newNo?: number;
}

/** Above this many cells the middle is shown as removed then added, instead of aligned. */
const MAX_CELLS = 4_000_000;

/**
 * Line diff by longest common subsequence, after trimming the common start and end (which is all
 * most updates touch). Good enough for files a person reads; not a minimal-edit Myers diff.
 */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  // A final newline ends the last line; it does not start an empty one.
  const split = (s: string) => (s === '' ? [] : s.replace(/\r?\n$/, '').split(/\r?\n/));
  const a = split(oldText);
  const b = split(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) out.push({ op: 'same', text: a[i]!, oldNo: i + 1, newNo: i + 1 });

  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CELLS) {
    for (let i = start; i < endA; i++) out.push({ op: 'del', text: a[i]!, oldNo: i + 1 });
    for (let j = start; j < endB; j++) out.push({ op: 'add', text: b[j]!, newNo: j + 1 });
  } else {
    // lcs[i][j]: length of the LCS of a[start+i..endA) and b[start+j..endB), in one flat array.
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) {
        out.push({ op: 'same', text: a[start + i]!, oldNo: start + i + 1, newNo: start + j + 1 });
        i++;
        j++;
      } else if (i < n && (j === m || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
        // Removed lines before added ones, as diffs usually read.
        out.push({ op: 'del', text: a[start + i]!, oldNo: start + i + 1 });
        i++;
      } else {
        out.push({ op: 'add', text: b[start + j]!, newNo: start + j + 1 });
        j++;
      }
    }
  }

  const shift = b.length - a.length;
  for (let i = endA; i < a.length; i++) out.push({ op: 'same', text: a[i]!, oldNo: i + 1, newNo: i + 1 + shift });
  return out;
}

/** Changed lines with `context` kept lines around them; longer unchanged runs become one gap. */
export function hunks(lines: DiffLine[], context = 3): (DiffLine | { op: 'gap'; count: number; from: number })[] {
  const keep = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l.op === 'same') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = 1;
  });
  const out: (DiffLine | { op: 'gap'; count: number; from: number })[] = [];
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) {
      out.push(lines[i]!);
      i++;
      continue;
    }
    const from = i;
    while (i < lines.length && !keep[i]) i++;
    out.push({ op: 'gap', count: i - from, from });
  }
  return out;
}
