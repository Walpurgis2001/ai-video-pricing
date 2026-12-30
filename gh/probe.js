// GitHub Actions 可行性验证：在 GitHub 的服务器上用 Playwright 抓取即梦 / 可灵会员页，检查是否被拦截
const { chromium } = require("playwright");
const fs = require("fs");

const JIMENG = "https://jimeng.jianying.com/ai-tool/home";
const KLING = "https://klingai.com/app/membership";
const out = { jimeng: {}, kling: {}, captcha: {} };

async function grab(page, urlPart, action, waitMs = 15000) {
  return new Promise(async (resolve) => {
    let resolved = null;
    const onResp = async (resp) => {
      if (resp.url().includes(urlPart) && !resolved) {
        try { resolved = { status: resp.status(), body: await resp.text() }; } catch {}
      }
    };
    page.on("response", onResp);
    try { await action(); } catch (e) { out.lastError = String(e).slice(0, 200); }
    const t0 = Date.now();
    while (!resolved && Date.now() - t0 < waitMs) await page.waitForTimeout(500);
    page.off("response", onResp);
    resolve(resolved);
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--disable-blink-features=AutomationControlled", "--lang=zh-CN"] });
  const ctx = await browser.newContext({ locale: "zh-CN", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", viewport: { width: 1440, height: 900 } });
  // ---- 即梦 ----
  try {
    const page = await ctx.newPage();
    await page.goto(JIMENG, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(10000);
    out.jimeng.title = await page.title();
    out.captcha.jimeng = /验证|captcha|verify|滑动/i.test(await page.content());
    const r = await grab(page, "subscription/price_list", async () => { await page.getByRole("button", { name: /开通会员/ }).first().click({ timeout: 15000 }); });
    if (r) {
      const d = JSON.parse(JSON.parse(r.body).response);
      const p = (d.vip_price_list || []).find(x => x.product_id === "1028.jimeng.web.yearly.ultra.45off");
      out.jimeng.status = r.status; out.jimeng.products = (d.vip_price_list || []).length;
      out.jimeng.ultra_yearly_price = p ? p.total_amount / 100 : null;
    } else out.jimeng.status = "no-response";
  } catch (e) { out.jimeng.error = String(e).slice(0, 200); }
  // ---- 可灵 ----
  try {
    const page = await ctx.newPage();
    const r = await grab(page, "memberships-by-duration", async () => { await page.goto(KLING, { waitUntil: "domcontentloaded", timeout: 60000 }); }, 20000);
    out.kling.title = await page.title();
    out.captcha.kling = /验证|captcha|verify|滑动/i.test(await page.content());
    if (r) {
      const d = JSON.parse(r.body).data;
      const pk = d.tabs.find(t => t.tabKey === "subscription-yearly").packages.find(p => p.packageName === "s4vip-subscription-yearly");
      out.kling.status = r.status; out.kling.s4vip_yearly_price = pk.prices[0].price / 100; out.kling.credits_per_month = pk.points[0].amount / 100;
    } else out.kling.status = "no-response";
  } catch (e) { out.kling.error = String(e).slice(0, 200); }
  await browser.close();
  fs.writeFileSync("probe_result.json", JSON.stringify(out, null, 1));
  console.log("PROBE_RESULT " + JSON.stringify(out));
  const ok = out.jimeng.ultra_yearly_price != null && out.kling.s4vip_yearly_price != null;
  process.exit(ok ? 0 : 2);
})().catch((e) => { console.log("PROBE_RESULT " + JSON.stringify({ fatal: String(e).slice(0, 300) })); process.exit(1); });
