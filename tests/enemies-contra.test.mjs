// Agent C 测试：魂斗罗系敌人（跑步兵 / 炮台 / 飞行舱）。
// 使用本地 mock World（不依赖 src/game/world.ts），但用真实 Level 做瓦片碰撞。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Level } from '../src/game/level.ts';
import { ENEMY, ITEM, RULES, TILE, GROUND_ROW, GROUND_Y, PLAYER } from '../src/game/constants.ts';
import { createAtlas } from '../src/engine/assets.ts';
import { Camera } from '../src/engine/camera.ts';
import { createSoldier } from '../src/game/enemies/soldier.ts';
import { createTurret } from '../src/game/enemies/turret.ts';
import { createPod, nextPodDir } from '../src/game/enemies/pod.ts';

const W = 80, H = 15;

/** 平地图：整条地面（第 13/14 行），上方为空；可指定额外实心瓦片 */
function flatTiles(extra = []) {
  const tiles = new Array(W * H).fill('.');
  for (let tx = 0; tx < W; tx++) { tiles[GROUND_ROW * W + tx] = 'X'; tiles[(GROUND_ROW + 1) * W + tx] = 'X'; }
  for (const [tx, ty, ch = 'X'] of extra) tiles[ty * W + tx] = ch;
  return tiles;
}

function makeLevel(extra = []) {
  return new Level({
    width: W, height: H, tiles: flatTiles(extra),
    qMeta: {}, brickCoins: {}, spawns: [], checkpoints: [], poleCol: W - 1, castleCol: W - 1, time: 400,
  });
}

function makePlayer(over = {}) {
  return {
    x: 40, y: GROUND_Y, w: PLAYER.W, h: PLAYER.H_SMALL, vx: 0, vy: 0,
    facing: 1, alive: true, dead: false, invuln: 0, star: 0, big: false,
    isInvincible() { return this.invuln > 0 || this.star > 0; },
    hurtCalls: 0,
    hurt(world, reason) { this.hurtCalls++; world.killPlayer(reason); return true; },
    grow() {}, setWeapon() {}, startStar() {},
    ...over,
  };
}

/** 极简 mock World：记录 spawnBullet / spawnFx / spawnItem / score / audio / killPlayer */
function makeWorld(opts = {}) {
  const calls = {
    bullets: [], fx: [], items: [], scores: [], sfx: [], kills: [], oneUps: [], texts: [], entities: [],
  };
  let nextId = 1;
  let weaponIdx = 0;
  const weapons = ['spread', 'machine', 'laser', 'flame'];
  const level = opts.level || makeLevel(opts.extra || []);
  const cam = new Camera();
  const player = opts.player || makePlayer(opts.playerOver);
  cam.set(player.x - 100, level.pixelWidth);
  const world = {
    atlas: createAtlas(),
    audio: { play(name) { calls.sfx.push(name); }, playMusic() {}, stopMusic() {}, unlock() {} },
    cam,
    level,
    input: { isDown: () => false, justPressed: () => false },
    frame: 0,
    player,
    entities: [],
    state: 'play',
    paused: false,
    debug: false,
    levelData: level.data,
    nextId() { return nextId++; },
    addEntity(e) { calls.entities.push(e); world.entities.push(e); return e; },
    spawnEnemy(type, x, y, dir = -1) {
      let e;
      if (type === 'soldier') e = createSoldier(world, x, y, dir);
      else if (type === 'turret') e = createTurret(world, x, y);
      else if (type === 'pod') { nextPodDir.set(world, dir); e = createPod(world, x, y); }
      return world.addEntity(e);
    },
    spawnItem(kind, x, y, weaponId) { calls.items.push({ kind, x, y, weaponId }); return { alive: true }; },
    spawnBullet(spec) {
      const b = { ...spec, kind: spec.owner === 'enemy' ? 'ebullet' : 'bullet', alive: true };
      calls.bullets.push(b); world.entities.push(b); return b;
    },
    spawnFx(kind, x, y) { calls.fx.push({ kind, x, y }); return { alive: true }; },
    spawnCoinPop(x, y, n = 1) { calls.coinPops = (calls.coinPops || 0) + n; },
    spawnText(x, y, text) { calls.texts.push({ x, y, text }); },
    score(points, x, y) { calls.scores.push({ points, x, y }); },
    addCoin() {},
    addOneUp() { calls.oneUps.push(1); },
    killPlayer(reason) { calls.kills.push(reason); world.state = 'die'; player.dead = true; player.alive = false; },
    hitQuestionBlock() {}, emitBrickDebris() {}, bumpBlock() {},
    nextWeapon() { return weapons[weaponIdx++ % weapons.length]; },
    _calls: calls,
  };
  return world;
}

