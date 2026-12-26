// 道具（Agent C）：蘑菇 / 火花 / 星星 / 1UP / 武器胶囊。
//
// 坐标约定：脚底中心 (x, y)，包围盒 = { x - w/2, y - h, w, h }。
// 生成点 (x, y) 通常是「冒出它的方块顶面中心」（world 传入 cx, topY）。
//
// 生命周期：
//  1) emerge 阶段（ITEM.EMERGE_FRAMES 帧）：
//     - 不可被拾取、不移动、不受重力
//     - 视觉上从方块里向上冒出：draw 时整体下移 (emerge/EMERGE_FRAMES)*16，循环结束后全露出
//     - 逻辑 y 一开始就在方块顶面（脚底中心 = topY），所以 emerge 结束时正好站在方块上
//  2) 激活后按 kind 行为：
//     - mushroom / oneup：vx = ITEM.MUSHROOM_SPEED * facing(+1)，重力 0.35，撞墙转身，会掉下平台 / 掉坑消失
//     - star：vx = ITEM.STAR_SPEED * (+1)，重力 0.3，落地 vy = ITEM.STAR_BOUNCE(-3)（一直弹），撞墙转身
//     - flower / weapon：静止悬浮（无重力），可直接拾取
//  3) 拾取：与玩家包围盒重叠（emerge 结束后才判定）
//     mushroom → player.grow(world)（大身只加分）；flower → setWeapon('flame')；
//     star → startStar(world)；oneup → addOneUp()；weapon → setWeapon(weaponId)
//     同时 world.score(1000, x, y) 并播放对应音效；alive = false。
//
// 瓦片碰撞：只用 world.level.solidAtPx（不依赖 physics.ts）。

import { ITEM, PLAYER, RULES, TILE } from './constants.ts';
import type { World, Item, ItemKind, WeaponId, Player, Renderer, Camera, Atlas, Level } from './types.ts';

/** 道具包围盒 16×16 */
const ITEM_SIZE = 16;
/** 蘑菇/1UP 重力 */
const WALK_GRAVITY = 0.35;
/** 星星重力 */
const STAR_GRAVITY = 0.3;
/** 冒出阶段视觉下移的像素量（看起来像从方块里升上来） */
const EMERGE_HIDE_PX = 16;
/** 掉出屏幕（坑）判定 */
const PIT_Y = 240;

const FRAME_BY_KIND: Record<ItemKind, string> = {
  mushroom: 'item/mushroom',
  flower: 'item/flower',
  star: 'item/star',
  oneup: 'item/oneup',
  weapon: 'item/weapon_capsule',
};

// ---------------- 私有小工具 ----------------

function tileSolid(level: Level, tx: number, ty: number): boolean {
  return level.solidAtPx(tx * TILE + TILE / 2, ty * TILE + TILE / 2);
}

/** 矩形覆盖范围内是否有实心瓦片 */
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

function boxesOverlap(ax: number, ay: number, aw: number, ah: number,
                      bx: number, by: number, bw: number, bh: number): boolean {
  return ax - aw / 2 < bx + bw / 2 && ax + aw / 2 > bx - bw / 2 &&
         ay - ah < by && ay > by - bh;
}

/** 可选调用（缺方法时静默跳过） */
function callMaybe(obj: any, method: string, ...args: any[]): void {
  if (obj && typeof obj[method] === 'function') {
    try { obj[method](...args); } catch { /* 防御 */ }
  }
}

/** 玩家是否还能拾取（未死亡） */
function playerActive(p: Player | undefined | null): p is Player {
  if (!p) return false;
  const anyP = p as any;
  if (anyP.dead) return false;
  if (anyP.alive === false) return false;
  return Number.isFinite(anyP.x) && Number.isFinite(anyP.y);
}

// ---------------- 工厂 ----------------

export function createItem(world: World, kind: ItemKind, x: number, y: number, weaponId?: WeaponId): Item {
  const id = world.nextId();
  /** 武器胶囊的道具 id：显式传入 > world.nextWeapon() > 'spread' 兜底 */
  const wid: WeaponId | undefined = kind === 'weapon'
    ? (weaponId ?? (typeof world.nextWeapon === 'function' ? world.nextWeapon() : 'spread'))
    : undefined;

  let facing: -1 | 1 = 1;

  const e: Item = {
    id,
    kind: 'item',
    itemType: kind,
    weaponId: wid,
    emerge: ITEM.EMERGE_FRAMES,
    x, y,
    w: ITEM_SIZE,
    h: ITEM_SIZE,
    vx: 0,
    vy: 0,
    alive: true,
    facing,

    update(w: World): void {
      if (!e.alive) return;

      // ---- 冒出阶段：不动、不可拾取 ----
      if (e.emerge > 0) {
        e.emerge--;
        e.vx = 0; e.vy = 0;
        return;
      }

      // ---- 激活后的运动 ----
      facing = e.facing;
      if (e.itemType === 'mushroom' || e.itemType === 'oneup') {
        e.vx = ITEM.MUSHROOM_SPEED * facing;
        moveWalk(w, e, facing, WALK_GRAVITY, false);
      } else if (e.itemType === 'star') {
        e.vx = ITEM.STAR_SPEED * facing;
        moveWalk(w, e, facing, STAR_GRAVITY, true);
      } else {
        // flower / weapon：静止悬浮
        e.vx = 0; e.vy = 0;
      }

      // ---- 掉出屏幕（坑）→ 消失 ----
      if (e.y > PIT_Y) {
        e.alive = false;
        return;
      }

      // ---- 拾取 ----
      const p = w.player;
      if (playerActive(p)) {
        const pw = Number.isFinite(p.w) ? p.w : PLAYER.W;
        const ph = Number.isFinite(p.h) ? p.h : PLAYER.H_SMALL;
        if (boxesOverlap(e.x, e.y, e.w, e.h, p.x, p.y, pw, ph)) {
          applyPickup(w, p, e, wid);
          e.alive = false;
        }
      }
    },

    draw(r: Renderer, cam: Camera, atlas: Atlas): void {
      const name = FRAME_BY_KIND[e.itemType] || 'item/mushroom';
      const f = atlas[name] || atlas['item/mushroom'];
      if (!f) return;
      const sx = cam.toScreenX(e.x) - f.ax;
      let sy = cam.toScreenY(e.y) - f.ay;
      let alpha = false;
      if (e.emerge > 0) {
        // 冒出动画：从方块里向上滑出（视觉偏移）+ 半透明（提示「不可拾取」）
        const k = Math.max(0, Math.min(1, e.emerge / ITEM.EMERGE_FRAMES));
        sy += Math.round(k * EMERGE_HIDE_PX);
        alpha = true;
      } else if (e.itemType === 'weapon') {
        // 胶囊轻微上下浮动（仅视觉）
        sy += Math.round(Math.sin(cam.x * 0.05 + e.id) * 1);
      }
      r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { alpha });
    },
  };

  return e;
}

