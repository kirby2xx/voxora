import { log } from './store';

/** The two read-only Windows calls Voxora needs. No hooks are installed and no other program is opened or modified. */
interface Win32 { keyDown(vk: number): boolean; windowPid(hwnd: number): number | null }
let lib: Win32 | null | undefined;
export function win32(): Win32 | null {
  if (lib !== undefined) return lib;
  lib = null;
  if (process.platform === 'win32') try {
    const koffi = require('koffi') as typeof import('koffi'); const u = koffi.load('user32.dll');
    const state = u.func('short __stdcall GetAsyncKeyState(int vKey)'), pid = u.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)');
    lib = { keyDown: (vk) => (state(vk) & 0x8000) !== 0, windowPid: (h) => { const out = [0]; return pid(h, out) ? out[0]! : null; } };
  } catch (e) { log(`win32 unavailable: ${(e as Error).message}`); }
  return lib;
}
