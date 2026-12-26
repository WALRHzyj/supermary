// 关卡数据与瓦片查询。World 1-1 复刻（212 列 × 15 行）。
//
// 瓦片字符：
//   '.' 空
//   'X' 地面（实心，不可破坏）
//   'B' 砖块（实心，可被重装头顶碎 / 被子弹打碎）
//   '?' 问号块（实心，内容由 qMeta 决定）
//   'U' 已用块（实心）
//   'H' 台阶石块（实心，不可破坏）
//   'p' 水管顶左  'q' 水管顶右  'r' 水管身左  's' 水管身右（实心）
//   'i' 隐藏块（实心，撞之前不可见，撞后变 'U' 并出内容）
//   'C' 场景金币（非实心，碰到即收集，收集后变 '.'）
//   '|' 旗杆（非实心）  'T' 旗杆顶球（非实心）
//   'K' 城堡砖（非实心装饰） 'D' 城堡门（非实心装饰）
//   'F' 旗子布（非实心装饰，运行时由 flag 绘制，不在瓦片里）

import { TILE, GROUND_ROW, ROWS } from './constants.ts';

export type QContent = 'coin' | 'mushroom' | 'flower' | 'star' | 'weapon' | 'oneup';

export type SpawnType = 'goomba' | 'koopa' | 'soldier' | 'turret' | 'pod';

export interface SpawnDef {
  type: SpawnType;
  /** 出生瓦片列（x = tx*16 + 8） */
  tx: number;
  /** 出生瓦片行（脚底所在行 top 对应的地面行；实体脚底 y = ty*16） */
  ty: number;
  /** 镜头右缘越过此世界 x 时激活 */
  triggerX: number;
  /** 初始朝向：-1 向左，1 向右（默认 -1） */
  dir?: -1 | 1;
}

export interface LevelData {
  width: number;
  height: number;
  tiles: string[];
  /** 问号块/隐藏块内容，key = `${tx},${ty}` */
  qMeta: Record<string, QContent>;
  /** 含金币的砖块：key = `${tx},${ty}` → 金币数（10 = 连续多枚） */
  brickCoins: Record<string, number>;
  spawns: SpawnDef[];
  /** 检查点世界 x（按顺序） */
  checkpoints: number[];
  /** 旗杆所在列 */
  poleCol: number;
  /** 城堡左边界列 */
  castleCol: number;
  time: number;
}

export const SOLID_CHARS = new Set(['X', 'B', '?', 'U', 'H', 'p', 'q', 'r', 's', 'i']);

export function isSolidChar(ch: string): boolean {
  return SOLID_CHARS.has(ch);
}

/** 可踩的玛丽系敌人相关瓦片不在这里处理，仅地形。 */

export class Level {
  width: number;
  height: number;
  tiles: string[];
  data: LevelData;

  constructor(data: LevelData) {
    this.data = data;
    this.width = data.width;
    this.height = data.height;
    this.tiles = data.tiles.slice();
  }

  idx(tx: number, ty: number): number { return ty * this.width + tx; }

  /** 越界规则：左右越界视为实心墙（x<0）/ 空（x>=width）；上越界为空；下越界为空（坑） */
  tileAt(tx: number, ty: number): string {
    if (ty < 0 || ty >= this.height) return '.';
    if (tx < 0) return 'X';
    if (tx >= this.width) return '.';
    return this.tiles[ty * this.width + tx] || '.';
  }

  setTile(tx: number, ty: number, ch: string): void {
    if (tx < 0 || tx >= this.width || ty < 0 || ty >= this.height) return;
    this.tiles[ty * this.width + tx] = ch;
  }

  solidAt(tx: number, ty: number): boolean {
    return isSolidChar(this.tileAt(tx, ty));
  }

  /** 世界像素坐标处是否实心 */
  solidAtPx(px: number, py: number): boolean {
    return this.solidAt(Math.floor(px / TILE), Math.floor(py / TILE));
  }

  /** 像素宽度 */
  get pixelWidth(): number { return this.width * TILE; }
}

// ---------------- World 1-1 关卡构建 ----------------

