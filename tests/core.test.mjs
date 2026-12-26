// 核心（A 负责）：瓦片碰撞、玩家手感、武器弹道、镜头、输入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveAndCollide, rectSolid, boxOf, overlaps } from '../src/game/physics.ts';
import { Level, buildLevelData, START_X, START_Y } from '../src/game/level.ts';
import { Player } from '../src/game/player.ts';
import { Camera } from '../src/engine/camera.ts';
import { Input } from '../src/engine/input.ts';
import { WEAPONS, rotateAim } from '../src/game/weapons.ts';
import { PLAYER, TILE, GROUND_ROW } from '../src/game/constants.ts';

function makeWorld() {
  const level = new Level(buildLevelData());
  const input = new Input();
  const world = {
    level, input, cam: new Camera(), frame: 0, state: 'play',
    bullets: [], scored: 0, hits: [], killed: null, entities: [],
    audio: { play() {}, playMusic() {}, stopMusic() {}, unlock() {} },
    killPlayer(reason) { this.killed = reason; this.state = 'die'; },
    hitQuestionBlock(tx, ty, fromBelow) { this.hits.push({ tx, ty, fromBelow }); },
    spawnBullet(spec) { const b = { ...spec, alive: true, kind: spec.owner === 'player' ? 'bullet' : 'ebullet' }; this.bullets.push(b); this.entities.push(b); return b; },
    score(p) { this.scored += p; },
    emitBrickDebris() {}, bumpBlock() {}, spawnFx() {}, spawnText() {}, spawnCoinPop() {},
  };
  const p = new Player();
  p.reset(START_X, START_Y);
  world.player = p;
  return { world, p, level, input };
}

function step(world, n = 1) {
  for (let i = 0; i < n; i++) {
    world.input.beginFrame();
    world.frame++;
    world.player.update(world);
    // 子弹简单推进（测试弹道）
    for (const b of world.entities) { b.x += b.vx; b.y += b.vy; }
  }
}

test('physics: 水平撞墙停在瓦片边缘', () => {
  const level = new Level(buildLevelData());
  // 水管在 tx=38 高 3 格（顶到地面上一格，行 10..12）；玩家从左侧向右走
  const r = moveAndCollide(level, 37 * 16 + 8, GROUND_ROW * 16, 12, 16, 20, 0);
  assert.equal(r.hitRight, true);
  assert.equal(r.x, 38 * 16 - 6);
});

test('physics: 下落落在实心地面上（hitBottom）', () => {
  const level = new Level(buildLevelData());
  const r = moveAndCollide(level, 5 * 16 + 8, GROUND_ROW * 16 - 3, 12, 16, 0, 10);
  assert.equal(r.hitBottom, true);
  assert.equal(r.y, GROUND_ROW * 16);
});

test('physics: 顶头 hitTop 返回被顶瓦片', () => {
  const level = new Level(buildLevelData());
  // 问号块 (16, 9)：块底 y = 160；玩家站在地面顶 208，身高16 → 头顶 192，跳到 y-h=160 会撞
  const r = moveAndCollide(level, 16 * 16 + 8, 161 + 16 + 2, 12, 16, 0, -6);
  assert.equal(r.hitTop, true);
  assert.equal(r.hitTilesY[0].tx, 16);
  assert.equal(r.hitTilesY[0].ty, 9);
});

test('physics: 坑没有地面（掉下去）', () => {
  const level = new Level(buildLevelData());
  // 坑 69..70
  assert.equal(level.solidAt(69, GROUND_ROW), false);
  assert.equal(level.solidAt(70, GROUND_ROW), false);
  const r = moveAndCollide(level, 69 * 16 + 8, GROUND_ROW * 16 - 1, 12, 16, 0, 8);
  assert.equal(r.hitBottom, false);
});