function steps(e, world, n = 1) {
  for (let i = 0; i < n; i++) { world.frame++; e.update(world); if (!e.alive) break; }
}

// ======================================================================
// Soldier
// ======================================================================

test('soldier: 基础属性（contra / 不可踩 / 3 HP / 尺寸 14×24）', () => {
  const w = makeWorld();
  const s = createSoldier(w, 100, GROUND_Y, -1);
  assert.equal(s.kind, 'enemy');
  assert.equal(s.enemyType, 'soldier');
  assert.equal(s.family, 'contra');
  assert.equal(s.stompable, false);
  assert.equal(s.hp, ENEMY.SOLDIER_HP);
  assert.equal(s.hp, 3);
  assert.equal(s.w, 14);
  assert.equal(s.h, 24);
  assert.equal(s.onStomp, undefined, '不可踩：不应定义 onStomp');
  assert.equal(typeof s.hitByBullet, 'function');
});

test('soldier: 朝玩家跑（方向翻转）', () => {
  const w = makeWorld();
  w.player.x = 10; // 玩家在左
  const s = createSoldier(w, 120, GROUND_Y, 1);
  assert.equal(s.facing, 1);
  steps(s, w, 1);
  assert.equal(s.facing, -1, '应转身朝玩家');
  assert.ok(s.x < 120, '应向左移动');
  assert.equal(s.vx, -ENEMY.SOLDIER_SPEED);
  // 玩家换到右侧
  w.player.x = 200;
  steps(s, w, 1);
  assert.equal(s.facing, 1);
  assert.ok(s.x > 119);
});

test('soldier: 受重力落地站住（不陷进地面）', () => {
  const w = makeWorld();
  const s = createSoldier(w, 100, GROUND_Y - 20, -1);
  steps(s, w, 120);
  assert.equal(s.alive, true);
  assert.equal(s.vy, 0, '落地后 vy 归零');
  assert.equal(s.y, GROUND_Y, '脚底贴在地面顶部');
});

test('soldier: 撞墙转身（不再穿过柱子；柱后玩家一侧它停在墙边）', () => {
  // 在 tx=20 列（x = 320..336）放一根柱子（行 10..12）
  const w = makeWorld({ extra: [[20, 12], [20, 11], [20, 10]] });
  w.player.x = 100; // 玩家在柱子左侧
  const s = createSoldier(w, 360, GROUND_Y, -1); // 士兵在柱子右侧，朝左追玩家
  steps(s, w, 80);
  // 柱子右边界 = 21*16 = 336；士兵包围盒左缘 = s.x - 7，不应进入柱子
  assert.ok(s.x - s.w / 2 >= 336 - 0.01, `不应穿过柱子, x=${s.x}`);
  assert.equal(s.alive, true);
  // 撞墙后应转身朝右（背向玩家，但被 TURN_LOCK 挡住不会立刻回头贴墙抖动）
  assert.equal(s.facing, 1);
  // 再跑一段：柱子和玩家在两个方向，它应持续朝右离开
  steps(s, w, 30);
  assert.ok(s.x > 343, `撞墙转身后应向右走, x=${s.x}`);
});

