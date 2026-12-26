// 关卡静态校验（World 1-1）：与 tools/audit-level.mjs 同一套规则，用 node:test 断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLevelData, Level, START_X, START_Y } from '../src/game/level.ts';
import { TILE, GROUND_ROW, ROWS } from '../src/game/constants.ts';

const data = buildLevelData();
const L = new Level(data);
const WIDTH = 212;

function walkTop(x) {
  if (!L.solidAt(x, GROUND_ROW)) return null;
  let y = GROUND_ROW - 1;
  while (y >= 0 && L.solidAt(x, y)) y--;
  return y + 1;
}
function pits() {
  const out = [];
  let cur = null;
  for (let x = 0; x < WIDTH; x++) {
    if (!L.solidAt(x, GROUND_ROW)) { if (cur) cur[1] = x; else { cur = [x, x]; out.push(cur); } }
    else cur = null;
  }
  return out;
}

test('level: 尺寸 212×15，字符合法', () => {
  assert.equal(L.width, WIDTH);
  assert.equal(L.height, ROWS);
  assert.equal(L.tiles.length, WIDTH * ROWS);
  const ok = new Set(['.', 'X', 'B', '?', 'U', 'H', 'p', 'q', 'r', 's', 'i', 'C', '|', 'T', 'K', 'D']);
  for (const ch of L.tiles) assert.ok(ok.has(ch), `非法字符 ${ch}`);
});

test('level: 地面完整、坑位正确且宽度 ≤ 4', () => {
  for (let x = 0; x < WIDTH; x++) {
    assert.equal(L.tileAt(x, GROUND_ROW) === 'X', L.tileAt(x, GROUND_ROW + 1) === 'X', `列 ${x} 地面两层不一致`);
    for (let y = 0; y < GROUND_ROW; y++) assert.notEqual(L.tileAt(x, y), 'X', `row ${y} 不应出现 X`);
  }
  const ps = pits();
  assert.deepEqual(ps, [[69, 70], [86, 89], [153, 155]], '三处坑：宽 2、4、3');
  for (const [a, b] of ps) {
    assert.ok(b - a + 1 <= 4, `坑 ${a}..${b} 过宽`);
    assert.ok(L.solidAt(a - 1, GROUND_ROW) && L.solidAt(a - 2, GROUND_ROW));
    assert.ok(L.solidAt(b + 1, GROUND_ROW) && L.solidAt(b + 2, GROUND_ROW));
  }
});

test('level: 问号块/隐藏块与 qMeta 一一对应，砖块金币表合法', () => {
  for (const [k, v] of Object.entries(data.qMeta)) {
    const [tx, ty] = k.split(',').map(Number);
    const ch = L.tileAt(tx, ty);
    assert.ok(ch === '?' || ch === 'i', `${k} 应指向 ?/i，实际 ${ch}`);
    assert.ok(['coin', 'mushroom', 'flower', 'star', 'weapon', 'oneup'].includes(v));
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < WIDTH; x++) {
    const ch = L.tileAt(x, y);
    if (ch === '?' || ch === 'i') assert.ok(data.qMeta[`${x},${y}`], `(${x},${y}) ${ch} 缺 qMeta`);
  }
  for (const [k, n] of Object.entries(data.brickCoins)) {
    const [tx, ty] = k.split(',').map(Number);
    assert.equal(L.tileAt(tx, ty), 'B', `brickCoins ${k} 应为砖块`);
    assert.ok(n > 0);
  }
  // 内容覆盖：金币、蘑菇、星星、武器×2、隐藏 1UP
  const byContent = {};
  for (const v of Object.values(data.qMeta)) byContent[v] = (byContent[v] || 0) + 1;
  assert.ok(byContent.mushroom >= 1, '至少 1 个蘑菇块');
  assert.ok(byContent.star >= 1, '至少 1 个星星块');
  assert.ok(byContent.weapon >= 2, '至少 2 个武器块');
  assert.ok(byContent.oneup >= 1, '隐藏 1UP');
  assert.ok(byContent.coin >= 1);
});

test('level: 问号块下方不紧贴实心块；水管成对', () => {
  for (let y = 0; y < ROWS - 1; y++) for (let x = 0; x < WIDTH; x++) {
    const ch = L.tileAt(x, y);
    if (ch === '?' || ch === 'i') assert.equal(L.solidAt(x, y + 1), false, `(${x},${y}) 下方紧贴实心`);
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < WIDTH; x++) {
    const ch = L.tileAt(x, y);
    if (ch === 'p') assert.equal(L.tileAt(x + 1, y), 'q');
    if (ch === 'q') assert.equal(L.tileAt(x - 1, y), 'p');
    if (ch === 'r') assert.equal(L.tileAt(x + 1, y), 's');
    if (ch === 's') assert.equal(L.tileAt(x - 1, y), 'r');
  }
});

