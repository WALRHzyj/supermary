// 乌龟 Koopa（玛丽系，可踩）：行走状态被踩 → 变壳静止；壳被再踩/被玩家侧撞 → 朝远离玩家方向滑行，
// 滑行壳撞死其他敌人（+300）、碰墙反弹、再被踩 → 停下；被子弹击中 → 死。
// 只通过 World 接口与外部交互（import type），不导入任何运行时类。
import type { World, Enemy, Bullet, Renderer, Camera, Atlas, Frame } from '../types.ts';
import { ENEMY } from '../constants.ts';
import { moveAndCollide } from '../physics.ts';

/** 重力（px/帧²）：与玩家的下落重力一致 */
const GRAVITY = 0.44;
/** 最大下落速度 */
const MAX_FALL = 4.5;
/** 行走动画每帧切换间隔（帧） */
const WALK_ANIM_FRAMES = 10;
/** 休眠时玩家靠近多少像素内自动激活 */
const ACTIVATE_PLAYER_DIST = 160;
/** 被子弹/普通击杀的得分 */
const KILL_SCORE = 100;
/** 滑行壳撞死其他敌人的得分 */
const SHELL_KILL_SCORE = 300;
/** 玩家脚底落在壳顶部多大比例内算「从上方踩」（留给 onStomp，契约值 40%） */
const STOMP_TOP_RATIO = 0.4;
/**
 * world.ts 的 fromAbove 判定：`p.vy > 0 && (p.y - p.vy) <= en.y - en.h * 0.35`。
 * 滑行壳的「不击杀」豁免必须覆盖 world 会当成踩踏的下落区间，用同一个 0.35 系数。
 */
const WORLD_STOMP_RATIO = 0.35;
/**
 * 踩踏/踢壳后的玩家接触免疫窗口（帧）。
 * world.ts 的顺序是「实体 update → 碰撞解算」：踩完/踢完的同一帧与随后回弹的一两帧里，
 * 玩家脚底仍与壳重叠（vy 已变成负的回弹速度，脚底也可能还在壳体内）。
 * 若不做短暂屏蔽：静止壳落地瞬间会被自己的侧撞逻辑立刻再踢一次；
 * 滑行壳会在下一帧 update 里把刚踩它的玩家撞死；
 * 另外 world.resolveCollisions 对非 dormant 的敌人都做接触伤害（且只对 state==='shell'
 * 的龟壳网开一面），所以滑行壳在窗口期还要临时置 dormant=true 让通用碰撞跳过自己。
 * 窗口结束后恢复正常判定。
 */
const CONTACT_LOCK_FRAMES = 6;

const WALK_FRAMES = ['enemy/koopa_walk_0', 'enemy/koopa_walk_1'];
const SHELL_FRAME = 'enemy/koopa_shell';

export type KoopaState = 'walk' | 'shell' | 'slide' | 'dead';

/** Koopa 内部状态（额外字段挂在 Enemy 对象上） */
export interface KoopaEnemy extends Enemy {
  enemyType: 'koopa';
  state: KoopaState;
  /** 动画计时 */
  animT: number;
  /** 滑行方向（仅 state === 'slide' 有效） */
  slideDir: -1 | 1;
  /** 该帧号（含）之前忽略玩家接触：onStomp 触发的踢壳/停壳后短暂免疫 */
  contactLockUntil: number;
  /** 免疫窗口期临时把 dormant 置 true（让 world 的通用碰撞跳过自己）；窗口结束后恢复原值 */
  dormantGuard: boolean;
  /** 进入免疫窗口前的 dormant 原值 */
  dormantBeforeGuard: boolean;
  dormant: boolean;
}

function pickFrame(atlas: Atlas | undefined, name: string, fallback: string): Frame | undefined {
  if (!atlas) return undefined;
  return atlas[name] ?? atlas[fallback];
}

