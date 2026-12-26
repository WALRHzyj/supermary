// 蘑菇怪 Goomba（玛丽系，可踩）：水平行走、受重力、撞墙转身、走出平台边缘会掉下去。
// 被踩 → 变扁 20 帧后消失；被子弹击中 → 立刻爆炸。
// 只通过 World 接口与外部交互（import type），不导入任何运行时类。
import type { World, Enemy, Bullet, Renderer, Camera, Atlas, Frame } from '../types.ts';
import { ENEMY } from '../constants.ts';
import { moveAndCollide } from '../physics.ts';

/** 重力（px/帧²）：与玩家的下落重力一致 */
const GRAVITY = 0.44;
/** 最大下落速度 */
const MAX_FALL = 4.5;
/** 变扁后停留帧数 */
const FLAT_FRAMES = 20;
/** 行走动画每帧切换间隔（帧） */
const WALK_ANIM_FRAMES = 10;
/** 休眠时玩家靠近多少像素内自动激活 */
const ACTIVATE_PLAYER_DIST = 160;
/** 被子弹/壳打死的得分 */
const KILL_SCORE = 100;

const WALK_FRAMES = ['enemy/goomba_walk_0', 'enemy/goomba_walk_1'];
const FLAT_FRAME = 'enemy/goomba_flat';

/** Goomba 内部状态（额外字段挂在 Enemy 对象上，类型用交叉类型描述） */
export interface GoombaEnemy extends Enemy {
  enemyType: 'goomba';
  /** 'walk' 行走 | 'flat' 被踩扁（计时中）| 'dead' 已死 */
  state: 'walk' | 'flat' | 'dead';
  /** 变扁后剩余帧数（>0 时画扁帧） */
  flatTimer: number;
  /** 动画计时 */
  animT: number;
  dormant: boolean;
}

function pickFrame(atlas: Atlas | undefined, name: string, fallback: string): Frame | undefined {
  if (!atlas) return undefined;
  return atlas[name] ?? atlas[fallback];
}

/** 休眠中的激活判定：镜头右缘越过 x - ACTIVATE_MARGIN，或玩家距离 < 160px */
function shouldActivate(world: World, self: GoombaEnemy): boolean {
  if (world.cam.viewRight > self.x - ENEMY.ACTIVATE_MARGIN) return true;
  const p = world.player as any;
  if (p && typeof p.x === 'number' && typeof p.y === 'number') {
    const dx = p.x - self.x, dy = p.y - self.y;
    if (dx * dx + dy * dy < ACTIVATE_PLAYER_DIST * ACTIVATE_PLAYER_DIST) return true;
  }
  return false;
}

function goombaUpdate(this: GoombaEnemy, world: World): void {
  if (!this.alive) return;

  // ---- 变扁计时（被踩后；dormant 在此状态下仅表示「不参与碰撞」，不再做休眠激活） ----
  if (this.state === 'flat') {
    this.flatTimer--;
    if (this.flatTimer <= 0) {
      this.alive = false;
      this.state = 'dead';
    }
    return;
  }

  // ---- 休眠 ----
  if (this.dormant) {
    if (!shouldActivate(world, this)) return;
    this.dormant = false;
  }

  // ---- 行走 ----
  this.vx = ENEMY.GOOMBA_SPEED * this.facing;
  this.vy = Math.min(this.vy + GRAVITY, MAX_FALL);

  const res = moveAndCollide(world.level, this.x, this.y, this.w, this.h, this.vx, this.vy);
  this.x = res.x;
  this.y = res.y;

  if (res.hitLeft) {
    this.facing = 1;
    this.vx = ENEMY.GOOMBA_SPEED;
  } else if (res.hitRight) {
    this.facing = -1;
    this.vx = -ENEMY.GOOMBA_SPEED;
  }
  if (res.hitBottom) {
    this.vy = 0;
  } else if (res.hitTop) {
    this.vy = 0;
  }

  // 行走动画：每 10 帧切换
  this.animT = (this.animT + 1) % (WALK_ANIM_FRAMES * WALK_FRAMES.length);

  // 掉出世界（world 也会回收，这里兜底）
  if (this.y > 300) this.alive = false;
}

function goombaOnStomp(this: GoombaEnemy, world: World): boolean {
  if (!this.alive || this.state !== 'walk') return false;
  this.state = 'flat';
  this.flatTimer = FLAT_FRAMES;
  this.vx = 0;
  this.vy = 0;
  // 变扁期间不参与玩家碰撞（world 会跳过 dormant 敌人），避免玩家撞到「尸体」受伤
  this.dormant = true;
  world.score(ENEMY.GOOMBA_STOMP_SCORE, this.x, this.y);
  world.audio.play('stomp');
  return true;
}

function goombaHitByBullet(this: GoombaEnemy, world: World, _bullet: Bullet): boolean {
  if (!this.alive) return true;
  // 被踩扁过程中也能被子弹补掉
  this.alive = false;
  this.state = 'dead';
  this.hp = 0;
  world.spawnFx('boom', this.x, this.y - 8);
  world.score(KILL_SCORE, this.x, this.y);
  world.audio.play('boom');
  return true;
}

function goombaDraw(this: GoombaEnemy, r: Renderer, cam: Camera, atlas: Atlas): void {
  const camAny = cam as any;
  const bx = this.x - this.w / 2, by = this.y - this.h;
  if (typeof camAny.visible === 'function' && !camAny.visible(bx, by, this.w, this.h)) return;

  let f: Frame | undefined;
  if (this.state === 'flat' || this.flatTimer > 0) {
    f = pickFrame(atlas, FLAT_FRAME, FLAT_FRAME);
  } else {
    const idx = Math.floor(this.animT / WALK_ANIM_FRAMES) % WALK_FRAMES.length;
    f = pickFrame(atlas, WALK_FRAMES[idx], WALK_FRAMES[0]);
  }
  if (!f) return;
  const sx = cam.toScreenX(this.x) - f.ax;
  const sy = cam.toScreenY(this.y) - f.ay;
  // goomba 图集对称，但沿用全项目约定（与 player.ts 一致）：朝左才水平翻转
  r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { flipX: this.facing === -1 });
}

/**
 * 创建蘑菇怪。
 * @param x 脚底中心世界 x
 * @param y 脚底世界 y
 * @param dir 初始朝向：-1 左（默认），1 右
 * @param opts.dormant 为 true 时原地不动，直到进入镜头或玩家靠近才激活
 */
export function createGoomba(world: World, x: number, y: number, dir: -1 | 1 = -1, opts?: { dormant?: boolean }): Enemy {
  const self: GoombaEnemy = {
    id: world.nextId(),
    kind: 'enemy',
    enemyType: 'goomba',
    family: 'mario',
    stompable: true,
    hp: 1,
    x, y,
    w: 14,
    h: 14,
    vx: ENEMY.GOOMBA_SPEED * dir,
    vy: 0,
    alive: true,
    facing: dir,
    state: 'walk',
    flatTimer: 0,
    animT: 0,
    dormant: opts?.dormant === true,
    update: goombaUpdate,
    draw: goombaDraw,
    onStomp: goombaOnStomp,
    hitByBullet: goombaHitByBullet,
  };
  return self;
}
