// 渲染层测试（D 负责）：fx 生命周期 / 绘制健壮性 / 背景与 HUD 的绘制调用。
// 不依赖 DOM：用计数 stub Renderer + stub camera + stub atlas + 本地 mock World。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFx, createText, createCoinPop } from '../src/game/fx.ts';
import { drawBackground, BG_PERIODS } from '../src/game/bg.ts';
import { drawHud } from '../src/game/hud.ts';
import { createAtlas } from '../src/engine/assets.ts';
import { SCREEN_W, SCREEN_H, GROUND_Y, HUD_H } from '../src/game/constants.ts';

// ---------------- stubs ----------------

function stubRenderer() {
  const r = {
    calls: { fillRect: 0, pixel: 0, text: 0, drawFrame: 0, clear: 0, overlay: 0 },
    rects: [],
    texts: [],
    frames: [],
    fillRect(x, y, w, h, color) { r.calls.fillRect++; r.rects.push({ x, y, w, h, color }); },
    pixel(x, y, color) { r.calls.pixel++; },
    text(str, x, y, color) { r.calls.text++; r.texts.push({ str, x, y, color }); },
    drawFrame(img, sx, sy, sw, sh, dx, dy, opts) {
      r.calls.drawFrame++;
      r.frames.push({ img, sx, sy, sw, sh, dx, dy, opts });
    },
    clear(color) { r.calls.clear++; },
    overlay(color, alpha) { r.calls.overlay++; },
    get total() {
      return Object.values(r.calls).reduce((a, b) => a + b, 0);
    },
  };
  return r;
}

function stubCamera(x = 0) {
  const cam = {
    x,
    toScreenX(wx) { return Math.round(wx - cam.x); },
    toScreenY(wy) { return Math.round(wy); },
    visible() { return true; },
  };
  return cam;
}

/** 带假 img 的 stub 图集：包含 fx 用到的全部帧名 */
function stubAtlas(withImg = true) {
  const names = [
    'fx/boom_0', 'fx/boom_1', 'fx/boom_2', 'fx/spark', 'fx/debris',
    'item/coin_0', 'item/coin_1', 'item/coin_2', 'item/coin_3', 'hud/coin',
  ];
  const atlas = {};
  for (const n of names) {
    const isCoin = n.startsWith('item/coin');
    const w = n === 'fx/spark' || n === 'fx/debris' || n === 'hud/coin' ? 8 : 16;
    const h = n === 'hud/coin' ? 8 : w;
    atlas[n] = { name: n, w, h, ax: w / 2, ay: h / 2, img: withImg ? { fake: n } : null };
  }
  return atlas;
}

/** 本地 mock World：只模拟 fx 会用到的最小面 */
function mockWorld() {
  return {
    frame: 0,
    entities: [],
    coins: 0,
    score: 0,
    addCoin() { this.coins++; },
    scorePoints(p) { this.score += p; },
  };
}

// ---------------- fx 生命周期 ----------------

test('fx: boom 共 18 帧，3 帧动画各 6 帧，结束后 alive=false', () => {
  const e = createFx('boom', 100, 80);
  assert.equal(e.kind, 'fx');
  assert.equal(e.id, 0);
  assert.equal(e.w, 16);
  assert.equal(e.h, 16);
  assert.equal(e.alive, true);
  const w = mockWorld();
  const r = stubRenderer();
  const cam = stubCamera();
  const atlas = stubAtlas();

  const seenFrames = [];
  for (let i = 0; i < 18; i++) {
    assert.equal(e.alive, true, `第 ${i} 帧应仍存活`);
    e.draw(r, cam, atlas);
    const last = r.frames[r.frames.length - 1];
    // 居中绘制：屏幕坐标 - 8
    assert.equal(last.dx, 100 - 8);
    assert.equal(last.dy, 80 - 8);
    seenFrames.push(last.img.fake);
    e.update(w);
  }
  assert.equal(e.alive, false, '18 帧后应结束');
  assert.equal(seenFrames.filter(f => f === 'fx/boom_0').length, 6);
  assert.equal(seenFrames.filter(f => f === 'fx/boom_1').length, 6);
  assert.equal(seenFrames.filter(f => f === 'fx/boom_2').length, 6);
  // 结束后继续 update 保持 dead
  e.update(w);
  assert.equal(e.alive, false);
});

