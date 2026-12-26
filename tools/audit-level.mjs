#!/usr/bin/env node
// 关卡审计（World 1-1）：静态校验瓦片/方块内容/刷新点/检查点/旗杆/城堡/可达性。
// 用法: node tools/audit-level.mjs   （退出码 0 = 通过）
import { buildLevelData, Level, isSolidChar, START_X, START_Y } from '../src/game/level.ts';
import { TILE, GROUND_ROW, ROWS } from '../src/game/constants.ts';

const data = buildLevelData();
const L = new Level(data);
const errs = [];
const warns = [];
const E = (m) => errs.push(m);
const W = (m) => warns.push(m);

const WIDTH = 212, HEIGHT = ROWS;
const okChars = new Set(['.', 'X', 'B', '?', 'U', 'H', 'p', 'q', 'r', 's', 'i', 'C', '|', 'T', 'K', 'D']);
const groundTypes = { goomba: true, koopa: true, soldier: true, turret: true };
const flyTypes = { pod: true };

// 1) 尺寸 / 字符
if (L.width !== WIDTH) E(`宽度应为 ${WIDTH}，实际 ${L.width}`);
if (L.height !== HEIGHT) E(`高度应为 ${HEIGHT}，实际 ${L.height}`);
if (!Array.isArray(L.tiles) || L.tiles.length !== WIDTH * HEIGHT) E(`tiles 长度 ${L.tiles?.length} != ${WIDTH * HEIGHT}`);
for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) {
  const ch = L.tiles[y * L.width + x];
  if (!okChars.has(ch)) E(`非法瓦片字符 '${ch}' @(${x},${y})`);
}

// 2) 地面与坑
const gaps = [];
for (let x = 0; x < L.width; x++) {
  const g13 = L.tileAt(x, GROUND_ROW) === 'X', g14 = L.tileAt(x, GROUND_ROW + 1) === 'X';
  if (g13 !== g14) E(`地面不完整 @列 ${x}: row13=${g13} row14=${g14}`);
  if (!g13) gaps.push(x);
}
// 合并连续坑
const pits = [];
for (const x of gaps) {
  const last = pits[pits.length - 1];
  if (last && x === last[1] + 1) last[1] = x; else pits.push([x, x]);
}
for (const [a, b] of pits) {
  const w = b - a + 1;
  if (w > 4) E(`坑过宽 ${a}..${b}（${w} 格 > 4）`);
  if (a <= 0 || b >= WIDTH - 1) W(`坑贴边 ${a}..${b}`);
  // 坑两侧至少 2 格平地
  for (let k = 1; k <= 2; k++) {
    if (a - k >= 0 && !L.solidAt(a - k, GROUND_ROW)) E(`坑 ${a}..${b} 左侧落点不足`);
    if (b + k < WIDTH && !L.solidAt(b + k, GROUND_ROW)) E(`坑 ${a}..${b} 右侧落点不足`);
  }
}
// 地面之外的浮空单行地面（X 若出现在 row<13 只允许作为台阶/块，不该出现孤立 X）
for (let y = 0; y < GROUND_ROW; y++) for (let x = 0; x < L.width; x++) {
  if (L.tileAt(x, y) === 'X') E(`不应在 row ${y} @列 ${x} 出现地面字符 X（请用 H）`);
}

