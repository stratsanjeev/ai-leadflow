import { build } from 'esbuild';
await build({
  entryPoints: ['supabase/functions/dispatch/main.ts'],
  outfile: 'supabase/functions/dispatch/index.js',
  platform: 'browser',
  target: 'es2022',
  bundle: true,
  format: 'esm',
  minify: true,
});
