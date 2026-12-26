// 共享类型：只含类型（import type），运行时不产生循环依赖。
import type { Renderer } from '../engine/renderer.ts';
import type { Camera } from '../engine/camera.ts';
import type { Atlas, Frame } from '../engine/assets.ts';
import type { AudioSys } from '../engine/audio.ts';
import type { Input } from '../engine/input.ts';
import type { Level, SpawnType, QContent } from './level.ts';
import type { WeaponId } from './weapons.ts';
import type { Player } from './player.ts';

export type { QContent, SpawnType, WeaponId, Atlas, Frame, Renderer, Camera, AudioSys, Input, Level, Player };

export interface Rect { x: number; y: number; w: number; h: number; }

export type EntityKind = 'player' | 'enemy' | 'item' | 'bullet' | 'ebullet' | 'fx' | 'coinpop' | 'text';

export interface Entity {
  id: number;
  kind: EntityKind;
  /** 脚底中心世界坐标 */
  x: number;
  y: number;
  /** 包围盒宽高（包围盒 = {x: x-w/2, y: y-h, w, h}） */
  w: number;
  h: number;
  vx: number;
  vy: number;
  alive: boolean;
  facing: -1 | 1;
  update(world: World): void;
  draw(r: Renderer, cam: Camera, atlas: Atlas): void;
}

export interface Bullet extends Entity {
  kind: 'bullet' | 'ebullet';
  owner: 'player' | 'enemy';
  dmg: number;
  pierce: number;
  frame: string;
  life: number;
  maxLife: number;
  wave?: { amp: number; period: number; baseX: number; baseY: number; nx: number; ny: number };
  sourceId?: number;
}

export type EnemyFamily = 'mario' | 'contra';

export interface Enemy extends Entity {
  kind: 'enemy';
  enemyType: 'goomba' | 'koopa' | 'soldier' | 'turret' | 'pod';
  family: EnemyFamily;
  /** 能否被踩（true = 玛丽系；false = 魂斗罗系） */
  stompable: boolean;
  hp: number;
  /** 被玩家踩到（从上方落下）。返回 true = 玩家回弹 */
  onStomp?(world: World): boolean;
  /** 被玩家子弹命中。返回 true = 子弹消耗（false = 穿透） */
  hitByBullet?(world: World, bullet: Bullet): boolean;
  /** 被滑行的龟壳撞到 */
  hitByShell?(world: World, shell: Enemy): void;
  /** 是否休眠（未激活） */
  dormant?: boolean;
}

export type ItemKind = 'mushroom' | 'flower' | 'star' | 'oneup' | 'weapon';

export interface Item extends Entity {
  kind: 'item';
  itemType: ItemKind;
  weaponId?: WeaponId;
  /** 冒出动画剩余帧（>0 时不可碰撞） */
  emerge: number;
}

export interface BulletSpec {
  owner: 'player' | 'enemy';
  x: number; y: number; vx: number; vy: number;
  dmg?: number; pierce?: number; frame?: string; life?: number;
  wave?: { amp: number; period: number; baseX: number; baseY: number; nx: number; ny: number };
  sourceId?: number;
}

export type GameState = 'title' | 'intro' | 'play' | 'die' | 'flag' | 'clear' | 'gameover' | 'win';

/** 世界对实体暴露的接口（由 world.ts 实现） */
export interface World {
  atlas: Atlas;
  audio: AudioSys;
  cam: Camera;
  level: Level;
  input: Input;
  frame: number;
  player: Player;
  entities: Entity[];
  state: GameState;
  paused: boolean;
  debug: boolean;
  /** 关卡初始数据引用（qMeta / brickCoins / spawns / checkpoints） */
  levelData: import('./level.ts').LevelData;

  nextId(): number;
  addEntity<T extends Entity>(e: T): T;
  spawnEnemy(type: SpawnType, x: number, y: number, dir?: -1 | 1): Enemy;
  spawnItem(kind: ItemKind, x: number, y: number, weaponId?: WeaponId): Item;
  spawnBullet(spec: BulletSpec): Bullet;
  spawnFx(kind: 'boom' | 'spark' | 'debris', x: number, y: number): Entity;
  spawnCoinPop(x: number, y: number, count?: number): void;
  spawnText(x: number, y: number, text: string): void;

  score(points: number, x?: number, y?: number): void;
  addCoin(): void;
  addOneUp(): void;
  killPlayer(reason: 'enemy' | 'bullet' | 'pit' | 'time'): void;

  hitQuestionBlock(tx: number, ty: number, fromBelow: boolean): void;
  emitBrickDebris(tx: number, ty: number): void;
  /** 方块被顶起/震动的视觉动画（blocks.ts 管理） */
  bumpBlock(tx: number, ty: number): void;
  /** 向下取下一个可用武器（武器胶囊/问号块用） */
  nextWeapon(): WeaponId;
}
