import { build } from 'esbuild';
import { rmSync } from 'node:fs';

rmSync('dist-electron', { recursive: true, force: true });

const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  minify: false,
  external: ['electron'],
  logLevel: 'info',
};

await build({
  ...shared,
  entryPoints: ['src/main/main.ts'],
  outfile: 'dist-electron/main.cjs',
});

await build({
  ...shared,
  entryPoints: ['src/main/preload.ts'],
  outfile: 'dist-electron/preload.cjs',
});


await build({
  ...shared,
  entryPoints: ['src/main/importWorker.ts'],
  outfile: 'dist-electron/importWorker.cjs',
});
