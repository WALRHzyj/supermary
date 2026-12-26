// 玩家：玛丽的跑跳手感（加速/冲刺/刹车/可变跳/土狼时间/输入缓冲）+ 魂斗罗的八方向瞄准射击、卧倒。
import { PLAYER, BULLET, TILE } from './constants.ts';
import { moveAndCollide, rectSolid } from './physics.ts';
import { WEAPONS, rotateAim } from './weapons.ts';
import type { World, WeaponId, Renderer, Camera, Atlas } from './types.ts';

export class Player {
  id = 0;
  kind = 'player' as const;
  x = 0; y = 0;
  w: number = PLAYER.W;
  h: number = PLAYER.H_SMALL;
  vx = 0; vy = 0;
  facing: -1 | 1 = 1;
  alive = true;

  onGround = false;
  prone = false;
  big = false;
  /** 是否处于死亡演出（由 world 控制） */
  dead = false;

  // 跳跃辅助
  coyote = 0;
  jumpBuf = 0;
  jumping = false;

  // 状态计时
  invuln = 0;
  star = 0;
  cooldown = 0;
  fireFlash = 0;
  walkDist = 0;

  // 瞄准（绘制用）
  aimX = 1; aimY = 0;

  // 魂斗罗武器
  weapon: WeaponId = 'normal';

  /** 无敌（受击无效）：受击无敌帧 / 星星 / 调试 / 死亡 */
  isInvincible(): boolean {
    return this.invuln > 0 || this.star > 0;
  }

  setInvincible(v: boolean): void {
    if (v) this.invuln = Math.max(this.invuln, 100000); else if (this.invuln > 1000) this.invuln = 0;
  }

  reset(x: number, y: number): void {
    this.x = x; this.y = y; this.vx = 0; this.vy = 0;
    this.facing = 1; this.alive = true; this.dead = false;
    this.onGround = true; this.prone = false; this.big = false;
    this.h = PLAYER.H_SMALL; this.w = PLAYER.W;
    this.coyote = PLAYER.COYOTE_FRAMES; this.jumpBuf = 0; this.jumping = false;
    this.invuln = 0; this.star = 0; this.cooldown = 0; this.fireFlash = 0;
    this.walkDist = 0; this.aimX = 1; this.aimY = 0;
    this.weapon = 'normal';
  }

  // ---------- 道具效果 ----------
  grow(world: World): void {
    if (!this.big) {
      this.big = true; this.prone = false;
      this.h = PLAYER.H_BIG;
      world.audio.play('powerup_big');
    }
  }

  setWeapon(world: World, id: WeaponId): void {
    this.weapon = id;
    this.cooldown = Math.min(this.cooldown, 4);
  }

  startStar(world: World): void {
    this.star = 600;
  }

  /** 受伤：重装状态掉一级护甲；否则死 */
  hurt(world: World, reason: 'enemy' | 'bullet' = 'enemy'): boolean {
    if (this.invuln > 0 || this.star > 0 || this.dead) return false;
    if (this.big) {
      this.big = false; this.prone = false; this.h = PLAYER.H_SMALL;
      this.invuln = PLAYER.INVULN_FRAMES;
      world.audio.play('hurt');
      return true;
    }
    world.killPlayer(reason);
    return true;
  }

