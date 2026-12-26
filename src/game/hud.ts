// 顶栏 HUD：命数 / 世界 / 时间 / 分数 / 金币 / 武器 / 检查点 / 无敌星。
// 16px 高的 NES 风格黑色顶栏，使用内置 6×7 点阵字体（Renderer.text）。
//
// 版式（行 y 以 7px 字高计算，全部落在 0..15 的顶栏内，不侵入 y>=16 的场景）：
//   row 0..6   ：Line 1 —— MARY 3 | WORLD 1-1 | TIME 400
//   row 7      ：间隙
//   row 8..14  ：Line 2 —— SCORE 000000 | [coin] x00 | WPN RIFLE | [flags] | *
//   row 15     ：1px 深灰分界线
// 所有文本右边界 <= 250（< 252）。

import type { Renderer } from '../engine/renderer.ts';
import type { Atlas } from '../engine/assets.ts';
import { SCREEN_W, HUD_H } from './constants.ts';
import { FONT } from '../engine/renderer.ts';

export interface HudState {
  lives: number;
  score: number;
  coins: number;
  world: string;
  time: number;
  weapon: string;
  /** 当前检查点序号（0 = 无） */
  checkpoint: number;
  star: boolean;
}

// ---- 颜色 ----
const C_BG = '#000000';
const C_SEP = '#3c3c3c';
const C_WHITE = '#fcfcfc';
const C_RED = '#e8402a';
const C_YELLOW = '#f8d030';
const C_GRAY = '#bcbcbc';
const C_DIM = '#3c3c3c';

// ---- 版式常量 ----
const ROW1_Y = 0;      // Line 1 顶部（7 行：0..6）
const ROW2_Y = 8;      // Line 2 顶部（7 行：8..14）
const SEP_Y = HUD_H - 1; // 15
const LEFT_X = 6;
const RIGHT_EDGE = 250; // 右对齐基准（<= 252）
const COIN_ICON_X = 88;

/** 取非负整数，非有限值按 0 处理 */
function num(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
}

/** 左侧补零；超过宽度时截断低位（如分数最多 6 位） */
function pad(n: number, w: number): string {
  const s = String(num(n));
  return s.length >= w ? s.slice(s.length - w) : s.padStart(w, '0');
}

/** 按可用像素宽度截断字符串（6px/字符，空格 4px） */
function fit(str: string, maxPx: number): string {
  let w = 0;
  let out = '';
  for (const ch of str) {
    const cw = FONT.advance(ch);
    if (w + cw > maxPx) break;
    out += ch;
    w += cw;
  }
  return out;
}

/** 小旗标记：pole + 三角旗，总高 6px，落在 [y+1, y+6] */
function drawFlagMarker(r: Renderer, fx: number, y: number, lit: boolean): void {
  const pole = lit ? C_WHITE : C_DIM;
  const cloth = lit ? C_YELLOW : C_DIM;
  r.fillRect(fx + 1, y + 1, 1, 5, pole);       // 旗杆（5px）
  r.fillRect(fx + 2, y + 1, 4, 1, cloth);      // 三角旗 4 行
  r.fillRect(fx + 2, y + 2, 4, 1, cloth);
  r.fillRect(fx + 2, y + 3, 3, 1, cloth);
  r.fillRect(fx + 2, y + 4, 2, 1, cloth);
  r.fillRect(fx, y + 6, 4, 1, pole);           // 底座
}

/** 金币图标（atlas['hud/coin']；缺失时退化为一枚 5×7 的黄色小圆片） */
function drawCoinIcon(r: Renderer, atlas: Atlas | undefined, x: number, y: number): void {
  const f = atlas ? atlas['hud/coin'] : undefined;
  if (f) {
    r.drawFrame(f.img, 0, 0, f.w || 8, f.h || 8, x, y, {});
    return;
  }
  // 兜底：无图集帧时手绘金币
  r.fillRect(x + 1, y + 1, 4, 6, C_YELLOW);
  r.fillRect(x + 2, y, 2, 8, C_YELLOW);
  r.fillRect(x + 2, y + 3, 1, 2, '#e09000');
}

export function drawHud(r: Renderer, s: HudState, atlas: Atlas): void {
  // 1) 顶栏底色 + 分界线
  r.fillRect(0, 0, SCREEN_W, HUD_H, C_BG);

  // 2) Line 1 — MARY <lives> / WORLD x-x / TIME nnn
  const lives = num(s.lives);
  const maryX = LEFT_X;
  r.text('MARY', maryX, ROW1_Y, C_WHITE);
  r.text(String(lives), maryX + FONT.width('MARY '), ROW1_Y, C_RED);

  const world = s.world || '1-1';
  const worldStr = fit(`WORLD ${world}`, 100);
  const worldX = Math.max(0, Math.round((SCREEN_W - FONT.width(worldStr)) / 2));
  r.text(worldStr, worldX, ROW1_Y, C_WHITE);

  const t = num(s.time);
  const timeStr = `TIME ${pad(t, 3)}`;
  // 右对齐到 RIGHT_EDGE（WORLD 居中，正常宽度下与其保持 >20px 间距）
  const timeX = RIGHT_EDGE - FONT.width(timeStr);
  r.text(timeStr, timeX, ROW1_Y, t <= 60 ? C_RED : C_WHITE);

  // 3) Line 2 — SCORE / coins / weapon / checkpoint flags / star
  r.text(`SCORE ${pad(s.score, 6)}`, LEFT_X, ROW2_Y, C_WHITE);

  // 金币图标 + 数量（与 SCORE 的 6 位分数保持间距）
  drawCoinIcon(r, atlas, COIN_ICON_X, ROW2_Y);
  const coinStr = fit(`x${pad(s.coins, 2)}`, 20);
  r.text(coinStr, COIN_ICON_X + 10, ROW2_Y, C_YELLOW);

  // 武器：前缀白色，名称按类型着色（RIFLE 灰色，其余黄色）；最多占到 x=200
  const wpnX = 136;
  r.text('WPN', wpnX, ROW2_Y, C_WHITE);
  const nameX = wpnX + FONT.width('WPN ');
  const rawName = String(s.weapon || 'RIFLE');
  const name = fit(rawName, 202 - nameX);
  const isRifle = rawName === 'RIFLE';
  r.text(name, nameX, ROW2_Y, isRifle ? C_GRAY : C_YELLOW);

  // 检查点小旗：固定 3 个槽位（关卡 3 个检查点），已到达的点亮
  const cp = Math.min(3, num(s.checkpoint));
  for (let i = 0; i < 3; i++) {
    drawFlagMarker(r, 204 + i * 7, ROW2_Y, i < cp);
  }

  // 无敌星标记（固定在右端，不与旗标重叠）
  if (s.star) r.text('*', 244, ROW2_Y, C_YELLOW);

  // 4) 底部分界线（最后画，保证是一条完整干净的 1px 线）
  r.fillRect(0, SEP_Y, SCREEN_W, 1, C_SEP);
}
