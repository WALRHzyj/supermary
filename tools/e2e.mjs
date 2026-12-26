#!/usr/bin/env node
// SuperMary 端到端测试（真实无头 Chrome + CDP 驱动整个 World 1-1 流程）。
//
//   node tools/e2e.mjs                # 完整跑一遍，截图存 docs/shots/，报告存 docs/shots/e2e-report.txt
//   node tools/e2e.mjs --headed       # 可视化调试（非 headless）
//   node tools/e2e.mjs --keep-open    # 跑完不关闭浏览器（配合 --headed 人工看最后一帧）
//   node tools/e2e.mjs --only=move    # 只跑名称匹配的步骤（调试用）
//   node tools/e2e.mjs --verbose      # 打印每一步的详细数据
//
// 设计要点：
//  - 页面启动后由 tools/cdp.mjs 内部的静态服务器提供（随机端口），不需要手动起 dev server。
//  - 确定性：加载后立即 __GAME__.pauseLoop(true)，之后所有帧推进都走 __GAME__.stepFrames(n)；
//    仅个别步骤用真实键盘事件（Enter 开始、方向键/跳跃键）验证 DOM 输入链路。
//  - 输入注入优先用 __GAME__.setInput(btn, down)（契约 §3），它绕过键盘但走同一 Input 类。
//  - 判定分三级：PASS（核心流程，失败 → 退出码 1）、WARN（非核心或对时序敏感，失败只计数并继续）、
//    FAIL（核心断言失败，继续跑完后续步骤以便一次看到所有问题）。
//  - __GAME__ 缺失（游戏尚未写完/加载失败）时：不抛栈，打印诊断（页面错误 + 缺失的模块），
//    写 report，退出码 1。这样 CI 能区分「游戏没加载」与「e2e 脚本自己崩了」。
//
// 退出码：0 = 全部 PASS/WARN；1 = 有 FAIL 或页面有未预期的错误；2 = 测试基础设施错误（Chrome 起不来等）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// E2E_ROOT 可让脚本对另一份仓库副本跑（自检/沙箱用）；正常情况就是仓库根目录。
const ROOT = path.resolve(process.env.E2E_ROOT || path.join(HERE, '..'));
const SHOTS = process.env.E2E_SHOTS ? path.resolve(process.env.E2E_SHOTS) : path.join(ROOT, 'docs', 'shots');
const REPORT = path.join(SHOTS, 'e2e-report.txt');

const argv = process.argv.slice(2);
const FLAGS = {
  headed: argv.includes('--headed'),
  keepOpen: argv.includes('--keep-open'),
  verbose: argv.includes('--verbose'),
  only: (argv.find((a) => a.startsWith('--only=')) || '').slice('--only='.length) || '',
};

// 关卡坐标常量（与 src/game/level.ts 同步；改关卡时这里也跟着改）
const TILE = 16;
const GROUND_Y = 13 * TILE;        // 208
const START_X = 3 * TILE + 8;      // 56
const QBLOCK_COIN_X = 16 * TILE + 8;   // 264：问号块 (16,9) 金币
const QBLOCK_MUSH_X = 21 * TILE + 8;   // 344：问号块 (21,9) 蘑菇
const PIT1_X = 69 * TILE + 8;          // 1112：第一个坑（69-70 列）
const FLAG_X = 197 * TILE + 8;         // 3160：旗杆（198 列）左侧

// ---------------------------------------------------------------- 报告/断言框架
const results = [];        // { id, name, status: 'PASS'|'FAIL'|'WARN'|'SKIP', detail, ms }
const shotFiles = new Set();
let currentStep = null;

function log(...a) { if (FLAGS.verbose) console.log('   ', ...a); }

async function step(id, name, fn, { optional = false } = {}) {
  if (FLAGS.only && !id.includes(FLAGS.only) && !name.includes(FLAGS.only)) {
    results.push({ id, name, status: 'SKIP', detail: '--only 过滤', ms: 0, notes: [] });
    return;
  }
  const t0 = Date.now();
  const rec = { id, name, status: 'PASS', detail: '', ms: 0, notes: [], errors: [] };
  results.push(rec);
  currentStep = rec;
  const errBefore = b ? b.errors.length : 0;
  try {
    await fn(rec);
    if (rec.status === 'PASS' && rec.notes.length) rec.detail = rec.notes.join('; ');
  } catch (e) {
    if (optional) {
      rec.status = 'WARN';
      rec.detail = `WARN: ${e.message}`;
    } else {
      rec.status = 'FAIL';
      rec.detail = e.message;
    }
  }
  // 收集本步新出现的页面错误（window.onerror / console.error / 异常 / __GAME__.errors），计入报告的 PAGE ERRORS。
  if (b) {
    for (let i = errBefore; i < b.errors.length; i++) rec.errors.push(b.errors[i]);
    try {
      const g = await snapshot();
      if (g && Array.isArray(g.errors)) {
        for (let i = seenGameErrors; i < g.errors.length; i++) {
          const msg = 'window: ' + g.errors[i];
          rec.errors.push(msg);
          if (!b.errors.includes(msg)) b.errors.push(msg);
        }
        seenGameErrors = Math.max(seenGameErrors, g.errors.length);
      }
    } catch { /* 页面可能已经崩了，忽略 */ }
  }
  rec.ms = Date.now() - t0;
  const tag = rec.status.padEnd(4);
  const line = `[${tag}] ${id} ${name}${rec.detail ? ' — ' + rec.detail : ''} (${rec.ms}ms)`;
  const extra = rec.status === 'PASS' ? '' : (rec.notes.length ? ' | ' + rec.notes.join('; ') : '');
  console.log(line + extra + (rec.errors.length ? ` | ${rec.errors.length} page error(s)` : ''));
  currentStep = null;
}

/** 断言。optional=true 时失败 → WARN（不导致退出码 1）。 */
function check(cond, msg, { optional = false } = {}) {
  if (cond) return true;
  if (optional) {
    if (currentStep) { currentStep.status = currentStep.status === 'FAIL' ? 'FAIL' : 'WARN'; currentStep.notes.push('WARN: ' + msg); }
    log('WARN', msg);
    return false;
  }
  throw new Error(msg);
}

/** 软警告：记录但不改变 PASS；只用于「记录信息」。 */
function note(msg) { if (currentStep) currentStep.notes.push(msg); }

function warn(msg) {
  if (currentStep) {
    if (currentStep.status !== 'FAIL') currentStep.status = 'WARN';
    currentStep.notes.push('WARN: ' + msg);
  }
  log('WARN', msg);
}

// ---------------------------------------------------------------- 页面操作辅助
let b = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 执行页面 JS 并返回结果。 */
const ev = (expr) => b.eval(expr);

/** 读取 __GAME__ 的完整快照（一次 eval 取回，避免多次往返的状态漂移）。 */
function snapshot() {
  return ev(`(() => {
    const g = window.__GAME__;
    if (!g) return null;
    const p = g.player || {};
    return {
      state: g.state, frame: g.frame,
      player: { x: p.x, y: p.y, vx: p.vx, vy: p.vy, big: p.big, weapon: p.weapon, lives: p.lives,
                score: p.score, coins: p.coins, onGround: p.onGround, prone: p.prone, star: p.star, invuln: p.invuln,
                h: p.h, w: p.w, dead: p.dead },
      enemies: (g.enemies || []).map(e => ({ ...e })),
      items: (g.items || []).map(i => ({ ...i })),
      bullets: (g.bullets || []).map(x => ({ ...x })),
      time: g.time, checkpoint: g.checkpoint, camX: g.camX,
      errors: (g.errors || []).slice(),
    };
  })()`);
}

