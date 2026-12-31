# -*- coding: utf-8 -*-
"""云端计算：raw/*.json → 各平台最优年付套餐、积分单价、1080P 元/秒 → history.jsonl 追加 + docs/data.js
口径与本地版一致：年付类套餐（含单次 12 个月及以上）中标价÷年积分最低者；年积分含加送月数与通用赠送积分，
不含特定模型专属额度；模型积分取原价，不计限时模型折扣；价格用标价/实际可购首年价，不用需领券的预估价。
用法：python scripts/compute.py --source auto|manual
"""
import io, json, os, re, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "raw")
DOCS = os.path.join(ROOT, "docs")
HISTORY = os.path.join(ROOT, "history.jsonl")
RES = "1080p"


def load(name, default=None):
    p = os.path.join(RAW, name)
    if not os.path.exists(p):
        return default
    return json.load(io.open(p, encoding="utf-8"))


def libtv():
    pkgs = load("libtv_packages.json")
    if not pkgs:
        return None
    prices = load("libtv_task_prices.json") or {}
    cands = []
    for p in pkgs.get("data", []):
        if (p.get("validMonth") or 0) < 12 or p.get("price", 0) <= 0:
            continue
        snaps = p.get("promotionSnapshots") or []
        power = p["attr"]["totalPower"]
        credits = power * p["validMonth"] + sum(s.get("powerMonthly", 0) * s.get("grantPeriods", 0) for s in snaps if s.get("effectType") == "POWER")
        price = p["price"] / 100
        cands.append({"id": p["id"], "name": p["name"], "auto_renew": p.get("type") == 4, "validMonth": p["validMonth"], "price": price,
                      "credits": credits, "yuan_per_credit": price / credits,
                      "bonus_status": {"gift_months": max(p["validMonth"] - 12, 0) if p.get("type") == 2 else 0,
                                       "gift_months_present": any(s.get("effectType") == "DURATION" for s in snaps),
                                       "gift_power_per_month": sum(s.get("powerMonthly", 0) for s in snaps if s.get("effectType") == "POWER"),
                                       "gift_power_periods": sum(s.get("grantPeriods", 0) for s in snaps if s.get("effectType") == "POWER"),
                                       "gift_power_present": any(s.get("effectType") == "POWER" for s in snaps),
                                       "activity_codes": [s.get("activityCode") for s in snaps],
                                       "model_gift_excluded": [s.get("cornerMark") for s in snaps if s.get("effectType") == "MODEL"]}})
    if not cands:
        return None
    cands.sort(key=lambda x: x["yuan_per_credit"])
    plan = dict(cands[0]); plan["price_used"] = plan["price"]
    models = {}
    for label, v in prices.items():
        ok = [x for x in v.values() if x and x.get("originalPrice")]
        cps = sum(x["originalPrice"] for x in ok) / sum(int(d) for d, x in v.items() if x and x.get("originalPrice")) if ok else None
        models[label] = {"credits_per_sec": cps, "yuan_per_sec": cps * plan["yuan_per_credit"] if cps else None, "member_discount_present": False}
    return {"plan": plan, "ranking": cands, "models": models}


