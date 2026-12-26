// 极简 Chrome DevTools Protocol 客户端（零依赖，Node 24 内置 WebSocket/fetch）。
//
// 用法（见 tools/e2e.mjs 或 docs/CONTRACTS.md）：
//   import { launchChrome } from './cdp.mjs';
//   const b = await launchChrome({ url: base => `${base}/index.html?test=1` });
//   await b.waitFor('window.__GAME__ && window.__GAME__.state === "title"');
//   await b.shot('docs/shots/title.png');
//   await b.press('Enter');
//   await b.close();
//
// launchChrome() 做的事：
//   1. 用 tools/serve.mjs 的 createStaticServer() 在随机端口起静态服务器（root 默认为仓库根目录）；
//   2. 以 --headless=new + 临时 profile 启动本机 Chrome，从 DevToolsActivePort 读取调试端口；
//   3. 通过 /json/list 找到 page target，连上它的 WebSocket，启用 Page/Runtime/Log；
//   4. 固定视口（默认 1024×900，deviceScaleFactor=1），注册 console / 异常 / 日志收集器；
//   5. 导航到 url（字符串，或 (baseUrl) => url 的函数；缺省为 `${base}/index.html`）并等待 load 事件。
//
// 说明：favicon.ico 的 404 属于噪声，不计入 errors；其它资源 404 / 控制台 error / 未捕获异常
// 都会进 Browser.errors（e2e 以此判定失败）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from './serve.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

export const DEFAULT_VIEWPORT = { width: 1024, height: 900 };

export function findChrome() {
  for (const p of CHROME_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error('找不到 Chrome；请设置环境变量 CHROME_PATH');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 过滤不影响游戏判定的噪声错误（例如浏览器自动请求 favicon 的 404）。 */
export function isNoiseError(text) {
  if (!text) return false;
  if (/favicon\.ico/i.test(text)) return true;
  if (/net::ERR_ABORTED/.test(text)) return true;
  return false;
}

// ---------------- 原始 CDP 连接 ----------------

export class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        const hs = this.handlers.get(msg.method) || [];
        for (const h of hs) {
          try { h(msg.params); } catch (e) { /* 回调异常不影响 CDP 循环 */ }
        }
      }
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) reject(new Error('CDP 连接已关闭'));
      this.pending.clear();
    });
    ws.addEventListener('error', () => {
      for (const { reject } of this.pending.values()) reject(new Error('CDP WebSocket 错误'));
      this.pending.clear();
    });
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭: ' + method));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (e) { this.pending.delete(id); reject(e); }
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() { try { this.ws.close(); } catch {} }
}

function connectWS(url, timeout = 8000) {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(url); } catch (e) { reject(e); return; }
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('WS 连接超时: ' + url)); }, timeout);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WS 连接失败: ' + url)); });
  });
}

// ---------------- Browser 句柄 ----------------

export class Browser {
  constructor({ chrome, proc, profileDir, server, port, cdp, viewport, url }) {
    this.chrome = chrome;
    this.proc = proc;
    this.profileDir = profileDir;
    this.server = server;
    this.port = port;              // Chrome DevTools 调试端口
    this.baseUrl = `http://127.0.0.1:${server.address().port}`;
    this.cdp = cdp;                // 浏览器级连接（一般不用，页面级是 this.page）
    this.page = null;              // 页面级 CDP 连接
    this.target = null;
    this.viewport = viewport || { ...DEFAULT_VIEWPORT };
    this.url = url || '';
    this.logs = [];                // 页面的 console 输出（含 error）
    this.errors = [];              // 页面错误：console.error / 未捕获异常 / 资源加载失败（已过滤噪声）
    this.ignoredErrors = [];       // 被过滤的噪声错误（favicon 404 等）
    this.warnings = [];            // 测试基础设施的警告（不一定是游戏问题）
    this._stderr = '';
    this._closed = false;
    this._loadWaiters = [];
  }

