// 世界：实体管理、生成、碰撞分发、方块/道具/计分规则、子弹与特效更新、渲染编排。
// 只依赖 engine/* 和 types.ts 中的接口；敌人/道具/特效模块通过动态 import 或静态 import 接入。
import { Renderer } from '../engine/renderer.ts';
import { Camera } from '../engine/camera.ts';
import { AudioSys } from '../engine/audio.ts';
import { createAtlas } from '../engine/assets.ts';
import type { Atlas } from '../engine/assets.ts';
import { Input } from '../engine/input.ts';
import { Level, buildLevelData, START_X, START_Y } from './level.ts';
import type { SpawnType, QContent } from './level.ts';
import { Player } from './player.ts';
import { BlockFx } from './blocks.ts';
import { WEAPONS, CAPSULE_ROTATION } from './weapons.ts';
import type { WeaponId } from './weapons.ts';
import { TILE, PLAYER, ENEMY, BULLET, ITEM, RULES, SCREEN_W, SCREEN_H, HUD_H, STEP_MS } from './constants.ts';
import { boxOf, overlaps, rectSolid } from './physics.ts';
import { drawHud } from './hud.ts';
import { drawBackground } from './bg.ts';
import { createFx, createText, createCoinPop } from './fx.ts';
import { createGoomba } from './enemies/goomba.ts';
import { createKoopa } from './enemies/koopa.ts';
import { createSoldier } from './enemies/soldier.ts';
import { createTurret } from './enemies/turret.ts';
import { createPod, nextPodDir } from './enemies/pod.ts';
import { createItem } from './items.ts';
import type {
  World, Entity, Enemy, Item, Bullet, BulletSpec, ItemKind, GameState, Rect, World as WorldT,
} from './types.ts';

export interface WorldHooks {
  onStateChange?(state: GameState): void;
}

export class WorldImpl implements World {
  atlas: Atlas;
  audio: AudioSys;
  cam = new Camera();
  level: Level;
  levelData;
  input: Input;
  frame = 0;
  player: Player;
  entities: Entity[] = [];
  state: GameState = 'title';
  paused = false;
  debug = false;
  hooks: WorldHooks;

  lives: number = PLAYER.START_LIVES;
  points = 0;
  coins = 0;
  time: number;
  timeAcc = 0;
  checkpointIdx = 0;
  /** 已触发的刷新点下标 */
  private spawnIdx = 0;
  private spawns: import('./level.ts').SpawnDef[];
  private blockFx = new BlockFx();
  private nextEntityId = 1;
  private weaponRot = 0;
  /** 死亡/过关演出计时 */
  timer = 0;
  private deathDone = false;
  private flagY = 0;
  private flagHeld = false;
  /** 玩家已触碰的检查点（按 checkpoint 序号） */
  private reachedCp = new Set<number>();
  /** 调试：无敌 */
  private debugInvincible = false;
  /** 世界时间（用于闪烁等） */
  private t = 0;
  /** 生成保护：本帧新加实体不在同一帧参与碰撞 */
  private frameStamp = 0;
  renderer: Renderer;

  constructor(opts: { renderer?: Renderer; input?: Input; audio?: AudioSys; atlas?: Atlas; hooks?: WorldHooks } = {}) {
    this.atlas = opts.atlas ?? createAtlas();
    this.audio = opts.audio ?? new AudioSys();
    this.input = opts.input ?? new Input();
    this.renderer = opts.renderer ?? Renderer.createOffscreen();
    this.levelData = buildLevelData();
    this.level = new Level(this.levelData);
    this.spawns = this.levelData.spawns.slice().sort((a, b) => a.triggerX - b.triggerX);
    this.time = this.levelData.time;
    this.hooks = opts.hooks ?? {};
    this.player = new Player();
    this.player.reset(START_X, START_Y);
  }

  // ---------------- 基础 ----------------
  nextId(): number { return this.nextEntityId++; }

  addEntity<T extends Entity>(e: T): T {
    if (!e.id) e.id = this.nextId();
    // 新实体打上帧戳，避免生成当帧就被刚体碰撞误判
    (e as any).__born = this.frame;
    this.entities.push(e);
    return e;
  }

  private setState(s: GameState): void {
    if (this.state === s) return;
    this.state = s;
    this.timer = 0;
    this.hooks.onStateChange?.(s);
  }

  // ---------------- 流程 ----------------
  newGame(): void {
    this.levelData = buildLevelData();
    this.level = new Level(this.levelData);
    this.spawns = this.levelData.spawns.slice().sort((a, b) => a.triggerX - b.triggerX);
    this.entities = [];
    this.blockFx.clear();
    this.lives = PLAYER.START_LIVES;
    this.points = 0; this.coins = 0;
    this.time = this.levelData.time; this.timeAcc = 0;
    this.checkpointIdx = 0; this.spawnIdx = 0; this.weaponRot = 0;
    this.reachedCp.clear();
    this.player.reset(START_X, START_Y);
    this.player.id = this.nextId();
    this.cam.set(0, this.level.pixelWidth);
    this.frame = 0; this.t = 0;
    this.deathDone = false; this.flagHeld = false;
    this.setState('play');
    this.audio.play('start');
    this.audio.playMusic('overworld');
  }