interface PlayerLike {
  x: number; y: number;
  w?: number; h?: number;
  vx?: number; vy?: number;
  facing?: -1 | 1;
  star?: number;
  invuln?: number;
  isInvincible?: () => boolean;
}

function getPlayer(world: World): PlayerLike | null {
  const p = (world as any).player as PlayerLike | undefined;
  if (!p || typeof p.x !== 'number' || typeof p.y !== 'number') return null;
  return p;
}

function playerSize(p: PlayerLike): { w: number; h: number } {
  return {
    w: typeof p.w === 'number' ? p.w : 12,
    h: typeof p.h === 'number' ? p.h : 16,
  };
}

/** 自身盒是否与玩家盒重叠 */
function overlapsPlayer(self: KoopaEnemy, p: PlayerLike): boolean {
  const { w: pw, h: ph } = playerSize(p);
  const bx = self.x - self.w / 2, by = self.y - self.h;
  const px = p.x - pw / 2, py = p.y - ph;
  return bx < px + pw && bx + self.w > px && by < py + ph && by + self.h > py;
}

/**
 * 这次接触是否属于「从上方踩」（应留给 onStomp，不由 update 处理）。
 *  1. 下落中，且上一帧脚底在壳上部 35% 线以上 —— 与 world.ts 的 fromAbove 判定一致；
 *  2. 本轮 update 的脚底仍在壳上部 40% 区域内 —— 契约要求的「上部 40%」判定
 *     （回弹帧 vy ≤ 0 时脚底也贴着壳顶，同样归为上方接触）。
 * 刚踩完/踢完的其余重叠帧由 contactLockUntil + dormant 临时标记处理（见 armContactLock）。
 */
function isFromAbove(self: KoopaEnemy, p: PlayerLike): boolean {
  const vy = typeof p.vy === 'number' ? p.vy : 0;
  const top = self.y - self.h;
  if (vy > 0 && p.y - vy <= self.y - self.h * WORLD_STOMP_RATIO) return true;
  return p.y <= top + self.h * STOMP_TOP_RATIO;
}

/** 玩家是否无敌（星星 / 受击无敌 / 调试无敌） */
function playerInvincible(p: PlayerLike): boolean {
  try {
    if (typeof p.isInvincible === 'function' && p.isInvincible()) return true;
  } catch { /* 忽略：防御性调用 */ }
  if ((p.star ?? 0) > 0) return true;
  if ((p.invuln ?? 0) > 0) return true;
  return false;
}

/** 休眠中的激活判定：镜头右缘越过 x - ACTIVATE_MARGIN，或玩家距离 < 160px */
function shouldActivate(world: World, self: KoopaEnemy): boolean {
  if (world.cam.viewRight > self.x - ENEMY.ACTIVATE_MARGIN) return true;
  const p = getPlayer(world);
  if (p) {
    const dx = p.x - self.x, dy = p.y - self.y;
    if (dx * dx + dy * dy < ACTIVATE_PLAYER_DIST * ACTIVATE_PLAYER_DIST) return true;
  }
  return false;
}

/** 踢壳方向：朝远离玩家的一侧；x 完全相等时用玩家朝向取反 */
function kickDirection(self: KoopaEnemy, p: PlayerLike | null): -1 | 1 {
  if (!p || self.x === p.x) {
    const f = p && (p.facing === 1 || p.facing === -1) ? p.facing : 1;
    return (f === 1 ? -1 : 1);
  }
  return self.x > p.x ? 1 : -1;
}

/**
 * 侧撞踢壳时把壳从玩家盒里挪出去（最多挪动重叠的那几像素，受地形阻挡），
 * 避免同一帧里 world 的通用碰撞把这次接触当成「滑行壳撞玩家」而误伤。
 * @returns 是否已完全脱离玩家包围盒；被墙挡住时返回 false（调用方应放弃本次踢壳）
 */