test('fx: boom 支持 vx/vy 漂移', () => {
  const e = createFx('boom', 50, 60, 1, -0.5);
  const w = mockWorld();
  e.update(w);
  assert.equal(e.x, 51);
  assert.equal(e.y, 59.5);
  e.update(w);
  assert.equal(e.x, 52);
  assert.equal(e.y, 59);
});

test('fx: spark 无位移，5 帧后消失，居中绘制 8×8', () => {
  const e = createFx('spark', 40, 30);
  assert.equal(e.kind, 'fx');
  assert.equal(e.w, 8);
  assert.equal(e.h, 8);
  const w = mockWorld();
  const r = stubRenderer();
  const cam = stubCamera();
  const atlas = stubAtlas();
  for (let i = 0; i < 5; i++) {
    assert.equal(e.alive, true);
    assert.equal(e.x, 40);
    assert.equal(e.y, 30);
    e.draw(r, cam, atlas);
    const last = r.frames[r.frames.length - 1];
    assert.equal(last.img.fake, 'fx/spark');
    assert.equal(last.dx, 40 - 4);
    assert.equal(last.dy, 30 - 4);
    assert.equal(last.sw, 8);
    assert.equal(last.sh, 8);
    e.update(w);
  }
  assert.equal(e.alive, false);
});

test('fx: debris 受重力 0.25 下落，40 帧后消失', () => {
  const e = createFx('debris', 100, 50, 0.8, -2);
  assert.equal(e.kind, 'fx');
  assert.equal(e.w, 8);
  assert.equal(e.h, 8);
  const w = mockWorld();
  const r = stubRenderer();
  const cam = stubCamera();
  const atlas = stubAtlas();

  let prevVy = e.vy;
  let prevY = e.y;
  for (let i = 0; i < 40; i++) {
    assert.equal(e.alive, true, `第 ${i} 帧应存活`);
    e.draw(r, cam, atlas);
    e.update(w);
    if (i < 39) {
      // 每帧 vy 增加 0.25，y 按新 vy 前进
      assert.ok(Math.abs((e.vy - prevVy) - 0.25) < 1e-9, '重力应为 0.25/帧');
      assert.ok(Math.abs((e.y - prevY) - e.vy) < 1e-9, '位移应等于速度');
      prevVy = e.vy;
      prevY = e.y;
    }
  }
  assert.equal(e.alive, false, '40 帧后应消失');
  // 先上升后下降（初速 -2）
  assert.ok(e.y > 50 + 40, '最终应落到初始位置下方');
  // 绘制使用 fx/debris 且居中
  const last = r.frames[r.frames.length - 1];
  assert.equal(last.img.fake, 'fx/debris');
});

test('fx: debris 默认无初速（竖直下落）', () => {
  const e = createFx('debris', 10, 10);
  assert.equal(e.vx, 0);
  assert.equal(e.vy, 0);
  const w = mockWorld();
  e.update(w);
  assert.equal(e.x, 10);
  assert.equal(e.y, 10.25);
});

