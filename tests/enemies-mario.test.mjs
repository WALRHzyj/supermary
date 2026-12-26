// 玛丽系敌人单测（Agent B）：Goomba / Koopa（含壳）。
// 用 mock World（记录 score/spawnFx/killPlayer/audio，带真实 Level + Camera + Atlas），
// 不依赖 src/game/world.ts（集成者 A 的运行时实现）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGoomba } from '../src/game/enemies/goomba.ts';
import { createKoopa } from '../src/game/enemies/koopa.ts';
import { Level, buildLevelData } from '../src/game/level.ts';
import { Camera } from '../src/engine/camera.ts';
import { createAtlas } from '../src/engine/assets.ts';
import { TILE, ENEMY, GROUND_ROW } from '../src/game/constants.ts';

const GY = GROUND_ROW * TILE; // 208：地面顶面 y（脚底 y）

function makePlayer() {
  const p = {
    x: 0, y: GY, w: 12, h: 16, vx: 0, vy: 0, facing: 1,
    star: 0, invuln: 0, alive: true, dead: false,
    isInvincible() { return this.invuln > 0 || this.star > 0; },
  };
  return p;
}

function makeWorld() {
  const level = new Level(buildLevelData());
  const cam = new Camera();
  const atlas = createAtlas();
  const events = { scores: [], fx: [], audio: [], kills: [] };
  const world = {
    atlas, cam, level,
    audio: { play(name) { events.audio.push(name); }, playMusic() {}, stopMusic() {}, unlock() {} },
    frame: 0,
    state: 'play',
    paused: false,
    debug: false,
    entities: [],
    player: makePlayer(),
    events,
    _nextId: 1,
    nextId() { return this._nextId++; },
    addEntity(e) { this.entities.push(e); return e; },
    score(points, x, y) { events.scores.push({ points, x, y }); },
    spawnFx(kind, x, y) { const fx = { kind, x, y }; events.fx.push(fx); return fx; },
    spawnText() {},
    spawnCoinPop() {},
    spawnBullet(spec) { events.fx.push({ kind: 'bullet', ...spec }); return spec; },
    killPlayer(reason) { events.kills.push(reason); this.state = 'die'; },
    addCoin() {}, addOneUp() {},
    hitQuestionBlock() {}, emitBrickDebris() {}, bumpBlock() {},
    nextWeapon() { return 'normal'; },
    spawnEnemy() { throw new Error('mock world: spawnEnemy 未实现'); },
    spawnItem() { throw new Error('mock world: spawnItem 未实现'); },
  };
  return world;
}

/** 推进 n 帧：与 WorldImpl 一致——先 frame++，再 update */
function step(world, en, n = 1) {
  for (let i = 0; i < n; i++) {
    world.frame++;
    en.update(world);
  }
}

function makeRenderer() {
  return {
    calls: [],
    drawFrame(img, sx, sy, sw, sh, dx, dy, opts) {
      this.calls.push({ img, sx, sy, sw, sh, dx, dy, opts: opts || {} });
    },
  };
}

// ---------------- Goomba ----------------

test('goomba: 基本属性（w14 h14 / family mario / stompable / hp1）', () => {
  const w = makeWorld();
  const g = createGoomba(w, 100, GY, -1);
  assert.equal(g.kind, 'enemy');
  assert.equal(g.enemyType, 'goomba');
  assert.equal(g.family, 'mario');
  assert.equal(g.stompable, true);
  assert.equal(g.hp, 1);
  assert.equal(g.w, 14);
  assert.equal(g.h, 14);
  assert.equal(g.alive, true);
  assert.equal(g.facing, -1);
  assert.equal(typeof g.onStomp, 'function');
  assert.equal(typeof g.hitByBullet, 'function');
});

test('goomba: 以 GOOMBA_SPEED 行走（受重力贴地）', () => {
  const w = makeWorld();
  const g = createGoomba(w, 6 * TILE + 8, GY, 1);
  step(w, g, 30);
  assert.ok(Math.abs(g.x - (6 * TILE + 8 + 30 * ENEMY.GOOMBA_SPEED)) < 1e-6, `x=${g.x}`);
  assert.equal(g.vx, ENEMY.GOOMBA_SPEED);
  assert.equal(g.facing, 1);
  assert.equal(g.y, GY, '应站在地面上');
  assert.equal(g.vy, 0);
});