/** 暂停 rAF 循环（确定性步进的前提）。 */
async function pauseLoop() { await ev('window.__GAME__.pauseLoop(true); 1'); }

/** 推进 n 帧（要求循环已暂停；若未暂停则先暂停）。 */
async function stepFrames(n) {
  await ev(`window.__GAME__.stepFrames(${Math.max(0, n | 0)}); 1`);
}

const BTNS = ['left', 'right', 'up', 'down', 'jump', 'fire', 'sprint', 'start', 'pause'];
const inputCache = {};
// 记录每个按钮在页面上「可能」的状态，只在变化时调用 setInput，减少往返。
const inputDirty = new Set(BTNS);

async function setInputs(want = {}) {
  for (const btn of BTNS) {
    const w = !!want[btn];
    if (inputDirty.has(btn) || !!inputCache[btn] !== w) {
      await ev(`window.__GAME__.setInput(${JSON.stringify(btn)}, ${w}); 1`);
      inputCache[btn] = w;
      inputDirty.delete(btn);
    }
  }
}

/** 一次性设置若干输入（btn → down），其余按钮全部松开，然后推进 n 帧。保持「按住」语义，调用方用 clearInput()。 */
async function framesWithInput(n, input) {
  await setInputs(input);
  await stepFrames(n);
}

async function clearInput() {
  for (const btn of BTNS) {
    if (inputCache[btn] !== false) {
      await ev(`window.__GAME__.setInput(${JSON.stringify(btn)}, false); 1`);
      inputCache[btn] = false;
    }
    inputDirty.add(btn);
  }
}

/** 传送到世界 x（落在该列最近的地面），清输入并同步镜头。 */
async function skipTo(x) {
  await clearInput();
  await ev(`window.__GAME__.skipTo(${x}); 1`);
  await stepFrames(1);
}

/** 开一局新游戏（或重开当前局）：state → play，lives=3、score=0、coins=0、镜头回到 0、刷新点指针重置。 */
async function newRun({ invincible = false } = {}) {
  await clearInput();
  await pauseLoop();
  await ev('window.__GAME__.setInvincible(false); 1');
  await ev('window.__GAME__.startGame(); 1');
  await stepFrames(2);
  await ev(`window.__GAME__.setInvincible(${invincible}); 1`);
  const s = await snapshot();
  if (s.state !== 'play') throw new Error(`newRun 后 state 应为 play，实际 ${s.state}`);
  return s;
}

/**
 * 走到目标世界 x 并停稳。带提前刹车：地面反向键 SKID_DECEL≈0.22 / 松键 FRICTION≈0.085。
 * 实测：v²/(2*0.22) 的反向脉冲 + 停稳，可精确停在 ±1px 内（用于站在方块正下方顶块）。
 * 若被地形挡住（pipe/阶梯）会超时返回当前 x，调用方需自己 hop（见 walkToAcross）。
 */
async function walkTo(targetX, { maxFrames = 360, tolerance = 1.2, hopIfBlocked = false } = {}) {
  let s = await snapshot();
  let hop = 0, blocked = 0;
  for (let f = 0; f < maxFrames; f++) {
    const d = targetX - s.player.x;
    const v = s.player.vx || 0;
    if (Math.abs(d) <= tolerance && Math.abs(v) < 0.06) break;
    if (s.state !== 'play') break;
    let input = {};
    if (Math.abs(d) <= tolerance) {
      // 已经到位但还有速度：反向点刹
      if (v > 0.06) input.left = true; else if (v < -0.06) input.right = true;
    } else if (d > 0) {
      const stop = (v * v) / (2 * 0.22) + 1.2;
      if (v > 0.2 && d <= stop) { if (v > 0.42) input.left = true; } // 反向刹车（压到 0 后下一帧再判断）
      else input.right = true;
    } else {
      const stop = (v * v) / (2 * 0.22) + 1.2;
      if (v < -0.2 && -d <= stop) { if (v < -0.42) input.right = true; }
      else input.left = true;
    }
    // 可选：被地形挡住时小跳过去（pipe 等）
    if (hopIfBlocked) {
      const moving = input.right || input.left;
      if (hop > 0) { hop--; input.jump = s.player.vy < 0 || s.player.onGround; }
      else if (moving && s.player.onGround && Math.abs(v) < 0.2) {
        blocked++;
        if (blocked > 6) { hop = 24; input.jump = true; blocked = 0; }
      } else if (moving) blocked = 0;
    }
    await framesWithInput(1, input);
    s = await snapshot();
  }
  // 停稳
  for (let f = 0; f < 20 && Math.abs((await snapshot()).player.vx || 0) > 0.02; f++) await framesWithInput(1, {});
  await clearInput();
  return await snapshot();
}

/** 追一个道具/目标 x（每帧读位置调整方向），直到 done(snap) 为真。 */
async function chaseUntil(done, maxFrames = 900, getTargetX = (s) => {
  const m = s.items.find((it) => it.kind === 'mushroom') || s.items.find((it) => it.kind === 'weapon');
  return m ? m.x : null;
}) {
  let s = await snapshot();
  for (let f = 0; f < maxFrames; f += 2) {
    if (done(s)) return { ok: true, snap: s, frames: f };
    const tx = getTargetX(s);
    const input = {};
    if (tx != null) {
      const d = tx - s.player.x;
      if (Math.abs(d) > 4) { if (d > 0) input.right = true; else input.left = true; }
    } else if (f > 80) {
      return { ok: done(s), snap: s, frames: f };
    }
    await framesWithInput(2, input);
    s = await snapshot();
  }
  await clearInput();
  return { ok: done(s), snap: s, frames: maxFrames };
}

/** 顶某个方块列（站在正下方，连跳到 items 出现某类道具或 coins 增加）。返回 {ok, snap}。 */
async function bumpBlockAt(tx, kind, { tries = 4, maxJumpFrames = 58 } = {}) {
  let s = await snapshot();
  const saw = (x) => {
    if (kind === 'mushroom') return x.items.some((it) => it.kind === 'mushroom' || it.kind === 'oneup');
    if (kind === 'weapon') return x.items.some((it) => it.kind === 'weapon' || it.kind === 'flower' || it.kind === 'star');
    return x.items.length > 0;
  };
  for (let t = 0; t < tries; t++) {
    if (saw(s)) return { ok: true, snap: s };
    await ev('window.__GAME__.setInput("jump", true); 1');
    for (let i = 0; i < maxJumpFrames; i++) {
      await stepFrames(1);
      s = await snapshot();
      if (saw(s)) { await ev('window.__GAME__.setInput("jump", false); 1'); return { ok: true, snap: s }; }
      if (s.player.onGround && i > 25) break;
    }
    await ev('window.__GAME__.setInput("jump", false); 1');
    await stepFrames(18);
    s = await snapshot();
  }
  return { ok: saw(s), snap: s };
}

