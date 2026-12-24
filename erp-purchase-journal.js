/* Данко Системс — „📒 Дневник покупки" (изглед в „Заявки за материали").
   Данко, 23.12.2026: „какви материали са влезнали и за коя поръчка се
   използват… Влезналите материали ги виждаш от Покупните фактури".

   САМО ЧЕТЕ — нищо не записва. Източници:
   • purchases          — фактурите от доставчици (редовете с материал от склада);
   • stock_movements    — движенията в Склад материали (влизане / изписване);
   • tasks (поточните)  — цеховите задачи: source.materials (материал за 1 бр.)
                          и source.orders (заявките, за които е серията).

   „За коя поръчка" се смята ПО РЕДА НА ВЛИЗАНЕ (първо влязло — първо изписано):
   всяко заприходяване е „партида"; всяко изписване яде най-старата партида с
   остатък. Изписване при празен склад се помни като „дълг" и се покрива от
   следващото влизане (фактурата е въведена след като материалът вече е рязан).
   Остатъкът на партидата се разпределя към ЖИВИТЕ заявки в производство,
   които още чакат този материал (по срок), а каквото остане е свободно. */

let PJ = { from: null, to: null, preset: "30", q: "", showAll: false };
let PJ_CACHE = null;                 // { at, moves, tasks }
const PJ_TTL = 2 * 60 * 1000;
const PJ_EPS = 1e-6;

function pjRefOf(o) {
  return `${o.docType === "credit" ? "КИ" : "Фактура"} ${o.invoiceNo || "—"} · ${o.supplierName || ""}`.trim();
}
function pjTime(s) { const t = Date.parse(String(s || "")); return isNaN(t) ? 0 : t; }

/* Чистата сметка (без DOM и без мрежа) — тества се отделно.
   purchases: както erpPurchases; moves: редове от stock_movements;
   tasks: [{ id, done, data }] (поточните); opt: { alive(isDone, src), orderAlive(sid),
   orderLabel(sid) → {no, client} | null, mat(mid) → {code,name,unit} } */
