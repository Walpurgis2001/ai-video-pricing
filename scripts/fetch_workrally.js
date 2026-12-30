// WorkRally 云端抓取（GitHub Actions / Playwright）：用 Secrets 中的登录 Cookie 打开首页 → 真实鼠标点击横幅「立即抢购」打开会员弹窗
// → 切到「按年购买」→ 从 DOM 读取各档「低至 X 元/积分」等 → 页面内调用 Billing/Pricing 取模型 1080P 积分 → raw/workrally.json
// 口径（特例）：积分单价直接采用性价比最高档位卡片上显示的「低至 X 元/积分」。
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const RAW = path.join(__dirname, "..", "raw");
fs.mkdirSync(RAW, { recursive: true });
const MODELS = { "sd 2.6": "3w2qhjc3by", "kling 4.5 preview": "hq3qxm7a96" };
const PARSE_PLANS = `(() => { const all=[...document.querySelectorAll('*')].filter(e=>e.childElementCount===0).map(e=>(e.textContent||'').trim()).filter(Boolean);
  const names=['普通会员','高级会员','超级会员','至尊会员']; const plans=[];
  for (const n of names) { const i=all.indexOf(n); if(i<0) continue; const seg=all.slice(i,i+60);
    const low=seg.map(x=>x.match(/低至([\\d.]+)元\\/积分/)).find(Boolean);
    const pi=seg.indexOf('¥'); const price=pi>=0?Number(seg[pi+1].replace(/,/g,'')):null;
    const bi=seg.indexOf('基础积分/月'); const base=bi>0?Number(seg[bi-1].replace(/,/g,'')):null;
    const bonusIdx=seg.findIndex((x,k)=>/^[+\\d,]+$/.test(x)&&/加赠/.test(seg[k+1]||'')&&k!==bi-1); const bonus=bonusIdx>=0?Number(seg[bonusIdx].replace(/[+,]/g,'')):0;
    const gi=seg.indexOf('额外加赠会员'); const gift=gi>=0&&/^\\d+\\s*个月$/.test(seg[gi+1]||'')?Number(seg[gi+1]):0;
    plans.push({name:n, price, low_price_per_credit: low?Number(low[1]):null, base_per_month: base, bonus_per_month: bonus, gift_months: gift}); }
  return plans; })()`;
const PRICING = `async (models) => { const call = async (model, duration) => { const ctx = {model, positive_prompt:"", width:1920, height:1080, resolution:4, duration, enable_sound:true, extra_params:{output_format:"mp4"}, mode:304, ref_images:[], ref_videos:[], ref_audios:[], ref_images_count:0, ref_videos_count:0, ref_audios_count:0, ref_files_count:0, ref_videos_duration:0, ref_audios_duration:0};
    const r = await fetch('/zenstudio/api/trpc/Billing/Pricing', {method:'POST', headers:{'Content-Type':'application/json'}, credentials:'include', body: JSON.stringify({mode:1, items:[{tx_type:'task', biz_type:'solo', context: JSON.stringify(ctx)}]})}); const j = await r.json(); const x = (j.response||{}).results||[]; return x[0] ? {cost: Number(x[0].token_cost), standard: Number(x[0].standard_token_cost)} : null; };
  const out = {}; for (const [label, model] of Object.entries(models)) { const a = await call(model, 5), b = await call(model, 10); out[label] = {quotes: {5: a, 10: b}, credits_per_5s: a ? a.cost : null}; } return out; }`;

