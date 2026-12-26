// Agent C 测试：道具（蘑菇 / 火花 / 星星 / 1UP / 武器胶囊）。
// 本地 mock World + 真实 Level（瓦片碰撞）；不依赖 src/game/world.ts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Level } from '../src/game/level.ts';
import { ITEM, RULES, TILE, GROUND_ROW, GROUND_Y, PLAYER } from '../src/game/constants.ts';
import { createAtlas } from '../src/engine/assets.ts';
import { Camera } from '../src/engine/camera.ts';
import { createItem } from '../src/game/items.ts';

const W = 60, H = 15;

function makeLevel(extra = []) {
  const tiles = new Array(W * H).fill('.');
  for (let tx = 0; tx < W; tx++) { tiles[GROUND_ROW * W + tx] = 'X'; tiles[(GROUND_ROW + 1) * W + tx] = 'X'; }
  for (const [tx, ty, ch = 'X'] of extra) tiles[ty * W + tx] = ch;
  return new Level({
    width: W, height: H, tiles,
    qMeta: {}, brickCoins: {}, spawns: [], checkpoints: [], poleCol: W - 1, castleCol: W - 1, time: 400,
  });
}

/** 可记录的玩家假人：默认实现 grow/setWeapon/startStar，记录调用 */
function makePlayer(over = {}) {
  return {
    x: 10, y: GROUND_Y, w: PLAYER.W, h: PLAYER.H_SMALL, vx: 0, vy: 0,
    facing: 1, alive: true, dead: false, big: false, invuln: 0, star: 0,
    calls: [],
    isInvincible() { return this.invuln > 0 || this.star > 0; },
    grow(world) {
      this.calls.push('grow');
      // 对齐真实 Player.grow：真正变大时自己播 powerup_big；已大时只加「分」
      if (!this.big) { this.big = true; this.h = PLAYER.H_BIG; world?.audio?.play?.('powerup_big'); }
    },
    setWeapon(_w, id) { this.calls.push(['setWeapon', id]); },
    startStar() { this.calls.push('startStar'); this.star = 600; },
    ...over,
  };
}

function makeWorld(opts = {}) {
  const calls = { scores: [], sfx: [], oneUps: [], items: [], fx: [], texts: [] };
  let nextId = 1;
  let weaponIdx = 0;
  const weapons = ['spread', 'machine', 'laser', 'flame'];
  const level = opts.level || makeLevel(opts.extra || []);
  const player = opts.player || makePlayer(opts.playerOver);
  const cam = new Camera();
  const world = {
    atlas: createAtlas(),
    audio: { play(n) { calls.sfx.push(n); }, playMusic() {}, stopMusic() {}, unlock() {} },
    cam,
    level,
    input: { isDown: () => false, justPressed: () => false },
    frame: 0,
    player,
    entities: [],
    state: 'play', paused: false, debug: false,
    levelData: level.data,
    nextId() { return nextId++; },
    addEntity(e) { world.entities.push(e); return e; },
    spawnEnemy() { throw new Error('items 不应生成敌人'); },
    spawnItem(kind, x, y, weaponId) { calls.items.push({ kind, x, y, weaponId }); return { alive: true }; },
    spawnBullet() { throw new Error('items 不应生成子弹'); },
    spawnFx(kind, x, y) { calls.fx.push({ kind, x, y }); return { alive: true }; },
    spawnCoinPop() {},
    spawnText(x, y, text) { calls.texts.push({ x, y, text }); },
    score(points, x, y) { calls.scores.push({ points, x, y }); },
    addCoin() { calls.coins = (calls.coins || 0) + 1; },
    addOneUp() { calls.oneUps.push(1); },
    killPlayer(reason) { calls.kills = (calls.kills || []); calls.kills.push(reason); },
    hitQuestionBlock() {}, emitBrickDebris() {}, bumpBlock() {},
    nextWeapon() { return weapons[weaponIdx++ % weapons.length]; },
    _calls: calls,
  };
  return world;
}

/** 生成一个道具并跳过冒出阶段 */
function spawned(world, kind, x = 100, y = GROUND_Y, weaponId) {
  const it = createItem(world, kind, x, y, weaponId);
  return it;
}

function finishEmerge(world, it) {
  for (let i = 0; i < ITEM.EMERGE_FRAMES; i++) { world.frame++; it.update(world); }
  return it;
}

function steps(it, world, n) {
  for (let i = 0; i < n; i++) { world.frame++; it.update(world); if (!it.alive) break; }
}

// ======================================================================
// 构造 / 冒出阶段
// ======================================================================

