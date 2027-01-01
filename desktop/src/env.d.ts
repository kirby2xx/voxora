import type { VoxoraBridge } from '../electron/api';
declare global { interface Window { voxora: VoxoraBridge } }