  startFromTitle(): void {
    this.audio.unlock();
    this.newGame();
  }

  /** 玩家死亡（由 player.hurt / 环境调用） */
  killPlayer(_reason: 'enemy' | 'bullet' | 'pit' | 'time'): void {
    if (this.state !== 'play') return;
    if (this.debugInvincible) return;
    if (this.state === 'play' && this.player.dead) return;
    this.player.dead = true;
    this.player.alive = false;
    this.setState('die');
    this.audio.stopMusic();
    this.audio.play('die');
  }

  private respawn(): void {
    this.lives--;
    if (this.lives <= 0) {
      this.setState('gameover');
      this.audio.stopMusic();
      return;
    }
    // 清空敌人/子弹/道具/特效（保留自己）
    this.entities = [this.player];
    this.blockFx.clear();
    const cpX = this.checkpointIdx > 0 ? this.levelData.checkpoints[this.checkpointIdx - 1] : START_X;
    // 找该列的地面
    let gy = START_Y;
    const tx = Math.floor(cpX / TILE);
    for (let ty = 0; ty < this.level.height; ty++) {
      if (this.level.solidAt(tx, ty)) { gy = ty * TILE; break; }
    }
    this.player.reset(cpX, gy);
    this.player.invuln = PLAYER.RESPAWN_INVULN;
    // 镜头跳到检查点前
    this.cam.set(cpX - 64, this.level.pixelWidth);
    // 重新计算刷新点：跳过镜头左侧之外的
    this.syncSpawnsToCamera();
    this.time = this.levelData.time; this.timeAcc = 0;
    this.deathDone = false;
    this.setState('play');
    this.audio.playMusic(this.cam.x > 100 * TILE ? 'battle' : 'overworld');
  }

  // ---------------- 生成 ----------------
  spawnEnemy(type: SpawnType, x: number, y: number, dir: -1 | 1 = -1): Enemy {
    let e: Enemy;
    switch (type) {
      case 'goomba': e = createGoomba(this, x, y, dir, { dormant: false }); break;
      case 'koopa': e = createKoopa(this, x, y, dir, { dormant: false }); break;
      case 'soldier': e = createSoldier(this, x, y, dir); break;
      case 'turret': e = createTurret(this, x, y); break;
      case 'pod': nextPodDir.set(this, dir); e = createPod(this, x, y); break;
      default: e = createGoomba(this, x, y, dir, { dormant: false });
    }
    return this.addEntity(e);
  }

  spawnItem(kind: ItemKind, x: number, y: number, weaponId?: WeaponId): Item {
    const it = createItem(this, kind, x, y, weaponId);
    this.addEntity(it);
    this.audio.play('item_spawn');
    return it;
  }

  spawnBullet(spec: BulletSpec): Bullet {
    const def = spec.owner === 'player' ? WEAPONS[this.player.weapon] : null;
    const b: Bullet = {
      id: 0, kind: spec.owner === 'player' ? 'bullet' : 'ebullet',
      owner: spec.owner,
      x: spec.x, y: spec.y, w: BULLET.W, h: BULLET.H, vx: spec.vx, vy: spec.vy,
      alive: true, facing: spec.vx < 0 ? -1 : 1,
      dmg: spec.dmg ?? (spec.owner === 'player' ? (def?.dmg ?? 1) : 1),
      pierce: spec.pierce ?? 0,
      frame: spec.frame ?? (spec.owner === 'player' ? (def?.frame ?? 'bullet/normal') : 'bullet/enemy'),
      life: spec.life ?? (spec.owner === 'player' ? BULLET.LIFE : 240),
      maxLife: spec.life ?? (spec.owner === 'player' ? BULLET.LIFE : 240),
      wave: spec.wave, sourceId: spec.sourceId,
      update: bulletUpdate, draw: bulletDraw,
    };
    return this.addEntity(b);
  }

  spawnFx(kind: 'boom' | 'spark' | 'debris', x: number, y: number): Entity {
    // 碎砖：多生成几块带速度的碎片
    if (kind === 'debris') {
      const vels = [[-1.2, -3.2], [1.2, -3.2], [-0.8, -2.4], [0.8, -2.4]];
      let last: Entity | null = null;
      for (const [vx, vy] of vels) {
        last = this.addEntity(createFx('debris', x, y, vx, vy));
      }
      return last!;
    }
    return this.addEntity(createFx(kind, x, y));
  }

  spawnCoinPop(x: number, y: number, count = 1): void {
    this.addEntity(createCoinPop(x, y, count));
  }

  spawnText(x: number, y: number, text: string): void {
    this.addEntity(createText(x, y, text));
  }

  // ---------------- 事件 ----------------
  score(points: number, x?: number, y?: number): void {
    this.points += points;
    if (x !== undefined && y !== undefined && points > 0) this.spawnText(x, y, String(points));
  }