test('fx: createText 每帧上升 0.5px，40 帧后消失，居中绘制白色文字', () => {
  const e = createText(120, 60, '1000');
  assert.equal(e.kind, 'text');
  assert.equal(e.alive, true);
  const w = mockWorld();
  const r = stubRenderer();
  const cam = stubCamera(20);
  const atlas = stubAtlas();

  for (let i = 0; i < 40; i++) {
    assert.equal(e.alive, true, `第 ${i} 帧应存活`);
    e.draw(r, cam, atlas);
    e.update(w);
  }
  assert.equal(e.alive, false, '40 帧后应消失');
  assert.ok(Math.abs(e.y - (60 - 20)) < 1e-6, '40 帧共上升 20px');

  // 文字绘制：白色正文 + 阴影，按屏幕坐标居中（屏幕 x = 120 - 20 = 100）
  const white = r.texts.filter(t => t.str === '1000' && t.color === '#fcfcfc');
  assert.ok(white.length >= 1, '应有白色正文');
  const first = white[0];
  // FONT.width('1000') = 4*6 = 24 → x = 100 - 12 = 88
  assert.equal(first.x, 88);
  assert.equal(first.y, 60);
  // 文本不越界（居中后仍在屏幕内）
  assert.ok(first.x >= 0 && first.x + 24 <= SCREEN_W);
});

test('fx: createText 支持空字符串/非字符串不抛错', () => {
  const e = createText(10, 10, '');
  const r = stubRenderer();
  assert.doesNotThrow(() => e.draw(r, stubCamera(), stubAtlas()));
  const e2 = createText(10, 10, undefined);
  assert.doesNotThrow(() => e2.draw(r, stubCamera(), stubAtlas()));
});

test('fx: coinpop 先上升后落回起点消失，生命周期约 35 帧（< 45 上限）', () => {
  const e = createCoinPop(64, 144);
  assert.equal(e.kind, 'coinpop');
  assert.equal(e.w, 8);
  assert.equal(e.h, 14);
  assert.equal(e.vx, 0);
  assert.equal(e.vy, -5.2);
  assert.equal(e.alive, true);
  const w = mockWorld();
  const r = stubRenderer();
  const cam = stubCamera();
  const atlas = stubAtlas();

  let minY = e.y;
  let frames = 0;
  let sawFall = false;
  let prevY = e.y;
  while (e.alive && frames < 100) {
    // 绘制不抛错，且使用 item/coin_0..3 帧（每 4 帧切换）
    const before = r.frames.length;
    e.draw(r, cam, atlas);
    assert.equal(r.frames.length, before + 1, '每帧画 1 个金币帧');
    const name = r.frames[r.frames.length - 1].img.fake;
    assert.ok(/^item\/coin_[0-3]$/.test(name), `金币帧名应合法: ${name}`);
    const idx = Math.floor(frames / 4) % 4;
    assert.equal(name, `item/coin_${idx}`);

    e.update(w);
    frames++;
    if (e.y < minY) minY = e.y;
    if (e.y > prevY) sawFall = true;
    prevY = e.y;
  }
  assert.equal(e.alive, false, '金币应最终消失');
  assert.ok(sawFall, '金币应先上升后下落');
  assert.ok(minY < 144 - 30, `应至少弹起 30px（实际最高 ${144 - minY}px）`);
  // 初速 -5.2、重力 0.3：上升顶点在 ~17 帧 ≈ -46px；落回起点约 35 帧
  assert.ok(frames >= 30 && frames <= COIN_MAX_LIFE_HINT, `落回起点的帧数应约 35（实际 ${frames}）`);
  assert.ok(Math.abs(minY - 144) < 60, '弹起高度合理');
});

const COIN_MAX_LIFE_HINT = 45;

test('fx: coinpop count>1 连续弹出多枚，最终全部结束', () => {
  const e = createCoinPop(80, 160, 3);
  const w = mockWorld();
  const cam = stubCamera();
  const r = stubRenderer();
  const atlas = stubAtlas();
  let frames = 0;
  while (e.alive && frames < 300) {
    e.update(w);
    frames++;
  }
  assert.equal(e.alive, false);
  // 3 枚各约 35 帧
  assert.ok(frames > 80 && frames < 140, `3 枚金币总时长应约 105 帧（实际 ${frames}）`);
  // 绘制不抛错
  assert.doesNotThrow(() => e.draw(r, cam, atlas));
});

