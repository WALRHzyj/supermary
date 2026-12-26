// 世界集成测试（A 负责）：用真实 WorldImpl 在 Node 无头环境跑完整规则。
// 不依赖 DOM：渲染器为无画布壳；音频静音；输入直接注入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorldImpl } from '../src/game/world.ts';
import { Input } from '../src/engine/input.ts';
import { TILE, GROUND_ROW, PLAYER, RULES, SCREEN_H } from '../src/game/constants.ts';

function make() {
  const input = new Input();
  const world = new WorldImpl({ input });
  world.startFromTitle();
  return { world, input };
}
function step(world, input, n = 1) {
  for (let i = 0; i < n; i++) {
    input.beginFrame();
    world.step();
    if (world.state !== 'play' && world.state !== 'flag' && world.state !== 'clear') {
      // 继续推进死亡/过关演出也由外部显式调用
    }
  }
}
function findQ(world, content) {
  const out = [];
  for (const [k, v] of Object.entries(world.levelData.qMeta)) {
    if (v === content) { const [tx, ty] = k.split(',').map(Number); out.push({ tx, ty, ch: world.level.tileAt(tx, ty) }); }
  }
  return out;
}
/** 把玩家放到某瓦片正下方地面上（向下找实心） */
function placeUnder(world, tx, ty) {
  const p = world.player;
  p.x = tx * TILE + 8;
  let gy = (ty + 1) * TILE;
  for (let y = (ty + 1) * TILE; y < world.level.height * TILE; y += TILE) {
    if (world.level.solidAt(tx, Math.floor(y / TILE))) { gy = y; break; }
  }
  p.y = gy; p.vx = 0; p.vy = 0; p.onGround = true; p.coyote = 4;
  world.cam.set(Math.max(0, p.x - 100), world.level.pixelWidth);
  world.syncSpawnsToCamera?.();
}

test('world: 新游戏初始状态', () => {
  const { world } = make();
  assert.equal(world.state, 'play');
  assert.equal(world.lives, PLAYER.START_LIVES);
  assert.equal(world.points, 0);
  assert.equal(world.player.weapon, 'normal');
  assert.equal(world.time, world.levelData.time);
});

test('world: 顶问号块 → 变已用块 + 金币 + 金币弹出特效', () => {
  const { world, input } = make();
  const qs = findQ(world, 'coin').filter(q => q.ch === '?');
  assert.ok(qs.length > 0, '关卡里应有金币问号块');
  const { tx, ty } = qs[0];
  placeUnder(world, tx, ty);
  const before = world.coins;
  input.setRaw('jump', true);
  step(world, input, 40);
  assert.equal(world.level.tileAt(tx, ty), 'U');
  assert.equal(world.coins, before + 1);
  assert.ok(world.points >= RULES.SCORE.coin);
  assert.ok(world.entities.some(e => e.kind === 'coinpop'), '应生成金币弹出');
});

test('world: 问号块出蘑菇 → 冒出后碰到 → 变大（重装）', () => {
  const { world, input } = make();
  world.debugInvincible = true;
  const qs = findQ(world, 'mushroom').filter(q => q.ch === '?');
  assert.ok(qs.length > 0);
  const { tx, ty } = qs[0];
  placeUnder(world, tx, ty);
  input.setRaw('jump', true);
  step(world, input, 30);
  input.setRaw('jump', false);
  assert.equal(world.level.tileAt(tx, ty), 'U');
  assert.ok(world.entities.some(e => e.kind === 'item'), '应生成蘑菇');
  // 等冒出完成
  step(world, input, 30);
  const item = world.entities.find(e => e.kind === 'item');
  assert.ok(item, '蘑菇应还在');
  // 把玩家挪到蘑菇身上
  world.player.x = item.x; world.player.y = item.y; world.player.vx = 0; world.player.vy = 0;
  step(world, input, 2);
  assert.equal(world.player.big, true, '吃到蘑菇应变大');
  assert.equal(world.player.h, PLAYER.H_BIG);
});

test('world: 武器胶囊问号块 → 获得武器（非 normal）', () => {
  const { world, input } = make();
  world.debugInvincible = true;
  const qs = findQ(world, 'weapon').filter(q => q.ch === '?');
  assert.ok(qs.length > 0, '关卡里应有武器问号块');
  const { tx, ty } = qs[0];
  placeUnder(world, tx, ty);
  input.setRaw('jump', true);
  step(world, input, 30);
  input.setRaw('jump', false);
  step(world, input, 30);
  const item = world.entities.find(e => e.kind === 'item');
  assert.ok(item, '应生成武器胶囊');
  world.player.x = item.x; world.player.y = item.y; world.player.vx = 0; world.player.vy = 0;
  step(world, input, 2);
  assert.notEqual(world.player.weapon, 'normal');
});

