import type { HotkeyAction, KeyBind } from './api';
import { settings } from './store';
import { win32 } from './win32';

/**
 * Global keys that work while a game has focus. Only the keys you bind are checked, 60 times a second, with GetAsyncKeyState. There is no input
 * hook, so mouse movement costs nothing, the game still receives every key, and anti-cheat software has nothing to object to. Nothing runs when no key is bound.
 */
const VK: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Pause: 19, CapsLock: 20, Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PrintScreen: 44, Insert: 45, Delete: 46,
  MetaLeft: 91, MetaRight: 92, ContextMenu: 93, NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111, NumLock: 144, ScrollLock: 145,
  ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163, AltLeft: 164, AltRight: 165, Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222, IntlBackslash: 226,
};
export function toVk(b: KeyBind): number | undefined {
  if (b.mouse !== undefined) return ({ 1: 4, 2: 2, 3: 5, 4: 6 } as Record<number, number>)[b.mouse];
  const c = b.code ?? ''; let m;
  if ((m = c.match(/^Key([A-Z])$/)) || (m = c.match(/^Digit(\d)$/))) return m[1]!.charCodeAt(0);
  if ((m = c.match(/^Numpad(\d)$/))) return 96 + Number(m[1]);
  if ((m = c.match(/^F(\d{1,2})$/)) && +m[1]! >= 1 && +m[1]! <= 24) return 111 + Number(m[1]);
  return VK[c];
}
export const hotkeysAvailable = () => !!win32();

export function createKeyWatcher(isDown: (vk: number) => boolean, binds: () => Partial<Record<HotkeyAction, KeyBind>>, emit: (a: HotkeyAction, down: boolean) => void) {
  const held = new Set<HotkeyAction>(), was = new Map<HotkeyAction, boolean>();
  return {
    tick(suspended: boolean) {
      const ctrl = isDown(17), alt = isDown(18), shift = isDown(16);
      for (const [a, b] of Object.entries(binds()) as [HotkeyAction, KeyBind][]) {
        const vk = toVk(b); if (vk === undefined) continue;
        const down = isDown(vk), edge = down && !was.get(a); was.set(a, down);
        if (held.has(a)) { if (!down || suspended) { held.delete(a); emit(a, false); } continue; }
        if (!edge || suspended) continue;
        // Extra held keys are fine for push to talk, since people run and crouch while talking. Other actions need an exact match.
        const own = /^(Control|Alt|Shift)/.test(b.code ?? '');
        if (own || (a === 'ptt' ? (!b.ctrl || ctrl) && (!b.alt || alt) && (!b.shift || shift) : !!b.ctrl === ctrl && !!b.alt === alt && !!b.shift === shift)) { held.add(a); emit(a, true); }
      }
    },
  };
}
export function startHotkeys(emit: (a: HotkeyAction, down: boolean) => void) {
  let timer: NodeJS.Timeout | undefined, suspended = false;
  const apply = () => {
    clearInterval(timer); timer = undefined; const w = win32();
    if (!w || !Object.keys(settings().hotkeys).length) return;
    const k = createKeyWatcher(w.keyDown, () => settings().hotkeys, emit); timer = setInterval(() => k.tick(suspended), 16);
  };
  apply();
  return { apply, suspend: (v: boolean) => { suspended = v; }, stop: () => clearInterval(timer) };
}
