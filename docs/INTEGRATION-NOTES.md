# 集成备注（各 Agent 在此追加契约偏差/发现，由集成者 A 统一处理）

- [A] 浏览器端不支持原生 .ts：`tools/serve.mjs` 已内置 Node 24 的 `stripTypeScriptTypes(transform)` 实时转译，**直接改文件刷新即可**，不需要构建步骤。
- [A] 约束：所有源码只用**可擦除 TS 语法**（不要用 enum / namespace / 构造函数参数属性），这样 Node 直接 `import './x.ts'` 跑单测也能通过。
- [A] 类型导入必须写 `import type { ... } from './types.ts'`（或内联 `type`），否则 Node 运行时找不到该导出。

## C

- [C] `createPod(world, x, y)` 签名不含 `dir`，但 `world.spawnFromTriggers()` 对 pod 调 `spawnEnemy('pod', x, y, 1)`（想让它向右漂）。`pod.ts` 现支持两种指定方向：① 可选第 4 参 `createPod(world, x, y, dir)`（向后兼容）；② 模块导出 `nextPodDir: WeakMap<object, -1|1>`，world 在 `spawnEnemy` 的 `case 'pod'` 里加一行 `nextPodDir.set(this, dir); e = createPod(this, x, y);` 即可拿到；两者都没有时默认 `-1`（向左漂）。建议 A 采用 ② 或把 pod 分支改成 4 参调用。
- [C] `pod` 对象故意设 `dormant: true`：`world.resolveCollisions` 对所有非 dormant 的 `family:'contra'` 敌人做接触伤害，而契约要求「碰到飞行舱不伤玩家」。world 对 dormant 的唯一用法就是跳过接触判定（`world.ts:672`），pod 自身照常漂浮/被打/掉武器。副作用：`window.__GAME__.enemies` 里 pod 的 `dormant` 显示为 true（仅调试信息）。若 A 愿改 world，建议把 pod 排除在接触伤害外，然后 pod 可去掉 `dormant: true`。
- [C] 与玩家接触伤害：契约写「soldier/turret 侧向接触 → world.killPlayer('enemy')」。实现里先检查无敌（`player.isInvincible?.()` / `invuln>0` / `star`），然后优先调 `player.hurt(w, 'enemy')`（若存在），否则回退 `world.killPlayer('enemy')`。原因：大身状态撞魂斗罗敌人应只掉护甲并进入无敌（与 `world.resolveCollisions` 语义一致），直接 killPlayer 会把大身秒杀。`tests/world.test.mjs` 的「重装被碰只掉护甲」依赖此行为（已有 world 自身碰撞路径也会处理，这里是双保险）。
- [C] turret 休眠直到玩家进入 170px（欧氏距离，玩家中心 vs 炮台中心）；启动后立即打出第一发（无额外预警帧），一轮 3 发、每 10 帧一发，最后一发后等 `TURRET_FIRE_INTERVAL(130)` 帧再开下一轮。休眠期间不进行接触伤害判定（唤醒帧起才判定）。`e.dormant` 与内部状态同步（world 用作「跳过接触」标记）。
- [C] soldier 开火：直瞄 `(player.x, player.y - 12)`（无提前量），枪口 `(x + facing*6, y - 12)`，速度 `SOLDIER_BULLET_SPEED`；间隔用 id 播种的确定性 LCG，首枪在 80..140 帧内；「玩家在镜头内（±16px）或与士兵距离 <= 200px」才开火。撞墙后锁 24 帧不回头（否则追人逻辑会贴墙抖动）。
- [C] 道具 `emerge`：逻辑 y 一开始就在方块顶面（world 传的 `topY`）；冒出期间不移动/不可拾取，绘制时视觉下移 `emerge/20*16`px 并 `alpha:true`。`emerge` 归零当帧不做拾取判定，下一帧起才可拾取（避免「刚冒完就吃」的边界歧义）。`flower`/`weapon` 激活后静止悬浮（无重力）；`weapon` 的 `weaponId` 优先级：显式传入 > `world.nextWeapon()` > `'spread'` 兜底。
- [C] 拾取计分：所有道具拾取都调 `world.score(RULES.SCORE.item=1000, x, y)`（含 oneup，按契约「每个 update 若重叠…world.score(1000)」；oneup 同时调 `world.addOneUp()`）。蘑菇音效：`Player.grow` 真正变大时自己播 `powerup_big`，所以 items.ts 仅在「已是大身（grow 不播音）」或「玩家无 grow 方法」时补播 `powerup_big`，保证恰好响一次。

## D

