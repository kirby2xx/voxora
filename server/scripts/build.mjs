import { build } from 'esbuild';
await build({
  entryPoints: { index: 'src/index.ts', admin: 'src/admin.ts' }, outdir: 'dist', bundle: true, platform: 'node', format: 'esm', target: 'node22',
  sourcemap: true, logLevel: 'info',
  // Everything from node_modules stays external except our own shared package.
  plugins: [{ name: 'externals', setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (a) => (a.kind === 'entry-point' || a.path.startsWith('@voxora/') ? undefined : { path: a.path, external: true }));
  } }],
});