  /** 从 /json/list 里挑出第一个可用的 page target（带重试，Chrome 刚启动时 endpoint 可能还没起来）。 */
  async _findPageTarget(timeout = 10000) {
    const t0 = Date.now();
    let lastErr = null;
    while (Date.now() - t0 < timeout) {
      if (this.proc && this.proc.exitCode !== null) {
        throw new Error(`Chrome 提前退出 (code=${this.proc.exitCode})：${this.stderrTail(800)}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        if (res.ok) {
          const list = await res.json();
          const t = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl)
            || list.find((x) => x.webSocketDebuggerUrl);
          if (t) return t;
        }
      } catch (e) { lastErr = e; }
      await sleep(60);
    }
    throw new Error('找不到可用的 page target' + (lastErr ? `（${lastErr.message}）` : '') + '：' + this.stderrTail(400));
  }

  /** 连接页面 target、注册事件收集器、固定视口、导航。 */
  async attachToPage(url, { waitLoad = true, loadTimeout = 15000 } = {}) {
    const t = await this._findPageTarget();
    this.target = t;
    const cdp = new CDP(await connectWS(t.webSocketDebuggerUrl));
    this.page = cdp;

    // 先注册事件监听，再 enable / navigate，避免漏掉早期错误。
    cdp.on('Page.loadEventFired', () => {
      const ws = this._loadWaiters.splice(0);
      for (const w of ws) w(true);
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      const text = (p.args || []).map((a) => {
        if (a.value !== undefined) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
        return a.description ?? a.unserializableValue ?? '';
      }).join(' ');
      this.logs.push(`[${p.type}] ${text}`);
      if (p.type === 'error' || p.type === 'assert') this._recordError(`console.${p.type}: ${text}`);
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      const desc = d.exception?.description || d.exception?.value || d.text || 'unknown exception';
      const where = d.url || d.scriptId ? ` @${d.url || 'script'}:${d.lineNumber ?? '?'}:${d.columnNumber ?? '?'}` : '';
      this._recordError(`EXCEPTION: ${desc}${where}`);
    });
    cdp.on('Log.entryAdded', (p) => {
      const e = p.entry || {};
      const text = `[${e.level}/${e.source || ''}] ${e.text || ''}${e.url ? ' ' + e.url : ''}`;
      this.logs.push(text);
      if (e.level === 'error') this._recordError(`LOG: ${e.text || ''}${e.url ? ' ' + e.url : ''}`);
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    // 固定视口（headless 的 --window-size 会扣掉浏览器边框高度，这里用 Emulation 精确覆盖）。
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: this.viewport.width, height: this.viewport.height,
        deviceScaleFactor: 1, mobile: false,
      });
    } catch (e) {
      this.warnings.push('setDeviceMetricsOverride 失败: ' + e.message);
    }

    if (url) await this.navigate(url, { waitLoad, timeout: loadTimeout });
    return cdp;
  }

  _recordError(text) {
    if (isNoiseError(text)) { this.ignoredErrors.push(text); return; }
    this.errors.push(text);
  }

  /** 导航到 url，并（默认）等待 load 事件。导航失败会抛错。 */
  async navigate(url, { waitLoad = true, timeout = 15000 } = {}) {
    const loaded = new Promise((resolve) => this._loadWaiters.push(resolve));
    const r = await this.page.send('Page.navigate', { url });
    if (r && r.errorText) throw new Error(`导航失败 ${url}: ${r.errorText}`);
    this.url = url;
    if (waitLoad) {
      const ok = await Promise.race([loaded, sleep(timeout).then(() => false)]);
      if (!ok) this.warnings.push(`等待 load 事件超时 ${timeout}ms: ${url}`);
    }
    return r;
  }

  /** 在页面里执行 JS 表达式并取回值（支持 Promise）。表达式抛错时抛出带堆栈的 Error。 */
  async eval(expr, opts = {}) {
    const r = await this.page.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: opts.awaitPromise !== false,
      returnByValue: opts.returnByValue !== false,
      userGesture: opts.userGesture !== false, // 允许 AudioContext 等需要用户手势的 API 启动
      replMode: false,
    });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('eval 失败: ' + (d.exception?.description || d.text) + ' :: ' + String(expr).slice(0, 200));
    }
    return r.result?.value;
  }

  /** 轮询表达式直到返回真值；超时抛出带最后值与最近错误的 Error。 */
  async waitFor(expr, timeout = 8000, label = '') {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      try {
        last = await this.eval(expr);
        if (last) return last;
      } catch (e) { last = e.message; }
      await sleep(40);
    }
    const tail = this.errors.slice(-5);
    throw new Error(`waitFor 超时 (${label || expr}): last=${JSON.stringify(last)}; pageErrors=${JSON.stringify(tail)}`);
  }

  /** 截图（PNG）到指定文件；返回文件路径。可用 clipSelector 只截某个元素（如 '#screen'）。 */
  async shot(file, { clipSelector } = {}) {
    const params = { format: 'png' };
    if (clipSelector) {
      const rect = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(clipSelector)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      })()`);
      if (rect && rect.width > 0 && rect.height > 0) {
        params.clip = { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 };
      }
    }
    const r = await this.page.send('Page.captureScreenshot', params);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    const buf = Buffer.from(r.data, 'base64');
    fs.writeFileSync(file, buf);
    return file;
  }

  /** 与 shot() 等价（契约里的示例用的是 screenshot）。 */
  async screenshot(file, opts) { return this.shot(file, opts); }

  /** 当前页面的 diagnostics 快照，供 __GAME__ 缺失时排查。 */
  async diag() {
    try {
      return await this.eval(`(() => ({
        href: location.href,
        title: document.title,
        readyState: document.readyState,
        hasGame: !!window.__GAME__,
        gameState: window.__GAME__ ? window.__GAME__.state : null,
        canvas: !!document.querySelector('canvas'),
        scripts: [...document.scripts].map(s => s.src || '(inline)'),
        bodyText: (document.body && document.body.innerText || '').slice(0, 300),
      }))()`);
    } catch (e) {
      return { error: e.message };
    }
  }

  // ---- 输入（真实键盘事件，通过 Input.dispatchKeyEvent 发给页面） ----
  async keyDown(code, key) {
    await this.page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown', code, key: key || code, windowsVirtualKeyCode: keyCode(code), nativeVirtualKeyCode: keyCode(code),
    });
  }
  async keyUp(code, key) {
    await this.page.send('Input.dispatchKeyEvent', {
      type: 'keyUp', code, key: key || code, windowsVirtualKeyCode: keyCode(code), nativeVirtualKeyCode: keyCode(code),
    });
  }
  /** 按下、保持 ms 毫秒、松开 */
  async hold(code, ms = 120, key) { await this.keyDown(code, key); await sleep(ms); await this.keyUp(code, key); }
  /** 短按（keyDown → ms → keyUp） */
  async press(code, ms = 80, key) { await this.hold(code, ms, key); }

  stderrTail(n = 600) { return this._stderr.slice(-n); }

  /** 关闭页面/Chrome/服务器，清理临时 profile。可重复调用。 */
  async close() {
    if (this._closed) return;
    this._closed = true;
    try { this.page && this.page.close(); } catch {}
    try {
      if (this.cdp && !this.cdp.closed) await Promise.race([this.cdp.send('Browser.close').catch(() => {}), sleep(300)]);
    } catch {}
    try { this.cdp && this.cdp.close(); } catch {}
    const proc = this.proc;
    if (proc && proc.exitCode === null) {
      try { proc.kill('SIGTERM'); } catch {}
      const exited = await Promise.race([new Promise((r) => proc.once('exit', () => r(true))), sleep(600).then(() => false)]);
      if (!exited) { try { proc.kill('SIGKILL'); } catch {} }
    }
    try { this.server && this.server.closeAllConnections?.(); } catch {}
    await new Promise((res) => { try { this.server ? this.server.close(() => res()) : res(); } catch { res(); } });
    for (let i = 0; i < 4; i++) {
      try { fs.rmSync(this.profileDir, { recursive: true, force: true }); break; } catch { await sleep(120); }
    }
  }
}

