# SuperMary 模块契约（内部接口文档）

> 所有模块共享同一份类型。**实现方不要改动别人的文件**；发现契约不合理，
> 在 `docs/INTEGRATION-NOTES.md` 里记一条，由集成者统一改。
> 运行方式：Node 24 直接跑 `.ts`（`import ... from './x.ts'`，带扩展名）；
> 浏览器端由 `tools/serve.mjs` 提供 `.ts` → `text/javascript` 的直出（Chrome 原生 TS）。

## 0. 全局约定

- 逻辑分辨率 256×240，瓦片 16×16，HUD 占顶部 16px（场景从 y=16 起可见）。
- 坐标：世界像素，y 向下。实体位置约定 **脚底中心** `(x, y)`；包围盒 `{x: pos.x - w/2, y: pos.y - h, w, h}`。
- 步长：固定 60Hz，所有速度/加速度单位是 px/帧。
- 实体统一接口（运行时在 `world.ts` 定义，各模块使用 `import type`）：

```ts
// src/game/types.ts
export interface Rect { x: number; y: number; w: number; h: number; }
export interface Entity {
  id: number;
  kind: 'player' | 'enemy' | 'item' | 'bullet' | 'ebullet' | 'fx' | 'coinpop' | 'text';
  x: number; y: number;       // 脚底中心
  w: number; h: number;       // 包围盒（宽高）
  vx: number; vy: number;
  alive: boolean;             // false → 本帧结束后从世界移除
  facing: -1 | 1;
  update(world: World): void;
  draw(r: Renderer, cam: Camera, atlas: Atlas): void;
}
```

- `world`（`src/game/world.ts`，集成者 A 提供）对实体暴露的接口（**其他模块只读/只调这些**）：

```ts
interface World {
  atlas: Atlas; audio: AudioSys; cam: Camera; level: Level; input: Input;
  frame: number;                 // 全局帧计数（60Hz）
  player: Player;
  entities: Entity[];            // 当前所有实体（含 player / enemies / items / bullets / fx）
  // 生成
  addEntity(e: Entity): Entity;
  spawnEnemy(type: SpawnType, x: number, y: number, dir?: -1 | 1): Enemy;
  spawnItem(kind: 'mushroom' | 'flower' | 'star' | 'oneup' | 'weapon', x: number, y: number): Entity;
  spawnBullet(spec: BulletSpec): Entity;
  spawnFx(kind: 'boom' | 'spark' | 'debris', x: number, y: number): Entity;
  spawnCoinPop(x: number, y: number, count?: number): void;
  spawnText(x: number, y: number, text: string): void;   // 飘分
  // 事件（实体 → 世界/规则层）
  score(points: number, x?: number, y?: number): void;
  addCoin(): void;                                        // 金币+1（100 枚加命）
  addOneUp(): void;
  killPlayer(reason: 'enemy' | 'bullet' | 'pit' | 'time'): void;
  // 关卡瓦片
  hitQuestionBlock(tx: number, ty: number, fromBelow: boolean): void; // 顶/击中问号块（集成者实现内容分发）
  emitBrickDebris(tx: number, ty: number): void;
  // 状态查询
  state: 'title' | 'intro' | 'play' | 'die' | 'flag' | 'clear' | 'gameover' | 'win';
  paused: boolean;
  debug: boolean;
}
```

> 注：为避免循环依赖，`World` 的类型定义放在 `src/game/types.ts`（仅 `import type`），
> 由 `world.ts` 实现，其余模块 `import type { World } from './types.ts'`。

## 1. 模块分工（人/Agent 边界）

