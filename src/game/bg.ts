// 关卡背景：天空 / 云 / 山 / 灌木 / 草点装饰。纯程序化绘制（不依赖图集与实体）。
// 设计：
//   - 背景随世界坐标固定在关卡上（SMB1 风格：不随镜头视差滚动），所有元素按世界 x 取模平铺；
//   - 只画屏幕范围（[-64, SCREEN_W+64]）内的元素，全部用 fillRect，无逐像素循环；
//   - 纯函数：输出只取决于 cam.x（frame 保留给未来的极轻量动画，目前静态，保证确定性）；
//   - 山/灌木/草点贴 y=GROUND_Y(208) 地面线；背景画在瓦片之前，HUD 由 hud.ts 在最后覆盖顶部 16px。

import type { Renderer } from '../engine/renderer.ts';
import type { Camera } from '../engine/camera.ts';
import { SCREEN_W, SCREEN_H, GROUND_Y } from './constants.ts';
import { PAL, SKY_COLOR } from '../engine/assets.ts';

// ---- 平铺周期（世界 px） ----
const CLOUD_PERIOD = 128;
const HILL_PERIOD = 192;       // 大丘 48 宽 + 小丘 32 宽，其余留空
const BUSH_PERIOD = 160;

// 可见裁剪范围（左右各留 64px 余量）
const CULL_L = -64;
const CULL_R = SCREEN_W + 64;

function inView(sx: number, w: number): boolean {
  return sx + w >= CULL_L && sx <= CULL_R;
}

// ============ 天空 ============
function drawSky(r: Renderer): void {
  // NES 纯色天空：整屏填充（HUD 随后覆盖顶部 16px）
  r.fillRect(0, 0, SCREEN_W, SCREEN_H, SKY_COLOR);
  // 顶部 1px 高光带（略亮的蓝），增加一点层次
  r.fillRect(0, 0, SCREEN_W, 1, '#7cb0fc');
}

// ============ 云 ============
// 每 128px 一组，3 种形态循环：大云(48×18, y=47) / 中云(34×14, y=70) / 小云(26×12, y=40)
// 每朵云是「圆角白团 + 顶部圆鼓」的 SMB 风格造型，底部带浅蓝阴影。
// 绘制顺序：先画顶部圆鼓，再整体覆盖白色云身，最后在底部叠浅蓝阴影，
// 这样圆鼓与云身之间不会出现 1px 缝隙，阴影也能压住圆鼓的下缘。
const CLOUDS: Array<{ x: number; y: number; w: number; h: number; bumps: number[] }> = [
  // bumps: 顶部圆鼓 [dx, dw] 列表（相对云左缘，dx+dw 不超出云宽）
  { x: 16, y: 47, w: 48, h: 18, bumps: [[4, 12], [16, 16], [32, 12]] },
  { x: 88, y: 70, w: 34, h: 14, bumps: [[3, 10], [13, 14], [27, 5]] },
  { x: 60, y: 40, w: 26, h: 12, bumps: [[2, 8], [10, 10], [20, 4]] },
];

function drawCloud(r: Renderer, sx: number, c: { w: number; h: number; bumps: number[] }, sy: number): void {
  const { w, h } = c;
  if (!inView(sx, w)) return;
  const y = sy;
  const baseY = y + h; // 云底
  // 1) 顶部圆鼓（先画，云身随后覆盖其下缘）
  for (const [dx, dw] of c.bumps) {
    const bh = Math.min(5, Math.max(2, Math.round(dw * 0.36)));
    r.fillRect(sx + dx + 1, y - bh, dw - 2, bh + 2, PAL.w);      // 鼓身（多 2 行扎进云身）
    r.fillRect(sx + dx + 2, y - bh - 1, Math.max(1, dw - 4), 1, PAL.w); // 鼓顶圆角
  }
  // 2) 白色云身（圆角矩形：顶 1 行内收 4、次行内收 2、底 2 行内收 2）
  const bodyTop = y - 2;   // 云身顶部抬高 2px，覆盖圆鼓根部
  const bodyBottom = baseY - 4;
  for (let row = bodyTop; row < bodyBottom; row++) {
    let inset = 0;
    if (row === bodyTop) inset = 4;
    else if (row === bodyTop + 1) inset = 2;
    else if (row >= bodyBottom - 2) inset = 2;
    r.fillRect(sx + 2 + inset, row, w - 4 - inset * 2, 1, PAL.w);
  }
  // 3) 底部浅蓝阴影（3 行，内收形成圆角底；中间留一段白色小凸起，形成 SMB 云的阶梯底边）
  r.fillRect(sx + 2, baseY - 4, w - 4, 2, PAL.c);
  r.fillRect(sx + 8, baseY - 2, w - 16, 2, PAL.c);
  // 云身两侧圆角处的浅蓝点缀（仅大云，增加体积感）
  if (w >= 40) r.fillRect(sx + 6, baseY - 7, 4, 1, PAL.c);
}