/**
 * 行走类道具（蘑菇/1UP/星星）的分轴移动 + 瓦片碰撞。
 *  - X：先移动；若与实心相交则回退并转身
 *  - Y：加重力移动；落地贴齐瓦片顶（星星落地反弹 vy=STAR_BOUNCE）；顶头 vy=0
 *  - 不回头（不会自动朝玩家），掉出平台边缘会继续下落
 */
function moveWalk(w: World, e: Item, facing: -1 | 1, gravity: number, bounce: boolean): void {
  const lvl = w.level;

  // ---- X 轴 ----
  const nx = e.x + e.vx;
  if (e.vx !== 0 && rectSolid(lvl, nx - e.w / 2, e.y - e.h + 0.5, e.w, e.h - 1)) {
    // 撞墙：收回位移并转身（下一步往反方向走）
    const back = nx - e.vx;
    if (!rectSolid(lvl, back - e.w / 2, e.y - e.h + 0.5, e.w, e.h - 1)) e.x = back;
    facing = (facing === 1 ? -1 : 1) as -1 | 1;
    e.facing = facing;
    e.vx = 0;
  } else {
    e.x = nx;
  }
  // 供测试/外部读取当前方向
  e.facing = facing;

  // ---- Y 轴 ----
  e.vy = Math.min(e.vy + gravity, PLAYER.MAX_FALL);
  const ny = e.y + e.vy;
  if (e.vy >= 0) {
    // 下落：检查脚底下一行瓦片
    const ty = Math.floor(ny / TILE);
    const tx0 = Math.floor((e.x - e.w / 2 + 0.5) / TILE);
    const tx1 = Math.floor((e.x + e.w / 2 - 0.5) / TILE);
    let landed = false;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tileSolid(lvl, tx, ty)) { landed = true; break; }
    }
    if (landed) {
      e.y = ty * TILE;
      // 星星：落地反弹；蘑菇：停下
      e.vy = bounce ? ITEM.STAR_BOUNCE : 0;
      if (!bounce) {
        // 蘑菇/1UP 落地后保持水平速度（由 update 重设）
        e.vx = ITEM.MUSHROOM_SPEED * facing;
      }
    } else {
      e.y = ny;
    }
  } else {
    // 上升（星星反弹 / 被顶起）：检查头顶
    const ty = Math.floor((ny - e.h) / TILE);
    const tx0 = Math.floor((e.x - e.w / 2 + 0.5) / TILE);
    const tx1 = Math.floor((e.x + e.w / 2 - 0.5) / TILE);
    let bumped = false;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tileSolid(lvl, tx, ty)) { bumped = true; break; }
    }
    if (bumped) { e.vy = 0; e.y = (ty + 1) * TILE + e.h; }
    else { e.y = ny; }
  }
}

/** 应用拾取效果（含计分与音效） */
function applyPickup(w: World, p: Player, e: Item, wid: WeaponId | undefined): void {
  switch (e.itemType) {
    case 'mushroom': {
      // 真实 Player.grow 在「真正变大」时会自己播 powerup_big；已是大身时它只加分不播音。
      // 这里只在 grow 不会播音的情况下补播，保证恰好响一次。
      const wasBig = !!(p as any).big;
      const hasGrow = typeof (p as any).grow === 'function';
      callMaybe(p, 'grow', w);
      if (wasBig || !hasGrow) w.audio.play('powerup_big');
      break;
    }
    case 'flower':
      callMaybe(p, 'setWeapon', w, 'flame');
      w.audio.play('weapon');
      break;
    case 'star':
      callMaybe(p, 'startStar', w);
      w.audio.play('powerup');
      break;
    case 'oneup':
      if (typeof w.addOneUp === 'function') w.addOneUp();
      w.audio.play('oneup');
      break;
    case 'weapon':
      callMaybe(p, 'setWeapon', w, wid || 'normal');
      w.audio.play('weapon');
      break;
  }
  w.score(RULES.SCORE.item, e.x, e.y);
}

export { rectSolid, tileSolid, boxesOverlap };