test('item: 构造字段（kind/itemType/emerge/尺寸/武器 id）', () => {
  const w = makeWorld();
  for (const kind of ['mushroom', 'flower', 'star', 'oneup']) {
    const it = createItem(w, kind, 100, GROUND_Y);
    assert.equal(it.kind, 'item');
    assert.equal(it.itemType, kind);
    assert.equal(it.emerge, ITEM.EMERGE_FRAMES);
    assert.equal(it.w, 16);
    assert.equal(it.h, 16);
    assert.equal(it.alive, true);
    assert.equal(it.x, 100);
    assert.equal(it.y, GROUND_Y);
    assert.equal(it.weaponId, undefined);
  }
  const wp = createItem(w, 'weapon', 100, GROUND_Y);
  assert.equal(wp.itemType, 'weapon');
  assert.equal(wp.weaponId, 'spread', '未指定时用 world.nextWeapon()');
  const wp2 = createItem(w, 'weapon', 100, GROUND_Y, 'laser');
  assert.equal(wp2.weaponId, 'laser', '显式 weaponId 优先');
});

test('item: emerge 阶段不可拾取、不移动、不受重力（即使与玩家重叠）', () => {
  const w = makeWorld();
  // 玩家正压在道具上
  w.player.x = 100; w.player.y = GROUND_Y;
  const it = createItem(w, 'mushroom', 100, GROUND_Y);
  for (let i = 0; i < ITEM.EMERGE_FRAMES - 1; i++) {
    w.frame++;
    it.update(w);
    assert.equal(it.alive, true, `emerge 第 ${i + 1} 帧不应被拾取`);
    assert.equal(it.x, 100, 'emerge 期间不移动');
    assert.equal(it.y, GROUND_Y, 'emerge 期间不下落');
    assert.equal(it.emerge, ITEM.EMERGE_FRAMES - (i + 1));
  }
  assert.equal(w._calls.scores.length, 0);
  assert.equal(w.player.calls.length, 0);
  // 最后一帧 emerge 归零 → 激活
  w.frame++;
  it.update(w);
  assert.equal(it.emerge, 0);
  assert.equal(it.alive, true, 'emerge 归零当帧仍不判定拾取（下一帧才碰）');
  // 下一帧：重叠 → 被拾取
  w.frame++;
  it.update(w);
  assert.equal(it.alive, false, '激活后重叠应被拾取');
  assert.ok(w.player.calls.includes('grow'));
});

test('item: emerge 期间四类道具都不可拾取', () => {
  for (const kind of ['mushroom', 'flower', 'star', 'oneup', 'weapon']) {
    const w = makeWorld();
    w.player.x = 100; w.player.y = GROUND_Y;
    const it = createItem(w, kind, 100, GROUND_Y, 'machine');
    steps(it, w, ITEM.EMERGE_FRAMES - 1);
    assert.equal(it.alive, true, `${kind} emerge 期间不应被拾取`);
    assert.equal(w._calls.scores.length, 0);
  }
});

test('item: emerge 结束后 flower/weapon 静止不动（无重力）', () => {
  const w = makeWorld();
  w.player.x = 10;
  for (const kind of ['flower', 'weapon']) {
    const it = spawn(w, kind, 100, 150);
    finishEmerge(w, it);
    steps(it, w, 50);
    assert.equal(it.x, 100, `${kind} 不水平移动`);
    assert.equal(it.y, 150, `${kind} 不受重力（静止悬浮）`);
    assert.equal(it.alive, true);
  }
});
function spawn(world, kind, x, y, weaponId) { return createItem(world, kind, x, y, weaponId); }

// ======================================================================
// 每种道具的拾取效果
// ======================================================================

test('item: mushroom → player.grow + 1000 分 + powerup_big', () => {
  const w = makeWorld();
  w.player.x = 10;
  const it = createItem(w, 'mushroom', 100, GROUND_Y - 16);
  finishEmerge(w, it);
  // 玩家走到道具位置
  w.player.x = it.x; w.player.y = it.y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.deepEqual(w.player.calls, ['grow']);
  assert.equal(w.player.big, true);
  assert.equal(w._calls.scores.length, 1);
  assert.equal(w._calls.scores[0].points, RULES.SCORE.item);
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('powerup_big'));
});

test('item: mushroom 已是大身时仍调 grow（只加分，不重复变大）', () => {
  const w = makeWorld({ playerOver: { big: true, h: PLAYER.H_BIG } });
  w.player.x = 100; w.player.y = GROUND_Y;
  const it = createItem(w, 'mushroom', 100, GROUND_Y);
  finishEmerge(w, it);
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.ok(w.player.calls.includes('grow'), '已大身仍调用 grow');
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('powerup_big'));
});