(async () => {
  const report = { workrally: {} };
  const cookies = (() => { try { return JSON.parse(process.env.WORKRALLY_COOKIES || "[]"); } catch { return []; } })();
  if (!cookies.length) { report.workrally.error = "no WORKRALLY_COOKIES"; console.log("FETCH_REPORT_WORKRALLY " + JSON.stringify(report)); fs.writeFileSync(path.join(RAW, "workrally_report.json"), JSON.stringify(report)); process.exit(0); }
  const browser = await chromium.launch({ headless: true, args: ["--lang=zh-CN"] });
  const ctx = await browser.newContext({ locale: "zh-CN", viewport: { width: 1600, height: 1000 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" });
  await ctx.addCookies(cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || "/", httpOnly: !!c.httpOnly, secure: c.secure !== false, sameSite: "Lax" })));
  const page = await ctx.newPage();
  try {
    await page.goto("https://workrally.qq.com/", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(12000);
    const user = await page.evaluate(() => fetch("/zenstudio/api/user", { credentials: "include" }).then((r) => r.json()).then((j) => j.code).catch(() => "ERR"));
    report.workrally.login_code = user;
    if (user !== 0) throw new Error("login invalid (code " + user + ")");
    // 打开会员弹窗：真实鼠标点击横幅「立即抢购」
    const clickByText = async (re) => {
      const rect = await page.evaluate((src) => { const re = new RegExp(src); const els = [...document.querySelectorAll("button,[role=button],div,span,a")].filter((e) => re.test((e.innerText || "").trim()) && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 5 && e.getBoundingClientRect().height < 80); els.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length); if (!els[0]) return null; const b = els[0].getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, re);
      if (!rect) throw new Error("element not found: " + re);
      await page.mouse.move(rect.x, rect.y); await page.mouse.down(); await page.mouse.up();
    };
    // 关闭首次访问的「欢迎入驻」引导弹窗（会挡住横幅）
    const closeWelcome = async () => {
      for (let i = 0; i < 4; i++) {
        const box = await page.evaluate(() => {
          const els = [...document.querySelectorAll("div")].filter((e) => /欢迎入驻/.test(e.innerText || "") && e.getBoundingClientRect().width > 300 && e.getBoundingClientRect().width < 1000);
          if (!els.length) return null;
          els.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width);   // 最外层的弹窗容器
          const r = els[0].getBoundingClientRect();
          const closeEl = [...els[0].querySelectorAll("*")].find((e) => /^(×|✕|✖|x)$/i.test((e.innerText || e.getAttribute("aria-label") || "").trim()) || /close/i.test(e.className && e.className.toString ? e.className.toString() : ""));
          const cb = closeEl ? closeEl.getBoundingClientRect() : null;
          if (cb && cb.width > 0) return { x: cb.x + cb.width / 2, y: cb.y + cb.height / 2 };
          // 右上角关闭图标：按截图比例定位（容器右边 -37、顶边 +17），并确认该点确实命中容器内元素
          const hit = document.elementFromPoint(r.right - 37, r.top + 17);
          return hit && els[0].contains(hit) ? { x: r.right - 37, y: r.top + 17 } : null;
        });
        if (!box) return true;
        if (!box.x) { report.workrally.welcome = "close icon not located"; return false; }
        await page.mouse.click(box.x, box.y); await page.waitForTimeout(1500);
        if (!/workrally\.qq\.com\/?$/.test(page.url())) { await page.goto("https://workrally.qq.com/", { waitUntil: "domcontentloaded", timeout: 60000 }); await page.waitForTimeout(8000); }
        if (!(await page.evaluate(() => /欢迎入驻/.test(document.body.innerText)))) return true;
        await page.keyboard.press("Escape"); await page.waitForTimeout(800);
      }
      return !(await page.evaluate(() => /欢迎入驻/.test(document.body.innerText)));
    };
    report.workrally.welcome_probe = await page.evaluate(() => {
      const leaf = [...document.querySelectorAll("*")].find((e) => e.childElementCount === 0 && /欢迎入驻/.test(e.textContent || ""));
      if (!leaf) return "no welcome text";
      let c = leaf; const chain = [];
      for (let i = 0; i < 8 && c; i++) { const r = c.getBoundingClientRect(); chain.push({ tag: c.tagName, cls: (c.className && c.className.toString ? c.className.toString() : "").slice(0, 60), w: Math.round(r.width), h: Math.round(r.height) }); c = c.parentElement; }
      let box = leaf; for (let i = 0; i < 8 && box.parentElement && box.parentElement.getBoundingClientRect().width < 1000; i++) box = box.parentElement;
      const closeLike = [...box.querySelectorAll("*")].filter((e) => /close|cha|guan/i.test(((e.className && e.className.toString) || "") + (e.getAttribute("aria-label") || ""))).map((e) => ({ tag: e.tagName, cls: (e.className && e.className.toString ? e.className.toString() : "").slice(0, 60), r: (() => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })() }));
      return { chain, closeLike, box: (() => { const b = box.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; })(), html: box.outerHTML.slice(0, 500) };
    });
    await closeWelcome();
    report.workrally.welcome_after = await page.evaluate(() => [...document.querySelectorAll("*")].some((e) => e.childElementCount === 0 && /欢迎入驻/.test(e.textContent || "") && e.getBoundingClientRect().width > 0));
    const modalOpen = () => page.evaluate(() => { const t = document.body.innerText; return /至尊会员/.test(t) && /按年购买/.test(t); });
    const openModal = async () => {
      const attempts = [
        async () => {
          const rects = await page.evaluate(() => { const els = [...document.querySelectorAll("*")].filter((e) => (e.innerText || "").trim() === "立即抢购" && e.getBoundingClientRect().width > 0); return els.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, tag: e.tagName, w: b.width }; }).sort((a, b) => b.w - a.w); });
          report.workrally.banner_rects = rects;
          for (const r of rects) { await page.mouse.move(r.x, r.y); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); await page.waitForTimeout(5000); if (await modalOpen()) return; }
        },
        async () => { await clickByText("^积分充值$"); await page.waitForTimeout(3000); report.workrally.after_recharge = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => e.childElementCount === 0).map((e) => (e.textContent || "").trim()).filter((t) => t && t.length <= 16 && /会员|充值|购买|开通|积分/.test(t)).slice(0, 20)); await clickByText("会员|开通|购买"); await page.waitForTimeout(5000); },
        async () => {   // 画布页：横幅点击在本机实测可打开弹窗
          const cid = await page.evaluate(() => fetch("/zenstudio/api/trpc/CanvasDesktop/ListCanvas", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ page: 1, page_size: 1 }) }).then((r) => r.json()).then((j) => { const items = (j.response && (j.response.items || j.response.canvas_list || j.response.list)) || []; const it = items[0] || null; return it ? (it.canvas_id || it.id || it.canvasId) : null; }).catch(() => null));
          report.workrally.canvas = cid;
          if (!cid) throw new Error("no canvas id");
          await page.goto("https://workrally.qq.com/toolbox/canvas/" + cid, { waitUntil: "domcontentloaded", timeout: 60000 }); await page.waitForTimeout(12000);
          const rects = await page.evaluate(() => { const els = [...document.querySelectorAll("*")].filter((e) => (e.innerText || "").trim() === "立即抢购" && e.getBoundingClientRect().width > 0); return els.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width }; }).sort((a, b) => b.w - a.w); });
          for (const r of rects) { await page.mouse.move(r.x, r.y); await page.waitForTimeout(200); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); await page.waitForTimeout(6000); if (await modalOpen()) return; }
        },
        async () => { await clickByText("^姚$|^登录$"); await page.waitForTimeout(2000); await clickByText("^开通会员$"); await page.waitForTimeout(6000); },
      ];
      for (const a of attempts) { try { await a(); } catch (e) { report.workrally.last_err = String(e).slice(0, 120); } if (await modalOpen()) return true; }
      return false;
    };
    if (!(await openModal())) {
      await page.screenshot({ path: path.join(RAW, "wr_debug.png"), fullPage: false });
      report.workrally.body_head = (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, " | ").slice(0, 600);
      report.workrally.visible = await page.evaluate(() => [...document.querySelectorAll("button,[role=button],a,div,span")].map((e) => (e.innerText || "").trim()).filter((t) => t && t.length <= 20 && /会员|抢购|积分|充值|购买/.test(t)).slice(0, 30));
      throw new Error("membership modal not opened");
    }
    await clickByText("^按年购买$");
    await page.waitForTimeout(3500);
    const plans = await page.evaluate(PARSE_PLANS);
    report.workrally.plans = plans.map((p) => `${p.name}:${p.low_price_per_credit}`).join(",");
    const models = await page.evaluate(PRICING, MODELS);
    report.workrally.models = Object.fromEntries(Object.entries(models).map(([k, v]) => [k, v.credits_per_5s]));
    const out = { fetched_at: new Date().toISOString(), plans, models };
    fs.writeFileSync(path.join(RAW, "workrally.json"), JSON.stringify(out));
  } catch (e) { report.workrally.error = String(e).slice(0, 300); }
  await browser.close();
  fs.writeFileSync(path.join(RAW, "workrally_report.json"), JSON.stringify(report));
  console.log("FETCH_REPORT_WORKRALLY " + JSON.stringify(report));
})();