/** 地面段（含两端）与坑：69-70（2 格）、86-89（4 格）、153-155（3 格） */
export const GROUND_SEGMENTS: ReadonlyArray<readonly [number, number]> = [
  [0, 68], [71, 85], [90, 152], [156, 211],
];
export const PITS: ReadonlyArray<readonly [number, number]> = [[69, 70], [86, 89], [153, 155]];

/**
 * 复刻版 1-1（212 列）：
 *  - 地面段 0..68 / 71..85 / 90..152 / 156..211（坑：69-70、86-89、153-155）
 *  - 第一个问号块(16,9) → 五连 B?B?B(20..24, 行 9，蘑菇 21) + 高层砖带(20..24, 行 5，星星 22)
 *  - 四根水管 2/3/4/4 级(28 / 38 / 46 / 57)；隐藏 1UP(67,9) 在第一个坑前
 *  - 坑 1 后：砖台 76..84(行 9，武器块 78,9) + 高层砖带 76..84(行 5，含 10 连币砖 80 与单币砖 84，
 *    站在砖台顶即可顶到) → 坑 2 → B?B?(91..94, 行 9) → 水管(100/109/117) + 两串各 5 枚场景金币
 *    → B?BB(121..124, 行 9) + 高层砖带 126..130(行 5，10 连币砖 128) + 支撑砖 126/128/130(行 9)
 *    → 武器块(133,9) → 4+4 对称阶梯(138..145)
 *  - 坑 3 后：8+8 金字塔(161..176) → 旗杆前 8 级阶梯(181..188) → 旗杆(198) + 城堡(203..208)
 *  - 魂斗罗系重排：tx < 30 不出现；教学段只有 1 个跑步兵(34) + 1 座炮台(44)；
 *    中段起引入跑步兵/炮台/飞行舱（掉武器），问号块里的武器胶囊在 78,9 与 133,9
 */