def jimeng():
    pl = load("jimeng_price_list.json"); res = load("jimeng_resource.json") or {}; meta = load("jimeng_benefit_metadata.json")
    if not pl:
        return None
    try:
        pl = json.loads(json.loads(pl["body"])["response"]) if "body" in pl else json.loads(pl["response"])
    except Exception:
        pl = {}
    bmap = {}
    for sk in res.get("dreamina_subscribe_page_v2", {}).get("material", {}).get("sku", []):
        t = sk.get("texts") or {}
        for pid in sk.get("pids") or []:
            bmap[pid] = (int(str(t.get("creditBadgeAmount") or 0).replace(",", "")), int(str(t.get("creditBadgeAmount2") or 0).replace(",", "")))
    cands = []
    for p in pl.get("vip_price_list") or []:
        months = int(p.get("subscribe_cycle") or 0)
        if months < 12 or p.get("total_amount", 0) <= 0:
            continue
        gift = int((p.get("gift") or {}).get("cycle") or 0)
        b1, b2 = bmap.get(p["product_id"], (0, 0))
        base = ((p.get("vip_benefit_package_v2") or {}).get("user_credit") or {}).get("amount") or ((p.get("vip_benefit_package") or {}).get("user_credit") or {}).get("amount")
        cr = ((p.get("vip_benefit_package_v2") or {}).get("subscription_display") or {}).get("credits") or {}
        first_total = cr.get("amount") or base
        first_phase = gift or (3 if b1 else 0)
        total_months = months + gift
        monthly = [base + (b1 if m <= first_phase else 0) + (b2 if first_phase < m <= months else 0) for m in range(1, total_months + 1)]
        price = p["total_amount"] / 100
        cands.append({"id": p["product_id"], "name": p.get("level"), "auto_renew": p.get("price_type") == "auto", "price": price,
                      "renew_price": p.get("origin_price_amount", 0) / 100, "credits": sum(monthly), "yuan_per_credit": price / sum(monthly),
                      "credit_detail": {"base_per_month": base, "subscribe_months": months, "gift_months": gift, "total_months": total_months, "first_phase_months": first_phase,
                                        "first_month_total": first_total, "bonus_first": b1, "bonus_after": b2, "monthly": monthly},
                      "bonus_status": {"gift_months": gift, "bonus_first_per_month": b1, "bonus_first_present": b1 > 0,
                                       "bonus_after_per_month": b2, "bonus_after_present": b2 > 0,
                                       "badge_texts": {k: (next((x.get("texts") for x in res.get("dreamina_subscribe_page_v2", {}).get("material", {}).get("sku", []) if p["product_id"] in (x.get("pids") or [])), {}) or {}).get(k) for k in ("creditBadgeText", "creditBadgeText2", "prioritySignText")},
                                       "activity_window": next((x.get("texts", {}).get("highlightBlockDesc2") for x in res.get("dreamina_subscribe_page_v2", {}).get("material", {}).get("sku", []) if p["product_id"] in (x.get("pids") or [])), None),
                                       "model_gift_excluded": next((x.get("texts", {}).get("highlightBlockTag") for x in res.get("dreamina_subscribe_page_v2", {}).get("material", {}).get("sku", []) if p["product_id"] in (x.get("pids") or [])), None)}})
    if not cands:
        return None
    cands.sort(key=lambda x: x["yuan_per_credit"])
    plan = cands[0]
    strategies = []
    if meta:
        bodies = meta.get("bodies") or [meta.get("body")]
        for body in bodies:
            try:
                strategies = [b for it in json.loads(json.loads(body)["response"])["metadata_list"] for b in (it.get("benefits_pay_strategy") or [])]
                break
            except Exception as e:
                print("  benefit_metadata parse:", e.__class__.__name__, str(e)[:120], "| head:", str(body)[:80])
    models = {}
    for label, bt in {"sd 2.6": "seedance_26_1080p_output", "kling 4.5 preview": "dreamina_kling_45_preview_1080p"}.items():
        b = next((x for x in strategies if x.get("benefit_type") == bt), None)
        cp = ((b or {}).get("credit_strategy") or {}).get("credit_pricing_info") or {}
        orig, cur = cp.get("original_credit_unit_price"), cp.get("credit_unit_price")
        models[label] = {"credits_per_sec": orig, "member_credits_per_sec": cur, "member_discount_present": (orig is not None and cur is not None and cur < orig),
                         "yuan_per_sec": orig * plan["yuan_per_credit"] if orig else None}
    return {"plan": plan, "ranking": cands, "models": models}


