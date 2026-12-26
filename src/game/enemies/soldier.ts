// 跑步兵（魂斗罗系 / Agent C）：
//  - family 'contra'，stompable false，w=14 h=24，HP = ENEMY.SOLDIER_HP(3)
//  - 朝玩家水平跑来（遇墙转身，受重力，可掉下平台 / 掉坑）
//  - 每隔 ENEMY.SOLDIER_FIRE_INTERVAL ± 30 帧朝玩家胸口射一发敌方子弹（玩家在镜头内或 ~200px 内才开火）
//  - 被子弹命中：掉血 + 受击闪 6 帧；hp<=0 → 爆炸 + 200 分
//  - 与玩家接触（不可踩）→ 玩家受伤：优先 player.hurt(w,'enemy')（大身掉甲/受伤无敌与 world 一致），
//    无 hurt() 时回退 world.killPlayer('enemy')；玩家无敌时跳过
//
// 坐标约定：脚底中心 (x, y)，包围盒 = { x - w/2, y - h, w, h }。
// 瓦片碰撞：只用 world.level.solidAtPx(tx*16+8, ty*16+8) 做分轴解算（不依赖 physics.ts）。

import { ENEMY, PLAYER, RULES, TILE } from '../constants.ts';
import type { World, Enemy, Bullet, Player, Renderer, Camera, Atlas, Level } from '../types.ts';

/** 重力（px/帧²） */
const GRAVITY = 0.35;
/** 射击间隔抖动 ± 帧 */
const FIRE_JITTER = 30;
/** 玩家距离阈值（除非玩家在镜头内） */
const SIGHT_RANGE = 200;
/** 受击闪烁帧数 */
const FLASH_FRAMES = 6;
/** 枪口偏移（胸口高度） */
const MUZZLE_DX = 6;
const MUZZLE_DY = 12;
/** 子弹朝玩家胸口瞄准的偏移 */
const CHEST_DY = 12;
/** 撞墙转身后的锁定时长（期间不立刻回头追人，避免贴墙抖动） */
const TURN_LOCK = 24;

// ---------------- 小工具（本模块内私有） ----------------

/** 瓦片 (tx, ty) 是否实心（按契约走 solidAtPx） */
function tileSolid(level: Level, tx: number, ty: number): boolean {
  return level.solidAtPx(tx * TILE + TILE / 2, ty * TILE + TILE / 2);
}

/** 玩家是否无敌（防御式读取：缺方法/字段也不抛错） */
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

/** 矩形是否与实心瓦片重叠（按包围盒内覆盖的瓦片逐个探测） */
function rectSolid(level: Level, bx: number, by: number, bw: number, bh: number): boolean {
  const tx0 = Math.floor(bx / TILE), tx1 = Math.floor((bx + bw - 0.001) / TILE);
  const ty0 = Math.floor(by / TILE), ty1 = Math.floor((by + bh - 0.001) / TILE);
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tileSolid(level, tx, ty)) return true;
    }
  }
  return false;
}

/** 两个包围盒是否相交（实体脚底中心 → 包围盒） */
function boxesOverlap(ax: number, ay: number, aw: number, ah: number,
                      bx: number, by: number, bw: number, bh: number): boolean {
  return ax - aw / 2 < bx + bw / 2 && ax + aw / 2 > bx - bw / 2 &&
         ay - ah < by && ay > by - bh;
}

/** 玩家是否在镜头内或距 (x, y) 约 SIGHT_RANGE 内 */
function canSeePlayer(world: World, x: number, y: number): boolean {
  const p = world.player;
  if (!p) return false;
  if (Math.hypot(p.x - x, p.y - y) <= SIGHT_RANGE) return true;
  const cam = world.cam;
  if (!cam) return false;
  return p.x >= cam.viewLeft - 16 && p.x <= cam.viewRight + 16 &&
         p.y >= cam.y - 16 && p.y <= cam.y + cam.viewH + 16;
}

// ---------------- 工厂 ----------------