function nudgeOutOfPlayer(self: KoopaEnemy, world: World, p: PlayerLike, dir: -1 | 1): boolean {
  const { w: pw } = playerSize(p);
  const pLeft = p.x - pw / 2, pRight = p.x + pw / 2;
  let dx = 0;
  if (dir === 1) {
    // 向右滑：壳左缘应 >= 玩家右缘
    const want = pRight + self.w / 2 + 0.01;
    if (self.x < want) dx = want - self.x;
  } else {
    // 向左滑：壳右缘应 <= 玩家左缘
    const want = pLeft - self.w / 2 - 0.01;
    if (self.x > want) dx = want - self.x;
  }
  if (dx !== 0) {
    const res = moveAndCollide(world.level, self.x, self.y, self.w, self.h, dx, 0);
    self.x = res.x;
  }
  return !overlapsPlayer(self, p);
}

/** 开始滑行 */
function startSlide(self: KoopaEnemy, world: World, dir: -1 | 1): void {
  self.state = 'slide';
  self.slideDir = dir;
  self.facing = dir;
  self.vx = ENEMY.SHELL_SPEED * dir;
  armContactLock(self, world);
}

/**
 * 开启踩踏/踢壳后的短暂接触免疫：窗口内本模块不按侧面接触处理玩家，
 * 同时临时把 dormant 置 true，让 world.resolveCollisions 的通用接触伤害也跳过自己
 * （world 只对 state==='shell' 的龟壳网开一面，滑行壳在回弹帧会误伤刚踩它的玩家）。
 * 注意：这里的 dormant 只是「不参与玩家碰撞」的临时标记，不是未激活；
 * 窗口结束后由 koopaUpdate 恢复原值。
 */
function armContactLock(self: KoopaEnemy, world: World): void {
  self.contactLockUntil = world.frame + CONTACT_LOCK_FRAMES;
  if (!self.dormantGuard) {
    self.dormantBeforeGuard = self.dormant;
    self.dormantGuard = true;
    self.dormant = true;
  }
}