function pjCompute(purchases, moves, tasks, opt) {
  opt = opt || {};
  const num = v => (typeof erpToNum === "function") ? erpToNum(v) : (Number(v) || 0);
  const taskById = new Map();
  (tasks || []).forEach(t => { if (t && t.id != null) taskById.set(String(t.id), t); });
  // Етикети на заявките: от задачите (носят № и клиент) + подадените отвън.
  const labels = {};
  (tasks || []).forEach(t => (((t.data || {}).source || {}).orders || []).forEach(o => {
    const sid = String(o.id); if (!labels[sid]) labels[sid] = { no: o.no || "", client: o.client || "", due: o.due || "" };
  }));
  const orderWho = sid => {
    sid = String(sid);
    const l = labels[sid] || (opt.orderLabel && opt.orderLabel(sid)) || null;
    const isStock = sid.indexOf("stock-") === 0;
    if (isStock) return { key: "stock", label: "За склад (без заявка)", kind: "stock" };
    const label = l ? ((l.no ? "№" + l.no : "заявка без №") + (l.client ? " · " + l.client : "")) : "заявка (вече изтрита)";
    return { key: "o:" + sid, label, kind: "order", due: (l && l.due) || "" };
  };
  // Кой е изписал: задача → заявките ѝ (делим по бройките им); друго → етикет.
  const whoOfTask = (t, noteCode) => {
    const d = (t && t.data) || {}, src = d.source || {};
    const orders = (src.orders || []).filter(o => o && o.id != null);
    if (!orders.length) {
      const code = d.code || d.product || noteCode || "";
      return [{ w: 1, who: { key: "stock", label: "За склад (без заявка)" + (code ? " · " + code : ""), kind: "stock" } }];
    }
    const sum = orders.reduce((s, o) => s + Math.max(0, Number(o.qty) || 0), 0);
    return orders.map(o => ({ w: sum > 0 ? Math.max(0, Number(o.qty) || 0) / sum : 1 / orders.length, who: orderWho(o.id) })).filter(x => x.w > 0);
  };
  const whoOfMove = m => {
    const ref = String(m.ref || ""), note = String(m.note || "");
    const noteCode = note.replace(/^Вложен в\s*/i, "").trim();
    let mm;
    if ((mm = ref.match(/^matprod:(.+)$/))) {
      const t = taskById.get(mm[1]);
      if (t) return whoOfTask(t, noteCode);
      return [{ w: 1, who: { key: "x:task:" + noteCode, label: (noteCode || "цехова задача") + " (задачата вече я няма)", kind: "other" } }];
    }
    if ((mm = ref.match(/^order:(.+)$/))) return [{ w: 1, who: orderWho(mm[1]) }];
    if (/^нит/i.test(ref)) return [{ w: 1, who: { key: "x:nit", label: "Занитване", kind: "other" } }];
    if (/^пълнеж:/i.test(ref)) return [{ w: 1, who: { key: "x:fill", label: "Пълнеж (лазер) — за склад", kind: "other" } }];
    if (/^Продажба /.test(ref)) return [{ w: 1, who: { key: "x:" + ref, label: ref, kind: "other" } }];
    if (/^КИ /.test(ref)) return [{ w: 1, who: { key: "x:" + ref, label: "Върнато на доставчика (" + ref + ")", kind: "other" } }];
    if (/^matrevision:/.test(ref)) return [{ w: 1, who: { key: "x:rev", label: "Ревизия на склада (корекция)", kind: "other" } }];
    if (String(m.kind || "") === "корекция") return [{ w: 1, who: { key: "x:corr", label: "Корекция на ръка" + (note ? " — " + note : ""), kind: "other" } }];
    const txt = note || ref;
    return [{ w: 1, who: { key: "x:man:" + txt, label: txt ? "Изписано на ръка — " + txt : "Изписано на ръка", kind: "other" } }];
  };

  // 1) Редовете от фактурите, които влизат в склада: ref|материал → опашка.
  const rows = [];
  const lineQ = new Map(), lineQByNo = new Map();
  (purchases || []).forEach(o => {
    const credit = o.docType === "credit";
    const rate = (o.currency || "EUR") === "BGN" ? 1.95583 : 1;
    (o.lines || []).forEach((l, i) => {
      const qty = Math.abs(num(l.qty)), mid = Number(l.materialId) || 0;
      const nm = String(l.article || l.name || "").trim();
      if (!mid && (!nm || /^разход$/i.test(nm))) return;       // служебен ред без име
      const m = (mid && opt.mat && opt.mat(mid)) || {};
      const row = {
        puId: o.id, date: o.date || "", supplier: o.supplierName || "", invoiceNo: o.invoiceNo || "", credit, posted: !!o.posted,
        currency: o.currency || "EUR",
        mid, code: m.code || "", name: m.name || nm, article: nm, unit: m.unit || l.unit || "",
        qty: credit ? -qty : qty, priceEur: num(l.unitPrice) / rate, valueEur: (credit ? -1 : 1) * qty * num(l.unitPrice) / rate,
        used: [], waiting: [], free: 0, rest: 0,
        status: !mid ? "nostock" : credit ? "credit" : !o.posted ? "notposted" : "nomove", at: 0,
      };
      rows.push(row);
      if (!mid || credit || !o.posted || !(qty > 0)) return;
      const k = pjRefOf(o) + "|" + mid;
      (lineQ.get(k) || lineQ.set(k, []).get(k)).push(row);
      if (o.invoiceNo) { const k2 = "Фактура " + o.invoiceNo + " ·|" + mid; (lineQByNo.get(k2) || lineQByNo.set(k2, []).get(k2)).push(row); }
    });
  });
  const takeRow = (ref, mid, qty) => {
    const pick = q => {
      if (!q) return null;
      const free = q.filter(r => !r._taken); if (!free.length) return null;
      const r = free.find(x => Math.abs(x.qty - qty) < 1e-4) || free[0];
      r._taken = true; return r;
    };
    let r = pick(lineQ.get(ref + "|" + mid));
    if (!r) { const mm = String(ref).match(/^Фактура (.+?) ·/); if (mm && mm[1] !== "—") r = pick(lineQByNo.get("Фактура " + mm[1] + " ·|" + mid)); }
    return r;
  };

  // 2) Движенията по материал, по реда на записване.
  const byMat = new Map();
  (moves || []).forEach(m => {
    const mid = Number(m.material_id) || 0, q = Number(m.quantity) || 0;
    if (!mid || !q) return;
    (byMat.get(mid) || byMat.set(mid, []).get(mid)).push({ ...m, _q: q, _t: pjTime(m.created_at) });
  });
  const lotsByMat = new Map();
  byMat.forEach((list, mid) => {
    list.sort((a, b) => (a._t - b._t) || ((Number(a.id) || 0) - (Number(b.id) || 0)));
    // Върнатото при корекция на отчет (matfix) намалява изписаното на същата
    // задача — отзад напред, за да не остане фактурата „вложена" в нещо върнато.
    const back = {};
    list.forEach(m => { const x = String(m.ref || "").match(/^matfix:(.+)$/); if (x && m._q > 0) { back[x[1]] = (back[x[1]] || 0) + m._q; m._skip = true; } });
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i]; const x = String(m.ref || "").match(/^matprod:(.+)$/);
      if (!x || !(m._q < 0) || !(back[x[1]] > PJ_EPS)) continue;
      const cut = Math.min(back[x[1]], -m._q); m._q += cut; back[x[1]] -= cut;
    }
    // Остатък от върнато без изписване (рядко) → влиза като безименна партида.
    Object.keys(back).forEach(k => { if (back[k] > PJ_EPS) list.push({ material_id: mid, _q: back[k], _t: Infinity, ref: "matfix-rest", _anon: true }); });

    const lots = [], debts = [];
    const give = (lot, who, qty, early) => {
      const a = lot.alloc.get(who.key) || lot.alloc.set(who.key, { who, qty: 0, early: false }).get(who.key);
      a.qty += qty; if (early) a.early = true; lot.rest -= qty;
    };
    let head = 0;
    list.forEach(m => {
      if (m._skip || Math.abs(m._q) <= PJ_EPS) return;
      if (m._q > 0) {
        const row = (!m._anon && /^Фактура /.test(String(m.ref || ""))) ? takeRow(String(m.ref), mid, m._q) : null;
        const lot = { qty: m._q, rest: m._q, alloc: new Map(), row, t: m._t };
        if (row) { row.status = "ok"; row.at = m._t; row._lot = lot; }
        lots.push(lot);
        // Първо покрива изписаното „на минус" преди това влизане.
        while (debts.length && lot.rest > PJ_EPS) {
          const d = debts[0], cut = Math.min(d.qty, lot.rest);
          give(lot, d.who, cut, true); d.qty -= cut;
          if (d.qty <= PJ_EPS) debts.shift();
        }
        return;
      }
      // Всяко парче от партида се дели между заявките на задачата по дяловете им.
      const parts = whoOfMove(m);
      let need = -m._q;
      while (need > PJ_EPS) {
        while (head < lots.length && lots[head].rest <= PJ_EPS) head++;
        if (head >= lots.length) { parts.forEach(p => debts.push({ who: p.who, qty: need * p.w })); break; }
        const lot = lots[head], cut = Math.min(need, lot.rest);
        parts.forEach(p => give(lot, p.who, cut * p.w, false));
        need -= cut;
      }
    });
    lotsByMat.set(mid, lots);
  });

  // 3) Живата нужда: задачи в производство × материал за 1 бр., по заявки.
  const needByMat = new Map();
  (tasks || []).forEach(t => {
    const d = t.data || {}, src = d.source;
    if (!src || !Array.isArray(src.materials) || !src.materials.length) return;
    if (opt.alive ? !opt.alive(!!t.done, src) : !!t.done) return;
    const remaining = Math.max(0, (Number(d.qty) || 0) - (Number(d.produced) || 0));
    if (remaining <= 0) return;
    const orders = (src.orders || []).filter(o => o && o.id != null);
    const sum = orders.reduce((s, o) => s + Math.max(0, Number(o.qty) || 0), 0);
    const parts = orders.length
      ? orders.map(o => ({ w: sum > 0 ? Math.max(0, Number(o.qty) || 0) / sum : 1 / orders.length, sid: String(o.id), due: o.due || "" }))
          .filter(p => p.w > 0 && (!opt.orderAlive || opt.orderAlive(p.sid)))
      : [{ w: 1, sid: "stock-", due: "" }];
    src.materials.forEach(mm => {
      const mid = Number(mm.mid) || 0, per = Number(mm.per) || 0;
      if (!mid || !(per > 0)) return;
      const map = needByMat.get(mid) || needByMat.set(mid, new Map()).get(mid);
      parts.forEach(p => {
        const who = orderWho(p.sid);
        const n = map.get(who.key) || map.set(who.key, { who, qty: 0, due: p.due || who.due || "" }).get(who.key);
        n.qty += per * remaining * p.w;
        if (p.due && (!n.due || p.due < n.due)) n.due = p.due;
      });
    });
  });
  lotsByMat.forEach((lots, mid) => {
    const needs = [...((needByMat.get(mid) || new Map()).values())]
      .sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")) || a.who.label.localeCompare(b.who.label, "bg"));
    lots.forEach(lot => {
      lot.wait = [];
      let rest = Math.max(0, lot.rest);
      for (const n of needs) {
        if (rest <= PJ_EPS) break;
        if (n.qty <= PJ_EPS) continue;
        const cut = Math.min(rest, n.qty);
        lot.wait.push({ who: n.who, qty: cut }); n.qty -= cut; rest -= cut;
      }
      lot.free = rest;
    });
  });

  // 4) Към редовете.
  rows.forEach(r => {
    const lot = r._lot; delete r._lot; delete r._taken;
    if (!lot) return;
    r.used = [...lot.alloc.values()].filter(a => a.qty > 1e-4)
      .map(a => ({ label: a.who.label, kind: a.who.kind || "order", qty: a.qty, early: a.early }))
      .sort((a, b) => (a.kind === "other") - (b.kind === "other") || b.qty - a.qty);
    r.waiting = (lot.wait || []).filter(a => a.qty > 1e-4).map(a => ({ label: a.who.label, kind: a.who.kind || "order", qty: a.qty }));
    r.rest = Math.max(0, lot.rest);
    r.free = lot.free > 1e-4 ? lot.free : 0;
  });
  return rows;
}

