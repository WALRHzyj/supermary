// 抽象输入层：键盘 + 手柄(+可选虚拟屏上按键) → 统一按键边沿/持续状态。
// 不依赖 DOM 也可实例化（Node 单测用）。DOM 埋点由 attachDom() 完成。

export type Button =
  | 'left' | 'right' | 'up' | 'down'
  | 'jump' | 'fire' | 'sprint'
  | 'start' | 'pause';

export const BUTTONS: Button[] = [
  'left', 'right', 'up', 'down', 'jump', 'fire', 'sprint', 'start', 'pause',
];

export const KEYMAP: Record<string, Button> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  KeyZ: 'jump', Space: 'jump', KeyK: 'jump',
  KeyJ: 'fire', KeyX: 'fire', KeyL: 'fire',
  ShiftLeft: 'sprint', ShiftRight: 'sprint',
  Enter: 'start', Escape: 'pause', KeyP: 'pause',
};

export interface IGamepadLike {
  connected: boolean;
  axes: ArrayLike<number>;
  buttons: ArrayLike<{ pressed: boolean; value: number }>;
}

export class Input {
  private raw = new Set<Button>();      // 物理键当前按下
  private held = new Set<Button>();     // 本帧逻辑按下
  private prevHeld = new Set<Button>();
  private consumedPress = new Set<Button>();
  /** 是否读取 navigator.getGamepads（单测/无手柄环境可关） */
  gamepadEnabled = false;
  /** 虚拟按键（移动端）状态，由外部 UI 写入 */
  readonly virtual = new Set<Button>();
  /** 当前是否处于「文本输入」等需要忽略键盘的状态 */
  keyboardEnabled = true;

  /** 绑定键盘/窗口事件（DOM 环境调用）。返回解绑函数。 */
  attachDom(target: Window = window): () => void {
    const down = (e: KeyboardEvent) => {
      if (!this.keyboardEnabled) return;
      const b = KEYMAP[e.code];
      if (!b) return;
      // 阻止方向键/空格滚动页面、阻止 Tab 之外的原生行为
      e.preventDefault();
      if (e.repeat) return;
      this.raw.add(b);
    };
    const up = (e: KeyboardEvent) => {
      const b = KEYMAP[e.code];
      if (!b) return;
      this.raw.delete(b);
    };
    const blur = () => this.raw.clear();
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    target.addEventListener('blur', blur);
    return () => {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', blur);
    };
  }

  /** 每帧开头调用一次：合并物理键/虚拟键/手柄并推进边沿。 */
  beginFrame(gamepads?: ArrayLike<IGamepadLike | null>): void {
    this.prevHeld = this.held;
    this.held = new Set(this.raw);
    for (const b of this.virtual) this.held.add(b);
    if (this.gamepadEnabled) {
      const pads = gamepads ?? (typeof navigator !== 'undefined' && navigator.getGamepads
        ? navigator.getGamepads() : []);
      for (const pad of Array.from(pads || [])) {
        if (!pad || !pad.connected) continue;
        this.mergeGamepad(pad as IGamepadLike);
        break; // 单手柄
      }
    }
    // 新按下的键清除「本帧已消费」标记
    for (const b of this.held) {
      if (!this.prevHeld.has(b)) this.consumedPress.delete(b);
    }
  }

  private mergeGamepad(pad: IGamepadLike): void {
    const ax = pad.axes || [];
    const btn = (i: number) => !!(pad.buttons && pad.buttons[i] && pad.buttons[i].pressed);
    const dead = 0.45;
    if ((ax[0] ?? 0) < -dead || btn(14)) this.held.add('left');
    if ((ax[0] ?? 0) > dead || btn(15)) this.held.add('right');
    if ((ax[1] ?? 0) < -dead || btn(12)) this.held.add('up');
    if ((ax[1] ?? 0) > dead || btn(13)) this.held.add('down');
    if (btn(0)) this.held.add('jump');     // A / Cross
    if (btn(1) || btn(2)) this.held.add('fire'); // B / X
    if (btn(5) || btn(7) || btn(4)) this.held.add('sprint'); // RB / RT / LB
    if (btn(9)) this.held.add('start');
    if (btn(8)) this.held.add('pause');
  }

  isDown(b: Button): boolean { return this.held.has(b); }
  /** 本帧刚按下（边沿） */
  justPressed(b: Button): boolean {
    return this.held.has(b) && !this.prevHeld.has(b) && !this.consumedPress.has(b);
  }
  /** 消费一次刚按下事件（同一帧内只允许一个系统响应） */
  consume(b: Button): boolean {
    if (this.justPressed(b)) { this.consumedPress.add(b); return true; }
    return false;
  }
  /** 任意已映射按键刚按下（标题画面 "按任意键"） */
  justPressedAny(): boolean {
    for (const b of BUTTONS) if (this.justPressed(b)) return true;
    return false;
  }
  /** 水平轴：-1 / 0 / 1 */
  axisX(): number { return (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0); }
  axisY(): number { return (this.isDown('down') ? 1 : 0) - (this.isDown('up') ? 1 : 0); }

  /** 直接注入按键状态（测试/回放用）：模拟物理键 */
  setRaw(b: Button, down: boolean): void {
    if (down) this.raw.add(b); else this.raw.delete(b);
  }
  /** 模拟一次瞬时点按：下一帧按下、再下一帧自动松开 */
  tap(b: Button): void {
    this.raw.add(b);
    queueMicrotask(() => { if (this.raw.has(b)) this.raw.delete(b); });
  }
  reset(): void {
    this.raw.clear(); this.held.clear(); this.prevHeld.clear();
    this.consumedPress.clear(); this.virtual.clear();
  }
}

/** 空输入：无头演示/服务器用 */
export class NullInput extends Input {
  override beginFrame(): void {}
}
