import { app, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';
import { sendTo } from './send';
import type { MenuCommand } from '../preload/api';
import { RELEASES } from './appUpdate';

// The application menu. On macOS it sits in the system menu bar; on Windows and Linux the window
// has no frame, so the same menu opens from the ☰ button in the title row (app:menu).

const REPO = 'https://github.com/necessarius03/rigbox';

const WORDS = {
  vi: {
    file: 'Tệp', rescan: 'Quét lại', addProject: 'Thêm thư mục dự án…', settings: 'Cài đặt', quit: 'Thoát',
    edit: 'Sửa', view: 'Xem', library: 'Thư viện', explore: 'Khám phá', publish: 'Xuất bản', zoomIn: 'Phóng to', zoomOut: 'Thu nhỏ',
    resetZoom: 'Cỡ thật', fullscreen: 'Toàn màn hình', window: 'Cửa sổ', help: 'Trợ giúp', releases: 'Các bản phát hành',
    repo: 'Mã nguồn trên GitHub', issue: 'Báo lỗi…', undo: 'Hoàn tác', redo: 'Làm lại', cut: 'Cắt', copy: 'Sao chép',
    paste: 'Dán', selectAll: 'Chọn tất cả', reload: 'Tải lại', devTools: 'Công cụ nhà phát triển', minimize: 'Thu xuống', close: 'Đóng cửa sổ',
  },
  en: {
    file: 'File', rescan: 'Rescan', addProject: 'Add Project Folder…', settings: 'Settings', quit: 'Quit',
    edit: 'Edit', view: 'View', library: 'Library', explore: 'Explore', publish: 'Publish', zoomIn: 'Zoom In', zoomOut: 'Zoom Out',
    resetZoom: 'Actual Size', fullscreen: 'Full Screen', window: 'Window', help: 'Help', releases: 'Releases',
    repo: 'Source on GitHub', issue: 'Report a Problem…', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy',
    paste: 'Paste', selectAll: 'Select All', reload: 'Reload', devTools: 'Developer Tools', minimize: 'Minimize', close: 'Close Window',
  },
};

export function buildMenu(lang: 'vi' | 'en', send: (c: MenuCommand) => void): Menu {
  const w = WORDS[lang];
  const mac = process.platform === 'darwin';
  const cmd = (label: string, c: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => send(c) });
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: w.file,
      submenu: [
        cmd(w.rescan, 'rescan', 'F5'),
        cmd(w.addProject, 'addProject', 'CmdOrCtrl+O'),
        ...(mac ? [] : [{ type: 'separator' as const }, cmd(w.settings, 'settings', 'CmdOrCtrl+,'), { type: 'separator' as const }, { label: w.quit, role: 'quit' as const }]),
      ],
    },
    {
      label: w.edit,
      submenu: [
        { label: w.undo, role: 'undo' }, { label: w.redo, role: 'redo' }, { type: 'separator' },
        { label: w.cut, role: 'cut' }, { label: w.copy, role: 'copy' }, { label: w.paste, role: 'paste' }, { label: w.selectAll, role: 'selectAll' },
      ],
    },
    {
      label: w.view,
      submenu: [
        cmd(w.library, 'library', 'CmdOrCtrl+1'),
        cmd(w.explore, 'explore', 'CmdOrCtrl+2'),
        cmd(w.publish, 'publish', 'CmdOrCtrl+3'),
        { type: 'separator' },
        { label: w.zoomIn, role: 'zoomIn' }, { label: w.zoomOut, role: 'zoomOut' }, { label: w.resetZoom, role: 'resetZoom' },
        { type: 'separator' },
        { label: w.fullscreen, role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { label: w.reload, role: 'reload' as const }, { label: w.devTools, role: 'toggleDevTools' as const }]),
      ],
    },
    ...(mac ? [{ label: w.window, submenu: [{ label: w.minimize, role: 'minimize' as const }, { label: w.close, role: 'close' as const }] }] : []),
    {
      label: w.help,
      role: 'help',
      submenu: [
        { label: w.releases, click: () => void shell.openExternal(RELEASES) },
        { label: w.repo, click: () => void shell.openExternal(REPO) },
        { label: w.issue, click: () => void shell.openExternal(`${REPO}/issues/new`) },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

/** Sets the menu (macOS menu bar, keyboard shortcuts everywhere) and returns it for the ☰ popup. */
export function installMenu(lang: 'vi' | 'en', win: () => BrowserWindow | null): Menu {
  const menu = buildMenu(lang, (c) => sendTo(win(), 'menu:command', c));
  Menu.setApplicationMenu(menu);
  return menu;
}
