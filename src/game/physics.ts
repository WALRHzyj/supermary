// 瓦片碰撞：分轴 AABB vs 实心瓦片解算（先 X 后 Y）。
// 实体坐标约定：脚底中心 (x, y)，包围盒 = { x - w/2, y - h, w, h }。
// 所有函数为纯函数式（只读 level，返回结果），便于单测。

import type { Level } from './level.ts';
import { TILE } from './constants.ts';

export interface Box { x: number; y: number; w: number; h: number; }

export function boxOf(x: number, y: number, w: number, h: number): Box {
  return { x: x - w / 2, y: y - h, w, h };
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** 世界矩形 (px) 是否与实心瓦片相交 */
export function rectSolid(level: Level, bx: number, by: number, bw: number, bh: number): boolean {
  const x0 = Math.floor(bx / TILE), x1 = Math.floor((bx + bw - 0.001) / TILE);
  const y0 = Math.floor(by / TILE), y1 = Math.floor((by + bh - 0.001) / TILE);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (level.solidAt(tx, ty)) return true;
    }
  }
  return false;
}

/** 点是否在实心瓦片中 */
export function pointSolid(level: Level, px: number, py: number): boolean {
  return level.solidAt(Math.floor(px / TILE), Math.floor(py / TILE));
}

export interface MoveResult {
  x: number; y: number;
  hitLeft: boolean; hitRight: boolean;
  hitTop: boolean; hitBottom: boolean;
  /** 本帧碰撞的瓦片坐标（顶头时用于找被顶的方块） */
  hitTilesX: Array<{ tx: number; ty: number }>;
  hitTilesY: Array<{ tx: number; ty: number }>;
}

/**
 * 分轴移动并解算碰撞。
 * @param dx 本帧水平位移；@param dy 本帧垂直位移
 * @param opts.oneWay 忽略（本作无单向平台）
 */
export function moveAndCollide(level: Level, x: number, y: number, w: number, h: number,
                               dx: number, dy: number): MoveResult {
  const res: MoveResult = {
    x, y, hitLeft: false, hitRight: false, hitTop: false, hitBottom: false,
    hitTilesX: [], hitTilesY: [],
  };

  // ---- X 轴 ----
  if (dx !== 0) {
    let nx = x + dx;
    const top = y - h, bottom = y - 0.001;
    const ty0 = Math.floor(top / TILE), ty1 = Math.floor(bottom / TILE);
    if (dx > 0) {
      // 从旧右缘到新右缘逐列扫描，避免高速时穿透薄墙
      const c0 = Math.floor((x + w / 2 - 0.001) / TILE) + 1;
      const c1 = Math.floor((nx + w / 2 - 0.001) / TILE);
      for (let tx = c0; tx <= c1 && !res.hitRight; tx++) {
        for (let ty = ty0; ty <= ty1; ty++) {
          if (level.solidAt(tx, ty)) {
            nx = tx * TILE - w / 2; res.hitRight = true;
            res.hitTilesX.push({ tx, ty });
            break;
          }
        }
      }
    } else {
      const c0 = Math.floor((x - w / 2) / TILE) - 1;
      const c1 = Math.floor((nx - w / 2) / TILE);
      for (let tx = c0; tx >= c1 && !res.hitLeft; tx--) {
        for (let ty = ty0; ty <= ty1; ty++) {
          if (level.solidAt(tx, ty)) {
            nx = (tx + 1) * TILE + w / 2; res.hitLeft = true;
            res.hitTilesX.push({ tx, ty });
            break;
          }
        }
      }
    }
    res.x = nx;
  }

  // ---- Y 轴（用解算后的 x） ----
  if (dy !== 0) {
    let ny = y + dy;
    const left = res.x - w / 2, right = res.x + w / 2 - 0.001;
    const tx0 = Math.floor(left / TILE), tx1 = Math.floor(right / TILE);
    if (dy > 0) {
      const r0 = Math.floor((y - 0.001) / TILE) + 1;
      const r1 = Math.floor((ny - 0.001) / TILE);
      for (let ty = r0; ty <= r1 && !res.hitBottom; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (level.solidAt(tx, ty)) {
            ny = ty * TILE; res.hitBottom = true;
            res.hitTilesY.push({ tx, ty });
          }
        }
      }
    } else {
      const r0 = Math.floor((y - h) / TILE) - 1;
      const r1 = Math.floor((ny - h) / TILE);
      for (let ty = r0; ty >= r1 && !res.hitTop; ty--) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (level.solidAt(tx, ty)) {
            ny = (ty + 1) * TILE + h; res.hitTop = true;
            res.hitTilesY.push({ tx, ty });
          }
        }
      }
    }
    res.y = ny;
  }

  return res;
}

/**
 * 只移动坐标不做碰撞（自由落体等），供快速实体使用。
 * 返回新坐标。
 */
export function moveFree(x: number, y: number, vx: number, vy: number): { x: number; y: number } {
  return { x: x + vx, y: y + vy };
}

/** 某点下方最近的实心瓦片顶面 y（无则返回 fallback） */
export function groundBelow(level: Level, px: number, py: number, fallback = 9999): number {
  const tx = Math.floor(px / TILE);
  for (let ty = Math.floor(py / TILE); ty < level.height; ty++) {
    if (level.solidAt(tx, ty)) return ty * TILE;
  }
  return fallback;
}

/** 某点所在列下一个可站立的地面 y（从给定 py 往下找；若点在实心内则返回该块顶） */
export function groundTopAt(level: Level, px: number, fromPy: number): number {
  const tx = Math.floor(px / TILE);
  let ty = Math.floor(fromPy / TILE);
  if (level.solidAt(tx, ty)) ty -= 1;
  for (; ty < level.height; ty++) {
    if (level.solidAt(tx, ty)) return ty * TILE;
  }
  return level.height * TILE + 64;
}
