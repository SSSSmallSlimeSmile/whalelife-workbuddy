#!/usr/bin/env node
/**
 * 打包：
 *   1) WorkBuddy-<版本>.zip           —— 发布包（仓库原布局，解压后跑 setup.mjs 或 安装.bat）
 *   2) WorkBuddy-<版本>-PR.zip        —— 对比作者 0.3.0 的补丁包：PR.patch + README-PR.md
 * 输出到桌面（--out 可改）。
 * 用法：node tools/pack.mjs [--out=<目录>] [--no-zip]
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const args = process.argv.slice(2);
const arg = (name, fallback = "") => {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  const eq = args.find((a) => a.startsWith(name + "="));
  return eq ? eq.slice(name.length + 1) : fallback;
};
const OUT = resolve(arg("--out", join(homedir(), "Desktop")));
const NO_ZIP = args.includes("--no-zip");
const AUTHORS_ZIP = arg("--author-zip", join(homedir(), "Desktop", "WL-Buddy积分插件-0.3.0.zip"));

const yaml = readFileSync(join(ROOT, "plugin.yaml"), "utf8");
const VERSION = (/(?:^|\n)version:\s*(\S+)/.exec(yaml) || [])[1] || "?";

const SKIP = new Set(["data", ".git", "node_modules"]);
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  let n = 0;
  for (const name of readdirSync(from)) {
    if (SKIP.has(name)) continue;
    cpSync(join(from, name), join(to, name), { recursive: true });
    n++;
  }
  return n;
}
const zip = (dir, zipPath) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    `Compress-Archive -Path '${dir}' -DestinationPath '${zipPath}' -Force`], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("Compress-Archive 失败: " + (r.stderr || r.stdout));
};

const work = mkdtempSync(join(tmpdir(), "wb-pack-"));
let releaseZip = "", prZip = "";
try {
  // ── 1. 发布包 ─────────────────────────────────────────
  const relName = `WorkBuddy-${VERSION}`;
  const relDir = join(work, relName);
  const n = copyTree(ROOT, relDir);
  const relZipPath = join(OUT, `${relName}.zip`);
  if (!NO_ZIP) zip(relDir, relZipPath);
  releaseZip = relZipPath;
  console.log(`发布包：${relZipPath}（${n} 个条目）`);

  // ── 2. PR 补丁包：对我们和作者 0.3.0 的同名文件逐个 diff ──────
  const prName = `WorkBuddy-${VERSION}-PR`;
  const prDir = join(work, prName);
  mkdirSync(prDir, { recursive: true });
  const PATCH = "PR.patch";
  if (!existsSync(AUTHORS_ZIP)) {
    console.log(`没有作者 0.3.0 的包（${AUTHORS_ZIP}），跳过 PR 补丁`);
  } else {
    const authorDir = join(work, "author-0.3.0");
    mkdirSync(authorDir, { recursive: true });
    // 不用 Expand-Archive：本机的 powershell.exe 是 PS7，Expand-Archive 报 ExtractToDirectory 重载找不到（MethodCountCouldNotFindBest）。
    // Windows 自带的 tar.exe（bsdtar）解 zip 稳。
    const r = spawnSync("tar.exe", ["-xf", AUTHORS_ZIP, "-C", authorDir], { encoding: "utf8" });
    if (r.status !== 0 || !existsSync(join(authorDir, "buddy-credits", "index.ts"))) {
      throw new Error("解压作者包失败: " + String(r.stderr || r.stdout || "").slice(0, 400));
    }

    // 作者包里的相对路径 → 我们仓库里的相对路径
    const MAP = [
      ["buddy-credits/index.ts", "index.ts"],
      ["buddy-credits/plugin.yaml", "plugin.yaml"],
      ["buddy-credits/README.md", "README.md"],
      ["intl/wb-proxy.mjs", "intl/wb-proxy.mjs"],
      ["intl/wb-intl-checkin.mjs", "intl/wb-intl-checkin.mjs"],
      ["setup.mjs", "setup.mjs"],
      ["add-wl-provider.mjs", "add-wl-provider.mjs"],
      ["apply-wl-fixes.mjs", "apply-wl-fixes.mjs"],
      ["安装.bat", "安装.bat"],
      ["反代开关.bat", "反代开关.bat"],
      ["反代开关.ps1", "反代开关.ps1"],
      ["checkin.bat", "checkin.bat"],
      ["INSTALL.md", "INSTALL.md"]
    ];
    // git diff 会给带反斜杠/盘符的绝对路径加引号，事后替换不好使；
    // 所以先在临时目录里摆成 old/<路径> 与 new/<路径>，用相对路径 diff，再把 a/old 与 b/new 换回 a/ 与 b/。
    const cmpDir = join(work, "cmp");
    const chunks = [];
    const stats = [];
    for (const [aRel, bRel] of MAP) {
      const a = join(authorDir, aRel);
      const b = join(ROOT, bRel);
      if (!existsSync(a) || !existsSync(b)) { stats.push(`  ${aRel}：${!existsSync(a) ? "作者包里没有" : "我们这边没有"} → 跳过`); continue; }
      for (const [tag, src] of [["old", a], ["new", b]]) {
        const to = join(cmpDir, tag, aRel);
        mkdirSync(dirname(to), { recursive: true });
        cpSync(src, to);
      }
      const g = spawnSync("git", ["diff", "--no-index", "--no-color", "--", "old/" + aRel, "new/" + aRel], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd: cmpDir });
      if (g.status === 0) { stats.push(`  ${aRel}：一模一样`); continue; }
      let d = String(g.stdout || "");
      d = d.split("a/old/").join("a/").split("b/new/").join("b/");
      chunks.push(d);
      const plus = (d.match(/^\+[^+]/gm) || []).length;
      const minus = (d.match(/^-[^-]/gm) || []).length;
      stats.push(`  ${aRel}：+${plus} −${minus}`);
    }
    writeFileSync(join(prDir, PATCH), chunks.join("\n"), "utf8");
    console.log(`PR 补丁：${chunks.length} 个文件有差异\n` + stats.join("\n"));

    // README-PR：给作者看的说明
    const prReadme = `# WorkBuddy 插件 ${VERSION} · 相对 0.3.0 的补丁说明

这包是给上游 **0.3.0** 的 diff：\`${PATCH}\`（git diff 格式，路径按 0.3.0 包里的布局）。
在 0.3.0 的仓库根目录打：\`git apply -p1 PR.patch\`（或 \`git apply --check PR.patch\` 先看能不能打上）。

## 改了哪些文件

${stats.map((x) => x.replace(/^  /, "- ")).join("\n")}

## 要点

### 修 bug（0.3.0 里还在的）

- \`index.ts\` 积分口径：0.3.0 里 \`if (remain <= 0) continue\` 在取 \`CycleCapacityRemainPrecise\` **之前**，按月发的体验包会被当成 0 跳过。这里先取 \`perCycle\` 再判 0。
- \`index.ts\` 号编号：\`found.length + 1\` 会在中间缺凭证时错位；改成按目录名里的数字（\`.waygate2\` 就是号 2），\`.waygate.bak\` 这类不算号。
- \`add-wl-provider.mjs\`：命中已有 provider 时直接 \`return existing\`，不更新 api_key。wb 重新登录后 key 变了，WL 还用旧的 → 401。现在会更新 key。
- \`setup.mjs\`：WL 目录写死 \`E:\\\\\` / \`D:\\\\\` / \`~\\\\whalelife-main\`；改成 \`--wl-dir\` → \`WHALELIFE_DIR\` → 脚本位置反推 → 常见盘符。账号表改成合并写（不覆盖手改条目）。装插件改成整目录复制（现在要带上 \`intl/\`）。
- \`反代开关.ps1\`：见端口被占就 \`taskkill /F /T\`，会误杀别人的进程；改成先看命令行，只有带 \`waygate\` 的才结束，别人占的只报 PID 并顺延端口。
- \`apply-wl-fixes.mjs\`：定位顺序先认 \`<WL>/core\`（直接跑源码的工作区），再退回更新器的 \`active\`；原来的顺序在本机 \`state.json.active = null\` 时会去改没在用的 \`releases/0.1.6\`，日志还报 OK。

### 新功能（0.3.0 没有的）

- 昵称显示、24 小时余额走势（\`data/history.json\` 采样）、提醒线、逐号签到（全部号 + 单号两个入口）、页面上起停反代（先查端口归属，不误杀）、起停按钮互斥 + 两次确认、不弹前台窗口（不再 \`detached\`）。
- 「账号」页签：国内版 / 国际版新增、逐号登录（授权链接显示在卡里）、改标签、看日志、移除（两次确认 + \`confirm:true\`）。
- 「模型」页签：国内版走 \`GET /v2/enterprises/personal/models\` 列清单与倍率；国际版逐模型探测可用性并记订阅类型（\`personal_free_user\` 等），结果按账号缓存。
- 「消耗」页签：\`/billing/meter/get-user-request-usage\` 按天、按模型翻账（注意：0.3.0 里 \`fetchTodayUsage\` 拼的是 \`base + "/billing/meter/…"\`；国内 \`copilot.tencent.com\` 与 国际 \`www.workbuddy.ai\` 都是**不带 /v2** 的那条路径，带 /v2 会 404）。
- 定时签到：每天固定时间自动跑所有号；缓存里今天都显示已签就记「跳过」；失败隔 30 分钟再试。
- \`apply-wl-fixes.mjs --json\`：静音输出末尾一行 \`###{wl,core,pond,changed}\`；插件加载后自动跑一次并在页面显示「WL 补丁：core ✓ · 鱼塘 ✓」，鱼塘 \`main.js\` 被插件更新冲掉会自动补回来。
- 国际版多号：\`.wb-proxy\` 是号 1，\`.wb-proxy2\`… 顺排，端口 8377 起；\`wb-proxy.mjs\` 在 Windows 上用 \`cmd /c start\` 开浏览器（原来的 \`exec("open …")\` 是 macOS 命令，Windows 上失败且无人接，进程会退）。

### 没做的

- 0.3.0 里 \`index.ts\` 的页面仍是 GET 请求 + 缺少两个接口的路由；这里沿用 0.1.2 起就改成 POST 的版本（宿主 \`ctx.web.api\` 注册的是 POST）。
- 没改上游的 \`wb-proxy.mjs\` 协议逻辑，只修了上面那一处开浏览器。
`;
    writeFileSync(join(prDir, "README-PR.md"), prReadme, "utf8");

    const prZipPath = join(OUT, `${prName}.zip`);
    if (!NO_ZIP) zip(prDir, prZipPath);
    prZip = prZipPath;
    console.log(`PR 包：${prZipPath}`);
  }
} finally {
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
console.log(JSON.stringify({ version: VERSION, releaseZip, prZip }));
