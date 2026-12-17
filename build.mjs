// Empaqueta todo en un solo dist/index.html (sin dependencias externas en tiempo de ejecución).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--dev');
const res = await build({
  entryPoints: ['src/main.js'], bundle: true, format: 'esm', write: false,
  minify: !watch, target: ['chrome110', 'firefox115', 'safari16.4'], legalComments: 'none', loader: { '.webp': 'dataurl', '.png': 'dataurl' },
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/styles.css', 'utf8');
const html = readFileSync('src/index.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js)
  .replace('/*FAVICON*/', () => 'data:image/png;base64,' + readFileSync('src/assets/favicon.png').toString('base64'));
mkdirSync('docs', { recursive: true });
writeFileSync('docs/index.html', html);
console.log(`docs/index.html: ${(html.length / 1024).toFixed(0)} KB`);