test('level: 刷新点合法（脚下有地、触发在屏幕右侧、教学区无魂斗罗系敌人）', () => {
  const by = {};
  const groundTypes = new Set(['goomba', 'koopa', 'soldier', 'turret']);
  for (const s of data.spawns) {
    by[s.type] = (by[s.type] || 0) + 1;
    assert.ok(s.tx >= 0 && s.tx < WIDTH && s.ty >= 0 && s.ty < ROWS);
    const wx = s.tx * TILE + 8;
    const lead = wx - s.triggerX;
    assert.ok(lead >= -8 && lead <= 256, `${s.type}@${s.tx} 触发时应在屏幕右侧: lead=${lead}`);
    if (groundTypes.has(s.type)) assert.ok(L.solidAt(s.tx, s.ty), `${s.type}@(${s.tx},${s.ty}) 脚下无地`);
    if (s.type === 'pod') assert.equal(L.solidAt(s.tx, s.ty), false, 'pod 不能卡在实心块里');
    assert.ok(!pits().some(([a, b]) => s.tx >= a && s.tx <= b), `${s.type}@${s.tx} 在坑里`);
    if (['soldier', 'turret', 'pod'].includes(s.type)) assert.ok(s.tx >= 30, `教学区不应有魂斗罗系敌人: ${s.type}@${s.tx}`);
    assert.ok(s.tx <= data.poleCol, `${s.type} 不应在旗杆之后`);
  }
  assert.ok((by.goomba || 0) + (by.koopa || 0) >= 12, '玛丽系敌人 ≥ 12');
  assert.ok((by.soldier || 0) >= 3, '跑步兵 ≥ 3');
  assert.ok((by.turret || 0) >= 2, '炮台 ≥ 2');
  assert.ok((by.pod || 0) >= 1, '飞行舱 ≥ 1');
  // 无重复刷新点
  const seen = new Set();
  for (const s of data.spawns) { const k = `${s.type}@${s.tx},${s.ty}`; assert.ok(!seen.has(k), `重复刷新点 ${k}`); seen.add(k); }
});

test('level: 检查点递增、在实心地面上且头顶有空间', () => {
  assert.ok(data.checkpoints.length >= 1);
  let prev = 0;
  for (const cp of data.checkpoints) {
    assert.ok(cp > START_X + 200);
    assert.ok(cp > prev, '检查点递增'); prev = cp;
    const tx = Math.floor(cp / TILE);
    assert.ok(L.solidAt(tx, GROUND_ROW), `检查点列 ${tx} 无地面`);
    for (let y = GROUND_ROW - 3; y < GROUND_ROW; y++) assert.equal(L.solidAt(tx, y), false, `检查点列 ${tx} 头顶被挡`);
    assert.ok(tx < data.poleCol);
    assert.ok(!pits().some(([a, b]) => tx >= a && tx <= b));
  }
});

test('level: 出生点、旗杆、城堡', () => {
  const stx = Math.floor(START_X / TILE), sty = Math.floor((START_Y - 1) / TILE);
  assert.ok(L.solidAt(stx, GROUND_ROW));
  assert.equal(L.solidAt(stx, sty), false);
  assert.equal(L.solidAt(stx, sty - 1), false);

  const pc = data.poleCol;
  assert.equal(L.tileAt(pc, 3), 'T');
  for (let y = 4; y < GROUND_ROW; y++) assert.ok(['|', 'H'].includes(L.tileAt(pc, y)), `旗杆 (${pc},${y})`);
  assert.equal(L.tileAt(pc, GROUND_ROW), 'X');

  const cc = data.castleCol;
  assert.ok(cc > pc + 2);
  let door = false, k = 0;
  for (let x = cc; x < cc + 6; x++) for (let y = GROUND_ROW - 9; y < GROUND_ROW; y++) {
    if (L.tileAt(x, y) === 'D') door = true;
    if (L.tileAt(x, y) === 'K') k++;
  }
  assert.ok(door, '城堡有门');
  assert.ok(k >= 20, '城堡有砖');
});

test('level: 台阶高度突变 ≤ 4 格，且从出生点可走到旗杆', () => {
  let prev = walkTop(0);
  for (let x = 1; x < data.poleCol; x++) {
    const t = walkTop(x);
    if (t === null) { prev = null; continue; }
    if (prev !== null) assert.ok(prev - t <= 4, `列 ${x} 台阶突变 ${prev}→${t}`);
    prev = t;
  }
  // BFS 可达性
  const tops = []; for (let x = 0; x < data.poleCol; x++) tops.push(walkTop(x));
  const reach = new Array(WIDTH).fill(false);
  const sx = Math.floor(START_X / TILE);
  const q = [sx]; reach[sx] = true;
  while (q.length) {
    const x = q.shift(); const h = tops[x];
    if (h === null) continue;
    for (let dx = 1; dx <= 5; dx++) {
      const nx = x + dx; if (nx >= data.poleCol || reach[nx]) continue;
      const nh = tops[nx]; if (nh === null || nh < h - 4) continue;
      let ok = true, hasPit = false;
      for (let k = x + 1; k < nx; k++) { if (tops[k] === null) hasPit = true; else if (tops[k] < h - 4) { ok = false; break; } }
      if (!ok) continue;
      if (!hasPit && dx > 1) continue;
      reach[nx] = true; q.push(nx);
    }
  }
  for (let x = sx; x < data.poleCol; x++) if (tops[x] !== null) assert.ok(reach[x], `列 ${x} 不可达`);
});