test('goomba: 撞到实心瓦片（水管）转身', () => {
  const w = makeWorld();
  // 水管在 col 28（x=448 起），高 2；从左侧向右走
  const g = createGoomba(w, 430, GY, 1);
  let hitFrame = -1;
  for (let i = 0; i < 60; i++) {
    step(w, g, 1);
    if (g.facing === -1) { hitFrame = i; break; }
  }
  assert.ok(hitFrame >= 0, '应撞墙转身');
  assert.equal(g.facing, -1);
  assert.equal(g.vx, -ENEMY.GOOMBA_SPEED);
  assert.ok(g.x + g.w / 2 <= 28 * TILE + 1e-6, `右缘不应穿进水管的左侧（x=${g.x}）`);
  // 转身后开始向左走
  const xAtTurn = g.x;
  step(w, g, 10);
  assert.ok(g.x < xAtTurn, '转身后应往回走');
});

test('goomba: 走出平台边缘会掉下去（坑 69-70 列）', () => {
  const w = makeWorld();
  // 地面段 0..68 列（x: 0..1104），坑从 1104 开始
  const g = createGoomba(w, 1095, GY, 1);
  let fell = false;
  for (let i = 0; i < 120; i++) {
    step(w, g, 1);
    if (g.y > GY + 16) { fell = true; break; }
  }
  assert.equal(fell, true, `应掉进坑里（y=${g.y}）`);
  assert.ok(g.vy > 0, '下落中 vy 应为正');
  assert.equal(g.alive, true, '刚掉下去还没到回收线');
  // 继续下落直到出界回收
  step(w, g, 120);
  assert.equal(g.alive, false, '掉出世界后应回收');
});

test('goomba: 被踩 → 变扁 20 帧 → alive=false；+100 分 / stomp 音效 / 回弹 true', () => {
  const w = makeWorld();
  const g = createGoomba(w, 8 * TILE + 8, GY, -1);
  assert.equal(g.onStomp(w), true);
  assert.equal(g.state, 'flat');
  assert.equal(g.flatTimer, 20);
  assert.equal(g.vx, 0);
  assert.equal(g.vy, 0);
  assert.deepEqual(w.events.scores.map(s => s.points), [ENEMY.GOOMBA_STOMP_SCORE]);
  assert.deepEqual(w.events.audio, ['stomp']);
  // 变扁期间不再被踩/不会重复计分
  assert.equal(g.onStomp(w), false, '已经变扁不应再次触发');
  assert.equal(w.events.scores.length, 1);
  // 20 帧计时
  step(w, g, 19);
  assert.equal(g.alive, true, '19 帧时应还在');
  assert.equal(g.flatTimer, 1);
  step(w, g, 1);
  assert.equal(g.alive, false, '第 20 帧后消失');
  assert.equal(g.state, 'dead');
});

test('goomba: 变扁期间不移动、不参与玩家碰撞（dormant 标记）', () => {
  const w = makeWorld();
  const g = createGoomba(w, 8 * TILE + 8, GY, 1);
  const x0 = g.x;
  g.onStomp(w);
  assert.equal(g.dormant, true);
  step(w, g, 5);
  assert.equal(g.x, x0, '变扁后不应移动');
});

test('goomba: 被子弹击中 → 立刻死 + boom fx(x, y-8) + 100 分 + boom 音效', () => {
  const w = makeWorld();
  const g = createGoomba(w, 9 * TILE + 8, GY, -1);
  const bullet = { kind: 'bullet', x: g.x, y: g.y - 7, dmg: 1, pierce: 0 };
  const got = g.hitByBullet(w, bullet);
  assert.equal(got, true, '应消耗子弹');
  assert.equal(g.alive, false);
  assert.equal(g.state, 'dead');
  assert.deepEqual(w.events.fx, [{ kind: 'boom', x: g.x, y: g.y - 8 }]);
  assert.deepEqual(w.events.scores.map(s => s.points), [100]);
  assert.deepEqual(w.events.audio, ['boom']);
});

test('goomba: 变扁中也能被子弹补掉（不重复计分逻辑由调用方保证）', () => {
  const w = makeWorld();
  const g = createGoomba(w, 9 * TILE + 8, GY, -1);
  g.onStomp(w);
  const got = g.hitByBullet(w, { dmg: 1 });
  assert.equal(got, true);
  assert.equal(g.alive, false);
  step(w, g, 25);
  assert.equal(g.alive, false);
});