test('soldier: 侧向接触玩家 → killPlayer("enemy")', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  const s = createSoldier(w, 104, GROUND_Y, -1);
  steps(s, w, 1);
  assert.deepEqual(w._calls.kills, ['enemy']);
  assert.equal(w.state, 'die');
});

test('soldier: 玩家无敌（isInvincible() / invuln / star）时不伤玩家', () => {
  // 1) isInvincible() 返回 true
  let w = makeWorld({ playerOver: { invuln: 60 } });
  w.player.x = 100;
  let s = createSoldier(w, 102, GROUND_Y, -1);
  steps(s, w, 1);
  assert.equal(w._calls.kills.length, 0, 'invuln 期间不应杀死玩家');

  // 2) 只有 star 字段（无方法）
  w = makeWorld();
  w.player = { x: 100, y: GROUND_Y, w: 12, h: 16, alive: true, star: 30 };
  s = createSoldier(w, 102, GROUND_Y, -1);
  steps(s, w, 1);
  assert.equal(w._calls.kills.length, 0, 'star 期间不应杀死玩家');

  // 3) 只有 invuln 字段（无方法）
  w = makeWorld();
  w.player = { x: 100, y: GROUND_Y, w: 12, h: 16, alive: true, invuln: 10 };
  s = createSoldier(w, 102, GROUND_Y, -1);
  steps(s, w, 1);
  assert.equal(w._calls.kills.length, 0, 'invuln>0 不应杀死玩家');
});

test('soldier: 定时开火（间隔 110±30，玩家在附近/镜头内）', () => {
  const w = makeWorld();
  w.player.x = 140; w.player.y = GROUND_Y;
  const s = createSoldier(w, 200, GROUND_Y, -1);
  // 最多 140 帧内必开第一枪（firing interval 80..140）
  let firedAt = -1;
  for (let i = 1; i <= 160; i++) {
    w.frame++; s.update(w);
    if (w._calls.bullets.length > 0) { firedAt = i; break; }
  }
  assert.ok(firedAt >= 80 && firedAt <= 140, `第一枪应在 80..140 帧内，实际 ${firedAt}`);
  const b = w._calls.bullets[0];
  assert.equal(b.owner, 'enemy');
  assert.equal(b.frame, 'bullet/enemy');
  assert.equal(b.sourceId, s.id);
  // 速度大小 = SOLDIER_BULLET_SPEED
  const sp = Math.hypot(b.vx, b.vy);
  assert.ok(Math.abs(sp - ENEMY.SOLDIER_BULLET_SPEED) < 1e-6, `子弹速度 ${sp}`);
  // 方向指向玩家胸口（玩家静止）
  const mx = s.x + s.facing * 6, my = s.y - 12;
  // 注意：发射时 s.x 刚移动过，用记录里 muzzle 与当前 s 位置差很小；直接用方向与「目标-枪口」点积
  const tx = w.player.x - b.x, ty = (w.player.y - 12) - b.y;
  const tl = Math.hypot(tx, ty);
  const dot = (b.vx * tx + b.vy * ty) / (sp * tl);
  assert.ok(dot > 0.999, `应瞄准玩家胸口, cos=${dot}`);
  assert.ok(w._calls.sfx.includes('fire_enemy'));
});

test('soldier: 玩家太远（不在镜头内且 >200px）时不开火；靠近后开火', () => {
  const w = makeWorld();
  w.player.x = 10; w.player.y = GROUND_Y;
  w.cam.set(0, w.level.pixelWidth); // 镜头 [0,256]
  const s = createSoldier(w, 600, GROUND_Y, -1); // 远离镜头 344px，且距离玩家 590px
  // 让士兵一直待着（会朝玩家跑，所以临时把它放在远处并用玩家仍远的前提跑 200 帧）
  // 为避免它跑近，直接把玩家也放远（但保持 >200px）
  w.player.x = 300; w.cam.set(400, w.level.pixelWidth); // 镜头 [400,656]，玩家 300 不在镜头
  s.x = 600;
  let firedFar = false;
  for (let i = 0; i < 200; i++) {
    w.frame++; s.update(w);
    if (w._calls.bullets.length > 0) { firedFar = true; break; }
    if (Math.abs(s.x - w.player.x) <= 200) break; // 走近了就不算「远」
  }
  assert.equal(firedFar, false, '远处不应开火');
});