// 3) 方块内容一致
for (const [k, v] of Object.entries(data.qMeta)) {
  const [tx, ty] = k.split(',').map(Number);
  const ch = L.tileAt(tx, ty);
  if (ch !== '?' && ch !== 'i') E(`qMeta ${k}(${v}) 指向的瓦片是 '${ch}'，应为 ? 或 i`);
  if (!['coin', 'mushroom', 'flower', 'star', 'weapon', 'oneup'].includes(v)) E(`qMeta ${k} 内容未知: ${v}`);
}
for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) {
  const ch = L.tileAt(x, y);
  if ((ch === '?' || ch === 'i') && !data.qMeta[`${x},${y}`]) E(`(${x},${y}) 是 '${ch}' 但没有 qMeta 内容`);
}
for (const [k, n] of Object.entries(data.brickCoins)) {
  const [tx, ty] = k.split(',').map(Number);
  if (L.tileAt(tx, ty) !== 'B') E(`brickCoins ${k} 指向的瓦片是 '${L.tileAt(tx, ty)}'，应为 B`);
  if (!(n > 0)) E(`brickCoins ${k} 金币数非法: ${n}`);
}
// 问号/隐藏块下方必须至少 1 格空间可站（不要求能站，只要不是紧贴另一实心块底）
for (let y = 0; y < L.height - 1; y++) for (let x = 0; x < L.width; x++) {
  const ch = L.tileAt(x, y);
  if (ch === '?' || ch === 'i') {
    if (L.solidAt(x, y + 1)) E(`(${x},${y}) ${ch} 正下方紧贴实心块，无法顶出`);
  }
}
// 水管成对结构
for (let y = 0; y < L.height; y++) for (let x = 0; x < L.width; x++) {
  const ch = L.tileAt(x, y);
  if (ch === 'p' && L.tileAt(x + 1, y) !== 'q') E(`水管顶左 (${x},${y}) 右侧不是顶右`);
  if (ch === 'q' && L.tileAt(x - 1, y) !== 'p') E(`水管顶右 (${x},${y}) 左侧不是顶左`);
  if (ch === 'r' && L.tileAt(x + 1, y) !== 's') E(`水管身左 (${x},${y}) 右侧不是身右`);
  if (ch === 's' && L.tileAt(x - 1, y) !== 'r') E(`水管身右 (${x},${y}) 左侧不是身左`);
}
// 4) 刷新点
const by = {};
let contraEarly = 0;
for (const s of data.spawns) {
  by[s.type] = (by[s.type] || 0) + 1;
  if (!Number.isInteger(s.tx) || !Number.isInteger(s.ty) || s.tx < 0 || s.tx >= WIDTH || s.ty < 0 || s.ty >= HEIGHT) { E(`spawn ${s.type} 越界 (${s.tx},${s.ty})`); continue; }
  const wx = s.tx * TILE + 8;
  if (s.triggerX < 0 || s.triggerX > L.pixelWidth) E(`spawn ${s.type}@${s.tx} triggerX 非法 ${s.triggerX}`);
  const lead = wx - s.triggerX;
  if (lead < -8 || lead > 256) E(`spawn ${s.type}@${s.tx} 触发时应在屏幕右侧边缘附近: wx-triggerX=${lead}`);
  if (groundTypes[s.type] && !L.solidAt(s.tx, s.ty)) E(`spawn ${s.type}@(${s.tx},${s.ty}) 脚下没有实心瓦片`);
  if (flyTypes[s.type] && L.solidAt(s.tx, s.ty)) E(`飞行 spawn ${s.type}@(${s.tx},${s.ty}) 卡在实心瓦片里`);
  // 不落在坑里（列 tx 是坑 → 不允许地面类敌人）
  if (groundTypes[s.type] && pits.some(([a, b]) => s.tx >= a && s.tx <= b)) E(`spawn ${s.type}@${s.tx} 位于坑中`);
  if ((s.type === 'soldier' || s.type === 'turret' || s.type === 'pod') && s.tx < 30) contraEarly++;
  // 触发点在敌人出生点之间（不能一激活就在镜头外）
  if (s.triggerX > wx + 8) W(`spawn ${s.type}@${s.tx} triggerX(${s.triggerX}) 在出生点右侧，可能刷在镜头外`);
  // 刷新点不能在关卡最右端
  if (s.tx > data.poleCol) W(`spawn ${s.type}@${s.tx} 在旗杆之后`);
}
if (contraEarly) E(`前 30 列（教学区）不应有魂斗罗系敌人，发现 ${contraEarly} 个`);
if ((by.goomba || 0) + (by.koopa || 0) < 12) E(`玛丽系敌人过少: ${(by.goomba || 0) + (by.koopa || 0)}`);
if ((by.soldier || 0) < 3) E(`跑步兵过少: ${by.soldier || 0}`);
if ((by.turret || 0) < 2) E(`炮台过少: ${by.turret || 0}`);
if ((by.pod || 0) < 1) E(`至少需要 1 个飞行舱`);
// 同类型同列重复
const seen = new Set();
for (const s of data.spawns) { const k = `${s.type}@${s.tx},${s.ty}`; if (seen.has(k)) W(`刷新点重复 ${k}`); seen.add(k); }