test('goomba: dormant 时不动、仍画 idle 帧；进入镜头后激活', () => {
  const w = makeWorld();
  const g = createGoomba(w, 1000, GY, 1, { dormant: true });
  const x0 = g.x;
  w.player.x = 0; w.player.y = GY;
  step(w, g, 10);
  assert.equal(g.x, x0, '休眠时不应移动');
  assert.equal(g.dormant, true);
  // dormant 时仍会绘制
  const r = makeRenderer();
  w.cam.set(1000, w.level.pixelWidth);
  g.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 1, '休眠时也应绘制 idle 帧');
  assert.equal(r.calls[0].sw, 16);
  // 镜头右缘越过 x - ACTIVATE_MARGIN 后激活
  w.cam.set(g.x - w.cam.viewW + ENEMY.ACTIVATE_MARGIN - 1, w.level.pixelWidth);
  step(w, g, 1);
  assert.equal(g.dormant, false, '进入镜头应激活');
  const x1 = g.x;
  step(w, g, 5);
  assert.ok(g.x > x1, '激活后应开始移动');
});

test('goomba: 休眠时玩家靠近 <160px 也会激活', () => {
  const w = makeWorld();
  const g = createGoomba(w, 1000, GY, -1, { dormant: true });
  w.cam.set(0, w.level.pixelWidth);
  w.player.x = 1000 - 200; w.player.y = GY;
  step(w, g, 3);
  assert.equal(g.dormant, true, '200px 远不应激活');
  assert.equal(g.x, 1000);
  w.player.x = 1000 - 100; // 100px < 160px
  const x0 = g.x;
  step(w, g, 1);
  assert.equal(g.dormant, false, '玩家靠近应激活');
  step(w, g, 5);
  assert.ok(g.x < x0, '激活后应按朝向(左)移动');
});

test('goomba: 非 dormant 立即行动', () => {
  const w = makeWorld();
  const g = createGoomba(w, 6 * TILE + 8, GY, 1, { dormant: false });
  const x0 = g.x;
  step(w, g, 1);
  assert.ok(g.x > x0);
});

test('goomba: 绘制用行走两帧（每 10 帧切换）、facing=1 时 flipX、离屏不画', () => {
  const w = makeWorld();
  const g = createGoomba(w, 6 * TILE + 8, GY, 1);
  w.cam.set(0, w.level.pixelWidth);
  const r = makeRenderer();

  // 初始帧：walk_0（图集原画朝右，与 player.ts 一致：朝左才 flipX）
  g.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].sw, 16); assert.equal(r.calls[0].sh, 16);
  assert.equal(r.calls[0].opts.flipX, false, 'facing=1（朝右）不翻转');
  // 锚点：默认 (w/2, h) = (8, 16)
  const f0 = w.atlas['enemy/goomba_walk_0'];
  const f1 = w.atlas['enemy/goomba_walk_1'];
  assert.equal(r.calls[0].dx, w.cam.toScreenX(g.x) - f0.ax);
  assert.equal(r.calls[0].dy, w.cam.toScreenY(g.y) - f0.ay);

  // 10 帧后切到 walk_1
  step(w, g, 10);
  r.calls.length = 0;
  g.draw(r, w.cam, w.atlas);
  assert.equal(r.calls[0].dx, w.cam.toScreenX(g.x) - f1.ax, '10 帧后应切换第二帧（帧宽相同默认锚点）');
  // 再 10 帧回到 walk_0
  step(w, g, 10);
  r.calls.length = 0;
  g.draw(r, w.cam, w.atlas);
  const idx = Math.floor(g.animT / 10) % 2;
  assert.equal(idx, 0);

  // 朝左 → flipX true
  g.facing = -1;
  r.calls.length = 0;
  g.draw(r, w.cam, w.atlas);
  assert.equal(r.calls[0].opts.flipX, true);

  // 离屏不画
  const far = createGoomba(w, 1200, GY, -1);
  w.cam.set(0, w.level.pixelWidth);
  r.calls.length = 0;
  far.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 0, '离屏时应跳过绘制');
});

test('goomba: 变扁时绘制 flat 帧', () => {
  const w = makeWorld();
  const g = createGoomba(w, 6 * TILE + 8, GY, 1);
  w.cam.set(0, w.level.pixelWidth);
  g.onStomp(w);
  const r = makeRenderer();
  g.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].sw, 16);
  assert.equal(r.calls[0].sh, 16);
  // flat 帧与 walk 帧高度一致（都是 16×16），用 dy/dx 区分不了；改查 draw 使用了 flat 画面：
  // 通过替换 atlas 的 flat 帧尺寸来验证选帧
  const atlas2 = { ...w.atlas, 'enemy/goomba_flat': { ...w.atlas['enemy/goomba_flat'], w: 16, h: 16, ax: 7, ay: 15 } };
  r.calls.length = 0;
  g.draw(r, w.cam, atlas2);
  assert.equal(r.calls[0].dx, w.cam.toScreenX(g.x) - 7, '应变扁帧的锚点');
  assert.equal(r.calls[0].dy, w.cam.toScreenY(g.y) - 15);
});

// ---------------- Koopa ----------------