| # | 负责范围 | 文件（只允许改这些 + 自己的测试） |
|---|---|---|
| **A** 集成者 | 骨架、物理、玩家、世界、主循环、main/index | `src/main.ts` `src/game/{types,world,physics,player,game,blocks}.ts` `index.html` |
| **B** 敌人 A（玛丽系） | 蘑菇怪 Goomba、乌龟 Koopa（含壳） | `src/game/enemies/{goomba,koopa}.ts` |
| **C** 敌人 B（魂斗罗系）+ 道具 | 跑步兵、炮台、飞行舱；蘑菇/火花/星星/1UP/武器胶囊/金币弹出/飘分 | `src/game/enemies/{soldier,turret,pod}.ts` `src/game/items.ts` |
| **D** 渲染/背景/HUD | 背景层（山/云/灌木/城堡细节）、HUD、飘分/金币弹跳/特效绘制、调试叠加 | `src/game/bg.ts` `src/game/hud.ts` `src/game/fx.ts`（特效+飘分+金币弹出） |
| **E** 关卡数据 + 关卡校验 | 1-1 关卡数据（已给初稿 `level.ts`，可迭代）、静态校验脚本/测试 | `src/game/level.ts` `tools/audit-level.mjs` `tests/level.test.mjs` |
| **F** 测试与验证 | 单元测试（Node test runner）、浏览器端到端脚本（CDP 驱动 Chrome）、无头帧回放脚本 | `tests/*.test.mjs` `tools/e2e.mjs` `tools/cdp.mjs` |

## 2. 各模块接口

### B. 玛丽系敌人（`src/game/enemies/goomba.ts`, `koopa.ts`）

```ts
export function createGoomba(world: World, x: number, y: number, dir: -1 | 1 = -1, opts?: { dormant?: boolean }): Enemy;
export function createKoopa(world: World, x: number, y: number, dir: -1 | 1 = -1, opts?: { dormant?: boolean }): Enemy;
```

行为要求：
- Goomba：16×16 包围盒（w=14,h=14），以 `ENEMY.GOOMBA_SPEED` 水平行走，受重力 `PLAYER.GRAV_FALL`（或 0.35/帧），撞墙/碰实心瓦片转身，走出平台边缘会掉下去。两帧行走动画（每 10 帧切换）。被踩：`stomped` → 变扁帧 `enemy/goomba_flat` 停 20 帧后 `alive=false`，`world.score(ENEMY.GOOMBA_STOMP_SCORE)`；被子弹击中：`world.killEnemy(this, byBullet)` 或直接 `alive=false` + `spawnFx('boom')` + 计分 100（由敌人自己调 `world.score`）。
- Koopa：16×24 包围盒（w=14,h=22），行走同上；被踩 → 变壳（`enemy/koopa_shell`，h=14），静止；再次踩/被侧撞 → 壳以 `ENEMY.SHELL_SPEED` 朝玩家反方向滑出，滑行的壳撞死其他敌人（300 分/个），碰墙反弹；壳滑行中再踩一次 → 停下；被子弹打中 → 死（+100）。踢壳 400 分。
- 两者都是 **Trait 可选**：`enemyFamily: 'mario'`（玩家踩踏 `onStomp(world): boolean` 返回 true 表示玩家获得回弹）；被子弹命中走通用 `hitByBullet(world, bullet): boolean`（返回是否消耗子弹）。
- 休眠：`opts.dormant` 时原地不动，直到进入镜头（`world.cam.viewRight` 超过其 x-8）或玩家靠近 < 160px 才激活（Goomba/Koopa 自动从 `spawnEnemy` 获得该行为，或者由生成器控制均可，实现者自定但必须支持 `dormant`）。
- 踩踏接口建议（供 Player 调用，集成者已按此写）：
  - 敌人对象上有可选方法 `onStomp(world: World): boolean`（返回 true = 玩家回弹；壳的“再踩停下”也返回 true）。
  - `hitByBullet(world: World, bullet: Bullet): boolean`（返回 true = 子弹消失）。
  - 受伤通用属性：`hp: number`。
- `Enemy` 类型在 `src/game/types.ts`：`Entity & { enemyType: string; family: 'mario' | 'contra'; stompable: boolean; hp: number; onStomp?(w: World): boolean; hitByBullet?(w: World, b: Bullet): boolean; }`。

### C. 魂斗罗系敌人 + 道具

```ts
// soldier.ts
export function createSoldier(world: World, x: number, y: number, dir: -1 | 1 = -1): Enemy;
// turret.ts
export function createTurret(world: World, x: number, y: number): Enemy;
// pod.ts
export function createPod(world: World, x: number, y: number): Enemy;
// items.ts
export function createItem(world: World, kind: ItemKind, x: number, y: number): Item;
// ItemKind = 'mushroom' | 'flower' | 'star' | 'oneup' | 'weapon'
// 金币弹出/飘分/特效由 D 的 fx.ts 实现，world.spawnCoinPop/spawnText/spawnFx 内部调用
```

