import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Api } from './api';

// The renderer's only door to the system. Each call maps to one validated handler in main.
const api: Api = {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  scan: () => ipcRenderer.invoke('library:scan'),
  search: (q) => ipcRenderer.invoke('library:search', q),
  openPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  getDevice: () => ipcRenderer.invoke('device:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getNearby: () => ipcRenderer.invoke('lan:get'),
  scanNearby: () => ipcRenderer.invoke('lan:scan'),
  stopNearby: () => ipcRenderer.invoke('lan:stop'),
  onNearby: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Parameters<typeof cb>[0]) => cb(s);
    ipcRenderer.on('lan:state', listener);
    return () => ipcRenderer.removeListener('lan:state', listener);
  },
  getUpdateStatus: () => ipcRenderer.invoke('updates:get'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  onUpdateStatus: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Parameters<typeof cb>[0]) => cb(s);
    ipcRenderer.on('updates:status', listener);
    return () => ipcRenderer.removeListener('updates:status', listener);
  },
  getAppUpdate: () => ipcRenderer.invoke('app:update:get'),
  checkAppUpdate: () => ipcRenderer.invoke('app:update:check'),
  installAppUpdate: () => ipcRenderer.invoke('app:update:install'),
  openReleases: () => ipcRenderer.invoke('app:openReleases'),
  onAppUpdate: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Parameters<typeof cb>[0]) => cb(s);
    ipcRenderer.on('app:update', listener);
    return () => ipcRenderer.removeListener('app:update', listener);
  },
  openMenu: (x, y) => ipcRenderer.invoke('app:menu', x, y),
  onMenuCommand: (cb) => {
    const listener = (_e: IpcRendererEvent, c: Parameters<typeof cb>[0]) => cb(c);
    ipcRenderer.on('menu:command', listener);
    return () => ipcRenderer.removeListener('menu:command', listener);
  },
  setModal: (open) => ipcRenderer.invoke('window:modal', open),
  rebuildIndex: () => ipcRenderer.invoke('index:rebuild'),
  listCatalog: (source) => ipcRenderer.invoke('explore:list', source),
  searchSkillsSh: (q) => ipcRenderer.invoke('explore:search', q),
  preview: (id) => ipcRenderer.invoke('explore:preview', id),
  previewFile: (id, path) => ipcRenderer.invoke('explore:file', id, path),
  installPlan: (req) => ipcRenderer.invoke('explore:installPlan', req),
  install: (req) => ipcRenderer.invoke('explore:install', req),
  searchMcp: (q) => ipcRenderer.invoke('mcp:search', q),
  mcpInstallPlan: (req) => ipcRenderer.invoke('mcp:installPlan', req),
  installMcp: (req) => ipcRenderer.invoke('mcp:install', req),
  previewAction: (req) => ipcRenderer.invoke('manage:preview', req),
  runAction: (req) => ipcRenderer.invoke('manage:run', req),
  undo: (id) => ipcRenderer.invoke('manage:undo', id),
  updatePreview: (key) => ipcRenderer.invoke('manage:updatePreview', key),
  updateFile: (key, path) => ipcRenderer.invoke('manage:updateFile', key, path),
  history: () => ipcRenderer.invoke('manage:history'),
  dismissFinding: (fp) => ipcRenderer.invoke('findings:dismiss', fp),
  restoreFindings: () => ipcRenderer.invoke('findings:restore'),
  addProject: () => ipcRenderer.invoke('projects:add'),
  removeProject: (p) => ipcRenderer.invoke('projects:remove', p),
  onLibraryChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, r: Parameters<typeof cb>[0]) => cb(r);
    ipcRenderer.on('library:changed', listener);
    return () => ipcRenderer.removeListener('library:changed', listener);
  },
  publishList: () => ipcRenderer.invoke('publish:list'),
  publishCheck: (key) => ipcRenderer.invoke('publish:check', key),
  publishPreview: (key, target) => ipcRenderer.invoke('publish:preview', key, target),
  publishFile: (key, path) => ipcRenderer.invoke('publish:file', key, path),
  publish: (key, target) => ipcRenderer.invoke('publish:run', key, target),
  exportZip: (key) => ipcRenderer.invoke('publish:zip', key),
  showZip: (file) => ipcRenderer.invoke('publish:showZip', file),
  githubAccount: () => ipcRenderer.invoke('github:account'),
  githubSignIn: () => ipcRenderer.invoke('github:signIn'),
  githubCancel: () => ipcRenderer.invoke('github:cancel'),
  githubSignOut: () => ipcRenderer.invoke('github:signOut'),
  onGithubAccount: (cb) => {
    const listener = (_e: IpcRendererEvent, a: Parameters<typeof cb>[0]) => cb(a);
    ipcRenderer.on('github:account', listener);
    return () => ipcRenderer.removeListener('github:account', listener);
  },
  githubRepos: () => ipcRenderer.invoke('github:repos'),
  openGithub: (page, arg) => ipcRenderer.invoke('github:open', page, arg),
  claudeKey: () => ipcRenderer.invoke('ai:key'),
  setClaudeKey: (key) => ipcRenderer.invoke('ai:setKey', key),
  clearClaudeKey: () => ipcRenderer.invoke('ai:clearKey'),
  onClaudeKey: (cb) => {
    const listener = (_e: IpcRendererEvent, k: Parameters<typeof cb>[0]) => cb(k);
    ipcRenderer.on('ai:key', listener);
    return () => ipcRenderer.removeListener('ai:key', listener);
  },
  studioEngine: () => ipcRenderer.invoke('ai:engine'),
  setStudioEngine: (engine) => ipcRenderer.invoke('ai:setEngine', engine),
  onStudioEngine: (cb) => {
    const listener = (_e: IpcRendererEvent, s: Parameters<typeof cb>[0]) => cb(s);
    ipcRenderer.on('ai:engine', listener);
    return () => ipcRenderer.removeListener('ai:engine', listener);
  },
  studioModel: () => ipcRenderer.invoke('studio:model'),
  draftSkill: (req) => ipcRenderer.invoke('studio:draft', req),
  cancelDraft: () => ipcRenderer.invoke('studio:cancel'),
  improveSkill: (req) => ipcRenderer.invoke('studio:improve', req),
  scoreTriggers: (req) => ipcRenderer.invoke('studio:score', req),
  checkDraft: (skillMd, files, key) => ipcRenderer.invoke('studio:check', skillMd, files, key),
  saveSkill: (req) => ipcRenderer.invoke('studio:save', req),
  openSkill: (key) => ipcRenderer.invoke('studio:open', key),
  saveSkillEdit: (req) => ipcRenderer.invoke('studio:saveEdit', req),
  platform: process.platform,
};

contextBridge.exposeInMainWorld('api', api);