  // ---------- 每帧更新（仅 state === 'play' 时调用） ----------
  update(world: World): void {
    const input = world.input;
    const level = world.level;

    if (this.invuln > 0) this.invuln--;
    if (this.star > 0) this.star--;
    if (this.cooldown > 0) this.cooldown--;
    if (this.fireFlash > 0) this.fireFlash--;

    // 站在地面上时刷新土狼时间（出生/重生首帧也能起跳）
    if (this.onGround) this.coyote = PLAYER.COYOTE_FRAMES;

    const ax = input.axisX();               // -1/0/1
    const up = input.isDown('up');
    const down = input.isDown('down');
    const sprint = input.isDown('sprint');

    // ---- 卧倒（地面按下；有方向键时保持卧倒但允许爬行）----
    if (this.onGround && down) {
      this.prone = true;
    } else if (this.prone) {
      const nh = this.big ? PLAYER.H_BIG : PLAYER.H_SMALL;
      if (!rectSolid(level, this.x - this.w / 2, this.y - nh, this.w, nh)) this.prone = false;
    }
    this.h = this.prone ? PLAYER.H_PRONE : this.big ? PLAYER.H_BIG : PLAYER.H_SMALL;

    // ---- 水平移动 ----
    if (ax !== 0) this.facing = ax as -1 | 1;
    const maxSpeed = (sprint ? PLAYER.MAX_SPRINT : PLAYER.MAX_WALK) * (this.prone ? 0.6 : 1);
    if (ax !== 0) {
      if (this.onGround) {
        if (this.vx * ax < 0) {
          // 刹车 / 转向
          this.vx = approach(this.vx, 0, PLAYER.SKID_DECEL);
          if (Math.abs(this.vx) < 0.05) this.vx = 0;
        } else {
          const acc = sprint ? PLAYER.SPRINT_ACCEL : PLAYER.ACCEL;
          this.vx = approach(this.vx, ax * maxSpeed, acc);
        }
      } else {
        // 空中控制略弱
        const acc = (sprint ? PLAYER.SPRINT_ACCEL : PLAYER.ACCEL) * 0.6;
        this.vx = approach(this.vx, ax * maxSpeed, acc);
      }
      // 超过当前上限（如松开冲刺）时缓慢回落
      if (Math.abs(this.vx) > maxSpeed) this.vx = approach(this.vx, Math.sign(this.vx) * maxSpeed, 0.06);
    } else {
      if (this.onGround) this.vx = approach(this.vx, 0, PLAYER.FRICTION);
      if (Math.abs(this.vx) < 0.02) this.vx = 0;
    }

    // ---- 跳跃：coyote time + 输入缓冲 + 可变高度 ----
    if (input.justPressed('jump')) this.jumpBuf = PLAYER.JUMP_BUFFER_FRAMES;
    if (this.coyote > 0) this.coyote--;
    if (this.jumpBuf > 0) this.jumpBuf--;
    let launched = false;
    if (this.jumpBuf > 0 && this.coyote > 0) {
      const ratio = Math.min(1, Math.abs(this.vx) / PLAYER.MAX_SPRINT);
      this.vy = PLAYER.JUMP_VY + PLAYER.SPRINT_JUMP_BONUS * ratio;
      this.jumping = true;
      this.onGround = false;
      this.coyote = 0;
      this.jumpBuf = 0;
      this.prone = false;
      launched = true;
      world.audio.play('jump');
    }

    // ---- 重力（按住上升键小重力；松开/下落大重力）----
    const held = input.isDown('jump');
    if (!launched) {
      const rising = this.vy < 0;
      const g = rising && held && this.jumping ? PLAYER.GRAV_HOLD : PLAYER.GRAV_FALL;
      this.vy += g;
      if (rising && !held) {
        // 松开跳跃键时的“截断”：让短按跳明显更矮
        if (this.jumping) { this.vy += PLAYER.GRAV_FALL * 0.35; this.jumping = false; }
      }
      if (this.vy > PLAYER.MAX_FALL) this.vy = PLAYER.MAX_FALL;
    }

    // ---- 移动 + 瓦片碰撞 ----
    const res = moveAndCollide(level, this.x, this.y, this.w, this.h, this.vx, this.vy);
    this.x = res.x; this.y = res.y;
    if (res.hitLeft || res.hitRight) this.vx = 0;
    if (res.hitTop) {
      this.vy = 0;
      this.jumping = false;
      if (res.hitTilesY.length) {
        // 取离玩家中心最近的那块瓦片
        let best = res.hitTilesY[0];
        let bd = Infinity;
        for (const t of res.hitTilesY) {
          const d = Math.abs(t.tx * TILE + TILE / 2 - this.x);
          if (d < bd) { bd = d; best = t; }
        }
        world.hitQuestionBlock(best.tx, best.ty, true);
      }
    }
    if (res.hitBottom) {
      this.vy = 0;
      this.onGround = true;
      this.jumping = false;
      this.coyote = PLAYER.COYOTE_FRAMES;
    } else {
      this.onGround = false;
    }
    if (this.onGround) this.walkDist += Math.abs(this.vx);

    // ---- 瞄准方向 ----
    let aimX = 0, aimY = 0;
    if (this.prone) {
      aimX = this.facing; aimY = 0;
    } else if (up) {
      if (ax !== 0) { aimX = this.facing * Math.SQRT1_2; aimY = -Math.SQRT1_2; }
      else { aimX = 0; aimY = -1; }
    } else if (down && !this.onGround) {
      if (ax !== 0) { aimX = this.facing * Math.SQRT1_2; aimY = Math.SQRT1_2; }
      else { aimX = 0; aimY = 1; }
    } else {
      aimX = this.facing; aimY = 0;
    }
    this.aimX = aimX; this.aimY = aimY;

    // ---- 开火（按住连发；星星状态自动开火）----
    const wantFire = input.isDown('fire') || this.star > 0;
    if (wantFire && this.cooldown <= 0) this.fire(world, aimX, aimY);
  }