- Soldier（跑步兵）：`family:'contra'`，`stompable:false`（玩家踩上去 = 玩家受伤）。16×24，HP=3，朝玩家方向跑来（可简化为固定 `dir` 跑，遇墙转身/跳下），间隔 `ENEMY.SOLDIER_FIRE_INTERVAL ±30` 帧朝玩家水平方向射一发敌方子弹（`world.spawnBullet({owner:'enemy', x, y, vx, vy, ...})`）。被子弹打中：hp--，hp<=0 死 + 200 分。
- Turret（炮台）：固定不动，16×16，HP=4，玩家进入 170px 内才开始工作，每 `TURRET_FIRE_INTERVAL` 帧打一个 `TURRET_BURST` 连发（3 发，间隔 10 帧），瞄准玩家方向（归一化 × `TURRET_BULLET_SPEED`）。不可踩。300 分。有 `enemy/turret` 和 `enemy/turret_fire` 两帧。
- Pod（飞行舱）：16×16，HP=2，从关卡右上方/上方缓慢水平漂浮（速度 `ITEM.CAPSULE_SPEED`），`ITEM.CAPSULE_LIFE` 帧后自毁；被打掉后掉出武器胶囊（调用 `world.spawnItem('weapon', x, y)`），+500 分。不可踩。
- 道具（items.ts）：
  - `mushroom`：16×16，从下落方块中冒出后水平 `ITEM.MUSHROOM_SPEED` 行走，受重力、撞墙转身、掉坑消失。玩家碰到 → `world.player.grow(world)`（若已大则只加分）+1000。
  - `flower`：静止，玩家碰到 → `world.player.setWeapon(world, 'flame')`（并 +1000）。
  - `star`：弹跳移动（速度 `ITEM.STAR_SPEED`，落地弹起 `ITEM.STAR_BOUNCE`），玩家碰到 → `world.player.startStar(world)` +1000。
  - `oneup`：同蘑菇移动，玩家碰到 → `world.addOneUp()`（无飘分或 1UP 文字）。
  - `weapon`（武器胶囊，带 `weaponId: WeaponId` 字段，从 `CAPSULE_ROTATION` 轮换取）：水平移动/漂浮，玩家碰到 → `world.player.setWeapon(world, weaponId)`。**也可以是静态悬浮胶囊**（从问号块/飞行舱掉出后落地悬浮，碰到即得）。实现者选一种并测试。
  - 冒出动画：从 `(x, y)` 向上冒出 `ITEM.EMERGE_FRAMES` 帧后再开始移动（初始嵌在方块里，期间不可被碰到）。
- 所有道具 `kind:'item'`，`stompable` 无关；被玩家碰到后 `alive=false`。

### BulletSpec（`types.ts`）

```ts
export interface BulletSpec {
  owner: 'player' | 'enemy';
  x: number; y: number; vx: number; vy: number;
  dmg?: number; pierce?: number; frame?: string; life?: number;
  /** 火焰弹摆动 */
  wave?: { amp: number; period: number; baseX: number; baseY: number; nx: number; ny: number };
  /** 敌方子弹发射者（避免自伤） */
  sourceId?: number;
}
```

### D. 渲染/背景/HUD/特效（`src/game/bg.ts`, `src/game/hud.ts`, `src/game/fx.ts`）

```ts
// bg.ts —— 关卡背景（天空、山、云、灌木、城堡装饰），在瓦片之前画
export function drawBackground(r: Renderer, cam: Camera, frame: number): void;

// hud.ts —— 顶栏
export function drawHud(r: Renderer, s: HudState, atlas: Atlas): void;
export interface HudState { lives: number; score: number; coins: number; world: string; time: number; weapon: string; checkpoint: number; star: boolean; }
// 现状已有初版 hud.ts，可美化

// fx.ts —— 特效/飘分/金币弹出/碎砖与敌人爆炸
export function createFx(kind: 'boom' | 'spark' | 'debris', x: number, y: number, vx?: number, vy?: number): Fx;
export function createText(x: number, y: number, text: string): Fx;
export function createCoinPop(x: number, y: number, count?: number): CoinPop; // 问号块顶出的金币：向上弹起再落下，每个加 1 金币 +200 分
export function updateFx(world: World, list: Entity[]): void; // world 的 update 负责逐个 update；fx 自带 update/draw
```

