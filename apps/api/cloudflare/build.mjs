import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Prebundle the same artifact for local workerd and Wrangler. Do not
// substitute process.env or include the Node CLI, dotenv, or test fixtures.
const result = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['cloudflare/index.ts'],
  outfile: 'dist/cloudflare/http.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2022',
  minify: true,
  external: ['cloudflare:node'],
  metafile: true,
  plugins: [
    {
      name: 'no-terminal',
      setup(b) {
        // Express debug logging runs without a terminal in workerd.
        b.onResolve({ filter: /^(node:)?tty$/ }, () => ({ path: 'tty', namespace: 'worker' }));
        b.onLoad({ filter: /.*/, namespace: 'worker' }, () => ({
          contents: 'exports.isatty=()=>false',
        }));
      },
    },
  ],
  // CommonJS Express dependencies expect Node default exports, e.g. Stream.
  banner: {
    js: "import {createRequire} from 'node:module';const load=createRequire('/http.js');const require=id=>load(id).default??load(id);",
  },
});
console.log('Worker bundle bytes:', Object.values(result.metafile.outputs)[0].bytes);