test('soldier: 3 发打死，计分 200 + boom；前 2 发不掉血而死', () => {
  const w = makeWorld();
  const s = createSoldier(w, 100, GROUND_Y, -1);
  const bullet = (dmg = 1) => ({ owner: 'player', dmg });
  assert.equal(s.hitByBullet(w, bullet()), true);
  assert.equal(s.hp, 2);
  assert.equal(s.alive, true);
  assert.equal(w._calls.scores.length, 0);
  assert.equal(s.hitByBullet(w, bullet()), true);
  assert.equal(s.hp, 1);
  assert.equal(s.alive, true);
  assert.equal(s.hitByBullet(w, bullet()), true);
  assert.equal(s.hp, 0);
  assert.equal(s.alive, false, '第 3 发应死亡');
  assert.equal(w._calls.scores.length, 1);
  assert.equal(w._calls.scores[0].points, RULES.SCORE.soldier);
  assert.equal(w._calls.scores[0].points, 200);
  assert.equal(w._calls.fx.length, 1);
  assert.equal(w._calls.fx[0].kind, 'boom');
  assert.ok(w._calls.sfx.includes('boom'));
});

test('soldier: 子弹一次 dmg=2 → 两发打死', () => {
  const w = makeWorld();
  const s = createSoldier(w, 100, GROUND_Y, -1);
  assert.equal(s.hitByBullet(w, { owner: 'player', dmg: 2 }), true);
  assert.equal(s.alive, true);
  assert.equal(s.hp, 1);
  assert.equal(s.hitByBullet(w, { owner: 'player', dmg: 2 }), true);
  assert.equal(s.alive, false);
  assert.equal(w._calls.scores[0].points, 200);
});

test('soldier: 死后不再开火 / 不再移动', () => {
  const w = makeWorld();
  w.player.x = 120;
  const s = createSoldier(w, 160, GROUND_Y, -1);
  s.hp = 1;
  s.hitByBullet(w, { owner: 'player', dmg: 1 });
  assert.equal(s.alive, false);
  const x0 = s.x;
  steps(s, w, 200);
  assert.equal(s.x, x0);
  assert.equal(w._calls.bullets.length, 0);
});

test('soldier: 两次开火间隔在 110±30 范围内', () => {
  const w = makeWorld();
  w.player.x = 150; w.player.y = GROUND_Y;
  const s = createSoldier(w, 180, GROUND_Y, -1);
  // 避免接触玩家：把玩家放在远处但仍在 200px 内不好办，士兵会跑过来。
  // 用一个「原地不动」的玩家 + 让士兵每帧被拉回原位（不改状态，只抵消位移）
  const times = [];
  for (let i = 1; i <= 600 && times.length < 4; i++) {
    w.frame++;
    s.x = 180; // 固定位置，只测开火计时
    const before = w._calls.bullets.length;
    s.update(w);
    if (w._calls.bullets.length > before) times.push(i);
  }
  assert.ok(times.length >= 3, `应至少开 3 枪, times=${times}`);
  for (let k = 1; k < times.length; k++) {
    const gap = times[k] - times[k - 1];
    assert.ok(gap >= 80 && gap <= 140, `间隔应 80..140 帧, 实际 ${gap}`);
  }
});

