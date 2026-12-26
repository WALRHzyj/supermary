#!/usr/bin/env node
// 零依赖静态服务器：node tools/serve.mjs [port]
// 仅用于本地开发/测试；生产环境把整个目录丢到任何静态托管即可。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

// 浏览器不认 .ts：服务器实时把 TypeScript 转成 JS（Node 24 内置，零依赖）。
// 仅支持可擦除语法 + transform 模式（enum / 参数属性也可用）。
process.removeAllListeners('warning');
process.on('warning', () => {});
const tsCache = new Map();
function tsToJs(file, src) {
  const hit = tsCache.get(file);
  if (hit && hit.src === src) return hit.js;
  const js = stripTypeScriptTypes(src, { mode: 'transform', sourceUrl: file });
  tsCache.set(file, { src, js });
  return js;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.PORT || 5173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
};

export function createStaticServer(root = ROOT) {
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/') rel = '/index.html';
      const file = path.normalize(path.join(root, rel));
      if (!file.startsWith(root)) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('404 ' + rel);
        return;
      }
      const ext = path.extname(file).toLowerCase();
      if (ext === '.ts') {
        const js = tsToJs(file, fs.readFileSync(file, 'utf8'));
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
        res.end(js);
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      res.writeHead(500); res.end(String(e && e.stack || e));
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createStaticServer().listen(PORT, '127.0.0.1', () => {
    console.log(`SuperMary dev server: http://127.0.0.1:${PORT}`);
  });
}