function drawClouds(r: Renderer, cam: Camera): void {
  // 以 128px 为周期找屏幕内所有云
  const worldL = cam.x + CULL_L;
  const worldR = cam.x + CULL_R;
  const start = Math.floor(worldL / CLOUD_PERIOD) - 1;
  const end = Math.floor(worldR / CLOUD_PERIOD) + 1;
  for (let k = start; k <= end; k++) {
    for (let i = 0; i < CLOUDS.length; i++) {
      const c = CLOUDS[i];
      const wx = k * CLOUD_PERIOD + c.x;
      if (wx + c.w < worldL || wx > worldR) continue;
      drawCloud(r, cam.toScreenX(wx), c, cam.toScreenY(c.y));
    }
  }
}

// ============ 山 ============
// 大丘：48 宽 × 32 高，底边贴 GROUND_Y；小丘：32 宽 × 16 高。
// 用水平条带（每 4px 一条）拼出圆顶轮廓，再用深绿/浅绿点缀。
function drawBigHill(r: Renderer, sx: number, baseY: number): void {
  const W = 48, H = 32;
  if (!inView(sx, W)) return;
  const top = baseY - H;
  // 圆顶：逐条带，宽度按椭圆近似（3 个 16px 段：顶 16 宽、中 32 宽、底 48 宽）
  // y 段：0-4 顶, 4-8 ..., 用阶梯逼近圆顶
  const strips: Array<[number, number, number]> = [
    // [y0, h, insetLeft] -> 宽度 = W - 2*inset
    [0, 4, 18],
    [4, 4, 13],
    [8, 4, 10],
    [12, 4, 7],
    [16, 4, 5],
    [20, 4, 3],
    [24, 4, 2],
    [28, 4, 0],
  ];
  for (const [y0, h, inset] of strips) {
    r.fillRect(sx + inset, top + y0, W - inset * 2, h, PAL.g);
  }
  // 轮廓深绿描边（左侧 + 右侧 1px 竖线，简化为每段两侧）
  for (const [y0, h, inset] of strips) {
    r.fillRect(sx + inset, top + y0, 1, h, PAL.G);
    r.fillRect(sx + W - inset - 1, top + y0, 1, h, PAL.G);
    // 每个台阶的顶部/底部深绿线，增强轮廓
    r.fillRect(sx + inset, top + y0, W - inset * 2, 1, PAL.G);
  }
  // 顶部高光（浅绿 PAL.l）
  r.fillRect(sx + 20, top + 2, 8, 2, PAL.l);
  r.fillRect(sx + 16, top + 6, 16, 2, PAL.l);
  // 深绿斑点（经典 SMB 山上的“眼睛/纹理”）
  const spots: Array<[number, number, number, number]> = [
    [10, 20, 3, 2], [16, 26, 2, 3], [30, 18, 3, 3], [36, 24, 3, 2], [24, 14, 2, 2],
  ];
  for (const [dx, dy, w, h] of spots) r.fillRect(sx + dx, top + dy, w, h, PAL.G);
  // 底边阴影
  r.fillRect(sx, baseY - 2, W, 2, PAL.G);
}

function drawSmallHill(r: Renderer, sx: number, baseY: number): void {
  const W = 32, H = 16;
  if (!inView(sx, W)) return;
  const top = baseY - H;
  const strips: Array<[number, number, number]> = [
    [0, 4, 12],
    [4, 4, 8],
    [8, 4, 4],
    [12, 4, 1],
  ];
  for (const [y0, h, inset] of strips) {
    r.fillRect(sx + inset, top + y0, W - inset * 2, h, PAL.g);
  }
  for (const [y0, h, inset] of strips) {
    r.fillRect(sx + inset, top + y0, 1, h, PAL.G);
    r.fillRect(sx + W - inset - 1, top + y0, 1, h, PAL.G);
  }
  // 高光
  r.fillRect(sx + 14, top + 2, 4, 2, PAL.l);
  // 斑点
  r.fillRect(sx + 8, top + 10, 2, 2, PAL.G);
  r.fillRect(sx + 21, top + 8, 3, 2, PAL.G);
  r.fillRect(sx, baseY - 2, W, 2, PAL.G);
}