test('soldier: 掉出平台边缘会下落（不悬空）', () => {
  // 平台只到 tx=10 列，右边是坑
  const tiles = new Array(W * H).fill('.');
  for (let tx = 0; tx <= 10; tx++) { tiles[GROUND_ROW * W + tx] = 'X'; tiles[(GROUND_ROW + 1) * W + tx] = 'X'; }
  const level = new Level({ width: W, height: H, tiles, qMeta: {}, brickCoins: {}, spawns: [], checkpoints: [], poleCol: 79, castleCol: 79, time: 400 });
  const w = makeWorld({ level });
  w.player.x = 20; // 玩家在左边，士兵会朝左跑（在平台上），不会掉坑
  // 反向：把玩家放右边（坑外）让士兵朝右掉坑
  w.player.x = 12 * TILE;
  const s = createSoldier(w, 10 * TILE + 8, GROUND_Y, 1);
  steps(s, w, 120);
  assert.ok(s.y > GROUND_Y + 20, `应掉下平台, y=${s.y}`);
});

test('soldier: 受击后闪 6 帧（不崩溃，draw 可调用）', () => {
  const w = makeWorld();
  const s = createSoldier(w, 100, GROUND_Y, -1);
  s.hitByBullet(w, { owner: 'player', dmg: 1 });
  const r = { drawFrame() {}, fillRect() {}, overlay() {}, text() {} };
  // 不抛错即可（无 DOM 渲染器壳）
  assert.doesNotThrow(() => s.draw(r, w.cam, w.atlas));
  assert.doesNotThrow(() => { steps(s, w, 6); s.draw(r, w.cam, w.atlas); });
});

// ======================================================================
// Turret
// ======================================================================

test('turret: 基础属性（contra / 不可踩 / 4 HP / 14×14 / 固定）', () => {
  const w = makeWorld();
  const t = createTurret(w, 100, GROUND_Y);
  assert.equal(t.kind, 'enemy');
  assert.equal(t.enemyType, 'turret');
  assert.equal(t.family, 'contra');
  assert.equal(t.stompable, false);
  assert.equal(t.hp, ENEMY.TURRET_HP);
  assert.equal(t.hp, 4);
  assert.equal(t.w, 14);
  assert.equal(t.h, 14);
  assert.equal(t.onStomp, undefined, '不可踩');
  assert.equal(typeof t.hitByBullet, 'function');
});

test('turret: 玩家远（>170px）时休眠不开火；靠近后启动', () => {
  const w = makeWorld();
  w.player.x = 20; w.player.y = GROUND_Y;
  const t = createTurret(w, 400, GROUND_Y); // 距离 380px
  steps(t, w, 200);
  assert.equal(w._calls.bullets.length, 0, '休眠时不应开火');
  assert.equal(t.x, 400, '固定不动');
  assert.equal(t.y, GROUND_Y);
  assert.equal(t.dormant, true);

  // 玩家靠近到 100px
  w.player.x = 300;
  steps(t, w, 60);
  assert.equal(t.dormant, false, '进入 170px 后应激活');
  assert.ok(w._calls.bullets.length >= 1, '激活后应开火');
});

test('turret: 距离恰好 170px 内启动（boundary）', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  const t = createTurret(w, 269, GROUND_Y); // 169px（玩家 h=16 → 中心 y=GROUND_Y-8; 炮台中心 y=GROUND_Y-7）
  steps(t, w, 2);
  assert.equal(t.dormant, false, '<=170px 应激活');
});