test('fx: coinpop 不触碰 world 的金币/分数（计分由 World 负责）', () => {
  const e = createCoinPop(64, 144);
  const w = mockWorld();
  for (let i = 0; i < 45; i++) e.update(w);
  assert.equal(w.coins, 0);
  assert.equal(w.score, 0);
  assert.equal(e.alive, false, '45 帧硬上限后必结束');
});

// ---------------- 缺帧 / 无 img 健壮性 ----------------

test('fx: atlas 帧缺失或 img 为空时 draw 不抛错且仍有绘制调用', () => {
  const cam = stubCamera();
  const cases = [
    createFx('boom', 100, 80),
    createFx('spark', 100, 80),
    createFx('debris', 100, 80, 1, 1),
    createText(100, 80, '200'),
    createCoinPop(100, 80),
  ];
  for (const atlas of [{}, undefined, stubAtlas(false)]) {
    for (const e of cases) {
      const r = stubRenderer();
      assert.doesNotThrow(() => e.draw(r, cam, atlas), `${e.kind} 缺帧绘制不应抛错`);
      assert.ok(r.total > 0, `${e.kind} 缺帧时应有兜底绘制`);
    }
  }
});

test('fx: 所有 fx 实体都是普通对象（无原型方法依赖），world 可安全赋 id', () => {
  const list = [
    createFx('boom', 0, 0), createFx('spark', 0, 0), createFx('debris', 0, 0, 1, 1),
    createText(0, 0, '100'), createCoinPop(0, 0),
  ];
  for (const e of list) {
    assert.equal(Object.getPrototypeOf(e), Object.prototype);
    e.id = 42;
    assert.equal(e.id, 42);
    assert.equal(typeof e.update, 'function');
    assert.equal(typeof e.draw, 'function');
    assert.equal(e.facing, 1);
  }
});

// ---------------- drawBackground ----------------

test('bg: drawBackground 不抛错且绘制调用 > 50', () => {
  for (const camX of [0, 300, 1200, 3136]) {
    const r = stubRenderer();
    const cam = stubCamera(camX);
    assert.doesNotThrow(() => drawBackground(r, cam, 0));
    assert.ok(r.calls.fillRect > 50, `camX=${camX} 时 fillRect 调用应 > 50（实际 ${r.calls.fillRect}）`);
    // 只用 fillRect（无 text/drawFrame 依赖）
    assert.equal(r.calls.text, 0);
    assert.equal(r.calls.drawFrame, 0);
  }
});

test('bg: 天空整屏填充 SKY_COLOR，所有绘制都在屏幕裁剪范围附近', () => {
  const r = stubRenderer();
  drawBackground(r, stubCamera(500), 0);
  const sky = r.rects[0];
  assert.equal(sky.color, '#5c94fc');
  assert.equal(sky.x, 0);
  assert.equal(sky.y, 0);
  assert.equal(sky.w, SCREEN_W);
  assert.equal(sky.h, SCREEN_H);
  // 山/云/灌木不得画到屏幕下方（地面 y=208 以下）——只允许天空与草点
  for (const rect of r.rects.slice(1)) {
    assert.ok(rect.y <= GROUND_Y, `非天空矩形 y=${rect.y} 不应超过地面线`);
    // 裁剪规则：形状（最宽 48px）屏幕范围与 [-64, 256+64] 相交才画，
    // 因此子矩形最多越界到 [-64-48, 256+64+48] 附近。
    assert.ok(rect.x >= -64 - 48, `矩形左缘过远: ${rect.x}`);
    assert.ok(rect.x + rect.w <= SCREEN_W + 64 + 48, `矩形右缘过远: ${rect.x}+${rect.w}`);
  }
});