- [D] 已替换 `src/game/hud.ts`（保留导出 `drawHud(r, s, atlas)` / `HudState`），实现 `src/game/bg.ts`（`drawBackground` + 附加导出 `BG_PERIODS`）与 `src/game/fx.ts`（`createFx` / `createText` / `createCoinPop`），并新增 `tests/fx.test.mjs`（25 例）。与契约/任务书的偏差与实现选择：
  - `bg.ts`：`BG_PERIODS` 是额外导出（`{cloud:128, hill:192, bush:160, ground:208}`），测试用；不影响契约。山 48×32 / 32×16、云 128px 周期（3 形态，y=47/70/40）、灌木 160px 周期（44 宽）、草点 64px 周期；全部 `fillRect`，无图集/实体依赖；在 cam=0 约 411 次 fillRect（要求 >50）。`frame` 参数当前不参与绘制（背景完全确定性）。
  - `fx.ts`：`createFx` 返回的实体 `(x, y)` 解释为**中心**（与契约「实体位置 = 脚底中心」不同，但符合任务书「boom 位置是中心」；`fx`/`coinpop`/`text` 均不参与碰撞，world 的碰撞循环只处理 bullet/ebullet/enemy，无影响）。`boom`: 16×16，3 帧 × 6 帧 = 18 帧后 `alive=false`，可选 `vx/vy` 每帧加到位置（初速不属于物理，仅漂移）。`spark`: 8×8，5 帧。`debris`: 8×8，重力 0.25，寿命 40 帧，支持 `vx/vy`。`createText`: 每帧 `y -= 0.5`，40 帧后 `alive=false`；绘制为屏幕坐标居中 `tx = round(toScreenX(x) - FONT.width(text)/2)`，1px 黑色阴影 + `#fcfcfc` 正文（双 `r.text` 调用）。`createCoinPop`: 实体 `(x, y)` = 方块顶面中心（脚底锚点），`w=8,h=14`，初速 `vy=-5.2`、重力 0.3，**落回起点（或 45 帧硬上限）即消失**，实际约 35 帧（不是固定 45 帧）；`count>1` 时同实体依次连续弹出 count 枚（首枚落回后再弹下一枚，同一时刻画面上只有 1 枚金币），而非同时多枚；用 `item/coin_0..3` 每 4 帧切换，绘制时把 16×16 帧放到 `(sx-8, sy-13)` 使金币图案底边贴方块顶面。**不触碰** `world.addCoin/score`（由 world 负责）。所有 `draw` 在 atlas 帧缺失 / `img` 为空时用 `fillRect` 兜底，不抛错。
  - `hud.ts`：两行字实际在 y=0..6 与 y=8..14（任务书建议 y=3/y=10；改为 0/8 以便 7px 字高完全落在 16px 顶栏内且不与 y=15 的 1px 深灰分界线重叠）。布局：Line1 `MARY 3`（红）/ `WORLD 1-1`（居中）/ `TIME 400`（<=60 变红）；Line2 `SCORE 000000` / `[hud/coin] x00`（黄）/ `WPN RIFLE`（RIFLE 灰 `#bcbcbc`，其余黄 `#f8d030`）/ 3 个检查点小旗（已到达的黄色，未到达深灰 `#3c3c3c`）/ `*`（星，x=244）。全部文本和图标右缘 <= 250（< 252）；超长武器名/大数字按像素宽度截断或取低位，NaN/负数归一为 0，不出现 `NaN`。`atlas['hud/coin']` 缺失时手绘 5×7 金币兜底。武器名直接取 `s.weapon`（world 传 `WEAPONS[p.weapon].name`，即 `RIFLE/MACHINE/SPREAD/FLAME/LASER`）。
  - 注意：`world.ts:736` 对所有 `alive` 实体调 `e.draw`（不过滤可见性），我的 `draw` 在屏幕外只做 2~3 次 fillRect，开销可忽略。
  - `tests/fx.test.mjs` 用本地 stub Renderer/Camera/Atlas/World，不依赖 world.ts；`node --test tests/fx.test.mjs` 25/25 通过；`node --test tests/*.test.mjs` 151/151 通过；`node tools/audit-atlas.mjs` OK（65 帧）。


## B