export function buildLevelData(): LevelData {
  const W = 212, H = ROWS;
  const tiles: string[] = new Array(W * H).fill('.');
  const set = (tx: number, ty: number, ch: string) => {
    if (tx >= 0 && tx < W && ty >= 0 && ty < H) tiles[ty * W + tx] = ch;
  };

  // 地面段（行 13 顶面 + 行 14 底）
  for (const [a, b] of GROUND_SEGMENTS) {
    for (let x = a; x <= b; x++) { set(x, GROUND_ROW, 'X'); set(x, GROUND_ROW + 1, 'X'); }
  }

  const pipe = (tx: number, h: number) => {
    const top = GROUND_ROW - h;
    set(tx, top, 'p'); set(tx + 1, top, 'q');
    for (let y = top + 1; y < GROUND_ROW; y++) { set(tx, y, 'r'); set(tx + 1, y, 's'); }
  };
  const row = (tx: number, ty: number, pattern: string) => {
    for (let i = 0; i < pattern.length; i++) if (pattern[i] !== '.') set(tx + i, ty, pattern[i]);
  };

  const qMeta: Record<string, QContent> = {};
  const brickCoins: Record<string, number> = {};
  const q = (tx: number, ty: number, content: QContent) => { set(tx, ty, '?'); qMeta[`${tx},${ty}`] = content; };
  const brickWithCoins = (tx: number, ty: number, n: number) => { set(tx, ty, 'B'); brickCoins[`${tx},${ty}`] = n; };
  const invisible = (tx: number, ty: number, content: QContent) => { set(tx, ty, 'i'); qMeta[`${tx},${ty}`] = content; };
  /** 阶梯：从 startCol 起 len 列，第 i 列高 i+1 格（最高 len 格） */
  const stairsUp = (startCol: number, len: number) => {
    for (let i = 0; i < len; i++) for (let k = 0; k <= i; k++) set(startCol + i, GROUND_ROW - 1 - k, 'H');
  };
  /** 下降阶梯：从 startCol 起 len 列，第 i 列高 len-i 格 */
  const stairsDown = (startCol: number, len: number) => {
    for (let i = 0; i < len; i++) for (let k = 0; k < len - i; k++) set(startCol + i, GROUND_ROW - 1 - k, 'H');
  };

  // --- 第一段：教学区（玛丽规则：问号块、砖块、水管、坑；魂斗罗系从 tx>=30 才出现） ---
  q(16, 9, 'coin');
  // 经典五连：B ? B ? B（21 蘑菇、23 金币）
  set(20, 9, 'B'); q(21, 9, 'mushroom'); set(22, 9, 'B'); q(23, 9, 'coin'); set(24, 9, 'B');
  // 高层砖带（站在五连块顶起跳可顶到）：B B ?(星星) B B
  set(20, 5, 'B'); set(21, 5, 'B'); q(22, 5, 'star'); set(23, 5, 'B'); set(24, 5, 'B');

  // 水管群：高度 2 / 3 / 4 / 4
  pipe(28, 2);
  pipe(38, 3);
  pipe(46, 4);
  pipe(57, 3);

  // 隐藏 1UP（第一个坑前，行 9 隐藏块）
  invisible(67, 9, 'oneup');

  // --- 第二段：坑 1 之后 ---
  // 砖台 76..84（行 9）：B B ?(武器) B B B B B B
  set(76, 9, 'B'); set(77, 9, 'B'); q(78, 9, 'weapon');
  for (let x = 79; x <= 84; x++) set(x, 9, 'B');
  // 高层砖带 76..84（行 5）：全部有下方砖台可站，含 10 连币砖(80) 与单币砖(84)
  row(76, 5, 'BBBBBBBBB');
  brickWithCoins(80, 5, 10);
  brickWithCoins(84, 5, 1);
  // 坑 2（86-89）前不留悬空砖，跑跳路径干净

  // 坑 2 之后：B ? B ?（91..94，行 9；均为金币）
  q(91, 9, 'coin'); set(92, 9, 'B'); q(93, 9, 'coin'); set(94, 9, 'B');

  // 水管 2 / 3 / 2 级 + 两串各 5 枚悬空场景金币（行 8，走跳可吃）
  pipe(100, 2);
  pipe(109, 3);
  pipe(117, 2);
  for (let i = 0; i < 5; i++) set(106 + i, 8, 'C');
  for (let i = 0; i < 5; i++) set(112 + i, 8, 'C');

  // 中段砖块群：B ? B B（121..124，行 9）
  set(121, 9, 'B'); q(122, 9, 'coin'); set(123, 9, 'B'); set(124, 9, 'B');
  // 高层砖带 126..130（行 5）+ 下方支撑砖 126/128/130（行 9）；128,5 = 10 连币砖
  row(126, 5, 'BBBBB');
  brickWithCoins(128, 5, 10);
  row(126, 9, 'B.B.B');
  // 第二个武器胶囊（地面起跳可顶）
  q(133, 9, 'weapon');

  // 4 级上升 + 4 级下降 对称阶梯（138..145，相邻高差 1，无陷阱缝）
  stairsUp(138, 4);
  stairsDown(142, 4);

  pipe(148, 2);

  // --- 第三段：坑 3 之后 ---
  // 8 级上升 + 8 级下降 金字塔（161..176）
  stairsUp(161, 8);
  stairsDown(169, 8);

  // 旗杆前最后一段 8 级阶梯（181..188）
  stairsUp(181, 8);

  // 旗杆（198 列）：顶球在第 3 行，杆 4..11 行，基座 H 在第 12 行（地面行 13/14 为 X）
  const poleCol = 198;
  set(poleCol, 3, 'T');
  for (let y = 4; y <= 11; y++) set(poleCol, y, '|');
  set(poleCol, 12, 'H');

  // 城堡：203..208 列；墙体 K 行 8..12，门 D 在地面层（行 12，205/206 列）
  const castleCol = 203;
  for (let x = castleCol; x < castleCol + 6; x++) {
    for (let y = GROUND_ROW - 5; y < GROUND_ROW; y++) {
      if (y === GROUND_ROW - 1 && (x === castleCol + 2 || x === castleCol + 3)) { set(x, y, 'D'); continue; }
      set(x, y, 'K');
    }
  }
  // 城垛（行 7 隔列）
  for (let x = castleCol; x < castleCol + 6; x++) if ((x - castleCol) % 2 === 0) set(x, GROUND_ROW - 6, 'K');
  // 中央塔楼（205/206 列，行 4..6）
  for (let y = GROUND_ROW - 8; y <= GROUND_ROW - 7; y++) { set(castleCol + 2, y, 'K'); set(castleCol + 3, y, 'K'); }
  set(castleCol + 2, GROUND_ROW - 9, 'K');

  // --- 敌人/物体刷新表（按镜头右缘触发；triggerX 使出生点在镜头右缘前方 0..240px 内） ---
  const spawns: SpawnDef[] = [];
  const S = (type: SpawnType, tx: number, ty: number, triggerX: number, dir: -1 | 1 = -1) =>
    spawns.push({ type, tx, ty, triggerX, dir });

  // 玛丽系（可踩）：goomba × 15、koopa × 3
  S('goomba', 24, GROUND_ROW, 14 * TILE);    // 教学：第一只蘑菇怪（e2e 依赖）
  S('goomba', 41, GROUND_ROW, 33 * TILE);
  S('goomba', 42, GROUND_ROW, 33 * TILE);
  S('goomba', 52, GROUND_ROW, 43 * TILE);
  S('goomba', 53, GROUND_ROW, 43 * TILE);
  S('koopa', 63, GROUND_ROW, 52 * TILE);
  S('goomba', 80, GROUND_ROW, 76 * TILE);    // 坑 1 后、砖台下方
  S('goomba', 81, GROUND_ROW, 76 * TILE);
  S('koopa', 97, GROUND_ROW, 92 * TILE);     // 坑 2 后
  S('goomba', 104, GROUND_ROW, 96 * TILE);
  S('goomba', 105, GROUND_ROW, 96 * TILE);
  S('koopa', 121, GROUND_ROW, 112 * TILE);
  S('goomba', 131, GROUND_ROW, 122 * TILE);  // 131/132 在砖块群右侧
  S('goomba', 132, GROUND_ROW, 122 * TILE);
  S('goomba', 146, GROUND_ROW, 140 * TILE);  // 下降阶梯与 148 水管之间
  S('goomba', 147, GROUND_ROW, 140 * TILE);
  S('goomba', 159, GROUND_ROW, 159 * TILE);  // 坑 3 后（晚触发，避免自己走进坑）
  S('goomba', 160, GROUND_ROW, 159 * TILE);

  // 魂斗罗系（不可踩）：soldier × 4、turret × 2、pod × 2
  S('soldier', 34, GROUND_ROW, 24 * TILE);   // 教学段唯一跑步兵（第一根水管后；e2e 依赖）
  S('turret', 44, GROUND_ROW, 30 * TILE);    // 教学段唯一炮台（地面，平射可打）
  S('soldier', 83, GROUND_ROW, 76 * TILE);   // 坑 1 后的冲刺兵（与 goomba 80/81 同波）
  S('soldier', 113, GROUND_ROW, 104 * TILE); // 109/117 水管口袋里的伏兵
  S('pod', 122, 6, 110 * TILE);              // 飞行舱 1（掉武器），122 列上空
  S('turret', 136, GROUND_ROW, 130 * TILE);  // 阶梯前的炮台
  S('pod', 150, 8, 144 * TILE);              // 飞行舱 2（掉武器），150 列上空
  S('soldier', 179, GROUND_ROW, 170 * TILE); // 金字塔后、最后阶梯前的守卫

  // 检查点（世界 x）：坑 1 后 / 坑 2 后 / 坑 3 后（均在平地、头顶 2 格以上净空）
  const checkpoints = [72 * TILE + 8, 96 * TILE + 8, 158 * TILE + 8];

  return {
    width: W, height: H, tiles, qMeta, brickCoins, spawns, checkpoints,
    poleCol, castleCol, time: 400,
  };
}

/** 初始出生点（世界坐标：脚底中心） */
export const START_X = 3 * TILE + 8;
export const START_Y = GROUND_ROW * TILE;
