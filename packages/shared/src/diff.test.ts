import { describe, expect, it } from 'vitest';
import { diffLines, hunks } from './diff';

const ops = (a: string, b: string) => diffLines(a, b).map((l) => `${l.op === 'same' ? ' ' : l.op === 'del' ? '-' : '+'}${l.text}`);

describe('diffLines', () => {
  it('keeps what did not change and marks the rest', () => {
    expect(ops('a\nb\nc', 'a\nB\nc\nd')).toEqual([' a', '-b', '+B', ' c', '+d']);
    expect(ops('', 'x')).toEqual(['+x']);
    expect(ops('x', '')).toEqual(['-x']);
    expect(ops('same\r\ntext', 'same\ntext')).toEqual([' same', ' text']);
    expect(ops('a\n', 'a\nb\n')).toEqual([' a', '+b']); // a final newline is not an empty line
  });

  it('numbers lines on each side', () => {
    const d = diffLines('a\nb\nc', 'a\nc\nz\nc2');
    expect(d.find((l) => l.op === 'del')).toMatchObject({ text: 'b', oldNo: 2 });
    expect(d.filter((l) => l.op === 'add').map((l) => l.newNo)).toEqual([3, 4]);
    // A line kept after the change still gets its own number on each side.
    const tail = diffLines('x\nb\nend', 'x\nB\nB2\nend').at(-1)!;
    expect(tail).toMatchObject({ op: 'same', text: 'end', oldNo: 3, newNo: 4 });
  });

  it('folds long unchanged runs into gaps', () => {
    const old = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    const h = hunks(diffLines(old, old.replace('l10', 'L10')), 2);
    expect(h[0]).toEqual({ op: 'gap', count: 8, from: 0 });
    expect(h.filter((l) => l.op !== 'gap').map((l) => (l as { text: string }).text)).toEqual(['l8', 'l9', 'l10', 'L10', 'l11', 'l12']);
    expect(h.at(-1)).toMatchObject({ op: 'gap', count: 7 });
  });
});