- [B] 新增 `src/game/enemies/goomba.ts`、`src/game/enemies/koopa.ts`（导出 `createGoomba(world, x, y, dir=-1, opts?)` / `createKoopa(world, x, y, dir=-1, opts?)`，另导出类型 `GoombaEnemy` / `KoopaEnemy` / `KoopaState`）与 `tests/enemies-mario.test.mjs`（34 例，本地 mock World + 真实 `Level`/`Camera`/`Atlas`；`tests/helpers.mjs` 当时不存在，未创建）。`node --test tests/*.test.mjs` 153/153 通过；`node tools/audit-atlas.mjs` OK（65 帧）。
- [B] **flipX 约定与任务书不同（有意）**：任务书写「`flipX = facing === 1`」，但图集原画（`enemy/koopa_walk_*` 头/眼在右侧列）与 `player.ts`（`flipX: facing === -1`）都是「朝右=原画」。若按 `facing === 1` 翻转，往右走时乌龟会镜像成朝左。两个敌人都按 `flipX: facing === -1` 实现，与 `player.ts`/`world.ts:905` 一致。Goomba 图集对称，翻转只影响测试断言。
- [B] **踩踏/踢壳后的「接触免疫窗口」（6 帧）+ 临时 `dormant` 标记**：`world.ts` 的帧顺序是「实体 update → `resolveCollisions`」，且通用碰撞只对 `state === 'shell'` 的龟壳免伤（`world.ts:690`），滑行壳 (`state === 'slide'`) 不在豁免内。实测（真实 `WorldImpl`）踩壳/踢壳后玩家回弹的那一两帧仍与壳重叠，会被通用碰撞或壳自己的侧杀逻辑误伤（小身直接 die）。因此：
  - 壳被踩/被踢/停下时设 `contactLockUntil = world.frame + 6`，窗口内壳自身不做侧撞踢壳/杀玩家判定；
  - 同一窗口内临时把 `e.dormant = true`（`dormantGuard` 标记 + `dormantBeforeGuard` 存原值），让 `world.resolveCollisions` 的 `if (en.dormant) continue` 跳过它，窗口由 `koopaUpdate` 到期恢复原值（本来未激活的仍恢复为休眠）。语义与 `pod.ts` 的用法一致（dormant 作为「不参与玩家接触」标记）。
  - 若 A 愿意在 `world.resolveCollisions` 里把 `state === 'slide'` 的龟壳也豁免（或按「玩家在壳上方」判），可去掉这层临时 dormant；当前不改 world 也工作正常。
  - 副作用：`window.__GAME__.enemies` 里龟壳在被踩/踢后的 6 帧内 `dormant` 显示为 true（仅调试信息）；e2e 目前不检查 koopa。
- [B] **Goomba 变扁期间 `dormant = true`**：变扁的 20 帧里 world 的通用碰撞会跳过它，避免玩家撞到「尸体」受伤；`goombaUpdate` 在 `state === 'flat'` 时先做倒计时（不再做休眠激活判定），`world` 仍会调它的 `update`/`draw`。`state` 取值 `'walk' | 'flat' | 'dead'`（与 `tools/e2e.mjs:519` 期望的 `'flat'`/`'dead'` 一致）。
- [B] **滑行壳撞玩家的伤害路径**：先查无敌（`player.isInvincible?.()` / `star > 0` / `invuln > 0`），再优先调 `player.hurt(world, 'enemy')`（存在时）→ 大身只掉护甲并进入无敌，小身才 `world.killPlayer('enemy')`；无 `hurt` 的 mock/旧对象回退 `world.killPlayer('enemy')`。与 C 的 soldier/turret 及 `world.resolveCollisions` 语义一致（实测：大身被滑行壳撞 → `big=false, invuln=120, state=play`；小身 → `state=die`）。
- [B] 滑行壳的「从上方」豁免用两个阈值：`p.vy > 0 && (p.y - p.vy) <= en.y - en.h * 0.35`（与 `world.ts:677` 的 `fromAbove` 完全一致，避免 world 判为踩踏、壳却判为侧撞）或 `p.y <= top + 0.4h`（契约的「上部 40%」）。侧撞踢静止壳时会把壳沿踢出方向挪出玩家包围盒（受地形阻挡）；被墙卡住挪不出去则本次不踢（否则同帧通用碰撞会误伤玩家）。
- [B] 重力：两个敌人用 0.44 px/帧²、上限 4.5（= `PLAYER.GRAV_FALL`/`MAX_FALL`），与 `physics.ts` 的 `moveAndCollide` 分轴解算；`world.ts` 对 y > SCREEN_H+48 的实体统一回收，敌人自身还有 y > 300 的兜底。
- [B] `dormant` 激活条件按契约：`world.cam.viewRight > x - ENEMY.ACTIVATE_MARGIN` 或与玩家欧氏距离 < 160px；休眠时 `animT` 不前进（画 idle 帧），激活当帧立即开始移动。注意 `world.spawnEnemy` 目前传 `{ dormant: false }`（由生成器的 `triggerX` 控制激活），所以游戏内敌人都是立即行动；`dormant: true` 路径由单测覆盖（也可直接 `createGoomba/createKoopa(..., { dormant: true })` 使用）。
- [B] 计分/音效/特效逐项按任务书：Goomba 踩 +100 `stomp`；子弹 +100、`spawnFx('boom', x, y-8)`、`boom`。Koopa 踩 → 壳 +100 `stomp`；再踩/侧撞踢 +400 `kick`；滑行壳撞死其他敌人 +300、`boom` fx（有 `hitByShell` 则调它，否则 `alive=false`）；滑行壳被踩停下无分、`stomp`；子弹打中任何状态 +100、`boom`、`boom` fx；壳碰墙反弹播 `shell_hit`。

