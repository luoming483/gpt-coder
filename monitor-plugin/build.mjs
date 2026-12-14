import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const buildRoot = path.dirname(__filename);
const distRoot = path.join(buildRoot, 'dist');

fs.mkdirSync(path.join(distRoot, 'bin'), { recursive: true });
fs.mkdirSync(path.join(distRoot, 'ui'), { recursive: true });

// 1. Bundle MCP Server into a single zero-dependency ESM file
await esbuild.build({
  entryPoints: [path.join(buildRoot, 'src', 'server.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(distRoot, 'bin', 'server.mjs'),
  banner: {
    js: "import { createRequire as __agyCreateRequire } from 'node:module'; const require = __agyCreateRequire(import.meta.url);",
  },
});

// 2. Bundle Client App JS into memory and inline into single self-contained HTML
const clientResult = await esbuild.build({
  entryPoints: [path.join(buildRoot, 'src', 'client.mjs')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
});

const clientJs = clientResult.outputFiles[0].text;

// Extract existing <style> block from dist/ui/app.html or rebuild cleanly
const existingHtmlPath = path.join(distRoot, 'ui', 'app.html');
let styleBlock = '';
if (fs.existsSync(existingHtmlPath)) {
  const m = fs.readFileSync(existingHtmlPath, 'utf8').match(/<style>([\s\S]*?)<\/style>/);
  if (m) styleBlock = m[1];
}

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GPT 通信透视</title>
  <style>${styleBlock}</style>
</head>
<body>
  <div id="app"></div>
  <script>${clientJs}</script>
</body>
</html>`;

fs.writeFileSync(existingHtmlPath, html, 'utf8');
console.log('Rebuilt dist/bin/server.mjs and dist/ui/app.html successfully! HTML bytes:', Buffer.byteLength(html));
