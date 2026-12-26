// 特效 / 飘分 / 金币弹出：由 world.addEntity 管理的轻量 Entity。
//   - createFx('boom' | 'spark' | 'debris', x, y, vx?, vy?)
//   - createText(x, y, text)            —— 飘分/1UP 文字
//   - createCoinPop(x, y, count?)       —— 问号块/含币砖顶出的金币（纯视觉；金币/计分由 World 负责）
// 约定：特效类实体的 (x, y) 是「中心」；decoration 不参与碰撞；全部用闭包保存状态，
// 返回普通对象（id: 0，world.addEntity 会分配 id），只依赖 types.ts 的 World 接口。
// 所有 draw 对缺失的图集帧做了兜底（fillRect 占位），不会抛错。

import type { Renderer } from '../engine/renderer.ts';
import type { Camera } from '../engine/camera.ts';
import type { Atlas, Frame } from '../engine/assets.ts';
import type { Entity, EntityKind, World } from './types.ts';
import { PAL } from '../engine/assets.ts';
import { FONT } from '../engine/renderer.ts';

// ---- 时长常量（帧 @60Hz） ----
const BOOM_FRAMES = 18;      // 3 帧 × 6
const BOOM_FRAME_LEN = 6;
const SPARK_FRAMES = 5;
const DEBRIS_LIFE = 40;
const DEBRIS_GRAVITY = 0.25;
const TEXT_LIFE = 40;
const TEXT_RISE = 0.5;       // px/帧（向上）
const COIN_VY0 = -5.2;
const COIN_GRAVITY = 0.3;
const COIN_LIFE = 45;        // 硬上限；正常在落回起点时即消失（约 35 帧）
const COIN_ANIM_EVERY = 4;
const COIN_FRAME_COUNT = 4;

const TEXT_COLOR = '#fcfcfc';
const TEXT_SHADOW = '#000000';

/** 取图集帧（兼容 atlas 缺项 / 帧无 img 的无头环境） */
function frameOf(atlas: Atlas | undefined, name: string): Frame | undefined {
  if (!atlas) return undefined;
  const f = atlas[name];
  return f || undefined;
}

/** 通用居中精灵绘制，带缺失帧兜底（帧缺失时画占位色块） */
function drawCentered(
  r: Renderer, cam: Camera, atlas: Atlas,
  name: string, x: number, y: number, w: number, h: number,
  fallbackColor: string,
): void {
  const sx = cam.toScreenX(x);
  const sy = cam.toScreenY(y);
  const f = frameOf(atlas, name);
  if (f && f.img) {
    const fw = f.w || w, fh = f.h || h;
    r.drawFrame(f.img, 0, 0, fw, fh, sx - fw / 2, sy - fh / 2, {});
    return;
  }
  // 帧缺失（或 Node 无画布）：用占位方块，保证视觉上仍有反馈且不抛错
  r.fillRect(sx - w / 2, sy - h / 2, w, h, fallbackColor);
  r.fillRect(sx - w / 2 + 1, sy - h / 2 + 1, Math.max(1, w - 2), Math.max(1, h - 2), PAL.w);
}

/** 构造实体外壳；update/draw 由调用方传入 */
function mkEntity(
  kind: EntityKind, x: number, y: number, w: number, h: number,
  vx: number, vy: number,
  update: (world: World) => void,
  draw: (r: Renderer, cam: Camera, atlas: Atlas) => void,
): Entity {
  return {
    id: 0, kind, x, y, w, h, vx, vy,
    alive: true, facing: 1,
    update, draw,
  };
}

