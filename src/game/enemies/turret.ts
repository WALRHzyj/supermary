// 炮台（魂斗罗系 / Agent C）：
//  - family 'contra'，stompable false，w=14 h=14，固定不动（脚底贴在调用者给的 (x,y) 上，无重力）
//  - 休眠：玩家距其 <= 170px 且尚未启动过时保持休眠（不开火、不进行接触判定）；启动后不再休眠
//  - 连发：一轮 ENEMY.TURRET_BURST(3) 发，每 10 帧一发；一轮打完等 ENEMY.TURRET_FIRE_INTERVAL 帧再开始下一轮
//  - 瞄准：从炮口 (x, y-8) 指向玩家胸口 (player.x, player.y-10)，归一化 × ENEMY.TURRET_BULLET_SPEED
//  - 连发期间显示 enemy/turret_fire，其余 enemy/turret
//  - HP = ENEMY.TURRET_HP(4)；被打死爆炸 + 300 分
//  - 与玩家接触（不可踩）→ 玩家受伤；玩家无敌时跳过
//
// 坐标约定：脚底中心 (x, y)，包围盒 = { x - w/2, y - h, w, h }。

import { ENEMY, RULES } from '../constants.ts';
import type { World, Enemy, Bullet, Player, Renderer, Camera, Atlas } from '../types.ts';

/** 启动距离（px） */
const ACTIVATE_DIST = 170;
/** 连发间隔（帧） */
const BURST_GAP = 10;
/** 受击闪烁帧数 */
const FLASH_FRAMES = 6;
/** 炮口相对脚底偏移 */
const MUZZLE_DY = 8;
/** 玩家胸口相对脚底偏移 */
const CHEST_DY = 10;

function playerInvincible(p: Player | null | undefined): boolean {
  if (!p) return true;
  const anyP = p as any;
  let inv = false;
  if (typeof anyP.isInvincible === 'function') {
    try { inv = !!anyP.isInvincible.call(p); } catch { inv = false; }
  }
  if (!inv && Number(anyP.invuln) > 0) inv = true;
  if (!inv && (Number(anyP.star) > 0 || anyP.star === true)) inv = true;
  return inv;
}

function boxesOverlap(ax: number, ay: number, aw: number, ah: number,
                      bx: number, by: number, bw: number, bh: number): boolean {
  return ax - aw / 2 < bx + bw / 2 && ax + aw / 2 > bx - bw / 2 &&
         ay - ah < by && ay > by - bh;
}

export function createTurret(world: World, x: number, y: number): Enemy {
  const id = world.nextId();

  let dormant = true;
  /** 本轮剩余待发射数 */
  let burstLeft = 0;
  /** 距下一发（或下一轮开始）的帧数 */
  let fireTimer = 0;
  let flash = 0;
  let fireFlash = 0;

  const e: Enemy = {
    id,
    kind: 'enemy',
    enemyType: 'turret',
    family: 'contra',
    stompable: false,
    dormant: true,
    hp: ENEMY.TURRET_HP,
    x, y,
    w: 14,
    h: 14,
    vx: 0,
    vy: 0,
    alive: true,
    facing: -1,

    update(w: World): void {
      if (!e.alive) return;
      if (flash > 0) flash--;
      if (fireFlash > 0) fireFlash--;

      const p = w.player;
      if (!p) return;

      const dx = p.x - e.x;
      const dy = (p.y - p.h / 2) - (e.y - e.h / 2);
      const dist = Math.hypot(dx, dy);

      // ---- 休眠 → 启动：玩家进入 170px 内立即开始第一轮连发 ----
      if (dormant) {
        if (dist <= ACTIVATE_DIST) {
          dormant = false;
          e.dormant = false;
          burstLeft = ENEMY.TURRET_BURST;
          fireTimer = 1; // 本帧就打出第一发
        } else {
          return;
        }
      }

      // 炮口朝向玩家（仅用于绘制/记录）
      e.facing = dx >= 0 ? 1 : -1;

      // ---- 连发：一轮 TURRET_BURST 发，每发间隔 BURST_GAP；打完后等 TURRET_FIRE_INTERVAL ----
      fireTimer--;
      if (fireTimer <= 0) {
        if (burstLeft <= 0) burstLeft = ENEMY.TURRET_BURST;
        const mx = e.x;
        const my = e.y - MUZZLE_DY;
        // 直瞄玩家胸口 (player.x, player.y - 10)，归一化 × TURRET_BULLET_SPEED
        let ax = p.x - mx, ay = (p.y - CHEST_DY) - my;
        const len = Math.hypot(ax, ay);
        if (len < 0.0001) { ax = dx >= 0 ? 1 : -1; ay = 0; } else { ax /= len; ay /= len; }
        w.spawnBullet({
          owner: 'enemy',
          x: mx, y: my,
          vx: ax * ENEMY.TURRET_BULLET_SPEED,
          vy: ay * ENEMY.TURRET_BULLET_SPEED,
          frame: 'bullet/enemy',
          sourceId: e.id,
        });
        w.audio.play('fire_enemy');
        fireFlash = BURST_GAP;
        burstLeft--;
        fireTimer = burstLeft > 0 ? BURST_GAP : ENEMY.TURRET_FIRE_INTERVAL;
      }

      // ---- 接触伤害（不可踩） ----
      if (p.alive !== false && !p.dead && Number.isFinite(p.x) && Number.isFinite(p.y) && !playerInvincible(p)) {
        const pw = Number.isFinite(p.w) ? p.w : 12;
        const ph = Number.isFinite(p.h) ? p.h : 16;
        if (boxesOverlap(e.x, e.y, e.w, e.h, p.x, p.y, pw, ph)) {
          if (typeof (p as any).hurt === 'function') (p as any).hurt(w, 'enemy');
          else w.killPlayer('enemy');
        }
      }
    },

    hitByBullet(w: World, bullet: Bullet): boolean {
      if (!e.alive) return true;
      const dmg = Math.max(1, Number(bullet && bullet.dmg) || 1);
      e.hp -= dmg;
      flash = FLASH_FRAMES;
      if (e.hp <= 0) {
        e.hp = 0;
        e.alive = false;
        w.spawnFx('boom', e.x, e.y - 8);
        w.score(RULES.SCORE.turret, e.x, e.y);
        w.audio.play('boom');
        return true;
      }
      return true;
    },

    draw(r: Renderer, cam: Camera, atlas: Atlas): void {
      const firing = !dormant && (fireFlash > 0 || burstLeft > 0);
      const name = firing && atlas['enemy/turret_fire'] ? 'enemy/turret_fire' : 'enemy/turret';
      const f = atlas[name] || atlas['enemy/turret'];
      if (!f) return;
      const sx = cam.toScreenX(e.x) - f.ax;
      const sy = cam.toScreenY(e.y) - f.ay;
      const alpha = flash > 0 && (flash % 2 === 0);
      r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { alpha });
    },
  };

  return e;
}

export { playerInvincible, boxesOverlap };
