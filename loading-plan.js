/* Данко Системс — „🚚 План за седмицата (експедиция)".
   Кратък и ясен план: КОИ ЗАЯВКИ излизат тази седмица, с колко палета и кила.
   Цяла клиентска заявка влиза с един клик („📋 Добави заявка") — редовете и
   бройките се попълват от недоставеното, кг и палети идват от ОПАКОВКИ — и
   после се РЕДАКТИРАТ (маха се това, което няма да излезе).
   Колоната „В склада" показва готово ли е изделието (Склад детайли).
   Данните се пазят в app_config (id='loading_plan'), без нов SQL. */

let LP_ITEMS = [];        // [{ id, week (понеделник YYYY-MM-DD), client, goods, kg, pallets, note, createdAt }]
let LP_CLIENTS = [];      // имена на клиенти (от partners kind=customer)
let LP_GOODS = [];        // детайли от Склад детайли (за избор на стока) — "код · име"
let LP_MONDAY = null;     // текущо разглеждан понеделник (Date)
let LP_LOADED = false;
let LP_ORDERS = [];       // активните клиентски заявки (за „📋 Добави заявка")
let LP_SALES = [];        // осчетоводените продажби (по тях се мери изпълнението)

// Разпознава детайл/възел (Склад детайли), както в erp-detail-stock.
function lpIsDetail(p) {
  if (p && p.is_semifinished) return true;
  const g = ((p && p.group_name) || "").toLowerCase();
  return g.includes("детайл") || g.includes("възл") || g.includes("полуфабрикат") || g.includes("заготов");
}
let LP_GOODS_BY_CODE = {};   // код → име (за ръчните редове)
async function lpLoadGoods() {
  try {
    // ВСИЧКИ изделия, не само детайлите: в плана влизат и готовите механизми.
    const { data } = await (typeof erpSelectAll === "function"
      ? erpSelectAll("products", "id,code,name,is_semifinished,group_name")
      : sb.from("products").select("id,code,name,is_semifinished,group_name").limit(5000));
    LP_GOODS_BY_CODE = {};
    (data || []).forEach(p => { const c = String(p.code || "").trim(); if (c) LP_GOODS_BY_CODE[c] = p.name || ""; });
    LP_GOODS = (data || [])
      .map(p => ((p.code ? p.code + " · " : "") + (p.name || "")).trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "bg"));
  } catch (e) { LP_GOODS = []; LP_GOODS_BY_CODE = {}; }
}
/* „101130 · Механизъм…" → { code, name }. Полето за име приема и двете. */
function lpSplitGoods(v) {
  const s = String(v || "").trim();
  const m = s.match(/^\s*([A-Za-z0-9._\-\/]+)\s*[·|-]\s*(.+)$/);
  if (m && LP_GOODS_BY_CODE[m[1]] != null) return { code: m[1], name: m[2].trim() };
  return null;
}

/* ---------- ISO седмици ---------- */
function lpMondayOfISOWeek(year, week) {
  // 4 януари винаги е в седмица 1 (ISO 8601).
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dow = (jan4.getUTCDay() + 6) % 7;   // понеделник = 0
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - dow);
  const monday = new Date(week1Monday);
  monday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
  return monday;
}
function lpISOWeek(d) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);   // най-близкия четвъртък
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round((date - firstThursday) / (7 * 24 * 3600 * 1000));
  return { week, year: date.getUTCFullYear() };
}
function lpMondayStr(d) {
  const p = n => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}