// 5) 检查点
if (!Array.isArray(data.checkpoints) || data.checkpoints.length < 1) E('缺少检查点');
let prev = 0;
for (const cp of data.checkpoints) {
  if (cp <= START_X + 200) E(`检查点太靠前: ${cp}`);
  if (cp <= prev) E(`检查点未递增: ${cp} <= ${prev}`); prev = cp;
  const tx = Math.floor(cp / TILE);
  if (!L.solidAt(tx, GROUND_ROW)) E(`检查点列 ${tx} 不是实心地面`);
  for (let y = GROUND_ROW - 3; y < GROUND_ROW; y++) if (L.solidAt(tx, y)) E(`检查点列 ${tx} 头顶(row ${y})被挡`);
  if (tx >= data.poleCol) E(`检查点在旗杆之后: tx=${tx}`);
  if (pits.some(([a, b]) => tx >= a && tx <= b)) E(`检查点在坑里: tx=${tx}`);
}

// 6) 出生点
{
  const tx = Math.floor(START_X / TILE), ty = Math.floor((START_Y - 1) / TILE);
  if (!L.solidAt(tx, GROUND_ROW)) E('START_X 下方不是地面');
  if (L.solidAt(tx, ty) || L.solidAt(tx, ty - 1)) E('START 出生点被挡');
  if (START_X < 16 || START_X > 64) W(`START_X 偏移: ${START_X}`);
}

// 7) 旗杆 / 城堡
{
  const pc = data.poleCol;
  if (L.tileAt(pc, 3) !== 'T') E(`旗杆顶 (${pc},3) 应为 T，实际 '${L.tileAt(pc, 3)}'`);
  for (let y = 4; y < GROUND_ROW; y++) {
    if (L.tileAt(pc, y) !== '|' && L.tileAt(pc, y) !== 'H') E(`旗杆 (${pc},${y}) 应为 |（或底座 H），实际 '${L.tileAt(pc, y)}'`);
  }
  if (L.tileAt(pc, GROUND_ROW) !== 'X') E('旗杆下方不是地面');
  const cc = data.castleCol;
  if (cc <= pc + 2) E(`城堡(${cc}) 离旗杆(${pc}) 太近`);
  let hasDoor = false, kCount = 0;
  for (let x = cc; x < cc + 6; x++) for (let y = GROUND_ROW - 9; y < GROUND_ROW; y++) {
    const ch = L.tileAt(x, y);
    if (ch === 'K') kCount++;
    if (ch === 'D') hasDoor = true;
  }
  if (!hasDoor) E('城堡缺少门 D');
  if (kCount < 20) E(`城堡砖块过少: ${kCount}`);
  if (cc + 6 > WIDTH) E('城堡超出关卡宽度');
  // 最后阶梯在旗杆之前
  let lastStair = 0;
  for (let x = 0; x < WIDTH; x++) for (let y = 0; y < GROUND_ROW; y++) if (L.tileAt(x, y) === 'H' && x < pc) lastStair = Math.max(lastStair, x);
  if (lastStair >= pc) E(`阶梯(${lastStair}) 不应覆盖旗杆列(${pc})`);
  if (pc - lastStair > 14) W(`最后阶梯(${lastStair}) 离旗杆(${pc}) 较远`);
}

