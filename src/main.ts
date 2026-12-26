// 入口：绑定 DOM、固定 60Hz 循环、整数倍放大上屏、window.__GAME__ 调试/测试接口。
import { Input } from './engine/input.ts';
import { Renderer } from './engine/renderer.ts';
import { WorldImpl } from './game/world.ts';
import type { Button } from './engine/input.ts';
import { STEP_MS, SCREEN_W, SCREEN_H } from './game/constants.ts';

const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => errors.push(String((e as PromiseRejectionEvent).reason)));

const params = new URLSearchParams(location.search);
const testMode = params.has('test');

const input = new Input();
input.gamepadEnabled = typeof navigator !== 'undefined' && 'getGamepads' in navigator;
const detachKeys = input.attachDom(window);

const renderer = Renderer.createOffscreen();
const world = new WorldImpl({ renderer, input });
world.debug = params.has('debug');

const screen = document.getElementById('screen') as HTMLCanvasElement | null;
if (screen) {
  const fit = () => {
    // 整数倍缩放，尽量填满窗口（保持 256:240 比例）
    const availW = window.innerWidth - 16;
    const availH = window.innerHeight - (matchMedia('(pointer: coarse)').matches ? 16 : 78);
    const s = Math.max(1, Math.min(Math.floor(availW / SCREEN_W), Math.floor(availH / SCREEN_H)));
    screen.width = SCREEN_W * s;
    screen.height = SCREEN_H * s;
    screen.style.width = `${SCREEN_W * s}px`;
    screen.style.height = `${SCREEN_H * s}px`;
  };
  fit();
  window.addEventListener('resize', fit);
}

// ---- 音频解锁（用户手势） ----
const unlock = () => { world.audio.unlock(); };
window.addEventListener('keydown', unlock, { once: false });
window.addEventListener('pointerdown', unlock, { once: false });

