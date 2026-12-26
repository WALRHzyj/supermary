// 魂斗罗式武器表：射速、弹速、伤害、形态（单发 / 散射 / 火焰 / 激光 / 机枪）。

export type WeaponId = 'normal' | 'machine' | 'spread' | 'flame' | 'laser';

export interface WeaponDef {
  id: WeaponId;
  /** HUD 显示名 */
  name: string;
  /** 两发之间的冷却帧数 */
  cooldown: number;
  /** 子弹基础速度（px/帧） */
  speed: number;
  /** 对敌人伤害 */
  dmg: number;
  /** 可穿透敌人数（0 = 命中即消失） */
  pierce: number;
  /** 同屏最多子弹 */
  maxOnScreen: number;
  /** 子弹帧名（assets.ts） */
  frame: string;
  /** 是否连发（按住即可） */
  auto: boolean;
  /** 枪口火光持续帧 */
  flash: number;
  sfx: 'shoot' | 'shoot_heavy';
  /** 散射角度（度，相对瞄准方向） */
  spread?: number[];
  /** 火焰弹摆动参数 */
  wave?: { amp: number; period: number };
  /** 弹丸数量（散射） */
  count: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  normal: {
    id: 'normal', name: 'RIFLE', cooldown: 12, speed: 5.0, dmg: 1, pierce: 0, maxOnScreen: 4,
    frame: 'bullet/normal', auto: true, flash: 4, sfx: 'shoot', count: 1,
  },
  machine: {
    id: 'machine', name: 'MACHINE', cooldown: 5, speed: 5.6, dmg: 1, pierce: 0, maxOnScreen: 8,
    frame: 'bullet/normal', auto: true, flash: 2, sfx: 'shoot', count: 1,
  },
  spread: {
    id: 'spread', name: 'SPREAD', cooldown: 16, speed: 4.5, dmg: 1, pierce: 0, maxOnScreen: 15,
    frame: 'bullet/spread', auto: true, flash: 4, sfx: 'shoot', count: 5,
    spread: [-22, -11, 0, 11, 22],
  },
  flame: {
    id: 'flame', name: 'FLAME', cooldown: 9, speed: 3.6, dmg: 1, pierce: 3, maxOnScreen: 3,
    frame: 'bullet/flame', auto: true, flash: 3, sfx: 'shoot_heavy', count: 1,
    wave: { amp: 0.9, period: 18 },
  },
  laser: {
    id: 'laser', name: 'LASER', cooldown: 16, speed: 8.0, dmg: 2, pierce: 2, maxOnScreen: 3,
    frame: 'bullet/laser', auto: true, flash: 5, sfx: 'shoot_heavy', count: 1,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['normal', 'machine', 'spread', 'flame', 'laser'];

/** 飞行舱/武器胶囊里掉什么（按顺序轮换，避免总是同一把） */
export const CAPSULE_ROTATION: WeaponId[] = ['spread', 'machine', 'laser', 'flame', 'spread', 'machine'];

/** 把 (dx, dy) 瞄准方向按角度（度）旋转 */
export function rotateAim(dx: number, dy: number, deg: number): { x: number; y: number } {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}