  addCoin(): void {
    this.coins++;
    this.points += RULES.SCORE.coin;
    if (this.coins >= RULES.COINS_PER_LIFE) {
      this.coins -= RULES.COINS_PER_LIFE;
      this.addOneUp();
    }
  }

  addOneUp(): void {
    this.lives++;
    this.audio.play('oneup');
    this.spawnText(this.player.x, this.player.y - this.player.h - 8, '1UP');
  }

  nextWeapon(): WeaponId {
    return CAPSULE_ROTATION[this.weaponRot++ % CAPSULE_ROTATION.length];
  }

  bumpBlock(tx: number, ty: number): void {
    this.blockFx.bump(tx, ty);
  }

  /** 传送后按位置重算检查点（取 ≤ x 的最后一个检查点） */
  syncCheckpointTo(x: number): void {
    // 只前进不后退：检查点一旦到达就保留（传送回退调试时不清掉已到达的检查点）
    const cps = this.levelData.checkpoints;
    let idx = 0;
    for (let i = 0; i < cps.length; i++) if (x >= cps[i]) idx = i + 1;
    if (idx > this.checkpointIdx) this.checkpointIdx = idx;
    for (let i = 0; i < this.checkpointIdx; i++) this.reachedCp.add(i);
  }

  /** 恢复干净关卡数据：瓦片、方块内容、砖块血量；清空敌人/子弹/道具/特效（保留玩家） */
  resetLevelState(): void {
    this.levelData = buildLevelData();
    this.level = new Level(this.levelData);
    this.spawns = this.levelData.spawns.slice().sort((a, b) => a.triggerX - b.triggerX);
    this.spawnIdx = 0;
    this.brickHp.clear();
    this.blockFx.clear();
    this.time = this.levelData.time; this.timeAcc = 0;
    this.entities = this.entities.filter(e => e === (this.player as unknown as Entity));
    if (this.state === 'die' || this.state === 'flag' || this.state === 'clear' || this.state === 'win') {
      this.state = 'play'; this.timer = 0;
    }
  }

  /**
   * 让刷新指针跳过「已经落在镜头左侧之外」的刷新点（传送/重生后调用）。
   * 仍在镜头视野内或其右方的刷新点保留，由 spawnFromTriggers 立即刷出。
   */
  syncSpawnsToCamera(): void {
    const left = this.cam.viewLeft - 16;
    let i = this.spawnIdx;
    const rest: typeof this.spawns = [];
    for (; i < this.spawns.length; i++) {
      const sx = this.spawns[i].tx * TILE + 8;
      if (sx < left) continue;
      rest.push(this.spawns[i]);
    }
    this.spawns = rest;
    this.spawnIdx = 0;
  }

  /** 龟壳撞怪：死亡/爆炸/计分（魂斗罗系只掉血，玛丽系直接死） */
  hitEnemyByShell(target: Enemy, _shell: Enemy): void {
    if (!target.alive) return;
    if (target.family === 'mario') {
      target.alive = false;
      this.spawnFx('boom', target.x, target.y - 8);
      this.score(300, target.x, target.y - 16);
      this.audio.play('boom');
    } else {
      target.hp -= 2;
      if (target.hp <= 0) {
        target.alive = false;
        this.spawnFx('boom', target.x, target.y - 10);
        this.score(300, target.x, target.y - 16);
        this.audio.play('boom');
      } else {
        this.spawnFx('spark', target.x, target.y - 10);
        this.audio.play('hit_brick');
      }
    }
  }

  // ---------------- 方块 ----------------
  hitQuestionBlock(tx: number, ty: number, fromBelow: boolean): void {
    const ch = this.level.tileAt(tx, ty);
    if (!fromBelow) {
      // 侧面/下方命中：只有问号块可被子弹顶出内容；砖块等走其它路径
      if (ch === '?' || ch === 'i') return;
      return;
    }
    if (ch === 'B' || ch === 'U' || ch === 'X' || ch === 'H' || ch === 'p' || ch === 'q' || ch === 'r' || ch === 's') {
      // 头顶撞到普通方块：砖块（重装碎/小身弹）、实心块弹一下
      this.hitBlockFromBelow(tx, ty);
      return;
    }
    if (ch !== '?' && ch !== 'i') return;
    const key = `${tx},${ty}`;
    const content: QContent = this.levelData.qMeta[key] ?? 'coin';
    this.level.setTile(tx, ty, 'U');
    this.bumpBlock(tx, ty);
    const cx = tx * TILE + TILE / 2;
    const topY = ty * TILE;
    this.dispatchContent(content, cx, topY, tx, ty);
  }