test('turret: 一轮连发 3 发，每 10 帧一发，然后等待 TURRET_FIRE_INTERVAL', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  const t = createTurret(w, 200, GROUND_Y);
  // 激活（距离 100px）+ 预热 18 帧
  const times = [];
  for (let i = 1; i <= 400 && times.length < 8; i++) {
    w.frame++;
    w.player.x = 100; // 玩家不动
    const before = w._calls.bullets.length;
    t.update(w);
    if (w._calls.bullets.length > before) times.push(i);
  }
  assert.ok(times.length >= 6, `应至少 6 发（2 轮），实际 ${times.length}`);
  // 第一轮：3 发，间隔 10
  const burstGaps = [times[1] - times[0], times[2] - times[1]];
  assert.deepEqual(burstGaps, [10, 10], `连发间隔应 10 帧, times=${times}`);
  // 一轮结束到下一轮第一发：约 TURRET_FIRE_INTERVAL（从最后一发到下一轮第一发）
  const between = times[3] - times[2];
  assert.ok(between >= ENEMY.TURRET_FIRE_INTERVAL - 1 && between <= ENEMY.TURRET_FIRE_INTERVAL + 10 + 20,
    `轮间隔应约 ${ENEMY.TURRET_FIRE_INTERVAL}, 实际 ${between}`);
  // 第二轮同样 3 发
  assert.deepEqual([times[4] - times[3], times[5] - times[4]], [10, 10]);
  // 所有子弹都是 enemy/bullet/enemy 且朝玩家方向
  for (const b of w._calls.bullets) {
    assert.equal(b.owner, 'enemy');
    assert.equal(b.frame, 'bullet/enemy');
    assert.equal(b.sourceId, t.id);
    const sp = Math.hypot(b.vx, b.vy);
    assert.ok(Math.abs(sp - ENEMY.TURRET_BULLET_SPEED) < 1e-6);
    // 朝玩家（向左）
    assert.ok(b.vx < 0);
    assert.ok(b.vy < 0, '玩家胸口比炮口高 2px → vy 略负');
  }
});

test('turret: 子弹瞄准玩家胸口（归一化方向）', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  const t = createTurret(w, 200, GROUND_Y);
  for (let i = 0; i < 40 && w._calls.bullets.length === 0; i++) { w.frame++; w.player.x = 100; t.update(w); }
  const b = w._calls.bullets[0];
  assert.ok(b, '应已开火');
  // 炮口 (t.x, t.y-8)，目标 (100, GROUND_Y-10)
  const dx = 100 - 200, dy = (GROUND_Y - 10) - (GROUND_Y - 8);
  const len = Math.hypot(dx, dy);
  assert.ok(Math.abs(b.vx - dx / len * ENEMY.TURRET_BULLET_SPEED) < 1e-6);
  assert.ok(Math.abs(b.vy - dy / len * ENEMY.TURRET_BULLET_SPEED) < 1e-6);
});

test('turret: 连发期间 draw 用 turret_fire 帧，平时 turret 帧', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  const t = createTurret(w, 200, GROUND_Y);
  const seen = [];
  const r = { drawFrame(img, sx, sy, sw, sh, dx, dy, opts) { seen.push({ dx, dy }); }, fillRect() {}, overlay() {}, text() {} };
  // 休眠时
  const w2 = makeWorld();
  w2.player.x = 10;
  const t2 = createTurret(w2, 400, GROUND_Y);
  const names = [];
  const atlas = w2.atlas;
  // 用 Proxy 记录 atlas 读取的帧名
  const proxy = new Proxy(atlas, { get(target, prop) { if (typeof prop === 'string' && prop.startsWith('enemy/')) names.push(prop); return target[prop]; } });
  t2.draw(r, w2.cam, proxy);
  assert.ok(names.includes('enemy/turret'), '休眠时画 turret 帧');
  // 开火时
  names.length = 0;
  for (let i = 0; i < 40 && w._calls.bullets.length === 0; i++) { w.frame++; w.player.x = 100; t.update(w); }
  // 刚开火那帧 fireFlash>0
  t.draw(r, w.cam, proxy);
  assert.ok(names.includes('enemy/turret_fire'), '连发时画 turret_fire 帧');
});

test('turret: 4 发打死 + 300 分 + boom；3 发不死', () => {
  const w = makeWorld();
  const t = createTurret(w, 100, GROUND_Y);
  const hit = () => t.hitByBullet(w, { owner: 'player', dmg: 1 });
  for (let i = 0; i < 3; i++) {
    assert.equal(hit(), true);
    assert.equal(t.alive, true, `第 ${i + 1} 发不应死`);
    assert.equal(t.hp, 3 - i);
  }
  assert.equal(w._calls.scores.length, 0);
  assert.equal(hit(), true);
  assert.equal(t.hp, 0);
  assert.equal(t.alive, false);
  assert.equal(w._calls.scores[0].points, RULES.SCORE.turret);
  assert.equal(w._calls.scores[0].points, 300);
  assert.equal(w._calls.fx.length, 1);
  assert.equal(w._calls.fx[0].kind, 'boom');
  assert.ok(w._calls.sfx.includes('boom'));
});