test('bg: 按周期平铺 —— 背景固定在世界上（镜头平移 1920 = 各周期公倍数后布局重合）', () => {
  // 各周期（128/192/160/64）的最小公倍数 1920：镜头平移 1920 后屏幕画面应完全一致
  const a = stubRenderer();
  const b = stubRenderer();
  const c = stubRenderer();
  drawBackground(a, stubCamera(0), 0);
  drawBackground(b, stubCamera(1920), 0);
  drawBackground(c, stubCamera(100), 0);
  assert.deepEqual(a.rects.map(rectKey), b.rects.map(rectKey), 'cam=0 与 cam=1920 画面应完全一致（世界固定平铺）');
  assert.notDeepEqual(a.rects.map(rectKey), c.rects.map(rectKey), 'cam=100 时画面应不同（随镜头移动）');
  // 确认确实画了山/灌木的绿色图元
  const greens = a.rects.filter(q => q.color === '#00a800' || q.color === '#005800' || q.color === '#58d854');
  assert.ok(greens.length > 10, `应画出山/灌木的绿色矩形（实际 ${greens.length}）`);
});

const rectKey = q => `${q.x},${q.y},${q.w},${q.h},${q.color}`;

test('bg: 世界坐标固定 —— 同一图案（大丘）在不同镜头下的屏幕位置 = 世界 x - cam.x', () => {
  const cam = stubCamera(0);
  const r = stubRenderer();
  drawBackground(r, cam, 0);
  // 大丘在 k*192 处（k=0,1,...）；山体颜色 PAL.g '#00a800'
  const hillRects = r.rects.filter(q => q.color === '#00a800');
  assert.ok(hillRects.length > 0);
  // 取最左的大丘顶点（k=0 → 屏幕 x=0，inset 18）
  const cam2 = stubCamera(48);
  const r2 = stubRenderer();
  drawBackground(r2, cam2, 0);
  const hillRects2 = r2.rects.filter(q => q.color === '#00a800');
  // cam=48 时，世界 x=0 的大丘右移到屏幕 x=-48；世界 x=192 的大丘移到 x=144
  const has144 = hillRects2.some(q => q.x === 144 + 18 || q.x === 144);
  assert.ok(has144, 'cam=48 时世界 x=192 的大丘应出现在屏幕 x≈144');
  assert.notDeepEqual(hillRects.map(rectKey), hillRects2.map(rectKey));
});

test('bg: 背景是纯函数（同 cam/frame 两次调用结果一致）', () => {
  const r1 = stubRenderer();
  const r2 = stubRenderer();
  drawBackground(r1, stubCamera(777), 123);
  drawBackground(r2, stubCamera(777), 123);
  assert.deepEqual(r1.rects, r2.rects);
  assert.equal(r1.calls.fillRect, r2.calls.fillRect);
});

test('bg: 周期常量与关卡宽度（212×16=3392）协调', () => {
  assert.equal(BG_PERIODS.ground, GROUND_Y);
  assert.equal(BG_PERIODS.cloud, 128);
  assert.equal(BG_PERIODS.hill, 192);
  assert.equal(BG_PERIODS.bush, 160);
  // 所有周期整除 1920（验证平铺测试用）
  assert.equal(1920 % BG_PERIODS.cloud, 0);
  assert.equal(1920 % BG_PERIODS.hill, 0);
  assert.equal(1920 % BG_PERIODS.bush, 0);
});

// ---------------- drawHud ----------------

function hudState(over = {}) {
  return {
    lives: 3, score: 0, coins: 0, world: '1-1', time: 400,
    weapon: 'RIFLE', checkpoint: 0, star: false,
    ...over,
  };
}

test('hud: drawHud 不抛错且绘制调用 > 20（含 atlas + 空 atlas）', () => {
  for (const atlas of [stubAtlas(), {}, undefined]) {
    const r = stubRenderer();
    assert.doesNotThrow(() => drawHud(r, hudState(), atlas));
    assert.ok(r.total > 20, `绘制调用应 > 20（实际 ${r.total}）`);
  }
});

