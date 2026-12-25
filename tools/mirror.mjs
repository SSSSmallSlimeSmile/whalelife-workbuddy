#!/usr/bin/env node
/**
 * 更新本地 git 仓库的 bare 镜像（搬家时留下的那个隐患：仓库本体在 WL 插件目录里，
 * 重装/清理 plugins 会把 .git 一起带走）。
 *
 * 用法：node tools/mirror.mjs [--dest=K:\Github\whalelife-plugin-buddy-credits-mirror.git] [--quiet]
 * 没有就 clone --mirror；有就把所有 refs 强推过去（fetch +refs/*:refs/* --prune）。
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const argv = process.argv.slice(2);
const arg = (n, d = "") => {
  const eq = argv.find((a) => a.startsWith(n + "="));
  if (eq) return eq.slice(n.length + 1);
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};
const quiet = argv.includes("--quiet");
const dest = resolve(arg("--dest", join(ROOT, "..", "..", "..", "..", "Github", "whalelife-plugin-buddy-credits-mirror.git")));

const git = (args, opts = {}) => spawnSync("git", args, { encoding: "utf8", ...opts });
let r;
if (!existsSync(dest)) {
  r = git(["clone", "--mirror", ROOT, dest]);
  if (r.status !== 0) { console.error("clone --mirror 失败：", r.stderr || r.stdout); process.exit(1); }
  if (!quiet) console.log("建好镜像：", dest);
} else {
  // 指向本仓库就强推全部 refs，否则只报它指到哪
  const url = git(["--git-dir", dest, "remote", "get-url", "origin"]).stdout.trim();
  if (resolve(url).toLowerCase() !== resolve(ROOT).toLowerCase()) {
    console.error(`镜像的 origin 指向 ${url}，不是这个仓库（${ROOT}）；不动它。`);
    process.exit(1);
  }
  r = git(["--git-dir", dest, "fetch", "origin", "+refs/*:refs/*", "--prune"]);
  if (r.status !== 0) { console.error("fetch 失败：", r.stderr || r.stdout); process.exit(1); }
  if (!quiet) console.log("镜像已更新：", dest);
}
const head = git(["--git-dir", dest, "log", "--oneline", "-1"]).stdout.trim();
const count = git(["--git-dir", dest, "rev-list", "--count", "--all"]).stdout.trim();
console.log(`${head}  （共 ${count} 个提交）`);
