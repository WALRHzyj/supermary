// 渲染器：256×240 逻辑分辨率离屏画布 → 整数倍放大上屏。
// 无 DOM（Node）时退化为纯状态壳：绘制调用为空操作，逻辑层可在无头环境完整运行。

export const SCREEN_W = 256;
export const SCREEN_H = 240;

export interface SpriteDrawOpts {
  flipX?: boolean;
  flipY?: boolean;
  /** 调色板替换：按 NES 主调色板索引映射（可选） */
  palette?: Record<number, number>;
  alpha?: boolean;
}

type Ctx2D = CanvasRenderingContext2D | any;

export class Renderer {
  readonly canvas: any;
  readonly ctx: Ctx2D;
  readonly width = SCREEN_W;
  readonly height = SCREEN_H;
  /** 绘制调用计数（测试可断言「确实画了东西」） */
  drawCalls = 0;
  /** 当前应用的裁剪矩形（逻辑坐标），null = 整屏 */
  clip: { x: number; y: number; w: number; h: number } | null = null;
  /** 调色板替换命中表：hex 颜色 → 替换色（由 game 层按精灵填入） */
  private paletteMap: Map<string, string> | null = null;

  private constructor(canvas: any, ctx: Ctx2D) {
    this.canvas = canvas;
    this.ctx = ctx;
  }

  /** 创建离屏 256×240 画布（DOM） */
  static createOffscreen(): Renderer {
    if (typeof document === 'undefined') {
      return new Renderer(null, null);
    }
    const c = document.createElement('canvas');
    c.width = SCREEN_W; c.height = SCREEN_H;
    const ctx = c.getContext('2d');
    if (ctx) ctx.imageSmoothingEnabled = false;
    return new Renderer(c, ctx);
  }

  /** 包装一个已有 canvas（测试时可直接用 node 的 canvas 实现） */
  static fromCanvas(canvas: any): Renderer {
    const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (ctx) ctx.imageSmoothingEnabled = false;
    return new Renderer(canvas, ctx);
  }