test('item: flower → player.setWeapon(world, "flame") + 1000 分 + weapon', () => {
  const w = makeWorld();
  const it = createItem(w, 'flower', 100, GROUND_Y);
  finishEmerge(w, it);
  w.player.x = 100; w.player.y = GROUND_Y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.deepEqual(w.player.calls, [['setWeapon', 'flame']]);
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('weapon'));
});

test('item: star → player.startStar(world) + 1000 分 + powerup', () => {
  const w = makeWorld();
  const it = createItem(w, 'star', 100, GROUND_Y - 16);
  finishEmerge(w, it);
  w.player.x = it.x; w.player.y = it.y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.deepEqual(w.player.calls, ['startStar']);
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('powerup'));
});

test('item: oneup → world.addOneUp() + 1000 分 + oneup', () => {
  const w = makeWorld();
  const it = createItem(w, 'oneup', 100, GROUND_Y - 16);
  finishEmerge(w, it);
  w.player.x = it.x; w.player.y = it.y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.equal(w._calls.oneUps.length, 1, '应调用 addOneUp');
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('oneup'));
  assert.ok(!w.player.calls.includes('grow'), '1UP 不应触发 grow');
});

test('item: weapon → player.setWeapon(world, weaponId) + 1000 分 + weapon', () => {
  // 显式 weaponId
  let w = makeWorld();
  let it = createItem(w, 'weapon', 100, GROUND_Y, 'laser');
  finishEmerge(w, it);
  w.player.x = 100; w.player.y = GROUND_Y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.deepEqual(w.player.calls, [['setWeapon', 'laser']]);
  assert.equal(w._calls.scores[0].points, 1000);
  assert.ok(w._calls.sfx.includes('weapon'));

  // 未指定 weaponId → 用 world.nextWeapon()
  w = makeWorld();
  it = createItem(w, 'weapon', 100, GROUND_Y);
  finishEmerge(w, it);
  w.player.x = 100; w.player.y = GROUND_Y;
  w.frame++; it.update(w);
  assert.equal(it.alive, false);
  assert.deepEqual(w.player.calls, [['setWeapon', 'spread']]);
});

test('item: 玩家缺失方法时用可选链兜底、不抛错', () => {
  const w = makeWorld();
  w.player = { x: 100, y: GROUND_Y, w: 12, h: 16, alive: true };
  for (const kind of ['mushroom', 'flower', 'star', 'oneup', 'weapon']) {
    const it = createItem(w, kind, 100, GROUND_Y, 'machine');
    finishEmerge(w, it);
    w.frame++;
    assert.doesNotThrow(() => it.update(w), `${kind} 不应因玩家缺方法而抛错`);
    assert.equal(it.alive, false, `${kind} 仍应被拾取`);
  }
  assert.equal(w._calls.scores.length, 5);
});

test('item: 玩家已死（dead / alive=false）时不拾取', () => {
  let w = makeWorld();
  w.player.dead = true;
  let it = createItem(w, 'mushroom', 100, GROUND_Y);
  finishEmerge(w, it);
  w.frame++; it.update(w);
  assert.equal(it.alive, true, '玩家死亡时不拾取');
  assert.equal(w._calls.scores.length, 0);

  w = makeWorld();
  w.player.alive = false;
  it = createItem(w, 'mushroom', 100, GROUND_Y);
  finishEmerge(w, it);
  w.frame++; it.update(w);
  assert.equal(it.alive, true, '玩家 alive=false 时不拾取');
});

// ======================================================================
// 蘑菇 / 1UP 运动
// ======================================================================

test('item: mushroom 向左/右行走（vx = MUSHROOM_SPEED，受重力落地）', () => {
  const w = makeWorld();
  w.player.x = 10;
  const it = createItem(w, 'mushroom', 200, GROUND_Y - 40);
  finishEmerge(w, it);
  assert.equal(it.facing, 1, '默认朝右');
  const x0 = it.x;
  steps(it, w, 30);
  assert.equal(it.alive, true);
  assert.ok(it.x > x0, '应向右移动');
  assert.equal(it.vx, ITEM.MUSHROOM_SPEED);
  assert.equal(it.y, GROUND_Y, '应落到地面');
  assert.equal(it.vy, 0, '落地后 vy=0');
});