def kling():
    mb = load("kling_memberships.json"); tp = load("kling_task_prices.json") or []
    if not mb:
        return None
    cands = []
    for tab in mb["data"]["tabs"]:
        for p in tab.get("packages", []):
            months = sum(int((pt.get("grantPeriod") or {}).get("cycles") or 0) for pt in p.get("points", []) if pt.get("type") == "MEMBERSHIP")
            if months < 12 or not p.get("available"):
                continue
            pr = next((x for x in p.get("prices", []) if x.get("type") == "STANDARD"), None) or (p.get("prices") or [None])[0]
            if not pr:
                continue
            credits = sum(pt.get("amount", 0) / 100 * int((pt.get("grantPeriod") or {}).get("cycles") or 0) for pt in p.get("points", []))
            price = pr["price"] / 100
            cands.append({"id": p["packageName"], "membership": p.get("membershipType"), "auto_renew": p.get("type") == "CONTRACT", "months": months, "price": price,
                          "original_price": (pr.get("originalPrice") or 0) / 100, "credits": credits, "yuan_per_credit": price / credits,
                          "bonus_status": {"gift_points_present": any(pt.get("type") != "MEMBERSHIP" for pt in p.get("points", [])), "note": "套餐接口当前只含 MEMBERSHIP 每月发放项，无额外赠送灵感值"}})
    if not cands:
        return None
    cands.sort(key=lambda x: x["yuan_per_credit"])
    plan = cands[0]
    quotes = [q for q in tp if {x["name"]: x["value"] for x in q["post"].get("arguments", [])}.get("model_mode") == RES and ((q["resp"].get("data") or {}).get("price") or {}).get("originalAmount")]
    cps = None
    if quotes:
        a = {x["name"]: x["value"] for x in quotes[-1]["post"]["arguments"]}
        cps = quotes[-1]["resp"]["data"]["price"]["originalAmount"] / 100 / float(a.get("duration") or 0)
    return {"plan": plan, "ranking": cands, "models": {"kling 4.5 preview": {"credits_per_sec": cps, "yuan_per_sec": cps * plan["yuan_per_credit"] if cps else None, "member_discount_present": False}}}


def workrally():
    """特例：积分单价直接采用性价比最高档位卡片上显示的「低至 X 元/积分」；模型积分来自 Billing/Pricing（1080P 5 秒报价）。"""
    d = load("workrally.json")
    if not d:
        return None
    plans = [p for p in d.get("plans", []) if p.get("low_price_per_credit")]
    if not plans:
        return None
    plans.sort(key=lambda p: p["low_price_per_credit"])
    best = plans[0]
    models = {}
    for label, m in (d.get("models") or {}).items():
        c5 = m.get("credits_per_5s")
        cps = c5 / 5 if c5 else None
        models[label] = {"credits_per_sec": cps, "yuan_per_sec": cps * best["low_price_per_credit"] if cps else None, "member_discount_present": False}
    return {"plan": {"id": best["name"], "name": best["name"], "auto_renew": False, "price": best.get("price"), "price_used": best.get("price"), "credits": None,
                      "yuan_per_credit": best["low_price_per_credit"],
                      "bonus_status": {"note": "直接采用页面显示的「低至 %s 元/积分」" % best["low_price_per_credit"]}},
            "ranking": [{"id": p["name"], "name": p["name"], "price": p.get("price"), "credits": None, "yuan_per_credit": p["low_price_per_credit"]} for p in plans],
            "models": models}


def key_metrics(platforms):
    out = {}
    for k, d in platforms.items():
        p = d.get("plan") or {}
        out[k] = {"plan": p.get("name") or p.get("id"), "price": p.get("price"), "credits": p.get("credits"), "yuan_per_credit": p.get("yuan_per_credit"),
                  "models": {l: {"credits_per_sec": m.get("credits_per_sec"), "yuan_per_sec": m.get("yuan_per_sec")} for l, m in (d.get("models") or {}).items()},
                  "bonus": p.get("bonus_status")}
    return out


DIFF_NAMES = {"libtv": "LibTV", "jimeng": "即梦官网", "kling": "可灵官网", "workrally": "WorkRally"}