  private dispatchContent(content: QContent, cx: number, topY: number, tx?: number, ty?: number): void {
    switch (content) {
      case 'coin':
        this.addCoin();
        this.spawnCoinPop(cx, topY);
        this.audio.play('coin');
        break;
      case 'mushroom':
        this.spawnItem('mushroom', cx, topY);
        this.audio.play('powerup');
        break;
      case 'flower':
        // 火花：重装状态给火焰（同道具效果），小身状态也直接给火焰枪
        this.spawnItem('flower', cx, topY);
        this.audio.play('powerup');
        break;
      case 'star':
        this.spawnItem('star', cx, topY);
        this.audio.play('powerup');
        break;
      case 'oneup':
        this.spawnItem('oneup', cx, topY);
        this.audio.play('powerup');
        break;
      case 'weapon':
        this.spawnItem('weapon', cx, topY, this.nextWeapon());
        this.audio.play('weapon');
        break;
    }
    if (tx !== undefined && ty !== undefined) {
      // 隐藏块撞出后仍显示已用块 (已由 setTile('U') 处理)
    }
  }

  emitBrickDebris(tx: number, ty: number): void {
    this.spawnFx('debris', tx * TILE + TILE / 2, ty * TILE + TILE / 2);
  }

  /** 子弹 / 重装主角 打碎砖块 */
  private hitBrick(tx: number, ty: number, damage: number): boolean {
    const ch = this.level.tileAt(tx, ty);
    if (ch !== 'B') return false;
    const key = `${tx},${ty}`;
    // 含币砖：第一击出币，按币数计次，之后变已用块
    if (this.levelData.brickCoins[key]) {
      const remain = this.levelData.brickCoins[key] - 1;
      if (remain <= 0) { delete this.levelData.brickCoins[key]; this.level.setTile(tx, ty, 'U'); }
      else this.levelData.brickCoins[key] = remain;
      this.addCoin();
      this.spawnCoinPop(tx * TILE + TILE / 2, ty * TILE);
      this.bumpBlock(tx, ty);
      this.audio.play('coin');
      return true;
    }
    const hpKey = `${tx},${ty}`;
    const cur = (this.brickHp.get(hpKey) ?? RULES.BRICK_HP) - damage;
    if (cur <= 0) {
      this.brickHp.delete(hpKey);
      this.level.setTile(tx, ty, '.');
      this.emitBrickDebris(tx, ty);
      this.score(RULES.SCORE.brick, tx * TILE + 8, ty * TILE);
      this.audio.play('break_brick');
    } else {
      this.brickHp.set(hpKey, cur);
      this.bumpBlock(tx, ty);
      this.audio.play('hit_brick');
      this.spawnFx('spark', tx * TILE + TILE / 2, ty * TILE + TILE / 2);
    }
    return true;
  }
  private brickHp = new Map<string, number>();

  /** 重装主角从下方顶砖：直接碎；小身只弹一下不碎（原版小玛丽顶不出碎砖） */
  private hitBlockFromBelow(tx: number, ty: number): void {
    const ch = this.level.tileAt(tx, ty);
    if (ch === '?' || ch === 'i') { this.hitQuestionBlock(tx, ty, true); return; }
    if (ch === 'B') {
      if (this.player.big) {
        this.level.setTile(tx, ty, '.');
        this.emitBrickDebris(tx, ty);
        this.score(RULES.SCORE.brick, tx * TILE + 8, ty * TILE);
        this.audio.play('break_brick');
      } else {
        this.bumpBlock(tx, ty);
        this.audio.play('bump');
      }
    } else if (ch === 'X' || ch === 'H' || ch === 'U' || ch === 'r' || ch === 's' || ch === 'p' || ch === 'q') {
      this.bumpBlock(tx, ty);
      this.audio.play('bump');
    }
  }

  // ---------------- 主循环步进 ----------------
  step(): void {
    // 输入已在外部 beginFrame
    if (this.state === 'title') {
      this.stepTitle();
      return;
    }
    if (this.state === 'gameover') {
      this.stepGameOver();
      return;
    }
    if (this.state === 'win' || this.state === 'clear') {
      this.stepClear();
      return;
    }
    if (this.state === 'die') {
      this.stepDie();
      return;
    }
    if (this.state === 'flag') {
      this.stepFlag();
      return;
    }

    // ---- play ----
    this.frame++;
    this.t++;
    this.paused = false;

    // 暂停键由 main 处理（P）

    // 玩家
    this.player.update(this);

    // 检查点
    this.checkCheckpoints();

    // 掉坑
    if (this.player.y > SCREEN_H + 24 && this.state === 'play') {
      this.player.dead = true; this.player.alive = false;
      this.setState('die'); this.audio.stopMusic(); this.audio.play('die');
    }

    // 旗杆判定
    const poleX = this.levelData.poleCol * TILE + 8;
    if (this.state === 'play' && this.player.x + 6 >= poleX && this.player.x - 6 <= poleX + 8) {
      this.startFlag();
      return;
    }

    // 触发刷新点
    this.spawnFromTriggers();

    // 实体更新
    this.updateEntities();

    // 实体间碰撞
    this.resolveCollisions();

    // 清理
    this.cull();

    // 计时
    this.timeAcc += 1;
    if (this.timeAcc >= RULES.TIME_TICK_FRAMES) {
      this.timeAcc -= RULES.TIME_TICK_FRAMES;
      this.time--;
      if (this.time <= 0) { this.time = 0; this.killPlayer('time'); }
    }

    // 镜头
    this.cam.follow(this.player.x, this.level.pixelWidth);

    // 背景音乐切换（后半段战斗）
    if (this.cam.x > 100 * TILE) this.audio.playMusic('battle');
  }