function lpFmtDM(d) {
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}`;
}
function lpAddDays(d, n) { const r = new Date(d); r.setUTCDate(d.getUTCDate() + n); return r; }
function lpToNum(v) {
  if (v == null || v === "") return 0;
  const n = parseFloat(String(v).replace(/\s+/g, "").replace(",", "."));
  return isNaN(n) ? 0 : n;
}
function lpFmtNum(n) {
  n = Number(n) || 0;
  return (Math.round(n * 100) / 100).toLocaleString("bg-BG");
}

/* ---------- Данни ---------- */
async function lpLoad() {
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "loading_plan").maybeSingle();
    LP_ITEMS = (data && data.data && Array.isArray(data.data.items)) ? data.data.items : [];
  } catch (e) { console.error("loading load", e); LP_ITEMS = []; }
  lpPrBust();
}
async function lpSave() {
  lpPrBust();   // записите може да са променени на място — кешът да не показва старо
  const { error } = await sb.from("app_config").upsert({ id: "loading_plan", data: { items: LP_ITEMS }, updated_at: new Date().toISOString() });
  if (error) alert("Грешка при запис на плана за товарене: " + error.message);
}
async function lpLoadClients() {
  try {
    const { data } = await sb.from("partners").select("id,name").eq("kind", "customer");
    LP_CLIENTS = [...new Set((data || []).map(p => (p.name || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  } catch (e) { LP_CLIENTS = []; }
}

/* ---------- Отваряне ---------- */
async function openLoadingPlan() {
  if (typeof sb === "undefined" || !sb) { alert("Първо влез в приложението."); return; }
  if (typeof weekPlanAllowed === "function" && !weekPlanAllowed()) {
    alert("Планът за седмицата към момента е позволен само на Данко, Григор и Ангелов.");
    return;
  }
  document.getElementById("loading-modal").hidden = false;
  if (!LP_LOADED) {
    await Promise.all([lpLoad(), lpLoadClients(), lpLoadGoods()]);
    LP_LOADED = true;
  }
  if (!LP_MONDAY) LP_MONDAY = lpMondayOfDate(new Date());   // отваря се на ТЕКУЩАТА седмица
  lpRender();
  // Заявките и наличностите идват фоново — планът се пре-рисува, щом дойдат.
  (async () => {
    try { await lpLoadOrders(); } catch (e) {}
    try { await lpLoadSales(); } catch (e) {}
    try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
    if (!document.getElementById("loading-modal").hidden) lpRender();
  })();
}
function closeLoadingPlan() { document.getElementById("loading-modal").hidden = true; }

/* Стоките на едно товарене (нов формат: масив lines; съвместимо със стария единичен). */
function lpItemLines(x) {
  if (Array.isArray(x.lines) && x.lines.length) return x.lines;
  if ((x.goods && x.goods !== "") || (x.kg != null && x.kg !== "") || (x.pallets != null && x.pallets !== ""))
    return [{ goods: x.goods || "", kg: x.kg, pallets: x.pallets }];
  return [{ goods: "", kg: "", pallets: "" }];
}
function lpItemKg(x) { return lpItemLines(x).reduce((s, l) => s + lpToNum(l.kg), 0); }
function lpItemPal(x) { return lpItemLines(x).reduce((s, l) => s + lpToNum(l.pallets), 0); }

/* ---------- Заявките на клиенти (за „+ Добави заявка") ---------- */
async function lpLoadOrders() {
  try {
    if ((typeof erpCOList === "undefined" || !erpCOList) && typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders();
    LP_ORDERS = ((typeof erpCOList !== "undefined" && erpCOList) || []).filter(o => (o.status || "") !== "завършена");
  } catch (e) { LP_ORDERS = []; }
}
// Недоставеното по ред (това влиза в плана по подразбиране).
function lpLineLeft(l) {
  const q = lpToNum(l.qty), d = lpToNum(l.delivered);
  return Math.max(0, q - d);
}
// Наличност на код в Склад детайли (за колоната „готово").
let LP_PCODE_MAP = null, LP_PCODE_SRC = null;   // карта код→продукт (проди се сменят рядко)
function lpStockOfCode(code) {
  if (typeof ERP === "undefined" || !ERP.products) return null;
  const c = String(code || "").trim(); if (!c) return null;
  if (!LP_PCODE_MAP || LP_PCODE_SRC !== ERP.products) {
    LP_PCODE_MAP = new Map(); LP_PCODE_SRC = ERP.products;
    ERP.products.forEach(x => { const k = String(x.code || "").trim(); if (k && !LP_PCODE_MAP.has(k)) LP_PCODE_MAP.set(k, x); });
  }
  const p = LP_PCODE_MAP.get(c);
  if (!p) return null;
  return Number((ERP.prodStock && ERP.prodStock[p.id]) != null ? ERP.prodStock[p.id] : p.stock) || 0;
}

/* ---------- Двойно планиране ----------
   Каквото вече стои в план за друга седмица (и още не е излязло), НЕ бива да
   влиза втори път. Затова остатъкът за планиране е:
   поръчано − доставено − вече планирано (неизлязло) в другите седмици. */
function lpPlanKey(l) { return String((l && (l.code || l.ourName || l.name || l.goods)) || "").trim().toLowerCase(); }
function lpPlannedLeftForOrder(orderId, exceptId) {
  const out = {};
  if (!orderId) return out;
  (LP_ITEMS || []).forEach(x => {
    if (x.carried) return;                                    // прехвърлен — живее в новата седмица
    if (String(x.orderId || "") !== String(orderId)) return;
    if (exceptId && String(x.id) === String(exceptId)) return;
    lpProgress(x).lines.forEach(r => {
      const k = lpPlanKey(r.l); if (!k) return;
      out[k] = (out[k] || 0) + r.left;                         // само неизлязлото
    });
  });
  return out;
}
/* Колко още може да се планира по заявката (бройки и брой редове). */
function lpOrderToPlan(o, exceptId) {
  const already = lpPlannedLeftForOrder(o && o.id, exceptId);
  let qty = 0, rows = 0;
  (o && o.lines || []).forEach(l => {
    const left = Math.max(0, lpLineLeft(l) - (already[lpPlanKey(l)] || 0));
    if (left > 0) { qty += left; rows++; }
  });
  return { qty, rows, already };
}
/* Седмиците (освен подадената), в които заявката вече присъства. */
function lpOtherWeeksOfOrder(orderId, exceptWeek) {
  return [...new Set((LP_ITEMS || [])
    .filter(x => !x.carried && x.orderId && String(x.orderId) === String(orderId) && x.week !== exceptWeek)
    .map(x => x.week))].sort();
}
function lpWeekNoOf(mondayStr) { return lpISOWeek(new Date(mondayStr + "T00:00:00Z")).week; }

/* Заявка → редове за плана: недоставените бройки + кг и палети от ОПАКОВКИ. */
async function lpLinesFromOrder(o) {
  let pack = [];
  try { if (typeof erpPackDocRows === "function") pack = await erpPackDocRows(o); } catch (e) { pack = []; }
  const byKey = {};
  (pack || []).forEach(r => { byKey[String(r.code || "")] = r; });
  const already = lpPlannedLeftForOrder(o.id);
  return (o.lines || []).map(l => {
    // САМО остатъкът: поръчано − доставено − вече планирано в друга седмица.
    const left = Math.max(0, lpLineLeft(l) - (already[lpPlanKey(l)] || 0));
    if (!(left > 0)) return null;
    const pr = byKey[String(l.code || "")] || {};
    // Кг/палети се смятат за ПЛАНИРАНОТО количество, не за цялата заявка.
    const share = (pr.qty > 0) ? (left / pr.qty) : 1;
    const kg = pr.netKg ? Math.round(pr.netKg * share * 10) / 10 : "";
    const pal = pr.pallets ? Math.round(pr.pallets * share * 100) / 100 : "";
    return { code: l.code || "", name: l.ourName || l.name || "", qty: left, kg, pallets: pal };
  }).filter(Boolean);
}

/* ---------- ИЗПЪЛНЕНИЕ: какво реално е излязло (по продажбите) ----------
   Мери се с осчетоводените ПРОДАЖБИ с дата В СЕДМИЦАТА на плана. Каквото не е
   излязло, остава „неизпълнено" и се предлага за прехвърляне в следващата. */
async function lpLoadSales() {
  try {
    if ((typeof erpSales === "undefined" || !erpSales) && typeof erpLoadSales === "function") await erpLoadSales();
    LP_SALES = ((typeof erpSales !== "undefined" && erpSales) || []).filter(s => s.posted);
  } catch (e) { LP_SALES = []; }
  lpPrBust();
}
function lpWeekEnd(mondayStr) {
  const d = new Date(mondayStr + "T00:00:00Z");
  return lpMondayStr(lpAddDays(d, 6));
}
/* Изпратено по този запис (код → бройки) — продажби в неговата седмица. */
function lpShippedMap(x) {
  const from = x.week, to = lpWeekEnd(x.week);
  const out = {};
  const cl = String(x.client || "").trim().toLowerCase();
  (LP_SALES || []).forEach(sa => {
    const d = String(sa.date || "").slice(0, 10);
    if (!d || d < from || d > to) return;
    const sameOrder = x.orderId && String(sa.fromOrderId || "") === String(x.orderId);
    const sameClient = !x.orderId && cl && String(sa.clientName || "").trim().toLowerCase() === cl;
    if (!sameOrder && !sameClient) return;
    (sa.lines || []).forEach(l => {
      const c = String(l.code || "").trim(); if (!c) return;
      out[c] = (out[c] || 0) + (lpToNum(l.qty) || 0);
    });
  });
  return out;
}
/* Обобщение на изпълнението: планирано/изпратено/остава (по бройки) + редове.
   Кешира се по запис (lpPrBust() чисти кеша при зареждане/запис на данни) —
   иначе всяко рисуване обхождаше всички продажби по няколко пъти на запис. */
let LP_PR_CACHE = new WeakMap();
function lpPrBust() { LP_PR_CACHE = new WeakMap(); }
function lpProgress(x) {
  const hit = LP_PR_CACHE.get(x); if (hit) return hit;
  const ship = lpShippedMap(x);
  const lines = lpItemLines(x).map(l => {
    const plan = lpToNum(l.qty);
    const sent = l.code ? Math.min(plan, lpToNum(ship[String(l.code).trim()])) : 0;
    return { l, plan, sent, left: Math.max(0, plan - sent), tracked: !!l.code };
  });
  const plan = lines.reduce((s, r) => s + r.plan, 0);
  const sent = lines.reduce((s, r) => s + r.sent, 0);
  const doneN = lines.filter(r => r.plan > 0 && r.left <= 0).length;
  const res = { lines, plan, sent, left: Math.max(0, plan - sent), pct: plan > 0 ? Math.round(sent / plan * 100) : 0, doneN, n: lines.length };
  LP_PR_CACHE.set(x, res);
  return res;
}
/* ---------- ИЗОСТАВАНЕ ----------
   Записът помни от коя седмица е тръгнал (carriedOrig) и колко пъти е местен
   (carryN). По-старите записи знаят само предишната седмица (carriedFrom) —
   за тях броим едно прехвърляне. */
function lpWeeksBetween(a, b) {
  if (!a || !b) return 0;
  return Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 6048e5);
}
function lpLate(x) {
  const orig = x.carriedOrig || x.carriedFrom || "";
  if (!orig) return null;
  return {
    orig,
    from: x.carriedFrom || orig,
    weeks: Math.max(1, lpWeeksBetween(orig, x.week)),
    times: Number(x.carryN) || 1,
  };
}
function lpWeeksWord(n) { return n === 1 ? "1 седмица" : n + " седмици"; }
/* Неизпълненото от ПРЕДИШНИ седмици (до 8 назад), което още не е прехвърлено. */
function lpPendingBefore(mondayStr) {
  return (LP_ITEMS || []).filter(x => {
    if (x.week >= mondayStr || x.carried) return false;
    const d = (new Date(mondayStr + "T00:00:00Z") - new Date(x.week + "T00:00:00Z")) / 864e5;
    if (d > 56) return false;                       // по-старо от 8 седмици не гоним
    return lpProgress(x).left > 0;
  });
}
/* Прехвърля неизпълненото в показваната седмица (слива по заявка). */
async function lpCarryOver() {
  const target = lpMondayStr(LP_MONDAY);
  const src = lpPendingBefore(target);
  if (!src.length) { alert("Няма неизпълнено за прехвърляне."); return; }
  const txt = src.map(x => `• ${x.client || ""}${x.orderNo ? " № " + x.orderNo : ""} — остават ${lpFmtNum(lpProgress(x).left)} бр.`).join("\n");
  if (!confirm(`Да прехвърля ли неизпълненото в тази седмица?\n\n${txt}\n\nБройките се намаляват с вече изпратеното; старите записи остават като история.`)) return;
  src.forEach(x => {
    const pr = lpProgress(x);
    const left = pr.lines.filter(r => r.left > 0).map(r => {
      const k = r.plan > 0 ? r.left / r.plan : 1;   // кг и палети следват остатъка
      return {
        code: r.l.code || "", name: r.l.name || r.l.goods || "", qty: r.left,
        kg: lpToNum(r.l.kg) ? Math.round(lpToNum(r.l.kg) * k * 10) / 10 : "",
        pallets: lpToNum(r.l.pallets) ? Math.round(lpToNum(r.l.pallets) * k * 100) / 100 : "",
      };
    });
    if (!left.length) return;
    // Ако същата заявка вече е в целевата седмица — сливаме редовете.
    const same = x.orderId && LP_ITEMS.find(y => y.week === target && String(y.orderId || "") === String(x.orderId));
    if (same) {
      const byCode = {};
      lpItemLines(same).forEach(l => { byCode[String(l.code || l.name || "")] = l; });
      left.forEach(l => {
        const k = String(l.code || l.name || "");
        if (byCode[k]) { byCode[k].qty = lpToNum(byCode[k].qty) + l.qty; }
        else same.lines = (same.lines || []).concat([l]);
      });
      same.carriedFrom = x.week;
      // Изостава от най-ранната планирана седмица на двете слети.
      const o = [same.carriedOrig, x.carriedOrig, x.week].filter(Boolean).sort()[0];
      same.carriedOrig = o;
      same.carryN = Math.max(Number(same.carryN) || 0, (Number(x.carryN) || 0) + 1);
    } else {
      LP_ITEMS.push({
        id: "lp_" + Date.now() + "_" + Math.floor(Math.random() * 1e6),
        week: target, client: x.client || "", lines: left, note: x.note || "",
        orderNo: x.orderNo || "", due: x.due || "", orderId: x.orderId || null,
        carriedFrom: x.week, carriedOrig: x.carriedOrig || x.week,
        carryN: (Number(x.carryN) || 0) + 1, createdAt: new Date().toISOString(),
      });
    }
    x.carried = target;
  });
  await lpSave();
  lpRender();
}

/* ---------- Външен изглед: „в плана ли е тази заявка" ----------
   Ползва се от „Заявки от клиенти" (erp-customer-orders.js). Чете само
   записите (без клиенти/стоки), за да не бави списъка. */
let LP_ITEMS_READY = false;
let LP_ITEMS_LOADING = null;
async function lpEnsureItems() {
  if (LP_LOADED || LP_ITEMS_READY) return;
  if (!LP_ITEMS_LOADING) LP_ITEMS_LOADING = lpLoad().then(() => { LP_ITEMS_READY = true; LP_ITEMS_LOADING = null; });
  await LP_ITEMS_LOADING;
}
/* Записите в плана за дадена заявка (по orderId; резервно по наш № + клиент).
   Прехвърлените (x.carried) се пропускат — те живеят в новата седмица. */
function lpEntriesForOrder(o) {
  if (!o) return [];
  const id = String(o.id || "");
  const no = String(o.ourNo || "").trim().toLowerCase();
  const cl = String(o.clientName || "").trim().toLowerCase();
  return (LP_ITEMS || []).filter(x => {
    if (x.carried) return false;
    if (x.orderId && id) return String(x.orderId) === id;
    if (!x.orderId && no) {
      return String(x.orderNo || "").trim().toLowerCase() === no &&
        (!cl || String(x.client || "").trim().toLowerCase() === cl);
    }
    return false;
  }).sort((a, b) => String(a.week).localeCompare(String(b.week)));
}
/* Кратко резюме за списъка: null (не е в план) или
   { week, weekNo, plan, sent, left, pct, late, weeks, done, more } */
function lpOrderPlanInfo(o) {
  const ent = lpEntriesForOrder(o);
  if (!ent.length) return null;
  // Водещ е най-ранният запис с остатък; ако всичко е излязло — последният.
  const open = ent.filter(x => lpProgress(x).left > 0);
  const x = open[0] || ent[ent.length - 1];
  const pr = lpProgress(x);
  const late = lpLate(x);
  const d = new Date(x.week + "T00:00:00Z");
  return {
    week: x.week, weekNo: lpISOWeek(d).week, from: lpFmtDM(d), to: lpFmtDM(lpAddDays(d, 6)),
    plan: pr.plan, sent: pr.sent, left: pr.left, pct: pr.pct,
    done: pr.plan > 0 && pr.left <= 0,
    late: !!late && pr.left > 0, weeks: late ? late.weeks : 0, orig: late ? late.orig : "",
    more: ent.length > 1 ? ent.length - 1 : 0,
  };
}

/* ---------- Рендиране ---------- */
function lpRender() {
  const v = document.getElementById("loading-view");
  if (!v) return;
  const mondayStr = lpMondayStr(LP_MONDAY);
  const wk = lpISOWeek(LP_MONDAY);
  const sunday = lpAddDays(LP_MONDAY, 6);
  const items = LP_ITEMS.filter(x => x.week === mondayStr)
    .sort((a, b) =>
      // Ръчната подредба (▲▼ на картата) е с предимство; без нея — по срок и клиент.
      ((a.pos != null ? a.pos : 1e9) - (b.pos != null ? b.pos : 1e9)) ||
      String(a.due || "9999").localeCompare(String(b.due || "9999")) ||
      (a.client || "").localeCompare(b.client || "", "bg"));
  const totKg = items.reduce((s, x) => s + lpItemKg(x), 0);
  const totPal = items.reduce((s, x) => s + lpItemPal(x), 0);
  const totLines = items.reduce((s, x) => s + lpItemLines(x).filter(l => l.code || l.goods || l.name).length, 0);
  // Изпълнение на седмицата (по бройки) + неизпълненото от предишните.
  const wPlan = items.reduce((s, x) => s + lpProgress(x).plan, 0);
  const wSent = items.reduce((s, x) => s + lpProgress(x).sent, 0);
  const wPct = wPlan > 0 ? Math.round(wSent / wPlan * 100) : 0;
  const wDone = items.filter(x => { const p = lpProgress(x); return p.plan > 0 && p.left <= 0; }).length;
  const pend = lpPendingBefore(mondayStr);
  const pendQty = pend.reduce((s, x) => s + lpProgress(x).left, 0);

  // Изостанали: прехвърляни от предишна седмица и още неизпълнени.
  const lateItems = items.filter(x => lpLate(x) && lpProgress(x).left > 0);
  const lateQty = lateItems.reduce((s, x) => s + lpProgress(x).left, 0);

  const card = x => {
    const pr = lpProgress(x);
    const late = lpLate(x);
    const isLate = !!late && pr.left > 0;
    const kg = lpItemKg(x), pal = lpItemPal(x);
    const rows = pr.lines.map(r => {
      const l = r.l;
      const nm = l.code ? `<b>${escapeHtml(l.code)}</b> ${escapeHtml(l.name || "")}` : escapeHtml(l.goods || l.name || "");
      const have = l.code ? lpStockOfCode(l.code) : null;
      const done = r.plan > 0 && r.left <= 0;
      const sent = !r.tracked ? `<span class="lp-muted" title="Редът няма код — не се следи по продажбите">—</span>`
        : (done ? `<span class="lp-ok">✅ ${lpFmtNum(r.sent)}</span>`
          : (r.sent > 0 ? `<span class="lp-part">${lpFmtNum(r.sent)} · остават ${lpFmtNum(r.left)}</span>`
            : `<span class="lp-none">още не</span>`));
      const ready = (have == null || !r.plan || done) ? "" : (have >= r.left
        ? `<span class="lp-ok">✅ готово</span>`
        : `<span class="lp-part" title="в Склад детайли">⏳ ${lpFmtNum(have)} от ${lpFmtNum(r.left)}</span>`);
      return `<tr class="${done ? "lp-row-done" : ""}">
        <td>${nm}</td>
        <td class="num">${r.plan ? lpFmtNum(r.plan) + " бр." : "—"}</td>
        <td class="num">${sent}</td>
        <td class="num">${l.pallets !== "" && l.pallets != null ? lpFmtNum(l.pallets) : "—"}</td>
        <td class="num">${l.kg !== "" && l.kg != null ? lpFmtNum(l.kg) : "—"}</td>
        <td>${ready}</td></tr>`;
    }).join("");
    const badge = pr.plan <= 0 ? ""
      : (pr.left <= 0 ? `<span class="lp-badge lp-b-ok">✅ изпълнена</span>`
        : (pr.sent > 0 ? `<span class="lp-badge lp-b-part">🟡 ${pr.pct}% · остават ${lpFmtNum(pr.left)} бр.</span>`
          : `<span class="lp-badge lp-b-no">⬜ още не е тръгвала</span>`));
    const lateChip = !late ? ""
      : (isLate
        ? `<span class="lp-late" title="Първо планирана за седмицата от ${escapeAttr(lpFmtDate(late.orig))}. Прехвърляна ${late.times} ${late.times === 1 ? "път" : "пъти"}; последно от ${escapeAttr(lpFmtDate(late.from))}.">⚠ ИЗОСТАВА с ${lpWeeksWord(late.weeks)}</span>`
        : `<span class="lp-carry" title="Прехвърлена от седмицата на ${escapeAttr(lpFmtDate(late.from))} — вече е изпълнена">⤳ наваксана</span>`);
    return `<div class="lp-card${pr.plan > 0 && pr.left <= 0 ? " lp-card-done" : ""}${isLate ? " lp-card-late" : ""}" data-id="${escapeAttr(String(x.id))}">
      <div class="lp-card-h">
        <span class="lp-drag" draggable="true" title="Хвани и влачи, за да преместиш заявката в седмицата">⠿</span>
        <span class="lp-cl">${escapeHtml(x.client || "—")}</span>
        ${x.orderNo ? `<span class="lp-no">📋 № ${escapeHtml(String(x.orderNo))}</span>` : ""}
        ${x.due ? `<span class="lp-due">срок ${escapeHtml(lpFmtDate(x.due))}</span>` : ""}
        ${lateChip}
        ${badge}
        <span class="spacer" style="flex:1"></span>
        <span class="lp-sum"><b>${lpFmtNum(pal)}</b> пал. · <b>${lpFmtNum(kg)}</b> кг</span>
        <button class="btn btn-small lp-up" data-id="${x.id}" title="Премести нагоре в седмицата (ръчната подредба се запомня за всички)">▲</button>
        <button class="btn btn-small lp-down" data-id="${x.id}" title="Премести надолу в седмицата">▼</button>
        <button class="btn btn-small lp-cli" data-client="${escapeAttr(x.client || "")}" title="Специфики на клиента: чести грешки, палети, етикети, транспорт">🧭</button>
        <button class="btn btn-small lp-edit" data-id="${x.id}" title="Редактирай">✎</button>
        <button class="btn btn-small lp-del" data-id="${x.id}" title="Махни от плана">×</button>
      </div>
      <table class="report-table lp-lines">
        <thead><tr><th>Изделие</th><th class="num">План</th><th class="num">Изпратено</th><th class="num">Палети</th><th class="num">Кг</th><th>В склада</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${x.note ? `<div class="lp-note">📝 ${escapeHtml(x.note)}</div>` : ""}
    </div>`;
  };

  v.innerHTML = `
    <div class="lp-toolbar">
      <button class="btn btn-small" id="lp-prev">◀</button>
      <div class="lp-weeklabel">Седмица <b>${wk.week}</b> <span class="lp-muted">· ${lpFmtDM(LP_MONDAY)}–${lpFmtDM(sunday)}.${sunday.getUTCFullYear()}</span></div>
      <button class="btn btn-small" id="lp-next">▶</button>
      <button class="btn btn-small" id="lp-today" title="Текущата седмица">⌂ Тази седмица</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn btn-small" id="lp-mech" title="Само механизмите от плана — за колегите в Занитване">🔩 Механизми</button>
      <button class="btn btn-small" id="lp-print" title="Разпечатай плана за седмицата">🖨</button>
      <button class="btn btn-small" id="lp-add">+ Ръчно</button>
      <button class="btn btn-small btn-primary" id="lp-add-order">📋 Добави заявка</button>
    </div>
    <div class="lp-stats">
      <span>Заявки за експедиция: <b>${items.length}</b>${wDone ? ` <span class="lp-ok">(${wDone} изпълнени)</span>` : ""}</span>
      <span>Изделия: <b>${totLines}</b></span>
      <span>Палети: <b>${lpFmtNum(totPal)}</b></span>
      <span>Общо тегло: <b>${lpFmtNum(totKg)}</b> кг</span>
      ${wPlan > 0 ? `<span>Изпълнение: <b>${wPct}%</b> <span class="lp-muted">(${lpFmtNum(wSent)} от ${lpFmtNum(wPlan)} бр.)</span></span>` : ""}
      ${wPlan > 0 ? `<span class="lp-bar"><span style="width:${wPct}%"></span></span>` : ""}
      ${lateItems.length ? `<span class="lp-late-sum">⚠ Изостават: <b>${lateItems.length}</b> ${lateItems.length === 1 ? "заявка" : "заявки"} · ${lpFmtNum(lateQty)} бр.</span>` : ""}
    </div>
    ${lateItems.length ? `<div class="lp-latebar">
      <span>⚠ <b>Изостава от плана</b> — прехвърлено от предишни седмици и още неизпълнено:
        ${lateItems.map(x => escapeHtml((x.client || "") + (x.orderNo ? " № " + x.orderNo : "")) + ` <span class="lp-late-w">(${lpWeeksWord(lpLate(x).weeks)})</span>`).join(" · ")}</span>
    </div>` : ""}
    ${pend.length ? `<div class="lp-carrybar">
      <span>⤳ От предишни седмици <b>не са излезли</b> ${pend.length} ${pend.length === 1 ? "заявка" : "заявки"} (${lpFmtNum(pendQty)} бр.):
        ${pend.slice(0, 4).map(x => escapeHtml((x.client || "") + (x.orderNo ? " № " + x.orderNo : ""))).join(" · ")}${pend.length > 4 ? " …" : ""}</span>
      <button class="btn btn-small btn-primary" id="lp-carry">⤳ Прехвърли ги тук</button>
    </div>` : ""}
    ${items.length ? items.map(card).join("") : `<p class="report-empty">Няма планирани експедиции за тази седмица. Натисни „📋 Добави заявка".</p>`}`;

  v.querySelector("#lp-prev").addEventListener("click", () => { LP_MONDAY = lpAddDays(LP_MONDAY, -7); lpRender(); });
  v.querySelector("#lp-next").addEventListener("click", () => { LP_MONDAY = lpAddDays(LP_MONDAY, 7); lpRender(); });
  v.querySelector("#lp-today").addEventListener("click", () => { LP_MONDAY = lpMondayOfDate(new Date()); lpRender(); });
  v.querySelector("#lp-add").addEventListener("click", () => lpOpenForm(null));
  v.querySelector("#lp-add-order").addEventListener("click", lpOrderPicker);
  v.querySelector("#lp-print").addEventListener("click", () => lpPrintWeek(items, wk, sunday));
  v.querySelector("#lp-mech").addEventListener("click", lpMechDialog);
  const cb = v.querySelector("#lp-carry"); if (cb) cb.addEventListener("click", lpCarryOver);
  v.querySelectorAll(".lp-up").forEach(b => b.addEventListener("click", () => lpMoveItem(b.dataset.id, -1, mondayStr)));
  v.querySelectorAll(".lp-down").forEach(b => b.addEventListener("click", () => lpMoveItem(b.dataset.id, +1, mondayStr)));
  // Влачене: хващаш ⠿ и пускаш върху друга карта (горна половина = преди нея,
  // долна = след нея). Стрелките остават за таблет/телефон.
  let lpDragId = null;
  const clearDrop = () => v.querySelectorAll(".lp-card").forEach(c => c.classList.remove("lp-dragging", "lp-drop-top", "lp-drop-bot"));
  v.querySelectorAll(".lp-drag").forEach(h => {
    h.addEventListener("dragstart", e => {
      const cardEl = h.closest(".lp-card");
      lpDragId = cardEl ? cardEl.dataset.id : null;
      try { e.dataTransfer.setData("text/plain", lpDragId || ""); e.dataTransfer.effectAllowed = "move"; } catch (err) {}
      if (cardEl) cardEl.classList.add("lp-dragging");
    });
    h.addEventListener("dragend", () => { clearDrop(); lpDragId = null; });
  });
  v.querySelectorAll(".lp-card").forEach(cardEl => {
    cardEl.addEventListener("dragover", e => {
      if (!lpDragId || cardEl.dataset.id === lpDragId) return;
      e.preventDefault();
      const r = cardEl.getBoundingClientRect();
      const top = (e.clientY - r.top) < r.height / 2;
      cardEl.classList.toggle("lp-drop-top", top);
      cardEl.classList.toggle("lp-drop-bot", !top);
    });
    cardEl.addEventListener("dragleave", () => cardEl.classList.remove("lp-drop-top", "lp-drop-bot"));
    cardEl.addEventListener("drop", e => {
      if (!lpDragId || cardEl.dataset.id === lpDragId) return;
      e.preventDefault();
      const r = cardEl.getBoundingClientRect();
      const before = (e.clientY - r.top) < r.height / 2;
      const dragId = lpDragId; lpDragId = null; clearDrop();
      lpDropItem(dragId, cardEl.dataset.id, before, mondayStr);
    });
  });
  v.querySelectorAll(".lp-edit").forEach(b => b.addEventListener("click", () => lpOpenForm(b.dataset.id)));
  v.querySelectorAll(".lp-cli").forEach(b => b.addEventListener("click", () => { if (typeof cliQuickView === "function") cliQuickView(b.dataset.client); }));
  v.querySelectorAll(".lp-del").forEach(b => b.addEventListener("click", () => lpDelete(b.dataset.id)));
}

function lpFmtDate(s) { const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : (s || ""); }
function lpMondayOfDate(d) {
  const u = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = (u.getUTCDay() + 6) % 7;
  return new Date(u.getTime() - day * 864e5);
}

/* ---------- 📋 Избор на заявка ---------- */
async function lpOrderPicker() {
  const v = document.getElementById("loading-view");
  if (!LP_ORDERS || !LP_ORDERS.length) {
    const old = v.innerHTML;
    v.innerHTML = `<p class="erp-loading">Зареждам заявките…</p>`;
    await lpLoadOrders();
    try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
    lpRender();
    if (!LP_ORDERS.length) { alert("Няма активни заявки от клиенти."); return; }
  }
  const thisWeek = lpMondayStr(LP_MONDAY);
  const planned = new Set(LP_ITEMS.filter(x => x.week === thisWeek && x.orderId).map(x => String(x.orderId)));
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  const rowsHtml = q => LP_ORDERS
    .filter(o => !q || `${o.ourNo || ""} ${o.clientNo || ""} ${o.clientName || ""}`.toLowerCase().includes(q))
    .sort((a, b) => String(a.deadline || "9999").localeCompare(String(b.deadline || "9999")))
    .slice(0, 200)
    .map(o => {
      const n = (o.lines || []).length;
      const left = (o.lines || []).reduce((s, l) => s + lpLineLeft(l), 0);
      const tot = (o.lines || []).reduce((s, l) => s + lpToNum(l.qty), 0);
      const done = planned.has(String(o.id));         // вече е в ТАЗИ седмица
      const full = !(left > 0);                       // всичко по заявката е доставено
      const tp = lpOrderToPlan(o);                    // остатък СЛЕД другите седмици
      const ow = lpOtherWeeksOfOrder(o.id, thisWeek);
      const owTxt = ow.map(w => "седм. " + lpWeekNoOf(w)).join(", ");
      const allPlanned = !full && !done && !(tp.qty > 0);
      // Вече е в тази седмица → бутонът ОТВАРЯ записа (за да добавиш още редове).
      const exist = done ? (LP_ITEMS.find(x => x.week === thisWeek && String(x.orderId || "") === String(o.id)) || null) : null;
      const dis = full || allPlanned;
      let right;
      if (full) right = "<b>всичко е доставено</b>";
      else if (done) right = tp.qty > 0
        ? `<b>вече е в плана</b> · <span class="lp-pick-warn">остават ${lpFmtNum(tp.qty)} бр. непланирани — отвори, за да добавиш ✎</span>`
        : "<b>вече е в плана за тази седмица</b> · отвори за редакция ✎";
      else if (allPlanned) right = `<b class="lp-pick-warn">вече е планирана изцяло — ${escapeHtml(owTxt)}</b>`;
      else right = `остават <b>${lpFmtNum(tp.qty)}</b> от ${lpFmtNum(tot)} бр. · ${tp.rows} от ${n} реда`
        + (ow.length ? ` · <span class="lp-pick-warn">част е в ${escapeHtml(owTxt)}</span>` : "");
      return `<button type="button" class="lp-pick" data-id="${escapeAttr(String(o.id))}" ${dis ? "disabled" : ""}${exist ? ` data-edit="${escapeAttr(String(exist.id))}"` : ""}${ow.length ? ` data-other="${escapeAttr(owTxt)}"` : ""}>
        <span class="lp-pick-l"><b>№ ${escapeHtml(o.ourNo || "—")}</b>${o.clientNo ? ` <span class="lp-muted">(${escapeHtml(o.clientNo)})</span>` : ""} · ${escapeHtml(o.clientName || "")}</span>
        <span class="lp-pick-r">${o.deadline ? "срок " + lpFmtDate(o.deadline) + " · " : ""}${right}</span>
      </button>`;
    }).join("") || `<p class="report-empty">Няма съвпадения.</p>`;
  wrap.innerHTML = `
    <div class="overlay-box ask-box lp-form-box">
      <h3>📋 Коя заявка ще излезе тази седмица?</h3>
      <p class="hint" style="margin:0 0 6px">Показва се само това, което още <b>не е планирано</b>. Заявка от предишна седмица не се добавя наново — прехвърля се с бутона „⤳ Прехвърли ги тук".</p>
      <input type="search" id="lp-pq" placeholder="🔎 № / клиент…" autocomplete="off" />
      <div id="lp-plist" class="lp-picklist">${rowsHtml("")}</div>
      <div class="ask-actions"><button id="lp-pcancel" class="btn">Затвори</button></div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#lp-pcancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  const bind = () => wrap.querySelectorAll(".lp-pick").forEach(b => b.addEventListener("click", async () => {
    const o = LP_ORDERS.find(x => String(x.id) === String(b.dataset.id));
    if (!o) return;
    // Вече е в тази седмица → отваряме съществуващия запис за редакция.
    if (b.dataset.edit) { close(); lpOpenForm(b.dataset.edit); return; }
    // Част от заявката вече е планирана другаде — казваме го ясно и добавяме
    // САМО непланираното, за да не се брои едно и също два пъти.
    if (b.dataset.other) {
      const tp = lpOrderToPlan(o);
      const ok = confirm(`Заявка № ${o.ourNo || "—"} вече е в плана за ${b.dataset.other}.\n\n`
        + `Тук ще добавя само непланираното до момента — ${lpFmtNum(tp.qty)} бр.\n`
        + `Ако искаш всичко да излезе в тази седмица, първо махни заявката от ${b.dataset.other}.\n\nДа продължа ли?`);
      if (!ok) return;
    }
    b.disabled = true; b.textContent = "Смятам…";
    const lines = await lpLinesFromOrder(o);
    if (!lines.length) { alert(`Заявка № ${o.ourNo || "—"} няма какво да се планира — всичко е доставено или вече е в плана за друга седмица.`); close(); return; }
    close();
    lpOpenForm(null, { client: o.clientName || "", orderId: o.id, orderNo: o.ourNo || o.clientNo || "", due: o.deadline || "", lines });
  }));
  bind();
  const qi = wrap.querySelector("#lp-pq");
  qi.addEventListener("input", uiDebounce(() => { wrap.querySelector("#lp-plist").innerHTML = rowsHtml(qi.value.trim().toLowerCase()); bind(); }, 200));
  setTimeout(() => qi.focus(), 50);
}