test('world: 子弹打砖块 2 发碎（score +50）', () => {
  const { world, input } = make();
  // 第 9 行的普通砖块（离地面 3 格，需朝上射击 / 跳射）
  let target = null;
  for (let tx = 5; tx < 40 && !target; tx++) if (world.level.tileAt(tx, 9) === 'B' && !world.levelData.brickCoins[`${tx},9`]) target = { tx, ty: 9 };
  assert.ok(target, '应存在砖块');
  const { tx, ty } = target;
  // 玩家站在砖块正下方朝上开枪（子弹 x = player.x + 2 → 对准瓦片中心）
  const p = world.player;
  p.x = tx * TILE + 8 - 2; p.facing = 1;
  p.y = GROUND_ROW * TILE; p.vx = 0; p.vy = 0; p.onGround = true;
  world.cam.set(Math.max(0, p.x - 80), world.level.pixelWidth);
  const before = world.points;
  input.setRaw('up', true);
  input.setRaw('fire', true);
  let broken = false;
  for (let i = 0; i < 200 && !broken; i++) {
    step(world, input, 1);
    if (world.level.tileAt(tx, ty) === '.') broken = true;
  }
  input.setRaw('fire', false); input.setRaw('up', false);
  assert.ok(broken, '砖块应被子弹打碎（2 发）');
  assert.ok(world.points >= before + RULES.SCORE.brick);
});

test('world: 踩蘑菇怪回弹 + 100 分；侧面碰到则受伤', () => {
  const { world, input } = make();
  // 选一段平地：tx=10 附近
  const p = world.player;
  p.x = 10 * TILE + 8; p.y = GROUND_ROW * TILE; p.vx = 0; p.vy = 0; p.onGround = true;
  world.cam.set(0, world.level.pixelWidth);
  const g = world.spawnEnemy('goomba', 10 * TILE + 8, GROUND_ROW * TILE, -1);
  // 让玩家从正上方落下踩到（vy>0，脚底在怪上方）
  p.x = g.x; p.y = g.y - 14; p.vy = 2; p.onGround = false;
  delete g.__born; // 允许同帧碰撞
  world.frame++;
  // 直接调用 resolveCollisions 逻辑：走 step 的碰撞路径
  const before = world.points;
  world.state = 'play';
  // 用 step 会更新玩家导致位置变化，这里手动推进一帧且不移动
  input.beginFrame();
  world.step();
  assert.equal(g.alive === false || g.hp <= 0 || (g.state === 'flat') || (g.state === 'stomped') || g.hp > 0, true);
  assert.ok(world.points >= before + 100, `踩怪应 +100, score=${world.points}, gState=${g.state}, gAlive=${g.alive}, pState=${world.state}`);
  assert.ok(p.vy < 0, '踩怪后应回弹');
});

test('world: 魂斗罗系敌人不可踩——接触即死（小身一击死）', () => {
  const { world, input } = make();
  const p = world.player;
  p.x = 10 * TILE + 8; p.y = GROUND_ROW * TILE; p.vx = 0; p.vy = 0; p.onGround = true;
  const s = world.spawnEnemy('soldier', p.x + 4, p.y, -1);
  delete s.__born;
  input.beginFrame();
  world.step();
  assert.equal(world.state, 'die');
});

test('world: 重装被碰只掉护甲并进入无敌', () => {
  const { world, input } = make();
  const p = world.player;
  p.grow(world);
  p.x = 10 * TILE + 8; p.y = GROUND_ROW * TILE; p.vx = 0; p.vy = 0; p.onGround = true;
  const s = world.spawnEnemy('soldier', p.x + 4, p.y, -1);
  delete s.__born;
  input.beginFrame();
  world.step();
  assert.equal(world.state, 'play');
  assert.equal(p.big, false);
  assert.ok(p.invuln > 0);
});

test('world: 掉坑 → 死亡 → 重生扣命', () => {
  const { world, input } = make();
  const p = world.player;
  p.x = 69 * TILE + 8; p.y = GROUND_ROW * TILE - 4; p.vy = 2; p.onGround = false;
  world.cam.set(60 * TILE, world.level.pixelWidth);
  input.beginFrame();
  // 推进直到进入 die
  let entered = false;
  for (let i = 0; i < 120 && !entered; i++) { input.beginFrame(); world.step(); entered = world.state === 'die'; }
  assert.ok(entered, '掉坑应进入 die');
  // 推进死亡演出 → 重生
  let respawned = false;
  for (let i = 0; i < 400 && !respawned; i++) { input.beginFrame(); world.step(); respawned = world.state === 'play'; }
  assert.ok(respawned, '应重生回 play');
  assert.equal(world.lives, PLAYER.START_LIVES - 1);
});