test('item: mushroom 碰墙转身（solidAtPx 侧向碰撞）', () => {
  // 柱子在 tx=20 列（x=320..336），行 10..12；道具从 tx=15 处向右走
  const w = makeWorld({ extra: [[20, 12], [20, 11], [20, 10]] });
  w.player.x = 10;
  const it = createItem(w, 'mushroom', 15 * TILE + 8, GROUND_Y);
  finishEmerge(w, it);
  assert.equal(it.facing, 1);
  let flippedAt = -1;
  for (let i = 1; i <= 150; i++) {
    w.frame++; it.update(w);
    if (it.facing === -1) { flippedAt = i; break; }
  }
  assert.ok(flippedAt > 0, '撞墙后应转身');
  // 柱子左边界 = 20*16 = 320；道具右缘 = x+8 不能进柱子
  assert.ok(it.x + it.w / 2 <= 320 + 0.01, `应被柱子挡住, x=${it.x}`);
  assert.ok(it.vx < 0, '应往左走');
  // 继续走应离开柱子
  const xAt = it.x;
  steps(it, w, 20);
  assert.ok(it.x < xAt, '转身后应向左离开');
});

test('item: mushroom 走出平台边缘会掉落，掉出屏幕消失（不悬空）', () => {
  // 平台只到 tx=10，右边是坑
  const tiles = new Array(W * H).fill('.');
  for (let tx = 0; tx <= 10; tx++) { tiles[GROUND_ROW * W + tx] = 'X'; tiles[(GROUND_ROW + 1) * W + tx] = 'X'; }
  const level = new Level({ width: W, height: H, tiles, qMeta: {}, brickCoins: {}, spawns: [], checkpoints: [], poleCol: 59, castleCol: 59, time: 400 });
  const w = makeWorld({ level });
  w.player.x = 10;
  const it = createItem(w, 'mushroom', 10 * TILE, GROUND_Y);
  finishEmerge(w, it);
  steps(it, w, 300);
  assert.equal(it.alive, false, '掉坑后应被移除');
  assert.equal(w._calls.scores.length, 0);
});

test('item: 1UP 与蘑菇同运动（行走 + 撞墙转身）', () => {
  const w = makeWorld({ extra: [[20, 12], [20, 11], [20, 10]] });
  w.player.x = 10;
  const it = createItem(w, 'oneup', 15 * TILE + 8, GROUND_Y);
  finishEmerge(w, it);
  let flipped = false;
  for (let i = 1; i <= 150 && !flipped; i++) {
    w.frame++; it.update(w);
    flipped = it.facing === -1;
  }
  assert.ok(flipped, '1UP 撞墙后应转身');
  assert.ok(it.x + it.w / 2 <= 320 + 0.01, `1UP 也应被柱子挡住, x=${it.x}`);
  assert.equal(it.vx, -ITEM.MUSHROOM_SPEED);
});

// ======================================================================
// 星星
// ======================================================================

test('item: star 弹跳（落地 vy = STAR_BOUNCE，持续弹起；vx = STAR_SPEED）', () => {
  const w = makeWorld();
  w.player.x = 10;
  const it = createItem(w, 'star', 200, GROUND_Y - 16);
  finishEmerge(w, it);
  assert.equal(it.facing, 1);
  let bounced = false;
  let minY = Infinity, maxY = -Infinity;
  let sawUp = false;
  for (let i = 0; i < 120; i++) {
    w.frame++; it.update(w);
    minY = Math.min(minY, it.y);
    maxY = Math.max(maxY, it.y);
    if (it.vy < 0) sawUp = true;
    if (it.vy === ITEM.STAR_BOUNCE) bounced = true;
  }
  assert.equal(it.alive, true);
  assert.ok(bounced, '应出现 vy === STAR_BOUNCE');
  assert.ok(sawUp, '应向上弹起');
  assert.ok(maxY <= GROUND_Y + 0.01, '不应陷入地面');
  assert.ok(minY < GROUND_Y - 8, `应弹起一定高度, minY=${minY}`);
  assert.ok(it.x > 200, '应水平移动');
});

test('item: star 撞墙转身', () => {
  const w = makeWorld({ extra: [[20, 12], [20, 11], [20, 10]] });
  w.player.x = 10;
  const it = createItem(w, 'star', 15 * TILE + 8, GROUND_Y - 16);
  finishEmerge(w, it);
  let flipped = false;
  for (let i = 1; i <= 200 && !flipped; i++) {
    w.frame++; it.update(w);
    flipped = it.facing === -1;
  }
  assert.ok(flipped, '撞墙应转身');
  assert.ok(it.x + it.w / 2 <= 320 + 0.01, `应被柱子挡住, x=${it.x}`);
  // 再弹几次也不会穿墙
  for (let i = 0; i < 150; i++) {
    w.frame++; it.update(w);
    assert.ok(it.x + it.w / 2 <= 320 + 0.01 || it.x < 300, `不应穿墙, x=${it.x}`);
  }
});