/* ---------- 🔩 Извадка за ЗАНИТВАНЕ ----------
   От плана за седмицата се вадят САМО механизмите (готовите комплекти и
   половините), за да знаят колегите в Занитване какво да подготвят.
   Списъците идват от nit.js — там са описани моделите и техните половини. */
function lpNitIndex() {
  const idx = {};
  const add = (arr, kind, family) => (arr || []).forEach(f => {
    const code = String(Array.isArray(f) ? f[0] : f.code || "").trim();
    if (!code || idx[code]) return;                       // комплектите имат предимство
    idx[code] = Array.isArray(f)
      ? { code, name: f[1] || "", kind, family }
      : { code, name: f.name || "", kind, family, left: f.left || "", right: f.right || "" };
  });
  if (typeof NIT_ITALY_FINALS !== "undefined") add(NIT_ITALY_FINALS, "final", "ИТАЛИЯ");
  if (typeof NIT_MPK_FINALS !== "undefined") add(NIT_MPK_FINALS, "final", "МПК (потапящ)");
  if (typeof NIT_ITALY_LEGS_L !== "undefined") add(NIT_ITALY_LEGS_L, "half", "ИТАЛИЯ");
  if (typeof NIT_ITALY_LEGS_R !== "undefined") add(NIT_ITALY_LEGS_R, "half", "ИТАЛИЯ");
  if (typeof NIT_MPK_LEGS_L !== "undefined") add(NIT_MPK_LEGS_L, "half", "МПК (потапящ)");
  if (typeof NIT_MPK_LEGS_R !== "undefined") add(NIT_MPK_LEGS_R, "half", "МПК (потапящ)");
  return idx;
}
function lpNitName(idx, code) {
  const c = String(code || "").trim();
  if (idx[c] && idx[c].name) return idx[c].name;
  if (typeof ERP !== "undefined" && ERP.products) {
    const p = (ERP.products || []).find(x => String(x.code || "").trim() === c);
    if (p) return p.name || "";
  }
  return "";
}
/* Механизмите в седмицата: код → нужни бройки (само НЕизлязлото). */
function lpMechRows(items) {
  const idx = lpNitIndex();
  const map = new Map();
  (items || []).forEach(x => {
    const who = (x.client || "") + (x.orderNo ? " № " + x.orderNo : "");
    lpProgress(x).lines.forEach(r => {
      if (!(r.left > 0)) return;                          // излязлото не се готви наново
      const code = String(r.l.code || "").trim();
      const nm = r.l.name || r.l.goods || "";
      const hit = idx[code] ||
        (/механи|mechanis|mecc\./i.test(nm) ? { code, name: nm, kind: "final", family: "" } : null);
      if (!hit) return;
      const k = code || nm;
      if (!map.has(k)) map.set(k, { ...hit, code, name: hit.name || nm, need: 0, orders: new Set() });
      const e = map.get(k);
      e.need += r.left;
      if (who.trim()) e.orders.add(who.trim());
    });
  });
  return [...map.values()].sort((a, b) =>
    String(a.family || "яя").localeCompare(String(b.family || "яя"), "bg") ||
    String(a.name || "").localeCompare(String(b.name || ""), "bg"));
}
/* Половините на един комплект: какво липсва след наличното в склада. */
function lpMechHalves(m, idx) {
  const out = [];
  [["ляв", m.left], ["десен", m.right]].forEach(([side, c]) => {
    if (!c) return;
    const have = lpStockOfCode(c);
    out.push({ side, code: c, name: lpNitName(idx, c), have, make: Math.max(0, m.need - (have || 0)) });
  });
  return out;
}
function lpMechDialog() {
  const mondayStr = lpMondayStr(LP_MONDAY);
  const wk = lpISOWeek(LP_MONDAY), sunday = lpAddDays(LP_MONDAY, 6);
  const items = LP_ITEMS.filter(x => x.week === mondayStr);
  const idx = lpNitIndex();
  const rows = lpMechRows(items);
  const totNeed = rows.reduce((s, m) => s + m.need, 0);
  const body = rows.map(m => {
    const have = lpStockOfCode(m.code);
    const make = Math.max(0, m.need - (have || 0));
    const halves = m.kind === "final" ? lpMechHalves(m, idx) : [];
    const hv = halves.map(h => `<span class="lp-mh${h.make > 0 ? " need" : ""}">${h.side}: <b>${escapeHtml(h.code)}</b> · в склада ${h.have == null ? "—" : lpFmtNum(h.have)}${h.make > 0 ? ` · <b>трябват ${lpFmtNum(h.make)}</b>` : " ✅"}</span>`).join("");
    return `<tr class="${make > 0 ? "" : "lp-mech-ok"}">
      <td><b>${escapeHtml(m.code || "—")}</b><div class="lp-muted" style="font-size:11px">${escapeHtml(m.family || "")}</div></td>
      <td>${escapeHtml(m.name || "")}${m.kind === "half" ? ' <span class="lp-mh">половина</span>' : ""}
        ${hv ? `<div class="lp-mh-wrap">${hv}</div>` : ""}
        <div class="lp-muted" style="font-size:11px">за: ${escapeHtml([...m.orders].join(" · "))}</div></td>
      <td class="num"><b>${lpFmtNum(m.need)}</b></td>
      <td class="num">${have == null ? "—" : lpFmtNum(have)}</td>
      <td class="num">${make > 0 ? `<b class="lp-part">${lpFmtNum(make)}</b>` : `<span class="lp-ok">✅ има</span>`}</td>
    </tr>`;
  }).join("");
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box lp-form-box">
      <h3>🔩 Механизми за ЗАНИТВАНЕ — седмица ${wk.week} <span class="lp-muted">(${lpFmtDM(LP_MONDAY)}–${lpFmtDM(sunday)})</span></h3>
      <p class="hint" style="margin:0 0 8px">Само механизмите от плана — без вече изпратеното. „За сглобяване" е нужното МИНУС наличното в Склад детайли.</p>
      ${rows.length ? `<div style="max-height:56vh;overflow:auto">
        <table class="report-table lp-mech">
          <thead><tr><th style="width:90px">Код</th><th>Механизъм</th><th class="num">Нужни</th><th class="num">В склада</th><th class="num">За сглобяване</th></tr></thead>
          <tbody>${body}</tbody>
        </table></div>
        <p class="lp-muted" style="margin:6px 0 0">Общо ${rows.length} ${rows.length === 1 ? "модел" : "модела"} · ${lpFmtNum(totNeed)} бр. по плана.</p>`
      : `<p class="report-empty">В плана за тази седмица няма механизми.</p>`}
      <div class="ask-actions">
        ${rows.length ? `<button id="lp-mech-print" class="btn btn-primary">🖨 Разпечатай за Занитване</button>` : ""}
        <button id="lp-mech-close" class="btn">Затвори</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#lp-mech-close").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  const pb = wrap.querySelector("#lp-mech-print");
  if (pb) pb.addEventListener("click", () => lpMechPrint(rows, wk, sunday));
}
function lpMechPrint(rows, wk, sunday) {
  const idx = lpNitIndex();
  const body = rows.map(m => {
    const have = lpStockOfCode(m.code);
    const make = Math.max(0, m.need - (have || 0));
    const halves = m.kind === "final" ? lpMechHalves(m, idx) : [];
    const hv = halves.length
      ? `<div class="halves">${halves.map(h => `${h.side}: <b>${escapeHtml(h.code)}</b> — в склада ${h.have == null ? "—" : lpFmtNum(h.have)}${h.make > 0 ? `, <b>трябват ${lpFmtNum(h.make)}</b>` : " ✔"}`).join(" &nbsp;|&nbsp; ")}</div>`
      : "";
    return `<tr>
      <td>${escapeHtml(m.code || "")}</td>
      <td>${escapeHtml(m.name || "")}${m.kind === "half" ? " (половина)" : ""}${hv}</td>
      <td class="r"><b>${lpFmtNum(m.need)}</b></td>
      <td class="r">${have == null ? "" : lpFmtNum(have)}</td>
      <td class="r"><b>${make > 0 ? lpFmtNum(make) : "—"}</b></td>
      <td></td><td></td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Занитване — седмица ${wk.week}</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;font-weight:400;color:#555;margin:0 0 12px}
    table{width:100%;border-collapse:collapse;table-layout:fixed}
    th,td{border:1px solid #94a3b8;padding:5px 6px;font-size:12px;text-align:left;vertical-align:top;word-wrap:break-word}
    th{background:#f1f5f9}.r{text-align:right}
    thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
    .halves{font-size:11px;color:#444;margin-top:2px}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>🔩 ЗАНИТВАНЕ — какво трябва за седмица ${wk.week}</h1>
    <h2>${lpFmtDM(LP_MONDAY)}–${lpFmtDM(sunday)}.${sunday.getUTCFullYear()} · ${rows.length} модела · ${lpFmtNum(rows.reduce((s, m) => s + m.need, 0))} бр. по плана</h2>
    <table><colgroup><col style="width:9%"><col><col style="width:8%"><col style="width:9%">
      <col style="width:11%"><col style="width:9%"><col style="width:13%"></colgroup>
    <thead><tr><th>Код</th><th>Механизъм (и половини)</th><th class="r">Нужни</th><th class="r">В склада</th><th class="r">За сглобяване</th><th>Готови</th><th>Забележка</th></tr></thead>
    <tbody>${body}</tbody></table></body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w.document.write(html); w.document.close(); w.focus();
}

/* ---------- Форма (ново/редакция) ---------- */
/* Двата datalist-а за формата (до 8000 option-а) се строят ВЕДНЪЖ и се помнят,
   докато списъкът със стоки не се презареди — строенето им при всяко отваряне
   на формата (и при „+ ред") бавеше осезаемо. */
let LP_DL_HTML = null, LP_DL_SRC = null;
function lpGoodsDatalists() {
  if (LP_DL_HTML && LP_DL_SRC === LP_GOODS) return LP_DL_HTML;
  LP_DL_SRC = LP_GOODS;
  LP_DL_HTML = `<datalist id="lp-goods-list">${LP_GOODS.slice(0, 4000).map(g => `<option value="${escapeAttr(g)}"></option>`).join("")}</datalist>
      <datalist id="lp-codes-list">${Object.keys(LP_GOODS_BY_CODE).sort().slice(0, 4000).map(c => `<option value="${escapeAttr(c)}">${escapeHtml(LP_GOODS_BY_CODE[c])}</option>`).join("")}</datalist>`;
  return LP_DL_HTML;
}

function lpOpenForm(id, preset) {
  const editing = id ? LP_ITEMS.find(x => x.id === id) : null;
  const mondayStr = lpMondayStr(LP_MONDAY);
  const wk = lpISOWeek(LP_MONDAY);
  const src = editing || preset || {};
  const initLines = (editing ? lpItemLines(editing) : (preset && preset.lines) || [{ code: "", name: "", qty: "", kg: "", pallets: "" }])
    .map(l => ({ code: l.code || "", name: l.name || l.goods || "", qty: l.qty != null ? l.qty : "", kg: l.kg, pallets: l.pallets }));
  // Редовете са РЕШЕТКА (grid), не таблица — колоните не могат да се разминат.
  const lineRow = ln => `
    <div class="lp-lgrid lp-line-row">
      <input type="text" class="lp-l-code" list="lp-codes-list" value="${escapeAttr(ln.code || "")}" placeholder="код" autocomplete="off" />
      <input type="text" class="lp-l-name" list="lp-goods-list" value="${escapeAttr(ln.name || "")}" placeholder="изделие (или код · име)" autocomplete="off" />
      <input type="number" class="lp-l-qty" min="0" step="any" inputmode="decimal" value="${escapeAttr(ln.qty != null ? String(ln.qty) : "")}" placeholder="бр." />
      <input type="number" class="lp-l-pallets" min="0" step="any" inputmode="decimal" value="${escapeAttr(ln.pallets != null ? String(ln.pallets) : "")}" placeholder="пал." />
      <input type="number" class="lp-l-kg" min="0" step="any" inputmode="decimal" value="${escapeAttr(ln.kg != null ? String(ln.kg) : "")}" placeholder="кг" />
      <button type="button" class="btn btn-small lp-l-rm" title="Махни реда">×</button>
    </div>`;
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box lp-form-box">
      <h3>${editing ? "✎ Редакция" : "+ В плана"} — седмица ${wk.week}${src.orderNo ? ` · заявка № ${escapeHtml(String(src.orderNo))}` : ""}</h3>
      <div class="lp-form-grid">
        <label>Клиент *
          <input type="text" id="lp-client" list="lp-clients" value="${escapeAttr(src.client || "")}" placeholder="избери или въведи" autocomplete="off" />
          <datalist id="lp-clients">${LP_CLIENTS.map(c => `<option value="${escapeAttr(c)}"></option>`).join("")}</datalist></label>
        <label>Заявка № <input type="text" id="lp-orderno" value="${escapeAttr(String(src.orderNo || ""))}" placeholder="по желание" /></label>
        <label>Срок <input type="date" id="lp-due" value="${escapeAttr(src.due || "")}" /></label>
      </div>
      <p class="hint" style="margin:6px 0">Махни редовете, които НЯМА да излязат тази седмица, или намали бройките — планът е за реалното.</p>
      <div class="lp-lines-wrap">
        <div class="lp-lgrid lp-lgrid-head"><span>Код</span><span>Изделие</span><span>Бройки</span><span>Палети</span><span>Кг</span><span></span></div>
        <div id="lp-lines">${initLines.map(lineRow).join("")}</div>
      </div>
      ${lpGoodsDatalists()}
      <button type="button" id="lp-addline" class="btn btn-small">+ ред</button>
      ${(src.orderId || (editing && editing.orderId)) ? '<button type="button" id="lp-addorder" class="btn btn-small btn-primary" title="Показва редовете от заявката, които още НЕ са планирани — избираш кои да добавиш">📋 Още редове от заявката</button>' : ""}
      <label>Забележка<textarea id="lp-note" rows="2" placeholder="напр. транспорт, час, специфики">${escapeHtml(src.note || "")}</textarea></label>
      <div class="ask-actions">
        <button id="lp-save" class="btn btn-primary">${editing ? "Запази" : "Добави в седмицата"}</button>
        <button id="lp-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  const linesBox = wrap.querySelector("#lp-lines");
  const wireRm = () => linesBox.querySelectorAll(".lp-l-rm").forEach(b => {
    b.onclick = () => {
      if (linesBox.querySelectorAll(".lp-line-row").length > 1) b.closest(".lp-line-row").remove();
      else b.closest(".lp-line-row").querySelectorAll("input").forEach(i => { i.value = ""; });
    };
  });
  // Код ⇄ име: код попълва името; „код · име" в полето за име се разцепва.
  const wireGoods = () => linesBox.querySelectorAll(".lp-line-row").forEach(row => {
    if (row._lpWired) return; row._lpWired = true;
    const cEl = row.querySelector(".lp-l-code"), nEl = row.querySelector(".lp-l-name");
    cEl.addEventListener("change", () => {
      const c = cEl.value.trim();
      if (c && LP_GOODS_BY_CODE[c] && !nEl.value.trim()) nEl.value = LP_GOODS_BY_CODE[c];
    });
    nEl.addEventListener("change", () => {
      const s = lpSplitGoods(nEl.value);
      if (!s) return;
      nEl.value = s.name;
      if (!cEl.value.trim()) cEl.value = s.code;
    });
  });
  wireRm(); wireGoods();
  const addRow = ln => {
    const tmp = document.createElement("div"); tmp.innerHTML = lineRow(ln || { code: "", name: "", qty: "", kg: "", pallets: "" });
    linesBox.appendChild(tmp.firstElementChild);
    wireRm(); wireGoods();
  };
  wrap.querySelector("#lp-addline").addEventListener("click", () => {
    addRow();
    const last = linesBox.querySelector(".lp-line-row:last-child .lp-l-code"); if (last) last.focus();
  });
  // Редовете, които В МОМЕНТА стоят във формата (за сметките).
  const formLines = () => [...linesBox.querySelectorAll(".lp-line-row")].map(r => ({
    code: r.querySelector(".lp-l-code").value.trim(),
    name: r.querySelector(".lp-l-name").value.trim(),
    qty: r.querySelector(".lp-l-qty").value.trim(),
  }));
  const addOrderBtn = wrap.querySelector("#lp-addorder");
  if (addOrderBtn) addOrderBtn.addEventListener("click", () =>
    lpAddFromOrderDialog((editing && editing.orderId) || (preset && preset.orderId),
      editing ? editing.id : null, formLines(), rows => rows.forEach(addRow)));
  wrap.querySelector("#lp-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#lp-save").addEventListener("click", async () => {
    const client = wrap.querySelector("#lp-client").value.trim();
    if (!client) { alert("Въведи клиент."); return; }
    const lines = [];
    linesBox.querySelectorAll(".lp-line-row").forEach(row => {
      const code = row.querySelector(".lp-l-code").value.trim();
      const name = row.querySelector(".lp-l-name").value.trim();
      const qty = row.querySelector(".lp-l-qty").value.trim();
      const kg = row.querySelector(".lp-l-kg").value.trim();
      const pallets = row.querySelector(".lp-l-pallets").value.trim();
      if (code || name || qty || kg || pallets) lines.push({ code, name, qty, kg, pallets });
    });
    if (!lines.length) { alert("Остави поне един ред."); return; }
    const note = wrap.querySelector("#lp-note").value.trim();
    const orderNo = wrap.querySelector("#lp-orderno").value.trim();
    const due = wrap.querySelector("#lp-due").value;
    const btn = wrap.querySelector("#lp-save"); btn.disabled = true; btn.textContent = "Записва…";
    if (editing) {
      Object.assign(editing, { client, lines, note, orderNo, due });
      delete editing.goods; delete editing.kg; delete editing.pallets;
    } else {
      LP_ITEMS.push({
        id: "lp_" + Date.now() + "_" + Math.floor(Math.random() * 1e6),
        week: mondayStr, client, lines, note, orderNo, due,
        orderId: (preset && preset.orderId) || null, createdAt: new Date().toISOString(),
      });
    }
    await lpSave();
    close();
    lpRender();
  });
  setTimeout(() => { const c = wrap.querySelector("#lp-client"); if (c) c.focus(); }, 50);
}

/* ---------- 📋 Още редове от същата заявка ----------
   Показва редовете на заявката, които още НЕ са планирани: поръчано − доставено
   − планирано в други седмици − това, което вече стои във формата. */
async function lpAddFromOrderDialog(orderId, exceptId, currentLines, onPick) {
  if (!orderId) { alert("Този ред не е вързан за заявка."); return; }
  if (!LP_ORDERS || !LP_ORDERS.length) { try { await lpLoadOrders(); } catch (e) {} }
  const o = (LP_ORDERS || []).find(x => String(x.id) === String(orderId));
  if (!o) { alert("Заявката не е намерена (може да е приключена)."); return; }
  let pack = [];
  try { if (typeof erpPackDocRows === "function") pack = await erpPackDocRows(o); } catch (e) { pack = []; }
  const byCode = {};
  (pack || []).forEach(r => { byCode[String(r.code || "")] = r; });
  const already = lpPlannedLeftForOrder(o.id, exceptId);
  const inForm = {};
  (currentLines || []).forEach(l => { const k = lpPlanKey(l); if (k) inForm[k] = (inForm[k] || 0) + lpToNum(l.qty); });
  const cand = (o.lines || []).map(l => {
    const k = lpPlanKey(l);
    const left = Math.max(0, lpLineLeft(l) - (already[k] || 0) - (inForm[k] || 0));
    return { code: l.code || "", name: l.ourName || l.name || "", qty: lpToNum(l.qty), left };
  }).filter(c => c.left > 0);
  if (!cand.length) {
    alert(`Няма какво повече да се добави по заявка № ${o.ourNo || "—"}.\n\nВсички редове са доставени, вече са в плана (тази или друга седмица) или вече стоят в тази форма.`);
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box lp-form-box">
      <h3>📋 Още редове от заявка № ${escapeHtml(String(o.ourNo || "—"))}</h3>
      <p class="hint" style="margin:0 0 8px">Показани са само НЕпланираните бройки. Махни отметката на реда, който няма да излиза, или намали бройката.</p>
      <div class="lp-lines-wrap">
        <div class="lp-lgrid lp-lgrid-head" style="grid-template-columns:34px 110px minmax(160px,1fr) 100px">
          <span></span><span>Код</span><span>Изделие</span><span>Бройки</span></div>
        ${cand.map((c, i) => `<div class="lp-lgrid lp-line-row" style="grid-template-columns:34px 110px minmax(160px,1fr) 100px">
          <input type="checkbox" class="lp-ao-chk" data-i="${i}" checked />
          <span><b>${escapeHtml(c.code || "—")}</b></span>
          <span>${escapeHtml(c.name)}</span>
          <input type="number" class="lp-ao-qty" data-i="${i}" min="0" step="any" value="${escapeAttr(String(c.left))}" />
        </div>`).join("")}
      </div>
      <div class="ask-actions">
        <button id="lp-ao-ok" class="btn btn-primary">Добави избраните</button>
        <button id="lp-ao-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector("#lp-ao-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#lp-ao-ok").addEventListener("click", () => {
    const rows = [];
    wrap.querySelectorAll(".lp-ao-chk").forEach(ch => {
      if (!ch.checked) return;
      const i = Number(ch.dataset.i);
      const c = cand[i]; if (!c) return;
      const qty = lpToNum(wrap.querySelector(`.lp-ao-qty[data-i="${i}"]`).value);
      if (!(qty > 0)) return;
      const pr = byCode[String(c.code)] || {};
      const share = (pr.qty > 0) ? (qty / pr.qty) : 1;
      rows.push({
        code: c.code, name: c.name, qty,
        kg: pr.netKg ? Math.round(pr.netKg * share * 10) / 10 : "",
        pallets: pr.pallets ? Math.round(pr.pallets * share * 100) / 100 : "",
      });
    });
    if (!rows.length) { alert("Не си избрал нищо."); return; }
    close();
    if (typeof onPick === "function") onPick(rows);
  });
}

/* ---------- 🖨 Разпечатка на седмицата ---------- */
/* Едни и същи колони за ВСИЧКИ таблици в разпечатката (иначе всяка заявка
   си мери ширините сама и колоните се разминават). */
const LP_PRINT_COLS = `<colgroup>
  <col style="width:9%"><col><col style="width:9%"><col style="width:11%">
  <col style="width:9%"><col style="width:9%"><col style="width:10%"></colgroup>`;
function lpPrintWeek(items, wk, sunday) {
  if (!items.length) { alert("Няма какво да се печата за тази седмица."); return; }
  const totKg = items.reduce((s, x) => s + lpItemKg(x), 0);
  const totPal = items.reduce((s, x) => s + lpItemPal(x), 0);
  const body = items.map(x => {
    const late = lpLate(x);
    const isLate = !!late && lpProgress(x).left > 0;
    return `<h3${isLate ? ' class="late"' : ""}>${escapeHtml(x.client || "—")}${x.orderNo ? " · заявка № " + escapeHtml(String(x.orderNo)) : ""}${x.due ? " · срок " + lpFmtDate(x.due) : ""}${isLate ? ` · <b>⚠ ИЗОСТАВА с ${lpWeeksWord(late.weeks)}</b> (планирана за ${lpFmtDate(late.orig)})` : ""}
        <span style="float:right;font-weight:400">${lpFmtNum(lpItemPal(x))} пал. · ${lpFmtNum(lpItemKg(x))} кг</span></h3>
      <table>${LP_PRINT_COLS}<thead><tr><th>Код</th><th>Изделие</th><th class="r">План</th><th class="r">Изпратено</th><th class="r">Палети</th><th class="r">Кг</th><th>Готово ✓</th></tr></thead>
      <tbody>${lpProgress(x).lines.map(r => `<tr><td>${escapeHtml(r.l.code || "")}</td><td>${escapeHtml(r.l.name || r.l.goods || "")}</td>
        <td class="r">${r.plan ? lpFmtNum(r.plan) : ""}</td><td class="r">${r.tracked ? lpFmtNum(r.sent) : ""}</td>
        <td class="r">${r.l.pallets !== "" && r.l.pallets != null ? lpFmtNum(r.l.pallets) : ""}</td>
        <td class="r">${r.l.kg !== "" && r.l.kg != null ? lpFmtNum(r.l.kg) : ""}</td><td></td></tr>`).join("")}</tbody></table>
      ${x.note ? `<p style="margin:2px 0 10px;font-size:12px">📝 ${escapeHtml(x.note)}</p>` : ""}`;
  }).join("");
  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>План за седмица ${wk.week}</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;font-weight:400;color:#555;margin:0 0 12px}
    h3{font-size:14px;margin:14px 0 4px;background:#eef2ff;padding:5px 8px;border-radius:6px;break-after:avoid;page-break-after:avoid}
    h3.late{background:#fee2e2;border-left:4px solid #dc2626}
    table{width:100%;border-collapse:collapse;margin-bottom:6px;table-layout:fixed}
    th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left;word-wrap:break-word}
    th{background:#f1f5f9}.r{text-align:right}
    thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>План за експедиция — седмица ${wk.week}</h1>
    <h2>${lpFmtDM(LP_MONDAY)}–${lpFmtDM(sunday)}.${sunday.getUTCFullYear()} · ${items.length} заявки · ${lpFmtNum(totPal)} палета · ${lpFmtNum(totKg)} кг</h2>
    ${body}</body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w.document.write(html); w.document.close(); w.focus();
}

/* Ръчна подредба: мести записа с една позиция нагоре/надолу в НЕГОВАТА седмица.
   При първото местене текущият видим ред (срок/клиент) се „замразява" в pos
   за всички карти на седмицата — после Данко ги реди както иска. Пази се
   в самия запис, значи подредбата се вижда от всички и в печата. */
async function lpMoveItem(id, dir, mondayStr) {
  const list = LP_ITEMS.filter(x => x.week === mondayStr)
    .sort((a, b) =>
      ((a.pos != null ? a.pos : 1e9) - (b.pos != null ? b.pos : 1e9)) ||
      String(a.due || "9999").localeCompare(String(b.due || "9999")) ||
      (a.client || "").localeCompare(b.client || "", "bg"));
  const i = list.findIndex(x => String(x.id) === String(id));
  if (i < 0) return;
  const j = i + dir;
  if (j < 0 || j >= list.length) return;   // вече е най-отгоре/най-отдолу
  const t = list[i]; list[i] = list[j]; list[j] = t;
  list.forEach((x, k) => { x.pos = k; });   // замразява реда на цялата седмица
  await lpSave();
  lpRender();
}

/* Пускане след влачене: подрежда цялата седмица наново и записва. */
async function lpDropItem(dragId, targetId, before, mondayStr) {
  const list = LP_ITEMS.filter(x => x.week === mondayStr)
    .sort((a, b) =>
      ((a.pos != null ? a.pos : 1e9) - (b.pos != null ? b.pos : 1e9)) ||
      String(a.due || "9999").localeCompare(String(b.due || "9999")) ||
      (a.client || "").localeCompare(b.client || "", "bg"));
  const di = list.findIndex(x => String(x.id) === String(dragId));
  if (di < 0) return;
  const dragged = list.splice(di, 1)[0];
  let ti = list.findIndex(x => String(x.id) === String(targetId));
  if (ti < 0) { list.splice(di, 0, dragged); return; }
  list.splice(before ? ti : ti + 1, 0, dragged);
  list.forEach((x, k) => { x.pos = k; });
  await lpSave();
  lpRender();
}

async function lpDelete(id) {
  const x = LP_ITEMS.find(i => i.id === id);
  if (!x) return;
  if (!confirm(`Да махна ли „${x.client || ""}"${x.orderNo ? " (№ " + x.orderNo + ")" : ""} от плана за седмицата?`)) return;
  LP_ITEMS = LP_ITEMS.filter(i => i.id !== id);
  await lpSave();
  lpRender();
}

/* ================= План материали (поръчани материали от доставчици) ================= */
let MP_ITEMS = [];        // [{ id, supplier, material, qty, unit, orderDate, arrivalDate, note, received, createdAt }]
let MP_SUPPLIERS = [];    // имена на доставчици (partners kind=supplier)
let MP_MATERIALS = [];    // материали ("код · име") от materials
let MP_LOADED = false;

async function mpLoad() {
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "materials_plan").maybeSingle();
    MP_ITEMS = (data && data.data && Array.isArray(data.data.items)) ? data.data.items : [];
  } catch (e) { console.error("materials load", e); MP_ITEMS = []; }
}
async function mpSave() {
  const { error } = await sb.from("app_config").upsert({ id: "materials_plan", data: { items: MP_ITEMS }, updated_at: new Date().toISOString() });
  if (error) alert("Грешка при запис на плана за материали: " + error.message);
}
async function mpLoadRefs() {
  try {
    const { data } = await sb.from("partners").select("name").eq("kind", "supplier");
    MP_SUPPLIERS = [...new Set((data || []).map(p => (p.name || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  } catch (e) { MP_SUPPLIERS = []; }
  try {
    const { data } = await sb.from("materials").select("code,name").limit(2000);
    MP_MATERIALS = [...new Set((data || []).map(m => ((m.code ? m.code + " · " : "") + (m.name || "")).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  } catch (e) { MP_MATERIALS = []; }
}

async function openMaterialsPlan() {
  if (typeof sb === "undefined" || !sb) { alert("Първо влез в приложението."); return; }
  document.getElementById("materials-modal").hidden = false;
  if (!MP_LOADED) { await Promise.all([mpLoad(), mpLoadRefs()]); MP_LOADED = true; }
  mpRender();
}
function closeMaterialsPlan() { document.getElementById("materials-modal").hidden = true; }

function mpFmtDate(s) {
  if (!s) return "—";
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
}
/* Материалите на една поръчка (нов формат: масив materials; съвместимо със стария единичен). */
function mpItemLines(x) {
  if (Array.isArray(x.materials) && x.materials.length) return x.materials;
  if ((x.material && x.material !== "") || (x.qty != null && x.qty !== "") || (x.unit && x.unit !== ""))
    return [{ material: x.material || "", qty: x.qty, unit: x.unit }];
  return [{ material: "", qty: "", unit: "" }];
}
function mpRender() {
  const v = document.getElementById("materials-view");
  if (!v) return;
  const items = MP_ITEMS.slice().sort((a, b) => {
    if (!!a.received !== !!b.received) return a.received ? 1 : -1;           // получените най-долу
    const da = a.arrivalDate || "9999-12-31", db = b.arrivalDate || "9999-12-31";
    return da.localeCompare(db);                                             // по очаквано пристигане
  });
  const rowsArr = [];
  items.forEach(x => {
    const lines = mpItemLines(x);
    const n = lines.length;
    lines.forEach((ln, idx) => {
      let tr = `<tr class="${x.received ? "mp-received" : ""}">`;
      if (idx === 0) tr += `<td data-label="Доставчик" rowspan="${n}"><b>${escapeHtml(x.supplier || "—")}</b>${n > 1 ? ` <span class="lp-muted">(${n} вида)</span>` : ""}</td>`;
      tr += `<td data-label="Материал">${escapeHtml(ln.material || "")}</td>
        <td class="num" data-label="Кол-во">${ln.qty != null && ln.qty !== "" ? lpFmtNum(ln.qty) : "—"} ${escapeHtml(ln.unit || "")}</td>`;
      if (idx === 0) {
        tr += `<td data-label="Поръчано" rowspan="${n}">${mpFmtDate(x.orderDate)}</td>
          <td data-label="Пристига" rowspan="${n}">${mpFmtDate(x.arrivalDate)}</td>
          <td data-label="Забележка" rowspan="${n}">${escapeHtml(x.note || "")}</td>
          <td class="lp-actions" rowspan="${n}">
            <button class="btn btn-small mp-recv" data-id="${x.id}" title="${x.received ? "Отбележи като чакащо" : "Отбележи като пристигнало"}">${x.received ? "↩" : "✓ прист."}</button>
            <button class="btn btn-small mp-edit" data-id="${x.id}" title="Редактирай">✎</button>
            <button class="btn btn-small mp-del" data-id="${x.id}" title="Изтрий">×</button>
          </td>`;
      }
      tr += `</tr>`;
      rowsArr.push(tr);
    });
  });
  const rows = rowsArr.join("");

  const pending = items.filter(x => !x.received).length;
  v.innerHTML = `
    <div class="lp-toolbar">
      <div class="lp-weeklabel"><b>${items.length}</b> поръчки <span class="lp-muted">· ${pending} чакащи</span></div>
      <span class="spacer" style="flex:1"></span>
      <button class="btn btn-small btn-primary" id="mp-add">+ Нова поръчка материали</button>
    </div>
    <table class="report-table lp-table">
      <thead><tr><th>Доставчик</th><th>Материал</th><th class="num">Кол-во</th><th>Поръчано</th><th>Пристига</th><th>Забележка</th><th></th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="report-empty">Няма поръчани материали. Натисни „+ Нова поръчка материали".</td></tr>`}</tbody>
    </table>`;

  v.querySelector("#mp-add").addEventListener("click", () => mpOpenForm(null));
  v.querySelectorAll(".mp-edit").forEach(b => b.addEventListener("click", () => mpOpenForm(b.dataset.id)));
  v.querySelectorAll(".mp-del").forEach(b => b.addEventListener("click", () => mpDelete(b.dataset.id)));
  v.querySelectorAll(".mp-recv").forEach(b => b.addEventListener("click", () => mpToggleReceived(b.dataset.id)));
}

function mpOpenForm(id) {
  const editing = id ? MP_ITEMS.find(x => x.id === id) : null;
  const initLines = editing ? mpItemLines(editing).map(l => ({ material: l.material || "", qty: l.qty, unit: l.unit })) : [{ material: "", qty: "", unit: "" }];
  const lineRow = ln => `
    <div class="lp-line-row">
      <input type="text" class="mp-l-material" list="mp-materials" value="${escapeAttr(ln.material || "")}" placeholder="материал (код/име)…" autocomplete="off" />
      <input type="number" class="mp-l-qty" min="0" step="any" inputmode="decimal" value="${escapeAttr(ln.qty != null ? String(ln.qty) : "")}" placeholder="кол-во" />
      <input type="text" class="mp-l-unit" value="${escapeAttr(ln.unit || "")}" placeholder="мярка" />
      <button type="button" class="btn btn-small lp-l-rm" title="Махни материала">×</button>
    </div>`;
  const wrap = document.createElement("div");
  wrap.className = "overlay ask-overlay";
  wrap.innerHTML = `
    <div class="overlay-box ask-box lp-form-box">
      <h3>${editing ? "✎ Редакция на поръчка материали" : "+ Нова поръчка материали"}</h3>
      <label>Доставчик *
        <input type="text" id="mp-supplier" list="mp-suppliers" value="${escapeAttr(editing ? (editing.supplier || "") : "")}" placeholder="избери или въведи" autocomplete="off" />
        <datalist id="mp-suppliers">${MP_SUPPLIERS.map(c => `<option value="${escapeAttr(c)}"></option>`).join("")}</datalist>
      </label>
      <div class="lp-lines-head"><span>Материали (материал · кол-во · мярка)</span></div>
      <div id="mp-lines">${initLines.map(lineRow).join("")}</div>
      <datalist id="mp-materials">${MP_MATERIALS.map(c => `<option value="${escapeAttr(c)}"></option>`).join("")}</datalist>
      <button type="button" id="mp-addline" class="btn btn-small">+ още материал</button>
      <div class="lp-form-row">
        <label>Дата на поръчка<input type="date" id="mp-order" value="${escapeAttr(editing ? (editing.orderDate || "") : "")}" /></label>
        <label>Очаквано пристигане<input type="date" id="mp-arrival" value="${escapeAttr(editing ? (editing.arrivalDate || "") : "")}" /></label>
      </div>
      <label>Забележка<textarea id="mp-note" rows="2" placeholder="по желание">${escapeHtml(editing ? (editing.note || "") : "")}</textarea></label>
      <div class="ask-actions">
        <button id="mp-save" class="btn btn-primary">${editing ? "Запази" : "Добави"}</button>
        <button id="mp-cancel" class="btn">Отказ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  const linesBox = wrap.querySelector("#mp-lines");
  const wireRm = () => linesBox.querySelectorAll(".lp-l-rm").forEach(b => {
    b.onclick = () => {
      if (linesBox.querySelectorAll(".lp-line-row").length > 1) b.closest(".lp-line-row").remove();
      else b.closest(".lp-line-row").querySelectorAll("input").forEach(i => { i.value = ""; });
    };
  });
  wireRm();
  wrap.querySelector("#mp-addline").addEventListener("click", () => {
    const tmp = document.createElement("div"); tmp.innerHTML = lineRow({ material: "", qty: "", unit: "" });
    linesBox.appendChild(tmp.firstElementChild);
    wireRm();
    const last = linesBox.querySelector(".lp-line-row:last-child .mp-l-material"); if (last) last.focus();
  });
  wrap.querySelector("#mp-cancel").addEventListener("click", close);
  wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
  wrap.querySelector("#mp-save").addEventListener("click", async () => {
    const supplier = wrap.querySelector("#mp-supplier").value.trim();
    if (!supplier) { alert("Въведи доставчик."); return; }
    const materials = [];
    linesBox.querySelectorAll(".lp-line-row").forEach(row => {
      const material = row.querySelector(".mp-l-material").value.trim();
      const qty = row.querySelector(".mp-l-qty").value.trim();
      const unit = row.querySelector(".mp-l-unit").value.trim();
      if (material || qty || unit) materials.push({ material, qty, unit });
    });
    if (!materials.length) { alert("Добави поне един материал."); return; }
    const rec = {
      supplier, materials,
      orderDate: wrap.querySelector("#mp-order").value,
      arrivalDate: wrap.querySelector("#mp-arrival").value,
      note: wrap.querySelector("#mp-note").value.trim(),
    };
    const btn = wrap.querySelector("#mp-save"); btn.disabled = true; btn.textContent = "Записва…";
    if (editing) {
      Object.assign(editing, rec);
      delete editing.material; delete editing.qty; delete editing.unit;   // мигриране към новия формат
    } else {
      MP_ITEMS.push(Object.assign({ id: "mp_" + Date.now() + "_" + Math.floor(Math.random() * 1e6), received: false, createdAt: new Date().toISOString() }, rec));
    }
    await mpSave();
    close();
    mpRender();
  });
  setTimeout(() => { const s = wrap.querySelector("#mp-supplier"); if (s) s.focus(); }, 50);
}

async function mpToggleReceived(id) {
  const x = MP_ITEMS.find(i => i.id === id);
  if (!x) return;
  x.received = !x.received;
  await mpSave();
  mpRender();
}
async function mpDelete(id) {
  const x = MP_ITEMS.find(i => i.id === id);
  if (!x) return;
  if (!confirm(`Да изтрия ли поръчката от „${x.supplier || ""}" (${mpItemLines(x).length} вида материал)?`)) return;
  MP_ITEMS = MP_ITEMS.filter(i => i.id !== id);
  await mpSave();
  mpRender();
}

/* ---------- Инициализация ---------- */
function lpInit() {
  // btn-loading вече отваря НОВОТО Планиране (erp-planning.js) —
  // старият „🚚 План за седмицата“ не се закача (Данко, 17.12.2026).
  // Данните в app_config loading_plan остават за история.
  const cl = document.getElementById("loading-close");
  if (cl && !cl._lpWired) { cl._lpWired = true; cl.addEventListener("click", closeLoadingPlan); }
  const mb = document.getElementById("btn-materials");
  if (mb && !mb._lpWired) { mb._lpWired = true; mb.addEventListener("click", openMaterialsPlan); }
  const mc = document.getElementById("materials-close");
  if (mc && !mc._lpWired) { mc._lpWired = true; mc.addEventListener("click", closeMaterialsPlan); }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", lpInit);
else lpInit();
