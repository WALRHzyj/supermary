#!/usr/bin/env node
// 图集审计：校验素材帧齐全、尺寸合法、无缺失像素字符。
// 用法: node tools/audit-atlas.mjs
import { createAtlas, REQUIRED_FRAMES, PAL, frameNames } from '../src/engine/assets.ts';

const atlas = createAtlas();
const names = frameNames(atlas);
const errors = [];

for (const req of REQUIRED_FRAMES) {
  if (!atlas[req]) errors.push(`缺少必需帧: ${req}`);
}
for (const [name, f] of Object.entries(atlas)) {
  if (!f.w || !f.h) errors.push(`${name}: 尺寸非法 ${f.w}x${f.h}`);
  if (!f.rows || f.rows.length !== f.h) { errors.push(`${name}: 行数 ${f.rows?.length} != 高 ${f.h}`); continue; }
  for (let y = 0; y < f.h; y++) {
    if (f.rows[y].length !== f.w) errors.push(`${name}: 第 ${y} 行宽 ${f.rows[y].length} != 宽 ${f.w}`);
    for (const ch of f.rows[y]) {
      if (ch !== '.' && !PAL[ch]) errors.push(`${name}: 未知颜色字符 '${ch}' @row ${y}`);
    }
  }
  if (f.ax < 0 || f.ax > f.w || f.ay < 0 || f.ay > f.h) errors.push(`${name}: 锚点越界 (${f.ax},${f.ay})`);
}

if (errors.length) {
  console.error(`audit-atlas: ${errors.length} 个问题`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log(`audit-atlas OK: ${names.length} 帧, 必需 ${REQUIRED_FRAMES.length} 帧全部存在`);
