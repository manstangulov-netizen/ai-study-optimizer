import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const out = 'dist/public';
fs.mkdirSync(out + '/assets', { recursive: true });

// static files
fs.copyFileSync('client/index.html', path.join(out, 'index.html'));
fs.copyFileSync('client/favicon.svg', path.join(out, 'favicon.svg'));
// KaTeX stylesheet + fonts (served locally, no CDN)
const katexDist = path.dirname(new URL(import.meta.resolve('katex/dist/katex.min.css')).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
fs.copyFileSync(path.join(katexDist, 'katex.min.css'), path.join(out, 'assets/katex.min.css'));
fs.cpSync(path.join(katexDist, 'fonts'), path.join(out, 'assets/fonts'), { recursive: true });

const clientOpts = {
  entryPoints: { app: 'client/src/main.tsx', styles: 'client/src/styles.css' },
  bundle: true,
  outdir: path.join(out, 'assets'),
  format: 'esm',
  splitting: false,
  minify: !watch,
  sourcemap: watch,
  target: ['es2020'],
  jsx: 'automatic',
  loader: { '.svg': 'text' },
  define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  logLevel: 'info',
};
const serverOpts = {
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist/server.mjs',
  packages: 'external',
  logLevel: 'info',
};

if (watch) {
  const c = await esbuild.context(clientOpts);
  await c.watch();
  console.log('client: watching…');
} else {
  await esbuild.build(clientOpts);
  await esbuild.build(serverOpts);
  console.log('Build complete → dist/');
}
