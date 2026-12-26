// 飞行舱（魂斗罗系 / Agent C）：
//  - family 'contra'，stompable false，w=14 h=14
//  - 水平漂浮（无重力）：速度 ITEM.CAPSULE_SPEED(1.2) × facing；朝向由调用者传入（模块级 WeakMap 记录）
//  - 自 ITEM.CAPSULE_LIFE(480) 帧后自毁（alive=false，不计分、不掉东西）
//  - HP = ENEMY.POD_HP(2)；被打死 → 爆炸 + world.spawnItem('weapon', x, y, world.nextWeapon()) + 500 分
//  - 不与玩家发生伤害/碰撞（飞在空中的舱体）
//  - 绘制用 enemy/pod；上下浮动 sin(frame*0.1)*2 仅用于视觉，不改逻辑 y
//
// 说明：createPod(world, x, y) 签名不含 dir，因此模块级 WeakMap<World, -1|1>
// 记录「调用者最近一次 spawnEnemy(..., dir)」的朝向（见 NOTIFY 说明 / INTEGRATION-NOTES）。

import { ENEMY, ITEM, RULES } from '../constants.ts';
import type { World, Enemy, Bullet, Renderer, Camera, Atlas } from '../types.ts';

/** 自毁前漂浮的帧数 */
const LIFE_FRAMES = ITEM.CAPSULE_LIFE;
/** 视觉浮动幅度（px）与角速度（rad/帧） */
const BOB_AMP = 2;
const BOB_SPEED = 0.1;

/**
 * world.spawnFromTriggers() 对 pod 调用 `spawnEnemy('pod', x, y, 1)`，
 * 但 createPod 只收 (world, x, y)。若 world 在调用 createPod 前把 dir 写到这里即可拿到；
 * 拿不到则默认朝左漂（-1）。集成者可在 spawnEnemy 里加一行：
 *   nextPodDir.set(this, dir);
 * （键用 world 实例，WeakMap 不泄漏。）
 */
export const nextPodDir = new WeakMap<object, -1 | 1>();

export function createPod(world: World, x: number, y: number, dirIn?: -1 | 1): Enemy {
  const id = world.nextId();
  // 朝向：显式第 4 参（可选扩展） > nextPodDir 注入 > 默认 -1（向左漂，迎着玩家来）
  let dir: -1 | 1 = dirIn ?? nextPodDir.get(world as object) ?? -1;

  let flash = 0;
  let life = LIFE_FRAMES;
  /** 最近一次 update 的 world.frame（仅用于绘制浮动相位） */
  let lastFrame = 0;

  const e: Enemy = {
    id,
    kind: 'enemy',
    enemyType: 'pod',
    family: 'contra',
    stompable: false,
    /**
     * 注意：这里设 dormant=true 并非「休眠」——world.resolveCollisions 对所有
     * 非 dormant 的敌人做接触伤害，而飞行舱按契约不伤玩家。world 对 dormant
     * 的唯一用法是跳过接触判定，所以用它来「不参与玩家碰撞」。pod 仍照常漂浮/开火/被打。
     * （见 docs/INTEGRATION-NOTES.md 「## C」）
     */
    dormant: true,
    hp: ENEMY.POD_HP,
    x, y,
    w: 14,
    h: 14,
    vx: ITEM.CAPSULE_SPEED * dir,
    vy: 0,
    alive: true,
    facing: dir,

    update(w: World): void {
      if (!e.alive) return;
      if (flash > 0) flash--;
      lastFrame = Number.isFinite(w.frame) ? w.frame : lastFrame;

      // 允许外部（测试/关卡）在创建后直接改 e.facing 来指定方向
      if (e.facing !== dir) dir = e.facing as -1 | 1;

      // 水平漂浮（无重力、无地形碰撞）
      e.vx = ITEM.CAPSULE_SPEED * dir;
      e.x += e.vx;
      e.y += 0; // 逻辑 y 不变；视觉上下浮动在 draw 里做
      life--;

      // 自然寿命到 → 自毁（不计分、不掉落）
      if (life <= 0) {
        e.alive = false;
        return;
      }

      // 飞过关卡左/右边界后自毁（避免永远漂着）
      const lvlW = w.level ? w.level.pixelWidth : 212 * 16;
      if (e.x < -24 || e.x > lvlW + 24) {
        e.alive = false;
        return;
      }

      // 掉出屏幕下方（一般不发生）→ 自毁
      if (e.y > 260) {
        e.alive = false;
      }
    },

    hitByBullet(w: World, bullet: Bullet): boolean {
      if (!e.alive) return true;
      const dmg = Math.max(1, Number(bullet && bullet.dmg) || 1);
      e.hp -= dmg;
      flash = 6;
      if (e.hp <= 0) {
        e.hp = 0;
        e.alive = false;
        w.spawnFx('boom', e.x, e.y);
        // 掉武器胶囊：优先用 world.nextWeapon() 轮换
        const wid = typeof w.nextWeapon === 'function' ? w.nextWeapon() : undefined;
        w.spawnItem('weapon', e.x, e.y, wid);
        w.score(RULES.SCORE.pod, e.x, e.y);
        w.audio.play('boom');
        return true;
      }
      return true;
    },

    draw(r: Renderer, cam: Camera, atlas: Atlas): void {
      const f = atlas['enemy/pod'];
      if (!f) return;
      const sx = cam.toScreenX(e.x) - f.ax;
      // 视觉浮动：sin(frame * 0.1) * 2（frame 来自最近一次 update 记下的 world.frame）；不写回 e.y
      const b = Math.round(Math.sin(lastFrame * BOB_SPEED) * BOB_AMP);
      const sy = cam.toScreenY(e.y) - f.ay + b;
      const alpha = flash > 0 && (flash % 2 === 0);
      r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { alpha });
    },
  };

  // 不定义 onStomp：飞行舱不可踩（且不伤玩家，只有子弹能击落）
  return e;
}