  private stepTitle(): void {
    this.frame++;
    if (this.input.justPressed('start') || this.input.justPressed('jump') || this.input.justPressed('fire')) {
      this.startFromTitle();
    }
  }

  private stepGameOver(): void {
    this.frame++; this.timer++;
    if (this.timer > 240 && (this.input.justPressed('start') || this.input.justPressed('jump'))) {
      this.resetToTitle();
    }
  }

  resetToTitle(): void {
    this.entities = [];
    this.player.reset(START_X, START_Y);
    this.cam.set(0, this.level.pixelWidth);
    this.setState('title');
  }

  private stepDie(): void {
    this.timer++;
    // 死亡演出：先停 20 帧，再让主角向上弹起后下落
    if (this.timer === 20 && this.player.y < SCREEN_H + 24) {
      this.player.vy = -4.2;
      this.player.vx = 0;
    }
    if (this.timer > 20) {
      this.player.vy += 0.28;
      this.player.y += this.player.vy;
    }
    // 更新计分文字/特效（视觉）
    for (const e of this.entities) if (e.alive && (e.kind === 'fx' || e.kind === 'text' || e.kind === 'coinpop')) e.update(this);
    this.cull();
    if (this.timer > PLAYER.DEATH_FREEZE + 40) {
      this.respawn();
    }
  }

  private startFlag(): void {
    this.setState('flag');
    this.audio.stopMusic();
    this.audio.play('flag');
    this.timer = 0;
    this.player.vx = 0; this.player.vy = 0;
    this.player.x = this.levelData.poleCol * TILE + 8 - 4;
    this.flagY = 4 * TILE; // 旗子起始 y（世界像素）
    // 旗杆得分：抓得越高分越高
    const poleTop = 3 * TILE, poleBottom = 12 * TILE;
    const h = Math.max(0, Math.min(1, (poleBottom - this.player.y) / (poleBottom - poleTop)));
    const pts = RULES.SCORE.flagBase + Math.round(h * 40) * 10;
    this.score(pts, this.player.x, this.player.y - 20);
    this.player.invuln = 0; this.player.star = 0;
  }

  private stepFlag(): void {
    this.timer++;
    // 玩家顺杆滑下
    const groundY = 12 * TILE;
    if (this.player.y < groundY) {
      this.player.y = Math.min(groundY, this.player.y + RULES.FLAG_SPEED);
    } else if (!this.flagHeld && this.player.y >= groundY) {
      // 落地后走向城堡
      this.player.x += RULES.CLEAR_WALK_SPEED;
      this.player.facing = 1;
      this.player.walkDist += RULES.CLEAR_WALK_SPEED;
      this.player.onGround = true;
      const castleDoorX = (this.levelData.castleCol + 2.5) * TILE;
      if (this.player.x >= castleDoorX) {
        this.setState('clear');
        this.audio.play('clear');
        this.audio.playMusic('clear');
        // 剩余时间奖励
        this.points += this.time * 50;
        this.timer = 0;
      }
    }
    // 旗子同步下落
    const poleBottomY = 12 * TILE;
    if (this.flagY < poleBottomY - TILE) this.flagY = Math.min(poleBottomY - TILE, this.flagY + RULES.FLAG_SPEED);
    // 让实体继续更新(特效/子弹)
    this.updateEntities();
    this.resolveCollisions();
    this.cull();
  }

  private stepClear(): void {
    this.timer++;
    // 清关后短暂显示，再进入 win
    if (this.timer > 180) this.setState('win');
  }

  private checkCheckpoints(): void {
    const cps = this.levelData.checkpoints;
    for (let i = 0; i < cps.length; i++) {
      if (!this.reachedCp.has(i) && this.player.x >= cps[i]) {
        this.reachedCp.add(i);
        if (i + 1 > this.checkpointIdx) {
          this.checkpointIdx = i + 1;
          this.audio.play('checkpoint');
          this.spawnText(this.player.x, this.player.y - 28, 'CHECK');
        }
      }
    }
  }

  private spawnFromTriggers(): void {
    while (this.spawnIdx < this.spawns.length && this.cam.viewRight >= this.spawns[this.spawnIdx].triggerX) {
      const s = this.spawns[this.spawnIdx++];
      const x = s.tx * TILE + 8;
      const y = s.ty * TILE;
      let dir = s.dir ?? -1;
      if (s.type === 'pod') {
        this.spawnEnemy('pod', x, y, 1);
      } else if (s.type === 'turret') {
        this.spawnEnemy('turret', x, y);
      } else {
        // 跑步兵朝玩家跑来
        if (s.type === 'soldier') dir = this.player.x <= x ? -1 : 1;
        this.spawnEnemy(s.type, x, y, dir);
      }
    }
  }