async function pjLoad(force) {
  if (!force && PJ_CACHE && Date.now() - PJ_CACHE.at < PJ_TTL) return PJ_CACHE;
  const [mv, tk] = await Promise.all([
    erpSelectAll("stock_movements", "id,material_id,kind,quantity,ref,note,created_at"),
    erpSelectAll("tasks", "id,data,done", "data->source->>flow", "true"),
  ]);
  if (mv.error) throw mv.error;
  if (tk.error) throw tk.error;
  PJ_CACHE = { at: Date.now(), moves: mv.data || [], tasks: tk.data || [] };
  return PJ_CACHE;
}

function pjQty(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("bg-BG", { maximumFractionDigits: 2 }); }
function pjMoney(n) { return (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function pjPeriod() {
  if (PJ.preset === "all") return { from: "", to: "" };
  if (PJ.preset === "year") return { from: dankoToday().slice(0, 4) + "-01-01", to: "" };
  if (PJ.preset === "custom") return { from: PJ.from || "", to: PJ.to || "" };
  return { from: dankoDayAdd(-Number(PJ.preset || 30)), to: "" };
}

async function erpRenderPurchaseJournal(box, force) {
  box.innerHTML = `<p class="erp-loading">Чета фактурите и движенията в склада…</p>`;
  let rows;
  try {
    if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded();
    if (typeof erpLoadPurchases === "function" && (typeof erpPurchases === "undefined" || !erpPurchases || force)) await erpLoadPurchases();
    try { if (typeof erpLoadCustomerOrders === "function" && (typeof erpCOList === "undefined" || !erpCOList)) await erpLoadCustomerOrders(); } catch (e) {}
    const c = await pjLoad(force);
    const alive = (typeof mmAliveFilter === "function") ? mmAliveFilter() : null;
    const coById = {};
    ((typeof erpCOList !== "undefined" && erpCOList) || []).forEach(o => { coById[String(o.id)] = { no: o.ourNo || "", client: o.clientName || "", due: o.deadline || "" }; });
    rows = pjCompute((typeof erpPurchases !== "undefined" && erpPurchases) || [], c.moves, c.tasks, {
      alive: alive || undefined, orderAlive: alive ? alive.orderAlive : undefined,
      orderLabel: sid => coById[sid] || null,
      mat: mid => ((typeof ERP !== "undefined" && ERP.matById) || {})[mid] || null,
    });
  } catch (e) {
    box.innerHTML = `<div class="erp-error"><h3>Дневникът не се зареди</h3><p>${escapeHtml(e.message || String(e))}</p><button class="btn btn-small" id="pj-retry">Опитай пак</button></div>`;
    const b = box.querySelector("#pj-retry"); if (b) b.addEventListener("click", () => erpRenderPurchaseJournal(box, true));
    return;
  }
  pjDraw(box, rows);
}

function pjDraw(box, all) {
  const per = pjPeriod();
  const q = (PJ.q || "").toLowerCase().trim();
  const chip = (a, cls, pre, unit) => `<span class="mm-order ${cls}" title="${escapeAttr((pre ? pre + " " : "") + a.label + " — " + pjQty(a.qty) + " " + unit)}">${pre ? pre + " " : ""}${escapeHtml(a.label)} · <b>${pjQty(a.qty)}</b> ${escapeHtml(unit)}${a.early ? ' <span title="Изписано е ПРЕДИ фактурата да влезе в Системата — това влизане го покрива">⏪</span>' : ""}</span>`;
  const hay = r => [r.supplier, r.invoiceNo, r.code, r.name, r.article, ...r.used.map(a => a.label), ...r.waiting.map(a => a.label)].join(" ").toLowerCase();
  let rows = all.filter(r => (PJ.showAll || r.mid) && (!per.from || String(r.date) >= per.from) && (!per.to || String(r.date) <= per.to));
  const hiddenN = all.filter(r => !r.mid && (!per.from || String(r.date) >= per.from) && (!per.to || String(r.date) <= per.to)).length;
  if (q) rows = rows.filter(r => hay(r).includes(q));
  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.invoiceNo).localeCompare(String(a.invoiceNo), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name), "bg"));

  const forCell = r => {
    if (r.status === "nostock") return '<span class="erp-muted">не влиза в склада (разход или услуга)</span>';
    if (r.status === "credit") return '<span class="erp-muted">кредитно известие — върната стока</span>';
    if (r.status === "notposted") return '<span class="erp-co-status" style="background:#fef3c7;color:#92400e" title="Фактурата е въведена в Покупки, но не е заприходена — материалът още не е в склада">още не е заприходена</span>';
    if (r.status === "nomove") return '<span class="erp-muted" title="Фактурата е отбелязана като заприходена, но в Склад материали няма нейно движение за този материал">няма движение в склада</span>';
    const u = r.unit;
    const used = r.used.map(a => chip(a, a.kind === "other" ? "pj-other" : "pj-used", a.kind === "other" ? "" : "✔", u)).join(" ");
    const wait = r.waiting.map(a => chip(a, "pj-wait", "⏳ чака", u)).join(" ");
    return (used + " " + wait).trim() || '<span class="erp-muted">още не е ползван</span>';
  };
  const restCell = r => {
    if (r.status !== "ok") return "";
    if (r.rest <= 1e-4) return '<span class="erp-muted">изразходван</span>';
    return `<b>${pjQty(r.rest)}</b> ${escapeHtml(r.unit)}${r.free > 1e-4 && r.free < r.rest - 1e-4 ? `<br><small class="erp-muted">от тях свободни ${pjQty(r.free)}</small>` : (r.free > 1e-4 ? '<br><small class="erp-muted">свободни</small>' : '<br><small class="erp-muted">чакат ги заявки</small>')}`;
  };
  const invs = new Set(rows.map(r => r.puId)).size;
  const total = rows.reduce((s, r) => s + (Number(r.valueEur) || 0), 0);
  const body = rows.map(r => `<tr class="${r.status === "notposted" ? "pay-soon" : ""}">
      <td data-label="Дата">${erpDMY(r.date)}</td>
      <td data-label="Доставчик"><b>${escapeHtml(r.supplier || "—")}</b></td>
      <td data-label="Фактура №">${escapeHtml(r.invoiceNo || "—")}${r.credit ? ' <span class="erp-co-status" style="background:#fee2e2;color:#991b1b">КИ</span>' : ""}</td>
      <td data-label="Материал"><div class="pj-c">${r.code ? `<b>${escapeHtml(r.code)}</b> ` : ""}${escapeHtml(r.name || r.article || "")}${r.mid && r.article && r.article !== r.name ? `<br><small class="erp-muted" title="Както е изписан на фактурата">${escapeHtml(r.article)}</small>` : ""}</div></td>
      <td class="num" data-label="Количество"><div class="pj-c"><b>${pjQty(r.qty)}</b> ${escapeHtml(r.unit)}</div></td>
      <td class="num" data-label="Ед. цена (EUR)">${r.priceEur ? (typeof matreqPrice === "function" ? matreqPrice(r.priceEur) : pjMoney(r.priceEur)) : ""}</td>
      <td class="num" data-label="Стойност (EUR)">${pjMoney(r.valueEur)}</td>
      <td data-label="За коя поръчка"><div class="pj-c">${forCell(r)}</div></td>
      <td data-label="Остава от тази доставка"><div class="pj-c">${restCell(r)}</div></td>
    </tr>`).join("") || `<tr><td colspan="9" class="report-empty">Няма покупки за този период${q ? " и това търсене" : ""}.</td></tr>`;
  const pb = (key, label) => `<button class="btn btn-small ${PJ.preset === key ? "btn-primary" : ""}" data-pj-p="${key}">${label}</button>`;

  box.innerHTML = `
    <div class="erp-toolbar" style="margin:0 0 8px">
      ${pb("7", "7 дни")}${pb("30", "30 дни")}${pb("90", "90 дни")}${pb("year", "Тази година")}${pb("all", "Всичко")}
      <label class="erp-inline">от <input type="date" id="pj-from" value="${escapeAttr(per.from || "")}" /></label>
      <label class="erp-inline">до <input type="date" id="pj-to" value="${escapeAttr(per.to || "")}" /></label>
      <input type="search" id="pj-q" placeholder="🔎 материал, доставчик, № фактура, № заявка, клиент… (Enter)" value="${escapeAttr(PJ.q)}" autocomplete="off" style="min-width:260px;flex:1" />
      <label class="erp-inline" title="Редовете от фактурите, които не са вързани към материал от склада — транспорт, услуги, разходи"><input type="checkbox" id="pj-all" ${PJ.showAll ? "checked" : ""} /> и редовете извън склада${hiddenN ? ` (${hiddenN})` : ""}</label>
    </div>
    <p class="hint">Всеки ред е материал от фактура на доставчик (от „🛒 Покупки“). <b>„За коя поръчка“</b> показва къде е отишъл: <span class="mm-order pj-used">✔ вложен</span> — цехът вече го е изписал по тази заявка; <span class="mm-order pj-wait">⏳ чака</span> — още е в склада, но заявка в производство го очаква; сивите са други изписвания (ревизия, продажба, занитване…). Смята се по реда на влизане — първо влязлото се изписва първо.</p>
    <div class="pay-cards">
      <div class="pay-card pay-card-total"><div class="pay-card-l">Купено за периода</div><div class="pay-card-v">${pjMoney(total)} EUR</div><div class="pay-card-n">${rows.length} реда от ${invs} фактури</div></div>
    </div>
    <div class="pay-scroll"><table class="report-table erp-table pj-table">
      <thead><tr><th>Дата</th><th>Доставчик</th><th>Фактура №</th><th>Материал</th><th class="num">Количество</th><th class="num">Ед. цена (EUR)</th><th class="num">Стойност (EUR)</th><th>За коя поръчка</th><th>Остава от тази доставка</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;

  box.querySelectorAll("[data-pj-p]").forEach(b => b.addEventListener("click", () => { PJ.preset = b.dataset.pjP; pjDraw(box, all); }));
  const setCustom = () => { PJ.preset = "custom"; PJ.from = box.querySelector("#pj-from").value || ""; PJ.to = box.querySelector("#pj-to").value || ""; pjDraw(box, all); };
  box.querySelector("#pj-from").addEventListener("change", setCustom);
  box.querySelector("#pj-to").addEventListener("change", setCustom);
  const qEl = box.querySelector("#pj-q");
  const go = () => { PJ.q = qEl.value; pjDraw(box, all); };
  qEl.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  qEl.addEventListener("search", go);
  box.querySelector("#pj-all").addEventListener("change", e => { PJ.showAll = e.target.checked; pjDraw(box, all); });
}