test('hud: 顶栏覆盖 0..15 + 分界线；所有文本/帧不越过 x=252', () => {
  const r = stubRenderer();
  drawHud(r, hudState({ weapon: 'MACHINE' }), stubAtlas());
  // 背景条
  assert.deepEqual(r.rects[0], { x: 0, y: 0, w: SCREEN_W, h: HUD_H, color: '#000000' });
  // 分界线在 y=15
  const sep = r.rects.find(q => q.y === HUD_H - 1 && q.h === 1 && q.w === SCREEN_W);
  assert.ok(sep, '应有 1px 分界线');
  // 所有文字/帧都在顶栏内且不超右边界
  for (const t of r.texts) {
    assert.ok(t.y >= 0 && t.y + 7 <= HUD_H, `文本 "${t.str}" 纵向越界: y=${t.y}`);
    // 估算宽度
    let w = 0;
    for (const ch of t.str.toUpperCase()) w += ch === ' ' ? 4 : 6;
    assert.ok(t.x >= 0, `文本 "${t.str}" x=${t.x} 越界`);
    assert.ok(t.x + w <= 252, `文本 "${t.str}" 右边缘 ${t.x + w} 应 <= 252`);
  }
  for (const f of r.frames) {
    assert.ok(f.dx + f.sw <= 252, `图标右边缘 ${f.dx + f.sw} 应 <= 252`);
    assert.ok(f.dy >= 0 && f.dy + f.sh <= HUD_H, '图标纵向应在顶栏内');
  }
});

test('hud: 内容正确 —— MARY 3 / WORLD 1-1 / TIME 400 / SCORE / 金币 / 武器 / 星', () => {
  const r = stubRenderer();
  drawHud(r, hudState({ lives: 3, score: 12345, coins: 7, time: 400, weapon: 'SPREAD', checkpoint: 2, star: true }), stubAtlas());
  const joined = r.texts.map(t => t.str);
  assert.ok(joined.includes('MARY'), '含 MARY');
  assert.ok(joined.includes('3'), '含命数 3');
  assert.ok(joined.some(s => s.includes('WORLD') && s.includes('1-1')), '含 WORLD 1-1');
  assert.ok(joined.includes('TIME 400'), '含 TIME 400');
  assert.ok(joined.includes('SCORE 012345'), '分数补零 6 位');
  assert.ok(joined.includes('x07'), '金币补零 2 位');
  assert.ok(joined.includes('WPN'), '含 WPN 前缀');
  assert.ok(joined.includes('SPREAD'), '含武器名');
  assert.ok(joined.some(s => s === '*'), '星状态显示 *');
  // 金币图标来自 atlas['hud/coin']
  const coin = r.frames.find(f => f.img && f.img.fake === 'hud/coin');
  assert.ok(coin, '应绘制 hud/coin 图标');
  assert.equal(coin.sw, 8);
  assert.equal(coin.sh, 8);
});

test('hud: 武器配色 —— RIFLE 灰色，其他黄色；时间 <= 60 变红', () => {
  let r = stubRenderer();
  drawHud(r, hudState({ weapon: 'RIFLE' }), stubAtlas());
  const rifle = r.texts.find(t => t.str === 'RIFLE');
  assert.equal(rifle.color, '#bcbcbc');

  r = stubRenderer();
  drawHud(r, hudState({ weapon: 'LASER' }), stubAtlas());
  const laser = r.texts.find(t => t.str === 'LASER');
  assert.equal(laser.color, '#f8d030');

  r = stubRenderer();
  drawHud(r, hudState({ time: 60 }), stubAtlas());
  const t60 = r.texts.find(t => t.str === 'TIME 060');
  assert.equal(t60.color, '#e8402a', '时间 <= 60 应变红');
  r = stubRenderer();
  drawHud(r, hudState({ time: 61 }), stubAtlas());
  assert.equal(r.texts.find(t => t.str === 'TIME 061').color, '#fcfcfc');
});