function koopaUpdate(this: KoopaEnemy, world: World): void {
  if (!this.alive) return;

  // ---- 接触免疫窗口到期 → 恢复 dormant 原值 ----
  if (this.dormantGuard && world.frame > this.contactLockUntil) {
    this.dormant = this.dormantBeforeGuard;
    this.dormantGuard = false;
  }

  // ---- 休眠（未激活）----
  // 免疫窗口期内 this.dormant 是临时标记，不能拿来做休眠激活判定
  if (this.dormant && !this.dormantGuard) {
    if (!shouldActivate(world, this)) return;
    this.dormant = false;
  }

  const p = getPlayer(world);

  // ---- 行走 ----
  if (this.state === 'walk') {
    this.vx = ENEMY.KOOPA_SPEED * this.facing;
    this.vy = Math.min(this.vy + GRAVITY, MAX_FALL);
    const res = moveAndCollide(world.level, this.x, this.y, this.w, this.h, this.vx, this.vy);
    this.x = res.x;
    this.y = res.y;
    if (res.hitLeft) {
      this.facing = 1;
      this.vx = ENEMY.KOOPA_SPEED;
    } else if (res.hitRight) {
      this.facing = -1;
      this.vx = -ENEMY.KOOPA_SPEED;
    }
    if (res.hitBottom || res.hitTop) this.vy = 0;
    this.animT = (this.animT + 1) % (WALK_ANIM_FRAMES * WALK_FRAMES.length);
    if (this.y > 300) this.alive = false;
    return;
  }

  // ---- 静止壳 ----
  if (this.state === 'shell') {
    // 仍受重力（地面被破坏/在空中的壳会掉下去）
    this.vx = 0;
    this.vy = Math.min(this.vy + GRAVITY, MAX_FALL);
    const res = moveAndCollide(world.level, this.x, this.y, this.w, this.h, 0, this.vy);
    this.x = res.x;
    this.y = res.y;
    if (res.hitBottom || res.hitTop) this.vy = 0;
    if (this.y > 300) this.alive = false;

    // 玩家从侧面碰到静止壳 → 踢出去（从上方踩的情况留给 onStomp）
    if (p && world.frame > this.contactLockUntil && overlapsPlayer(this, p) && !isFromAbove(this, p)) {
      const dir = kickDirection(this, p);
      // 先试着把壳从玩家盒里挪出去（受地形阻挡）；挪不出去说明壳被墙卡住，本次不踢，
      // 否则滑行壳会在同一帧的通用碰撞里把玩家误伤。
      const prevX = this.x;
      if (nudgeOutOfPlayer(this, world, p, dir)) {
        startSlide(this, world, dir);
        world.score(ENEMY.KOOPA_KICK_SCORE, this.x, this.y);
        world.audio.play('kick');
      } else {
        this.x = prevX;
      }
    }
    return;
  }

  // ---- 滑行的壳 ----
  if (this.state === 'slide') {
    this.vx = ENEMY.SHELL_SPEED * this.slideDir;
    this.facing = this.slideDir;
    this.vy = Math.min(this.vy + GRAVITY, MAX_FALL);
    const res = moveAndCollide(world.level, this.x, this.y, this.w, this.h, this.vx, this.vy);
    this.x = res.x;
    this.y = res.y;
    if (res.hitLeft) {
      this.slideDir = 1;
      this.facing = 1;
      this.vx = ENEMY.SHELL_SPEED;
      world.audio.play('shell_hit');
    } else if (res.hitRight) {
      this.slideDir = -1;
      this.facing = -1;
      this.vx = -ENEMY.SHELL_SPEED;
      world.audio.play('shell_hit');
    }
    if (res.hitBottom || res.hitTop) this.vy = 0;
    if (this.y > 300) { this.alive = false; return; }

    // 撞死其他敌人
    const list = (world as any).entities;
    if (Array.isArray(list)) {
      const bx = this.x - this.w / 2, by = this.y - this.h;
      for (const other of list as Enemy[]) {
        if (other === this || !other || !other.alive || other.kind !== 'enemy') continue;
        const obx = other.x - other.w / 2, oby = other.y - other.h;
        if (!(bx < obx + other.w && bx + this.w > obx && by < oby + other.h && by + this.h > oby)) continue;
        if (typeof other.hitByShell === 'function') other.hitByShell(world, this);
        else other.alive = false;
        world.spawnFx('boom', other.x, other.y - 8);
        world.score(SHELL_KILL_SCORE, other.x, other.y);
        world.audio.play('boom');
      }
    }

    // 从侧面撞到玩家 → 击杀（从上方踩留给 onStomp；无敌/星星状态无效；刚踩/踢完的短暂免疫）
    // 有 player.hurt 时优先走它：重装（大身）只掉护甲，小身才 world.killPlayer('enemy')；
    // 没有 hurt 的 mock/旧玩家对象退化为直接 killPlayer。
    if (p && world.frame > this.contactLockUntil && overlapsPlayer(this, p) && !isFromAbove(this, p) && !playerInvincible(p)) {
      const st = (world as any).state;
      if (typeof st !== 'string' || st === 'play') {
        const hurt = (p as any).hurt;
        if (typeof hurt === 'function') hurt.call(p, world, 'enemy');
        else world.killPlayer('enemy');
      }
    }
    return;
  }
}