test('koopa: 基本属性（w14 h22 / family mario / stompable / hp1）与行走', () => {
  const w = makeWorld();
  const k = createKoopa(w, 6 * TILE + 8, GY, 1);
  assert.equal(k.enemyType, 'koopa');
  assert.equal(k.family, 'mario');
  assert.equal(k.stompable, true);
  assert.equal(k.hp, 1);
  assert.equal(k.w, 14);
  assert.equal(k.h, 22);
  assert.equal(k.state, 'walk');
  step(w, k, 30);
  assert.ok(Math.abs(k.x - (6 * TILE + 8 + 30 * ENEMY.KOOPA_SPEED)) < 1e-6, `x=${k.x}`);
  assert.equal(k.y, GY, '应站在地面上');
});

test('koopa: 撞墙转身（与 goomba 相同行走逻辑）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 430, GY, 1);
  let turned = false;
  for (let i = 0; i < 60; i++) {
    step(w, k, 1);
    if (k.facing === -1) { turned = true; break; }
  }
  assert.equal(turned, true);
  assert.equal(k.vx, -ENEMY.KOOPA_SPEED);
  assert.ok(k.x + k.w / 2 <= 28 * TILE + 1e-6);
});

test('koopa: 被踩 → 变壳（h=14, w=14, vx=0, state=shell）；+100 / stomp / 返回 true', () => {
  const w = makeWorld();
  const k = createKoopa(w, 8 * TILE + 8, GY, -1);
  assert.equal(k.onStomp(w), true);
  assert.equal(k.state, 'shell');
  assert.equal(k.w, 14);
  assert.equal(k.h, 14);
  assert.equal(k.vx, 0);
  assert.equal(k.alive, true);
  assert.deepEqual(w.events.scores.map(s => s.points), [ENEMY.KOOPA_STOMP_SCORE]);
  assert.deepEqual(w.events.audio, ['stomp']);
  // 静止壳保持静止
  const x0 = k.x;
  w.player.x = 0; w.player.y = GY; // 玩家在远处
  step(w, k, 20);
  assert.equal(k.x, x0);
  assert.equal(k.state, 'shell');
  assert.equal(k.w, 14);
  assert.equal(k.h, 14);
});

test('koopa: 静止壳再被踩（onStomp）→ 朝远离玩家方向滑行 SHELL_SPEED；+400 / kick', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 400; w.player.y = GY; // 玩家在壳左侧
  k.onStomp(w); // → 壳
  w.frame++;
  const got = k.onStomp(w); // 再踩 → 踢
  assert.equal(got, true);
  assert.equal(k.state, 'slide');
  assert.equal(k.vx, ENEMY.SHELL_SPEED, '向右滑（远离左侧玩家）');
  assert.equal(k.facing, 1);
  assert.deepEqual(w.events.scores.map(s => s.points), [100, ENEMY.KOOPA_KICK_SCORE]);
  assert.deepEqual(w.events.audio, ['stomp', 'kick']);
  // 滑行速度：10 帧位移 = 10 * SHELL_SPEED（无阻挡）
  const x0 = k.x;
  step(w, k, 10);
  assert.ok(Math.abs(k.x - (x0 + 10 * ENEMY.SHELL_SPEED)) < 1e-6, `x=${k.x}`);
  assert.equal(k.y, GY);
});

test('koopa: 玩家在壳右侧时朝左滑；x 相同时按玩家朝向取反', () => {
  const w = makeWorld();
  // 玩家在右侧 → 向左滑
  const k1 = createKoopa(w, 500, GY, -1);
  w.player.x = 600; w.player.y = GY;
  k1.onStomp(w); w.frame++; k1.onStomp(w);
  assert.equal(k1.vx, -ENEMY.SHELL_SPEED);
  assert.equal(k1.facing, -1);

  // x 完全相同：玩家朝右(facing=1) → 壳向左
  const w2 = makeWorld();
  const k2 = createKoopa(w2, 500, GY, -1);
  w2.player.x = 500; w2.player.y = GY; w2.player.facing = 1;
  k2.onStomp(w2); w2.frame++; k2.onStomp(w2);
  assert.equal(k2.vx, -ENEMY.SHELL_SPEED, 'x 相等且玩家朝右 → 壳向左');
  // 玩家朝左 → 壳向右
  const w3 = makeWorld();
  const k3 = createKoopa(w3, 500, GY, -1);
  w3.player.x = 500; w3.player.y = GY; w3.player.facing = -1;
  k3.onStomp(w3); w3.frame++; k3.onStomp(w3);
  assert.equal(k3.vx, ENEMY.SHELL_SPEED);
});