test('hud: 极端数值不越界（大分数截断、大命数、长武器名、负值/NaN 归一）', () => {
  const r = stubRenderer();
  drawHud(r, hudState({
    lives: 99, score: 9999999, coins: 999, time: 9999, weapon: 'VERYLONGWEAPONNAME',
    checkpoint: 99, star: true,
  }), stubAtlas());
  for (const t of r.texts) {
    let w = 0;
    for (const ch of t.str.toUpperCase()) w += ch === ' ' ? 4 : 6;
    assert.ok(t.x + w <= 252, `文本 "${t.str}" 越界: x=${t.x} w=${w}`);
  }
  // NaN / 负值不产生 "NaN" 文本
  const r2 = stubRenderer();
  drawHud(r2, hudState({ lives: NaN, score: -5, coins: NaN, time: NaN, weapon: '', checkpoint: -1, world: '' }), stubAtlas());
  for (const t of r2.texts) {
    assert.ok(!/nan/i.test(t.str), `不应出现 NaN: ${t.str}`);
  }
});

test('hud: checkpoint 0 不点亮旗，>0 点亮对应数量（最多 3 个）', () => {
  // 旗面 = 位于旗标槽位 x∈[204, 226]、顶行 y=ROW2_Y+1(9)、宽 4 高 1 的矩形
  const flagCloths = r => r.rects.filter(q => q.w === 4 && q.h === 1 && q.y === 9 && q.x >= 204 && q.x <= 226);
  let r = stubRenderer();
  drawHud(r, hudState({ checkpoint: 0 }), stubAtlas());
  const dim = flagCloths(r).filter(q => q.color === '#3c3c3c');
  assert.equal(dim.length, 3, '0 检查点应有 3 个暗旗标记');
  assert.equal(flagCloths(r).filter(q => q.color === '#f8d030').length, 0, '0 检查点不应点亮旗');

  r = stubRenderer();
  drawHud(r, hudState({ checkpoint: 2 }), stubAtlas());
  const lit = flagCloths(r).filter(q => q.color === '#f8d030');
  assert.equal(lit.length, 2, '2 个检查点应点亮 2 面旗');

  r = stubRenderer();
  drawHud(r, hudState({ checkpoint: 99 }), stubAtlas());
  const litMax = flagCloths(r).filter(q => q.color === '#f8d030');
  assert.equal(litMax.length, 3, '最多点亮 3 面旗');
});

// ---------------- 与真实图集的集成冒烟 ----------------

test('integration: 用真实 createAtlas() 跑 bg + hud + 所有 fx 绘制不抛错', () => {
  const atlas = createAtlas(); // Node 下无 img，验证兜底路径
  const cam = stubCamera(0);
  const r = stubRenderer();
  assert.doesNotThrow(() => drawBackground(r, cam, 0));
  assert.doesNotThrow(() => drawHud(r, hudState({ weapon: 'RIFLE', star: true, checkpoint: 1 }), atlas));
  for (const e of [
    createFx('boom', 100, 80), createFx('spark', 100, 80), createFx('debris', 100, 80, 1, -1),
    createText(100, 80, '1000'), createCoinPop(100, 80, 2),
  ]) {
    assert.doesNotThrow(() => e.draw(r, cam, atlas), `${e.kind} 用真实图集绘制不应抛错`);
  }
  // 真实图集帧名应齐全
  for (const name of ['fx/boom_0', 'fx/boom_1', 'fx/boom_2', 'fx/spark', 'fx/debris',
    'item/coin_0', 'item/coin_1', 'item/coin_2', 'item/coin_3', 'hud/coin']) {
    assert.ok(atlas[name], `图集应有帧 ${name}`);
  }
});