function keyCode(code) {
  const m = {
    Enter: 13, Escape: 27, Space: 32, Tab: 9, Backspace: 8,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, AltLeft: 18,
    KeyA: 65, KeyD: 68, KeyJ: 74, KeyK: 75, KeyL: 76, KeyM: 77, KeyP: 80, KeyS: 83, KeyW: 87, KeyX: 88, KeyZ: 90,
    Digit0: 48, Digit1: 49, Digit2: 50, Digit3: 51,
  };
  return m[code] || 0;
}

/**
 * 启动静态服务器 + 无头 Chrome 并打开页面。
 * @param {object} opts
 * @param {string} [opts.root]       静态服务器根目录（默认仓库根目录）
 * @param {string|((baseUrl:string)=>string)} [opts.url] 页面 URL；缺省 `${baseUrl}/index.html`
 * @param {string} [opts.path]       缺省页面路径（如 '/index.html?test=1'），与 opts.url 二选一
 * @param {{width:number,height:number}} [opts.viewport] 视口尺寸（默认 1024×900）
 * @param {number} [opts.launchTimeout] Chrome 启动超时（默认 20000ms）
 * @param {boolean} [opts.waitLoad]  是否等待 load 事件（默认 true）
 * @param {boolean} [opts.headless]  默认 true；false 用于本机可视化调试
 */