test('koopa: 玩家从侧面碰到静止壳（update 内检测）→ 踢出并脱离，不误伤玩家', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 0; w.player.y = GY;
  k.onStomp(w); // → 静止壳（contactLockUntil = frame + 6）
  w.frame += 6; // 让踩踏后的接触免疫过期
  // 玩家从左侧贴上来（vy=0，不是从上方落下）
  w.player.x = 490; w.player.y = GY; w.player.vy = 0;
  w.events.scores.length = 0; w.events.audio.length = 0;
  step(w, k, 1);
  assert.equal(k.state, 'slide');
  assert.equal(k.vx, ENEMY.SHELL_SPEED);
  assert.deepEqual(w.events.scores.map(s => s.points), [ENEMY.KOOPA_KICK_SCORE]);
  assert.deepEqual(w.events.audio, ['kick']);
  assert.equal(w.events.kills.length, 0, '踢壳不应伤到玩家');
  // 壳被挪出玩家盒（不再重叠）
  const shellLeft = k.x - k.w / 2, pRight = 490 + 6;
  assert.ok(shellLeft >= pRight - 1e-6, `壳应脱离玩家（shellLeft=${shellLeft}, pRight=${pRight}）`);
});

test('koopa: 玩家从上方落下（脚底在壳上部 40%）时不触发侧撞踢壳（留给 onStomp）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 0; w.player.y = GY;
  k.onStomp(w); // 静止壳 h=14 → 顶部 y = 194，上部 40% → y <= 199.6
  w.frame += 6; // 免疫窗口已过，专门验证「从上方」判定
  // 玩家下落中，脚底在壳顶部区域，水平重叠
  w.player.x = 500; w.player.y = 197; w.player.vy = 2;
  step(w, k, 1);
  assert.equal(k.state, 'shell', '下落踩踏的接触不应在 update 里被当成侧撞踢出');
  assert.equal(w.events.kills.length, 0, '也不应伤害玩家');
  // 而 onStomp 可以正常把壳踢出
  w.frame++;
  const got = k.onStomp(w);
  assert.equal(got, true);
  assert.equal(k.state, 'slide');
});

test('koopa: 踩踏回弹帧（vy<0、玩家仍与壳重叠）不会被侧撞逻辑立刻再踢/误杀', () => {
  // 模拟 world.ts 顺序：先实体 update，再碰撞解算（onStomp 把玩家 vy 设为负的回弹速度）
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 500; w.player.y = 188; w.player.vy = 2; // 从上方落下踩到
  assert.equal(k.onStomp(w), true, '踩踏 → 变壳');
  w.player.vy = -3.3; // 玩家回弹
  // 下一帧：壳先 update（此时玩家仍与壳重叠，vy<0）
  step(w, k, 1);
  assert.equal(k.state, 'shell', '回弹帧不应被侧撞逻辑立刻再踢');
  assert.equal(w.events.kills.length, 0, '也不应伤到玩家');
  assert.deepEqual(w.events.scores.map(s => s.points), [ENEMY.KOOPA_STOMP_SCORE], '不应多计 400 分');
  // 再踩静止壳 → 滑行；回弹帧里滑行壳也不能把刚踩它的玩家撞死
  w.frame++;
  assert.equal(k.onStomp(w), true);
  assert.equal(k.state, 'slide');
  w.player.x = k.x; w.player.y = k.y - 6; w.player.vy = -3.3; // 仍与壳重叠、正在回弹
  step(w, k, 1);
  assert.equal(w.events.kills.length, 0, '滑行壳在回弹帧不应击杀刚踩它的玩家');
  assert.equal(k.state, 'slide', '滑行壳应继续滑行');
  // 免疫窗口过后，侧面的玩家恢复正常受伤
  w.frame += 8;
  w.player.x = k.x + k.slideDir * 2; w.player.y = GY; w.player.vy = 0;
  step(w, k, 1);
  assert.ok(w.events.kills.length >= 1, '免疫窗口过后侧面接触应击杀玩家');
});

test('koopa: 滑行的壳撞死另一个敌人（+300 / boom fx / 命中或 alive=false）', () => {
  const w = makeWorld();
  const shell = createKoopa(w, 460, GY, -1);
  w.player.x = 100; w.player.y = GY; // 玩家远离
  shell.onStomp(w); w.frame++; shell.onStomp(w); // → 向右滑
  assert.equal(shell.state, 'slide');

  const goomba = createGoomba(w, 500, GY, -1); // 挡在右侧（不用 update，静止当靶子）
  w.entities = [shell, goomba];

  let killed = false;
  for (let i = 0; i < 40; i++) {
    step(w, shell, 1);
    if (!goomba.alive) { killed = true; break; }
  }
  assert.equal(killed, true, '滑行壳应撞死挡路的蘑菇怪');
  assert.ok(w.events.fx.some(f => f.kind === 'boom' && f.x === goomba.x), '应有爆炸特效');
  assert.ok(w.events.scores.some(s => s.points === 300), '撞死敌人应 +300');
  assert.equal(shell.alive, true, '壳本身应继续存活');
  assert.equal(shell.state, 'slide');
});