export function createSoldier(world: World, x: number, y: number, dir: -1 | 1 = -1): Enemy {
  const id = world.nextId();

  // 确定性伪随机（按 id 播种），测试可复现
  let randState = ((id + 1) * 2654435761) >>> 0;
  const rand = (): number => {
    randState = (randState * 1664525 + 1013904223) >>> 0;
    return randState / 4294967296;
  };

  const fireMin = Math.max(20, ENEMY.SOLDIER_FIRE_INTERVAL - FIRE_JITTER);
  const fireMax = ENEMY.SOLDIER_FIRE_INTERVAL + FIRE_JITTER;
  const nextFireDelay = (): number => Math.round(fireMin + rand() * (fireMax - fireMin));

  let fireTimer = nextFireDelay();
  let flash = 0;
  let turnLock = 0;
  let walkAnim = 0;

  const e: Enemy = {
    id,
    kind: 'enemy',
    enemyType: 'soldier',
    family: 'contra',
    stompable: false,
    hp: ENEMY.SOLDIER_HP,
    x, y,
    w: 14,
    h: 24,
    vx: 0,
    vy: 0,
    alive: true,
    facing: dir,

    update(w: World): void {
      if (!e.alive) return;
      if (flash > 0) flash--;
      if (turnLock > 0) turnLock--;

      const p = w.player;

      // ---- 水平：朝玩家跑（撞墙后先保持 TURN_LOCK 帧，避免贴墙抖动） ----
      if (p && turnLock <= 0) {
        const toward: -1 | 1 = p.x >= e.x ? 1 : -1;
        if (toward !== e.facing) e.facing = toward;
      }
      e.vx = ENEMY.SOLDIER_SPEED * e.facing;
      const nx = e.x + e.vx;
      // 侧向探测盒：上下各内缩半像素，避免踩在地面上被误判为撞墙
      if (rectSolid(w.level, nx - e.w / 2, e.y - e.h + 0.5, e.w, e.h - 1)) {
        e.vx = 0;
        e.facing = (e.facing === 1 ? -1 : 1) as -1 | 1;
        turnLock = TURN_LOCK;
      } else {
        e.x = nx;
        walkAnim += Math.abs(e.vx);
      }

      // ---- 垂直：重力 + 落地 ----
      e.vy = Math.min(e.vy + GRAVITY, PLAYER.MAX_FALL);
      const ny = e.y + e.vy;
      if (e.vy >= 0) {
        // 下落/站立：检查脚底所在瓦片行
        const ty = Math.floor(ny / TILE);
        const tx0 = Math.floor((e.x - e.w / 2 + 0.5) / TILE);
        const tx1 = Math.floor((e.x + e.w / 2 - 0.5) / TILE);
        let landed = false;
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tileSolid(w.level, tx, ty)) { landed = true; break; }
        }
        if (landed) {
          e.y = ty * TILE;
          e.vy = 0;
        } else {
          e.y = ny;
        }
      } else {
        // 上升：检查头顶瓦片行
        const ty = Math.floor((ny - e.h) / TILE);
        const tx0 = Math.floor((e.x - e.w / 2 + 0.5) / TILE);
        const tx1 = Math.floor((e.x + e.w / 2 - 0.5) / TILE);
        let bumped = false;
        for (let tx = tx0; tx <= tx1; tx++) {
          if (tileSolid(w.level, tx, ty)) { bumped = true; break; }
        }
        if (bumped) {
          e.vy = 0;
        } else {
          e.y = ny;
        }
      }

      // ---- 侧面/踩踏接触：玩家受伤（不可踩；无敌时跳过） ----
      // 契约要求直接 world.killPlayer('enemy')；若玩家实现了 hurt()（重装护甲/受伤无敌），
      // 优先走 hurt() 以与 world.resolveCollisions 的语义一致（大身掉甲而非秒杀）。
      if (p && p.alive !== false && !p.dead && Number.isFinite(p.x) && Number.isFinite(p.y) && !playerInvincible(p)) {
        const pw = Number.isFinite(p.w) ? p.w : 12;
        const ph = Number.isFinite(p.h) ? p.h : 16;
        if (boxesOverlap(e.x, e.y, e.w, e.h, p.x, p.y, pw, ph)) {
          if (typeof (p as any).hurt === 'function') (p as any).hurt(w, 'enemy');
          else w.killPlayer('enemy');
          return;
        }
      }

      // ---- 开火 ----
      fireTimer--;
      if (fireTimer <= 0) {
        fireTimer = nextFireDelay();
        if (p && canSeePlayer(w, e.x, e.y)) {
          const mx = e.x + e.facing * MUZZLE_DX;
          const my = e.y - MUZZLE_DY;
          // 直瞄玩家胸口 (player.x, player.y - 12)，归一化 × SOLDIER_BULLET_SPEED
          let dx = p.x - mx, dy = (p.y - CHEST_DY) - my;
          const len = Math.hypot(dx, dy);
          if (len < 0.0001) { dx = e.facing; dy = 0; } else { dx /= len; dy /= len; }
          w.spawnBullet({
            owner: 'enemy',
            x: mx, y: my,
            vx: dx * ENEMY.SOLDIER_BULLET_SPEED,
            vy: dy * ENEMY.SOLDIER_BULLET_SPEED,
            frame: 'bullet/enemy',
            sourceId: e.id,
          });
          w.audio.play('fire_enemy');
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
        w.spawnFx('boom', e.x, e.y - 12);
        w.score(RULES.SCORE.soldier, e.x, e.y);
        w.audio.play('boom');
        return true;
      }
      return true;
    },

    draw(r: Renderer, cam: Camera, atlas: Atlas): void {
      const idx = Math.floor(walkAnim / 8) % 2;
      const name = `enemy/soldier_run_${idx}`;
      const f = atlas[name] || atlas['enemy/soldier_run_0'];
      if (!f) return;
      const sx = cam.toScreenX(e.x) - f.ax;
      const sy = cam.toScreenY(e.y) - f.ay;
      // 受击闪烁：6 帧内隔帧闪烁（用 alpha 近似，不改调色板）
      const alpha = flash > 0 && (flash % 2 === 0);
      r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { flipX: e.facing === -1, alpha });
    },
  };

  // 注：不定义 onStomp —— 玩家把非 stompable 敌人当伤害处理。
  return e;
}

export { rectSolid, tileSolid, playerInvincible, boxesOverlap };