  private updateEntities(): void {
    const list = this.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive) continue;
      if (e === (this.player as unknown as Entity)) continue;
      e.update(this);
      // 掉出世界
      if (e.alive && e.y > SCREEN_H + 48 && e.kind !== 'bullet' && e.kind !== 'ebullet') e.alive = false;
      // 离开镜头左侧回收（仅敌人/道具）
      if (e.alive && (e.kind === 'enemy') && e.x < this.cam.x - ENEMY.DESPAWN_MARGIN) e.alive = false;
    }
    this.blockFx.update();
  }

  private resolveCollisions(): void {
    const p = this.player;
    if (this.state !== 'play' || p.dead) return;
    const pbox = boxOf(p.x, p.y, p.w, p.h);

    for (const e of this.entities) {
      if (!e.alive) continue;
      if ((e as any).__born === this.frame) continue; // 本帧刚生成的不碰

      // //// 玩家子弹 ////
      if (e.kind === 'bullet') {
        const b = e as Bullet;
        if (b.life <= 0) continue;
        // 瓦片
        const tx = Math.floor(b.x / TILE), ty = Math.floor(b.y / TILE);
        const ch = this.level.tileAt(tx, ty);
        if (ch === 'B' || ch === '?' || ch === 'U' || ch === 'X' || ch === 'H' || ch === 'p' || ch === 'q' || ch === 'r' || ch === 's' || ch === 'i') {
          if (ch === 'B') this.hitBrick(tx, ty, b.dmg);
          else if (ch === '?' || ch === 'i') { this.hitQuestionBlock(tx, ty, false); }
          else { this.spawnFx('spark', b.x, b.y); this.audio.play('hit_brick'); }
          if (b.pierce > 0) b.pierce--; else { b.alive = false; continue; }
        }
        // 敌人
        const bb = boxOf(b.x, b.y, b.w, b.h);
        for (const en of this.entities) {
          if (!en.alive || en.kind !== 'enemy') continue;
          const eb = boxOf(en.x, en.y, en.w, en.h);
          if (!overlaps(bb, eb)) continue;
          const consumed = en.hitByBullet ? en.hitByBullet(this, b) : (() => { en.hp -= b.dmg; if (en.hp <= 0) en.alive = false; return true; })();
          if (consumed) {
            if (b.pierce > 0) b.pierce--;
            else { b.alive = false; break; }
          } else {
            if (b.pierce > 0) b.pierce--; else { b.alive = false; break; }
          }
        }
        continue;
      }

      // //// 敌方子弹 ////
      if (e.kind === 'ebullet') {
        const b = e as Bullet;
        const bb = boxOf(b.x, b.y, b.w, b.h);
        if (overlaps(bb, pbox)) {
          b.alive = false;
          if (this.debugInvincible || p.invuln > 0 || p.star > 0) continue;
          p.hurt(this, 'bullet');
          if (this.state !== 'play') return;
        }
        continue;
      }

      // //// 敌人 × 玩家 ////
      if (e.kind === 'enemy') {
        const en = e as Enemy;
        if (en.dormant) continue;
        const eb = boxOf(en.x, en.y, en.w, en.h);
        if (!overlaps(eb, pbox)) continue;
        if (en.family === 'mario' || en.stompable) {
          // 从上方踩下：玩家在下落，且上一帧脚底位置在敌人中线以上
          const fromAbove = p.vy > 0 && (p.y - p.vy) <= en.y - en.h * 0.35;
          if (fromAbove && en.onStomp) {
            const bounce = en.onStomp(this as unknown as World);
            if (bounce) {
              p.vy = this.input.isDown('jump') ? PLAYER.STOMP_BOUNCE_HELD : PLAYER.STOMP_BOUNCE;
              p.jumping = true;
              p.onGround = false;
              p.coyote = 0;
            }
            continue;
          }
          // 侧面接触：玛丽系敌人造成伤害（如移动中的壳）
          if (this.debugInvincible || p.invuln > 0 || p.star > 0) continue;
          if (en.enemyType === 'koopa' && (en as any).state === 'shell') continue; // 静止壳由 onStomp/踢壳逻辑处理
          p.hurt(this, 'enemy');
          if (this.state !== 'play') return;
        } else {
          // 魂斗罗系：不可踩，接触伤害由敌人自身在 update 中调用 player.hurt（见 soldier/turret）
          if (en.enemyType === 'pod') continue;
          if (typeof en.onTouchPlayer === 'function') continue;
          if (this.debugInvincible || p.invuln > 0 || p.star > 0) continue;
          p.hurt(this, 'enemy');
          if (this.state !== 'play') return;
        }
      }
    }
  }

  private cull(): void {
    if (this.entities.some(e => !e.alive)) {
      this.entities = this.entities.filter(e => e.alive);
    }
  }

  // ---------------- 渲染 ----------------
  render(): void {
    const r = this.renderer;
    r.clear('#000000');
    if (this.state === 'title') { this.renderTitle(r); return; }

    // 背景
    drawBackground(r, this.cam, this.frame);

    // 瓦片
    this.drawTiles(r);

    // 旗子（flag 状态时）
    if (this.state === 'flag' || this.state === 'clear' || this.state === 'win') {
      const f = this.atlas['tile/flag'];
      if (f) {
        const fx = this.cam.toScreenX(this.levelData.poleCol * TILE + 8) - 14;
        const fy = this.cam.toScreenY(this.flagY);
        r.drawFrame(f.img, 0, 0, f.w, f.h, fx, fy, {});
      }
    }

    // 实体（按 kind 排序：道具→敌人→子弹→玩家→特效）
    const order: Record<string, number> = { item: 1, enemy: 2, bullet: 3, ebullet: 3, player: 4, coinpop: 5, fx: 6, text: 7 };
    const drawList = this.entities.filter(e => e.alive && e.kind !== 'player')
      .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
    // 不在 world 的实体表里的玩家
    for (const e of drawList) e.draw(r, this.cam, this.atlas);
    if (this.state !== 'die' || !this.player.dead) {
      this.player.draw(r, this.cam, this.atlas);
    } else if (this.player.y < SCREEN_H + 32) {
      this.player.draw(r, this.cam, this.atlas);
    }

    // 调试：碰撞盒
    if (this.debug) this.drawDebug(r);

    // HUD
    const p = this.player;
    drawHud(r, {
      lives: Math.max(0, this.lives), score: this.points, coins: this.coins,
      world: '1-1', time: Math.max(0, this.time),
      weapon: WEAPONS[p.weapon]?.name ?? 'RIFLE',
      checkpoint: this.checkpointIdx, star: p.star > 0,
    }, this.atlas);

    // 覆盖层：过关 / Game Over / 暂停
    if (this.state === 'clear' || this.state === 'win') this.drawClearOverlay(r);
    if (this.state === 'gameover') this.drawCenterBox(r, 'GAME OVER', 'PRESS ENTER');
    if (this.paused) this.drawCenterBox(r, 'PAUSE', 'PRESS P TO RESUME');
  }

  private drawTiles(r: Renderer): void {
    const cam = this.cam;
    const tx0 = Math.max(0, Math.floor(cam.x / TILE));
    const tx1 = Math.min(this.level.width - 1, Math.floor((cam.x + SCREEN_W) / TILE));
    const ty0 = Math.max(0, Math.floor(HUD_H / TILE));
    const ty1 = Math.min(this.level.height - 1, Math.floor(SCREEN_H / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const ch = this.level.tileAt(tx, ty);
        if (ch === '.' || ch === 'i') continue;
        const name = this.tileFrame(ch, tx, ty);
        if (!name) continue;
        const f = this.atlas[name];
        if (!f) continue;
        const sx = cam.toScreenX(tx * TILE);
        const sy = cam.toScreenY(ty * TILE) - this.blockFx.offset(tx, ty);
        r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, {});
      }
    }
  }

  private tileFrame(ch: string, tx: number, ty: number): string | null {
    switch (ch) {
      case 'X': return 'tile/ground';
      case 'B': return 'tile/brick';
      case '?': return 'tile/qblock_' + (Math.floor(this.t / 12) % 3);
      case 'U': return 'tile/used';
      case 'H': return 'tile/hard';
      case 'p': return 'tile/pipe_tl';
      case 'q': return 'tile/pipe_tr';
      case 'r': return 'tile/pipe_bl';
      case 's': return 'tile/pipe_br';
      case 'T': return 'tile/pole_top';
      case '|': return 'tile/pole';
      case 'K': return 'tile/castle_brick';
      case 'D': return 'tile/castle_door';
      case 'C': {
        // 场景金币：4 帧旋转
        const i = Math.floor(this.t / 6) % 4;
        return `item/coin_${i}`;
      }
      default: return null;
    }
  }

  private drawDebug(r: Renderer): void {
    const cam = this.cam;
    const rect = (x: number, y: number, w: number, h: number, c: string) => {
      r.fillRect(cam.toScreenX(x), cam.toScreenY(y), w, 1, c);
      r.fillRect(cam.toScreenX(x), cam.toScreenY(y + h), w, 1, c);
      r.fillRect(cam.toScreenX(x), cam.toScreenY(y), 1, h, c);
      r.fillRect(cam.toScreenX(x + w), cam.toScreenY(y), 1, h, c);
    };
    rect(this.player.x - this.player.w / 2, this.player.y - this.player.h, this.player.w, this.player.h, '#00ff00');
    for (const e of this.entities) {
      if (e.kind === 'enemy' || e.kind === 'item' || e.kind === 'bullet' || e.kind === 'ebullet') {
        rect(e.x - e.w / 2, e.y - e.h, e.w, e.h, e.kind === 'enemy' ? '#ff0000' : '#ffff00');
      }
    }
  }

  private drawCenterBox(r: Renderer, title: string, sub: string): void {
    r.fillRect(0, 0, SCREEN_W, SCREEN_H, '#000000');
    r.overlay('#000000', 0.6);
    const tx = (SCREEN_W - title.length * 6 * 2) / 2;
    r.text(title, tx, 96, '#ffffff', 2);
    r.text(sub, (SCREEN_W - sub.length * 6) / 2, 132, '#f8d030', 1);
  }

  private drawClearOverlay(r: Renderer): void {
    r.fillRect(0, 0, SCREEN_W, 28, '#000000');
    r.text('COURSE CLEAR!', (SCREEN_W - 13 * 6) / 2, 6, '#f8d030');
    r.text(`SCORE ${String(this.points).padStart(6, '0')}`, (SCREEN_W - 14 * 6) / 2, 16, '#ffffff');
    if (this.state === 'win') {
      r.fillRect(0, 88, SCREEN_W, 60, '#000000');
      r.text('WORLD 1-1 CLEAR', (SCREEN_W - 16 * 12) / 2, 96, '#f8d030', 2);
      r.text('THANKS FOR PLAYING', (SCREEN_W - 18 * 6) / 2, 122, '#ffffff');
      r.text('PRESS ENTER', (SCREEN_W - 10 * 6) / 2, 134, '#bcbcbc');
      if (this.input.justPressed('start')) this.resetToTitle();
    }
  }

  private renderTitle(r: Renderer): void {
    // 标题画面：用当前关卡片段做背景
    r.clear('#5c94fc');
    // 画一小段地面
    for (let tx = 0; tx < 16; tx++) {
      const f = this.atlas['tile/ground'];
      if (f) r.drawFrame(f.img, 0, 0, 16, 16, tx * 16, 13 * 16, {});
    }
    // 主角站在中间
    const f = this.atlas['player/big_idle'];
    if (f) r.drawFrame(f.img, 0, 0, f.w, f.h, 120, 13 * 16 - f.h, {});
    r.fillRect(0, 40, SCREEN_W, 1, '#000000');
    r.text('SUPER MARY', (SCREEN_W - 10 * 12) / 2, 48, '#f8d030', 2);
    r.text('MARY x CONTRA', (SCREEN_W - 14 * 6) / 2, 72, '#ffffff');
    r.fillRect(0, 84, SCREEN_W, 1, '#000000');
    r.text('WORLD 1-1', (SCREEN_W - 9 * 6) / 2, 96, '#ffffff');
    const blink = (Math.floor(this.frame / 24) % 2) === 0;
    if (blink) r.text('PRESS ENTER', (SCREEN_W - 11 * 6) / 2, 136, '#ffffff');
    r.text('ARROWS MOVE/AIM  Z JUMP', (SCREEN_W - 23 * 6) / 2, 180, '#000000');
    r.text('SHIFT SPRINT  J FIRE', (SCREEN_W - 21 * 6) / 2, 190, '#000000');
  }
}

