# SuperMary — 超级玛丽 × 魂斗罗 · World 1-1

在超级玛丽的场景里，用魂斗罗的方式打枪。网页版、零构建、零依赖，复刻经典 World 1-1。

![title](docs/shots/01-title.png)

## 亮点

- **玛丽的手感**：助跑冲刺、刹车转身、可变高度跳跃、踩怪回弹（按住跳键弹得更高）
- **魂斗罗的火力**：八方向瞄准、卧倒平射/爬行、按住连发，五种武器（步枪 / 机枪 / 散射 / 火焰 / 激光）
- **两套规则合体**：玛丽系敌人（蘑菇怪、乌龟）可踩；魂斗罗系敌人（跑步兵、炮台、飞行舱）带甲不能踩，只能打
- **子弹能打砖**：砖块 2 发打碎，含币砖出 10 连币，问号块从侧面也能打出内容；重装主角头顶碎砖
- **1-1 完整流程**：212×15 瓦片、三处坑、四根水管、砖台与高层砖带、对称阶梯、8+8 金字塔、旗杆 + 城堡、3 个检查点、26 个刷新点
- **原创素材**：65 帧程序化像素图集（256×240 整数倍放大、NES 风格调色板），WebAudio 合成音效与 3 段原创 BGM，不含任何原作素材

## 快速开始

需要 Node.js 24（零依赖，无需 `npm install`）。

```bash
node tools/serve.mjs          # 或 npm run dev
# 打开 http://127.0.0.1:5173
```

> 开发服务器内置 TypeScript 转译（`stripTypeScriptTypes`），改完 `.ts` 刷新页面即可。

## 操作

| 动作 | 键盘 | 手柄 |
|---|---|---|
| 移动 / 瞄准方向 | ← → ↑ ↓ 或 WASD | 十字键 / 左摇杆 |
| 跳跃（按住更高） | Z / 空格 / K | A |
| 冲刺（按住） | Shift | RB / RT |
| 射击（按住连发） | J / X / L | B / X |
| 开始 / 确认 | Enter | Start |
| 暂停 | P / Esc | Back |

手机访问会自动显示触屏虚拟键。`M` 静音。

## 玩法规则

| 项目 | 规则 |
|---|---|
| 生命 | 3 条命，一击死；死亡后在最近检查点重生，扣 1 命、武器回退步枪 |
| 蘑菇 | 重装状态：多抗 1 下（掉甲后 120 帧无敌），并能头顶碎砖 |
| 火花 | 获得 FLAME 火焰枪（穿透 3、弹道摆动） |
| 星星 | 600 帧无敌 + 自动连发 |
| 1UP | 隐藏块里（第一个坑前）；100 金币也加命 |
| 问号块 | 金币 / 蘑菇 / 火花 / 星星 / 武器胶囊（SPREAD、MACHINE、LASER、FLAME 轮换） |
| 飞行舱 | 打掉后掉落武器胶囊 |
| 乌龟 | 踩一下变壳；再踩或侧撞踢出滑行壳，撞墙反弹、清怪 +300；滑行壳再踩停下 |
| 跑步兵 | HP 3，朝玩家跑并点射 |
| 炮台 | HP 4，玩家进入 170px 后三连发 |
| 旗杆 | 抓得越高分越高；滑杆落地后走进城堡过关，剩余时间 ×50 折算分数 |

## 验证

```bash
npm run verify                # 一键：图集审计 + 关卡审计 + 单测 + 真浏览器 e2e
```

| 命令 | 内容 | 结果 |
|---|---|---|
| `node tools/audit-atlas.mjs` | 图集帧齐全、像素字符合法 | OK，65 帧 |
| `node tools/audit-level.mjs` | 关卡静态校验（坑/方块/刷新点/检查点/旗杆/城堡/台阶/可达性 BFS） | OK |
| `node --test tests/*.test.mjs` | 单元测试（物理、玩家、世界、敌人、道具、特效、关卡） | 161 / 161 通过 |
| `node tools/e2e.mjs` | 无头 Chrome 真实页面端到端（19 步） | 19 PASS / 0 FAIL / 0 WARN |

e2e 覆盖：标题→开始、移动（真实键盘 + 注入）、跳跃、顶金币块、顶蘑菇→变大、真实跳跃踩 goomba（回弹 +100 + 变扁 + 消失）、平射 / 上射 / 卧倒、重装顶碎砖、击杀跑步兵 +200、武器块出胶囊、检查点 + 掉坑死亡重生扣命、旗杆 → clear → win、Game Over。截图保存在 `docs/shots/`。

环境：Node 24、macOS 自带 Chrome（`tools/cdp.mjs` 用零依赖 CDP 驱动无头 Chrome；其他平台可设 `CHROME_PATH`）。

## 项目结构

```
index.html            入口页（画布 + 触屏按键 + 样式）
src/
  main.ts             启动、60Hz 主循环、整数倍放大、window.__GAME__ 调试/测试接口
  engine/
    input.ts          键盘 + 手柄 + 虚拟键 → 统一按键边沿
    renderer.ts       256×240 离屏画布、像素字体、调色板替换、整数倍上屏
    assets.ts         65 帧程序化像素图集（NES 调色板）
    audio.ts          WebAudio 芯片音效 + 原创 BGM
    camera.ts         横向卷轴镜头（只前进、像素对齐）
  game/
    constants.ts      物理 / 敌人 / 规则 / 分值的全部可调参数
    physics.ts        分轴 AABB vs 瓦片碰撞（逐列扫描，不穿墙）
    player.ts         玛丽跑跳手感 + 魂斗罗瞄准射击
    world.ts          实体管理、生成、碰撞分发、方块/计分规则、渲染编排
    level.ts          World 1-1 关卡数据（212×15）
    blocks.ts         方块顶撞动画
    weapons.ts        武器表
    items.ts          蘑菇 / 火花 / 星星 / 1UP / 武器胶囊
    hud.ts            顶栏 HUD
    bg.ts             背景（山 / 云 / 灌木 / 草点）
    fx.ts             爆炸 / 碎砖 / 飘分 / 金币弹出
    enemies/
      goomba.ts koopa.ts             玛丽系（可踩）
      soldier.ts turret.ts pod.ts    魂斗罗系（不可踩）
tools/
  serve.mjs           零依赖静态服务器（内置 TS 转译）
  audit-atlas.mjs     图集审计
  audit-level.mjs     关卡审计
  cdp.mjs             零依赖 Chrome DevTools Protocol 客户端
  e2e.mjs             端到端测试（19 步，截图到 docs/shots/）
tests/                node:test 单元测试（161 例）
docs/
  DESIGN.md           设计文档（定位、美术调研、融合玩法、里程碑、实现状态）
  CONTRACTS.md        模块契约（多 Agent 并行开发的接口约定）
  INTEGRATION-NOTES.md 集成备注（各模块偏差与修正）
  shots/              e2e 与试玩截图
```

## 路线图

- [x] World 1-1 完整可玩（玛丽 × 魂斗罗融合）
- [x] 五种武器、五类敌人、道具体系、检查点、过关流程
- [x] 程序化原创像素素材 + 芯片音效/BGM
- [ ] 1-2 地下关、1-4 城堡多部件 Boss
- [ ] 双人模式（P2 换色）
- [ ] 用 Aseprite 图集替换程序化素材（帧名规范见 `src/engine/assets.ts` 的 `REQUIRED_FRAMES`）

## 说明

本项目为个人学习/同人性质，不含任何任天堂或科乐美的原作素材；角色、瓦片、音乐均为原创或程序化生成。
