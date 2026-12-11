#!/usr/bin/env node
// 把 dshq 的报告渲染成一枚 SVG 徽章。
//
// 徽章不提交进仓库：CI 每次跑完生成一份，推到 gh-pages 分支，README 引用
// raw.githubusercontent.com/<owner>/<repo>/gh-pages/dshq.svg。这样分数掉下来
// 徽章会跟着掉 —— 写死在仓库里的一枚 SVG 只会永远停在当初那个数字。
//
// 用法：node tools/dshq-badge.mjs dshq-report.json out/dshq.svg
import fs from "node:fs";
import path from "node:path";

const COLORS = { clean: "#12B76A", warn: "#F79009", broken: "#F04438" };
const NEUTRAL = "#98A2B3";

const escape = (value) => String(value).replace(/[<>&"']/g, "");
const clean = (value) => escape(String(value).trim().replace(/[^\w.+-]/g, "")).slice(0, 16);

/**
 * report 里只用两个字段：score（数字或字符串）和 badge（clean/warn/broken）。
 * 缺字段时不要猜，画成「no score」而不是画成 0 分或满分。
 */
export function renderBadge(report) {
  const raw = report?.score;
  const numeric = Number(raw);
  const score = Number.isFinite(numeric) ? String(Math.round(numeric)) : "";
  const badge = clean(String(report?.badge ?? "").toLowerCase());
  const known = Object.hasOwn(COLORS, badge);
  const dot = known ? COLORS[badge] : NEUTRAL;
  const text = score === "" ? "no score" : `dshq ${score}`;
  const tail = known ? badge : "unknown";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="188" height="28" role="img" aria-label="${escape(text)} ${escape(tail)}">`,
    `  <rect width="188" height="28" rx="6" fill="#17181c"/>`,
    `  <rect x="0" y="0" width="56" height="28" rx="6" fill="#635BFF"/>`,
    `  <rect x="48" y="0" width="8" height="28" fill="#635BFF"/>`,
    `  <text x="28" y="18.5" text-anchor="middle" font-family="Inter,Segoe UI,sans-serif" font-size="12" font-weight="600" fill="#fff">dshq</text>`,
    `  <circle cx="72" cy="14" r="4" fill="${dot}"/>`,
    `  <text x="84" y="18.5" font-family="Inter,Segoe UI,sans-serif" font-size="12" font-weight="600" fill="#fff">${escape(text)}</text>`,
    `  <text x="176" y="18.5" text-anchor="end" font-family="Inter,Segoe UI,sans-serif" font-size="10" fill="#98A2B3">${escape(tail)}</text>`,
    `</svg>`,
    "",
  ].join("\n");
}

const isMain = process.argv[1] !== undefined && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href;
if (isMain) {
  const [reportPath, outPath] = process.argv.slice(2);
  if (!reportPath || !outPath) {
    console.error("usage: node tools/dshq-badge.mjs <report.json> <out.svg>");
    process.exit(2);
  }
  const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, renderBadge(report));
  console.log(`wrote ${outPath}`);
}