// ---- 触屏虚拟按键（移动端） ----
function setupTouch(): void {
  const root = document.getElementById('touch');
  if (!root) return;
  const mk = (label: string, btn: Button, cls: string) => {
    const b = document.createElement('button');
    b.textContent = label; b.className = cls; b.dataset.btn = btn;
    const on = (e: Event) => { e.preventDefault(); input.virtual.add(btn); b.classList.add('on'); unlock(); };
    const off = (e: Event) => { e.preventDefault(); input.virtual.delete(btn); b.classList.remove('on'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('pointerleave', off);
    root.appendChild(b);
  };
  root.innerHTML = '';
  const pad = document.createElement('div'); pad.className = 'pad dpad'; root.appendChild(pad);
  const mkIn = (parent: HTMLElement, label: string, btn: Button, cls: string) => {
    const b = document.createElement('button');
    b.textContent = label; b.className = cls; b.dataset.btn = btn;
    const on = (e: Event) => { e.preventDefault(); input.virtual.add(btn); b.classList.add('on'); unlock(); };
    const off = (e: Event) => { e.preventDefault(); input.virtual.delete(btn); b.classList.remove('on'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('pointerleave', off);
    parent.appendChild(b);
  };
  mkIn(pad, '▲', 'up', ''); mkIn(pad, '◀', 'left', ''); mkIn(pad, '▶', 'right', ''); mkIn(pad, '▼', 'down', '');
  const btns = document.createElement('div'); btns.className = 'pad btns'; root.appendChild(btns);
  mkIn(btns, 'B', 'fire', ''); mkIn(btns, 'A', 'jump', ''); mkIn(btns, 'S', 'sprint', ''); mkIn(btns, '‖', 'pause', 'sp');
}
setupTouch();

// ---- 主循环 ----
let acc = 0;
let last = performance.now();
let running = true;      // pauseLoop(false) 时为 false：只由 stepFrames 驱动
let manualPaused = false; // 游戏内暂停（P / pause 键）
let fps = 60, fpsAcc = 0, fpsFrames = 0;

function tickGame(): void {
  world.input.beginFrame();
  // 游戏内暂停切换
  if (world.state === 'play' && input.consume('pause')) {
    manualPaused = !manualPaused;
    world.audio.play('pause');
  }
  if (manualPaused) {
    world.paused = true;
    world.frame++;
    return;
  }
  world.paused = false;
  world.step();
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(100, now - last);
  last = now;
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 500) { fps = Math.round(1000 * fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  if (!running) return;
  acc += dt;
  let steps = 0;
  while (acc >= STEP_MS && steps < 5) {
    acc -= STEP_MS;
    tickGame();
    steps++;
  }
  if (acc > STEP_MS * 5) acc = 0;
  world.render();
  renderer.present(screen, screen ? screen.width / SCREEN_W : 3);
}
requestAnimationFrame(frame);

// 测试模式下不自动启动
if (testMode) {
  // 测试可暂停循环自己步进
}

// ---- 调试/测试接口（契约 §3） ----
const dbg = {
  get state() { return world.state; },
  get frame() { return world.frame; },
  get fps() { return fps; },
  get player() {
    const p = world.player;
    return {
      x: p.x, y: p.y, vx: p.vx, vy: p.vy, big: p.big, weapon: p.weapon, lives: world.lives,
      score: world.points, coins: world.coins, onGround: p.onGround, prone: p.prone,
      hp: p.big ? 2 : 1, star: p.star, invuln: p.invuln, h: p.h, w: p.w, dead: p.dead,
    };
  },
  get enemies() {
    return world.entities.filter(e => e.kind === 'enemy').map(e => ({
      type: (e as any).enemyType, x: e.x, y: e.y, hp: (e as any).hp, alive: e.alive,
      state: (e as any).state, dormant: !!(e as any).dormant,
    }));
  },
  get items() {
    return world.entities.filter(e => e.kind === 'item').map(e => ({
      kind: (e as any).itemType, x: e.x, y: e.y, emerge: (e as any).emerge,
    }));
  },
  get bullets() {
    return world.entities.filter(e => e.kind === 'bullet' || e.kind === 'ebullet').map(e => ({
      kind: e.kind, x: e.x, y: e.y, vx: e.vx, vy: e.vy,
    }));
  },
  get time() { return world.time; },
  get checkpoint() { return world.checkpointIdx; },
  get camX() { return world.cam.x; },
  startGame(): void { world.startFromTitle(); },
  skipTo(x: number): void {
    const TILE = 16;
    // 调试传送：恢复干净关卡（已顶的方块/已刷的敌人重置），并清掉场上敌人/子弹/道具，便于测试复现
    world.resetLevelState();
    const tx = Math.max(0, Math.min(world.level.width - 1, Math.floor(x / TILE)));
    // 找该列地面（从第 2 行往下找第一个实心）
    let gy = 13 * TILE;
    for (let ty = 2; ty < world.level.height; ty++) {
      if (world.level.solidAt(tx, ty)) { gy = ty * TILE; break; }
    }
    world.player.x = tx * TILE + 8; world.player.y = gy;
    world.player.vx = 0; world.player.vy = 0;
    world.player.onGround = true;
    world.player.coyote = 6;
    world.player.dead = false; world.player.alive = true;
    world.syncCheckpointTo(world.player.x);
    world.cam.set(Math.max(0, world.player.x - 100), world.level.pixelWidth);
    // 让刷新指针追上镜头（视野内的刷新点会立刻刷出）
    (world as any).syncSpawnsToCamera?.();
  },
  /** 关掉跳过时的关卡重置（需要连续推进关卡时用） */
  resetLevel(): void { world.resetLevelState(); },
  setInvincible(v: boolean): void { (world as any).debugInvincible = v; world.player.setInvincible(v); },
  setInput(btn: Button, down: boolean): void {
    if (down) input.raw.add(btn); else input.raw.delete(btn);
  },
  stepFrames(n: number): void {
    for (let i = 0; i < n; i++) tickGame();
    world.render();
    renderer.present(screen, screen ? screen.width / SCREEN_W : 3);
  },
  pauseLoop(v: boolean): void { running = !v; },
  errors,
};
(window as any).__GAME__ = dbg;
// 集成测试用：暴露真实 World（tools/e2e.mjs 的踩怪步骤用它把 goomba 放到玩家面前）
(window as any).__GAME_WORLD__ = world;

export { dbg, world, input, renderer, detachKeys };
