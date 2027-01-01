/** The whole contract between the interface and the desktop shell. Types only. */
export interface KeyBind { code?: string; mouse?: number; ctrl?: boolean; alt?: boolean; shift?: boolean }
export type HotkeyAction = 'ptt' | 'toggleMute' | 'toggleDeafen' | 'toggleOverlay' | 'disconnect' | 'toggleStream';
export interface CustomGame { exe: string; name: string }
export interface DesktopSettings {
  startWithWindows: boolean; startMinimized: boolean; closeToTray: boolean; minimizeToTray: boolean; hardwareAcceleration: boolean;
  gameDetection: boolean; customGames: CustomGame[]; ignoredGames: string[];
  overlayEnabled: boolean; overlayCorner: 'tl' | 'tr' | 'bl' | 'br'; overlayOpacity: number; overlayOnlyInGame: boolean; overlayHideFromCapture: boolean;
  autoCheckUpdates: boolean; spellcheck: boolean; hotkeys: Partial<Record<HotkeyAction, KeyBind>>;
}
export interface CaptureSource { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string; icon: string | null }
export type CaptureAudio = 'none' | 'system' | 'app';
export interface RunningGame { name: string; exe: string; appId?: string; startedAt: number }
export interface UpdateStatus { state: 'unsupported' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error'; version?: string; percent?: number; message?: string; notes?: string; checkedAt?: number }
export interface SystemInfo {
  app: string; electron: string; chrome: string; os: string; arch: string; portable: boolean; packaged: boolean;
  cpu: string; cores: number; memoryGb: number; gpu: string[]; gpuFeatures: Record<string, string>; displays: { label: string; width: number; height: number; hz: number; scale: number }[];
}
export interface OverlayPerson { id: string; name: string; avatar: string | null; speaking: boolean; muted: boolean; deafened: boolean }
export interface OverlayState { channel: string; people: OverlayPerson[] }
export interface NotifyInput { title: string; body: string; tag: string }
export interface ProcessStats { cpu: number; memoryMb: number; processes: number }

export interface HostAddress { url: string; kind: 'tailscale' | 'home' }
export interface HostStatus { available: boolean; state: 'off' | 'starting' | 'running' | 'stopping' | 'error'; message: string; addresses: HostAddress[]; auto: boolean; signups: boolean }

export interface VoxoraBridge {
  platform: string;
  window: { minimize(): void; maximize(): void; close(): void; fullscreen(on: boolean): void; onState(cb: (s: { maximized: boolean; focused: boolean; fullscreen: boolean }) => void): () => void };
  settings: { get(): Promise<DesktopSettings>; set(p: Partial<DesktopSettings>): Promise<DesktopSettings>; relaunch(): void };
  secrets: { get(server: string): Promise<string | null>; set(server: string, token: string | null): Promise<boolean> };
  capture: { sources(): Promise<CaptureSource[]>; choose(id: string, audio: CaptureAudio): Promise<{ audio: CaptureAudio }> };
  games: { onChange(cb: (g: RunningGame | null) => void): () => void; processes(): Promise<string[]> };
  hotkeys: { onAction(cb: (a: HotkeyAction, down: boolean) => void): () => void; suspend(on: boolean): void; available(): Promise<boolean> };
  overlay: { update(s: OverlayState | null): void };
  notify(n: NotifyInput): void;
  onNotifyClick(cb: (tag: string) => void): () => void;
  badge(count: number): void;
  voiceStatus(s: { connected: boolean; muted: boolean; deafened: boolean }): void;
  onTray(cb: (a: 'mute' | 'deafen' | 'disconnect' | 'settings') => void): () => void;
  onLink(cb: (invite: string) => void): () => void;
  updates: { status(): Promise<UpdateStatus>; check(): void; download(): void; install(): void; onStatus(cb: (s: UpdateStatus) => void): () => void };
  host: { status(): Promise<HostStatus>; start(): Promise<HostStatus>; stop(): Promise<HostStatus>; signups(on: boolean): Promise<HostStatus>; folder(): void; onStatus(cb: (s: HostStatus) => void): () => void };
  system: { info(): Promise<SystemInfo>; stats(): Promise<ProcessStats>; idleSeconds(): Promise<number>; openExternal(url: string): Promise<boolean>; cacheSize(): Promise<number>; clearCache(): Promise<void>; openLogs(): void; saveText(name: string, text: string): Promise<boolean>; download(url: string, name: string): void };
}