test('player: 起步加速、步行上限 1.5、冲刺上限 2.5', () => {
  const { world, p, input } = makeWorld();
  input.setRaw('right', true);
  step(world, 1);
  assert.ok(p.vx > 0 && p.vx < 0.2, '首帧应是小加速度');
  step(world, 60);
  assert.ok(Math.abs(p.vx - PLAYER.MAX_WALK) < 1e-6, `步行应停在 ${PLAYER.MAX_WALK}, 实际 ${p.vx}`);
  input.setRaw('sprint', true);
  step(world, 60);
  assert.ok(Math.abs(p.vx - PLAYER.MAX_SPRINT) < 1e-6, `冲刺应停在 ${PLAYER.MAX_SPRINT}, 实际 ${p.vx}`);
});

test('player: 松开方向键摩擦减速到 0', () => {
  const { world, p, input } = makeWorld();
  input.setRaw('right', true); step(world, 30);
  input.setRaw('right', false);
  step(world, 60);
  assert.equal(p.vx, 0);
});

test('player: 反向按键刹车（先减速再反向）', () => {
  const { world, p, input } = makeWorld();
  input.setRaw('right', true); step(world, 40);
  const v0 = p.vx;
  input.setRaw('right', false); input.setRaw('left', true);
  step(world, 1);
  assert.ok(p.vx < v0, '应开始减速');
  assert.ok(v0 - p.vx >= PLAYER.SKID_DECEL - 1e-9, '刹车减速度');
  step(world, 40);
  assert.ok(p.vx < 0, '最终反向');
});

test('player: 长按跳比短按跳高（可变跳跃高度）', () => {
  const run = (holdFrames) => {
    const { world, p, input } = makeWorld();
    input.setRaw('jump', true);
    step(world, 1);
    const y0 = p.y;
    let minY = p.y;
    for (let i = 0; i < 70; i++) {
      if (i === holdFrames) input.setRaw('jump', false);
      step(world, 1);
      minY = Math.min(minY, p.y);
    }
    return y0 - minY;
  };
  const shortH = run(2);
  const longH = run(60);
  assert.ok(longH > shortH * 1.5, `长按(${longH.toFixed(1)}) 应明显高于短按(${shortH.toFixed(1)})`);
  assert.ok(longH > 3.2 * TILE && longH < 6.5 * TILE, `长按跳高度应在 3.2~6.5 格: ${(longH / 16).toFixed(2)} 格`);
});

test('player: 落地后 onGround=true，可再次起跳', () => {
  const { world, p, input } = makeWorld();
  input.setRaw('jump', true);
  step(world, 1);
  assert.equal(p.onGround, false);
  input.setRaw('jump', false);
  step(world, 80);
  assert.equal(p.onGround, true);
  assert.equal(p.y, GROUND_ROW * 16);
});

test('player: 助跑跳比站定跳跳得更高/初速更大', () => {
  const getJumpVy = (sprint, speedFrames) => {
    const { world, p, input } = makeWorld();
    if (sprint) input.setRaw('sprint', true);
    input.setRaw('right', true);
    step(world, speedFrames);
    input.setRaw('jump', true);
    step(world, 1);
    return p.vy;
  };
  const standing = getJumpVy(false, 0 + 1); // 几乎静止
  const running = getJumpVy(true, 40);
  assert.ok(running < standing, `助跑跳初速更负: ${running} vs ${standing}`);
});

test('player: 顶到问号块触发 hitQuestionBlock(tx,ty,true)', () => {
  const { world, p, input } = makeWorld();
  // 站在 (16,9) 问号块正下方：tx=16 → x=16*16+8 = 264，地面顶 208
  p.x = 16 * 16 + 8; p.y = GROUND_ROW * 16; p.vx = 0; p.vy = 0; p.onGround = true;
  world.cam.set(0, 4000);
  input.setRaw('jump', true);
  step(world, 30);
  assert.ok(world.hits.length >= 1, '应触发顶块');
  assert.equal(world.hits[0].tx, 16);
  assert.equal(world.hits[0].ty, 9);
  assert.equal(world.hits[0].fromBelow, true);
});

