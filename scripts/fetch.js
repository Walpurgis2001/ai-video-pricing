// 云端抓取（GitHub Actions / Playwright）：即梦 + 可灵会员页与模型积分接口 → raw/*.json
// 接口带浏览器端签名，所以必须在真实浏览器里让页面自己发请求，这里只截获响应。
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const RAW = path.join(__dirname, "..", "raw");
fs.mkdirSync(RAW, { recursive: true });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const save = (name, r) => { if (r && (r.body !== undefined || r.bodies !== undefined)) fs.writeFileSync(path.join(RAW, name), r.body !== undefined ? r.body : JSON.stringify(r)); return !!(r && (r.body !== undefined || r.bodies !== undefined)); };

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--disable-blink-features=AutomationControlled", "--lang=zh-CN"] });
  const ctx = await browser.newContext({ locale: "zh-CN", userAgent: UA, viewport: { width: 1600, height: 1000 } });
  const report = {};
  // ---------- 即梦 ----------
function collector(page, urlPart) {
  const items = [];
  const onResp = async (resp) => { if (resp.url().includes(urlPart)) { try { items.push({ url: resp.url(), body: await resp.text() }); } catch {} } };
  page.on("response", onResp);
  return { items, stop: () => page.off("response", onResp) };
}
try {
  const page = await ctx.newPage();
  const meta = collector(page, "benefit_metadata"), price = collector(page, "subscription/price_list"), res = collector(page, "resource_position");
  await page.goto("https://jimeng.jianying.com/ai-tool/home", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(9000);
  await page.evaluate(() => { const els = [...document.querySelectorAll("span,div,button")].filter((e) => (e.innerText || "").trim() === "Seedance 2.6" && e.getBoundingClientRect().width > 10); els.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length); if (els[0]) els[0].click(); });
  await page.waitForTimeout(5000);
  await page.getByRole("button", { name: /开通会员/ }).first().click({ timeout: 20000 });
  await page.waitForTimeout(10000);
  meta.stop(); price.stop(); res.stop();
  const merged = {};
  for (const it of res.items) { try { Object.assign(merged, JSON.parse(JSON.parse(it.body).response).resource_info || {}); } catch {} }
  const pl = price.items.find((it) => '"scene":"vip"' === "" ) || price.items[0];
  report.jimeng = {
    price_list: save("jimeng_price_list.json", pl ? { body: pl.body } : null),
    benefit_metadata: save("jimeng_benefit_metadata.json", meta.items.length ? { bodies: meta.items.map((x) => x.body) } : null),
    benefit_metadata_count: meta.items.length,
    resource_keys: Object.keys(merged).length,
  };
  fs.writeFileSync(path.join(RAW, "jimeng_resource.json"), JSON.stringify(merged));
} catch (e) { report.jimeng = { error: String(e).slice(0, 300) }; }
// ---------- 可灵 ----------
  try {
    const page = await ctx.newPage();
    const mb = collector(page, "memberships-by-duration");
    await page.goto("https://klingai.com/app/membership", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(12000);
    mb.stop();
    report.kling = { memberships: save("kling_memberships.json", mb.items[0]) };
    // 报价：在生成页把分辨率切到 1080p，截获 /api/task/price
    const prices = [];
    page.on("response", async (resp) => { if (resp.url().split("?")[0].endsWith("/api/task/price")) { try { const req = resp.request(); prices.push({ post: req.postDataJSON ? req.postDataJSON() : JSON.parse(req.postData() || "{}"), resp: await resp.json() }); } catch {} } });
    await page.goto("https://klingai.com/app/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(12000);
    await page.evaluate(() => { const els = [...document.querySelectorAll("span")].filter((e) => (e.innerText || "").trim() === "480p 样片" && e.getBoundingClientRect().width > 10); if (els[0]) els[0].click(); });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const els = [...document.querySelectorAll("div")].filter((e) => (e.innerText || "").trim() === "1080p" && e.getBoundingClientRect().width > 10 && e.getBoundingClientRect().height < 60); if (els[0]) els[0].click(); });
    await page.waitForTimeout(5000);
    fs.writeFileSync(path.join(RAW, "kling_task_prices.json"), JSON.stringify(prices));
    report.kling.task_prices = prices.length;
  } catch (e) { report.kling = { ...(report.kling || {}), error: String(e).slice(0, 300) }; }
  await browser.close();
  fs.writeFileSync(path.join(RAW, "fetch_report.json"), JSON.stringify(report, null, 1));
  console.log("FETCH_REPORT " + JSON.stringify(report));
})();
