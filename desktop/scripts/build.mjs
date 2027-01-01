import { cpSync, rmSync } from 'node:fs';
import { build } from 'vite';
import { electron } from './electron-build.mjs';
rmSync('dist', { recursive: true, force: true });
await build(); await electron(); cpSync('build/assets', 'dist/assets', { recursive: true });
