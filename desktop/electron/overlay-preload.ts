import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('overlay', { on: (cb: (s: unknown, corner: string) => void) => ipcRenderer.on('overlay', (_e, s, c) => cb(s, c)) });