function koopaOnStomp(this: KoopaEnemy, world: World): boolean {
  if (!this.alive) return false;

  if (this.state === 'walk') {
    // 行走 → 变壳静止
    this.state = 'shell';
    this.w = 14;
    this.h = 14;
    this.vx = 0;
    this.vy = 0;
    // 踩踏后的回弹帧里玩家仍与壳重叠，短暂屏蔽侧撞踢壳（并由 dormant 标记让 world 通用碰撞跳过）
    armContactLock(this, world);
    world.score(ENEMY.KOOPA_STOMP_SCORE, this.x, this.y);
    world.audio.play('stomp');
    return true;
  }

  if (this.state === 'shell') {
    // 静止壳被踩 → 朝远离玩家方向滑出
    const p = getPlayer(world);
    const dir = kickDirection(this, p);
    startSlide(this, world, dir);
    world.score(ENEMY.KOOPA_KICK_SCORE, this.x, this.y);
    world.audio.play('kick');
    return true;
  }

  if (this.state === 'slide') {
    // 滑行壳被踩 → 停下变回静止壳（不计分）
    this.state = 'shell';
    this.vx = 0;
    this.vy = 0;
    armContactLock(this, world);
    world.audio.play('stomp');
    return true;
  }

  return false;
}

function koopaHitByBullet(this: KoopaEnemy, world: World, _bullet: Bullet): boolean {
  if (!this.alive) return true;
  // 行走 / 静止壳 / 滑行壳：被子弹命中都直接炸掉
  this.alive = false;
  this.state = 'dead';
  this.hp = 0;
  world.spawnFx('boom', this.x, this.y - 8);
  world.score(KILL_SCORE, this.x, this.y);
  world.audio.play('boom');
  return true;
}

/** 被滑行的壳撞到（由对方壳调用；fx/计分由对方壳负责） */
function koopaHitByShell(this: KoopaEnemy, _world: World, _shell: Enemy): void {
  if (!this.alive) return;
  this.alive = false;
  this.state = 'dead';
  this.hp = 0;
}

function koopaDraw(this: KoopaEnemy, r: Renderer, cam: Camera, atlas: Atlas): void {
  const camAny = cam as any;
  const bx = this.x - this.w / 2, by = this.y - this.h;
  if (typeof camAny.visible === 'function' && !camAny.visible(bx, by, this.w, this.h)) return;

  let f: Frame | undefined;
  if (this.state === 'shell' || this.state === 'slide') {
    f = pickFrame(atlas, SHELL_FRAME, SHELL_FRAME);
  } else {
    // 行走；休眠时 animT 不前进 → 画 idle 帧
    const idx = Math.floor(this.animT / WALK_ANIM_FRAMES) % WALK_FRAMES.length;
    f = pickFrame(atlas, WALK_FRAMES[idx], WALK_FRAMES[0]);
  }
  if (!f) return;
  const sx = cam.toScreenX(this.x) - f.ax;
  const sy = cam.toScreenY(this.y) - f.ay;
  // 图集原画朝右（头/眼在右侧列），与 player.ts 一致：朝左才水平翻转
  r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { flipX: this.facing === -1 });
}

/**
 * 创建乌龟。
 * @param x 脚底中心世界 x
 * @param y 脚底世界 y
 * @param dir 初始朝向：-1 左（默认），1 右
 * @param opts.dormant 为 true 时原地不动，直到进入镜头或玩家靠近才激活
 */
export function createKoopa(world: World, x: number, y: number, dir: -1 | 1 = -1, opts?: { dormant?: boolean }): Enemy {
  const self: KoopaEnemy = {
    id: world.nextId(),
    kind: 'enemy',
    enemyType: 'koopa',
    family: 'mario',
    stompable: true,
    hp: 1,
    x, y,
    w: 14,
    h: 22,
    vx: ENEMY.KOOPA_SPEED * dir,
    vy: 0,
    alive: true,
    facing: dir,
    state: 'walk',
    animT: 0,
    slideDir: dir,
    contactLockUntil: -1,
    dormantGuard: false,
    dormantBeforeGuard: false,
    dormant: opts?.dormant === true,
    update: koopaUpdate,
    draw: koopaDraw,
    onStomp: koopaOnStomp,
    hitByBullet: koopaHitByBullet,
    hitByShell: koopaHitByShell,
  };
  return self;
}