test('koopa: 滑行壳撞到有 hitByShell 的敌人时调用它（而非直接 alive=false）', () => {
  const w = makeWorld();
  const shell = createKoopa(w, 460, GY, -1);
  w.player.x = 100; w.player.y = GY;
  shell.onStomp(w); w.frame++; shell.onStomp(w);

  const calls = [];
  const target = {
    id: w.nextId(), kind: 'enemy', enemyType: 'soldier', family: 'contra',
    stompable: false, hp: 3, x: 500, y: GY, w: 14, h: 24, vx: 0, vy: 0,
    alive: true, facing: -1,
    update() {}, draw() {},
    hitByShell(world, s) { calls.push({ world, shell: s }); this.alive = false; },
  };
  w.entities = [shell, target];
  for (let i = 0; i < 40 && target.alive; i++) step(w, shell, 1);
  assert.equal(calls.length, 1, '应调用 hitByShell');
  assert.equal(calls[0].shell, shell);
  assert.equal(target.alive, false);
  assert.ok(w.events.fx.some(f => f.kind === 'boom'));
  assert.ok(w.events.scores.some(s => s.points === 300));
});

test('koopa: 滑行壳撞到水管反弹（反向并保持 SHELL_SPEED）', () => {
  const w = makeWorld();
  const shell = createKoopa(w, 420, GY, 1);
  w.player.x = 100; w.player.y = GY;
  shell.onStomp(w); w.frame++; shell.onStomp(w); // 玩家在左 → 向右滑
  assert.equal(shell.state, 'slide');
  assert.equal(shell.slideDir, 1);
  w.entities = [shell];

  let bouncedAt = -1;
  for (let i = 0; i < 40; i++) {
    step(w, shell, 1);
    if (shell.slideDir === -1) { bouncedAt = i; break; }
  }
  assert.ok(bouncedAt >= 0, '应撞水管反弹');
  assert.equal(shell.slideDir, -1);
  assert.equal(shell.vx, -ENEMY.SHELL_SPEED);
  assert.equal(shell.facing, -1);
  assert.ok(shell.x + shell.w / 2 <= 28 * TILE + 1e-6, `不应穿进水管的左侧（x=${shell.x}）`);
  assert.ok(w.events.audio.includes('shell_hit'), '反弹应播放 shell_hit');
  // 反弹后开始往回走
  const x0 = shell.x;
  step(w, shell, 5);
  assert.ok(shell.x < x0);
});

test('koopa: 滑行中的壳再被踩（onStomp）→ 停下变静止壳，无计分，stomp 音效', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 400; w.player.y = GY;
  k.onStomp(w); w.frame++; k.onStomp(w); // 滑行
  assert.equal(k.state, 'slide');
  w.entities = [k];
  step(w, k, 3);
  const scoresBefore = w.events.scores.length;
  const audioBefore = w.events.audio.length;
  const got = k.onStomp(w);
  assert.equal(got, true);
  assert.equal(k.state, 'shell');
  assert.equal(k.vx, 0);
  assert.equal(k.alive, true);
  assert.equal(w.events.scores.length, scoresBefore, '停下不应计分');
  assert.deepEqual(w.events.audio.slice(audioBefore), ['stomp']);
  // 停在原地
  const x0 = k.x;
  w.player.x = 100; w.player.y = GY;
  step(w, k, 10);
  assert.equal(k.x, x0);
});