test('item: star 掉出屏幕下方消失', () => {
  // 平台只有 tx<=10；星星从平台上向右弹出坑
  const tiles = new Array(W * H).fill('.');
  for (let tx = 0; tx <= 10; tx++) { tiles[GROUND_ROW * W + tx] = 'X'; tiles[(GROUND_ROW + 1) * W + tx] = 'X'; }
  const level = new Level({ width: W, height: H, tiles, qMeta: {}, brickCoins: {}, spawns: [], checkpoints: [], poleCol: 59, castleCol: 59, time: 400 });
  const w = makeWorld({ level });
  w.player.x = 10;
  const it = createItem(w, 'star', 10 * TILE, GROUND_Y);
  finishEmerge(w, it);
  steps(it, w, 400);
  assert.equal(it.alive, false, '掉出屏幕下方应消失');
});

// ======================================================================
// 绘制
// ======================================================================

test('item: 帧名映射正确（mushroom/flower/star/oneup/weapon_capsule）', () => {
  const w = makeWorld();
  const expected = {
    mushroom: 'item/mushroom',
    flower: 'item/flower',
    star: 'item/star',
    oneup: 'item/oneup',
    weapon: 'item/weapon_capsule',
  };
  for (const [kind, frame] of Object.entries(expected)) {
    const it = createItem(w, kind, 100, GROUND_Y, 'machine');
    const keys = [];
    const proxy = new Proxy(w.atlas, { get(t, p) { if (typeof p === 'string') keys.push(p); return t[p]; } });
    let drawn = 0;
    const r = { drawFrame() { drawn++; }, fillRect() {}, overlay() {}, text() {} };
    it.draw(r, w.cam, proxy);
    assert.ok(keys.includes(frame), `${kind} 应使用帧 ${frame}, 实际 ${keys}`);
    assert.equal(drawn, 1, `${kind} 应调用一次 drawFrame`);
  }
});

test('item: emerge 期间绘制 alpha=true 且视觉下移；结束后恢复', () => {
  const w = makeWorld();
  const it = createItem(w, 'mushroom', 100, GROUND_Y);
  w.cam.set(0, w.level.pixelWidth);
  const rec = [];
  const r = { drawFrame(img, sx, sy, sw, sh, dx, dy, opts) { rec.push({ dx, dy, opts }); }, fillRect() {}, overlay() {}, text() {} };
  it.draw(r, w.cam, w.atlas);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].opts.alpha, true, 'emerge 期间 alpha=true');
  const yEmerge = rec[0].dy;
  finishEmerge(w, it);
  it.draw(r, w.cam, w.atlas);
  assert.equal(rec.length, 2);
  assert.ok(rec[1].opts.alpha === false || rec[1].opts.alpha === undefined, 'emerge 结束后不透明');
  assert.ok(yEmerge > rec[1].dy, `emerge 期间视觉上应更靠下（从方块里冒出）: ${yEmerge} vs ${rec[1].dy}`);
});

// ======================================================================
// 边界：不同 kind 的 emerge 之后不会互相干扰
// ======================================================================

test('item: 拾取只影响自己（alive=false），不产生其他副作用', () => {
  const w = makeWorld();
  const a = createItem(w, 'mushroom', 100, GROUND_Y);
  const b = createItem(w, 'flower', 150, GROUND_Y);
  finishEmerge(w, a); finishEmerge(w, b);
  w.player.x = 100; w.player.y = GROUND_Y;
  w.frame++; a.update(w);
  assert.equal(a.alive, false);
  assert.equal(b.alive, true, '另一个道具不应被拾取');
  assert.equal(w._calls.scores.length, 1);
});

test('item: 蘑菇从方块中冒出（y = 方块顶面）后站在方块上继续走', () => {
  // 在 tx=10, ty=9 放一个实心块（顶面 y=144）；道具生成于 (tx*16+8, 144)
  const w = makeWorld({ extra: [[10, 9, 'B']] });
  w.player.x = 10;
  const it = createItem(w, 'mushroom', 10 * TILE + 8, 9 * TILE);
  finishEmerge(w, it);
  steps(it, w, 10);
  // 冒出 20 帧后应已在方块顶面（y = 144）
  assert.equal(it.y, 9 * TILE, `应站在方块顶面, y=${it.y}`);
  assert.equal(it.alive, true);
  steps(it, w, 60);
  // 往右走出方块后会落到地面 GROUND_Y
  assert.equal(it.y, GROUND_Y, `走出方块后应下落到地面, y=${it.y}`);
});