  /** 把离屏画布整数倍铺到屏幕 canvas 上（DOM 主流程） */
  present(screen: any, scale?: number): void {
    if (!screen || !this.canvas) return;
    const sctx = screen.getContext && screen.getContext('2d');
    if (!sctx) return;
    const s = scale ?? Math.max(1, Math.floor(Math.min(screen.width / SCREEN_W, screen.height / SCREEN_H)));
    sctx.imageSmoothingEnabled = false;
    sctx.clearRect(0, 0, screen.width, screen.height);
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, screen.width, screen.height);
    const ox = Math.floor((screen.width - SCREEN_W * s) / 2);
    const oy = Math.floor((screen.height - SCREEN_H * s) / 2);
    sctx.drawImage(this.canvas, ox, oy, SCREEN_W * s, SCREEN_H * s);
  }

  clear(color = '#000'): void {
    if (!this.ctx) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
  }

  /** 用一组 hex 颜色生成纯色/图案帧并缓存成可用 image（供占位素材） */
  private colorCache?: Map<string, any>;

  /** 绘制矩形（逻辑坐标，整数） */
  fillRect(x: number, y: number, w: number, h: number, color: string): void {
    if (!this.ctx) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    this.drawCalls++;
  }

  /** 绘制 1 个像素 */
  pixel(x: number, y: number, color: string): void {
    this.fillRect(x, y, 1, 1, color);
  }

  /**
   * 绘制图集帧。frame 来自 assets.ts：{ sx, sy, sw, sh }（或 { canvas } 直接画）。
   * 传入 img（HTMLImageElement / ImageBitmap / 纯色占位）与源矩形。
   */
  drawFrame(img: any, sx: number, sy: number, sw: number, sh: number,
            dx: number, dy: number, opts: SpriteDrawOpts = {}): void {
    if (!this.ctx || !img) return;
    const x = Math.round(dx), y = Math.round(dy);
    if (this.paletteMap) {
      // 调色板替换：走离屏临时画布（仅命中替换表时，少量使用）
      const tmp = this.getTmpCanvas(sw, sh);
      if (tmp) {
        const tctx = tmp.getContext('2d');
        tctx.imageSmoothingEnabled = false;
        tctx.clearRect(0, 0, sw, sh);
        tctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        this.remapTmp(tctx, sw, sh);
        this.drawFlip(tmp, x, y, sw, sh, opts);
        this.drawCalls++;
        return;
      }
    }
    this.drawFlip(img, x, y, sw, sh, opts, sx, sy, img);
    this.drawCalls++;
  }

  private tmpCanvas: any = null;
  private getTmpCanvas(w: number, h: number): any {
    if (typeof document === 'undefined') return null;
    if (!this.tmpCanvas) this.tmpCanvas = document.createElement('canvas');
    if (this.tmpCanvas.width < w) this.tmpCanvas.width = w;
    if (this.tmpCanvas.height < h) this.tmpCanvas.height = h;
    return this.tmpCanvas;
  }
  private remapTmp(tctx: Ctx2D, w: number, h: number): void {
    if (!this.paletteMap || typeof tctx.getImageData !== 'function') return;
    try {
      const img = tctx.getImageData(0, 0, w, h);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const hex = '#' + [d[i], d[i + 1], d[i + 2]].map(v => v.toString(16).padStart(2, '0')).join('');
        const to = this.paletteMap.get(hex);
        if (to) {
          const r = parseInt(to.slice(1, 3), 16), g = parseInt(to.slice(3, 5), 16), b = parseInt(to.slice(5, 7), 16);
          d[i] = r; d[i + 1] = g; d[i + 2] = b;
        }
      }
      tctx.putImageData(img, 0, 0);
    } catch { /* 跨域/非真实画布：忽略 */ }
  }

  private drawFlip(img: any, dx: number, dy: number, sw: number, sh: number,
                   opts: SpriteDrawOpts, sx = 0, sy = 0, srcImg?: any): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    if (opts.alpha && 'globalAlpha' in ctx) ctx.globalAlpha = 0.5;
    if (opts.flipX || opts.flipY) {
      ctx.save();
      ctx.translate(Math.round(dx) + (opts.flipX ? sw : 0), Math.round(dy) + (opts.flipY ? sh : 0));
      ctx.scale(opts.flipX ? -1 : 1, opts.flipY ? -1 : 1);
      ctx.drawImage(srcImg ?? img, sx, sy, sw, sh, 0, 0, sw, sh);
      ctx.restore();
    } else {
      ctx.drawImage(srcImg ?? img, sx, sy, sw, sh, Math.round(dx), Math.round(dy), sw, sh);
    }
    if (opts.alpha && 'globalAlpha' in ctx) ctx.globalAlpha = 1;
  }

  /** 8×8 点阵字（HUD/标题）。glyph 由 font.ts 提供。 */
  text(str: string, x: number, y: number, color = '#fff', scale = 1): void {
    if (!this.ctx) return;
    const { glyph } = FONT;
    let cx = x;
    for (const ch of str.toUpperCase()) {
      const g = glyph[ch];
      if (g) {
        for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) {
          if (g[r] & (1 << (5 - c))) {
            const h = FONT.hex(color);
            this.ctx.fillStyle = h;
            this.ctx.fillRect(Math.round(cx + c * scale), Math.round(y + r * scale), scale, scale);
          }
        }
      }
      cx += FONT.advance(ch) * scale;
    }
    this.drawCalls++;
  }

  /** 整屏色调（如受击闪白/过场淡出）：用叠加半透明矩形近似 */
  overlay(color: string, alpha: number): void {
    if (!this.ctx) return;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    this.ctx.restore();
  }
}

// --- 6×7 点阵字体（A-Z 0-9 常用符号）---
const G: Record<string, number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  'A': [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11], 'B': [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
  'C': [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E], 'D': [0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C],
  'E': [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F], 'F': [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
  'G': [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0E], 'H': [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
  'I': [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E], 'J': [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11], 'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
  'M': [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11], 'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E], 'P': [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
  'Q': [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D], 'R': [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
  'S': [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E], 'T': [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E], 'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
  'W': [0x11, 0x11, 0x17, 0x15, 0x15, 0x15, 0x0A], 'X': [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04], 'Z': [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
  '0': [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E], '1': [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
  '2': [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F], '3': [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
  '4': [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02], '5': [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
  '6': [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E], '7': [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E], '9': [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
  '-': [0, 0, 0, 0x1F, 0, 0, 0], 'x': [0, 0, 0x11, 0x0A, 0x04, 0x0A, 0x11],
  '.': [0, 0, 0, 0, 0, 0, 0x04], '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0, 0x04],
  ':': [0, 0x04, 0, 0, 0, 0x04, 0], '?': [0x0E, 0x11, 0x01, 0x02, 0x04, 0, 0x04],
  '/': [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10], '>': [0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02], '+': [0, 0x04, 0x04, 0x1F, 0x04, 0x04, 0],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02], ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  ',': [0, 0, 0, 0, 0, 0x04, 0x08], '=': [0, 0, 0x1F, 0, 0x1F, 0, 0],
  '*': [0, 0x04, 0x15, 0x0E, 0x15, 0x04, 0], '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
};

export const FONT = {
  glyph: G,
  advance(ch: string): number { return ch === ' ' ? 4 : 6; },
  width(str: string): number { let w = 0; for (const c of str) w += FONT.advance(c); return w; },
  hex(color: string): string {
    if (color[0] === '#') return color;
    const named: Record<string, string> = { white: '#ffffff', black: '#000000', red: '#e8402a', yellow: '#f8d030' };
    return named[color] || color;
  },
};