test('koopa: 滑行壳从侧面撞到玩家 → killPlayer("enemy")（无敌/星星时无效）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 460, GY, -1);
  w.player.x = 100; w.player.y = GY;
  k.onStomp(w); w.frame++; k.onStomp(w); // 向右滑
  w.entities = [k];
  // 玩家站在滑行路线上（同高度，vy=0 → 侧面接触）
  w.player.x = 480; w.player.y = GY; w.player.vy = 0;
  let hit = false;
  for (let i = 0; i < 20; i++) {
    step(w, k, 1);
    if (w.events.kills.length) { hit = true; break; }
  }
  assert.equal(hit, true, '滑行壳应击杀侧面的玩家');
  assert.deepEqual(w.events.kills, ['enemy']);

  // 星星无敌：不击杀
  const w2 = makeWorld();
  const k2 = createKoopa(w2, 460, GY, -1);
  w2.player.x = 100; w2.player.y = GY;
  k2.onStomp(w2); w2.frame++; k2.onStomp(w2);
  w2.entities = [k2];
  w2.player.x = 480; w2.player.y = GY; w2.player.vy = 0; w2.player.star = 300;
  step(w2, k2, 20);
  assert.equal(w2.events.kills.length, 0, '星星无敌时不应被壳击杀');

  // 受击无敌（invuln > 0）同样不击杀
  const w3 = makeWorld();
  const k3 = createKoopa(w3, 460, GY, -1);
  w3.player.x = 100; w3.player.y = GY;
  k3.onStomp(w3); w3.frame++; k3.onStomp(w3);
  w3.entities = [k3];
  w3.player.x = 480; w3.player.y = GY; w3.player.vy = 0; w3.player.invuln = 60;
  step(w3, k3, 20);
  assert.equal(w3.events.kills.length, 0, 'invuln 期间不应被壳击杀');
});

test('koopa: 滑行壳撞到有 player.hurt 的玩家时走 hurt（重装只掉护甲，不直接 killPlayer）', () => {
  const w = makeWorld();
  let hurtCalls = [];
  w.player.hurt = function (world, reason) { hurtCalls.push({ world, reason }); return true; };
  const k = createKoopa(w, 460, GY, -1);
  w.player.x = 100; w.player.y = GY;
  k.onStomp(w); w.frame++; k.onStomp(w); // 向右滑
  w.entities = [k];
  w.frame += 8; // 过免疫窗口
  w.player.x = 480; w.player.y = GY; w.player.vy = 0;
  for (let i = 0; i < 20 && !hurtCalls.length; i++) step(w, k, 1);
  assert.equal(hurtCalls.length >= 1, true, '应调用 player.hurt');
  assert.equal(hurtCalls[0].reason, 'enemy');
  assert.equal(hurtCalls[0].world, w);
});

test('koopa: 踩/踢后的短暂免疫窗口里临时 dormant=true（让 world 通用碰撞跳过），窗口后恢复', () => {
  const w = makeWorld();
  // 行走 → 踩一下变壳：dormant 临时为 true
  const k = createKoopa(w, 500, GY, -1);
  w.player.x = 0; w.player.y = GY;
  k.onStomp(w);
  assert.equal(k.dormant, true, '踩踏后窗口期应用 dormant 标记让通用碰撞跳过');
  step(w, k, 1);
  assert.equal(k.dormant, true, '窗口期内保持');
  assert.equal(k.dormantGuard, true);
  step(w, k, 6);
  assert.equal(k.dormant, false, '窗口结束后恢复为 false（本来不是休眠）');
  assert.equal(k.dormantGuard, false);

  // 滑行壳：再踢一次 → 窗口期同样临时 dormant，结束后恢复
  w.frame++;
  assert.equal(k.onStomp(w), true);
  assert.equal(k.state, 'slide');
  assert.equal(k.dormant, true, '踢壳后窗口期临时 dormant');
  assert.equal(k.dormantGuard, true);
  w.entities = [k];
  step(w, k, 6);
  assert.equal(k.dormant, true);
  step(w, k, 1);
  assert.equal(k.dormant, false, '窗口结束后恢复');
  assert.equal(k.state, 'slide', '壳仍在滑行');
});

test('koopa: dormant 是真实休眠时，踩踏后的窗口结束会恢复为 true（保持未激活语义）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  w.cam.set(0, w.level.pixelWidth);
  w.player.x = 0; w.player.y = GY;
  k.dormant = true; // 模拟尚未激活（正常不会踩到，仅验证状态恢复逻辑）
  k.dormantGuard = false;
  k.onStomp(w);
  assert.equal(k.dormant, true);
  w.player.x = 0; w.frame += 7;
  step(w, k, 1);
  assert.equal(k.dormant, true, '原本休眠的应恢复为休眠');
  assert.equal(k.dormantGuard, false);
});

test('koopa: 滑行壳不会击杀从上方落下的玩家（留给 onStomp）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 460, GY, -1);
  w.player.x = 100; w.player.y = GY;
  k.onStomp(w); w.frame++; k.onStomp(w); // 向右滑
  w.entities = [k];
  // 玩家在壳正上方下落，脚底在壳顶部区域
  w.player.x = 480; w.player.y = GY - 12; w.player.vy = 3; // y=196；壳顶 194，上部 40% → <=199.6
  step(w, k, 1);
  assert.equal(w.events.kills.length, 0, '从上方踩下不应被壳侧撞杀死');
});