  private fire(world: World, aimX: number, aimY: number): void {
    const def = WEAPONS[this.weapon];
    let live = 0;
    for (const e of world.entities) if (e.alive && e.kind === 'bullet') live++;
    if (live >= def.maxOnScreen) return;

    // 枪口位置
    let mx: number, my: number;
    if (this.prone) {
      mx = this.x + this.facing * 9; my = this.y - 4;
    } else if (aimY < 0 && aimX === 0) {
      mx = this.x + this.facing * 2; my = this.y - this.h - 2;
    } else if (aimY < 0) {
      mx = this.x + this.facing * 7; my = this.y - this.h + 1;
    } else if (aimY > 0) {
      mx = this.x + this.facing * 2; my = this.y - 3;
    } else {
      mx = this.x + this.facing * 9; my = this.y - (this.big ? 16 : 12);
    }

    const angles = def.spread ?? [0];
    for (const ang of angles) {
      const v = rotateAim(aimX, aimY, ang);
      world.spawnBullet({
        owner: 'player',
        x: mx, y: my,
        vx: v.x * def.speed, vy: v.y * def.speed,
        dmg: def.dmg, pierce: def.pierce, frame: def.frame,
        life: BULLET.LIFE,
        wave: def.wave ? { amp: def.wave.amp, period: def.wave.period, baseX: mx, baseY: my, nx: v.x, ny: v.y } : undefined,
      });
    }
    this.cooldown = this.star > 0 ? Math.max(3, Math.floor(def.cooldown / 2)) : def.cooldown;
    this.fireFlash = def.flash;
    world.audio.play(def.sfx);
  }

  // ---------- 绘制 ----------
  draw(r: Renderer, cam: Camera, atlas: Atlas): void {
    if (this.dead && this.y > 260) return; // 掉出屏幕不画
    const name = this.frameName(atlas);
    const f = atlas[name] || atlas['player/idle'];
    if (!f) return;
    const sx = cam.toScreenX(this.x) - f.ax;
    const sy = cam.toScreenY(this.y) - f.ay;
    // 无敌闪烁 / 星星闪烁
    let alpha = false;
    if (this.star > 0) alpha = ((this.star >> 2) & 1) === 1;
    else if (this.invuln > 0) alpha = ((this.invuln >> 2) & 1) === 1;
    r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { flipX: this.facing === -1, alpha });
  }

  private frameName(atlas: Atlas): string {
    const pick = (n: string, fb: string) => (atlas[n] ? n : fb);
    if (this.dead) return pick('player/dead', 'player/idle');
    if (this.prone) return this.fireFlash > 0 ? pick('player/prone_fire', 'player/prone') : 'player/prone';
    if (!this.onGround) return this.big ? pick('player/big_jump', 'player/jump') : 'player/jump';
    if (Math.abs(this.vx) > 0.15) {
      const i = Math.floor(this.walkDist / 10) % 3;
      return this.big ? pick(`player/big_run_${i}`, 'player/big_idle') : `player/run_${i}`;
    }
    if (this.aimY < 0 && this.aimX === 0) return pick('player/aim_up', 'player/idle');
    if (this.aimY < 0 && this.aimX !== 0) return pick('player/aim_diag_up', 'player/idle');
    if (this.fireFlash > 0) return pick('player/fire_stand', 'player/idle');
    return this.big ? 'player/big_idle' : 'player/idle';
  }
}

function approach(v: number, target: number, step: number): number {
  if (v < target) return Math.min(target, v + step);
  if (v > target) return Math.max(target, v - step);
  return v;
}
