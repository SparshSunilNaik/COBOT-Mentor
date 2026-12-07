// Bundles the Node server and the operations CLI into dist-server/ (self-contained ESM; only Node built-ins external).
import { build } from 'esbuild';

const banner = "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);";
await build({
  entryPoints: { server: 'src/server/node.ts', cli: 'src/server/cli.ts' },
  outdir: 'dist-server',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  banner: { js: banner },
  logLevel: 'warning',
});
console.log('Built dist-server/server.mjs and dist-server/cli.mjs');