/** 记录错误：把 __GAME__.errors 里新出现的错误并入（每步结束时调用）。 */
let seenGameErrors = 0;
async function collectGameErrors() {
  const s = await snapshot();
  if (!s || !Array.isArray(s.errors)) return;
  for (let i = seenGameErrors; i < s.errors.length; i++) {
    const msg = s.errors[i];
    if (!b.errors.includes('window: ' + msg)) b.errors.push('window: ' + msg);
  }
  seenGameErrors = Math.max(seenGameErrors, s.errors.length);
}

/** 截图（同时校验文件存在且是合法 PNG）。 */
async function shot(name) {
  const file = path.join(SHOTS, name);
  await b.shot(file);
  const buf = fs.readFileSync(file);
  if (buf.length < 200 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`截图无效: ${name} (${buf.length} bytes)`);
  shotFiles.add(name);
  return { file, bytes: buf.length, w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

/** 在页面里轮询一个谓词（基于 snapshot），直到为真或超时（帧数用 stepFrames 驱动）。 */
async function stepUntil(pred, maxFrames, { batch = 1, input = null, label = '' } = {}) {
  let snap = await snapshot();
  let done = 0;
  while (done < maxFrames) {
    if (pred(snap)) return { ok: true, snap, frames: done };
    if (input) await framesWithInput(batch, input);
    else await stepFrames(batch);
    done += batch;
    snap = await snapshot();
  }
  return { ok: pred(snap), snap, frames: done, label };
}

/** 玩家脚底中心与某点水平距离 */
const dx = (s, x) => Math.abs(s.player.x - x);

// ---------------------------------------------------------------- 主流程
async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  console.log('SuperMary E2E — World 1-1 (real headless Chrome via CDP)');
  console.log('flags:', JSON.stringify(FLAGS));

  // ---- 0. 启动浏览器 + 加载页面（基础设施失败 → 退出码 2） ----
  try {
    b = await launchChrome({
      root: ROOT,
      url: (base) => `${base}/index.html?test=1`,
      headless: !FLAGS.headed,
      viewport: { width: 1024, height: 900 },
    });
  } catch (e) {
    console.error('基础设施错误：无法启动/连接 Chrome：' + e.message);
    writeReport(null, ['基础设施错误: ' + e.message]);
    process.exitCode = 2;
    return;
  }
  console.log(`browser up: page=${b.url} (chrome ${b.chrome.split('/').pop()})`);

  // 加载阶段：等 __GAME__。为了给出「游戏未完成」的清晰诊断，先等待再快照。
  let loaded = false;
  try {
    await b.waitFor('!!(window.__GAME__)', 8000, '__GAME__ 存在');
    loaded = true;
  } catch (e) {
    loaded = false;
  }

  if (!loaded) {
    // ---- 降级路径：__GAME__ 缺失 ----
    await reportMissingGame();
    return;
  }

  // 页面自身错误收集（契约：__GAME__.errors）。加载期间如果有错误，标题步骤会判 FAIL。
  let errorsAtLoad = (await snapshot()).errors;

  // ---- a. 标题画面 ----
  await step('a-title', '加载页面 → state=title，无页面错误', async (rec) => {
    await pauseLoop();
    await b.waitFor('window.__GAME__.state === "title"', 5000, 'state=title');
    const s = await snapshot();
    check(s.state === 'title', `state 应为 title，实际 ${s.state}`);
    check(s.player && Number.isFinite(s.player.x), 'player 应存在');
    check(s.player.lives === 3, `初始 lives 应为 3，实际 ${s.player.lives}`);
    check(s.player.weapon === 'normal', `初始 weapon 应为 normal(RIFLE)，实际 ${s.player.weapon}`);
    check(errorsAtLoad.length === 0, `加载期间页面错误: ${errorsAtLoad.join(' | ')}`);
    check(b.errors.length === 0, `浏览器捕获的错误: ${b.errors.slice(0, 5).join(' | ')}`);
    const sh = await shot('01-title.png');
    note(`shot 01-title.png ${sh.w}x${sh.h} ${sh.bytes}B`);
  });

  // ---- b. 开始游戏（用真实键盘 Enter） ----
  await step('b-start', '按 Enter 开始 → state=play', async (rec) => {
    // 真实键盘：Enter 应触发 window keydown → Input → start。
    // 注意：loop 已暂停，所以按键后要用 stepFrames 推进让 world.step() 消费 justPressed('start')。
    await b.keyDown('Enter');
    await stepFrames(2);
    await b.keyUp('Enter');
    let s = await snapshot();
    if (s.state !== 'play') {
      // 真实键盘在无头/失焦时可能不可靠：记录 WARN 后用 startGame() 兜底，保证后续步骤能跑。
      warn(`真实 Enter 键未开始游戏（state=${s.state}），回退到 __GAME__.startGame()`);
      await ev('window.__GAME__.startGame(); 1');
      await stepFrames(2);
      s = await snapshot();
    }
    check(s.state === 'play', `state 应为 play，实际 ${s.state}`);
    await stepFrames(2);
    const sh = await shot('02-play.png');
    note(`shot 02-play.png ${sh.w}x${sh.h} ${sh.bytes}B`);
  });

  // ---- c. 初始位置/状态（新开一局保证确定性） ----
  await step('c-initial', '玩家位于出生点、站在地面、lives=3、weapon=RIFLE', async (rec) => {
    const s0 = await newRun();
    check(Math.abs(s0.player.x - START_X) <= 12, `x 应在 ${START_X} 附近，实际 ${s0.player.x}`);
    check(Math.abs(s0.player.y - GROUND_Y) <= 2, `y 应在地面 ${GROUND_Y}，实际 ${s0.player.y}`);
    check(s0.player.onGround === true, 'onGround 应为 true');
    check(s0.player.lives === 3, `lives 应为 3，实际 ${s0.player.lives}`);
    check(s0.player.weapon === 'normal', `weapon 应为 normal，实际 ${s0.player.weapon}`);
    check(s0.player.big === false, '开局应为小身（big=false）');
    check(s0.player.coins === 0, `开局 coins 应为 0，实际 ${s0.player.coins}`);
    note(`x=${s0.player.x} y=${s0.player.y} lives=${s0.player.lives} weapon=${s0.player.weapon}`);
  });

  // ---- d. 移动：确定性 setInput + 真实键盘 ----
  await step('d-move', '按住右 60 帧 → x 增加 > 40px；真实键盘也能移动', async (rec) => {
    await newRun();
    await stepFrames(5);
    const s0 = await snapshot();
    await framesWithInput(60, { right: true });
    await clearInput();
    const s1 = await snapshot();
    const moved = s1.player.x - s0.player.x;
    check(moved > 40, `60 帧右移应 > 40px，实际 ${moved.toFixed(1)}px (x ${s0.player.x.toFixed(1)} → ${s1.player.x.toFixed(1)})`);
    note(`setInput 60 帧位移 ${moved.toFixed(1)}px`);

    // 真实键盘：松开循环让 rAF 跑，keyDown → 等 380ms → keyUp
    await ev('window.__GAME__.pauseLoop(false); 1');
    await sleep(80);
    const k0 = await snapshot();
    await b.keyDown('ArrowRight');
    await sleep(380);
    await b.keyUp('ArrowRight');
    await sleep(80);
    const k1 = await snapshot();
    await pauseLoop();
    const kmoved = k1.player.x - k0.player.x;
    if (kmoved > 5) note(`真实键盘位移 ${kmoved.toFixed(1)}px`);
    else warn(`真实键盘 ArrowRight 位移仅 ${kmoved.toFixed(1)}px（无头环境键盘可能被忽略）`);
    // 不把键盘移动当硬性断言：核心移动能力已由 setInput 路径验证（契约明确 setInput 可用于确定性测试）。
  });

  // ---- e. 跳跃 ----
  await step('e-jump', '跳跃：vy<0、y 降低、落地后 onGround=true、跳高 > 20px', async (rec) => {
    await newRun();
    const g = await snapshot();
    await ev('window.__GAME__.setInput("jump", true); 1');
    await stepFrames(3);
    const air = await snapshot();
    check(air.player.vy < 0, `起跳后 vy 应 < 0，实际 ${air.player.vy}`);
    check(air.player.y < g.player.y - 2, `起跳后 y 应上升，实际 ${g.player.y} → ${air.player.y}`);
    check(air.player.onGround === false, '起跳后 onGround 应为 false');
    let minY = air.player.y;
    for (let i = 0; i < 30; i++) {
      await stepFrames(1);
      const s = await snapshot();
      minY = Math.min(minY, s.player.y);
    }
    await ev('window.__GAME__.setInput("jump", false); 1');
    const land = await stepUntil((s) => s.player.onGround, 90);
    check(land.ok, '跳跃后应落回地面（onGround=true）');
    const rise = g.player.y - minY;
    note(`跳高 ${rise.toFixed(1)}px (y ${g.player.y} → ${minY.toFixed(1)})`);
    check(rise > 20, `跳跃高度应 > 20px，实际 ${rise.toFixed(1)}px`);
  });

  // ---- f. 问号块 (16,9) 出金币 ----
  // 注意 skipTo(x) 的落点算法：取该列从第 2 行往下的第一个实心块顶面。
  // 所以不能直接 skipTo(问号块正下方)（会站到方块顶上）；要落在下一格的地面再走过去。
  await step('f-qblock-coin', '顶问号块 (16,9) → coins 0 → ≥1', async (rec) => {
    await newRun();
    // 落在 15 列（干净地面），走到方块正下方（x=264），再起跳。
    await skipTo(15 * TILE + 8);
    let s = await walkTo(QBLOCK_COIN_X, { maxFrames: 120, tolerance: 2 });
    check(Math.abs(s.player.x - QBLOCK_COIN_X) <= 4, `应走到方块正下方 x=${QBLOCK_COIN_X}，实际 ${s.player.x}`);
    await stepFrames(3);
    const c0 = (await snapshot()).player.coins;
    check(c0 === 0, `开始顶块前 coins 应为 0，实际 ${c0}`);
    await ev('window.__GAME__.setInput("jump", true); 1');
    let hit = false;
    for (let i = 0; i < 60 && !hit; i++) {
      await stepFrames(1);
      const x = await snapshot();
      if (x.player.coins > c0) hit = true;
    }
    await ev('window.__GAME__.setInput("jump", false); 1');
    const after = await snapshot();
    check(after.player.coins > c0, `顶问号块后 coins 应增加（${c0} → ${after.player.coins}；player y=${after.player.y.toFixed(1)}）`);
    note(`coins ${c0} → ${after.player.coins}, score=${after.player.score}`);
    await stepFrames(15);
  });

  // ---- g. 问号块 (21,9) 出蘑菇并吃掉（变大） ----
  // 五连布局 (20..24, 9)：B ? B ? B；站到 21 列正下方（20/21 之间也可以，但必须保证顶到 (21,9)）。
  // 做法：落在 19 列，向右走到 x≈344（21 列中心）再跳。
  await step('g-mushroom', '顶蘑菇块 (21,9) → 蘑菇冒出/移动 → 吃到后 big=true', async (rec) => {
    await newRun({ invincible: true }); // 防止追蘑菇时被途中敌人打断
    await skipTo(19 * TILE + 8);
    let s = await walkTo(QBLOCK_MUSH_X, { maxFrames: 150, tolerance: 2 });
    check(Math.abs(s.player.x - QBLOCK_MUSH_X) <= 4, `应走到蘑菇块正下方 x=${QBLOCK_MUSH_X}，实际 ${s.player.x}`);
    await stepFrames(3);
    const before = await snapshot();
    let sawItem = false;
    for (let tries = 0; tries < 5 && !sawItem; tries++) {
      // 每次重试先回到方块正下方并停稳，保证起跳时没有水平速度
      await clearInput();
      await framesWithInput(20, {});
      let s0 = await snapshot();
      if (Math.abs(s0.player.x - QBLOCK_MUSH_X) > 2) {
        await walkTo(QBLOCK_MUSH_X, { maxFrames: 40, tolerance: 1 });
        await framesWithInput(10, {});
      }
      await ev('window.__GAME__.setInput("jump", true); 1');
      for (let i = 0; i < 55; i++) {
        await stepFrames(1);
        const x = await snapshot();
        if (x.items.some((it) => it.kind === 'mushroom')) { sawItem = true; break; }
        if (x.player.onGround && i > 25) break;
      }
      await ev('window.__GAME__.setInput("jump", false); 1');
      await stepFrames(18);
      if (!sawItem) { const x = await snapshot(); if (x.items.some((it) => it.kind === 'mushroom')) sawItem = true; }
      // 如果玩家落在了砖块顶上，往左走出再落回地面，准备重试
      const s1 = await snapshot();
      if (!sawItem && s1.player.y < 200) { await framesWithInput(40, { left: true }); await framesWithInput(40, {}); }
    }
    let s1 = await snapshot();
    check(sawItem || s1.items.some((it) => it.kind === 'mushroom'),
      `顶 (21,9) 后应出现 mushroom 道具（items=${JSON.stringify(s1.items)}，player x=${s1.player.x.toFixed(0)} y=${s1.player.y.toFixed(0)}）`);
    // 等蘑菇冒出（emerge 20 帧）并开始向右走
    await stepFrames(36);
    await shot('03a-mushroom.png');

    // 控制器：追蘑菇；蘑菇在方块上向右走 → 会从方块右缘掉到地面；玩家在地面追它。
    let got = false;
    for (let f = 0; f < 900; f += 2) {
      const x = await snapshot();
      if (x.player.big) { got = true; break; }
      const m = x.items.find((it) => it.kind === 'mushroom');
      if (!m) {
        // 道具消失（掉坑/被吃）：若还没变大，继续等几帧看是否刚被吃
        if (x.player.big) { got = true; break; }
        if (f > 60) break;
        await stepFrames(2);
        continue;
      }
      const d = m.x - x.player.x;
      const input = {};
      // 蘑菇在玩家上方（还在方块上）：不要急着跳，等它掉下来；同时调整水平位置对准
      if (Math.abs(d) > 4) { if (d > 0) input.right = true; else input.left = true; }
      await framesWithInput(2, input);
    }
    await clearInput();
    const s2 = await snapshot();
    got = got || s2.player.big;
    check(got, `追到蘑菇后 player.big 应为 true（当前 ${s2.player.big}, items=${JSON.stringify(s2.items)}, p=${s2.player.x.toFixed(0)},${s2.player.y.toFixed(0)}）`);
    if (got) check(s2.player.h === 24, `变身后高度应为 24，实际 ${s2.player.h}`);
    await ev('window.__GAME__.setInvincible(false); 1');
    await stepFrames(8);
    const sh = await shot('03-big.png');
    note(`shot 03-big.png ${sh.w}x${sh.h}; big=${s2.player.big} h=${s2.player.h} score=${s2.player.score}`);
  }, { optional: true });

  // ---- h. 踩 Goomba ----
  // 最近的 goomba 在 tx=24（触发 triggerX=14*16=224），但镜头右缘 ≈ 玩家x+156，
  // 跳过 17 列后第一个刷出来的是 tx=34 的 soldier（同一触发窗口先到先刷）。
  // 所以直接用真实物理把一只 goomba 放到玩家面前（不入关卡刷新表，不影响其它步骤），
  // 验证「从上方落下踩扁 → 回弹 + 100 分 → 变扁帧 → 消失」。
  await step('h-goomba-stomp', '从上方踩 goomba：回弹 + score +100 + 变扁后消失', async (rec) => {
    await newRun({ invincible: false });
    await skipTo(10 * TILE + 8);
    const score0 = (await snapshot()).player.score;
    // 把一只 goomba 放到玩家右前方 24px（脚底贴地），让它朝玩家走来
    await ev(`(() => {
      const w = window.__GAME_WORLD__;
      const p = w.player;
      w.spawnEnemy('goomba', p.x + 28, p.y, -1);
      return 1;
    })()`);
    let s = await snapshot();
    check(s.enemies.some((e) => e.type === 'goomba'), '应生成 goomba');
    // 控制器：原地直上直下跳。长按跳滞空 ≈ 51 帧，goomba 走 0.4*51 ≈ 20px；
    // 在 20~27px 距离起跳、空中不按方向键，落地时它正好走到脚下 → 落点踩头。
    let stomped = false, sawFlat = false, minDist = 1e9, jumped = false;
    for (let f = 0; f < 400 && !stomped; f++) {
      s = await snapshot();
      if (s.player.score >= score0 + 100) { stomped = true; break; }
      // 只盯最近的那只（关卡自带的 goomba 在远处慢慢走来，不算）
      const g = s.enemies.filter((e) => e.type === 'goomba' && e.state !== 'flat' && e.state !== 'dead')
        .sort((a, b) => Math.abs(a.x - s.player.x) - Math.abs(b.x - s.player.x))[0];
      if (!g || Math.abs(g.x - s.player.x) > 80) { if (s.player.score >= score0 + 100) stomped = true; break; await stepFrames(1); continue; }
      const d = g.x - s.player.x;
      minDist = Math.min(minDist, Math.abs(d));
      const input = {};
      if (s.player.onGround) {
        jumped = false;
        if (Math.abs(d) >= 19 && Math.abs(d) <= 27) { input.jump = true; jumped = true; }
      } else if (jumped) {
        input.jump = s.player.vy < 0; // 上升期按住，下落期松开
      }
      await framesWithInput(1, input);
    }
    await clearInput();
    s = await snapshot();
    if (!stomped) {
      warn(`未能在 400 帧内踩到 goomba（最近距离 ${minDist.toFixed(0)}px，score ${score0}→${s.player.score}，enemies=${JSON.stringify(s.enemies.slice(0, 3))}）`);
      return;
    }
    await shot('05a-stomp.png');
    // 找 flat 帧（踩扁后 20 帧内 enemy state=flat）
    for (let i = 0; i < 6; i++) { s = await snapshot(); if (s.enemies.some((e) => e.type === 'goomba' && e.state === 'flat')) { sawFlat = true; break; } await stepFrames(1); }
    check(s.player.score >= score0 + 100, `踩 goomba 后 score 应 +100（${score0} → ${s.player.score}）`);
    check(sawFlat || !s.enemies.some((e) => e.type === 'goomba'), '踩后 goomba 应处于变扁状态或已消失');
    note(`score ${score0} → ${s.player.score}; sawFlat=${sawFlat}`);
    // 等变扁动画结束 → 消失（只检查玩家附近那只）
    await stepFrames(30);
    s = await snapshot();
    check(!s.enemies.some((e) => e.type === 'goomba' && Math.abs(e.x - s.player.x) < 80), '变扁 20 帧后 goomba 应被移除');
  });

  // ---- i1. 射击：普通子弹 ----
  await step('i1-fire', '按住 fire 30 帧 → 出现玩家子弹（vx>0）', async (rec) => {
    await newRun();
    await stepFrames(5);
    let sawBullet = false;
    let bulletInfo = '';
    await ev('window.__GAME__.setInput("fire", true); 1');
    for (let i = 0; i < 30; i++) {
      await stepFrames(1);
      const s = await snapshot();
      const pb = s.bullets.find((x) => x.kind === 'bullet');
      if (pb) { sawBullet = true; bulletInfo = `x=${pb.x.toFixed(0)} y=${pb.y.toFixed(0)} vx=${pb.vx} vy=${pb.vy}`; break; }
    }
    await ev('window.__GAME__.setInput("fire", false); 1');
    check(sawBullet, '按住 fire 30 帧内应出现至少一发玩家子弹');
    note(`bullet ${bulletInfo}`);
  });

  // ---- i2. 八方向：向上瞄准 + 开火 → vy < 0 ----
  await step('i2-aim-up', '按 up + fire → 子弹向上（vy<0）', async (rec) => {
    await newRun();
    await stepFrames(5);
    await ev('window.__GAME__.setInput("up", true); window.__GAME__.setInput("fire", true); 1');
    let upBullet = null;
    for (let i = 0; i < 20; i++) {
      await stepFrames(1);
      const s = await snapshot();
      const ub = s.bullets.find((x) => x.kind === 'bullet' && x.vy < -0.5);
      if (ub) { upBullet = ub; break; }
    }
    await ev('window.__GAME__.setInput("up", false); window.__GAME__.setInput("fire", false); 1');
    check(!!upBullet, '按 up+fire 后应出现 vy<0 的子弹');
    note(`up bullet vx=${upBullet.vx.toFixed(2)} vy=${upBullet.vy.toFixed(2)}`);
  });

  // ---- i3. 卧倒 ----
  await step('i3-prone', '按住 down → player.prone=true（松开恢复）', async (rec) => {
    await newRun();
    await ev('window.__GAME__.setInput("down", true); 1');
    await stepFrames(4);
    let s = await snapshot();
    check(s.player.prone === true, `按住 down 后 prone 应为 true，实际 ${s.player.prone}`);
    await shot('04-prone.png');
    await ev('window.__GAME__.setInput("down", false); 1');
    await stepFrames(4);
    s = await snapshot();
    check(s.player.prone === false, `松开 down 后 prone 应恢复 false，实际 ${s.player.prone}`);
  });

  // ---- i4. 打碎砖块 ----
  // 砖块 (20,9)：小身顶不碎（只 bump），子弹平射（y≈196）打不到 y=144..160 的砖。
  // 方案 A（更接近玩法）：先用 (21,9) 蘑菇变大，然后从下方顶碎砖块 (20,9) —— 重装主角顶砖即碎（+50）。
  // 方案 B：跳起在砖块高度平射。这里用 A（确定性更高，也为 g 步做交叉验证）。
  await step('i4-brick', '重装主角顶碎砖块 (20,9)：score+50 或瓦片变空', async (rec) => {
    await newRun({ invincible: true });
    // 先把 (21,9) 蘑菇顶出来吃掉，变大
    await skipTo(19 * TILE + 8);
    await walkTo(QBLOCK_MUSH_X, { maxFrames: 150, tolerance: 2 });
    await stepFrames(2);
    let sawMush = false;
    for (let tries = 0; tries < 4 && !sawMush; tries++) {
      await ev('window.__GAME__.setInput("jump", true); 1');
      for (let i = 0; i < 55; i++) {
        await stepFrames(1);
        const x = await snapshot();
        if (x.items.some((it) => it.kind === 'mushroom')) { sawMush = true; break; }
        if (x.player.onGround && i > 25) break;
      }
      await ev('window.__GAME__.setInput("jump", false); 1');
      await stepFrames(18);
      if (!sawMush) { const x = await snapshot(); if (x.items.some((it) => it.kind === 'mushroom')) sawMush = true; }
    }
    let s = await snapshot();
    if (!sawMush && !s.items.some((it) => it.kind === 'mushroom')) {
      warn(`i4 前置失败：未顶出蘑菇（items=${JSON.stringify(s.items)}）`); await ev('window.__GAME__.setInvincible(false); 1'); return;
    }
    for (let f = 0; f < 900 && !(await snapshot()).player.big; f += 2) {
      const x = await snapshot();
      if (x.player.big) break;
      const m = x.items.find((it) => it.kind === 'mushroom');
      if (!m) { if (f > 60) break; await stepFrames(2); continue; }
      const d = m.x - x.player.x;
      const input = {};
      if (Math.abs(d) > 4) { if (d > 0) input.right = true; else input.left = true; }
      await framesWithInput(2, input);
    }
    await clearInput();
    s = await snapshot();
    if (!s.player.big) { warn(`i4 前置失败：未吃到蘑菇（big=${s.player.big}）`); await ev('window.__GAME__.setInvincible(false); 1'); return; }
    note('前置：已变大');

    // 走到 (20,9) 正下方 x=328，起跳顶砖（big 顶 B 直接碎，+50）
    await walkTo(20 * TILE + 8, { maxFrames: 200, tolerance: 2 });
    await stepFrames(2);
    const score0 = (await snapshot()).player.score;
    let broke = false;
    for (let tries = 0; tries < 4 && !broke; tries++) {
      await ev('window.__GAME__.setInput("jump", true); 1');
      for (let i = 0; i < 60 && !broke; i++) {
        await stepFrames(1);
        const x = await snapshot();
        if (x.player.score >= score0 + 50) broke = true;
        if (x.player.onGround && i > 25) break;
      }
      await ev('window.__GAME__.setInput("jump", false); 1');
      await stepFrames(20);
      const x = await snapshot();
      if (x.player.score >= score0 + 50) broke = true;
    }
    s = await snapshot();
    await ev('window.__GAME__.setInvincible(false); 1');
    if (!broke && s.player.score < score0 + 50) {
      warn(`未能顶碎砖块 (20,9)（score ${score0}→${s.player.score}，x=${s.player.x.toFixed(0)} y=${s.player.y.toFixed(0)} big=${s.player.big}）`);
      return;
    }
    note(`砖块被顶碎：score ${score0} → ${s.player.score}`);
    await shot('05-brick.png');
  }, { optional: true });

  // ---- i5. 击杀跑步兵 ----
  // soldier#1：tx=34（x=552），triggerX=24*16=384。站到 30 列（x=488）→ 镜头右缘 ≥ 400 触发。
  // soldier 朝玩家跑来（SOLDIER_SPEED 0.75），HP=3，普通枪 1 伤害/发，cooldown 12 帧。
  // 策略：站定朝右连射；soldier 靠近后会被打；保持无敌避免干扰。
  await step('i5-soldier', '向右射击击杀跑步兵：score +200', async (rec) => {
    await newRun({ invincible: true });
    // 传送到 30 列（x=488，平地；29 列是水管顶，会把子弹抬到士兵头上方），与士兵出生点 552 有 64px 距离
    await skipTo(30 * TILE + 8);
    let s = await snapshot();
    const score0 = s.player.score;
    let killed = false;
    let sawSoldier = false;
    for (let f = 0; f < 900 && !killed; f += 1) {
      s = await snapshot();
      if (s.player.score >= score0 + 200) { killed = true; break; }
      const sol = s.enemies.find((e) => e.type === 'soldier' && e.alive !== false);
      const input = { fire: true };
      if (sol) {
        sawSoldier = true;
        const d = sol.x - s.player.x;
        // 原地朝右连射即可（士兵会自己跑来）；只在他跑到身后时才转身
        if (d < 0) input.left = true;
      }
      await framesWithInput(1, input);
    }
    await clearInput();
    s = await snapshot();
    await ev('window.__GAME__.setInvincible(false); 1');
    if (!killed) {
      warn(`未能击杀 soldier（sawSoldier=${sawSoldier}，score ${score0}→${s.player.score}，enemies=${JSON.stringify(s.enemies.slice(0, 4))}）`);
      return;
    }
    await shot('05a-soldier.png');
    note(`soldier 击杀：score ${score0} → ${s.player.score}`);
  }, { optional: true });

  // ---- j. 武器胶囊/道具块（可选） ----
  // 问号块 (78,9) 内容 weapon（level.ts q(78,9,'weapon')）。
  // 先要过第一个坑：从 67 列往右走会掉坑。用 skipTo(79*16+8)? 会落在 (79,9) 砖块顶面。
  // 用 skipTo(76*16+8)（77 列左侧 76 是地面）→ 走到 77 列地面（x=77*16+8=1240）→ 再走到 78 列下方。
  // 但 (77,9) 是砖块、(78,9) 是问号块，78 列正下方是地面（x=1256）：skipTo(78*16+8) 会落在地面（因为 78 列第 9 行是 '?'，第 2 行往下第一个实心是第 9 行 → 会站在问号块顶上！）
  // 所以：skipTo(77*16+8)? 77 列第 9 行是 'B' → 也会站到砖块顶。用 skipTo(77*16+8-16) = 76 列 → 地面（x=1224），然后走过去。
  await step('j-weapon', '武器块 (78,9) 出 weapon 道具（可选）', async (rec) => {
    await newRun({ invincible: true });
    // 78 列下方是砖台（76..84 行 9 是整排实心），站在砖台上顶不到同层问号块。
    // 用世界接口把玩家放到 (78,9) 问号块正下方一格的地面空格上（脚下临时垫一块地面），再真跳顶它。
    await ev(`(() => {
      const w = window.__GAME_WORLD__; const T = 16;
      w.resetLevelState();
      // 在问号块下方两格处放一块临时踏板（行 12），玩家站上去头顶正好能顶到 (78,9) 的底面 (y=160)
      w.level.setTile(78, 12, 'H');
      const p = w.player;
      p.x = 78 * T + 8; p.y = 12 * T; p.vx = 0; p.vy = 0; p.onGround = true; p.coyote = 6;
      p.dead = false; p.alive = true;
      w.cam.set(Math.max(0, p.x - 100), w.level.pixelWidth);
      w.syncSpawnsToCamera();
      return 1;
    })()`);
    await stepFrames(2);
    let sawWeapon = false;
    for (let tries = 0; tries < 4 && !sawWeapon; tries++) {
      await ev('window.__GAME__.setInput("jump", true); 1');
      for (let i = 0; i < 55; i++) {
        await stepFrames(1);
        const x = await snapshot();
        if (x.items.some((it) => it.kind === 'weapon')) { sawWeapon = true; break; }
        if (x.player.onGround && i > 25) break;
      }
      await ev('window.__GAME__.setInput("jump", false); 1');
      await stepFrames(15);
      if (!sawWeapon) { const x = await snapshot(); if (x.items.some((it) => it.kind === 'weapon')) sawWeapon = true; }
    }
    let s = await snapshot();
    if (!sawWeapon) { warn(`未能顶出 weapon 道具（items=${JSON.stringify(s.items)}, p=${s.player.x.toFixed(0)},${s.player.y.toFixed(0)}）`); await ev('window.__GAME__.setInvincible(false); 1'); return; }
    note(`weapon 道具出现：${JSON.stringify(s.items.filter(i => i.kind === 'weapon'))}`);
    await shot('05b-weapon.png');
    await ev('window.__GAME__.setInvincible(false); 1');
  }, { optional: true });

  // ---- k. 死亡与检查点 ----
  // 坑 1：69-70 列。skipTo(67*16+8) 落在 67 列地面（隐藏 1UP 在头顶，不影响），向右走掉坑。
  // 注意 checkpoint 触发：checkpoints[0] = 72*16+8 = 1160（坑之后），跳过一个检查点就不会激活它。
  // 所以先走到 72 列（触发 checkpoint=1），再走回坑里死 → 复活在 72 列。
  await step('k-pit-death', '走过检查点后掉坑：死亡 → 复活 lives-1 且在检查点', async (rec) => {
    await newRun();
    // 先跳过坑到 72 列触发 checkpoint（直接 skipTo 到 72 列地面）
    await skipTo(72 * TILE + 8);
    await stepFrames(3);
    let s = await snapshot();
    check(s.checkpoint >= 1, `走到 72 列后 checkpoint 应 ≥1，实际 ${s.checkpoint}`);
    note(`checkpoint=${s.checkpoint}`);
    // 回到坑边（68 列地面），向右走进坑
    await skipTo(68 * TILE + 8);
    await stepFrames(2);
    s = await snapshot();
    const lives0 = s.player.lives;
    let died = false;
    await ev('window.__GAME__.setInput("right", true); 1');
    for (let i = 0; i < 400; i++) {
      await stepFrames(1);
      s = await snapshot();
      if (s.state === 'die' || s.player.dead) { died = true; break; }
      if (s.player.x > 72 * TILE) break; // 走过头（不太可能）
    }
    await ev('window.__GAME__.setInput("right", false); 1');
    if (!died) { warn(`走向坑 (69-70) 未触发死亡（state=${s.state}, x=${s.player.x.toFixed(0)}, y=${s.player.y.toFixed(0)}）`); return; }
    note(`进入死亡状态 state=${s.state}`);
    const back = await stepUntil((x) => x.state === 'play' && !x.player.dead, 320);
    s = back.snap;
    check(back.ok, `应在死后复活回到 play，实际 state=${s.state}`);
    check(s.player.lives === lives0 - 1, `复活后 lives 应为 ${lives0 - 1}，实际 ${s.player.lives}`);
    check(s.player.x >= 70 * TILE, `复活点应在坑之后（x≥${70 * TILE}），实际 ${s.player.x.toFixed(0)}`);
    note(`复活位置 x=${s.player.x.toFixed(0)}, checkpoint=${s.checkpoint}, lives ${lives0}→${s.player.lives}`);
    await shot('06-respawn.png');
  }, { optional: true });

  // ---- l. 通关：旗杆 → clear → win ----
  // 旗杆在 198 列（x=3168+8=3176）；skipTo 到 197 列会落在金字塔阶梯（180..187 列）之后的地面。
  // 实际上 197 列：第 13 行是地面 → 站在地面上，旗杆在右边 16px。
  await step('l-flag', '传送到旗杆前 → 向右 → state=flag', async (rec) => {
    await newRun({ invincible: true });
    await skipTo(197 * TILE + 8);
    let s = await snapshot();
    let touched = false;
    for (let f = 0; f < 900 && !touched; f++) {
      s = await snapshot();
      if (['flag', 'clear', 'win'].includes(s.state)) { touched = true; break; }
      const input = { right: true };
      // 如果被挡住（x 不前进），跳一下
      if (s.player.onGround && s.player.vx < 0.1 && f % 20 > 10) input.jump = true;
      await framesWithInput(2, input);
    }
    await clearInput();
    await ev('window.__GAME__.setInput("jump", false); 1');
    s = await snapshot();
    check(touched, `900 帧内应触到旗杆进入 flag/clear/win（state=${s.state}, x=${s.player.x.toFixed(0)}, y=${s.player.y.toFixed(0)}）`);
    if (touched) note(`触旗：state=${s.state} x=${s.player.x.toFixed(0)} score=${s.player.score}`);
    await stepFrames(4);
    await shot('07-flag.png');
  });

  await step('l2-clear', '等待 flag → clear（滑杆+走进城堡）', async (rec) => {
    let s = await snapshot();
    if (s.state === 'win' || s.state === 'clear') { note(`已在 ${s.state}`); const sh = await shot('06-clear.png'); note(`shot 06-clear.png ${sh.w}x${sh.h}`); return; }
    const r = await stepUntil((x) => x.state === 'clear' || x.state === 'win', 700);
    s = r.snap;
    check(r.ok, `应在 700 帧内进入 clear/win，实际 state=${s.state} x=${s.player.x.toFixed(0)} y=${s.player.y.toFixed(0)}`);
    const sh = await shot('06-clear.png');
    note(`state=${s.state} score=${s.player.score}; shot 06-clear.png ${sh.w}x${sh.h}`);
  });

  await step('l3-win', '等待 clear → win，并截图 07-win.png', async (rec) => {
    let s = await snapshot();
    if (s.state !== 'win') {
      const r = await stepUntil((x) => x.state === 'win', 400);
      s = r.snap;
      check(r.ok, `应在 400 帧内进入 win，实际 state=${s.state}`);
    }
    await stepFrames(2);
    const sh = await shot('07-win.png');
    note(`state=${s.state} score=${s.player.score}; shot 07-win.png ${sh.w}x${sh.h}`);
  }, { optional: true });

  // ---- m. Game Over（可选） ----
  await step('m-gameover', '（可选）三次死亡 → gameover', async (rec) => {
    await newRun();
    let s = await snapshot();
    let over = false;
    for (let round = 0; round < 3 && !over; round++) {
      s = await snapshot();
      if (s.state === 'gameover') { over = true; break; }
      // 直接跳进第一个坑：走 68 列地面 → 右
      await skipTo(68 * TILE + 8);
      await ev('window.__GAME__.setInput("right", true); 1');
      for (let i = 0; i < 260; i++) {
        await stepFrames(1);
        s = await snapshot();
        if (s.state === 'die' || s.state === 'gameover') break;
      }
      await ev('window.__GAME__.setInput("right", false); 1');
      for (let i = 0; i < 300 && !over; i++) {
        await stepFrames(1);
        s = await snapshot();
        if (s.state === 'gameover') { over = true; break; }
        if (s.state === 'play') break;
      }
    }
    if (!over) {
      s = await snapshot();
      warn(`3 轮后未进入 gameover（state=${s.state}, lives=${s.player.lives}）`);
      return;
    }
    await stepFrames(3);
    await shot('08-gameover.png');
    note('进入 gameover 并截图');
  }, { optional: true });

  // ---- 收尾 ----
  await finish();
}

// ---------------------------------------------------------------- 收尾/报告
async function finish() {
  // 页面级错误汇总（__GAME__.errors 里的 window.onerror 已由 step() 收集进 b.errors，去重）
  const browserErrors = b ? b.errors.slice() : [];
  const allErrors = [...new Set(browserErrors)];

  // 截图完整性：检查必须存在的截图
  const required = ['01-title.png', '02-play.png'];
  const missingShots = required.filter((f) => !fs.existsSync(path.join(SHOTS, f)));

  // 汇总
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const warnN = results.filter((r) => r.status === 'WARN').length;
  const skip = results.filter((r) => r.status === 'SKIP').length;
  const coreIds = ['a-title', 'b-start', 'c-initial', 'd-move', 'e-jump', 'f-qblock-coin', 'i1-fire', 'i2-aim-up', 'i3-prone', 'l-flag', 'l2-clear'];
  const coreFailed = results.filter((r) => coreIds.includes(r.id) && r.status !== 'PASS').map((r) => r.id);

  const summary = {
    pass, fail, warn: warnN, skip,
    pageErrors: allErrors,
    missingShots,
    coreFailed,
    shots: [...shotFiles],
  };

  console.log('\n================ E2E SUMMARY ================');
  console.log(`PASS=${pass}  FAIL=${fail}  WARN=${warnN}  SKIP=${skip}`);
  if (coreFailed.length) console.log('CORE FAILED:', coreFailed.join(', '));
  if (allErrors.length) { console.log('PAGE/BROWSER ERRORS:'); for (const e of allErrors.slice(0, 20)) console.log('  - ' + e); }
  if (missingShots.length) console.log('MISSING SHOTS:', missingShots.join(', '));
  console.log('shots:', [...shotFiles].join(', ') || '(none)');
  console.log('report:', REPORT);

  writeReport(summary, allErrors);

  const exitCode = (fail > 0 || allErrors.length > 0 || missingShots.length > 0) ? 1 : 0;
  console.log(exitCode === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exitCode = exitCode;

  if (!FLAGS.keepOpen) await b.close();
  else console.log('--keep-open: 浏览器保持打开，Ctrl-C 退出');
}

async function reportMissingGame() {
  // 页面加载了 index.html，但 __GAME__ 没出现：打印诊断信息，写报告，退出码 1。
  const diag = await b.diag();
  const snapErrors = b.errors.slice();
  const missingModules = [...new Set(b.errors.concat(b.logs).map((e) => (e.match(/\/src\/[^\s)]+\.(?:ts|js)/) || [])[0]).filter(Boolean))];
  console.log('\n================ E2E SUMMARY ================');
  console.log('FAIL: window.__GAME__ 未出现（游戏尚未加载完成或 main.ts 报错）');
  console.log('diag:', JSON.stringify(diag));
  if (snapErrors.length) { console.log('page errors:'); for (const e of snapErrors.slice(0, 15)) console.log('  - ' + e); }
  if (missingModules.length) console.log('缺失/失败模块:', missingModules.join(', '));
  results.push({ id: 'a-title', name: '加载页面', status: 'FAIL', detail: '__GAME__ 未出现；' + (missingModules.length ? '缺失: ' + missingModules.join(',') : '见 diag'), ms: 0 });
  const summary = { pass: 0, fail: 1, warn: 0, skip: 0, pageErrors: snapErrors, missingShots: ['01-title.png'], coreFailed: ['a-title'], shots: [] };
  writeReport(summary, snapErrors);
  process.exitCode = 1;
  if (FLAGS.keepOpen) console.log('--keep-open: 浏览器保持打开');
  else await b.close();
}

function writeReport(summary, errors) {
  const lines = [];
  lines.push('SuperMary E2E Report');
  lines.push('time: ' + new Date().toISOString());
  lines.push('url: ' + (b ? b.url : '(no browser)'));
  lines.push('flags: ' + JSON.stringify(FLAGS));
  lines.push('');
  if (summary) {
    lines.push(`PASS=${summary.pass} FAIL=${summary.fail} WARN=${summary.warn} SKIP=${summary.skip}`);
    if (summary.coreFailed && summary.coreFailed.length) lines.push('CORE_FAILED: ' + summary.coreFailed.join(', '));
    if (summary.shots && summary.shots.length) lines.push('SHOTS: ' + summary.shots.join(', '));
    if (summary.missingShots && summary.missingShots.length) lines.push('MISSING_SHOTS: ' + summary.missingShots.join(', '));
    lines.push('');
  }
  lines.push('--- STEPS ---');
  for (const r of results) {
    lines.push(`[${r.status}] ${r.id} ${r.name} (${r.ms}ms)`);
    // detail 是 PASS 步的 notes 拼接；只有非 PASS 时才单独列出 notes，避免重复。
    if (r.status === 'PASS') {
      if (r.notes && r.notes.length) lines.push('    ' + r.notes.join('; '));
    } else {
      if (r.detail) lines.push('    ' + r.detail);
      if (r.notes && r.notes.length) for (const n of r.notes) lines.push('    * ' + n);
    }
    if (r.errors && r.errors.length) for (const e of r.errors) lines.push('    ! ' + e);
  }
  lines.push('');
  lines.push('--- PAGE ERRORS (' + (errors ? errors.length : 0) + ') ---');
  if (errors && errors.length) for (const e of errors) lines.push(e);
  else lines.push('(none)');
  if (b && b.logs && b.logs.length) {
    lines.push('');
    lines.push('--- CONSOLE LOGS (' + b.logs.length + ') ---');
    for (const l of b.logs.slice(-60)) lines.push(l);
  }
  if (b && b.ignoredErrors && b.ignoredErrors.length) {
    lines.push('');
    lines.push('--- IGNORED NOISE (' + b.ignoredErrors.length + ') ---');
    for (const l of b.ignoredErrors) lines.push(l);
  }
  if (b && b.warnings && b.warnings.length) {
    lines.push('');
    lines.push('--- HARNESS WARNINGS ---');
    for (const l of b.warnings) lines.push(l);
  }
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, lines.join('\n') + '\n');
}

main().catch(async (e) => {
  console.error('\nE2E 脚本异常:', e && e.stack || e);
  try { writeReport(null, ['script error: ' + (e && e.message)]); } catch {}
  try { if (b && !FLAGS.keepOpen) await b.close(); } catch {}
  process.exitCode = 1;
});
