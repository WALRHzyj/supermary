// 方块动画：顶撞弹跳（bump）与碎砖粒子简化处理（瓦片本身由 level 改写）。
import { TILE } from './constants.ts';

interface Bump {
  tx: number; ty: number;
  /** 剩余帧（0..8，前半上升后半回落） */
  t: number;
}

export class BlockFx {
  private bumps: Bump[] = [];

  bump(tx: number, ty: number): void {
    this.bumps = this.bumps.filter(b => b.tx !== tx || b.ty !== ty);
    this.bumps.push({ tx, ty, t: 8 });
  }

  update(): void {
    for (const b of this.bumps) b.t--;
    this.bumps = this.bumps.filter(b => b.t > 0);
  }

  /** 该瓦片当前应向上偏移的像素（0..4） */
  offset(tx: number, ty: number): number {
    for (const b of this.bumps) {
      if (b.tx === tx && b.ty === ty) {
        // t: 8→1；t=8..5 上升，t=4..1 回落
        return b.t >= 5 ? (8 - b.t) * 1.0 : b.t * 1.0;
      }
    }
    return 0;
  }

  clear(): void { this.bumps = []; }
}

export const BLOCK_TILE = TILE;
