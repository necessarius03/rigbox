import { describe, expect, it, vi } from 'vitest';
import { sendTo } from './send';

const fakeWin = (destroyed: boolean, contentsDestroyed = destroyed) => {
  const send = vi.fn();
  return { win: { isDestroyed: () => destroyed, webContents: { isDestroyed: () => contentsDestroyed, send } } as never, send };
};

describe('sendTo', () => {
  it('sends to an open window', () => {
    const { win, send } = fakeWin(false);
    sendTo(win, 'lan:state', { on: false });
    expect(send).toHaveBeenCalledWith('lan:state', { on: false });
  });
  it('does nothing once the window or its contents are destroyed, as while quitting', () => {
    for (const [w, c] of [[true, true], [false, true]] as const) {
      const { win, send } = fakeWin(w, c);
      expect(() => sendTo(win, 'lan:state', {})).not.toThrow();
      expect(send).not.toHaveBeenCalled();
    }
    expect(() => sendTo(null, 'lan:state', {})).not.toThrow();
  });
});
