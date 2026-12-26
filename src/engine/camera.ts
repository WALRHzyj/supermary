// 横向卷轴镜头：跟随玩家、只向前、钳制到关卡边界、像素对齐。
import { SCREEN_W, HUD_H } from '../game/constants.ts';

export class Camera {
  x = 0;
  y = 0;
  readonly viewW = SCREEN_W;
  readonly viewH = 240;
  /** 镜头右缘触发用的提前量 */
  lead = 0;

  /** 跟随：玩家世界 x（中心）。镜头只向右推进（不回退）。 */
  follow(targetX: number, levelPixelWidth: number): void {
    const want = Math.round(targetX - this.viewW * 0.42 + this.lead);
    this.x = Math.max(this.x, want);
    this.clamp(levelPixelWidth);
  }

  clamp(levelPixelWidth: number): void {
    const max = Math.max(0, levelPixelWidth - this.viewW);
    this.x = Math.min(Math.max(0, this.x), max);
    this.y = 0;
  }

  /** 直接设置（重生/测试用） */
  set(x: number, levelPixelWidth: number): void {
    this.x = Math.round(x);
    this.clamp(levelPixelWidth);
  }

  get viewRight(): number { return this.x + this.viewW; }
  get viewLeft(): number { return this.x; }
  get viewBottom(): number { return this.y + this.viewH; }
  /** HUD 下沿 y（场景可见区域顶部） */
  get sceneTop(): number { return HUD_H; }

  /** 世界坐标 → 屏幕坐标（整数像素） */
  toScreenX(wx: number): number { return Math.round(wx - this.x); }
  toScreenY(wy: number): number { return Math.round(wy - this.y); }

  /** 判断世界矩形是否与镜头（不含 HUD 区域）相交 */
  visible(wx: number, wy: number, w: number, h: number): boolean {
    return wx + w >= this.x && wx <= this.x + this.viewW &&
           wy + h >= this.y + HUD_H && wy <= this.y + this.viewH;
  }
}