export async function launchChrome(opts = {}) {
  const root = path.resolve(opts.root || REPO_ROOT);
  const server = createStaticServer(root);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let url = opts.url;
  if (typeof url === 'function') url = url(base);
  if (!url) url = base + (opts.path || '/index.html');

  const chrome = findChrome();
  const viewport = { ...DEFAULT_VIEWPORT, ...(opts.viewport || {}) };
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'supermary-chrome-'));
  const headless = opts.headless !== false;
  const args = [
    ...(headless ? ['--headless=new'] : []),
    '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    // 视口由 Emulation.setDeviceMetricsOverride 精确设置；这里给个稍大的窗口兜底。
    `--window-size=${viewport.width},${viewport.height + 200}`,
    '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--disable-features=Translate,BackForwardCache',
    '--force-device-scale-factor=1', '--disable-dev-shm-usage',
    ...(opts.args || []),
    'about:blank',
  ];

  let proc;
  let stderr = '';
  const cleanupOnFail = async () => {
    try { proc && proc.kill('SIGKILL'); } catch {}
    try { server.closeAllConnections?.(); server.close(); } catch {}
    for (let i = 0; i < 3; i++) {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); break; } catch { await sleep(120); }
    }
  };

  try {
    proc = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    await cleanupOnFail();
    throw new Error('无法启动 Chrome: ' + e.message);
  }
  proc.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-8000); });
  proc.on('error', (e) => { stderr += '\n[spawn error] ' + e.message; });

  const launchTimeout = opts.launchTimeout ?? 20000;
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const t0 = Date.now();
  while (!fs.existsSync(portFile) || fs.readFileSync(portFile, 'utf8').trim() === '') {
    if (proc.exitCode !== null) {
      await cleanupOnFail();
      throw new Error(`Chrome 启动即退出 (code=${proc.exitCode}): ${stderr.slice(-1200)}`);
    }
    if (Date.now() - t0 > launchTimeout) {
      await cleanupOnFail();
      throw new Error(`Chrome 启动超时 (${launchTimeout}ms): ${stderr.slice(-1200)}`);
    }
    await sleep(50);
  }
  // DevToolsActivePort 第一行是端口，第二行是浏览器级 ws 路径（这里只用端口 + /json/list）。
  const dport = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0].trim());
  if (!dport || !Number.isFinite(dport)) {
    await cleanupOnFail();
    throw new Error('无法解析 DevToolsActivePort: ' + JSON.stringify(stderr.slice(-400)));
  }

  const b = new Browser({ chrome, proc, profileDir, server, port: dport, cdp: null, viewport, url });
  b._stderr = stderr;
  try {
    await b.attachToPage(url, { waitLoad: opts.waitLoad !== false, loadTimeout: opts.loadTimeout ?? 15000 });
  } catch (e) {
    e.message = `连接/导航失败（${url}）: ${e.message}`;
    await b.close();
    throw e;
  }
  return b;
}

// 直接运行：打开页面，等待一会儿，打印控制台/错误/诊断信息（排查用）。
//   node tools/cdp.mjs [url]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  let b;
  try {
    b = await launchChrome(target ? { url: target } : { path: '/index.html?test=1' });
    await sleep(2500);
    console.log('--- url ---'); console.log(b.url);
    console.log('--- logs ---'); console.log(b.logs.join('\n') || '(none)');
    console.log('--- errors ---'); console.log(b.errors.join('\n') || '(none)');
    console.log('--- diag ---'); console.log(JSON.stringify(await b.diag(), null, 2));
    if (process.argv.includes('--shot')) console.log('shot:', await b.shot(path.join(REPO_ROOT, 'docs/shots/manual-cdp.png')));
  } catch (e) {
    console.error('FAILED:', e.message);
    process.exitCode = 1;
  } finally {
    if (b) await b.close();
  }
}
