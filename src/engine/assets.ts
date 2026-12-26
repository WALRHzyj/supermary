// 程序化像素素材（占位 / 正式通用）：NES 风格调色板 + 手绘像素帧。
// 不依赖任何外部图片，零网络请求即可运行；后续换成 Aseprite 图集时只需实现同名帧的 Atlas。
// 所有帧均以「脚底中心」为锚点：anchor = { ax, ay }，绘制时 dx = x - ax, dy = y - ay。

export const PAL: Record<string, string> = {
  k: '#000000', d: '#3c3c3c', m: '#bcbcbc', w: '#fcfcfc',
  r: '#d82800', R: '#881400', o: '#fc7460', s: '#fcbcb0',
  b: '#a44200', B: '#503000', y: '#f8d030', Y: '#e09000',
  g: '#00a800', G: '#005800', l: '#58d854',
  c: '#3cbcfc', C: '#0058f8', n: '#0000a8',
  e: '#5c94fc', f: '#f87800', p: '#a800a8', t: '#00b8b8',
};

export const SKY_COLOR = '#5c94fc';

export interface Frame {
  name: string;
  w: number;
  h: number;
  /** 锚点：以 (ax, ay) 落到实体坐标 (x, y)。默认脚底中心 */
  ax: number;
  ay: number;
  /** 像素行（调试/测试用），DOM 下用它生成 canvas */
  rows?: string[];
  /** DOM 下生成的离屏画布（Node 无 DOM 时为 null） */
  img?: any;
}

export type Atlas = Record<string, Frame>;

/** 把字符画转成 Frame；行数不足时按 valign 对齐 */
function art(name: string, w: number, h: number, rows: string[], opts: {
  ax?: number; ay?: number; valign?: 'top' | 'bottom';
} = {}): Frame {
  const valign = opts.valign ?? 'bottom';
  const out: string[] = [];
  const pad = Array.from({ length: Math.max(0, h - rows.length) }, () => '.'.repeat(w));
  const src = rows.map(r => (r + '.'.repeat(w)).slice(0, w));
  if (valign === 'bottom') out.push(...pad, ...src); else out.push(...src, ...pad);
  return {
    name, w, h, rows: out,
    ax: opts.ax ?? Math.floor(w / 2),
    ay: opts.ay ?? h,
  };
}

/** 镜像一行字符画（生成朝左帧用不到，渲染时 flipX 即可） */
function frameFromPixels(name: string, w: number, h: number, px: string[][], ax: number, ay: number): Frame {
  return { name, w, h, ax, ay, rows: px.map(r => r.join('')) };
}

/** 生成纯色图案瓦片（16×16） */
function tile(name: string, fn: (x: number, y: number) => string): Frame {
  const px: string[][] = [];
  for (let y = 0; y < 16; y++) {
    const row: string[] = [];
    for (let x = 0; x < 16; x++) row.push(fn(x, y));
    px.push(row);
  }
  return frameFromPixels(name, 16, 16, px, 0, 0);
}

