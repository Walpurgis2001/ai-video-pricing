// LibTV 抓取（纯 HTTP，无需浏览器）：套餐接口匿名；模型计价接口需要 LIBTV_TOKEN（仓库 Secrets）
import fs from "node:fs";
import path from "node:path";
const RAW = path.join(import.meta.dirname, "..", "raw");
fs.mkdirSync(RAW, { recursive: true });
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", Accept: "application/json" };
const report = { libtv: {} };
try {
  let j = null, err = null;
  const HOSTS = ["https://www.liblib.tv", "https://api2.liblib.art", "https://www.liblib.com"];
  for (let round = 0; round < 3 && !j; round++) for (const host of HOSTS) {
    if (j) break;
    try { const r = await fetch(host + "/api/www/member/packages?packageType=TRAIN&libId=0&sourceFrom=libtv", { headers: UA }); if (!r.ok) throw new Error("HTTP " + r.status); j = await r.json(); if (!(j.data || []).length) { j = null; throw new Error("empty"); } report.libtv.packages_host = host; }
    catch (e) { err = String(e).slice(0, 200); await new Promise((res) => setTimeout(res, 2000)); }
  }
  if (!j) throw err || "packages fetch failed";
  fs.writeFileSync(path.join(RAW, "libtv_packages.json"), JSON.stringify(j));
  report.libtv.packages = (j.data || []).length;
} catch (e) { report.libtv.packages_error = String(e).slice(0, 200); }
const token = process.env.LIBTV_TOKEN || "";
const MODELS = { "sd 2.6": "star-video2.6", "kling 4.5 preview": "kling-v4-5" };
const prices = {};
if (!token) report.libtv.calculator = "no LIBTV_TOKEN";
for (const [label, key] of Object.entries(MODELS)) {
  prices[label] = {};
  for (const dur of [5, 10]) {
    try {
      const body = { params: { prompt: "", model: key, modeType: "text2video", count: 1, ratio: "adaptive", resolution: "1080p", duration: dur, enableSound: "on", textList: [], imageList: [], imageLabelList: [], videoList: [], audioList: [] },
        metadata: { node_id: "v-pricing", project_id: "pricing" }, provider: key, model: key, taskType: "video", requestId: "pricing" + dur };
      const r = await fetch("https://api.liblib.tv/api/task/generation/power/calculator", { method: "POST", headers: { ...UA, "Content-Type": "application/json", Origin: "https://www.liblib.tv", Referer: "https://www.liblib.tv/", token }, body: JSON.stringify(body) });
      const j = await r.json();
      prices[label][dur] = j.code === 0 && j.data ? { power: j.data.power, originalPrice: j.data.originalPrice, discountRatio: j.data.discountRatio } : { error: j.code, msg: j.msg };
      await new Promise((res) => setTimeout(res, 300));
    } catch (e) { prices[label][dur] = { error: String(e).slice(0, 200) }; }
  }
}
fs.writeFileSync(path.join(RAW, "libtv_task_prices.json"), JSON.stringify(prices));
report.libtv.calculator = Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, v[5]]));
console.log("FETCH_REPORT_LIBTV " + JSON.stringify(report));