test('koopa: 被子弹击中 → 行走/壳/滑行三种状态都直接炸掉 + 100 分 + boom', () => {
  for (const setup of ['walk', 'shell', 'slide']) {
    const w = makeWorld();
    const k = createKoopa(w, 500, GY, -1);
    w.player.x = 400; w.player.y = GY;
    if (setup !== 'walk') {
      k.onStomp(w);
      if (setup === 'slide') { w.frame++; k.onStomp(w); }
    }
    w.events.scores.length = 0; w.events.fx.length = 0; w.events.audio.length = 0;
    const got = k.hitByBullet(w, { dmg: 1 });
    assert.equal(got, true, `${setup}: 应消耗子弹`);
    assert.equal(k.alive, false, `${setup}: 应死亡`);
    assert.equal(k.hp, 0);
    assert.ok(w.events.fx.some(f => f.kind === 'boom' && f.x === k.x && f.y === k.y - 8), `${setup}: boom fx`);
    assert.ok(w.events.scores.some(s => s.points === 100), `${setup}: +100`);
    assert.ok(w.events.audio.includes('boom'), `${setup}: boom 音效`);
  }
});

test('koopa: 被滑行壳撞到（hitByShell）→ 立刻死（fx/计分由壳负责）', () => {
  const w = makeWorld();
  const k = createKoopa(w, 500, GY, -1);
  k.hitByShell(w, {});
  assert.equal(k.alive, false);
  assert.equal(k.state, 'dead');
  assert.equal(w.events.scores.length, 0);
});

test('koopa: 绘制——行走两帧 / 壳帧 / flipX / 离屏不画', () => {
  const w = makeWorld();
  const k = createKoopa(w, 6 * TILE + 8, GY, 1);
  w.cam.set(0, w.level.pixelWidth);
  const r = makeRenderer();

  // 行走帧：16×24（图集原画朝右 → facing=1 不翻转）
  k.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].sw, 16);
  assert.equal(r.calls[0].sh, 24);
  assert.equal(r.calls[0].opts.flipX, false, 'facing=1（朝右）不翻转');
  const fw = w.atlas['enemy/koopa_walk_0'];
  assert.equal(r.calls[0].dx, w.cam.toScreenX(k.x) - fw.ax);
  assert.equal(r.calls[0].dy, w.cam.toScreenY(k.y) - fw.ay);
  // 朝左时翻转
  k.facing = -1;
  r.calls.length = 0;
  k.draw(r, w.cam, w.atlas);
  assert.equal(r.calls[0].opts.flipX, true);
  k.facing = 1;

  // 10 帧后切到 walk_1
  step(w, k, 10);
  const idx = Math.floor(k.animT / 10) % 2;
  assert.equal(idx, 1, '10 帧后应切到第二帧');

  // 变壳后画 shell 帧（16×16）
  w.player.x = 0; w.player.y = GY;
  k.onStomp(w);
  r.calls.length = 0;
  k.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].sw, 16);
  assert.equal(r.calls[0].sh, 16);

  // 滑行时也是 shell 帧，flipX 跟随朝左/朝右
  w.frame++;
  k.onStomp(w); // 玩家在左 → 向右滑
  r.calls.length = 0;
  k.draw(r, w.cam, w.atlas);
  assert.equal(r.calls[0].sh, 16);
  assert.equal(r.calls[0].opts.flipX, false, '向右滑不翻转');

  // 离屏不画
  const far = createKoopa(w, 1300, GY, -1);
  r.calls.length = 0;
  far.draw(r, w.cam, w.atlas);
  assert.equal(r.calls.length, 0);
});

test('koopa: dormant 激活（镜头/玩家距离）；休眠时不动', () => {
  const w = makeWorld();
  const k = createKoopa(w, 1000, GY, -1, { dormant: true });
  w.cam.set(0, w.level.pixelWidth);
  w.player.x = 0; w.player.y = GY;
  const x0 = k.x;
  step(w, k, 10);
  assert.equal(k.x, x0);
  assert.equal(k.dormant, true);
  // 相机推进到可见
  w.cam.set(1000 - w.cam.viewW + ENEMY.ACTIVATE_MARGIN, w.level.pixelWidth);
  step(w, k, 1);
  assert.equal(k.dormant, false);
  step(w, k, 5);
  assert.ok(k.x < x0, '激活后应按朝向(左)移动');

  // 玩家距离 < 160px 激活
  const w2 = makeWorld();
  const k2 = createKoopa(w2, 1000, GY, 1, { dormant: true });
  w2.cam.set(0, w2.level.pixelWidth);
  w2.player.x = 850; w2.player.y = GY; // 150px
  step(w2, k2, 1);
  assert.equal(k2.dormant, false);
});
