import type { BrowserWindow } from 'electron';

/**
 * Sends to the renderer, unless the window is gone. Work that ends while the app quits (Nearby devices
 * stopping, an update check finishing) still reports its state, and by then the window can be destroyed:
 * sending to it then throws "Object has been destroyed" in the main process.
 */
export function sendTo(win: Pick<BrowserWindow, 'isDestroyed' | 'webContents'> | null, channel: string, ...args: unknown[]): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(channel, ...args);
}
