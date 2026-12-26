// 全局常量：物理、尺寸、时间、分值。所有模块共享，调手感只改这里。

export const TILE = 16;
export const SCREEN_W = 256;
export const SCREEN_H = 240;
/** 顶部 HUD 高度（逻辑像素），HUD 覆盖在场景之上 */
export const HUD_H = 16;
/** 地面顶面 y（第 13 行瓦片顶） */
export const GROUND_Y = 208;
/** 关卡总行数：15 行 × 16 = 240 */
export const ROWS = 15;
export const GROUND_ROW = 13;

/** 固定步长 60Hz */
export const STEP_MS = 1000 / 60;

/** 主角物理（单位 px/帧 @60Hz，参考 SMB1 公开分析值） */
export const PLAYER = {
  W: 12,
  H_SMALL: 16,
  H_BIG: 24,
  H_PRONE: 10,
  MAX_WALK: 1.5,
  MAX_SPRINT: 2.5,
  /** 地面加速度（每帧增加的速度） */
  ACCEL: 0.085,
  SPRINT_ACCEL: 0.11,
  /** 反向按键刹车减速度 */
  SKID_DECEL: 0.22,
  /** 松开方向键摩擦减速 */
  FRICTION: 0.085,
  /** 起跳初速度（向上为负）；助跑满速时额外加成 SPRINT_JUMP_BONUS */
  JUMP_VY: -4.15,
  SPRINT_JUMP_BONUS: -0.55,
  /** 按住跳跃键时的上升重力 */
  GRAV_HOLD: 0.125,
  /** 松开跳跃键或下落时的重力 */
  GRAV_FALL: 0.44,
  MAX_FALL: 4.5,
  /** 离开平台后仍可起跳的宽容帧数 */
  COYOTE_FRAMES: 4,
  /** 落地前按跳的输入缓冲帧数 */
  JUMP_BUFFER_FRAMES: 6,
  /** 踩怪后的回弹速度（未按跳 / 按住跳） */
  STOMP_BOUNCE: -3.3,
  STOMP_BOUNCE_HELD: -4.6,
  /** 受伤/重生后的无敌帧 */
  INVULN_FRAMES: 120,
  /** 死亡演出时长（帧） */
  DEATH_FREEZE: 90,
  /** 复活后短暂无敌（帧） */
  RESPAWN_INVULN: 90,
  /** 初始命数（含当前这条） */
  START_LIVES: 3,
  /** 最多同时存在的玩家子弹数 */
  MAX_BULLETS: 24,
} as const;

/** 敌人参数 */
export const ENEMY = {
  GOOMBA_SPEED: 0.4,
  GOOMBA_STOMP_SCORE: 100,
  KOOPA_SPEED: 0.4,
  KOOPA_STOMP_SCORE: 100,
  KOOPA_KICK_SCORE: 400,
  SHELL_SPEED: 3.0,
  SOLDIER_SPEED: 0.75,
  SOLDIER_FIRE_INTERVAL: 110,
  SOLDIER_BULLET_SPEED: 1.8,
  SOLDIER_HP: 3,
  TURRET_FIRE_INTERVAL: 130,
  TURRET_BURST: 3,
  TURRET_BULLET_SPEED: 1.9,
  TURRET_HP: 4,
  POD_HP: 2,
  /** 敌人激活距离（进入镜头右侧多少像素） */
  ACTIVATE_MARGIN: 24,
  /** 离开镜头左侧多少像素后回收 */
  DESPAWN_MARGIN: 64,
} as const;

/** 子弹参数 */
export const BULLET = {
  /** 玩家子弹在屏幕上的存活帧 */
  LIFE: 90,
  W: 6,
  H: 6,
  ENEMY_W: 6,
  ENEMY_H: 6,
  /** 每种武器的射速间隔（帧）与子弹速度见 weapons.ts */
  BRICK_DAMAGE: 1,
} as const;

/** 道具参数 */
export const ITEM = {
  MUSHROOM_SPEED: 0.7,
  STAR_SPEED: 0.9,
  STAR_BOUNCE: -3.0,
  CAPSULE_SPEED: 1.2,
  /** 从方块里冒出的速度（px/帧）与所需帧数 */
  EMERGE_FRAMES: 20,
  /** 道具自然消失帧数（飞行舱） */
  CAPSULE_LIFE: 480,
} as const;

/** 关卡规则 */
export const RULES = {
  START_TIME: 400,
  /** 每多少帧扣 1 秒（60Hz 下按 0.4 倍速流逝，即 ~2.5 帧扣 1） */
  TIME_TICK_FRAMES: 2.5,
  /** 加命所需金币数 */
  COINS_PER_LIFE: 100,
  /** 砖块可被子弹打碎的次数 */
  BRICK_HP: 2,
  /** 旗杆下落速度（px/帧） */
  FLAG_SPEED: 2.0,
  /** 过关走进城堡的速度 */
  CLEAR_WALK_SPEED: 1.2,
  /** 分数表 */
  SCORE: {
    coin: 200,
    brick: 50,
    qblock: 200,
    goomba: 100,
    koopa: 100,
    soldier: 200,
    turret: 300,
    pod: 500,
    item: 1000,
    flagBase: 100,
    flagPerPx: 4,
  },
} as const;

/** 初始武器（魂斗罗式） */
export const START_WEAPON = 'normal' as const;

/** 世界重力/单位换算（供文档参考） */
export const FPS = 60;

/** 计分/金币事件中 world 上通用的方法签名说明（见 world.ts） */
export interface ScoreEvent { points: number; x: number; y: number; text?: string; }

// ---------- 颜色（NES 调色板常用色） ----------
export const COLORS = {
  sky: '#5c94fc',
  black: '#000000',
  white: '#fcfcfc',
  red: '#d82800',
  yellow: '#f8d030',
  green: '#00a800',
  brick: '#a44200',
} as const;