test('player: 行走撞到水管被挡住', () => {
  const { world, p, input } = makeWorld();
  p.x = 26 * 16 + 8; p.y = GROUND_ROW * 16; p.vx = 0; p.vy = 0; p.onGround = true;
  input.setRaw('right', true);
  step(world, 120);
  assert.ok(p.x <= 28 * 16 - 6 + 1e-6, `应被水管挡住, x=${p.x}`);
  assert.equal(p.vx, 0);
});

test('player: 卧倒（地面按↓且无方向）与起身', () => {
  const { world, p, input } = makeWorld();
  step(world, 5);
  input.setRaw('down', true);
  step(world, 2);
  assert.equal(p.prone, true);
  assert.equal(p.h, PLAYER.H_PRONE);
  input.setRaw('down', false);
  step(world, 2);
  assert.equal(p.prone, false);
  assert.equal(p.h, PLAYER.H_SMALL);
});

test('player: 八方向瞄准（上、斜上、下、平射）', () => {
  const { world, p, input } = makeWorld();
  step(world, 3);
  input.setRaw('up', true); step(world, 1);
  assert.equal(p.aimX, 0); assert.equal(p.aimY, -1);
  input.setRaw('right', true); step(world, 1);
  assert.ok(p.aimX > 0.7 && p.aimY < -0.7, '斜上 45°');
  input.setRaw('up', false); step(world, 1);
  assert.equal(p.aimX, 1); assert.equal(p.aimY, 0);
  // 空中按下 + 右 → 斜下；空中无方向按下 → 朝下
  input.setRaw('jump', true); step(world, 4);
  input.setRaw('down', true); step(world, 1);
  assert.ok(p.aimX > 0.7 && p.aimY > 0.7, '斜下 45°');
  input.setRaw('right', false); step(world, 1);
  assert.equal(p.aimX, 0); assert.equal(p.aimY, 1);
  input.setRaw('down', false); step(world, 1);
  assert.equal(p.aimX, 1); assert.equal(p.aimY, 0);
});

test('player: 开火生成子弹，有冷却，方向正确', () => {
  const { world, p, input } = makeWorld();
  step(world, 2);
  input.setRaw('fire', true);
  step(world, 1);
  assert.equal(world.bullets.length, 1);
  const b = world.bullets[0];
  assert.equal(b.owner, 'player');
  assert.ok(b.vx > 0 && Math.abs(b.vy) < 1e-9);
  step(world, 1);
  assert.equal(world.bullets.length, 1, '冷却中不应再发');
  step(world, WEAPONS.normal.cooldown);
  assert.equal(world.bullets.length, 2);
  // 同屏上限
  input.setRaw('fire', false);
  for (const bb of world.bullets) bb.alive = false;
  world.entities = world.entities.filter(e => e.alive);
  world.bullets = [];
  input.setRaw('fire', true);
  step(world, 200);
  assert.ok(world.bullets.filter(b => b.alive).length <= WEAPONS.normal.maxOnScreen);
});

test('player: 向上瞄准时子弹 vy<0', () => {
  const { world, input } = makeWorld();
  step(world, 2);
  input.setRaw('up', true); input.setRaw('fire', true);
  step(world, 1);
  assert.equal(world.bullets.length, 1);
  assert.ok(world.bullets[0].vy < -1 && Math.abs(world.bullets[0].vx) < 1e-9);
});

test('player: 武器切换（散射 5 发、机枪更快、激光伤害 2、火焰穿透）', () => {
  const { world, p, input } = makeWorld();
  step(world, 2);
  p.setWeapon(world, 'spread');
  input.setRaw('fire', true); step(world, 1);
  assert.equal(world.bullets.length, 5, '散射一次 5 发');
  const angles = world.bullets.map(b => Math.atan2(b.vy, b.vx) * 180 / Math.PI);
  assert.ok(Math.min(...angles) < -15 && Math.max(...angles) > 15);

  const w2 = makeWorld();
  w2.p.setWeapon(w2.world, 'machine');
  w2.input.setRaw('fire', true);
  step(w2.world, 12);
  assert.ok(w2.world.bullets.length >= 2, '机枪 12 帧内至少 2 发');

  const w3 = makeWorld();
  w3.p.setWeapon(w3.world, 'laser');
  w3.input.setRaw('fire', true); step(w3.world, 1);
  assert.equal(w3.world.bullets[0].dmg, 2);
  assert.equal(w3.world.bullets[0].pierce, 2);

  const w4 = makeWorld();
  w4.p.setWeapon(w4.world, 'flame');
  w4.input.setRaw('fire', true); step(w4.world, 1);
  assert.equal(w4.world.bullets[0].pierce, 3);
  assert.ok(w4.world.bullets[0].wave, '火焰弹带摆动');
});