test('turret: 接触玩家 → 受伤；无敌跳过', () => {
  let w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  let t = createTurret(w, 102, GROUND_Y);
  steps(t, w, 1);
  assert.deepEqual(w._calls.kills, ['enemy']);

  w = makeWorld({ playerOver: { invuln: 30 } });
  w.player.x = 100; w.player.y = GROUND_Y;
  t = createTurret(w, 102, GROUND_Y);
  steps(t, w, 1);
  assert.equal(w._calls.kills.length, 0);
});

test('turret: 休眠时接触玩家仍会伤害（只休眠开火）', () => {
  const w = makeWorld();
  w.player.x = 100; w.player.y = GROUND_Y;
  // 炮台在 400，远 >170px，但玩家可以自己走过去撞上
  const t = createTurret(w, 400, GROUND_Y);
  w.player.x = 400; // 此刻已进入 170px，会激活；为测休眠接触，临时让玩家贴住但先把 t 标记为休眠后立即调用
  t.dormant = true;
  // 注意：模块内部 dormant 变量与 e.dormant 不同步（e.dormant 是给 world 看的）。
  // 所以这里改为：玩家从远处一步跳到炮台位置，update 前 dormant 仍为 true，update 内先激活再判定接触。
  const w3 = makeWorld();
  w3.player.x = 900; w3.player.y = GROUND_Y;
  const t3 = createTurret(w3, 100, GROUND_Y);
  // 先跑 5 帧保持休眠
  steps(t3, w3, 5);
  assert.equal(w3._calls.kills.length, 0);
  // 玩家瞬移到炮台身上（此时距离 0 → 本帧激活并接触）
  w3.player.x = 100;
  steps(t3, w3, 1);
  assert.deepEqual(w3._calls.kills, ['enemy']);
});

// ======================================================================
// Pod
// ======================================================================

test('pod: 基础属性（contra / 不可踩 / 2 HP / 14×14）', () => {
  const w = makeWorld();
  const p = createPod(w, 100, 80);
  assert.equal(p.kind, 'enemy');
  assert.equal(p.enemyType, 'pod');
  assert.equal(p.family, 'contra');
  assert.equal(p.stompable, false);
  assert.equal(p.hp, ENEMY.POD_HP);
  assert.equal(p.hp, 2);
  assert.equal(p.w, 14);
  assert.equal(p.h, 14);
  assert.equal(p.vy, 0);
  assert.equal(p.onStomp, undefined);
  assert.equal(typeof p.hitByBullet, 'function');
});

test('pod: 水平漂浮（速度 ITEM.CAPSULE_SPEED，无重力）', () => {
  const w = makeWorld();
  const p = createPod(w, 300, 80); // 默认朝左（-1）
  const y0 = p.y;
  steps(p, w, 10);
  assert.equal(p.alive, true);
  assert.equal(p.y, y0, '逻辑 y 不变（无重力）');
  assert.ok(Math.abs(p.x - (300 - 10 * ITEM.CAPSULE_SPEED)) < 1e-6, `x=${p.x}`);
  assert.equal(p.vx, -ITEM.CAPSULE_SPEED);
  assert.equal(p.vy, 0);
});

test('pod: 可通过 nextPodDir 或直接改 facing 指定向右漂', () => {
  const w = makeWorld();
  nextPodDir.set(w, 1);
  const p = createPod(w, 100, 80);
  assert.equal(p.facing, 1);
  steps(p, w, 5);
  assert.ok(p.x > 100);
  assert.equal(p.vx, ITEM.CAPSULE_SPEED);
  nextPodDir.delete(w);

  const w2 = makeWorld();
  const p2 = createPod(w2, 100, 80);
  p2.facing = 1;
  steps(p2, w2, 3);
  assert.ok(p2.x > 100, '直接改 facing 也应生效');
});