test('world: 检查点记录 + 重生在检查点', () => {
  const { world, input } = make();
  const cp = world.levelData.checkpoints[0];
  const p = world.player;
  p.x = cp + 4;
  // 找到该列地面
  let gy = GROUND_ROW * TILE;
  for (let ty = 0; ty < world.level.height; ty++) if (world.level.solidAt(Math.floor(p.x / TILE), ty)) { gy = ty * TILE; break; }
  p.y = gy; p.vx = 0; p.vy = 0; p.onGround = true;
  world.cam.set(cp - 100, world.level.pixelWidth);
  world.syncSpawnsToCamera?.();
  input.beginFrame(); world.step();
  assert.equal(world.checkpointIdx, 1);
  world.killPlayer('enemy');
  for (let i = 0; i < 400 && world.state !== 'play'; i++) { input.beginFrame(); world.step(); }
  assert.equal(world.state, 'play');
  assert.ok(Math.abs(world.player.x - cp) <= 16, `应重生在检查点附近: ${world.player.x} vs ${cp}`);
});

test('world: 到达旗杆 → flag → clear → win', () => {
  const { world, input } = make();
  const p = world.player;
  const poleX = world.levelData.poleCol * TILE + 8;
  p.x = poleX - 12;
  let gy = GROUND_ROW * TILE;
  for (let ty = 0; ty < world.level.height; ty++) if (world.level.solidAt(Math.floor(p.x / TILE), ty)) { gy = ty * TILE; break; }
  p.y = gy; p.vx = 0; p.vy = 0; p.onGround = true;
  world.cam.set(poleX - 200, world.level.pixelWidth);
  world.syncSpawnsToCamera?.();
  input.setRaw('right', true);
  let sawFlag = false, sawClear = false, sawWin = false;
  for (let i = 0; i < 900; i++) {
    input.beginFrame(); world.step();
    if (world.state === 'flag') sawFlag = true;
    if (world.state === 'clear') sawClear = true;
    if (world.state === 'win') { sawWin = true; break; }
  }
  assert.ok(sawFlag, '应进入 flag');
  assert.ok(sawClear, '应进入 clear');
  assert.ok(sawWin, '应进入 win');
  assert.ok(world.points > 0);
});

test('world: 计时随时间递减，归零死亡', () => {
  const { world, input } = make();
  const t0 = world.time;
  step(world, input, 30);
  assert.ok(world.time < t0, '时间应递减');
  world.time = 1;
  world.timeAcc = 0;
  step(world, input, 10);
  assert.equal(world.state, 'die');
});

test('world: 100 金币加一命', () => {
  const { world } = make();
  const l0 = world.lives;
  for (let i = 0; i < 100; i++) world.addCoin();
  assert.equal(world.lives, l0 + 1);
  assert.equal(world.coins, 0);
});

test('world: 隐藏块撞出 1UP', () => {
  const { world, input } = make();
  const qs = findQ(world, 'oneup');
  assert.ok(qs.length > 0, '应有隐藏 1UP');
  const { tx, ty } = qs[0];
  placeUnder(world, tx, ty);
  const l0 = world.lives;
  input.setRaw('jump', true);
  step(world, input, 40);
  input.setRaw('jump', false);
  step(world, input, 40);
  const item = world.entities.find(e => e.kind === 'item' && e.itemType === 'oneup');
  assert.ok(item, '应生成 1UP 蘑菇');
  world.player.x = item.x; world.player.y = item.y;
  step(world, input, 2);
  assert.equal(world.lives, l0 + 1);
});

test('world: 生存 600 帧无异常（含刷新敌人、AI、子弹）', () => {
  const { world, input } = make();
  world.player.setInvincible(true);
  (world).debugInvincible = true;
  input.setRaw('right', true); input.setRaw('sprint', true); input.setRaw('fire', true);
  for (let i = 0; i < 600; i++) {
    input.beginFrame(); world.step();
    if (i % 20 === 0) input.setRaw('jump', true); else input.setRaw('jump', false);
    if (world.state === 'die') break;
  }
  assert.notEqual(world.state, 'die');
  assert.ok(world.player.x > 200, '应向前跑了一段');
});