function drawHills(r: Renderer, cam: Camera): void {
  const baseY = cam.toScreenY(GROUND_Y);
  const worldL = cam.x + CULL_L;
  const worldR = cam.x + CULL_R;
  // 每 192px：大丘在偏移 0..47（中心 24），小丘在偏移 88..119（中心 104）
  const start = Math.floor(worldL / HILL_PERIOD) - 1;
  const end = Math.floor(worldR / HILL_PERIOD) + 1;
  for (let k = start; k <= end; k++) {
    const bigX = k * HILL_PERIOD;
    if (bigX + 48 >= worldL && bigX <= worldR) drawBigHill(r, cam.toScreenX(bigX), baseY);
    const smallX = k * HILL_PERIOD + 88;
    if (smallX + 32 >= worldL && smallX <= worldR) drawSmallHill(r, cam.toScreenX(smallX), baseY);
  }
}

// ============ 灌木 ============
// 每 160px 一丛（3 个圆头 + 底部横条），位于地面线上，画在山之后、瓦片之前
function drawBush(r: Renderer, sx: number, baseY: number): void {
  const W = 44;
  if (!inView(sx, W)) return;
  // 底部横条（贴地）
  r.fillRect(sx + 2, baseY - 6, W - 4, 6, PAL.g);
  r.fillRect(sx + 6, baseY - 2, W - 12, 2, PAL.G);
  // 3 个圆头（中间大、两边小）；h = 圆头相对贴地横条上沿的高度
  const heads: Array<[number, number, number]> = [
    [0, 10, 10],   // dx, w, h
    [11, 22, 16],
    [30, 14, 10],
  ];
  for (const [dx, w, h] of heads) {
    const hx = sx + dx;
    const hy = baseY - 6 - h; // 从贴地横条上沿长出
    r.fillRect(hx + 2, hy + 2, w - 4, h - 2, PAL.g);
    r.fillRect(hx + 4, hy, w - 8, 3, PAL.g);
    // 深绿描边 + 高光
    r.fillRect(hx + 2, hy + 2, 1, h - 2, PAL.G);
    r.fillRect(hx + w - 3, hy + 2, 1, h - 2, PAL.G);
    r.fillRect(hx + 5, hy + 4, Math.max(2, w - 12), 2, PAL.l);
  }
}

function drawBushes(r: Renderer, cam: Camera): void {
  const baseY = cam.toScreenY(GROUND_Y);
  const worldL = cam.x + CULL_L;
  const worldR = cam.x + CULL_R;
  const start = Math.floor(worldL / BUSH_PERIOD) - 1;
  const end = Math.floor(worldR / BUSH_PERIOD) + 1;
  for (let k = start; k <= end; k++) {
    // 每丛在周期内偏移，避免与山完全重叠（山在 0..47 / 88..119）
    const wx = k * BUSH_PERIOD + 52;
    if (wx + 44 < worldL || wx > worldR) continue;
    drawBush(r, cam.toScreenX(wx), baseY);
  }
}

// ============ 远景装饰：地面草点（沿地面的细小点缀） ============
function drawGroundTrim(r: Renderer, cam: Camera): void {
  const baseY = cam.toScreenY(GROUND_Y);
  const worldL = cam.x + CULL_L;
  const worldR = cam.x + CULL_R;
  const start = Math.floor(worldL / 64) - 1;
  const end = Math.floor(worldR / 64) + 1;
  for (let k = start; k <= end; k++) {
    const wx = k * 64 + 8;
    if (wx < worldL || wx > worldR) continue;
    const sx = cam.toScreenX(wx);
    // 地面线上方的小草点（深绿）
    r.fillRect(sx, baseY - 2, 2, 2, PAL.G);
    r.fillRect(sx + 4, baseY - 1, 1, 1, PAL.G);
    r.fillRect(sx + 7, baseY - 2, 1, 2, PAL.G);
  }
}

// ============ 主入口 ============
export function drawBackground(r: Renderer, cam: Camera, frame: number): void {
  // 参数 frame 保留用于未来的轻微动画（如云飘动）；当前背景完全静态，保证确定性。
  void frame;

  drawSky(r);
  drawClouds(r, cam);
  drawHills(r, cam);
  drawBushes(r, cam);
  drawGroundTrim(r, cam);
}

// 导出周期常量，便于测试验证「按周期平铺」行为
export const BG_PERIODS = {
  cloud: CLOUD_PERIOD,
  hill: HILL_PERIOD,
  bush: BUSH_PERIOD,
  ground: GROUND_Y,
} as const;