// ============================================================
// createFx —— boom / spark / debris
// ============================================================
export function createFx(
  kind: 'boom' | 'spark' | 'debris',
  x: number,
  y: number,
  vx?: number,
  vy?: number,
): Entity {
  const ivx = Number.isFinite(vx as number) ? (vx as number) : 0;
  const ivy = Number.isFinite(vy as number) ? (vy as number) : 0;

  if (kind === 'boom') {
    // 3 帧爆炸（fx/boom_0..2），每帧 6 帧，共 18 帧；中心定位 16×16
    let t = 0;
    const e = mkEntity('fx', x, y, 16, 16, ivx, ivy,
      () => {
        t++;
        if (ivx !== 0 || ivy !== 0) { e.x += ivx; e.y += ivy; }
        if (t >= BOOM_FRAMES) e.alive = false;
      },
      (r, cam, atlas) => {
        const idx = Math.min(2, Math.floor(Math.max(0, t) / BOOM_FRAME_LEN));
        drawCentered(r, cam, atlas, `fx/boom_${idx}`, e.x, e.y, 16, 16, PAL.f);
      });
    return e;
  }

  if (kind === 'spark') {
    // 单帧火花 fx/spark，停留 5 帧，不移动；8×8 居中
    let t = 0;
    const e = mkEntity('fx', x, y, 8, 8, 0, 0,
      () => {
        t++;
        if (t >= SPARK_FRAMES) e.alive = false;
      },
      (r, cam, atlas) => {
        drawCentered(r, cam, atlas, 'fx/spark', e.x, e.y, 8, 8, PAL.y);
      });
    return e;
  }

  // debris：8×8 碎砖粒子，重力 0.25，生命 40 帧
  let life = DEBRIS_LIFE;
  const e = mkEntity('fx', x, y, 8, 8, ivx, ivy,
    () => {
      e.vy += DEBRIS_GRAVITY;
      e.x += e.vx;
      e.y += e.vy;
      life--;
      if (life <= 0) e.alive = false;
    },
    (r, cam, atlas) => {
      drawCentered(r, cam, atlas, 'fx/debris', e.x, e.y, 8, 8, PAL.b);
    });
  return e;
}

// ============================================================
// createText —— 飘分 / 1UP 文字
// ============================================================
export function createText(x: number, y: number, text: string): Entity {
  const str = String(text ?? '');
  let life = TEXT_LIFE;
  const e = mkEntity('text', x, y, Math.max(1, FONT.width(str)), 8, 0, 0,
    () => {
      e.y -= TEXT_RISE;
      life--;
      if (life <= 0) e.alive = false;
    },
    (r, cam, atlas) => {
      const sx = cam.toScreenX(e.x);
      const sy = Math.round(cam.toScreenY(e.y));
      const w = FONT.width(str);
      const tx = Math.round(sx - w / 2);
      // 1px 黑色描边阴影 + 白色正文，保证在天空/砖块上都可读
      r.text(str, tx + 1, sy + 1, TEXT_SHADOW);
      r.text(str, tx, sy, TEXT_COLOR);
    });
  return e;
}

// ============================================================
// createCoinPop —— 问号块/含币砖顶出的金币（纯视觉）
//   实体 (x, y) = 金币脚底中心（放在方块顶面）；弹出后受重力回落，
//   落回起点后消失。count > 1 时连续弹出 count 枚（每枚各自落回再出下一枚）。
//   不修改 world 的金币/分数（由 World 在生成时处理）。
// ============================================================
export function createCoinPop(x: number, y: number, count = 1): Entity {
  const n = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
  let remaining = n;
  let t = 0;

  const e = mkEntity('coinpop', x, y, 8, 14, 0, COIN_VY0,
    (_world) => {
      t++;
      e.vy += COIN_GRAVITY;
      e.y += e.vy;
      // 回落穿过起点（或到达硬上限）→ 本枚结束
      const landed = e.vy > 0 && e.y >= y;
      if (landed || t >= COIN_LIFE) {
        remaining--;
        if (remaining <= 0) {
          e.alive = false;
        } else {
          // 下一枚：回到起点重新弹出
          e.y = y;
          e.vy = COIN_VY0;
          t = 0;
        }
      }
    },
    (r, cam, atlas) => {
      const sx = cam.toScreenX(e.x);
      const sy = cam.toScreenY(e.y);
      const idx = Math.floor(t / COIN_ANIM_EVERY) % COIN_FRAME_COUNT;
      const f = frameOf(atlas, `item/coin_${idx}`);
      if (f && f.img) {
        // item/coin_* 是 16×16、金币图案在行 1..12 / 列 3..12：
        // 让图案底边落在实体 y（方块顶面）、水平居中于 x。
        const fw = f.w || 16, fh = f.h || 16;
        r.drawFrame(f.img, 0, 0, fw, fh, sx - fw / 2, sy - 13, {});
        return;
      }
      // 兜底：8×14 的金币色块
      r.fillRect(sx - 4, sy - 14, 8, 14, PAL.Y);
      r.fillRect(sx - 3, sy - 13, 6, 12, PAL.y);
      r.fillRect(sx - 1, sy - 10, 2, 6, PAL.w);
    });
  // 初始速度直接体现在实体字段上（world 如需读取 vx/vy 也一致）
  e.vx = 0;
  e.vy = COIN_VY0;
  return e;
}