// 8) 阶梯/台阶步进 ≤ 3 格（「行走表面」= 贴地连续实心堆的顶面行；悬空块不算行走表面）
function walkTop(x) {
  if (!L.solidAt(x, GROUND_ROW)) return null; // 坑
  let y = GROUND_ROW - 1;
  while (y >= 0 && L.solidAt(x, y)) y--;
  return y + 1; // 第一块实心行（= 可站立顶面所在行；GROUND_ROW 表示平地）
}
// 行走表面 = 贴地实心堆的顶面行；高于 4 格的结构只能靠阶梯逐级上行（相邻列高差检查）
{
  let prevTop = walkTop(0);
  for (let x = 1; x < data.poleCol; x++) {
    const t = walkTop(x);
    if (t === null) { prevTop = null; continue; }
    if (prevTop !== null && prevTop - t > 4) E(`列 ${x} 台阶高度突变: 顶面行 ${prevTop} → ${t}（>4 格，无法跳上）`);
    prevTop = t;
  }
}
// 9) 可达性：BFS 走「贴地表面」列，向右可跨 ≤4 格坑（落点 dx ≤ 5），可跳上 ≤4 格高差
{
  const tops = []; for (let x = 0; x < data.poleCol; x++) tops.push(walkTop(x));
  const reach = new Array(WIDTH).fill(false);
  const sx = Math.floor(START_X / TILE);
  const queue = [sx]; reach[sx] = true;
  while (queue.length) {
    const x = queue.shift();
    const h = tops[x];
    if (h === null) continue;
    for (let dx = 1; dx <= 5; dx++) {
      const nx = x + dx;
      if (nx >= data.poleCol || reach[nx]) continue;
      const nh = tops[nx];
      if (nh === null) continue; // 落点必须是实地
      if (nh < h - 4) continue; // 太高跳不上
      // 中间列：只能是坑（可悬空跨过）或更低/相近的表面
      let ok = true;
      for (let k = x + 1; k < nx; k++) {
        const kh = tops[k];
        if (kh !== null && kh < h - 4) { ok = false; break; }
      }
      if (!ok) continue;
      // 若中间没有坑（全是地面/台阶），只允许逐列前进（dx===1），避免“飞过”高墙
      let hasPit = false;
      for (let k = x + 1; k < nx; k++) if (tops[k] === null) { hasPit = true; break; }
      if (!hasPit && dx > 1) continue;
      reach[nx] = true; queue.push(nx);
    }
  }
  let unreachable = -1;
  for (let x = sx; x < data.poleCol; x++) if (!reach[x] && tops[x] !== null) { unreachable = x; break; }
  if (unreachable >= 0) E(`可达性: 列 ${unreachable} 从出生点走/跳不到`);
  if (!reach[data.poleCol - 1] && tops[data.poleCol - 1] !== null) E('可达性: 旗杆前一列到不了');
}

// ---- 报告 ----
const tileCount = {};
for (const ch of L.tiles) tileCount[ch] = (tileCount[ch] || 0) + 1;
console.log(`Level audit: ${WIDTH}x${HEIGHT}, ${data.spawns.length} spawns, ${Object.keys(data.qMeta).length} qblocks, ${data.checkpoints.length} checkpoints, pits=${JSON.stringify(pits)}`);
console.log('enemies:', JSON.stringify(by));
console.log('tiles:', JSON.stringify(tileCount));
console.log('qMeta:', JSON.stringify(Object.fromEntries(Object.entries(data.qMeta).map(([k, v]) => [k, v]))));
if (warns.length) { console.log(`WARN ${warns.length}:`); for (const w of warns) console.log('  - ' + w); }
if (errs.length) { console.error(`audit-level FAILED: ${errs.length} 个问题`); for (const e of errs) console.error('  ✗ ' + e); process.exit(1); }
console.log('audit-level OK');