### E. 关卡（`src/game/level.ts` + `tools/audit-level.mjs` + `tests/level.test.mjs`）

- 已给初稿（212 列）。E 负责：
  - 用脚本做静态校验：地面缺口不落在检查点/出生点/敌人刷新点；所有出生实体脚底下方 1px 内是实心（或明确是飞行类）；检查点都在实心地面上；坦克/炮台/飞行舱数量合理；问号块 `qMeta` 完整；旗杆/城堡在终点之后；`START_X/START_Y` 下方是实心。
  - 迭代关卡，让 1-1 节奏接近原版 + 魂斗罗元素：前 1/3 教学（无魂斗罗敌人），中段引入跑步兵与炮台，后 1/3 密集。确保任意两个坑之间都有落点，全关卡可用“正常跑+跳”通关（可加一个可达性模拟测试）。
  - `tests/level.test.mjs`：用 node:test 断言上述。
  - 不修改 `level.ts` 的导出名和 `LevelData` 字段（集成者 A 依赖）。

### F. 测试与验证

- `tests/*.test.mjs`：`node --test`。可导入 `.ts` 模块直接测。覆盖：物理/玩家（A 写，F 审）、武器表、每个敌人的行为（用 mock World）、道具效果、关卡静态约束、图集审计。
- `tools/cdp.mjs`：极简 Chrome DevTools Protocol 客户端（Node 24 内置 `WebSocket` + `fetch`）：启动 `tools/serve.mjs`、用 `--headless=new --remote-debugging-port=9222 --user-data-dir=<临时目录>` 起 Chrome（路径 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`），`Runtime.evaluate`、`Page.captureScreenshot`（存 PNG）、`Input.dispatchKeyEvent`。参考用法：
  ```js
  import { launchChrome } from './cdp.mjs';
  const b = await launchChrome({ url: 'http://127.0.0.1:5173/?test=1' });
  await b.waitFor('window.__GAME__ && window.__GAME__.state === "title"');
  await b.screenshot('docs/shots/title.png');
  await b.close();
  ```
- `tools/e2e.mjs`：完整端到端：加载页面 → 标题截图 → 按键开始 → 走到第一个问号块 → 顶出蘑菇 → 吃蘑菇 → 踩死一只蘑菇怪 → 打死一个跑步兵 → 到达旗杆 → 过关画面，断言各状态（通过页面暴露的 `window.__GAME__` 状态，见下）。

## 3. 页面暴露的调试/测试接口（A 在 main.ts 中实现）

```ts
window.__GAME__ = {
  state: string; frame: number; fps: number;
  player: { x, y, vx, vy, big, weapon, lives, score, coins, onGround, prone, hp, star, invuln };
  enemies: Array<{ type, x, y, hp, alive }>;
  items: Array<{ kind, x, y }>;
  // 测试辅助
  startGame(): void;                   // 等价于在标题页按 Enter
  skipTo(x: number): void;             // 传送玩家到世界 x（调试/测试）
  setInvincible(v: boolean): void;
  setInput(btn: string, down: boolean): void; // 直接注入输入（绕过键盘）
  stepFrames(n: number): void;         // 暂停 rAF 由测试驱动推进 n 帧
  pauseLoop(v: boolean): void;
  errors: string[];                    // window.onerror / unhandledrejection 收集
};
```

## 4. 验收（Definition of Done）

- `node tools/audit-atlas.mjs` 通过。
- `node --test tests/*.test.mjs` 全绿。
- `node tools/e2e.mjs` 全绿（真实 Chrome 无头跑完上面流程，截图保存在 `docs/shots/`）。
- 人工可玩：`node tools/serve.mjs` → http://127.0.0.1:5173 。