test('player: 受伤——小身直接死；重装掉护甲并获得无敌帧', () => {
  const { world, p } = makeWorld();
  p.dead = false; p.alive = true;
  p.hurt(world, 'enemy');
  assert.equal(world.killed, 'enemy');
  assert.equal(world.state, 'die');

  const w2 = makeWorld();
  w2.p.dead = false; w2.p.alive = true;
  w2.p.grow(w2.world);
  assert.equal(w2.p.big, true);
  assert.equal(w2.p.h, PLAYER.H_BIG);
  w2.p.hurt(w2.world, 'enemy');
  assert.equal(w2.world.killed, null, '重装不直接死');
  assert.equal(w2.p.big, false);
  assert.equal(w2.p.invuln, PLAYER.INVULN_FRAMES);
  // 无敌期间再受伤无效
  w2.p.hurt(w2.world, 'enemy');
  assert.equal(w2.world.killed, null);
});

test('player: 星星无敌期间开火更快且不受伤', () => {
  const { world, p, input } = makeWorld();
  p.startStar(world);
  assert.ok(p.star > 0);
  p.hurt(world, 'enemy');
  assert.equal(world.killed, null);
  input.setRaw('fire', true);
  step(world, 16);
  assert.ok(world.bullets.length >= 3, '星星状态自动连发');
});

test('weapons: rotateAim 45°', () => {
  const v = rotateAim(1, 0, 45);
  assert.ok(Math.abs(v.x - Math.SQRT1_2) < 1e-9 && Math.abs(v.y - Math.SQRT1_2) < 1e-9);
});

test('camera: 只向前推进、钳制边界、像素对齐', () => {
  const cam = new Camera();
  cam.follow(100, 3392);
  const x1 = cam.x;
  assert.ok(x1 >= 0 && Number.isInteger(cam.x));
  cam.follow(50, 3392);
  assert.equal(cam.x, x1, '镜头不回退');
  cam.follow(99999, 3392);
  assert.equal(cam.x, 3392 - 256, '右边界钳制');
  cam.set(0, 3392);
  cam.follow(-500, 3392);
  assert.equal(cam.x, 0, '左边界钳制');
});

test('input: 键盘映射静态检查 + 边沿/消费', () => {
  const inp = new Input();
  inp.setRaw('jump', true);
  inp.beginFrame();
  assert.equal(inp.isDown('jump'), true);
  assert.equal(inp.justPressed('jump'), true);
  assert.equal(inp.consume('jump'), true);
  assert.equal(inp.justPressed('jump'), false, '消费后同帧不再触发');
  inp.beginFrame();
  assert.equal(inp.isDown('jump'), true);
  assert.equal(inp.justPressed('jump'), false, '持续按住不算刚按下');
  inp.setRaw('jump', false); inp.beginFrame();
  assert.equal(inp.isDown('jump'), false);
});

test('box: 重叠判定', () => {
  assert.equal(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), true);
  assert.equal(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 }), false);
  assert.deepEqual(boxOf(50, 100, 12, 16), { x: 44, y: 84, w: 12, h: 16 });
});

test('level: 基础尺寸与出生点', () => {
  const L = new Level(buildLevelData());
  assert.equal(L.width, 212);
  assert.equal(L.height, 15);
  assert.equal(L.tiles.length, 212 * 15);
  assert.equal(L.solidAt(Math.floor(START_X / 16), GROUND_ROW), true);
});