def diff_metrics(prev, cur):
    """逐平台逐指标比较，生成可读的变化明细。"""
    diffs = []
    for n in sorted(set(prev) | set(cur)):
        a, b = prev.get(n), cur.get(n)
        name = DIFF_NAMES.get(n, n)
        if a is None or b is None:
            diffs.append(f"{name}：{'新增' if b else '缺失'}")
            continue
        if (a.get("plan"), a.get("price"), a.get("credits")) != (b.get("plan"), b.get("price"), b.get("credits")):
            diffs.append(f"{name}：套餐 {a.get('plan')} {a.get('price')}元/{a.get('credits')}积分 → {b.get('plan')} {b.get('price')}元/{b.get('credits')}积分")
        if json.dumps(a.get("bonus"), sort_keys=True, ensure_ascii=False) != json.dumps(b.get("bonus"), sort_keys=True, ensure_ascii=False):
            diffs.append(f"{name}：加赠状态变化")
        for label in sorted(set(a.get("models") or {}) | set(b.get("models") or {})):
            ma, mb = (a.get("models") or {}).get(label), (b.get("models") or {}).get(label)
            disp = "seedance 2.6" if label == "sd 2.6" else label
            if ma is None or mb is None:
                diffs.append(f"{name}/{disp}：{'新增' if mb else '缺失'}")
                continue
            if ma.get("credits_per_sec") != mb.get("credits_per_sec"):
                diffs.append(f"{name}/{disp}：积分消耗 {ma.get('credits_per_sec')} → {mb.get('credits_per_sec')} /秒")
            ya, yb = ma.get("yuan_per_sec"), mb.get("yuan_per_sec")
            if ya is not None and yb is not None and abs(ya - yb) > 1e-6:
                diffs.append(f"{name}/{disp}：{ya:.2f} → {yb:.2f} 元/秒")
    return diffs


def read_history():
    rows = []
    if os.path.exists(HISTORY):
        for line in io.open(HISTORY, encoding="utf-8"):
            if line.strip():
                try:
                    rows.append(json.loads(line))
                except Exception:
                    pass
    return rows


def main(source):
    platforms = {}
    for name, fn in (("libtv", libtv), ("jimeng", jimeng), ("kling", kling), ("workrally", workrally)):
        try:
            r = fn()
            if r:
                platforms[name] = r
        except Exception as e:
            print("!", name, e.__class__.__name__, str(e)[:200])
    now = time.strftime("%Y-%m-%d %H:%M:%S")
    # 某平台本次抓取失败时，沿用上一条历史记录中的数据并标注 stale（页面显示「沿用上次数据」）
    prev_rows = read_history(); prev = prev_rows[-1].get("platforms") if prev_rows else {}
    for name in ("libtv", "jimeng", "kling", "workrally"):
        if name not in platforms and name in prev:
            q = prev[name]; p = dict(q); p.update({"price_used": p.get("price"), "bonus_status": p.get("bonus") or {}})
            platforms[name] = {"plan": p, "ranking": [], "models": q.get("models") or {}, "stale": True, "fetched_at": prev_rows[-1].get("ts")}
            print("!", name, "本次抓取失败，沿用", prev_rows[-1].get("ts"), "的数据")
    result = {"refreshed_at": now, "source": source, "platforms": platforms}
    rows = read_history()
    prev = rows[-1]["platforms"] if rows else None
    cur = key_metrics(platforms)
    changed = prev is None or json.dumps(prev, sort_keys=True, ensure_ascii=False) != json.dumps(cur, sort_keys=True, ensure_ascii=False)
    diffs = diff_metrics(prev, cur) if (prev is not None and changed) else (["首次记录"] if prev is None else [])
    rec = {"ts": now, "source": source, "changed": changed, "diff": diffs, "platforms": cur}
    today = now[:10]
    has_today = any(str(r.get("ts", ""))[:10] == today for r in rows)
    if changed or not has_today:   # 自动刷新：有变化，或当天还没有记录时才写入（多次定时触发不会重复记录）
        with io.open(HISTORY, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        rows.append(rec)
    os.makedirs(DOCS, exist_ok=True)
    with io.open(os.path.join(DOCS, "data.js"), "w", encoding="utf-8") as f:
        f.write("window.PRICING_DATA=" + json.dumps({"latest": result, "history": rows}, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(" refreshed", now, "| recorded:", source == "auto" or changed, "| history:", len(rows))
    for k, d in platforms.items():
        p = d["plan"]
        cr = "—" if p.get("credits") is None else f"{p['credits']:.0f}"
        print(f" [{k}] {p.get('name') or p.get('id')} | {p['price']:.0f} 元 | {cr} | {p['yuan_per_credit']:.6f}")
        for l, m in d["models"].items():
            print(f"     {l}: {m.get('credits_per_sec')} /秒 → {m.get('yuan_per_sec')}")
    return 0 if len(platforms) >= 3 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[sys.argv.index("--source") + 1] if "--source" in sys.argv else "auto"))