// ---------------- 子弹更新/绘制（模块级函数，供对象方法引用） ----------------
function bulletUpdate(this: Bullet, world: WorldT): void {
  const self = this as Bullet & { __born?: number; _t?: number };
  if (self.life <= 0) { self.alive = false; return; }
  self.life--;
  self._t = (self._t ?? 0) + 1;
  // 火焰弹摆动：沿飞行方向的垂直方向正弦偏移
  if (self.wave) {
    const { amp, period, nx, ny } = self.wave;
    const off = Math.sin((self._t / period) * Math.PI * 2) * amp;
    // 位置 = 起点 + 速度累计 + 垂直偏移
    const prevOff = Math.sin(((self._t - 1) / period) * Math.PI * 2) * amp;
    self.x += self.vx + (-ny) * (off - prevOff);
    self.y += self.vy + (nx) * (off - prevOff);
  } else {
    self.x += self.vx;
    self.y += self.vy;
  }
  if (self.life <= 0) { self.alive = false; return; }
  // 出屏回收
  const cam = world.cam;
  if (self.x < cam.x - 48 || self.x > cam.viewRight + 48) self.alive = false;
  if (self.y < -48 || self.y > SCREEN_H + 48) self.alive = false;

  // 敌方子弹碰墙消失（玩家子弹碰墙在 resolveCollisions 中处理以触发砖块/问号块）
  if (self.owner === 'enemy') {
    const tx = Math.floor(self.x / TILE), ty = Math.floor(self.y / TILE);
    if (world.level.solidAt(tx, ty)) {
      self.alive = false;
      world.spawnFx('spark', self.x, self.y);
    }
  }
}

function bulletDraw(this: Bullet, r: Renderer, cam: Camera, atlas: Atlas): void {
  const f = atlas[this.frame] || atlas['bullet/normal'];
  if (!f) return;
  const sx = cam.toScreenX(this.x) - f.ax;
  const sy = cam.toScreenY(this.y) - f.ay;
  r.drawFrame(f.img, 0, 0, f.w, f.h, sx, sy, { flipX: this.vx < 0 && this.frame === 'bullet/spread' });
}