## E（由集成者 A 接管完成）

- [E] 原 E agent 超时未落盘（只写了 `level.ts` 的改版），由 A 接管补完：`tools/audit-level.mjs`、`tests/level.test.mjs`。
- [E] `level.ts` 采用 E 改版后的 1-1：地面段 `[0,68] [71,85] [90,152] [156,211]`，坑 `69-70 / 86-89 / 153-155`；砖台 76..84（行 9）上方的行 5 砖带全部可站（10 连币砖 80、5、单币砖 84）；121..124 `B?BB`、126..130 行 5 + 126/128/130 行 9 支撑；对称阶梯 138..145；8+8 金字塔 161..176；旗杆前 8 级阶梯 181..188；旗杆 198；城堡 203..208。
- [E] 刷新表（26 个）：goomba×15、koopa×3、soldier×4、turret×2、pod×2；tx<30 无魂斗罗系敌人；所有刷新点脚底有地、触发时在屏幕右侧 0..264px。
- [E] 校验结论：`node tools/audit-level.mjs` OK（pits/检查点/qMeta/砖块金币表/旗杆/城堡/台阶高差/可达性 BFS 全过）；`tests/level.test.mjs` 9 例通过。
- [E] 说明：`audit-level` 的可达性模型是保守静态近似（表面 = 贴地实心堆顶面；可跨 ≤4 格坑、可上 ≤4 格台阶；高于 4 格的结构只允许逐列上下）；真实手感由 e2e 的实机跳跃覆盖。

## F（由集成者 A 接管收尾）

- [F] 原 F agent 已交付 `tools/cdp.mjs`（零依赖 CDP 客户端）与 `tools/e2e.mjs`（19 步端到端），但超时未写收尾说明；A 完成收尾并修正以下 e2e 脚本问题（均为脚本侧，不是游戏 bug）：
  - `walkTo` 增加提前刹车：横向摩擦 0.085/帧，松开后还会滑行 v²/(2a)，原实现冲过目标 ~10px 导致顶不到问号块；
  - `h-goomba-stomp`：路径上先刷出来的总是 tx=34 的 soldier，改为 `window.__GAME_WORLD__.spawnEnemy('goomba', player.x+28, player.y, -1)` 放一只到玩家面前，再原地长按跳（20~27px 起跳、滞空 51 帧、怪走 20px）真实踩头 → 回弹 +100 + 变扁 + 20 帧后消失；
  - `i5-soldier`：改站 30 列平地（29 列是水管顶，会把子弹抬到士兵头顶上方）；
  - `j-weapon`：新版关卡里 78,9 问号块底部是整排砖台，改为通过世界接口在 (78,12) 临时垫一块踏板后真跳顶块；
  - `skipTo` 会 `resetLevelState()` 并 `syncCheckpointTo()`（关卡恢复干净、检查点只前进不后退）。
- [F] `window.__GAME_WORLD__`：main.ts 额外暴露的真实 World 实例，仅 e2e 踩怪/武器块两步使用。
- [F] 最终结果：`node tools/e2e.mjs` → 19 PASS / 0 FAIL / 0 WARN；截图存 `docs/shots/`（01-title、02-play、03-big、04-prone、05a-stomp、05-brick、05a-soldier、05b-weapon、06-respawn、06-clear、07-win、08-gameover 等）。

## A（集成备注）

- [A] `player.ts`：起跳当帧不加重力（launched），落地清 `jumping`；`coyote` 站在地面每帧刷新、`reset()` 时给满；卧倒时允许 0.6 倍速爬行，空中可斜下/垂直向下瞄准。
- [A] `physics.ts`：分轴扫描改为「从旧边缘到新边缘逐列/逐行」扫，高速也不穿薄墙。
- [A] `world.ts`：积分字段改名 `points`（避免与 `score()` 方法重名）；`hitQuestionBlock(tx,ty,true)` 现在把头顶撞到的砖块/实心块转交 `hitBlockFromBelow`（重装碎砖 +50、小身只 bump）；魂斗罗系接触伤害由敌人自身 `update` 负责，world 只在敌人未自行处理时兜底（避免同帧双伤害）；pod 用 `nextPodDir` WeakMap 接收刷新方向。
- [A] `main.ts`：`skipTo` 会重置关卡与检查点；`setInvincible` 同时置 `debugInvincible` 与 `player.invuln`；`pauseLoop(true)` 后由 `stepFrames(n)` 驱动。
- [A] 运行方式：`node tools/serve.mjs [port]` → 浏览器打开 http://127.0.0.1:5173 ；`node --test tests/*.test.mjs`（161 例）；`node tools/audit-atlas.mjs`；`node tools/audit-level.mjs`；`node tools/e2e.mjs`。