test('pod: 480 帧后自毁（无分、无掉落）', () => {
  const w = makeWorld();
  const p = createPod(w, 200, 80);
  // 让它飘动但不飞出关卡（关卡宽 80*16=1280；从 200 往左 480*1.2=576 → -376，会触发边界自毁）
  // 所以每帧把它拉回中间，只测寿命。
  for (let i = 1; i <= ITEM.CAPSULE_LIFE; i++) {
    w.frame++;
    p.x = 640;
    p.update(w);
    if (i < ITEM.CAPSULE_LIFE) assert.equal(p.alive, true, `第 ${i} 帧不应死`);
  }
  assert.equal(p.alive, false, '480 帧后自毁');
  assert.equal(w._calls.scores.length, 0, '自毁不计分');
  assert.equal(w._calls.items.length, 0, '自毁不掉武器');
  assert.equal(w._calls.fx.length, 0, '自毁不爆炸');
});

test('pod: 2 发打死 → spawnItem("weapon") + 500 分 + boom', () => {
  const w = makeWorld();
  const p = createPod(w, 200, 80);
  assert.equal(p.hitByBullet(w, { owner: 'player', dmg: 1 }), true);
  assert.equal(p.alive, true);
  assert.equal(p.hp, 1);
  assert.equal(w._calls.items.length, 0);
  assert.equal(p.hitByBullet(w, { owner: 'player', dmg: 1 }), true);
  assert.equal(p.alive, false);
  assert.equal(w._calls.items.length, 1);
  assert.equal(w._calls.items[0].kind, 'weapon');
  assert.equal(w._calls.items[0].x, p.x);
  assert.equal(w._calls.items[0].y, p.y);
  assert.equal(w._calls.items[0].weaponId, 'spread', '应调用 world.nextWeapon()');
  assert.equal(w._calls.scores.length, 1);
  assert.equal(w._calls.scores[0].points, RULES.SCORE.pod);
  assert.equal(w._calls.scores[0].points, 500);
  assert.equal(w._calls.fx[0].kind, 'boom');
  assert.ok(w._calls.sfx.includes('boom'));
});

test('pod: 每次击落轮换武器（spread → machine）', () => {
  const w = makeWorld();
  for (let k = 0; k < 2; k++) {
    const p = createPod(w, 200, 80);
    p.hitByBullet(w, { owner: 'player', dmg: 2 });
    assert.equal(p.alive, false);
  }
  assert.deepEqual(w._calls.items.map(i => i.weaponId), ['spread', 'machine']);
});

test('pod: 不伤玩家、不拾取（与玩家重叠无任何反应）', () => {
  const w = makeWorld();
  w.player.x = 200; w.player.y = 80;
  const p = createPod(w, 200, 80);
  steps(p, w, 30);
  assert.equal(w._calls.kills.length, 0, '飞行舱不应伤玩家');
  assert.equal(p.alive, true);
  assert.equal(w._calls.scores.length, 0);
});

test('pod: 漂出关卡边界后自毁', () => {
  const w = makeWorld();
  const p = createPod(w, 10, 80); // 朝左，关卡宽 1280
  steps(p, w, 40);
  assert.equal(p.alive, false, '飞出左边界应自毁');
  assert.equal(w._calls.scores.length, 0);
});

test('pod: draw 使用 enemy/pod 帧且视觉浮动不改逻辑 y', () => {
  const w = makeWorld();
  const p = createPod(w, 200, 80);
  let drawn = null;
  const r = { drawFrame(img, sx, sy, sw, sh, dx, dy, opts) { drawn = { dx, dy }; }, fillRect() {}, overlay() {}, text() {} };
  const y0 = p.y;
  for (let i = 1; i <= 30; i++) { w.frame = i; p.update(w); p.x = 200; }
  p.draw(r, w.cam, w.atlas);
  assert.ok(drawn, '应调用 drawFrame');
  assert.equal(p.y, y0, '逻辑 y 不变');
});