function buildFrames(): Record<string, Frame> {
  const F: Record<string, Frame> = {};
  const add = (f: Frame) => { F[f.name] = f; return f; };

  // ============ 主角：原创突击兵（红外套/蓝背心/棕靴），16×24 ============
  // 脚底在最后一行
  add(art('player/idle', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...bb..bb.......',
    '..bbb..bbb......',
    '..bbb..bbb......',
  ]));

  // 跑步 3 帧（腿交替）
  add(art('player/run_0', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '..CC...CC.......',
    '.CC.....CC......',
    '.CC.....CC......',
    '.bb......BB.....',
    'bbb......bbb....',
    'bbb.......bb....',
  ]));
  add(art('player/run_1', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '...sCCCCCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '....CCCC........',
    '....CCCC........',
    '....CCCC........',
    '...bbbbb........',
    '...bbbbb........',
    '...bbbbb........',
  ]));
  add(art('player/run_2', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '...CC..CC.......',
    '...CC...CC......',
    '...CC....CC.....',
    '..bb.....BB.....',
    '..bbb....bbb....',
    '..bbb....bb.....',
  ]));

  // 跳跃（收腿）
  add(art('player/jump', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '..snCCCCCn......',
    '..sCCCCCnCs.....',
    '...CCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '...CC.CCC.......',
    '..CCC..CC.......',
    '..bb....CC......',
    '..bbb...bbb.....',
    '..bbb...bbb.....',
    '................',
    '................',
  ]));

  // 卧倒（16×12，横向拉长）
  add(art('player/prone', 16, 10, [
    '.............rr.',
    '............rrrr',
    '...nnnnnnnrrsss.',
    '..CCCCCCCCsnss..',
    '.CCCCCCCCCCnn...',
    '.CCCCCCCCCCC....',
    '..bbbbbbbCC.....',
    '..bbbbbb..CC....',
    '..................',
    '..................',
  ], { ax: 8, ay: 10 }));

  // 瞄准上方（举枪）
  add(art('player/aim_up', 16, 24, [
    '....rrrrrr..y...',
    '...rrrrrrrr.y...',
    '..rrrrrrrrrry...',
    '...sssssss..y...',
    '...sksssks.sy...',
    '...sssssssss....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...bb..bb.......',
    '..bbb..bbb......',
    '..bbb..bbb......',
  ]));
  // 瞄准斜上方
  add(art('player/aim_diag_up', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr..y.',
    '...sssssss...yy.',
    '...sksssks..y...',
    '...ssssssssy....',
    '....ssssssy.....',
    '...nCCCCCns.....',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCC.......',
    '...nnnnnn.......',
    '...CCCCCC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...bb..bb.......',
    '..bbb..bbb......',
    '..bbb..bbb......',
  ]));
  // 开火（站立平射，枪口火光）
  add(art('player/fire_stand', 16, 24, [
    '....rrrrrr......',
    '...rrrrrrrr.....',
    '..rrrrrrrrrr....',
    '...sssssss......',
    '...sksssks......',
    '...ssssssss.....',
    '....ssssss......',
    '...nCCCCCn......',
    '..sCCCCCnCs.....',
    '..sCCCCnCCs.....',
    '...CCCCCCsy.....',
    '...nnnnnn.y.....',
    '...CCCCCCsyyy...',
    '...CC..CC.......',
    '...CC..CC.......',
    '...CC..CC.......',
    '...bb..bb.......',
    '..bbb..bbb......',
    '..bbb..bbb......',
  ]));
  // 卧倒开火（带枪口火光）
  add(art('player/prone_fire', 16, 10, [
    '.............rr.',
    '............rrrr',
    '...nnnnnnnrrsss.',
    '..CCCCCCCCsnss..',
    '.CCCCCCCCCCnn...',
    '.CCCCCCCCCCsyyy.',
    '..bbbbbbbCC.....',
    '..bbbbbb..CC....',
  ], { ax: 8, ay: 10 }));
  // 阵亡（仰面）
  add(art('player/dead', 16, 24, [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '...rr...rr......',
    '..rssssssr......',
    '..sskskss.......',
    '...sssss........',
    '..nCCCCCCn......',
    '.sCCCCCCCCs.....',
    '..nnnnnnnn......',
    '...CCCCCC.......',
    '..CC....CC......',
    '..CC....CC......',
    '..bb....bb......',
    '..bb....bb......',
    '................',
  ]));

  // 重装（蘑菇护甲变大：16×32，带头盔）
  add(art('player/big_idle', 16, 32, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '...rrrrrrrrrr...',
    '...nCCCCCCCCn...',
    '...nsssssssn....',
    '...nsksssksn....',
    '...nsssssssn....',
    '....ssssss......',
    '...nCCCCCCn.....',
    '..sCCCCnCCs.....',
    '..sCCCnCCCs.....',
    '...CCCCCCC......',
    '...nnnnnnn......',
    '...CCCCCCC......',
    '...CCCCCCC......',
    '...CC...CC......',
    '...CC...CC......',
    '...CC...CC......',
    '...CC...CC......',
    '...CC...CC......',
    '...CC...CC......',
    '...CC...CC......',
    '...bb...bb......',
    '..bbb...bbb.....',
    '..bbb...bbb.....',
    '..bbb...bbb.....',
    '................',
    '................',
  ]));
  add(art('player/big_run_0', 16, 32, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '...rrrrrrrrrr...',
    '...nCCCCCCCCn...',
    '...nsssssssn....',
    '...nsksssksn....',
    '...nsssssssn....',
    '....ssssss......',
    '...nCCCCCCn.....',
    '..sCCCCnCCs.....',
    '..sCCCnCCCs.....',
    '...CCCCCCC......',
    '...nnnnnnn......',
    '...CCCCCCC......',
    '...CCCCCCC......',
    '..CC...CC.......',
    '.CC.....CC......',
    '.CC.....CC......',
    '.CC.....CC......',
    '.CC.....CC......',
    '.bb......BB.....',
    'bbb......bbb....',
    'bbb......bb.....',
    '................',
  ]));
  add(art('player/big_run_1', 16, 32, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '...rrrrrrrrrr...',
    '...nCCCCCCCCn...',
    '...nsssssssn....',
    '...nsksssksn....',
    '...nsssssssn....',
    '....ssssss......',
    '...nCCCCCCn.....',
    '..sCCCCnCCs.....',
    '...sCCCnCCCs....',
    '...CCCCCCC......',
    '...nnnnnnn......',
    '...CCCCCCC......',
    '...CCCCCCC......',
    '....CCCCC.......',
    '....CCCCC.......',
    '....CCCCC.......',
    '....CCCCC.......',
    '....CCCCC.......',
    '...bbbbbb.......',
    '...bbbbbb.......',
    '...bbbbbb.......',
    '................',
  ]));
  add(art('player/big_run_2', 16, 32, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '...rrrrrrrrrr...',
    '...nCCCCCCCCn...',
    '...nsssssssn....',
    '...nsksssksn....',
    '...nsssssssn....',
    '....ssssss......',
    '...nCCCCCCn.....',
    '..sCCCCnCCs.....',
    '..sCCCnCCCs.....',
    '...CCCCCCC......',
    '...nnnnnnn......',
    '...CCCCCCC......',
    '...CCCCCCC......',
    '...CC..CC.......',
    '...CC...CC......',
    '...CC....CC.....',
    '...CC....CC.....',
    '..bb.....BB.....',
    '..bbb....bbb....',
    '..bbb....bb.....',
    '................',
  ]));
  add(art('player/big_jump', 16, 32, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '...rrrrrrrrrr...',
    '...nCCCCCCCCn...',
    '...nsssssssn....',
    '...nsksssksn....',
    '...nsssssssn....',
    '....ssssss......',
    '..snCCCCCCn.....',
    '..sCCCCnCCs.....',
    '...CCCCnCCs.....',
    '...CCCCCCC......',
    '...nnnnnnn......',
    '...CCCCCCC......',
    '...CCCCCCC......',
    '..CCC..CC.......',
    '..CC...CCC......',
    '.bb.....CC......',
    '.bbb....bbb.....',
    '.bbb....bbb.....',
    '................',
  ]));

  // ============ 敌人：玛丽系 ============
  // 蘑菇怪 Goomba 16×16（可踩）
  add(art('enemy/goomba_walk_0', 16, 16, [
    '................',
    '....bbbbbbbb....',
    '..bbbbbbbbbbbb..',
    '.bbbbbbbbbbbbbb.',
    '.bbwwbbbbwwbbbb.',
    'bbbwkwbbwkwbbbb.',
    'bbbwwkbbwwkbbbb.',
    'bbbbbbbbbbbbbbbb',
    'bbbbbbbbbbbbbbbb',
    '.bbbbbbbbbbbbbb.',
    '..bbbbbbbbbbbb..',
    '...bksssssskb...',
    '..kkkksssskkkk..',
    '.kkkkk....kkkkk.',
    '.kkkkk....kkkkk.',
    '................',
  ]));
  add(art('enemy/goomba_walk_1', 16, 16, [
    '................',
    '....bbbbbbbb....',
    '..bbbbbbbbbbbb..',
    '.bbbbbbbbbbbbbb.',
    '.bbwwbbbbwwbbbb.',
    'bbbwkwbbwkwbbbb.',
    'bbbwwkbbwwkbbbb.',
    'bbbbbbbbbbbbbbbb',
    'bbbbbbbbbbbbbbbb',
    '.bbbbbbbbbbbbbb.',
    '..bbbbbbbbbbbb..',
    '...bksssssskb...',
    '...kkksssskkk...',
    '..kkkkk..kkkkk..',
    '..kkkk....kkkk..',
    '................',
  ]));
  add(art('enemy/goomba_flat', 16, 16, [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '....bbbbbbbb....',
    '..bbbbbbbbbbbb..',
    '.bbwkwbbwkwbbbb.',
    '.bbbbbbbbbbbbbb.',
    '..kkkkkkkkkkkk..',
    '................',
  ]));
  // 乌龟 Koopa 16×24（可踩→变壳）
  add(art('enemy/koopa_walk_0', 16, 24, [
    '.........gggg...',
    '........gggggg..',
    '.......gggwkwg..',
    '.......gggwwgg..',
    '......ygggggg...',
    '.......sssss....',
    '....gggggggg....',
    '...gGGgGGgGGg...',
    '..ggGGggGGggGg..',
    '..gGGgGGGGgGGg..',
    '..gGGgGGGGgGGg..',
    '..ggGGggGGggGg..',
    '...gGGgGGgGGg...',
    '....gggggggg....',
    '...yyyyyyyyyy...',
    '....ss....ss....',
    '....ss....ss....',
    '...yyy....yyy...',
    '...yyy....yyy...',
    '................',
  ]));
  add(art('enemy/koopa_walk_1', 16, 24, [
    '.........gggg...',
    '........gggggg..',
    '.......gggwkwg..',
    '.......gggwwgg..',
    '......ygggggg...',
    '.......sssss....',
    '....gggggggg....',
    '...gGGgGGgGGg...',
    '..ggGGggGGggGg..',
    '..gGGgGGGGgGGg..',
    '..gGGgGGGGgGGg..',
    '..ggGGggGGggGg..',
    '...gGGgGGgGGg...',
    '....gggggggg....',
    '...yyyyyyyyyy...',
    '...ss......ss...',
    '...ss......ss...',
    '..yyy......yyy..',
    '..yyy......yyy..',
    '................',
  ]));
  add(art('enemy/koopa_shell', 16, 16, [
    '................',
    '................',
    '................',
    '.....gggggg.....',
    '...ggGGggGGgg...',
    '..gGGgGGGGgGGg..',
    '.gGGgGGggGGgGGg.',
    '.gGgGGgGGgGGgGg.',
    '.gGgGGgGGgGGgGg.',
    '.gGGgGGggGGgGGg.',
    '..gGGgGGGGgGGg..',
    '...ggGGggGGgg...',
    '....yyyyyyyy....',
    '...yyyyyyyyyy...',
    '................',
  ]));

  // ============ 敌人：魂斗罗系（不可踩，必须打） ============
  // 跑步兵 16×24：红衣敌兵
  add(art('enemy/soldier_run_0', 16, 24, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '....rrsssss.....',
    '....rrsksks.....',
    '....rrsssss.....',
    '.....sssss......',
    '...nYYYYYYn.....',
    '..sYYYrYYYYs....',
    '..sYYYYYYYYs....',
    '...YYYYYYY......',
    '...RRRRRRR......',
    '...YYYYYYY......',
    '...YY...YY......',
    '..YY.....YY.....',
    '..YY.....YY.....',
    '..BB.....BB.....',
    '.BBB.....BBB....',
    '.BBB.....BBB....',
    '................',
  ]));
  add(art('enemy/soldier_run_1', 16, 24, [
    '.....rrrrrr.....',
    '....rrrrrrrr....',
    '....rrsssss.....',
    '....rrsksks.....',
    '....rrsssss.....',
    '.....sssss......',
    '...nYYYYYYn.....',
    '..sYYYrYYYYs....',
    '...YYYYYYY......',
    '...RRRRRRR......',
    '...YYYYYYY......',
    '....YYYYY.......',
    '....YYYYY.......',
    '....YY.YY.......',
    '...BBB.BBB......',
    '...BBB.BBB......',
    '................',
  ]));
  // 炮台 Turret 16×16
  add(art('enemy/turret', 16, 16, [
    '................',
    '.....dddddd.....',
    '....dmmmmmmd....',
    '...dmmddddmmd...',
    '...dmdrrrrdmd...',
    '...dmdrwwrdmd...',
    '...dmdrrrrdmd...',
    '...dmmddddmmd...',
    '....dmmmmmmd....',
    '...dddddddddd...',
    '..dmmmmmmmmmmd..',
    '..dmdmdmdmdmmd..',
    '..dmmmmmmmmmmd..',
    '...dddddddddd...',
    '................',
    '................',
  ]));
  add(art('enemy/turret_fire', 16, 16, [
    '......yy........',
    '.....dyyd.......',
    '....dmmmmmmd....',
    '...dmmddddmmd...',
    '...dmdrrrrdmd...',
    '...dmdrwwrdmd...',
    '...dmdrrrrdmd...',
    '...dmmddddmmd...',
    '....dmmmmmmd....',
    '...dddddddddd...',
    '..dmmmmmmmmmmd..',
    '..dmdmdmdmdmmd..',
    '..dmmmmmmmmmmd..',
    '...dddddddddd...',
    '................',
    '................',
  ]));
  // 飞行舱（掉武器）
  add(art('enemy/pod', 16, 16, [
    '................',
    '......mmmm......',
    '.....mYYYYm.....',
    '....mYYrrYYm....',
    '...mYYrwwrYYm...',
    '..mYYYrwwrYYYm..',
    '..mYYYYrrYYYYm..',
    '..mYYYYYYYYYYm..',
    '..mYYYYYYYYYYm..',
    '...mYYYYYYYYm...',
    '....mmmmmmmm....',
    '.....m....m.....',
    '....yy....yy....',
    '.....y....y.....',
    '................',
    '................',
  ]));

  // ============ 道具 ============
  add(art('item/mushroom', 16, 16, [
    '................',
    '....rrrrrrrr....',
    '..rrwwwwrrrrrr..',
    '.rrwwwwwwrrwwrr.',
    '.rwwwrrwwrwwwwr.',
    'rrwwrrrrwrwwwrrr',
    'rrwwrrrrwrwwwrrr',
    'rrrwwrrwwrwwwrrr',
    'rrrrwwwwrrrrrrrr',
    '.rrrrrrrrrrrrrr.',
    '...ssssssssss...',
    '...skssssssks...',
    '...skssssssks...',
    '...ssssssssss...',
    '...ssssssssss...',
    '................',
  ]));
  add(art('item/flower', 16, 16, [
    '................',
    '.....ffffff.....',
    '....fyyyyyyf....',
    '...ffyYYYYyff...',
    '...fyYwwwYyff...',
    '...fyYwkwYyff...',
    '...ffyYYYYyff...',
    '....fyyyyyyf....',
    '.....ffffff.....',
    '.......gg.......',
    '......gggg......',
    '.....gggggg.....',
    '....gggggggg....',
    '................',
    '................',
    '................',
  ]));
  add(art('item/star', 16, 16, [
    '................',
    '.......yy.......',
    '......yyyy......',
    '......yyyy......',
    'yyyyyyyyyyyyyyyy',
    '.yyyyyyyyyyyyyy.',
    '..yyyykyykyyyy..',
    '...yyykyykyyy...',
    '....yyyyyyyy....',
    '...yyyyyyyyyy...',
    '...yyyy..yyyy...',
    '..yyy......yyy..',
    '..yy........yy..',
    '................',
    '................',
    '................',
  ]));
  add(art('item/weapon_capsule', 16, 16, [
    '................',
    '................',
    '...mmmmmmmmmm...',
    '..mYYYYYYYYYYm..',
    '..mYYrwwwwrYYm..',
    '..mYYrwkkwrYYm..',
    '..mYYrwwwwrYYm..',
    '..mYYYYYYYYYYm..',
    '...mmmmmmmmmm...',
    '....rr....rr....',
    '.....r....r.....',
    '....yy....yy....',
    '................',
    '................',
    '................',
    '................',
  ]));
  add(art('item/oneup', 16, 16, [
    '................',
    '....gggggggg....',
    '..ggwwwwgggggg..',
    '.ggwwwwwwggwwgg.',
    '.gwwwggwwgwwwwg.',
    'ggwwggggwgwwwggg',
    'ggwwggggwgwwwggg',
    'gggwwggwwgwwwggg',
    'ggggwwwwgggggggg',
    '.gggggggggggggg.',
    '...ssssssssss...',
    '...skssssssks...',
    '...skssssssks...',
    '...ssssssssss...',
    '...ssssssssss...',
    '................',
  ]));
  // 旋转金币 4 帧（16×16，居中）
  const coinFrames: string[][] = [
    [
      '................',
      '.....YYYYYY.....',
      '....YYyyyyYY....',
      '...YYyyYYyyYY...',
      '...YyyYYYYyyY...',
      '...YyyYwwYyyY...',
      '...YyyYwwYyyY...',
      '...YyyYwwYyyY...',
      '...YyyYwwYyyY...',
      '...YyyYYYYyyY...',
      '...YYyyYYyyYY...',
      '....YYyyyyYY....',
      '.....YYYYYY.....',
      '................',
      '................',
      '................',
    ],
    [
      '................',
      '.......YY.......',
      '......YyyY......',
      '......YyyY......',
      '......YyyY......',
      '......YywY......',
      '......YywY......',
      '......YywY......',
      '......YywY......',
      '......YyyY......',
      '......YyyY......',
      '......YyyY......',
      '.......YY.......',
      '................',
      '................',
      '................',
    ],
    [
      '................',
      '.......YY.......',
      '.......yy.......',
      '.......yy.......',
      '.......yy.......',
      '.......yw.......',
      '.......yw.......',
      '.......yw.......',
      '.......yw.......',
      '.......yy.......',
      '.......yy.......',
      '.......yy.......',
      '.......YY.......',
      '................',
      '................',
      '................',
    ],
    [
      '................',
      '.......YY.......',
      '......YyyY......',
      '......YyyY......',
      '......YyyY......',
      '......YywY......',
      '......YywY......',
      '......YywY......',
      '......YywY......',
      '......YyyY......',
      '......YyyY......',
      '......YyyY......',
      '.......YY.......',
      '................',
      '................',
      '................',
    ],
  ];
  coinFrames.forEach((rows, i) => add(art(`item/coin_${i}`, 16, 16, rows, { ax: 8, ay: 8 })));
  // HUD 小金币
  add(art('hud/coin', 8, 8, [
    '..YYYY..',
    '.YywyyY.',
    '.YywyyY.',
    '.YywyyY.',
    '.YywyyY.',
    '.YywyyY.',
    '.YywyyY.',
    '..YYYY..',
  ], { ax: 0, ay: 0 }));

  // ============ 子弹 / 特效 ============
  add(art('bullet/normal', 8, 8, [
    '........',
    '........',
    '..wwww..',
    '.wyyyyw.',
    '.wyyyyw.',
    '..wwww..',
    '........',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('bullet/flame', 8, 8, [
    '........',
    '..ff....',
    '.fyyf...',
    '.fyyyf..',
    '.fyyyf..',
    '.fyyf...',
    '..ff....',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('bullet/laser', 8, 8, [
    '........',
    '........',
    '........',
    'wwwwwwww',
    'cccccccc',
    '........',
    '........',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('bullet/spread', 8, 8, [
    '........',
    '..ww....',
    '.wyyw...',
    '..wrrw..',
    '..wrrw..',
    '.wyyw...',
    '..ww....',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('bullet/enemy', 8, 8, [
    '........',
    '........',
    '..oo....',
    '.orrr...',
    '.orrr...',
    '..oo....',
    '........',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('bullet/enemy_big', 8, 8, [
    '........',
    '.ryyr...',
    'rywwyr..',
    'rywwyr..',
    'rywwyr..',
    '.ryyr...',
    '........',
    '........',
  ], { ax: 4, ay: 4 }));
  add(art('fx/boom_0', 16, 16, [
    '................',
    '......yyyy......',
    '.....yywwyy.....',
    '....yywffwyy....',
    '...yywffffwyy...',
    '..yywffrrffwyy..',
    '..ywffrrrrffwy..',
    '..ywffrrrrffwy..',
    '..yywffrrffwyy..',
    '...yywffffwyy...',
    '....yywffwyy....',
    '.....yywwyy.....',
    '......yyyy......',
    '................',
  ], { ax: 8, ay: 8 }));
  add(art('fx/boom_1', 16, 16, [
    '................',
    '...y......y.....',
    '....y.yy.y......',
    '.....yffy....y..',
    '....yfrrfy.....',
    '..yyfrrwwrfyy...',
    '..yfrwwwwrrfy...',
    '..yfrwwwwrrfy...',
    '...yfrwwrrfy....',
    '....yfrrfy....y.',
    '.....yffy..y....',
    '....y.yy.y......',
    '...y......y.....',
    '................',
  ], { ax: 8, ay: 8 }));
  add(art('fx/boom_2', 16, 16, [
    '................',
    '................',
    '..y..........y..',
    '................',
    '......f..f......',
    '....f..rr..f....',
    '.......rr.......',
    '....f.r..r.f....',
    '.......rr.......',
    '....f..rr..f....',
    '......f..f......',
    '................',
    '..y..........y..',
    '................',
  ], { ax: 8, ay: 8 }));
  add(art('fx/spark', 8, 8, [
    '...y....',
    '...y....',
    '..yyy...',
    'yyywyyy.',
    '..yyy...',
    '...y....',
    '...y....',
    '........',
  ], { ax: 4, ay: 4 }));
  // 碎砖块 8×8
  add(art('fx/debris', 8, 8, [
    '.bbbbbb.',
    'bbBbbbbb',
    'bbbbbbBb',
    'bbbbbbbb',
    'bBbbbbbb',
    'bbbbBbbb',
    'bbbbbbbb',
    '.bbbbbb.',
  ], { ax: 4, ay: 4 }));

  // ============ 瓦片（16×16） ============
  add(tile('tile/ground', (x, y) => {
    // 棕砖：两行错缝
    if (y < 2 || y === 8 || y === 9) return 'B';
    if (y >= 14) return 'B';
    const xo = (y < 8) ? 0 : 8;
    const bx = (x + xo) % 16;
    if (bx === 0) return 'B';
    if (y === 2 || y === 10) return 'b';
    if (y === 3 || y === 11) return y < 12 ? 'b' : 'b';
    return 'b';
  }));
  add(tile('tile/brick', (x, y) => {
    if (y === 0 || y === 4 || y === 8 || y === 12) return 'B';
    if (y === 15) return 'B';
    const xo = (Math.floor(y / 4) % 2) ? 0 : 8;
    if ((x + xo) % 16 === 0) return 'B';
    if (y === 1 || y === 5 || y === 9 || y === 13) return 'b';
    return 'b';
  }));
  // 问号块 3 帧（闪烁）+ 已用块
  const qGlyph = [
    '..yyyy..',
    '.yy..yy.',
    '.yy..yy.',
    '....yy..',
    '...yy...',
    '...yy...',
    '........',
    '...yy...',
  ];
  for (let f = 0; f < 3; f++) {
    const base = ['Y', 'f', 'y'][f];
    add(tile(`tile/qblock_${f}`, (x, y) => {
      // 边框 + 四角铆钉
      const edge = x === 0 || y === 0 || x === 15 || y === 15;
      if (edge) return 'k';
      if (x === 1 || y === 1 || x === 14 || y === 14) return 'Y';
      if (x === 2 && y === 2) return 'k';
      if (x === 13 && y === 2) return 'k';
      if (x === 2 && y === 13) return 'k';
      if (x === 13 && y === 13) return 'k';
      if (x >= 4 && x < 12 && y >= 4 && y < 12) {
        const g = qGlyph[y - 4][x - 4];
        if (g === 'y') return 'w';
      }
      return base;
    }));
  }
  add(tile('tile/used', (x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return 'k';
    if (x === 1 || y === 1 || x === 14 || y === 14) return 'm';
    if (x === 2 && y === 2 || x === 13 && y === 2 || x === 2 && y === 13 || x === 13 && y === 13) return 'k';
    return 'b';
  }));
  add(tile('tile/hard', (x, y) => {
    // 灰色台阶石块
    if (x === 0 || y === 0 || x === 15 || y === 15) return 'd';
    if (x === 1 || y === 1) return 'w';
    if (x === 14 || y === 14) return 'd';
    if (x + y === 10 && x > 3 && x < 12) return 'd';
    return 'm';
  }));
  // 水管 4 块
  const pipeFn = (left: boolean, top: boolean) => (x: number, y: number) => {
    const lx = left ? x : 15 - x;
    if (top) {
      if (y < 2) return y === 0 ? 'G' : 'l';
      if (y === 2) return 'G';
      if (y > 13) return 'G';
      if (lx === 0) return 'G';
      if (lx === 1) return 'l';
      if (lx === 2) return 'g';
      if (lx === 3) return 'l';
      if (lx === 11 || lx === 12) return 'G';
      return 'g';
    } else {
      if (lx === 2) return 'G';
      if (lx === 3) return 'l';
      if (lx === 4) return 'g';
      if (lx === 5) return 'l';
      if (lx === 12 || lx === 13) return 'G';
      if (lx < 2 || lx > 13) return '.';
      return 'g';
    }
  };
  add(tile('tile/pipe_tl', pipeFn(true, true)));
  add(tile('tile/pipe_tr', pipeFn(false, true)));
  add(tile('tile/pipe_bl', pipeFn(true, false)));
  add(tile('tile/pipe_br', pipeFn(false, false)));
  // 旗杆 / 旗子
  add(tile('tile/pole', (x, y) => {
    if (x >= 7 && x <= 8) return x === 7 ? 'l' : 'g';
    return '.';
  }));
  add(tile('tile/pole_top', (x, y) => {
    if (Math.abs(x - 7.5) <= 2.2 && Math.abs(y - 5) <= 3.5) return 'g';
    if (x === 6 && y === 4) return 'l';
    if (x >= 7 && x <= 8 && y >= 8) return x === 7 ? 'l' : 'g';
    return '.';
  }));
  add(art('tile/flag', 16, 16, [
    '................',
    '........gggggggg',
    '......gggggggggg',
    '....gggggggggggg',
    '..gggggwwwwggggg',
    'ggggggwwwwwwgggg',
    'gggggwwwwwwwwggg',
    'ggggggwwwwwwgggg',
    '..ggggggwwgggggg',
    '....gggggggggggg',
    '......gggggggggg',
    '........gggggggg',
    '................',
    '................',
    '................',
    '................',
  ], { ax: 0, ay: 0 }));
  // 城堡砖
  add(tile('tile/castle_brick', (x, y) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return 'd';
    if (y % 8 === 4) return 'd';
    const xo = (Math.floor(y / 4) % 2) ? 0 : 8;
    if ((x + xo) % 16 === 0) return 'd';
    if (y % 8 === 1 || y % 8 === 5) return 'm';
    return 'b';
  }));
  // 城堡门
  add(tile('tile/castle_door', (x, y) => {
    const dx = x - 7.5, dy = y - 7;
    if (dx * dx / 30 + dy * dy / 70 < 1) return 'k';
    return '.';
  }));
  // 隐藏块（不可见但可撞）：用于测试/隐藏 1UP
  add(tile('tile/invisible', () => '.'));

  // 关卡背景装饰用到的程序化绘制在 bg.ts 中完成（山、云、灌木）

  return F;
}

/** 创建「素材集」：DOM 下把字符画渲染成离屏画布，Node 下只有元数据 */
export function createAtlas(): Atlas {
  const frames = buildFrames();
  if (typeof document !== 'undefined') {
    for (const f of Object.values(frames)) {
      if (!f.rows) continue;
      const c = document.createElement('canvas');
      c.width = f.w; c.height = f.h;
      const ctx = c.getContext('2d')!;
      for (let y = 0; y < f.h; y++) {
        const row = f.rows[y] || '';
        for (let x = 0; x < f.w; x++) {
          const ch = row[x];
          if (!ch || ch === '.') continue;
          const col = PAL[ch];
          if (!col) continue;
          ctx.fillStyle = col;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      f.img = c;
    }
  }
  return frames;
}

/** 帧名清单（供 audit 工具/测试校验） */
export function frameNames(atlas: Atlas): string[] {
  return Object.keys(atlas).sort();
}

// 必须存在的帧（引擎代码按名引用；改名会在此处被 audit-atlas 工具抓出）
export const REQUIRED_FRAMES: string[] = [
  'player/idle', 'player/run_0', 'player/run_1', 'player/run_2', 'player/jump',
  'player/prone', 'player/aim_up', 'player/aim_diag_up', 'player/fire_stand',
  'player/prone_fire', 'player/dead',
  'player/big_idle', 'player/big_run_0', 'player/big_run_1', 'player/big_run_2', 'player/big_jump',
  'enemy/goomba_walk_0', 'enemy/goomba_walk_1', 'enemy/goomba_flat',
  'enemy/koopa_walk_0', 'enemy/koopa_walk_1', 'enemy/koopa_shell',
  'enemy/soldier_run_0', 'enemy/soldier_run_1', 'enemy/turret', 'enemy/turret_fire', 'enemy/pod',
  'item/mushroom', 'item/flower', 'item/star', 'item/weapon_capsule', 'item/oneup',
  'item/coin_0', 'item/coin_1', 'item/coin_2', 'item/coin_3', 'hud/coin',
  'bullet/normal', 'bullet/flame', 'bullet/laser', 'bullet/spread', 'bullet/enemy', 'bullet/enemy_big',
  'fx/boom_0', 'fx/boom_1', 'fx/boom_2', 'fx/spark', 'fx/debris',
  'tile/ground', 'tile/brick', 'tile/qblock_0', 'tile/qblock_1', 'tile/qblock_2', 'tile/used',
  'tile/hard', 'tile/pipe_tl', 'tile/pipe_tr', 'tile/pipe_bl', 'tile/pipe_br',
  'tile/pole', 'tile/pole_top', 'tile/flag', 'tile/castle_brick', 'tile/castle_door', 'tile/invisible',
];
