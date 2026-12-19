/* Данко Системс — ЕРП „Заявки от клиенти".
   Стандартни поръчки за продукти от каталога: наш № + клиентски №, забележка,
   няколко продукта, разбивка на материалите, пускане в производство (всички
   редове наведнъж) и проследяване. Заявката се пази в customer_orders.data (JSON).
   Ползва ERP/erpDialog/erpBuildTasks/erpToNum/erpNum/erpEur от другите erp-*.js. */

let erpCOList = null;       // заредени заявки
// Подредба на списъка. По подразбиране „Клиент (папки)" — Данко, 06.11.2026:
// клиентите излизат като папки, вътре заявките им. Изборът се помни на
// устройството (localStorage), така че който предпочита „Срок", си го връща.
let erpCOSort = (function () { try { return localStorage.getItem("co_sort") || "client"; } catch (e) { return "client"; } })();
function erpCOSortRemember() { try { localStorage.setItem("co_sort", erpCOSort); } catch (e) {} }
let erpCOQuery = "";        // търсене в списъка
let erpCOHideDone = true;   // скрий завършените (по подразбиране)
let erpCOStatusFilter = ""; // филтър по статус
let erpCOClientFilter = ""; // филтър по клиент

// Подрежда/филтрира заявките за списъка.
function erpCOSortRows(rows) {
  const q = (erpCOQuery || "").toLowerCase().trim();
  let out = rows.filter(o => !q || `${o.ourNo || ""} ${o.clientNo || ""} ${o.clientName || ""} ${o.status || ""}`.toLowerCase().includes(q));
  if (erpCOStatusFilter) out = out.filter(o => (o.status || "нова") === erpCOStatusFilter);
  if (erpCOClientFilter) out = out.filter(o => (o.clientName || "") === erpCOClientFilter);
  // Завършените се крият щом отметката е сложена — И ПРИ ТЪРСЕНЕ (Данко,
  // 04.11.2026), И „приключилите на практика" с остава 0 (05.11.2026).
  // Само изрично избран статус от падащото меню ги вади (иначе филтър
  // „завършена" + отметката би дал празен списък).
  if (erpCOHideDone && !erpCOStatusFilter) out = out.filter(o => !erpCODoneish(o));
  const val = o => erpCOValueLeft(o);   // подрежда се по ОСТАВАЩАТА стойност
  const S = String;
  const cmp = {
    // 🚚 По Плана за товарене: тази седмица → другата → нататък; планираните
    // пред непланираните; вътре в групата — по срок (Данко, 01.11.2026).
    plan: (a, b) => {
      const wa = erpCOPlanWeek(a), wb = erpCOPlanWeek(b);
      if (!!wa !== !!wb) return wa ? -1 : 1;
      if (wa && wb && wa !== wb) return wa.localeCompare(wb);
      return S(a.deadline || "9999-99-99").localeCompare(S(b.deadline || "9999-99-99"));
    },
    deadline: (a, b) => S(a.deadline || "9999-99-99").localeCompare(S(b.deadline || "9999-99-99")),   // най-скорошен срок отгоре
    client: (a, b) => (a.clientName || "").localeCompare(b.clientName || "", "bg"),
    date: (a, b) => S(b.date || "").localeCompare(S(a.date || "")),                                    // най-нови отгоре
    ourNo: (a, b) => S(a.ourNo || "").localeCompare(S(b.ourNo || ""), "bg", { numeric: true }),
    status: (a, b) => (a.status || "").localeCompare(b.status || "", "bg"),
    value: (a, b) => val(b) - val(a),                                                                   // най-голяма стойност отгоре
  }[erpCOSort] || (() => 0);
  return out.sort(cmp);
}
let erpClientsCache = null; // клиенти от Контакти (за избор)

async function erpLoadCustomerOrders() {
  // Ценовите листи се четат УСПОРЕДНО със заявките (не една след друга).
  const plP = (typeof erpPLEnsureCache === "function") ? erpPLEnsureCache().catch(() => {}) : null;
  const { data, error } = await erpSelectAll("customer_orders", "*");
  if (!error) (data || []).sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
  if (error) throw error;
  erpCOList = (data || []).map(r => ({ id: r.id, ...(r.data || {}) }));
  if (plP) { try { await plP; } catch (e) {} }   // клиентски ценови листи
}

// Ако цялото производство на заявката е готово → статус „готова за продажба".
// Ползва се и от Мастер отчитане (за да не остане „в производство" след докарване).
async function erpMarkOrderReadyIfDone(orderId) {
  if (!orderId) return false;
  try {
    const co = await sb.from("customer_orders").select("id,data").eq("id", orderId).maybeSingle();
    if (!co || !co.data) return false;   // не е клиентска заявка (мостра/за склад)
    const d = co.data.data || {};
    if (d.status !== "в производство") return false;
    const { rows } = (typeof erpFlowTasksFor === "function") ? await erpFlowTasksFor(orderId) : { rows: [] };
    if (!rows.length) return false;
    const allDone = rows.every(r => { const dd = r.data || {}; const q = Number(dd.qty) || 0, p = Number(dd.produced) || 0; return q > 0 && p >= q; });
    if (!allDone) return false;
    d.status = "готова за продажба";
    await sb.from("customer_orders").update({ data: d, updated_at: new Date().toISOString() }).eq("id", orderId);
    if (typeof erpCOList !== "undefined" && Array.isArray(erpCOList)) { const it = erpCOList.find(x => String(x.id) === String(orderId)); if (it) it.status = d.status; }
    return true;
  } catch (e) { return false; }
}

async function erpLoadClients() {
  if (erpClientsCache) return erpClientsCache;
  try {
    // Клиентите идват от новата ЕРП директория (таблица partners, kind=customer).
    const { data } = await erpSelectAll("partners", "id,name", "kind", "customer");
    erpClientsCache = (data || []).map(r => ({ id: r.id, company: r.name }))
      .sort((a, b) => (a.company || "").localeCompare(b.company || "", "bg"));
  } catch { erpClientsCache = []; }
  return erpClientsCache;
}

// Бърз „+ Нов клиент" направо от прозореца на заявката — записва в partners
// (kind=customer) и веднага го избира в заявката.
function erpCOAddClient(o) {
  const { wrap, close } = erpDialog(`
    <h3>Нов клиент</h3>
    <label>Име / Фирма<input type="text" id="nc-name" placeholder="Фирма ООД" /></label>
    <label>Лице за контакт<input type="text" id="nc-person" /></label>
    <label>Телефон<input type="text" id="nc-phone" /></label>
    <label>Имейл<input type="text" id="nc-email" /></label>
    <label>Град<input type="text" id="nc-city" /></label>
    <label>Улица / адрес<input type="text" id="nc-street" /></label>
    <label>ЕИК<input type="text" id="nc-eik" placeholder="за фактурите" /></label>
    <label>ДДС №<input type="text" id="nc-vat" /></label>
    <label>МОЛ<input type="text" id="nc-mol" placeholder="управител / МОЛ" /></label>
    <div class="erp-dialog-actions"><button class="btn" id="nc-cancel">Отказ</button><button class="btn btn-primary" id="nc-save">Добави</button></div>
    <p class="save-status" id="nc-status"></p>`);
  wrap.querySelector("#nc-cancel").addEventListener("click", close);
  wrap.querySelector("#nc-save").addEventListener("click", async () => {
    const name = wrap.querySelector("#nc-name").value.trim();
    const status = wrap.querySelector("#nc-status");
    if (!name) { status.textContent = "Въведи име."; return; }
    const val = id => { const el = wrap.querySelector("#nc-" + id); const v = el ? el.value.trim() : ""; return v || null; };
    const payload = {
      kind: "customer", name, person: val("person"), phone: val("phone"), email: val("email"),
      city: val("city"), street: val("street"), vat: val("vat"), eik: val("eik"), mol: val("mol"),
    };
    status.textContent = "Записва…";
    // Пази и полета, които базата още няма (ЕИК/МОЛ) — без промени по нея.
    const { id, error } = (typeof erpPartnerSaveSafe === "function")
      ? await erpPartnerSaveSafe(null, payload)
      : await sb.from("partners").insert(payload).select("id").single().then(r => ({ id: r.data && r.data.id, error: r.error }));
    if (error) { status.textContent = "⚠ " + error.message; return; }
    o.clientName = name; o.clientId = id;
    erpClientsCache = null;                                     // клиентите да се презаредят
    if (typeof erpPartners !== "undefined") erpPartners = null; // и екранът Клиенти/Доставчици
    close();
    erpRenderCOForm(o);                                        // пре-рисуваме с новия клиент избран
  });
}

function erpNextOrderNo() {
  let max = 0;
  (erpCOList || []).forEach(o => {
    const c = String(o.ourNo || "").trim();
    if (/^\d+$/.test(c)) { const n = parseInt(c, 10); if (n > max) max = n; }
  });
  return String(max + 1);
}

async function erpSaveCO(o) {
  // ИМЕНАТА ПО КАТАЛОГА (Данко, 01.12.2026): AI импортът (и старите пътища)
  // понякога оставяха КЛИЕНТСКОТО име на детайла при верен наш код. При всеки
  // запис: ред с код, който еднозначно съвпада с каталожен продукт, получава
  // НАШЕТО име; завареното клиентско се премества в полето clientName (ако е
  // празно), така че нищо не се губи.
  try {
    if (typeof ERP !== "undefined" && Array.isArray(ERP.products) && ERP.products.length) {
      const byCode = {};
      ERP.products.forEach(p => {
        const c = String(p.code || "").trim().toLowerCase();
        if (!c) return;
        byCode[c] = (c in byCode) ? null : p;   // null = двусмислен код (дубликат)
      });
      (o.lines || []).forEach(l => {
        const c = String(l.code || "").trim().toLowerCase();
        const p = c && byCode[c];
        if (!p || !p.name) return;
        if (!l.productId) l.productId = p.id;
        const nm = String(l.name || "").trim();
        if (nm && nm !== p.name) { if (!l.clientName) l.clientName = nm; l.name = p.name; }
        else if (!nm) l.name = p.name;
      });
    }
  } catch (e) { console.warn("имена по каталога:", e); }
  const data = { ...o }; delete data.id;
  if (o.id) {
    const { error } = await sb.from("customer_orders").update({ data, updated_at: new Date().toISOString() }).eq("id", o.id);
    if (error) throw error;
  } else {
    /* ЗАЩИТА ОТ ДВОЙНИ НОМЕРА (Данко, 14.12.2026 — казусът „две №387“):
       номерът във формата идва от ЛОКАЛНИЯ списък при отварянето ѝ и
       остарява, щом колега запише междувременно. Затова при запис на НОВА
       заявка: 1) предупреждение, ако СЪЩАТА клиентска поръчка (клиент +
       клиентски №) вече е вкарана; 2) номерът се сверява с БАЗАТА и при
       зает се взима следващият свободен; 3) след записа — проверка за
       надпревара в същата секунда: по-късният отстъпва и се преномерира. */
    let fresh = null;
    try {
      const ex = await erpSelectAll("customer_orders", "id,created_at,ourNo:data->>ourNo,clientNo:data->>clientNo,clientName:data->>clientName");
      const rowsEx = ex.data || [];
      const norm = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
      const myCliNo = norm(o.clientNo);
      if (myCliNo) {
        const dup = rowsEx.find(r => norm(r.clientNo) === myCliNo && norm(r.clientName) === norm(o.clientName));
        if (dup && !confirm(`⚠ ВНИМАНИЕ: вече има заявка №${dup.ourNo || "?"} на същия клиент със СЪЩИЯ клиентски № (${String(o.clientNo).trim()}).\n\nЗаписът ще направи ВТОРА заявка за същата клиентска поръчка (вероятно колега вече я е вкарал).\n\nДа запиша ли въпреки това?`)) {
          throw new Error("Записът е отменен: вече има заявка със същия клиентски номер.");
        }
      }
      const taken = new Set(); let max = 0;
      rowsEx.forEach(r => { const c = String(r.ourNo || "").trim(); if (!c) return; taken.add(c); if (/^\d+$/.test(c)) max = Math.max(max, parseInt(c, 10)); });
      const want = String(o.ourNo || "").trim();
      if (!want || taken.has(want)) {
        fresh = String(max + 1);
        o.ourNo = fresh; data.ourNo = fresh;
      }
    } catch (e2) {
      if (/клиентски номер/.test(String((e2 && e2.message) || ""))) throw e2;
      console.warn("сверка на номера преди запис:", e2);   // без мрежа — записваме каквото има
    }
    const { data: ins, error } = await sb.from("customer_orders").insert({ data }).select("id,created_at").single();
    if (error) throw error;
    o.id = ins.id;
    if (fresh) alert(`ℹ Номерът от формата беше вече зает (колега е записал междувременно) — заявката получи №${fresh}.`);
    try {
      const { data: same } = await sb.from("customer_orders").select("id,created_at").eq("data->>ourNo", String(data.ourNo || ""));
      const others = (same || []).filter(r => r.id !== o.id);
      if (others.length) {
        const mine = String((ins && ins.created_at) || "");
        const newest = others.every(r => String(r.created_at || "") < mine || (String(r.created_at || "") === mine && String(r.id) < String(o.id)));
        if (newest) {   // по-късният отстъпва — иначе и двамата биха се преномерирали
          const ex2 = await erpSelectAll("customer_orders", "ourNo:data->>ourNo");
          let mx = 0; (ex2.data || []).forEach(r => { const c = String(r.ourNo || "").trim(); if (/^\d+$/.test(c)) mx = Math.max(mx, parseInt(c, 10)); });
          const n2 = String(mx + 1);
          data.ourNo = n2; o.ourNo = n2;
          await sb.from("customer_orders").update({ data, updated_at: new Date().toISOString() }).eq("id", o.id);
          alert(`ℹ Двама записахте едновременно с един и същ номер — тази заявка получи №${n2}.`);
        }
      }
    } catch (e3) { console.warn("следзаписна сверка на номера:", e3); }
  }
}

/* ---------- Частична завършеност ----------
   Доставени бройки (l.delivered) спрямо поръчаните — за процента в списъка
   и формата. Заявка „в производство" с частични доставки носи ДВА баджа:
   статуса + „частично · N%" с лента на прогреса. */
/* ---------- Стойност на заявката ----------
   „Цялата" е поръчаното × цена, а в списъка се показва ОСТАВАЩАТА: недоставените
   бройки × цена. Иначе частично изпълнените заявки надуват сумата с неща, които
   вече са излезли и фактурирани. */
function erpCOValue(o) {
  return (o.lines || []).reduce((s, l) => s + (erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0), 0);
}
function erpCOValueLeft(o) {
  return (o.lines || []).reduce((s, l) => {
    const q = erpToNum(l.qty) || 0;
    const d = Math.min(Math.max(0, Number(l.delivered) || 0), q);
    return s + (q - d) * (erpToNum(l.unitPrice) || 0);
  }, 0);
}
/* „Приключила на практика" (за „Скрий завършените", по Данко 05.11.2026):
   статус „завършена" ИЛИ нищо не остава — нито стойност, нито недоставени
   бройки (хваща и заявки с „остава 0", чийто статус никой не е сменил).
   Изключение: ПРАЗНА заявка, създадена ДНЕС, остава видима — тепърва се пълни. */
function erpCODoneish(o) {
  if ((o.status || "нова") === "завършена") return true;
  if (erpCOValueLeft(o) > 0.004) return false;
  const lines = o.lines || [];
  const qtyLeft = lines.reduce((s, l) => {
    const q = erpToNum(l.qty) || 0;
    const d = Math.min(Math.max(0, Number(l.delivered) || 0), q);
    return s + (q - d);
  }, 0);
  if (qtyLeft > 0.004) return false;
  // Нищо не е ПОРЪЧВАНО (празна/чернова без количества) + е от ДНЕС → видима.
  const everOrdered = lines.some(l => (erpToNum(l.qty) || 0) > 0);
  if (!everOrdered && String(o.date || "") >= new Date().toISOString().slice(0, 10)) return false;
  return true;
}
function erpCOValueCell(o) {
  const tot = erpCOValue(o), left = erpCOValueLeft(o);
  if (Math.abs(tot - left) < 0.005) return erpEur(tot);
  return `<b>${erpEur(left)}</b><div class="erp-muted co-val-full" title="Цялата заявка ${erpEur(tot)}; разликата е вече доставена">от ${erpEur(tot)}</div>`;
}
function erpCOPct(o) {
  let tot = 0, del = 0;
  (o.lines || []).forEach(l => { const q = erpToNum(l.qty) || 0; tot += q; del += Math.min(Number(l.delivered) || 0, q); });
  return { tot, del, pct: tot > 0 ? Math.round(del / tot * 100) : 0 };
}
function erpCOStatusCell(o) {
  const st = o.status || "нова";
  const p = erpCOPct(o);
  const badge = `<span class="erp-co-status s-${escapeAttr(st)}">${escapeHtml(st)}</span>`;
  if (!(p.del > 0 && p.pct < 100 && st !== "завършена")) return badge;
  return `${badge}<span class="erp-co-status co-partial" title="доставени ${erpNum(p.del)} от ${erpNum(p.tot)} бр.">частично · ${p.pct}%</span>
    <div class="co-progress" title="доставени ${erpNum(p.del)} от ${erpNum(p.tot)} бр."><div class="co-progress-fill" style="width:${p.pct}%"></div></div>`;
}

/* ---------- „В плана ли е?" ----------
   Показва се до статуса. От 17.12.2026 данните идват от 🗓 ПЛАНИРАНЕТО
   (erp-planning.js, app_config „planning_draft") — старият План за
   седмицата е заменен. Ако планът още не е зареден — клетката стои
   празна и се попълва, щом дойде (erpCOPlanFill). */
/* Седмицата по плана (понеделник ISO) — за подредбата „по План". */
function erpCOPlanWeek(o) {
  try { const inf = (typeof plnOrderPlanInfo === "function") ? plnOrderPlanInfo(o) : null; return (inf && inf.week) || ""; }
  catch (e) { return ""; }
}
/* Понеделникът на текущата седмица + w седмици (ISO, „YYYY-MM-DD"). */
function erpCOMondayPlus(w) {
  const now = new Date();
  const u = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const mon = new Date(u.getTime() - ((u.getUTCDay() + 6) % 7) * 864e5 + (w || 0) * 7 * 864e5);
  const p = n => String(n).padStart(2, "0");
  return `${mon.getUTCFullYear()}-${p(mon.getUTCMonth() + 1)}-${p(mon.getUTCDate())}`;
}
/* Групите по седмици за подредбата „🚚 По плана": заглавен ред пред всяка
   седмица — ТАЗИ СЕДМИЦА / ДРУГАТА СЕДМИЦА / Седмица N, после без план. */
function erpCOPlanGroupsHtml(rows) {
  const cur = erpCOMondayPlus(0), next = erpCOMondayPlus(1);
  const p = n => String(n).padStart(2, "0");
  const label = w => {
    if (!w) return "⬜ БЕЗ ПЛАН ЗА ТОВАРЕНЕ — по срок";
    const m = String(w).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return "🚚 " + w;
    const mon = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    const sun = new Date(mon.getTime() + 6 * 864e5);
    const thu = new Date(mon.getTime() + 3 * 864e5);
    const jan1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
    const no = Math.ceil(((thu - jan1) / 864e5 + 1) / 7);
    const per = `${p(mon.getUTCDate())}.${p(mon.getUTCMonth() + 1)}–${p(sun.getUTCDate())}.${p(sun.getUTCMonth() + 1)}`;
    if (w === cur) return `🚚 ТАЗИ СЕДМИЦА — седмица ${no} (${per})`;
    if (w === next) return `🚚 ДРУГАТА СЕДМИЦА — седмица ${no} (${per})`;
    if (w < cur) return `⚠ ИЗОСТАНАЛИ — седмица ${no} (${per})`;
    return `🚚 СЕДМИЦА ${no} (${per})`;
  };
  let out = "", last = "__начало__";
  rows.forEach(o => {
    const w = erpCOPlanWeek(o);
    if (w !== last) { out += `<tr class="co-plan-head"><td colspan="11">${escapeHtml(label(w))}</td></tr>`; last = w; }
    out += erpCORowHtml(o);
  });
  return out;
}
function erpCOPlanCell(o) {
  const inf = (typeof plnOrderPlanInfo === "function") ? plnOrderPlanInfo(o) : null;
  if (!inf) return `<span class="erp-muted co-plan-no" title="Заявката не е в 🗓 Планирането (слага се сама, щом има срок)">—</span>`;
  const wk = `седм. ${inf.weekNo}`;
  const au = inf.auto ? ` <span class="erp-muted" title="Настанена автоматично по срока">авто</span>` : "";
  const per = `${inf.from}–${inf.to}`;
  if (inf.done) return `<span class="co-plan ok" title="Планирана за ${per}; изпратено всичко — ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр.">🚚 ${wk} ✅</span>`;
  if (inf.late) return `<span class="co-plan late" title="Изостава с ${inf.weeks === 1 ? "1 седмица" : inf.weeks + " седмици"} — беше планирана по-рано, неизпратеното се премести. Сега е в ${per}; изпратено ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр.">🚚 ${wk} ⚠</span>${au}`;
  if (inf.sent > 0) return `<span class="co-plan part" title="Планирана за ${per}: изпратено ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр.">🚚 ${wk} · ${inf.pct}%</span>${au}`;
  return `<span class="co-plan" title="Планирана за ${per} — ${erpNum(inf.plan)} бр.">🚚 ${wk}</span>${au}`;
}
/* Същото, но с думи — за формата на заявката (под падащия статус). */
function erpCOPlanLine(o) {
  const inf = (typeof plnOrderPlanInfo === "function") ? plnOrderPlanInfo(o) : null;
  if (!inf) return `<span class="erp-muted co-plan-no">🗓 не е в Планирането (слага се сама, щом има срок)</span>`;
  const per = `седмица ${inf.weekNo} (${inf.from}–${inf.to})`;
  const au = inf.auto ? " · настанена автоматично по срока" : "";
  if (inf.done) return `<span class="co-plan ok">🗓 ${per} — изпратено всичко: ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр. ✅</span>`;
  if (inf.late) return `<span class="co-plan late">🗓 ${per} — ⚠ изостава с ${inf.weeks === 1 ? "1 седмица" : inf.weeks + " седмици"}; изпратено ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр.</span>`;
  if (inf.sent > 0) return `<span class="co-plan part">🗓 ${per} — изпратено ${erpNum(inf.sent)} от ${erpNum(inf.plan)} бр. (${inf.pct}%)${au}</span>`;
  return `<span class="co-plan">🗓 ${per} — планирани ${erpNum(inf.plan)} бр.${au}</span>`;
}
/* ---------- Документи по заявката: продажба и фактура ----------
   Продажбата се свързва по fromOrderId, фактурата — през продажбата
   (s.invoiceNo/s.invoiceId) или по „Поръчка на клиента" на фактурата. */
function erpCODocsOf(o) {
  const sales = ((typeof erpSales !== "undefined" && erpSales) || [])
    .filter(s => s && String(s.fromOrderId || "") === String(o.id))
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const invs = [];
  const seen = new Set();
  sales.forEach(s => {
    if (!s.invoiceNo || seen.has(String(s.invoiceNo))) return;
    seen.add(String(s.invoiceNo));
    invs.push({ id: s.invoiceId || null, docNo: s.invoiceNo });
  });
  // Фактури, писани направо по номера на поръчката на клиента (без продажба).
  const cn = String(o.clientNo || "").trim().toLowerCase();
  const on = String(o.ourNo || "").trim().toLowerCase();
  ((typeof erpInvoices !== "undefined" && erpInvoices) || []).forEach(i => {
    if (!i || !i.docNo || seen.has(String(i.docNo))) return;
    const ref = String(i.orderRef || "").trim().toLowerCase();
    if (!ref) return;
    const hit = (cn.length >= 3 && ref.includes(cn)) || (on && ref === on);
    if (!hit) return;
    seen.add(String(i.docNo));
    invs.push({ id: i.id, docNo: i.docNo });
  });
  return { sales, invs };
}
function erpCODocsLine(o) {
  if (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.production) return "";
  const { sales, invs } = erpCODocsOf(o);
  if (!sales.length && !invs.length)
    return `<span class="erp-muted co-docs-no">🧾 няма пусната продажба или фактура по тази заявка</span>`;
  const sc = sales.map(s => `<button type="button" class="co-doc${s.posted ? " ok" : " draft"}" data-sale="${escapeAttr(String(s.id))}" title="${s.posted ? "Осчетоводена продажба" : "Чернова — още не е осчетоводена"} · ${escapeAttr(erpDMY(s.date))}. Клик — отвори.">💶 продажба № ${escapeHtml(String(s.saleNo || "—"))}${s.posted ? " ✓" : " (чернова)"}</button>`).join("");
  const ic = invs.map(i => `<button type="button" class="co-doc inv" ${i.id ? `data-inv="${escapeAttr(String(i.id))}"` : ""} title="Издадена фактура${i.id ? ". Клик — отвори." : ""}">🧾 фактура № ${escapeHtml(String(i.docNo))}</button>`).join("");
  return sc + ic;
}
function erpCODocsWire(root, o) {
  (root || document).querySelectorAll("[data-sale]").forEach(b => b.addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    if (typeof erpOpenSale === "function") erpOpenSale(b.dataset.sale);
  }));
  (root || document).querySelectorAll("[data-inv]").forEach(b => b.addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    if (typeof erpOpenInvoice === "function") erpOpenInvoice(b.dataset.inv);
  }));
}
/* 🚛 Запитванията за транспорт по заявка (от Логистика, LOGI.inq) —
   по orderId или по наш №. Празно = транспортът още не е търсен. */
function erpCOInqsOf(o) {
  try {
    const inq = ((typeof LOGI !== "undefined" && LOGI) || {}).inq || [];
    const no = String((o && o.ourNo) || "").trim().toLowerCase();
    return inq.filter(x => (x.orderId && String(x.orderId) === String(o.id))
      || (no && String(x.ourNo || "").trim().toLowerCase() === no));
  } catch (e) { return []; }
}
/* Жълтото камионче: какво е направено по транспорта на заявката —
   кога, до кого, какъв товар и каква цена е върната (по Данко, 01.11.2026). */
function erpCOTruckDialog(o) {
  const inqs = erpCOInqsOf(o).slice().sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  const rows = inqs.map(x => `<tr>
      <td style="white-space:nowrap">${escapeHtml(new Date(x.at).toLocaleString("bg-BG", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</td>
      <td>${(x.to || []).map(t => `<span class="t-code">${escapeHtml(t)}</span>`).join("<br>") || "—"}</td>
      <td>${escapeHtml((typeof logiCargoOf === "function" && logiCargoOf(x)) || "")}</td>
      <td>${x.price ? `<b>${escapeHtml(x.price)}</b>` : `<span class="erp-muted" title="Цената се попълва в Логистика → Запитвания, щом фирмата отговори">очаква се</span>`}</td>
    </tr>`).join("");
  const { wrap, close } = erpDialog(`
    <h3>🚛 Транспорт по заявка № ${escapeHtml(o.ourNo || "—")} — ${escapeHtml(o.clientName || "")}</h3>
    <table class="report-table erp-table" style="font-size:13px;margin-bottom:8px">
      <thead><tr><th>Кога</th><th>До кого</th><th>Товар</th><th>Върната цена</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="4" class="report-empty">Няма запитвания.</td></tr>`}</tbody>
    </table>
    <p class="hint" style="margin:0 0 8px">Цените и пълните текстове са в <b>Логистика → 📨 Запитвания</b>.</p>
    <div class="erp-dialog-actions">
      <button class="btn btn-small" id="cotr-new" title="Още едно запитване по същата заявка (напр. до друга фирма)">📨 Ново запитване</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn" id="cotr-close">Затвори</button>
    </div>`);
  wrap.querySelector("#cotr-close").addEventListener("click", close);
  wrap.querySelector("#cotr-new").addEventListener("click", () => { close(); if (typeof logiOrderInquiry === "function") logiOrderInquiry(o); });
}
/* 🎁 Опаковката на заявката от списъка: веригата е Опаковка → Работен
   доклад → Транспорт (по Данко, 01.11.2026) — без първото няма второ.
   Готова опаковка → иконката става ЗЕЛЕНА (същият критерий като
   „опаковани N/M" в Опаковки). */
function erpCOPacked(o) {
  try { return !!(o && o.packing && Object.keys(o.packing.rows || {}).length); } catch (e) { return false; }
}
function erpCOWirePack(root) {
  root.querySelectorAll("[data-pack]").forEach(b => b.addEventListener("click", ev => {
    ev.stopPropagation();
    if (typeof erpPackOrderOpen === "function") erpPackOrderOpen(b.dataset.pack);
  }));
}
/* Закача камиончето 🚛 (запитване за транспорт) на редовете — и от
   първоначалния рендер, и от erpCORefreshTable. */
function erpCOWireTruck(root) {
  root.querySelectorAll("[data-truck]").forEach(b => b.addEventListener("click", async ev => {
    ev.stopPropagation();
    const o = (erpCOList || []).find(x => String(x.id) === String(b.dataset.truck));
    if (!o) return;
    try { if (typeof logiLoad === "function") await logiLoad(); } catch (e) {}
    if (erpCOInqsOf(o).length) erpCOTruckDialog(o);
    else if (typeof logiOrderInquiry === "function") logiOrderInquiry(o);
    else alert("Модулът Логистика не е зареден.");
  }));
}
/* Закача „⚙ Работен доклад" на редовете. ПОМОЩНА — ползва се и от
   първоначалния рендер, и от erpCORefreshTable: преди бутонът беше жив
   само след филтър/подредба, а при пресен таб кликът пропадаше към реда
   и отваряше ФОРМАТА вместо доклада (случая AGI 251, 01.11.2026). */
function erpCOWireOprep(root) {
  root.querySelectorAll("[data-oprep]").forEach(b => b.addEventListener("click", ev => {
    ev.stopPropagation();
    const o = (erpCOList || []).find(x => String(x.id) === String(b.dataset.oprep));
    if (o && typeof erpOrderProcess === "function") erpOrderProcess(o).catch(e => alert("Работният доклад не се отвори: " + ((e && e.message) || e)));
  }));
}
/* Закача „🏷 QR" (етикети за палетите) на редовете — като останалите,
   и от първоначалния рендер, и от erpCORefreshTable (случая AGI 251). */
function erpCOWireQR(root) {
  root.querySelectorAll("[data-coqr]").forEach(b => b.addEventListener("click", ev => {
    ev.stopPropagation();
    const o = (erpCOList || []).find(x => String(x.id) === String(b.dataset.coqr));
    if (!o) return;
    if (typeof erpQRLabelsForOrder === "function") erpQRLabelsForOrder(o);
    else alert("QR модулът не е зареден — презареди (F5).");
  }));
}
/* Допълва клетките, след като планът се зареди фоново. */
function erpCOPlanFill() {
  const byId = new Map((erpCOList || []).map(x => [String(x.id), x]));
  document.querySelectorAll("#co-orders-table td[data-plan-for]").forEach(td => {
    const o = byId.get(td.dataset.planFor);
    if (o) td.innerHTML = erpCOPlanCell(o);
  });
}

/* ---------- Списъкът: ред + папки по клиент ----------
   При подредба „Клиент (А→Я)" клиентите с 2+ заявки се групират в ПАПКА —
   клик върху нея разгъва/скрива заявките на клиента. */
let erpCOOpenClients = new Set();
function erpCORowHtml(o) {
  return `
          <tr class="erp-clickable" data-id="${o.id}">
            <td data-label="Наш №">${erpCOIsNonstd(o) ? '<span title="Нестандартна поръчка — изделия по клиентски код" style="color:#f59e0b">📦</span> ' : ""}<b>${escapeHtml(o.ourNo || "—")}</b></td>
            <td data-label="Клиентски №">${escapeHtml(o.clientNo || "—")}</td>
            <td data-label="Клиент">${escapeHtml(o.clientName || "")}${(() => {
              // Дестинацията под клиента (Данко, 17.12.2026): Matera/Montebelluna и т.н.
              const d = typeof plnDest === "function" ? plnDest(o) : "";
              return d ? `<div class="co-dest" title="Дестинация на доставката (получателят от заявката)">🗺 ${escapeHtml(d)}</div>` : "";
            })()}</td>
            <td data-label="Дата">${erpDMY(o.date)}</td>
            <td data-label="Срок">${erpDMY(o.deadline)}</td>
            <td class="num" data-label="Продукти">${(o.lines || []).length}</td>
            <td class="num sell-cell" data-label="Стойност">${erpCOValueCell(o)}</td>
            <td data-label="Статус">${erpCOStatusCell(o)}</td>
            <td data-label="План" data-plan-for="${o.id}">${erpCOPlanCell(o)}</td>
            <td data-label="Файл">${erpCOFileCell(o)}</td>
            <td class="erp-row-actions" data-label="">${typeof erpPackOrderOpen === "function" ? (erpCOPacked(o)
              ? `<button class="btn btn-small co-pack-done" data-pack="${o.id}" title="Опаковката е ПОПЪЛНЕНА ✓ — клик я отваря за преглед или корекция">🎁</button>`
              : `<button class="btn btn-small" data-pack="${o.id}" title="Опаковката на заявката (кашони, тегла, палети) — от нея се раждат Палет описът и Пакинг листът в Работния доклад">🎁</button>`) : ""}${typeof erpOrderProcess === "function" ? `<button class="btn btn-small" data-oprep="${o.id}" title="Работният доклад А–Ж на заявката — отваря се като отделен раздел">⚙ Работен доклад</button>` : ""}${typeof erpQRLabelsForOrder === "function" ? `<button class="btn btn-small" data-coqr="${o.id}" title="QR етикети за палетите — по един на детайл от пуснатото производство; сканират се с телефон за отчитане по цеховете">🏷 QR</button>` : ""}${typeof logiOrderInquiry === "function" ? (erpCOInqsOf(o).length
              ? `<button class="btn btn-small co-truck co-truck-done" data-truck="${o.id}" title="По тази заявка е организиран транспорт (${erpCOInqsOf(o).length} запитван${erpCOInqsOf(o).length === 1 ? "е" : "ия"}) — клик: до кого и какво е върнато">🚛</button>`
              : `<button class="btn btn-small btn-primary co-truck" data-truck="${o.id}" title="Запитване за транспорт по тази заявка — адрес, палети и тегло се попълват сами, запомня се в Логистика → Запитвания">🚛</button>`) : ""}<button class="btn btn-small" data-open="${o.id}">Отвори →</button></td>
          </tr>`;
}
function erpCOListHtml(rows) {
  if (erpCOSort === "plan") return erpCOPlanGroupsHtml(rows);
  if (erpCOSort !== "client" || (erpCOQuery || "").trim()) return rows.map(erpCORowHtml).join("");
  const groups = new Map();
  rows.forEach(o => { const c = o.clientName || "— без клиент —"; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(o); });
  let out = "";
  for (const [c, list] of groups) {
    const open = erpCOOpenClients.has(c);   // всеки клиент е в папка (и с 1 заявка)
    list.sort((a, b) => String(a.deadline || "9999").localeCompare(String(b.deadline || "9999")));   // в папката: най-близкият срок отгоре
    const sum = list.reduce((s, o) => s + erpCOValueLeft(o), 0);
    out += `<tr class="co-folder erp-clickable" data-folder="${escapeAttr(c)}"><td colspan="11">${open ? "📂 ▾" : "📁 ▸"} <b>${escapeHtml(c)}</b> — ${list.length} ${list.length === 1 ? "заявка" : "заявки"} <span class="sell-cell erp-muted" title="Само недоставеното">· остава ${erpEur(sum)}</span><span class="erp-muted" style="float:right">${open ? "скрий" : "отвори"}</span></td></tr>`;
    if (open) out += list.map(erpCORowHtml).join("");
  }
  return out;
}

/* ---------- Печат на заявка ---------- */
function erpPrintCO(o) {
  // Цените се крият за „само производство" достъп (както в списъка).
  const showPrices = !(typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.production);
  const s = (typeof ERP_SELLER !== "undefined" && ERP_SELLER) || {};
  const total = (o.lines || []).reduce((sum, l) => sum + (erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0), 0);
  const rows = (o.lines || []).map((l, i) => {
    const del = Number(l.delivered) || 0;
    const rem = Math.max(0, (erpToNum(l.qty) || 0) - del);
    const delNote = del > 0 ? `<br><span class="muted">доставени ${erpNum(del)}${rem > 0 ? ", остават " + erpNum(rem) : " (напълно)"}</span>` : "";
    return `<tr>
      <td>${i + 1}</td><td>${escapeHtml(l.code || "")}</td>
      <td>${escapeHtml(l.name || "")}${delNote}</td>
      <td class="r">${erpNum(l.qty)}</td>
      ${showPrices ? `<td class="r">${erpEur((erpToNum(l.unitPrice) || 0))}</td><td class="r">${erpEur((erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0))}</td>` : ""}
    </tr>`;
  }).join("") || `<tr><td colspan="${showPrices ? 6 : 4}" class="c muted">— няма продукти —</td></tr>`;

  const sellerLines = [
    s.eik ? "ЕИК: " + escapeHtml(s.eik) : "",
    s.vat ? "ДДС №: " + escapeHtml(s.vat) : "",
    (s.city || s.address) ? escapeHtml([s.city, s.address].filter(Boolean).join(", ")) : "",
    s.mol ? "МОЛ: " + escapeHtml(s.mol) : "",
  ].filter(Boolean).join("<br>");

  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Заявка ${escapeHtml(o.ourNo || "")}</title>
  <style>
    *{box-sizing:border-box}
    body{font-family:Arial,"DejaVu Sans",sans-serif;color:#111;font-size:12px;margin:16px 22px}
    .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f766e;padding-bottom:8px;margin-bottom:12px}
    .head h1{font-size:22px;margin:0;color:#0f766e;letter-spacing:1px}
    .meta{text-align:right;font-size:12px;color:#333}
    .parties{display:flex;gap:16px;margin-bottom:14px}
    .party{flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px}
    .party h3{margin:0 0 4px;font-size:12px;color:#0f766e}
    table.items{width:100%;border-collapse:collapse;margin-bottom:8px}
    table.items th,table.items td{border:1px solid #cbd5e1;padding:5px 7px;font-size:11.5px;text-align:left;vertical-align:top}
    table.items th{background:#ecfdf5;color:#065f46}
    td.r{text-align:right}td.c{text-align:center}.muted{color:#777}
    .sum{width:280px;margin-left:auto;border-collapse:collapse}
    .sum td{padding:4px 8px;font-size:13px}.sum tr.g td{border-top:2px solid #0f766e;font-size:14px}
    .foot{display:flex;justify-content:space-between;margin-top:26px;font-size:11px;color:#444}
    .foot div{flex:1;border-top:1px solid #333;padding-top:4px;margin:0 12px;text-align:center}
    .pay{margin:6px 0 12px;font-size:12px}
    @media print{body{margin:8mm}.noprint{display:none}}
    .noprint{text-align:center;margin:14px 0}
    .btnp{background:#0f766e;color:#fff;border:none;padding:8px 18px;border-radius:8px;font-size:14px;cursor:pointer}
  </style></head><body>
    <div class="noprint"><button class="btnp" onclick="window.print()">🖨 Печат</button></div>
    <div class="head">
      <div><h1>ЗАЯВКА</h1><div>№ <b>${escapeHtml(o.ourNo || "____")}</b>${o.clientNo ? ` · клиентски № <b>${escapeHtml(o.clientNo)}</b>` : ""}</div></div>
      <div class="meta">Дата: <b>${erpDMY(o.date)}</b><br>Срок за изпълнение: <b>${erpDMY(o.deadline) || "—"}</b><br>Статус: <b>${escapeHtml(o.status || "нова")}</b></div>
    </div>
    <div class="parties">
      <div class="party"><h3>Доставчик</h3><b>${escapeHtml(s.name || "")}</b>${sellerLines ? "<br>" + sellerLines : ""}</div>
      <div class="party"><h3>Клиент</h3><b>${escapeHtml(o.clientName || "—")}</b></div>
    </div>
    <table class="items">
      <thead><tr><th>№</th><th>Код</th><th>Продукт</th><th>Бройка</th>${showPrices ? "<th>Ед. цена</th><th>Сума</th>" : ""}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${showPrices ? `<table class="sum"><tr class="g"><td><b>Обща стойност</b></td><td class="r"><b>${erpEur(total)}</b></td></tr></table>` : ""}
    ${o.note ? `<div class="pay">Забележка: ${escapeHtml(o.note)}</div>` : ""}
    <div class="foot"><div>Съставил</div><div>Приел</div></div>
  </body></html>`;
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за този сайт и опитай пак."); return; }
  w.document.write(html); w.document.close(); w.focus();
}

/* ---------- Файл на заявката (сканирана заявка/PDF/снимка) ---------- */
// Списъкът с прикачени файлове в формата (с връзка за отваряне и бутон за махане).
/* ---------- 📄 Чертежи на изделията в заявката (Данко, 31.10.2026) ----------
   Чертежите живеят на продукта (products.drawings), а при нестандартните
   изделия — в quick_items (files). Теглят се НАВЕДНЪЖ за всички редове на
   заявката; бутонът 📄 отваря файла направо (на iPhone — в Safari). */
let ERP_CO_DRAW = {};   // productId -> [{ name, url }]
async function erpCODrawingsEnsure(o) {
  const ids = [...new Set((o.lines || []).map(l => Number(l.productId)).filter(Boolean))];
  const need = ids.filter(id => ERP_CO_DRAW[id] === undefined);
  if (!need.length) return ERP_CO_DRAW;
  need.forEach(id => { ERP_CO_DRAW[id] = []; });   // пази от двойно теглене
  try {
    const { data } = await sb.from("products").select("id,drawings").in("id", need);
    (data || []).forEach(r => {
      ERP_CO_DRAW[r.id] = (Array.isArray(r.drawings) ? r.drawings : []).filter(f => f && f.url)
        .map(f => ({ name: f.name || "чертеж", url: f.url }));
    });
  } catch (e) {}
  try {   // бързите изделия: файловете са в quick_items по productId
    const empty = need.filter(id => !(ERP_CO_DRAW[id] || []).length);
    if (empty.length) {
      const { data } = await sb.from("app_config").select("data").eq("id", "quick_items").maybeSingle();
      const by = (data && data.data && data.data.byId) || {};
      empty.forEach(id => {
        const q = by[id] || by[String(id)];
        if (q && Array.isArray(q.files)) ERP_CO_DRAW[id] = q.files.filter(f => f && f.url).map(f => ({ name: f.name || "чертеж", url: f.url }));
      });
    }
  } catch (e) {}
  return ERP_CO_DRAW;
}
function erpCOOpenDrawings(l) {
  const list = ERP_CO_DRAW[Number(l.productId)] || [];
  if (!list.length) {
    alert(`„${l.name || l.code || "Изделието"}" няма качен чертеж.\nЧертежи се качват на продукта в Склад детайли (или на бързото изделие в Нестандартни поръчки).`);
    return;
  }
  if (list.length === 1) { window.open(list[0].url, "_blank", "noopener"); return; }
  const { wrap, close } = erpDialog(`
    <h3>📄 Чертежи — ${escapeHtml(l.code || "")} ${escapeHtml(l.name || "")}</h3>
    <ul class="co-file-ul">${list.map(f => `<li><a href="${escapeAttr(f.url)}" target="_blank" rel="noopener">📄 ${escapeHtml(f.name)}</a></li>`).join("")}</ul>
    <div class="erp-dialog-actions"><button class="btn" id="cod-close">Затвори</button></div>`);
  wrap.querySelector("#cod-close").addEventListener("click", close);
}

function erpCOFilesHtml(o) {
  const files = (o && o.files) || [];
  if (!files.length) return `<p class="erp-muted" style="margin:0 0 6px">Няма прикачен файл. Прикачи сканираната заявка (PDF/снимка).</p>`;
  return `<ul class="co-file-ul">${files.map((f, i) => `
    <li><a href="${escapeAttr(f.url || "#")}" target="_blank" rel="noopener">📄 ${escapeHtml(f.name || "файл")}</a>
      <button type="button" class="btn btn-small btn-danger co-file-rm" data-cofrm="${i}" title="Махни файла">×</button></li>`).join("")}</ul>`;
}

// Клетка за списъка: 📎 връзка към прикачения файл (или „—").
function erpCOFileCell(o) {
  const files = (o && o.files) || [];
  if (!files.length) return "—";
  const f = files[0];
  return `<a href="${escapeAttr(f.url || "#")}" target="_blank" rel="noopener" class="co-file-link" title="Отвори прикачения файл на заявката">📎${files.length > 1 ? " " + files.length : ""}</a>`;
}

// Качва файл(ове) към заявката. За нова заявка първо я записваме (за да има id).
async function erpCOAttachFiles(o, fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const st = document.getElementById("co-file-status");
  if (!o.id) {
    if (st) st.textContent = "Записвам заявката…";
    try { await erpSaveCO(o); } catch (e) { alert("Първо запази заявката (грешка: " + (e.message || e) + ")."); if (st) st.textContent = ""; return; }
  }
  o.files = o.files || [];
  for (const file of files) {
    if (st) st.textContent = "Качвам „" + file.name + "“…";
    const path = `orders/${o.id}/${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file);
    if (error) { alert("Грешка при качване на „" + file.name + "“: " + error.message); continue; }
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    o.files.push({ name: file.name, type: file.type, path, url: data.publicUrl });
  }
  try { await erpSaveCO(o); } catch (e) { alert("Грешка при запис на заявката: " + (e.message || e)); }
  try { await erpLoadCustomerOrders(); } catch (e) {}
  if (st) st.textContent = "";
  const list = document.getElementById("co-files-list");
  if (list) list.innerHTML = erpCOFilesHtml(o);
  const inp = document.getElementById("co-file-input"); if (inp) inp.value = "";
}

// Маха прикачен файл (от склада за файлове и от заявката).
async function erpCORemoveFile(o, i) {
  const f = (o.files || [])[i]; if (!f) return;
  if (!confirm(`Да махна ли файла „${f.name || ""}"?`)) return;
  if (f.path) { try { await sb.storage.from(BUCKET).remove([f.path]); } catch (e) {} }
  o.files.splice(i, 1);
  try { await erpSaveCO(o); } catch (e) { alert("Грешка при запис: " + (e.message || e)); }
  try { await erpLoadCustomerOrders(); } catch (e) {}
  const list = document.getElementById("co-files-list");
  if (list) list.innerHTML = erpCOFilesHtml(o);
}

/* ---------- Списък ---------- */
/* ---------- 📱 Телефонен изглед (Данко, 31.10.2026) ----------
   На телефон списъкът е ПАПКИ: клиентите → заявките на клиента → формата.
   Лентите с всички модули се крият чрез CSS (:has) докато си в Заявки;
   бутонът „☰ Меню" ги връща. На компютър нищо не се променя. */
let ERP_CO_MOB = { client: null };
function erpCOMobile() { return !!(window.matchMedia && window.matchMedia("(max-width: 760px)").matches); }
// 📄 Всички чертежи по заявка — за бутона в телефонните карти.
async function erpCOAllDrawings(o, btn) {
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "…"; }
  try { await erpCODrawingsEnsure(o); } finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
  const groups = (o.lines || []).filter(l => l.productId)
    .map(l => ({ l, files: ERP_CO_DRAW[Number(l.productId)] || [] })).filter(g => g.files.length);
  const tot = groups.reduce((s, g) => s + g.files.length, 0);
  if (!tot) { alert("Никое изделие в тази заявка няма качен чертеж.\nЧертежи се качват на продукта в Склад детайли (или на бързото изделие)."); return; }
  if (tot === 1) { window.open(groups[0].files[0].url, "_blank", "noopener"); return; }
  const { wrap, close } = erpDialog(`
    <h3>📄 Чертежи по заявка № ${escapeHtml(o.ourNo || "")}</h3>
    ${groups.map(g => `<p style="margin:8px 0 2px"><b>${escapeHtml(g.l.code || "")} ${escapeHtml(g.l.name || "")}</b></p>
      <ul class="co-file-ul">${g.files.map(f => `<li><a href="${escapeAttr(f.url)}" target="_blank" rel="noopener">📄 ${escapeHtml(f.name)}</a></li>`).join("")}</ul>`).join("")}
    <div class="erp-dialog-actions"><button class="btn" id="cod-close">Затвори</button></div>`);
  wrap.querySelector("#cod-close").addEventListener("click", close);
}
function erpRenderCOMobileList(v) {
  const q = (erpCOQuery || "").toLowerCase().trim();
  const all = (erpCOList || []).filter(o => !erpCOHideDone || !erpCODoneish(o));
  const menuBtn = `<button class="btn btn-small" id="co-mob-menu" title="Показва/крие лентата с всички модули">☰ Меню</button>`;
  const wireCommon = () => {
    const mb = v.querySelector("#co-mob-menu");
    if (mb) mb.addEventListener("click", () => { const m = document.getElementById("erp-modal"); if (m) m.classList.toggle("erp-mob-menu"); });
    const qe = v.querySelector("#co-mob-q");
    if (qe) qe.addEventListener("change", () => { erpCOQuery = qe.value; erpRenderCOMobileList(v); });
    const hd = v.querySelector("#co-mob-hidedone");
    if (hd) hd.addEventListener("change", () => { erpCOHideDone = hd.checked; erpRenderCOMobileList(v); });
  };
  if (!ERP_CO_MOB.client) {
    // Ниво 1: папките на клиентите
    const by = new Map();
    all.filter(o => !q || `${o.clientName || ""} ${o.ourNo || ""}`.toLowerCase().includes(q)).forEach(o => {
      const k = (o.clientName || "— без клиент —").trim() || "— без клиент —";
      let r = by.get(k); if (!r) { r = { name: k, n: 0, last: "", due: "" }; by.set(k, r); }
      r.n++;
      if (String(o.date || "") > r.last) r.last = String(o.date || "");
      const d = String(o.deadline || "");
      if (d && (o.status || "нова") !== "завършена" && (!r.due || d < r.due)) r.due = d;
    });
    const folders = [...by.values()].sort((a, b) => b.last.localeCompare(a.last));
    v.innerHTML = `
      <div class="erp-toolbar" style="margin:0 0 8px">${menuBtn}<span class="erp-count">📋 Заявки от клиенти</span>${typeof erpCOCalendarView === "function" ? '<button class="btn btn-small" id="co-mob-cal" title="Календар на заявките + отчет за месеца">📅</button>' : ""}</div>
      <div class="erp-toolbar" style="margin:0 0 8px">
        <input type="search" id="co-mob-q" placeholder="търси клиент или №…" value="${escapeAttr(erpCOQuery)}" />
        <label class="erp-inline" style="font-size:13px"><input type="checkbox" id="co-mob-hidedone" ${erpCOHideDone ? "checked" : ""} /> крий завършените</label>
      </div>
      <div class="co-mob-folders">${folders.map(f => `
        <button type="button" class="co-mob-card" data-cl="${escapeAttr(f.name)}">
          <div class="co-mob-row1">📁 <b>${escapeHtml(f.name)}</b><span class="erp-muted">${f.n} ${f.n === 1 ? "заявка" : "заявки"}</span></div>
          <div class="co-mob-sub">${f.due ? `най-близък срок <b>${erpDMY(f.due)}</b> · ` : ""}последна ${erpDMY(f.last) || "—"}</div>
        </button>`).join("") || `<p class="report-empty">Няма заявки${q ? " по това търсене" : ""}.</p>`}</div>`;
    wireCommon();
    const mCal = v.querySelector("#co-mob-cal");
    if (mCal) mCal.addEventListener("click", () => erpCOCalendarView(v, () => erpRenderCOMobileList(v)));
    v.querySelectorAll(".co-mob-card[data-cl]").forEach(b => b.addEventListener("click", () => {
      ERP_CO_MOB.client = b.dataset.cl; erpRenderCOMobileList(v);
    }));
  } else {
    // Ниво 2: заявките на избрания клиент
    const cl = ERP_CO_MOB.client;
    const orders = all.filter(o => ((o.clientName || "— без клиент —").trim() || "— без клиент —") === cl)
      .filter(o => !q || `${o.ourNo || ""} ${o.clientNo || ""}`.toLowerCase().includes(q))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    v.innerHTML = `
      <div class="erp-toolbar" style="margin:0 0 8px">
        <button class="btn btn-small" id="co-mob-back">← Клиенти</button>
        <span class="erp-count">📁 ${escapeHtml(cl)}</span>${menuBtn}
      </div>
      <div class="co-mob-folders">${orders.map(o => `
        <div class="co-mob-card">
          <div class="co-mob-row1"><b>№ ${escapeHtml(o.ourNo || "—")}</b>${erpCOStatusCell(o)}</div>
          <div class="co-mob-sub">${o.clientNo ? `клиентски № ${escapeHtml(o.clientNo)} · ` : ""}от ${erpDMY(o.date) || "—"}${o.deadline ? ` · срок <b>${erpDMY(o.deadline)}</b>` : ""} · ${(o.lines || []).length} изделия</div>
          <div class="co-mob-actions">
            <button class="btn btn-small btn-primary" data-open="${o.id}">Отвори →</button>
            <button class="btn btn-small co-mob-draw" data-id="${o.id}" title="Всички чертежи на изделията в заявката">📄 Чертежи</button>
            ${typeof erpPackOrderOpen === "function" ? `<button class="btn btn-small${erpCOPacked(o) ? " co-pack-done" : ""}" data-pack="${o.id}" title="${erpCOPacked(o) ? "Опаковката е попълнена ✓" : "Опаковката на заявката — кашони, тегла, палети"}">🎁</button>` : ""}
            ${typeof erpOrderProcess === "function" ? `<button class="btn btn-small co-mob-proc" data-id="${o.id}" title="Работният доклад на заявката (А–Ж) — отваря се като раздел">⚙ Работен доклад</button>` : ""}
            ${typeof logiOrderInquiry === "function" ? (erpCOInqsOf(o).length
              ? `<button class="btn btn-small co-truck co-truck-done" data-truck="${o.id}" title="По тази заявка е организиран транспорт — клик за подробности">🚛</button>`
              : `<button class="btn btn-small btn-primary co-truck" data-truck="${o.id}" title="Запитване за транспорт по тази заявка">🚛</button>`) : ""}
            ${(o.files || []).length ? `<a class="btn btn-small" href="${escapeAttr(o.files[0].url || "#")}" target="_blank" rel="noopener" title="Файлът на заявката (сканираната поръчка от клиента)">📎 Заявка на клиента</a>` : ""}
          </div>
        </div>`).join("") || `<p class="report-empty">Няма заявки${q ? " по това търсене" : ""}.</p>`}</div>`;
    wireCommon();
    v.querySelector("#co-mob-back").addEventListener("click", () => { ERP_CO_MOB.client = null; erpRenderCOMobileList(v); });
    v.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => erpOpenCO(b.dataset.open)));
    v.querySelectorAll(".co-mob-draw").forEach(b => b.addEventListener("click", () => {
      const o = (erpCOList || []).find(x => String(x.id) === String(b.dataset.id));
      if (o) erpCOAllDrawings(o, b);
    }));
    v.querySelectorAll(".co-mob-proc").forEach(b => b.addEventListener("click", () => {
      // Оригиналът от списъка (не копие): „💾 Запази" в доклада пише цялата
      // заявка и кешът трябва да остане верен.
      const o = (erpCOList || []).find(x => String(x.id) === String(b.dataset.id));
      if (o) erpOrderProcess(o).catch(e => alert("Работният доклад не се отвори: " + ((e && e.message) || e)));
    }));
    erpCOWireTruck(v);
    erpCOWirePack(v);
  }
}

// Епохата гони надбягването списък ↔ форма: който започне ПОСЛЕДЕН, печели
// екрана (формата, отворена от Логистика, не се стъпква от фоновия списък).
let ERP_CO_EPOCH = 0;
async function erpRenderCustomerOrders() {
  const myEpoch = ++ERP_CO_EPOCH;
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Зареждане…</p>`;
  // Трите независими зареждания вървят УСПОРЕДНО (преди бяха едно след друго).
  const quickP = (typeof quickLoad === "function") ? quickLoad().catch(() => {}) : null;   // за значките 📦
  const stockTasksP = erpSelectAll("tasks", "id,done,data", "data->source->>stock", "true").catch(() => ({ data: [] }));
  try { await erpLoadCustomerOrders(); }
  catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>Не мога да заредя заявките</h3><p>${escapeHtml(e.message || String(e))}</p>` +
      `<p class="hint">Пусни обновения <code>erp-setup.sql</code> (таблица customer_orders) в Supabase.</p></div>`;
    return;
  }
  if (quickP) { try { await quickP; } catch (e) {} }
  // 🚛 Запитванията за транспорт (Логистика): камиончето на реда е синьо без
  // запитване и ЖЪЛТО, щом по заявката вече е организиран транспорт.
  try { if (typeof logiLoad === "function") await logiLoad(); } catch (e) {}
  // 🚚 Подредбата „по План": седмиците трябват ПРЕДИ чертането на таблицата.
  if (erpCOSort === "plan") { try { if (typeof plnEnsureDraft === "function") await plnEnsureDraft(); } catch (e) {} }
  if (myEpoch !== ERP_CO_EPOCH) return;   // по-нов екран пое раздела, докато зареждахме
  // 📱 Телефон: папките Клиент → Заявки, без тежката таблица (Данко, 31.10).
  if (erpCOMobile()) { erpRenderCOMobileList(v); return; }
  // Текущи производства ЗА СКЛАД (пуснати от Продукти/Склад детайли, без заявка) —
  // показват се тук, за да се виждат наравно със заявките. Четат се от задачите.
  let stockGroups = [];
  try {
    // Филтър В БАЗАТА: само задачите „за склад" (преди се теглеха ВСИЧКИ
    // задачи с целите им данни — все по-бавно с растежа им). Заявката е
    // пусната успоредно още в началото (stockTasksP).
    const { data } = await stockTasksP;
    const st = (data || []).map(r => ({ tid: r.id, tdone: r.done, ...(r.data || {}) }))
      .filter(t => t.source && t.source.stock);
    const bySid = {};
    st.forEach(t => {
      const sid = String(((t.source.orders || [])[0] || {}).id || "");
      if (!sid) return;
      (bySid[sid] = bySid[sid] || []).push(t);
    });
    stockGroups = Object.entries(bySid).map(([sid, ts]) => {
      ts.sort((a, b) => (a.source.step || 0) - (b.source.step || 0));
      const last = ts[ts.length - 1];
      const allDone = ts.every(t => t.tdone || (Number(t.qty) > 0 && Number(t.produced) >= Number(t.qty)));
      return { sid, code: ts[0].code || "", product: ts[0].product || "", qty: Number(ts[0].qty) || 0,
        stocked: Number((last.source || {}).stocked) || 0, allDone,
        ops: ts.map(t => ({ op: t.operation || "", ws: t.workshop || "", p: Number(t.produced) || 0, q: Number(t.qty) || 0 })) };
    }).filter(g => !g.allDone);
  } catch (e) { /* тихо — секцията просто не се показва */ }
  // Всичко за склад се показва като ЕДНА „заявка" — кликаш и излиза целият списък.
  const stTotQty = stockGroups.reduce((s, g) => s + g.qty, 0);
  const stTotDone = stockGroups.reduce((s, g) => s + g.stocked, 0);
  const stockHtml = stockGroups.length ? `
    <div class="co-stock-box co-stock-one erp-clickable" id="co-stock-open" title="Отвори всички текущи производства за склад">
      <span class="co-stock-ttl">🏭 <b>ПРОИЗВОДСТВО ЗА СКЛАД</b></span>
      <span class="erp-co-status s-в производство">в производство</span>
      <span class="erp-muted">${stockGroups.length} ${stockGroups.length === 1 ? "изделие" : "изделия"} · общо ${erpNum(stTotQty)} бр. · готови в склада ${erpNum(stTotDone)}</span>
      <span class="spacer"></span>
      <button class="btn btn-small" type="button">Отвори →</button>
    </div>` : "";

  // Прозорецът „Производство за склад" — всичко на едно място, като отворена заявка.
  function erpCOStockDialog(groups) {
    const totQ = groups.reduce((s, g) => s + g.qty, 0);
    const totS = groups.reduce((s, g) => s + g.stocked, 0);
    const gPct = g => { const ops = g.ops || []; if (!ops.length) return 0; const s = ops.reduce((t, o) => t + (o.q > 0 ? Math.min(1, o.p / o.q) : 1), 0); return Math.round(s / ops.length * 100); };
    const { wrap, close } = erpDialog(`
      <h3>🏭 Производство ЗА СКЛАД — текущи (${groups.length})</h3>
      <div class="costk-stats">
        <span>Изделия: <b>${groups.length}</b></span>
        <span>Пуснати общо: <b>${erpNum(totQ)} бр.</b></span>
        <span>Готови в Склад детайли: <b>${erpNum(totS)} бр.</b></span>
        <span>Остават: <b>${erpNum(Math.max(0, totQ - totS))} бр.</b></span>
      </div>
      <p class="hint" style="margin:0 0 8px">Пуснати от Продукти / Склад детайли (без клиентска заявка). Готовите бройки от ПОСЛЕДНАТА операция влизат директно в Склад детайли — щом всичко мине, изделието изчезва оттук.</p>
      <div style="max-height:66vh;overflow:auto">
      <table class="report-table erp-table" style="margin-bottom:6px">
        <thead><tr><th>Код</th><th>Детайл</th><th class="num">Пуснати</th><th style="width:42%">Напредък по операции (цех · готови/всичко)</th><th style="width:110px">Общо</th><th class="num">В склада</th><th class="num">Остават</th><th></th></tr></thead>
        <tbody>${groups.map(g => `<tr>
          <td><b>${escapeHtml(g.code)}</b></td>
          <td>${escapeHtml(g.product)}</td>
          <td class="num">${erpNum(g.qty)}</td>
          <td>${g.ops.map(o => `<span class="oip-op ${o.q > 0 && o.p >= o.q ? "ok" : o.p > 0 ? "part" : ""}">${escapeHtml(o.op)}${o.ws ? " · " + escapeHtml(o.ws) : ""} <b>${o.p}/${o.q}</b></span>`).join(" ")}</td>
          <td><div class="co-progress" style="max-width:none" title="${gPct(g)}% от операциите"><div class="co-progress-fill" style="width:${gPct(g)}%"></div></div><span class="erp-muted" style="font-size:11px">${gPct(g)}%</span></td>
          <td class="num"><b>${erpNum(g.stocked)}</b></td>
          <td class="num">${erpNum(Math.max(0, g.qty - g.stocked))}</td>
          <td class="erp-row-actions"><button class="btn btn-small btn-danger" data-stockrm="${escapeAttr(g.sid)}" title="Изтегля производството за склад (маха задачите по цеховете)">✕ Изтегли</button></td>
        </tr>`).join("")}</tbody>
      </table></div>
      <div class="erp-dialog-actions"><span class="spacer"></span><button class="btn" id="costk-close">Затвори</button></div>`);
    wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-xwide");
    wrap.querySelector("#costk-close").addEventListener("click", close);
    wrap.querySelectorAll("[data-stockrm]").forEach(b => b.addEventListener("click", async () => {
      const sid = b.dataset.stockrm;
      const g = groups.find(x => x.sid === sid);
      if (!confirm(`Да изтегля ли производството за склад на „${(g && g.code) || ""} ${(g && g.product) || ""}"?\nЗадачите му по цеховете ще се премахнат.`)) return;
      try {
        if (typeof erpFlowRemoveOrder === "function") await erpFlowRemoveOrder(sid);
        else await sb.from("tasks").delete().eq("data->source->>sampleId", String(sid));
      } catch (e) { alert("Грешка при изтегляне: " + (e.message || e)); return; }
      close(); erpRenderCustomerOrders();
    }));
  }

  // Частичен ререндер: филтри/подредба/папки сменят САМО тялото на таблицата,
  // без да презареждат заявките и складовите групи от базата.
  function erpCORefreshTable() {
    const tb = document.querySelector("#co-orders-table tbody");
    if (!tb) { erpRenderCustomerOrders(); return; }
    const list = erpCOSortRows(erpCOList.slice());
    tb.innerHTML = erpCOListHtml(list) || `<tr><td colspan="11" class="report-empty">Няма съвпадения.</td></tr>`;
    // Броячът и сумата горе следват филтъра.
    const cnt = document.getElementById("erp-co-count");
    if (cnt) cnt.innerHTML = `${list.length} заявки${(typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.production) ? "" :
      ` <span class="sell-cell erp-muted" title="Сборът е само по НЕдоставеното — вече изпратеното не се брои">· остава ${erpEur(list.reduce((s, o) => s + erpCOValueLeft(o), 0))}</span>`}`;
    tb.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", ev => { ev.stopPropagation(); erpOpenCO(b.dataset.open); }));
    erpCOWirePack(tb);
    erpCOWireOprep(tb);
    erpCOWireTruck(tb);
    erpCOWireQR(tb);
    tb.querySelectorAll("tr[data-id]").forEach(tr => tr.addEventListener("click", ev => { if (ev.target.closest("a")) return; if (erpCOSort === "plan") { erpCOPlanRowToggle(tr); return; } erpOpenCO(tr.dataset.id); }));
    tb.querySelectorAll("[data-folder]").forEach(tr => tr.addEventListener("click", () => {
      const c = tr.dataset.folder;
      if (erpCOOpenClients.has(c)) erpCOOpenClients.delete(c); else erpCOOpenClients.add(c);
      erpCORefreshTable();
    }));
  }

  const rows = erpCOSortRows(erpCOList.slice());
  const sortOpts = [
    ["deadline", "Срок на доставка"], ["plan", "🚚 План за товарене (по седмици)"], ["client", "📁 Клиент (папки)"], ["date", "Дата (нови отгоре)"],
    ["ourNo", "Наш №"], ["status", "Статус"], ["value", "Остатъчна стойност (голяма отгоре)"],
  ];
  const statusOpts = ["нова", "в производство", "готова за продажба", "частично завършена", "завършена"];
  const clientOpts = [...new Set((erpCOList || []).map(o => o.clientName).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  if (myEpoch !== ERP_CO_EPOCH) return;   // формата (или по-нов списък) пое раздела
  v.innerHTML = `
    <div class="erp-toolbar">
      <label class="erp-inline">Статус
        <select id="erp-co-fstatus"><option value="">Всички</option>${statusOpts.map(s => `<option ${s === erpCOStatusFilter ? "selected" : ""}>${s}</option>`).join("")}</select>
      </label>
      <label class="erp-inline">Клиент
        <select id="erp-co-fclient"><option value="">Всички</option>${clientOpts.map(c => `<option ${c === erpCOClientFilter ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select>
      </label>
      <label class="erp-inline">Подреди по
        <select id="erp-co-sort">${sortOpts.map(([k, l]) => `<option value="${k}" ${k === erpCOSort ? "selected" : ""}>${l}</option>`).join("")}</select>
      </label>
      <button class="btn btn-small ${erpCOSort === "plan" ? "btn-primary" : ""}" id="erp-co-byplan" title="Подрежда заявките по 🗓 Планирането: ТАЗИ СЕДМИЦА, ДРУГАТА СЕДМИЦА, нататък — и накрая без план. Повторен клик връща по срок.">🚚 По плана</button>
      <label class="erp-inline" title="Скрива завършените заявки, за да не пълнят списъка"><input type="checkbox" id="erp-co-hidedone" ${erpCOHideDone ? "checked" : ""} /> Скрий завършените${(function () { const n = erpCOList.filter(erpCODoneish).length; return n ? ` (${n})` : ""; })()}</label>
      ${(erpCOStatusFilter || erpCOClientFilter) ? `<button class="btn btn-small" id="erp-co-clearf">✕ Изчисти филтрите</button>` : ""}
      <span class="spacer"></span>
      ${typeof erpCOCalendarView === "function" ? '<button class="btn btn-small" id="erp-co-cal" title="Календар на заявките: на кой ден коя заявка е дошла + отчет за месеца">📅 Календар</button>' : ""}
      ${typeof erpOrdersInbox === "function" ? '<button class="btn btn-small" id="erp-co-inbox" title="Писмата от danko.orders@gmail.com, които агентът е разчел — чакат одобрение">📥 Входящи</button>' : ""}
      ${typeof erpQuickHome === "function" ? '<button class="btn btn-small" id="erp-co-quick-cat" title="Каталог на бързите изделия по клиентски код — преглед, редакция, чертежи, шаблони">📦</button><button class="btn btn-small" id="erp-co-quick" title="Нова заявка с нестандартни изделия по клиентски код — добавяш ги с „⚡ Ново бързо изделие" направо във формата">+ Нестандартни поръчки</button>' : ""}
      ${typeof erpAIStart === "function" ? '<button class="btn btn-small" id="erp-co-ai" title="Качи сканирана заявка (PDF/снимка) — Claude я разчита, ти потвърждаваш">🤖 Разчети заявка (AI)</button>' : ""}
      <input type="search" id="erp-co-q" placeholder="🔎 търси № / клиент / статус… (Enter)" value="${escapeAttr(erpCOQuery)}" autocomplete="off" style="width:500px;max-width:60vw" title="Търси по № / клиент / статус — Enter" />
      <button class="btn btn-small btn-primary" id="erp-co-new">+ Нова заявка</button>
      ${typeof erpPlanningView === "function" ? '<button class="btn btn-small" id="erp-co-planning" style="margin-left:auto" title="Подреждане на заявките по седмици — отваря раздела 🗓 Планиране">🗓 Планиране</button>' : ""}
      ${typeof erpCutlistOpen === "function" ? '<button class="btn btn-small" id="erp-co-cutlist" title="Разкроят на Григор: избираш заявки → списък за рязане на тръби за Бинков (вид, размер, бройка — от рецептите × бройките)">🪚 Подготовка за производство</button>' : ""}
      ${typeof erpMechTab === "function" ? '<button class="btn btn-small" id="erp-co-mech" title="Механизмите: какво да се пуска от Прозорец, Планка за колело, Винкел Италия, Винкел потапящ и спирачките + поръчаните механизми по заявки">⚙ Механизми</button>' : ""}
      <button class="btn btn-small" id="erp-co-repeat" ${typeof erpMechTab === "function" ? "" : 'style="margin-left:auto" '}title="Едни и същи (или подобни) продукти, поръчани в няколко различни заявки — от един и същ клиент или от различни">🔁 Повтарящи се продукти</button>
    </div>
    ${stockHtml}
    <table class="report-table erp-table" id="co-orders-table">
      <thead><tr><th>Наш №</th><th>Клиентски №</th><th>Клиент</th><th>Дата</th><th>Срок</th><th class="num">Продукти</th><th class="num sell-cell" title="Стойността на НЕдоставеното; отдолу с дребен шрифт е цялата заявка">Остава</th><th>Статус</th><th title="В кой седмичен план за експедиция е включена заявката">План</th><th>Файл</th><th></th></tr></thead>
      <tbody>
        ${erpCOListHtml(rows) ||
          `<tr><td colspan="11" class="report-empty">Още няма заявки. Натисни „+ Нова заявка".</td></tr>`}
      </tbody>
    </table>`;

  document.getElementById("erp-co-new").addEventListener("click", erpNewCO);
  // „Заявката" за склад: клик → прозорец с всички текущи производства за склад.
  const stOpen = document.getElementById("co-stock-open");
  if (stOpen) stOpen.addEventListener("click", () => erpCOStockDialog(stockGroups));
  const aiBtn = document.getElementById("erp-co-ai");
  if (aiBtn) aiBtn.addEventListener("click", erpAIStart);
  const sortSel = document.getElementById("erp-co-sort");
  if (sortSel) sortSel.addEventListener("change", async e => {
    erpCOSort = e.target.value;
    erpCOSortRemember();
    if (erpCOSort === "plan") { try { if (typeof plnEnsureDraft === "function") await plnEnsureDraft(); } catch (err) {} }
    erpRenderCustomerOrders();   // целият екран — бутонът „🚚 По плана" да свети вярно
  });
  const byPlan = document.getElementById("erp-co-byplan");
  if (byPlan) byPlan.addEventListener("click", async () => {
    erpCOSort = erpCOSort === "plan" ? "deadline" : "plan";
    erpCOSortRemember();
    if (erpCOSort === "plan") { try { if (typeof plnEnsureDraft === "function") await plnEnsureDraft(); } catch (err) {} }
    erpRenderCustomerOrders();
  });
  const fStatus = document.getElementById("erp-co-fstatus");
  if (fStatus) fStatus.addEventListener("change", e => { erpCOStatusFilter = e.target.value; erpCORefreshTable(); });
  const fClient = document.getElementById("erp-co-fclient");
  if (fClient) fClient.addEventListener("change", e => { erpCOClientFilter = e.target.value; erpCORefreshTable(); });
  const inboxBtn = document.getElementById("erp-co-inbox");
  if (inboxBtn) { inboxBtn.addEventListener("click", () => erpOrdersInbox()); if (typeof inboxBadge === "function") inboxBadge(inboxBtn); }
  const calBtn = document.getElementById("erp-co-cal");
  if (calBtn) calBtn.addEventListener("click", () => erpCOCalendarView(erpView(), () => erpRenderCustomerOrders()));
  const repBtn = document.getElementById("erp-co-repeat");
  if (repBtn) repBtn.addEventListener("click", () => erpCORepeatView(erpView(), () => erpRenderCustomerOrders()));
  const mechBtn = document.getElementById("erp-co-mech");
  if (mechBtn) mechBtn.addEventListener("click", () => erpMechTab(false, () => erpRenderCustomerOrders()));
  const plnBtn = document.getElementById("erp-co-planning");
  // Планирането е вече СОБСТВЕН раздел (Данко, 17.12.2026) — бутонът тук
  // само превключва към него (с опресняване, за да хване новите заявки).
  if (plnBtn) plnBtn.addEventListener("click", () => erpSetTab("planning", true));
  // „⚙ Механизми" (и Прозорец/Планка/Винкелите) живее в parts-report.js
  // (erpMechTab) — отваря се от бутона „⚙ Механизми" в тулбара тук.
  const cutBtn = document.getElementById("erp-co-cutlist");
  if (cutBtn) cutBtn.addEventListener("click", () => erpCutlistOpen());
  const quickBtn = document.getElementById("erp-co-quick");
  if (quickBtn) quickBtn.addEventListener("click", () => erpNewCO(true));   // същата форма, белязана като нестандартна
  const quickCatBtn = document.getElementById("erp-co-quick-cat");
  if (quickCatBtn) quickCatBtn.addEventListener("click", () => erpQuickHome());
  const clearF = document.getElementById("erp-co-clearf");
  if (clearF) clearF.addEventListener("click", () => { erpCOStatusFilter = ""; erpCOClientFilter = ""; erpCORefreshTable(); });
  const hideDoneEl = document.getElementById("erp-co-hidedone");
  if (hideDoneEl) hideDoneEl.addEventListener("change", e => { erpCOHideDone = e.target.checked; erpCORefreshTable(); });
  uiSearchEnter(document.getElementById("erp-co-q"), val => {
    erpCOQuery = val;
    const tb = v.querySelector("#co-orders-table tbody");
    if (!tb) { erpRenderCustomerOrders(); return; }
    erpCORefreshTable();
  });
  v.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); erpOpenCO(b.dataset.open); }));
  erpCOWireOprep(v);   // БЕЗ това бутонът „⚙ Работен доклад" е мъртъв при пресен таб (случая AGI 251)
  erpCOWireTruck(v);
  erpCOWirePack(v);
  erpCOWireQR(v);
  v.querySelectorAll("tr[data-id]").forEach(tr => tr.addEventListener("click", ev => { if (ev.target.closest("a")) return; if (erpCOSort === "plan") { erpCOPlanRowToggle(tr); return; } erpOpenCO(tr.dataset.id); }));
  v.querySelectorAll("[data-folder]").forEach(tr => tr.addEventListener("click", () => {
    const c = tr.dataset.folder;
    if (erpCOOpenClients.has(c)) erpCOOpenClients.delete(c); else erpCOOpenClients.add(c);
    erpCORefreshTable();
  }));
  // 🗓 Планирането се чете фоново — клетките „План" се допълват след това.
  if (typeof plnEnsureDraft === "function") {
    (async () => {
      try { await plnEnsureDraft(); } catch (e) {}
      erpCOPlanFill();
    })();
  }
}

/* ---------- 📚 Архив (изпълнени заявки) ----------
   Тук отиват приключените заявки (продажбата им е осчетоводена). Всяка е
   свързана със своята продажба — която в бъдеще ще стане фактура (счетоводен
   модул). Така заявката и продажбата се пазят на едно място. */
let erpArchiveQuery = "";
async function erpRenderArchive() {
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Зареждане…</p>`;
  try { await erpLoadCustomerOrders(); }
  catch (e) { v.innerHTML = `<div class="erp-error"><h3>Не мога да заредя архива</h3><p>${escapeHtml(e.message || String(e))}</p></div>`; return; }
  const prod = (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.production);   // без цени/продажби за производство
  let sales = [];
  if (!prod) { try { if (typeof erpLoadSales === "function") await erpLoadSales(); sales = (typeof erpSales !== "undefined" && erpSales) ? erpSales : []; } catch (e) {} }
  const saleByOrder = {};
  sales.forEach(s => { if (s && s.fromOrderId) (saleByOrder[String(s.fromOrderId)] = saleByOrder[String(s.fromOrderId)] || []).push(s); });

  const val = o => (o.lines || []).reduce((s, l) => s + (erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0), 0);

  v.innerHTML = `
    <div class="erp-toolbar">
      <span class="erp-count" id="erp-arch-count"></span>
      <input type="search" id="erp-arch-q" placeholder="🔎 търси № / клиент… (Enter)" value="${escapeAttr(erpArchiveQuery)}" style="min-width:210px" autocomplete="off" />
    </div>
    <p class="hint">Тук отиват заявките, чиято продажба е осчетоводена. Продажбите се пазят и ще станат фактури, когато свържем счетоводния модул.</p>
    <table class="report-table erp-table">
      <thead><tr><th>Наш №</th><th>Клиентски №</th><th>Клиент</th><th>Приключена</th><th class="num">Продукти</th>${prod ? "" : `<th class="num sell-cell">Стойност</th><th>Продажба</th>`}<th></th></tr></thead>
      <tbody id="erp-arch-tbody"></tbody>
    </table>`;

  // Търсенето филтрира В ПАМЕТТА (обновява само тялото) — без нова заявка към базата.
  const fill = () => {
    const tb = document.getElementById("erp-arch-tbody"); if (!tb) return;
    const q = (erpArchiveQuery || "").toLowerCase().trim();
    let done = (erpCOList || []).filter(o => (o.status || "") === "завършена");
    if (q) done = done.filter(o => `${o.ourNo || ""} ${o.clientNo || ""} ${o.clientName || ""}`.toLowerCase().includes(q));
    done.sort((a, b) => String(b.closedAt || b.date || "").localeCompare(String(a.closedAt || a.date || "")));
    const cnt = document.getElementById("erp-arch-count"); if (cnt) cnt.textContent = `📚 Архив — ${done.length} изпълнени заявки`;
    tb.innerHTML = done.map(o => {
      const ss = saleByOrder[String(o.id)] || [];
      const saleCell = ss.length ? ss.map(s => `<button class="btn btn-small erp-arch-sale" data-sale="${s.id}" title="Отвори продажбата">🧾 №${escapeHtml(s.saleNo || "")}${s.posted ? " ✓" : ""}</button>`).join(" ") : `<span class="erp-muted">няма</span>`;
      return `<tr class="erp-clickable" data-id="${o.id}">
        <td data-label="Наш №"><b>${escapeHtml(o.ourNo || "—")}</b></td>
        <td data-label="Клиентски №">${escapeHtml(o.clientNo || "—")}</td>
        <td data-label="Клиент">${escapeHtml(o.clientName || "")}</td>
        <td data-label="Приключена">${erpDMY((o.closedAt || "").slice(0, 10) || o.date)}</td>
        <td class="num" data-label="Продукти">${(o.lines || []).length}</td>
        ${prod ? "" : `<td class="num sell-cell" data-label="Стойност">${erpEur(val(o))}</td><td data-label="Продажба">${saleCell}</td>`}
        <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-open="${o.id}">Отвори →</button></td>
      </tr>`;
    }).join("") || `<tr><td colspan="${prod ? 6 : 8}" class="report-empty">Още няма изпълнени заявки. Появяват се тук, щом осчетоводиш продажбата им.</td></tr>`;
    tb.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); erpOpenCO(b.dataset.open); }));
    tb.querySelectorAll(".erp-arch-sale").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); if (typeof erpOpenSale === "function") erpOpenSale(b.dataset.sale); }));
    tb.querySelectorAll("tr[data-id]").forEach(tr => tr.addEventListener("click", () => erpOpenCO(tr.dataset.id)));
  };
  uiSearchEnter(document.getElementById("erp-arch-q"), val => { erpArchiveQuery = val; fill(); });
  fill();
}

/* СРОКЪТ ПО ПОДРАЗБИРАНЕ (Данко, 17.12.2026): на която и дата да дойде
   поръчката — 14 РАБОТНИ дни (пон–пет) за производство. */
function erpCOPlus14Workdays(fromDate) {
  const d = fromDate ? new Date(fromDate) : new Date();
  let left = 14;
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) left--; }
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/* ЗАДЪЛЖИТЕЛНИ СРОК И ДЕСТИНАЦИЯ (Данко, 17.12.2026): връща списък с
   липсите — празен значи всичко е попълнено. */
function erpCOMissingRequired(o) {
  const out = [];
  if (!String((o || {}).deadline || "").trim()) out.push("СРОК за производство (правилото: датата на идване + 14 работни дни)");
  if (!String((((o || {}).consignee) || {}).city || "").trim()) out.push("ДЕСТИНАЦИЯ — градът на получателя (CONSIGNEE)");
  return out;
}
function erpNewCO(nonstd) {
  const today = new Date().toISOString().slice(0, 10);
  erpRenderCOForm({ ourNo: erpNextOrderNo(), clientNo: "", clientName: "", clientId: null, date: today, deadline: erpCOPlus14Workdays(), note: "", status: "нова", lines: [], nonstd: nonstd === true });
}
// Нестандартна поръчка: белязана при създаването или с поне едно бързо изделие.
function erpCOIsNonstd(o) {
  if (o && o.nonstd) return true;
  return !!(o && (o.lines || []).some(l => l.productId && typeof erpQuickIs === "function" && erpQuickIs(l.productId)));
}
// Оранжевата лента, която прави нестандартните безпогрешно различими.
function erpCONonstdBanner(extra) {
  return `<div style="background:#f59e0b;color:#1f2937;font-weight:700;padding:8px 14px;border-radius:8px;margin:0 0 8px;display:flex;align-items:center;gap:10px">📦 НЕСТАНДАРТНА ПОРЪЧКА <span style="font-weight:400;font-size:12px">изделия по клиентски код (бързи изделия)</span>${extra || ""}</div>`;
}
function erpOpenCO(id) {
  // Сравнение по СТРИНГ: id-то идва ту като текст (dataset), ту като число —
  // строгото === пропускаше тихо (бъгът „Отвори не отваря" от телефона, 31.10).
  const o = (erpCOList || []).find(x => String(x.id) === String(id));
  if (o) erpRenderCOForm(JSON.parse(JSON.stringify(o)));
}

/* ---------- Получателят (Consignee): предложения от събраното ----------
   Фактурите (вкл. данните за ЧМР) и старите заявки на клиента вече пазят
   получателите му — при избор на клиент формата предлага познатите адреси
   (по Данко, 28.10). Най-скорошният е пръв; брои се колко пъти е ползван. */
function erpCOConsKey(cs) { return [cs.name, cs.street, cs.city, cs.country].map(x => String(x || "").trim().toLowerCase()).join("¦"); }
async function erpCOConsCandidates(clientName) {
  const nrm = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const cl = nrm(clientName);
  if (!cl) return [];
  try { if ((typeof erpInvoices === "undefined" || !erpInvoices) && typeof erpLoadInvoices === "function") await erpLoadInvoices(); } catch (e) {}
  const found = new Map();   // key -> { cs, count, last, src }
  const add = (cs, date, src) => {
    if (!cs || !(cs.name || cs.street || cs.city)) return;
    const k = erpCOConsKey(cs);
    let r = found.get(k);
    if (!r) { r = { cs: { ...cs }, count: 0, last: "", src }; found.set(k, r); }
    r.count++;
    // Само ISO дати влизат в класацията — крив стринг (напр. от AI-разчетена
    // заявка) иначе „печели" най-скорошното място и влиза в HTML-а.
    const d = /^\d{4}-\d{2}-\d{2}/.test(String(date || "")) ? String(date).slice(0, 10) : "";
    if (d > r.last) { r.last = d; r.src = src; }
  };
  ((typeof erpInvoices !== "undefined" && erpInvoices) || []).forEach(x => {
    if (nrm(x.client && x.client.name) !== cl) return;
    add(x.consignee, x.issueDate, "фактура");
  });
  (erpCOList || []).forEach(x => {
    if (nrm(x.clientName) !== cl) return;
    add(x.consignee, x.date, "заявка");
  });
  return [...found.values()].sort((a, b) => b.last.localeCompare(a.last) || b.count - a.count).slice(0, 6);
}
// Рисува чиповете с предложения и — САМО при НОВА заявка с изцяло празен,
// непипан получател — попълва най-скорошния автоматично, с ясна бележка.
// Стара заявка никога не се попълва сама (иначе „Запази" би записал
// получател, който никой не е въвеждал).
const ERP_CO_CS_TOUCHED = new WeakSet();   // пипнато на ръка → никакво авто
const ERP_CO_CS_AUTO = new WeakMap();      // какво Е авто-попълнено → сменяемо при друг клиент
let ERP_CO_CS_REQ = 0;
async function erpCOConsSugg(o) {
  const box = document.getElementById("co-cs-sugg");
  // Лентата е вързана за КОНКРЕТНАТА заявка (box.__o се слага при рендера):
  // закъснял таймер/заявка от предишна форма не бива да пише в чуждата.
  if (!box || box.__o !== o) return;
  const myReq = (box.dataset.req = String(++ERP_CO_CS_REQ));
  const list = await erpCOConsCandidates(o.clientName);
  // След await: все още ли ТОЗИ box е на екрана и моя ли е заявката?
  if (document.getElementById("co-cs-sugg") !== box || box.dataset.req !== myReq) return;
  const fill = cs => {
    o.consignee = { name: cs.name || "", street: cs.street || "", city: cs.city || "", country: cs.country || "", vat: cs.vat || "", person: cs.person || "" };
    ["name", "street", "city", "country", "vat", "person"].forEach(f => {
      const el = document.getElementById("co-cs-" + f); if (el) el.value = o.consignee[f] || "";
    });
  };
  const setCs = cs => {   // от чип / изчисти: съзнателен избор — спира авто-то
    ERP_CO_CS_TOUCHED.add(o); ERP_CO_CS_AUTO.delete(o);
    fill(cs);
  };
  const empty = !["name", "street", "city", "country", "vat", "person"].some(f => String((o.consignee || {})[f] || "").trim());
  // „Още е авто": стойностите са точно каквито ги попълнихме сами → при смяна
  // на клиента се подменят с неговия получател (или се чистят), без да лепнат.
  const stillAuto = ERP_CO_CS_AUTO.has(o) && ERP_CO_CS_AUTO.get(o) === erpCOConsKey(o.consignee || {});
  // Авто се пълни НОВА празна заявка; а вече авто-попълненото (stillAuto) се
  // подменя при смяна на клиента и СЛЕД първото „Запази" (o.id се появява,
  // но стойностите доказуемо са си наши, не човешки).
  const canAuto = !o.posted && !ERP_CO_CS_TOUCHED.has(o) && ((empty && !o.id) || stillAuto);
  let auto = "";
  if (canAuto && list.length) {
    fill(list[0].cs);
    ERP_CO_CS_AUTO.set(o, erpCOConsKey(o.consignee));
    auto = `<span class="co-cs-auto">⚡ Попълнено от последната ${escapeHtml(list[0].src)}${list[0].last ? ` (${escapeHtml(erpDMY(list[0].last))})` : ""} — смени от предложенията или коригирай полетата.</span>`;
  } else if (canAuto && !empty && !list.length) {
    fill({}); ERP_CO_CS_AUTO.delete(o);   // новият клиент няма познати получатели
  }
  box.innerHTML = list.length ? `
    <span class="erp-muted" style="font-size:12px">📍 Познати получатели на клиента:</span>
    ${list.map((r, i) => `<button type="button" class="co-cs-chip" data-ci="${i}" title="${escapeAttr([r.cs.name, r.cs.street, r.cs.city, r.cs.country, r.cs.vat, r.cs.person].filter(Boolean).join("\n") + `\n(${r.count}× · последно ${erpDMY(r.last)} · от ${r.src})`)}">${escapeHtml([r.cs.name, r.cs.city].filter(Boolean).join(" · ") || r.cs.street || "—")}${r.count > 1 ? ` <small>×${r.count}</small>` : ""}</button>`).join("")}
    <button type="button" class="co-cs-chip co-cs-clear" title="Изчиства получателя — празно = самият купувач">✕ изчисти</button>
    ${auto}` : "";
  box.querySelectorAll(".co-cs-chip[data-ci]").forEach(b => b.addEventListener("click", () => setCs(list[Number(b.dataset.ci)].cs)));
  const clr = box.querySelector(".co-cs-clear");
  if (clr) clr.addEventListener("click", () => setCs({}));
}

/* ---------- Форма / детайл ---------- */
async function erpRenderCOForm(o) {
  const myEpoch = ++ERP_CO_EPOCH;   // формата бие течащ рендер на списъка
  const v = erpView();
  const clients = await erpLoadClients();
  if (!o.posted && (o.clientId || o.clientName)) erpCOFillPrices(o);   // авто-цени при отваряне
  const canDelete = (typeof isOwnerAdmin === "function") && isOwnerAdmin() && o.id;
  try { if (typeof quickLoad === "function") await quickLoad(); } catch (e) {}   // за знака „нестандартна"
  const nonstd = erpCOIsNonstd(o);
  if (myEpoch !== ERP_CO_EPOCH) return;   // по-нов екран пое раздела, докато зареждахме
  v.innerHTML = `
    ${nonstd ? erpCONonstdBanner() : ""}
    <div class="erp-toolbar"${nonstd ? ' style="border-left:4px solid #f59e0b;padding-left:8px"' : ""}>
      <button class="btn btn-small" id="co-back">← Назад към заявките</button>
      <span class="spacer"></span>
      <button class="btn btn-small" id="co-qr" title="QR етикети за палетите — по един на детайл от пуснатото производство; сканират се с телефон за отчитане по цеховете">🏷 QR етикети</button>
      <button class="btn btn-small" id="co-print">🖨 Печат</button>
      <button class="btn btn-small" id="co-draw" title="Принтира ВСИЧКИ чертежи на изделията по заявката — на всеки чертеж пише номера на заявката и колко броя са поръчани">📐 Чертежи</button>
      ${canDelete ? '<button class="btn btn-small btn-danger" id="co-del">🗑 Изтрий заявката</button>' : ""}
      <button class="btn btn-small btn-primary" id="co-save">💾 Запази</button>
    </div>
    <div class="erp-co-form">
      <div class="erp-co-grid">
        <label>Наш № <input type="text" id="co-ourno" value="${escapeAttr(o.ourNo || "")}" /></label>
        <label>Клиентски № (референция) <input type="text" id="co-clientno" value="${escapeAttr(o.clientNo || "")}" placeholder="номер на заявката от клиента" /></label>
        <label>Клиент
          <input type="text" id="co-client" list="co-clients" value="${escapeAttr(o.clientName || "")}" placeholder="избери или въведи" />
          <span class="co-client-row" style="margin-top:4px">
            <button type="button" class="btn btn-small" id="co-add-client" title="Добави нов клиент в директорията">+ Нов клиент</button>
            <button type="button" class="btn btn-small btn-primary" id="co-whatorders" style="${(o.clientName || "").trim() ? "" : "display:none"}" title="Продуктите, които клиентът е поръчвал досега (от ценовата листа и историята): цена, колко често, типична бройка — клик добавя продукта направо в заявката">🛒 Какво поръчва клиентът</button>
          </span>
          <datalist id="co-clients">${clients.map(c => `<option value="${escapeAttr(c.company || "")}"></option>`).join("")}</datalist></label>
        <label>Дата <input type="date" id="co-date" value="${escapeAttr(o.date || "")}" /></label>
        <label>Срок <input type="date" id="co-deadline" value="${escapeAttr(o.deadline || "")}" /></label>
        <label>Статус
          <select id="co-status">
            ${["нова", "в производство", "готова за продажба", "частично завършена", "завършена"].map(s => `<option ${s === (o.status || "нова") ? "selected" : ""}>${s}</option>`).join("")}
          </select>
          <span class="co-plan-line" id="co-plan-line">${o.id ? erpCOPlanLine(o) : ""}</span>
          ${o.clientName ? `<button type="button" class="btn btn-small co-cli-info" id="co-cli-info" title="Специфики на клиента: чести грешки, палети, етикети, транспорт">🧭 Специфики на клиента</button>` : ""}
          <span class="co-docs-line" id="co-docs-line">${o.id ? erpCODocsLine(o) : ""}</span>
          ${(function () { const p = erpCOPct(o); return p.del > 0 ? `<span class="co-pct-info" title="по доставените бройки от редовете">✔ доставени ${erpNum(p.del)} от ${erpNum(p.tot)} бр. — <b>${p.pct}%</b></span><div class="co-progress"><div class="co-progress-fill" style="width:${p.pct}%"></div></div>` : ""; })()}</label>
      </div>
      <label class="erp-co-note">Забележка <textarea id="co-note" rows="3" placeholder="специфични изисквания, договорки…">${escapeHtml(o.note || "")}</textarea></label>

      <h4 class="erp-group-head">🚚 Получател на стоката (CONSIGNEE)</h4>
      <p class="hint" style="margin:0 0 6px">Къде ще се разтоварва ТАЗИ заявка — един клиент често има 2–3 разтоварни адреса. Празно = самият купувач. Получателят върви по веригата: заявка → продажба → фактура (и ЧМР-то взема адреса оттук).</p>
      <div class="co-cs-sugg" id="co-cs-sugg"></div>
      <div class="erp-co-grid">
        <label>Име <input type="text" id="co-cs-name" value="${escapeAttr((o.consignee || {}).name || "")}" placeholder="празно = купувача" /></label>
        <label>Адрес <input type="text" id="co-cs-street" value="${escapeAttr((o.consignee || {}).street || "")}" /></label>
        <label>Град <input type="text" id="co-cs-city" value="${escapeAttr((o.consignee || {}).city || "")}" /></label>
        <label>Държава <input type="text" id="co-cs-country" value="${escapeAttr((o.consignee || {}).country || "")}" /></label>
        <label>ДДС № <input type="text" id="co-cs-vat" value="${escapeAttr((o.consignee || {}).vat || "")}" /></label>
        <label>Лице за контакт <input type="text" id="co-cs-person" value="${escapeAttr((o.consignee || {}).person || "")}" /></label>
      </div>

      <h4 class="erp-group-head">📎 Файл на заявката</h4>
      <div class="erp-co-files">
        <div id="co-files-list">${erpCOFilesHtml(o)}</div>
        <label class="btn btn-small co-attach-btn">⬆ Прикачи файл<input type="file" id="co-file-input" multiple hidden /></label>
        <span class="erp-muted" id="co-file-status"></span>
      </div>

      <h4 class="erp-group-head">Продукти в заявката</h4>
      <table class="report-table erp-table" id="co-lines">
        <thead><tr><th>Код</th><th>Продукт</th><th class="num">Бройка</th><th class="num sell-cell">Прод. цена (€)</th><th class="num sell-cell">Сума</th><th></th></tr></thead>
        <tbody>${erpCOLinesHtml(o)}</tbody>
      </table>
      <div class="erp-co-linebar"><button class="btn btn-small" id="co-add-prod">+ Добави продукт</button>${(typeof quickAllowed === "function" && quickAllowed()) ? '<button class="btn btn-small btn-primary" id="co-add-quick" title="Нестандартно изделие по клиентски код — създава се с мини-рецепта и веднага влиза като ред в заявката">⚡ + Ново бързо изделие</button>' : ""}${((!o.id || nonstd) && typeof erpQuickTemplateXls === "function" && typeof quickAllowed === "function" && quickAllowed()) ? '<button type="button" class="btn btn-small" id="co-tpl-dl" title="Сваля Excel шаблон: ред за всяко нестандартно изделие (код, име, бройка, цена, маршрут, материали). Попълваш и го качваш с „⬆ Импорт шаблон".">⤓ Шаблон (Excel)</button><label class="btn btn-small" title="Качи ПОПЪЛНЕНИЯ шаблон — създава изделията с мини-рецептите и отваря заявка с всички редове">⬆ Импорт шаблон<input type="file" id="co-tpl-up" accept=".xlsx,.xls" hidden /></label>' : ""}${(!o.id && typeof erpAIStart === "function") ? '<button class="btn btn-small" id="co-ai-read" title="Качи файла на клиента (PDF/снимка/Excel) — Claude чете редовете, ти ги потвърждаваш и заявката се създава. Несъществуващите кодове се създават с „⚡ Ново".">🤖 Разчети заявка (AI)</button>' : ""}<span class="spacer"></span><span class="erp-count sell-cell" id="co-total"></span></div>

      <div class="erp-co-actions">
        ${typeof erpOrderProcess === "function" ? '<button class="btn btn-small btn-primary" id="co-process" title="Работен доклад А–Ж: изделия срещу склада, материали и недостиг, за купуване, разкрой (+етикети и чертежи), палетен опис и пакинг лист — редактира се, пази се в заявката и се печата/сваля като PDF с името на клиента и номера">⚙ Обработи заявката</button>' : ""}
        <button class="btn btn-small" id="co-materials">🧮 Разбивка на материалите</button>
        <button class="btn btn-small" id="co-test" title="Провери маршрута — дали рецептите ще вървят правилно, преди да пуснеш">🧪 Тест рецепта</button>
        <button class="btn btn-small" id="co-sim" title="Паралелна реалност — прекарва заявката през цеховете с текущите наличности и показва докъде стига и къде спира">🔬 Симулирай производството</button>
        <button class="btn btn-small" id="co-matsubs" title="Смени материал САМО за тази поръчка (напр. Щрипс → Шина). Рецептата не се пипа; изписването тегли заместителя.">🔁 Смени материал${o.matSubs && Object.keys(o.matSubs).length ? ` (${Object.keys(o.matSubs).length})` : ""}</button>
        ${(typeof produceAllowed !== "function" || produceAllowed()) ? `<button class="btn btn-small btn-primary" id="co-produce">🏭 Пусни в производство</button>` : ""}
        <button class="btn btn-small" id="co-nitplan" title="Праща продуктите на заявката като приоритети в „План за седмицата" на Занитване">🗓 В плана на Занитване</button>
        ${o.production ? '<button class="btn btn-small" id="co-live-status" title="Жив статус — докъде е стигнало, къде е спряло и какво чака">📊 Статус на поръчката</button>' : ""}
        ${o.production ? '<button class="btn btn-small btn-danger" id="co-withdraw">⬅ Изтегли от производство</button>' : ""}
        <button class="btn btn-small" id="co-email" title="Отваря готово писмо до клиента, че поръчката е готова">✉ Съобщи на клиента (готова)</button>
        <button class="btn btn-small" id="co-sale">🧾 Създай продажба</button>
        ${o.id && typeof pmOpen === "function" ? `<button class="btn btn-small" id="co-palman" title="Ръчен палетен опис: пишеш код и бройка, името и килограмите излизат сами (и се пренаписват на ръка). Пази се на заявката; печата бланката с „ПАЛЕТ № 1, 2, 3…“.">📋 Палетен опис${o.palletManual && (o.palletManual.pallets || []).some(p => (p.rows || []).length) ? " ✓" : ""}</button>` : ""}
      </div>

      <h4 class="erp-group-head">Придружаващи документи</h4>
      <div class="erp-co-actions doc-src doc-src-pack">
        <span class="doc-src-lbl">📦 От ОПАКОВКИ:</span>
        <button class="btn btn-small" id="co-doc-goods">📦 Стокова разписка</button>
        <button class="btn btn-small" id="co-doc-packing">📦 Packing List</button>
        <button class="btn btn-small" id="co-doc-pallets">🧱 Палет опис</button>
      </div>
      <div class="erp-co-actions">
        ${typeof erpMailTransportInquiry === "function" ? '<button class="btn btn-small" id="co-mail-transport" title="Запитване за транспорт до транспортните фирми — маршрут/палети/тегло се попълват от заявката, а запитването се помни в Логистика, вързано към ТАЗИ поръчка">🚚 Запитване за транспорт</button>' : ""}
        <button class="btn btn-small" id="co-edit-transport">✎ Транспорт</button>
        <button class="btn btn-small" id="co-edit-pallets">✎ Палети (${(o.pallets || []).length})</button>
        <span class="erp-muted" id="co-logi-line" style="font-size:12px;align-self:center"></span>
      </div>
      <p class="hint">Зелените документи се пълнят от <b>Опаковки</b> (кашони, тегла и палетния план на ТАЗИ заявка). ЧМР, Description of goods и декларациите се правят от <b>фактурата</b> — виж синята група там.</p>
      <div id="co-extra"></div>
    </div>`;

  const bind = (id, key) => { const el = document.getElementById(id); el.addEventListener("input", () => { o[key] = el.value; }); };
  bind("co-ourno", "ourNo"); bind("co-clientno", "clientNo"); bind("co-date", "date");
  bind("co-deadline", "deadline"); bind("co-note", "note");
  // 🚚 Получателят (Consignee) на тази заявка — върви към продажбата и фактурата.
  ["name", "street", "city", "country", "vat", "person"].forEach(f => {
    const el = document.getElementById("co-cs-" + f);
    if (el) el.addEventListener("input", () => {
      o.consignee = o.consignee || {}; o.consignee[f] = el.value;
      ERP_CO_CS_TOUCHED.add(o);   // ръчно пипнато → авто-попълването спира
    });
  });
  let csSuggT = null;
  const woBtn = document.getElementById("co-whatorders");
  if (woBtn) woBtn.addEventListener("click", () => erpCOWhatOrders(o));
  document.getElementById("co-client").addEventListener("input", () => {
    if (woBtn) woBtn.style.display = (document.getElementById("co-client").value || "").trim() ? "" : "none";
  });
  document.getElementById("co-client").addEventListener("input", e => {
    o.clientName = e.target.value;
    const m = clients.find(c => (c.company || "") === e.target.value);
    o.clientId = m ? m.id : null;
    if (m && erpCOFillPrices(o)) erpCORefreshLines(o);   // авто-цени за клиента
    // 🚚 Предложенията за получател се опресняват, щом името съвпадне с клиент
    // (или спреш да пишеш) — фактурите се зареждат веднъж и после е мигновено.
    clearTimeout(csSuggT);
    csSuggT = setTimeout(() => { erpCOConsSugg(o); }, m ? 0 : 500);
  });
  const csBox = document.getElementById("co-cs-sugg");
  if (csBox) csBox.__o = o;   // лентата е на ТАЗИ заявка — чужди закъснели викания се игнорират
  erpCOConsSugg(o);           // и при отваряне на формата
  // 📄 Чертежите на изделията се дотеглят отзад (една заявка за всички
  // редове); бутон без чертеж леко избледнява. Бутон С чертеж получава
  // dp-file: посочваш го с мишката → миниатюра в прозорчето на DrawPreview,
  // без да се отваря нищо (Данко, 19.12.2026). Кешът на DrawPreview се
  // зарежда с вече дотеглените файлове — така прегледът работи и за
  // нестандартните изделия (quick_items), чиито файлове не са в products.
  erpCODrawingsEnsure(o).then(() => {
    document.querySelectorAll("#co-lines .co-draw").forEach(b => {
      const l = o.lines[Number(b.dataset.i)];
      if (!l) return;
      const pid = Number(l.productId);
      const list = ERP_CO_DRAW[pid] || [];
      const none = !list.length;
      b.classList.toggle("co-draw-none", none);
      b.title = none ? "Изделието няма качен чертеж" : "Посочи за преглед на чертежа — клик го отваря (на телефона направо в браузъра)";
      if (!none && window.DrawPreview) {
        if (!DrawPreview.cache[pid]) DrawPreview.cache[pid] = list.map(f => ({ url: f.url, name: f.name || "", type: f.type || "" }));
        b.classList.add("dp-file");
        b.dataset.pid = String(pid);
        b.dataset.code = l.code || "";
        b.dataset.name = l.name || "";
      }
    });
  });
  document.getElementById("co-status").addEventListener("change", e => { o.status = e.target.value; });
  const cliInfo = document.getElementById("co-cli-info");
  if (cliInfo) cliInfo.addEventListener("click", () => { if (typeof cliQuickView === "function") cliQuickView(o.clientName); });
  // Редът „в плана" се допълва, щом 🗓 Планирането дойде фоново.
  if (o.id && typeof plnEnsureDraft === "function") {
    (async () => {
      try { await plnEnsureDraft(); } catch (e) {}
      const el = document.getElementById("co-plan-line");
      if (el) el.innerHTML = erpCOPlanLine(o);
    })();
  }
  // Продажбата/фактурата по заявката — също фоново (не бави отварянето).
  if (o.id && !(typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.production)) {
    (async () => {
      try { if (typeof erpLoadSales === "function" && (typeof erpSales === "undefined" || !erpSales)) await erpLoadSales(); } catch (e) {}
      try { if (typeof erpLoadInvoices === "function" && (typeof erpInvoices === "undefined" || !erpInvoices)) await erpLoadInvoices(); } catch (e) {}
      const el = document.getElementById("co-docs-line");
      if (!el) return;
      el.innerHTML = erpCODocsLine(o);
      erpCODocsWire(el, o);
    })();
    erpCODocsWire(document.getElementById("co-docs-line"), o);
  }
  const addClientBtn = document.getElementById("co-add-client");
  if (addClientBtn) addClientBtn.addEventListener("click", () => erpCOAddClient(o));

  document.getElementById("co-back").addEventListener("click", erpRenderCustomerOrders);
  document.getElementById("co-save").addEventListener("click", () => erpCOSaveClick(o));
  const printBtn = document.getElementById("co-print");
  if (printBtn) printBtn.addEventListener("click", () => erpPrintCO(o));
  const qrBtn = document.getElementById("co-qr");
  if (qrBtn) qrBtn.addEventListener("click", () => { if (typeof erpQRLabelsForOrder === "function") erpQRLabelsForOrder(o); else alert("QR модулът не е зареден — презареди (F5)."); });
  const delBtn = document.getElementById("co-del");
  if (delBtn) delBtn.addEventListener("click", () => erpCODelete(o));
  const fileInput = document.getElementById("co-file-input");
  if (fileInput) fileInput.addEventListener("change", e => erpCOAttachFiles(o, e.target.files));
  const filesList = document.getElementById("co-files-list");
  if (filesList) filesList.addEventListener("click", e => {
    const rm = e.target.closest("[data-cofrm]");
    if (rm) { e.preventDefault(); erpCORemoveFile(o, Number(rm.dataset.cofrm)); }
  });
  document.getElementById("co-add-prod").addEventListener("click", () => erpCOAddProduct(o));
  const tplDl = document.getElementById("co-tpl-dl");
  if (tplDl) tplDl.addEventListener("click", async () => { try { await erpEnsureLoaded(); } catch (e) {} erpQuickTemplateXls(); });
  const tplUp = document.getElementById("co-tpl-up");
  if (tplUp) tplUp.addEventListener("change", e => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    if ((o.lines || []).length && !confirm("Импортът създава ОТДЕЛНА заявка с редовете от файла.\nВъведеното дотук в тази форма няма да се запази. Продължавам ли?")) return;
    erpQuickImportXls(f);
  });
  const cai = document.getElementById("co-ai-read");
  if (cai) cai.addEventListener("click", () => {
    if ((o.lines || []).length && !confirm("Разчитането създава ОТДЕЛНА нова заявка от файла на клиента.\nВъведените дотук редове в тази форма няма да се запазят. Продължавам ли?")) return;
    erpAIStart();
  });
  const caq = document.getElementById("co-add-quick");
  if (caq) caq.addEventListener("click", () => erpQuickWizard({
    preset: { client: o.clientName || "", clientId: o.clientId || null },
    onDone: p => {
      const en = (typeof erpQuickEntry === "function" && erpQuickEntry(p.id)) || {};
      o.lines = o.lines || [];
      o.lines.push({ productId: p.id, code: p.code, name: p.name, ourName: p.name, qty: 1, unitPrice: en.price || "" });
      erpCORefreshLines(o);
    },
  }));
  document.getElementById("co-materials").addEventListener("click", () => erpCOMaterials(o));
  const prc = document.getElementById("co-process");
  if (prc) prc.addEventListener("click", () => erpOrderProcess(o).catch(e => alert("Работният доклад не се отвори: " + ((e && e.message) || e))));
  const coTest = document.getElementById("co-test");
  if (coTest) coTest.addEventListener("click", () => {
    const items = (o.lines || []).filter(l => l.productId).map(l => ({ productId: l.productId, qty: erpToNum(l.qty) || 1 }));
    if (!items.length) { alert("Добави поне един продукт от каталога, за да тестваш рецептата."); return; }
    if (typeof erpTestRecipeMulti === "function") erpTestRecipeMulti(items, true, o.ourNo ? ("заявка №" + o.ourNo) : "");
  });
  const coSim = document.getElementById("co-sim");
  if (coSim) coSim.addEventListener("click", () => {
    const items = (o.lines || []).filter(l => l.productId).map(l => ({ productId: l.productId, qty: erpToNum(l.qty) || 1 }));
    if (!items.length) { alert("Добави поне един продукт от каталога, за да симулираш."); return; }
    if (typeof erpSimulateProduction === "function") erpSimulateProduction(items, { title: o.ourNo ? ("заявка №" + o.ourNo) : "", stockTop: true });
  });
  const coProduceBtn = document.getElementById("co-produce");
  if (coProduceBtn) coProduceBtn.addEventListener("click", () => erpCOProduce(o));
  const coNitPlan = document.getElementById("co-nitplan");
  if (coNitPlan) coNitPlan.addEventListener("click", () => erpCOToNitPlan(o));
  const msBtn = document.getElementById("co-matsubs");
  if (msBtn) msBtn.addEventListener("click", () => erpCOMatSubsDialog(o));
  const stBtn = document.getElementById("co-live-status");
  if (stBtn) stBtn.addEventListener("click", () => {
    if (typeof erpOrderStatus === "function") erpOrderStatus(o.id, o.ourNo ? ("заявка №" + o.ourNo) : (o.clientName || ""), {
      productLines: (o.lines || []).filter(l => l.productId).map(l => ({ pid: l.productId, qty: erpToNum(l.qty) || 1 })),
      stockCover: (o.production && o.production.stockCover) || [],
    });
  });
  const wBtn = document.getElementById("co-withdraw");
  if (wBtn) wBtn.addEventListener("click", () => erpCOWithdraw(o));
  const emBtn = document.getElementById("co-email");
  if (emBtn) emBtn.addEventListener("click", () => {
    // Ново: автоматично изпращане през Brevo (готова / срок); старото Gmail compose е резерва.
    if (typeof erpMailOrderDialog === "function") erpMailOrderDialog(o);
    else if (typeof erpEmailOrderReady === "function") erpEmailOrderReady(o);
  });
  const drawBtn = document.getElementById("co-draw");
  if (drawBtn) drawBtn.addEventListener("click", () => {
    if (typeof erpOrderDrawingsPrint === "function") erpOrderDrawingsPrint(o);
    else alert("Модулът за печат на чертежи не е зареден.");
  });
  const palmanBtn = document.getElementById("co-palman");
  if (palmanBtn) palmanBtn.addEventListener("click", () => pmOpen(o));
  const saleBtn = document.getElementById("co-sale");
  if (saleBtn) saleBtn.addEventListener("click", () => {
    if (!(o.lines || []).length) { alert("Добави поне един продукт."); return; }
    if (typeof erpNewSaleFromOrder === "function") erpNewSaleFromOrder(o);
    else alert("Модул Продажби още не е зареден.");
  });
  // Придружаващи документи — ВИНАГИ от ОПАКОВКИ (Опаковъчната верига).
  const docObj = () => erpCODocAdapter(o);
  const packDoc = kind => { if (typeof erpPackPrintFor === "function") erpPackPrintFor(o, kind); else alert("Модул Опаковки не е зареден."); };
  const dg = document.getElementById("co-doc-goods");
  if (dg) dg.addEventListener("click", () => packDoc("goods"));
  const dp = document.getElementById("co-doc-packing");
  if (dp) dp.addEventListener("click", () => packDoc("packing"));
  const dl = document.getElementById("co-doc-pallets");
  if (dl) dl.addEventListener("click", () => packDoc("pallets"));
  const et = document.getElementById("co-edit-transport");
  if (et) et.addEventListener("click", () => { if (typeof erpInvTransportDialog === "function") erpInvTransportDialog(o, () => { erpSaveCO(o).catch(() => {}); }); });
  const mtr = document.getElementById("co-mail-transport");
  // Запитването минава през Логистиката: влиза в регистъра „Запитвания",
  // ВЪРЗАНО към тази поръчка — като дойде фактурата, товарът я хваща сам.
  if (mtr) mtr.addEventListener("click", () => {
    if (typeof logiInquiryForDoc === "function") {
      if (!o.id) { alert("Първо запази заявката (💾) — запитването се връзва към записана поръчка."); return; }
      logiInquiryForDoc(docObj(), { orderId: o.id, ourNo: o.ourNo || "", client: o.clientName || "" });
    } else erpMailTransportInquiry(docObj());
  });
  // Живият транспортен ред: запитвания/товари по тази поръчка от Логистиката.
  (async () => {
    try {
      if (typeof logiOrderLine !== "function" || !o.id) return;
      const html = await logiOrderLine(o.id);
      const el = document.getElementById("co-logi-line");
      if (el && html) el.innerHTML = html;
    } catch (e) {}
  })();
  const ep = document.getElementById("co-edit-pallets");
  if (ep) ep.addEventListener("click", () => { if (typeof erpInvPalletsDialog === "function") erpInvPalletsDialog(o, () => { erpSaveCO(o).catch(() => {}); erpRenderCOForm(o); }); });

  erpCOWireLines(o);
  if (o.production) erpCOTracking(o);
}

// Адаптер: представя заявката като „документен" обект за общите печатни функции
// от Фактуриране (стокова разписка / packing list / палет опис).
function erpCODocAdapter(o) {
  return {
    __ref: "заявка № " + (o.ourNo || "—") + (o.clientNo ? " / клиентски № " + o.clientNo : ""),
    issueDate: o.date || "", date: o.date || "",
    client: { name: o.clientName || "", eik: "", vat: "", city: "", street: "", country: "", person: "" },
    lines: (o.lines || []).map(l => ({ code: l.code, name: l.name, clientCode: l.clientCode, qty: l.qty, unit: l.unit || "бр.", productId: l.productId, materialId: l.materialId })),
    transport: o.transport || {}, pallets: o.pallets || [],
  };
}

function erpCOLinesHtml(o) {
  return (o.lines || []).map((l, i) => `
    <tr>
      <td data-label="Код">${escapeHtml(l.code || "")}${l.clientCode ? `<div class="erp-co-ccode" title="Код на клиента">клиент: ${escapeHtml(l.clientCode)}</div>` : ""}</td>
      <td data-label="Продукт">${escapeHtml(l.name || "")}${l.materialId ? ' <span class="erp-tag erp-tag-mat" title="Покупен материал за препродажба: не влиза в производство, изписва се от склад Материали при продажбата">🧱 материал</span>' : ""}${l.clientName && l.clientName !== l.name ? `<div class="erp-co-cname" title="Име при клиента">${escapeHtml(l.clientName)}</div>` : ""}${(function () {
        const del = Number(l.delivered) || 0; if (del <= 0) return "";
        const rem = Math.max(0, (erpToNum(l.qty) || 0) - del);
        return rem > 0
          ? `<div class="erp-co-deliv" title="Доставено при частично фактуриране">📦 доставени ${erpNum(del)} · остават <b>${erpNum(rem)}</b></div>`
          : `<div class="erp-co-deliv erp-co-deliv-full" title="Напълно доставено">✅ доставени ${erpNum(del)} (напълно)</div>`;
      })()}${l.productId ? `<div style="margin-top:3px"><button type="button" class="btn btn-small co-draw" data-i="${i}" title="Отваря чертежите на изделието — на телефона направо в браузъра">📄 Чертеж</button></div>` : ""}</td>
      <td class="num" data-label="Бройка"><input type="number" class="co-qty" data-i="${i}" min="0" step="any" value="${escapeAttr(String(l.qty || 1))}" style="width:70px" /></td>
      <td class="num sell-cell" data-label="Прод. цена"><input type="number" class="co-price" data-i="${i}" min="0" step="any" value="${escapeAttr(String(l.unitPrice || ""))}" style="width:90px" placeholder="0.00" /></td>
      <td class="num sell-cell" data-label="Сума">${erpEur((erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0))}</td>
      <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-rm="${i}">×</button></td>
    </tr>`).join("") || `<tr><td colspan="6" class="report-empty">Няма добавени продукти.</td></tr>`;
}
function erpCOWireLines(o) {
  const body = document.querySelector("#co-lines tbody");
  if (!body) return;
  body.querySelectorAll(".co-qty").forEach(inp => inp.addEventListener("input", () => { o.lines[Number(inp.dataset.i)].qty = erpToNum(inp.value); erpCOLineSums(o); }));
  body.querySelectorAll(".co-price").forEach(inp => inp.addEventListener("input", () => { o.lines[Number(inp.dataset.i)].unitPrice = erpToNum(inp.value); erpCOLineSums(o); }));
  body.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { o.lines.splice(Number(b.dataset.rm), 1); erpCORefreshLines(o); }));
  // 📄 Чертежите на реда: ако още не са теглени, дотеглят се при клика.
  body.querySelectorAll(".co-draw").forEach(b => {
    const l = o.lines[Number(b.dataset.i)];
    if (l && ERP_CO_DRAW[Number(l.productId)] !== undefined && !(ERP_CO_DRAW[Number(l.productId)] || []).length) {
      b.classList.add("co-draw-none"); b.title = "Изделието няма качен чертеж";
    }
    b.addEventListener("click", async () => {
      const ln = o.lines[Number(b.dataset.i)]; if (!ln) return;
      const old = b.textContent; b.disabled = true; b.textContent = "…";
      try { await erpCODrawingsEnsure(o); } finally { b.disabled = false; b.textContent = old; }
      erpCOOpenDrawings(ln);
    });
  });
  erpCOTotal(o);
}
function erpCOLineSums(o) {  // обновява сумите по редове + общата, без загуба на фокус
  const body = document.querySelector("#co-lines tbody"); if (!body) return;
  body.querySelectorAll("tr").forEach((tr, i) => {
    const l = (o.lines || [])[i]; if (!l) return;
    const sum = tr.querySelector('td[data-label="Сума"]');
    if (sum) sum.textContent = erpEur((erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0));
  });
  erpCOTotal(o);
}
function erpCOTotal(o) {
  const el = document.getElementById("co-total"); if (!el) return;
  const t = erpCOValue(o), left = erpCOValueLeft(o);
  el.textContent = Math.abs(t - left) < 0.005
    ? "Стойност на заявката: " + erpEur(t)
    : `Стойност на заявката: ${erpEur(t)} · остава за доставяне: ${erpEur(left)}`;
}
function erpCORefreshLines(o) {
  const body = document.querySelector("#co-lines tbody");
  if (body) { body.innerHTML = erpCOLinesHtml(o); erpCOWireLines(o); }
}

// Самообучение на цените: последната продажна цена за този клиент+продукт
// (от предишни заявки и продажби). Ползва се за авто-попълване „до второ нареждане".
function erpCOClientPrice(o, productId) {
  const byId = o && o.clientId;
  const name = ((o && o.clientName) || "").trim().toLowerCase();
  if (!byId && !name) return null;
  // 1) Изрична ценова листа за клиента (има превес над наученото).
  if (typeof erpPriceListEntry === "function") {
    const e = erpPriceListEntry(o.clientId, o.clientName, productId);
    if (e && erpToNum(e.price) > 0) return erpToNum(e.price);
  }
  const hits = [];
  (erpCOList || []).forEach(x => {
    if (o && x.id === o.id) return;
    const same = byId ? (x.clientId === byId) : ((x.clientName || "").trim().toLowerCase() === name);
    if (!same) return;
    (x.lines || []).forEach(l => {
      if (String(l.productId) === String(productId) && erpToNum(l.unitPrice) > 0)
        hits.push({ price: erpToNum(l.unitPrice), date: x.date || "" });
    });
  });
  if (typeof erpLastPriceFor === "function") {
    try { const s = erpLastPriceFor({ clientId: o.clientId, clientName: o.clientName, currency: "EUR" }, "product", productId); if (s) hits.push({ price: s.price, date: s.date || "" }); } catch (e) {}
  }
  if (!hits.length) return null;
  hits.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return hits[0].price;
}
function erpCOFillPrices(o) {
  let filled = 0;
  (o.lines || []).forEach(l => {
    if (erpToNum(l.unitPrice) > 0) return;
    const p = erpCOClientPrice(o, l.productId);
    if (p) { l.unitPrice = p; filled++; }
  });
  return filled;
}

/* ---------- Смяна на материал САМО за тази поръчка ----------
   Рецептата остава непокътната. Изборът се пази на заявката (o.matSubs =
   { оригинален_материал_id: заместител_id }) и се прилага при пускането в
   производство — изписването и „липсващи материали" теглят заместителя. */
async function erpCOMatSubsDialog(o) {
  try { await erpEnsureLoaded(); } catch (e) { alert("Грешка при зареждане на ЕРП: " + (e.message || e)); return; }
  // Всички материали, които поръчката ползва по рецептите (рекурсивно).
  const need = {};
  const rec = (pid, mult, anc) => {
    (ERP.linesByProduct[pid] || []).forEach(l => {
      const q = mult * (Number(l.quantity) || 1);
      if (l.material_id) need[l.material_id] = (need[l.material_id] || 0) + q;
      else if (l.child_product_id && !anc.has(l.child_product_id)) rec(l.child_product_id, q, new Set([...anc, l.child_product_id]));
    });
  };
  (o.lines || []).forEach(l => { if (l.productId) rec(l.productId, erpToNum(l.qty) || 1, new Set([l.productId])); });
  const mids = Object.keys(need).map(Number);
  if (!mids.length) { alert("Поръчката няма материали по рецептите (или продуктите нямат рецепти)."); return; }
  o.matSubs = o.matSubs || {};
  const mLabel = id => { const m = ERP.matById[id] || {}; return `${m.code || ""} ${m.name || ""}`.trim() || ("материал " + id); };
  const mStock = id => { const m = ERP.matById[id] || {}; return m.stock != null ? erpNum(m.stock) + " " + (m.unit || "") : "—"; };
  const { wrap, close } = erpDialog(`
    <h3>🔁 Смяна на материал — само за заявка №${escapeHtml(o.ourNo || "")}</h3>
    <p class="hint" style="margin:0 0 8px">Рецептата НЕ се пипа. Заместителят важи само за тази поръчка — изписването от склада и проверката за липси теглят него. Остави „— без смяна —", където няма промяна.</p>
    <table class="report-table erp-table">
      <thead><tr><th>По технология (рецепта)</th><th class="num">Нужно</th><th>Наличност</th><th>→ Ще се ползва (заместител)</th><th>Наличност</th></tr></thead>
      <tbody>${mids.map(id => {
        const sub = o.matSubs[id] || "";
        return `<tr>
          <td><b>${escapeHtml(mLabel(id))}</b></td>
          <td class="num">${erpNum(need[id])}</td>
          <td>${mStock(id)}</td>
          <td><input type="text" class="ms-sub" data-id="${id}" list="ms-mats" value="${sub ? escapeAttr(mLabel(Number(sub))) : ""}" placeholder="— без смяна —" style="min-width:220px" /></td>
          <td class="ms-substock" data-id="${id}">${sub ? mStock(Number(sub)) : ""}</td>
        </tr>`; }).join("")}</tbody>
    </table>
    <datalist id="ms-mats">${(ERP.materials || []).map(m => `<option value="${escapeAttr((m.code || "") + " " + (m.name || ""))}"></option>`).join("")}</datalist>
    <div class="erp-dialog-actions">
      <button class="btn" id="ms-clear">✕ Махни всички смени</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn" id="ms-cancel">Отказ</button>
      <button class="btn btn-primary" id="ms-save">💾 Запази</button>
    </div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  const findMat = txt => {
    const t = String(txt || "").trim().toLowerCase();
    if (!t) return null;
    return (ERP.materials || []).find(m => (((m.code || "") + " " + (m.name || "")).trim().toLowerCase() === t))
      || (ERP.materials || []).find(m => String(m.code || "").toLowerCase() === t) || null;
  };
  wrap.querySelectorAll(".ms-sub").forEach(inp => inp.addEventListener("change", () => {
    const cell = wrap.querySelector(`.ms-substock[data-id="${inp.dataset.id}"]`);
    const m = findMat(inp.value);
    if (cell) cell.textContent = m ? mStock(m.id) : (inp.value.trim() ? "❓ не е намерен" : "");
  }));
  wrap.querySelector("#ms-clear").addEventListener("click", () => { wrap.querySelectorAll(".ms-sub").forEach(i => { i.value = ""; }); wrap.querySelectorAll(".ms-substock").forEach(c => c.textContent = ""); });
  wrap.querySelector("#ms-cancel").addEventListener("click", close);
  wrap.querySelector("#ms-save").addEventListener("click", async () => {
    const subs = {};
    let bad = "";
    wrap.querySelectorAll(".ms-sub").forEach(inp => {
      const txt = inp.value.trim(); if (!txt) return;
      const m = findMat(txt);
      if (!m) { bad = txt; return; }
      if (Number(m.id) !== Number(inp.dataset.id)) subs[inp.dataset.id] = m.id;
    });
    if (bad) { alert(`Не намирам материал „${bad}" в склада. Избери от списъка.`); return; }
    o.matSubs = subs;
    try { await erpSaveCO(o); } catch (e) { alert("Грешка при запис: " + (e.message || e)); return; }
    close();
    if (typeof erpRenderCOForm === "function") erpRenderCOForm(o);
    const n = Object.keys(subs).length;
    alert(n ? `✅ Записани ${n} смени. При пускане в производство складът ще тегли заместителите.\nАко поръчката ВЕЧЕ е пусната — пусни я наново (произведеното се запазва), за да влязе смяната в сила.` : "Смените са премахнати.");
  });
}

function erpCOAddProduct(o) {
  const { wrap, close } = erpDialog(`
    <h3>Добави продукт или покупен материал</h3>
    <input type="search" id="co-pp-q" placeholder="търси код или име…" />
    <div id="co-pp-list" class="erp-lp-list"></div>
    <p class="hint" style="margin:6px 0 0">🧱 = покупен материал (препродажба): не влиза в производство, изписва се от склад Материали при продажбата. Цената я пишеш ти (продажната).</p>
    <div class="erp-dialog-actions">${(typeof quickAllowed === "function" && quickAllowed()) ? '<button class="btn" id="co-pp-quick" title="Изделие по клиентски код с мини-рецепта — създава се тук и веднага влиза като ред в заявката">⚡ Ново бързо изделие</button>' : ""}<span class="spacer"></span><button class="btn" id="co-pp-cancel">Затвори</button></div>`);
  const listEl = wrap.querySelector("#co-pp-list");
  const render = q => {
    q = (q || "").toLowerCase().trim();
    let list = ERP.products.filter(p => !p.is_semifinished || true);
    if (q) list = list.filter(p => ((p.code || "") + " " + (p.name || "")).toLowerCase().includes(q));
    list.sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
    // Материали за препродажба (болтове и др. покупни) — след продуктите.
    let mats = (ERP.materials || []);
    if (q) mats = mats.filter(m => ((m.code || "") + " " + (m.name || "")).toLowerCase().includes(q));
    mats = mats.slice().sort((a, b) => (a.name || "").localeCompare(b.name || "", "bg"));
    listEl.innerHTML = (list.slice(0, 60).map(p =>
      `<button type="button" class="erp-lp-item" data-id="${p.id}"><b>${escapeHtml(p.code || "")}</b> ${escapeHtml(p.name || "")} <span class="erp-muted">${p.is_semifinished ? "полуфабрикат" : "артикул"}</span></button>`).join("")
      + mats.slice(0, 40).map(m =>
      `<button type="button" class="erp-lp-item" data-mid="${m.id}">🧱 <b>${escapeHtml(m.code || "")}</b> ${escapeHtml(m.name || "")} <span class="erp-muted">материал · ${escapeHtml(m.unit || "")}${m.avg_cost ? " · дост. " + erpEur(m.avg_cost) : ""}${m.stock != null ? " · нал. " + erpNum(m.stock) : ""}</span></button>`).join(""))
      || `<p class="report-empty">Няма съвпадения.</p>`;
    listEl.querySelectorAll(".erp-lp-item[data-id]").forEach(b => b.addEventListener("click", () => {
      const p = ERP.prodById[Number(b.dataset.id)];
      o.lines = o.lines || [];
      const last = erpCOClientPrice(o, p.id);   // авто-цена по клиент (листа → научено)
      const ple = (typeof erpPriceListEntry === "function") ? erpPriceListEntry(o.clientId, o.clientName, p.id) : null;
      const dispName = (ple && ple.cname) ? ple.cname : p.name;   // клиентско име, ако има в листата
      o.lines.push({ productId: p.id, code: p.code, name: dispName, ourName: p.name, qty: 1, unitPrice: last || "" });
      close(); erpCORefreshLines(o);
    }));
    listEl.querySelectorAll(".erp-lp-item[data-mid]").forEach(b => b.addEventListener("click", () => {
      const m = ERP.matById[Number(b.dataset.mid)];
      o.lines = o.lines || [];
      o.lines.push({ materialId: m.id, code: m.code, name: m.name, ourName: m.name, unit: m.unit || "бр.", qty: 1, unitPrice: "" });
      close(); erpCORefreshLines(o);
    }));
  };
  render("");
  wrap.querySelector("#co-pp-q").addEventListener("input", e => render(e.target.value));
  wrap.querySelector("#co-pp-cancel").addEventListener("click", close);
  const qkBtn = wrap.querySelector("#co-pp-quick");
  if (qkBtn) qkBtn.addEventListener("click", () => {
    close();
    erpQuickWizard({
      preset: { client: o.clientName || "", clientId: o.clientId || null },
      onDone: p => {
        const en = (typeof erpQuickEntry === "function" && erpQuickEntry(p.id)) || {};
        o.lines = o.lines || [];
        o.lines.push({ productId: p.id, code: p.code, name: p.name, ourName: p.name, qty: 1, unitPrice: en.price || "" });
        erpCORefreshLines(o);
      },
    });
  });
}

// Изтрива заявката + всичките ѝ задачи по цеховете (само за собственика).
async function erpCODelete(o) {
  if (!o.id) return;
  if (typeof isOwnerAdmin === "function" && !isOwnerAdmin()) { alert("Само собственикът може да трие заявки."); return; }
  if (!confirm(`Да изтрия ли заявка №${o.ourNo || ""}${o.clientName ? " (" + o.clientName + ")" : ""} и всичките ѝ задачи по цеховете?\nТова е необратимо.`)) return;
  try {
    if (typeof erpFlowRemoveOrder === "function") await erpFlowRemoveOrder(o.id);
    else await sb.from("tasks").delete().eq("data->source->>sampleId", String(o.id));
  } catch (e) { alert("Грешка при изтриване на задачите: " + (e.message || e)); return; }
  const delO = await sb.from("customer_orders").delete().eq("id", o.id);
  if (delO.error) { alert("Грешка при изтриване на заявката: " + delO.error.message); return; }
  alert("Заявката и задачите ѝ по цеховете са изтрити.");
  erpRenderCustomerOrders();
}

async function erpCOSaveClick(o) {
  // ЗАДЪЛЖИТЕЛНИ СРОК И ДЕСТИНАЦИЯ (Данко, 17.12.2026): НОВА заявка не се
  // записва без тях — Планирането я настанява само̀ по срока. При редакция
  // на стара заявка липсата само предупреждава (старите нямат тези полета).
  const missing = erpCOMissingRequired(o);
  if (missing.length) {
    if (!o.id) {
      alert("⚠ Заявката НЕ Е записана. Попълни:\n\n" + missing.map(m => "• " + m).join("\n") + "\n\nТака всяка нова поръчка се настанява сама в 🗓 Планирането.");
      const el = document.getElementById(String(o.deadline || "").trim() ? "co-cs-city" : "co-deadline");
      if (el) el.focus();
      return;
    }
    if (!confirm("⚠ Заявката е без:\n\n" + missing.map(m => "• " + m).join("\n") + "\n\nБез срок тя няма да се настани сама в 🗓 Планирането. Да я запиша ли все пак?")) return;
  }
  const btn = document.getElementById("co-save");
  if (btn) { btn.disabled = true; btn.textContent = "Записва…"; }
  try {
    await erpSaveCO(o);
    // ЗАВЪРШЕНА заявка → задачите ѝ не висят по Цеховете (Данко, 01.12.2026).
    // Складът и отчетеното НЕ се пипат — задачите само се затварят.
    if ((o.status || "") === "завършена" && typeof erpFlowFinishOrder === "function") {
      try {
        const n = await erpFlowOpenCount(o.id);
        if (n > 0 && confirm(`Заявка №${o.ourNo || ""} е ЗАВЪРШЕНА, а в Цеховете още стоят ${n} задачи по нея.\n\nДа ги изчистя ли? Складът и отчетеното производство НЕ се пипат — задачите само се затварят. Серия, обща с друга заявка, продължава за другата.`)) {
          const r = await erpFlowFinishOrder(o.id);
          alert(`✓ Изчистени ${r.closed} задачи от Цеховете${r.shared ? `; ${r.shared} общи серии продължават за другите заявки` : ""}.`);
        }
        // Завършена заявка не пази наличност: запазеното ѝ от склада се
        // освобождава (при продажба го прави erp-sales; при РЪЧНО завършване
        // — напр. отказан остатък — иначе висеше завинаги). No-op без запис.
        if (typeof erpReleaseNetting === "function") { try { await erpReleaseNetting(o.id); } catch (e3) {} }
      } catch (e2) { alert("⚠ Задачите не се изчистиха: " + (e2.message || e2)); }
    }
    await erpLoadCustomerOrders();
    if (btn) { btn.disabled = false; btn.textContent = "✓ Записано"; setTimeout(() => { if (btn) btn.textContent = "💾 Запази"; }, 1500); }
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "💾 Запази"; }
    alert("Грешка при запис: " + (e.message || e));
  }
}

/* ---------- Разбивка на материалите за цялата заявка ---------- */
function erpCOExplode(o) {
  const acc = {};
  const rec = (pid, mult, anc) => {
    (ERP.linesByProduct[pid] || []).forEach(l => {
      if (l.material_id) acc[l.material_id] = (acc[l.material_id] || 0) + mult * (Number(l.quantity) || 1);
      else if (l.child_product_id && !anc.has(l.child_product_id)) rec(l.child_product_id, mult * (Number(l.quantity) || 1), new Set([...anc, l.child_product_id]));
    });
  };
  (o.lines || []).forEach(l => rec(l.productId, erpToNum(l.qty) || 0, new Set([l.productId])));
  return Object.entries(acc).map(([mid, qty]) => {
    const m = ERP.matById[mid] || {};
    const stock = Number(m.stock) || 0;
    return { name: m.name || "", unit: m.unit || "", required: qty, stock, shortage: Math.max(0, qty - stock) };
  }).sort((a, b) => b.shortage - a.shortage || a.name.localeCompare(b.name, "bg"));
}
function erpCOMaterials(o) {
  const box = document.getElementById("co-extra");
  const rows = erpCOExplode(o);
  if (!rows.length) { box.innerHTML = `<p class="report-empty">Няма материали (добави продукти с рецепта).</p>`; return; }
  const short = rows.filter(r => r.shortage > 0).length;
  box.innerHTML = `
    <h4 class="erp-group-head">Необходими материали за заявката${short ? ` · <span class="erp-warn">${short} за поръчка</span>` : ""}</h4>
    <table class="report-table erp-table">
      <thead><tr><th>Суровина</th><th>Мярка</th><th class="num">Нужно</th><th class="num">Налично</th><th class="num">Недостиг</th></tr></thead>
      <tbody>${rows.map(r => `
        <tr class="${r.shortage > 0 ? "erp-below" : ""}">
          <td data-label="Суровина">${escapeHtml(r.name)}</td>
          <td data-label="Мярка">${escapeHtml(r.unit)}</td>
          <td class="num" data-label="Нужно">${erpNum(r.required)}</td>
          <td class="num" data-label="Налично">${erpNum(r.stock)}</td>
          <td class="num" data-label="Недостиг">${r.shortage > 0 ? `<span class="erp-warn">${erpNum(r.shortage)} ⚠</span>` : "0"}</td>
        </tr>`).join("")}</tbody>
    </table>`;
}

/* ---------- 🗓 В плана на Занитване ----------
   Праща продуктовите редове на заявката като приоритети в „План за
   седмицата" (app_config nit_week_plan). Подреждането става в Занитване. */
async function erpCOToNitPlan(o) {
  const lines = (o.lines || []).filter(l => l.productId);
  if (!lines.length) { alert("Заявката няма продуктови редове."); return; }
  let plan = { items: [] };
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "nit_week_plan").maybeSingle();
    if (data && data.data && Array.isArray(data.data.items)) plan = data.data;
  } catch (e) {}
  const note = "заявка №" + (o.ourNo || "—") + (o.clientName ? " · " + o.clientName : "");
  let added = 0;
  lines.forEach(l => {
    const p = (typeof ERP !== "undefined" && ERP.prodById && ERP.prodById[l.productId]) || {};
    const code = String(p.code || "").trim();
    if (plan.items.some(it => (it.code || "") === code && (it.note || "") === note)) return;   // без дубли от същата заявка
    plan.items.push({ code, name: p.name || l.name || "", qty: erpToNum(l.qty) || 0, note, done: false });
    added++;
  });
  if (!added) { alert("Тези редове вече са в плана (от същата заявка)."); return; }
  const { error } = await sb.from("app_config").upsert({ id: "nit_week_plan", data: plan, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис на плана: " + error.message); return; }
  alert(`Добавени ${added} позиции в „План за седмицата" на Занитване.\nПодреди приоритетите от прозореца на Занитване → 🗓 План за седмицата (стрелките ↑↓).`);
}

/* ---------- Пускане в производство (поточно, серии между поръчки) ---------- */
/* Какво би дошло от склада при пускане на тази заявка — изделията И частите им.
   Ползва същата разбивка като самото пускане (erpFlowSteps с карта наличности),
   но само за преглед. Наличностите са ПРЯСНИ, минус резервираното от другите
   заявки (flow_netting), за да не питаме за бройки, които са заети. */
async function erpCOStockPreview(o, lines) {
  if (typeof erpFlowSteps !== "function") return [];
  const stock = {};
  try {
    const { data, error } = await erpSelectAll("v_product_stock", "id,stock");
    if (error) return [];
    (data || []).forEach(r => { stock[r.id] = Math.max(0, Number(r.stock) || 0); });
  } catch (e) { return []; }
  try {
    const { data: cfg } = await sb.from("app_config").select("data").eq("id", "flow_netting").maybeSingle();
    const byOrder = (cfg && cfg.data && cfg.data.byOrder) || {};
    Object.entries(byOrder).forEach(([oid, per]) => {
      if (String(oid) === String(o.id)) return;               // своята резервация не се брои
      Object.entries(per || {}).forEach(([pid, q]) => {
        stock[pid] = Math.max(0, (Number(stock[pid]) || 0) - (Number(q) || 0));
      });
    });
  } catch (e) { /* без резервации — по-скоро ще попитаме, отколкото да пропуснем */ }
  // Собствените ВЕЧЕ произведени бройки на тази заявка (при пре-пускане) не се
  // предлагат като „налични" — те са отчетени по задачите ѝ и пускането ги
  // брои там (erpFlowOwnStockedLeft, стъпка 0г), не като наличност от рафта.
  try {
    if (typeof erpFlowOwnStockedLeft === "function" && typeof erpSelectAll === "function" && o.production) {
      const { data: fr } = await erpSelectAll("tasks", "id,data", "data->source->>flow", "true");
      const own = erpFlowOwnStockedLeft(fr || [], o.id, stock);
      Object.keys(own).forEach(pid => { stock[pid] = Math.max(0, (Number(stock[pid]) || 0) - own[pid]); });
    }
  } catch (e) { /* без корекцията — прегледът показва повече, пускането пак смята вярно */ }
  const consumed = {};
  const topIds = new Set(lines.map(l => String(l.productId)));
  const need = {};
  lines.forEach(l => {
    need[String(l.productId)] = (need[String(l.productId)] || 0) + l.qty;
    try {
      erpFlowSteps({ erpProductId: l.productId, erpQty: l.qty },
        { stock, consumed, matSubs: o.matSubs || null });
    } catch (e) {}
  });
  return Object.entries(consumed)
    .filter(([, q]) => (Number(q) || 0) > 0)
    .map(([pid, q]) => {
      const p = (ERP.prodById || {})[pid] || {};
      return { pid, code: p.code || "", name: p.name || ("№ " + pid), use: Number(q) || 0,
        need: need[String(pid)] || Number(q) || 0, top: topIds.has(String(pid)) };
    })
    .sort((a, b) => (b.top - a.top) || String(a.code).localeCompare(String(b.code), "bg"));
}

async function erpCOProduce(o) {
  if (typeof produceAllowed === "function" && !produceAllowed()) { alert("Пускането в производство към момента е позволено само на Данко и Григор."); return; }
  if (!(o.lines || []).length) { alert("Добави поне един продукт."); return; }
  // Първо запазваме, за да има № и id за връзката към задачите.
  try { await erpSaveCO(o); } catch (e) { alert("Грешка при запис: " + (e.message || e)); return; }

  // Само продуктовите редове тръгват в производство (покупните материали за
  // препродажба се изписват при продажбата, не се произвеждат).
  const lines = (o.lines || []).filter(l => l.productId).map(l => ({ productId: l.productId, qty: erpToNum(l.qty) || 1 }));
  let totalSteps = 0, external = [];
  const missMap = {};
  lines.forEach(l => {
    const r = (typeof erpFlowSteps === "function") ? erpFlowSteps({ erpProductId: l.productId, erpQty: l.qty }, { matSubs: o.matSubs || null }) : { steps: [], external: [], missing: [] };
    totalSteps += r.steps.length; external = external.concat(r.external);
    (r.missing || []).forEach(m => { const k = m.code || m.name; const c = missMap[k] || (missMap[k] = { code: m.code, name: m.name, qty: 0 }); c.qty += Number(m.qty) || 0; });
  });
  const missList = Object.values(missMap);
  const missTxt = missList.length
    ? `\n\n⚠ ЛИПСВАЩИ ДЕТАЙЛИ (нямат рецепта с операции и не са на склад):\n`
      + missList.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: нужни ${erpNum(m.qty)} бр.`).join("\n")
      + `\n\nСглобяването на тези изделия НЯМА да се пусне, докато детайлите нямат рецепта или наличност.`
    : "";
  if (!totalSteps) {
    alert(missList.length
      ? `Не мога да пусна — детайлите нямат рецепта с операции и не са на склад.${missTxt}`
      : "Няма операции за пускане (продуктите нямат рецепта с операции).");
    return;
  }

  const already = o.production && o.production.count;
  let msg = `Ще пусна ПОТОЧНО производство за заявка №${o.ourNo} (${lines.length} продукта).\n\n`
    + `Еднакви детайли от различни поръчки се обединяват в СЕРИЯ; всяка операция приема детайлите постепенно, колкото са отчетени в предната.`;
  if (external.length) msg += `\n\n${external.length} външни операции (напр. поцинковане) са за подизпълнител.`;
  msg += missTxt;
  if (o.matSubs && Object.keys(o.matSubs).length) {
    const mn = id => { const m = (ERP.matById || {})[id] || {}; return `${m.code || ""} ${m.name || "материал " + id}`.trim(); };
    msg += `\n\n🔁 СМЕНЕН МАТЕРИАЛ за тази поръчка:\n` + Object.entries(o.matSubs).map(([a, b]) => `• ${mn(a)} → ${mn(b)}`).join("\n");
  }
  msg += `\n\n📦 Материалите за производството ще се изпишат от склада.`;
  msg += `\n✅ Щом мине последната операция, готовото изделие влиза в Склад детайли (после се изписва с Продажба).`;
  if (already) msg += `\n\n♻ Вече има пуснато производство по тази заявка. НОВИТЕ редове/бройки ще се ДОБАВЯТ към него, а вече произведеното и отчетеното по цеховете СЕ ЗАПАЗВАТ (нищо не се пуска отначало).`;
  if (!confirm(msg)) return;

  // Какво БИ СЕ ВЗЕЛО от склада — не само готовите изделия, а и частите им.
  // Наличностите се четат ПРЯСНО (кешът от отварянето на ЕРП остарява) и от тях
  // се маха резервираното от другите заявки.
  let noNet = false, useStock = null;
  const ready = await erpCOStockPreview(o, lines);
  if (ready.length) {
    const ans = await new Promise(resolve => {
      const { wrap, close } = erpDialog(`
        <h3>📦 За тази заявка има налични бройки в склада</h3>
        <p class="hint">В колоната „Ползвай" напиши КОЛКО от наличните да се вземат — толкова НЕ се пуска в цех, останалото се произвежда. 0 = не пипай този детайл. Ако наличните са правени за <b>друга заявка</b>, която още не е продадена — „Произведи всичко наново" ги пази всичките.</p>
        <div style="max-height:46vh;overflow:auto"><table class="report-table erp-table">
          <thead><tr><th>Код</th><th>Изделие</th><th class="num">Нужни</th><th class="num">Свободни</th><th class="num">Ползвай</th></tr></thead>
          <tbody>${ready.map((x, i) => `<tr><td><b>${escapeHtml(x.code)}</b></td><td>${escapeHtml(x.name)}${x.top ? "" : ' <span class="erp-muted">(част)</span>'}</td><td class="num">${erpNum(x.need)}</td><td class="num">${erpNum(x.use)}</td><td class="num"><input type="number" class="ns-q" data-i="${i}" min="0" max="${x.use}" step="1" value="${x.use}" style="width:84px"></td></tr>`).join("")}</tbody>
        </table></div>
        <div class="erp-dialog-actions">
          <button class="btn" id="nn-use">➖ Ползвай избраните (произвеждаме останалото)</button>
          <button class="btn btn-primary" id="nn-new">🏭 Произведи ВСИЧКО наново (пази наличните)</button>
        </div>`);
      wrap.querySelector("#nn-use").addEventListener("click", () => {
        const m = {};
        wrap.querySelectorAll(".ns-q").forEach(inp => {
          const x = ready[Number(inp.dataset.i)]; if (!x) return;
          m[x.pid] = Math.min(x.use, Math.max(0, Math.round(Number(String(inp.value).replace(",", ".")) || 0)));
        });
        close(); resolve({ noNet: false, useStock: m });
      });
      wrap.querySelector("#nn-new").addEventListener("click", () => { close(); resolve({ noNet: true, useStock: null }); });
    });
    noNet = ans.noNet; useStock = ans.useStock;
  }

  const res = await erpFlowApply({
    clientName: o.clientName || "", deadline: o.deadline || "", sampleId: o.id,
    sampleType: "customer_order", orderNo: o.ourNo || "",
    noNet,      // true = складът изобщо не се пипа (нито изделията, нито частите)
    noNetTop: noNet,
    useStock,   // { pid: брой } — ръчният избор какво/колко от склада да се ползва (0д)
    matSubs: o.matSubs || null,   // смяна на материал само за тази поръчка (Щрипс → Шина)
    stockTop: true,   // готовото изделие влиза в Склад детайли при завършване (после се изписва с Продажба)
  }, lines);
  if (res.error) { alert("Грешка при създаване на задачи: " + (res.error.message || res.error)); return; }

  const fs = res.fromStock || [];
  o.production = { at: new Date().toISOString(), count: (res.seriesCount != null ? res.seriesCount : totalSteps), flow: true, external: external.length, fromStock: fs.length, stockCover: fs };
  // Ако всичко е налично от склада (0 операции) — заявката е готова за продажба;
  // иначе е „в производство". Частта, очаквана от текущо „Производство за склад"
  // (wip), НЕ е на рафта → заявката остава „в производство", докато влезе.
  const wipTotal = fs.reduce((s, f) => s + (Number(f.wip) || 0), 0);
  const readyNow = (res.seriesCount === 0) && !(res.missing || []).length && !wipTotal;
  o.status = readyNow ? "готова за продажба" : "в производство";
  // Записваме статуса надеждно (не го гълтаме тихо).
  try { await erpSaveCO(o); }
  catch (e) { alert("⚠ Производството е пуснато, но статусът не се записа: " + (e.message || e) + "\nОтвори заявката пак и натисни 💾 Запази."); }
  try { await erpLoadCustomerOrders(); } catch {}
  const st = document.getElementById("co-status"); if (st) st.value = o.status;
  const miss = res.missing || [];
  const matShort = res.materialsShort || [];
  if ((res.seriesCount === 0) && !miss.length) {
    alert((wipTotal
        ? `⏳ Нищо ново не се пуска в цех — количествата са покрити, но ${erpNum(wipTotal)} бр. се ОЧАКВАТ от текущо „Производство за склад" (още в цех).\nЗаявката остава „в производство"; като складовите бройки влязат в Склад детайли, натисни „🏭 Пусни в производство" отново — ще я обяви готова.\n`
        : `✅ Всичко е налично в Склад детайли — няма какво да се произвежда.\n`)
      + (fs.length ? `\n📦 Покрито от склад:\n` + fs.map(f => `• ${f.code ? f.code + " " : ""}${f.name}: ${erpNum(f.qty)} бр.${f.wip ? ` (⏳ ${erpNum(f.wip)} бр. от тях идват от „Производство за склад" — още в цех)` : ""}`).join("\n") + `\n` : "")
      + (wipTotal ? "" : `\nЗаявката е готова за продажба — натисни „🧾 Създай продажба".`));
    if (typeof erpRenderCOForm === "function") erpRenderCOForm(o);
    return;
  }
  alert(`Готово! Пуснах поточно производство.\n`
    + `Всяка операция приема детайлите постепенно, колкото са отчетени в предната.`
    + (noNet ? `\n\n🏭 По твой избор складът НЕ е пипан — всичко се произвежда наново, наличните остават запазени.` : "")
    + (fs.length ? `\n\n📦 Взети от склад (не се пускат в цех):\n` + fs.map(f => `• ${f.code ? f.code + " " : ""}${f.name}: ${erpNum(f.qty)} бр.${f.wip ? ` (⏳ ${erpNum(f.wip)} бр. от тях идват от „Производство за склад" — още в цех)` : ""}`).join("\n") : "")
    + (matShort.length ? `\n\n⚠ НЯМА ДА СТИГНЕ МАТЕРИАЛ (виж таб „⚠ Липсващи материали"):\n` + matShort.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: нужно ${erpNum(m.need)}, налично ${erpNum(m.have)} ${m.unit || ""}`).join("\n") : "")
    + (miss.length ? `\n\n⚠ Сглобяване НЕ е пуснато — липсват детайли без рецепта/наличност:\n` + miss.map(m => `• ${m.code ? m.code + " " : ""}${m.name}: ${erpNum(m.qty)} бр.`).join("\n") : "")
    + (external.length ? `\n\n(${external.length} външни операции са за подизпълнител.)` : ""));
  if (typeof erpUpdateMissingBadge === "function") erpUpdateMissingBadge();   // осветяваме таба, ако липсва материал
  // Пре-рисуваме цялата форма, за да се появи бутонът „⬅ Изтегли от производство"
  // и проследяването (иначе остават скрити до повторно отваряне на заявката).
  erpRenderCOForm(o);
}

// Изтегля заявката от производство: маха задачите ѝ по цеховете, освобождава
// резервираната наличност и заявката става отново „чакаща" (нова). ГОТОВОТО
// (вече заприходено) ОСТАВА в склада — то е произведено и физически го има;
// анулира се само отчетената недовършена работа (виж erpFlowDropSeries).
async function erpCOWithdraw(o) {
  if (!o.id) return;
  let extra = "";
  try {
    const pv = (typeof erpFlowWithdrawPreview === "function") ? await erpFlowWithdrawPreview(o.id) : null;
    if (pv && !pv.error) {
      if (pv.keep.length) extra += `\n✔ ОСТАВАТ в Склад детайли (вече произведени):\n`
        + pv.keep.map(k => `• ${k.code}: ${erpNum(k.qty)} бр.`).join("\n") + "\n";
      if (pv.lose.length) extra += `\n⚠ АНУЛИРА СЕ отчетена, но НЕдовършена работа (материалът ѝ се връща в склада; при повторно пускане цехът я отчита наново):\n`
        + pv.lose.map(l => `• ${l.code}${l.operation ? " · " + l.operation : ""}: ${erpNum(l.qty)} бр.`).join("\n") + "\n";
      if (pv.shared) extra += `\nℹ ${pv.shared} задачи са в серии с други заявки — изработеното по тях остава за останалите заявки.\n`;
    }
  } catch (e) { /* без преглед — изтеглянето пак е коректно */ }
  if (!confirm(`Да изтегля ли заявка №${o.ourNo || ""} от производство?\n\nЗадачите ѝ по цеховете ще се премахнат, резервираната наличност се освобождава и заявката ще стане отново „чакаща".\n${extra}\n(Заявката НЕ се трие — остава като чакаща.)`)) return;
  try {
    if (typeof erpFlowRemoveOrder === "function") await erpFlowRemoveOrder(o.id);
    else await sb.from("tasks").delete().eq("data->source->>sampleId", String(o.id));
  } catch (e) { alert("Грешка при изтегляне: " + (e.message || e)); return; }
  o.production = null;
  o.status = "нова";
  try { await erpSaveCO(o); await erpLoadCustomerOrders(); } catch {}
  alert("Заявката е изтеглена от производство и е отново чакаща.");
  erpRenderCOForm(o);
}

/* ---------- Проследяване ---------- */
async function erpCOTracking(o) {
  const box = document.getElementById("co-extra");
  if (!box || !o.id) return;
  box.innerHTML = `<p class="erp-muted">Производство: зареждане на напредъка…</p>`;
  const { rows, error } = (typeof erpFlowTasksFor === "function")
    ? await erpFlowTasksFor(o.id)
    : { rows: [], error: { message: "Липсва поточният модул." } };
  if (error) { box.innerHTML = `<p class="erp-warn">${escapeHtml(error.message || String(error))}</p>`; return; }
  const planned = rows.length;
  const done = rows.filter(r => r.done).length;
  const active = rows.filter(r => !r.done).map(r => r.data || {});
  const pct = planned ? Math.round(done / planned * 100) : 0;
  const activeHtml = active.length
    ? `<div class="erp-prod-active">${active.map(a => `↳ <b>${escapeHtml(a.product || "")}</b> — ${escapeHtml(a.operation || "")} (цех ${escapeHtml(a.workshop || "")}): ${Number(a.produced) || 0}/${Number(a.qty) || 0}${(a.source && a.source.orderIds && a.source.orderIds.length >= 2) ? " · СЕРИЯ" : ""}`).join("<br>")}</div>`
    : (done ? `<div class="erp-prod-active">✓ всички операции са готови</div>` : "");
  const allDone = planned > 0 && done === planned;
  const allFromStock = !planned && o.production && Number(o.production.count) === 0;
  // Производството е приключило (или всичко е от склад) → „готова за продажба".
  if ((allDone || allFromStock) && o.status === "в производство") {
    o.status = "готова за продажба";
    try { await erpSaveCO(o); const st = document.getElementById("co-status"); if (st) st.value = o.status; if (typeof erpCOList !== "undefined" && Array.isArray(erpCOList)) { const it = erpCOList.find(x => String(x.id) === String(o.id)); if (it) it.status = o.status; } } catch (e) {}
  }
  box.innerHTML = planned
    ? `<div class="erp-prod-line"><b>Поточно производство:</b> ${done} / ${planned} операции готови (${pct}%)
         <span class="erp-prodbar"><span style="width:${pct}%"></span></span>
         <button class="btn btn-small" id="co-refresh">↻</button></div>${activeHtml}`
       + (allDone ? `<div class="erp-prod-active" style="color:#047857">✅ Готовото е в Склад детайли (заприходява се автоматично при последната операция). Изпиши го с „🧾 Създай продажба".</div>` : "")
    : (allFromStock
        ? `<div class="erp-prod-active" style="color:#047857"><b>✅ Всичко е налично в Склад детайли</b> — няма какво да се произвежда. Готово за продажба (🧾 Създай продажба).</div>`
        : `<p class="erp-muted">Няма задачи за тази заявка.</p>`);
  const rb = document.getElementById("co-refresh"); if (rb) rb.addEventListener("click", () => erpCOTracking(o));
}

/* ---------- ⚙ МЕХАНИЗМИ по текущите заявки (Данко, 01.12.2026) ----------
   Заявките условно са две групи: МЕХАНИЗМИ и всичко останало. Този изглед
   вади само механизмите от НЕзавършените заявки: модел, за кой клиент,
   бройка (оставаща). Разпознаване: името/кодът на реда или групата на
   продукта съдържа „механиз…" / "mechanis…". Рисува се В ЕКРАНА с „← Назад". */
function erpCOIsMechLine(l) {
  const p = (l.productId && typeof ERP !== "undefined" && ERP.prodById) ? (ERP.prodById[l.productId] || {}) : {};
  const txt = `${l.name || ""} ${l.code || ""} ${p.name || ""} ${p.group_name || ""}`.toLowerCase();
  // Бележка: \b не работи с кирилица в JS — затова „мпк“ е без граници.
  // МПК = „Механизъм Потапящ с Крак“ — затова и „потапящ“ е механизъм.
  return /механиз|mechanis|мпк|\bmpk\b|потапящ/.test(txt);
}
async function erpCOMechView(v, onBack, mode) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  // Рецептите/каталогът трябват за групата „Италия“ (търси се В РЕЦЕПТАТА).
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
  const left = l => { const q = erpToNum(l.qty) || 0; return Math.max(0, q - Math.min(Math.max(0, Number(l.delivered) || 0), q)); };
  const current = (erpCOList || []).filter(o => !erpCODoneish(o));
  // Първи проход: кои КОДОВЕ са механизми (по името/групата на кой да е ред).
  // Така ред със съвсем КЛИЕНТСКО име (от AI импорта) пак влиза, щом кодът
  // му другаде е разпознат като механизъм.
  const mechCodes = new Set();
  current.forEach(o => (o.lines || []).forEach(l => {
    const c = String(l.code || "").trim();
    if (c && erpCOIsMechLine(l)) mechCodes.add(c);
  }));
  const rows = [];
  current.forEach(o => {
    (o.lines || []).forEach(l => {
      const c = String(l.code || "").trim();
      if (!(erpCOIsMechLine(l) || (c && mechCodes.has(c))) || left(l) <= 0) return;
      rows.push({
        code: String(l.code || "").trim(), rawName: String(l.name || "").trim(), pid: l.productId || null,
        prodName: (l.productId && typeof ERP !== "undefined" && ERP.prodById && ERP.prodById[l.productId]) ? String(ERP.prodById[l.productId].name || "").trim() : "",
        client: o.clientName || "—", qty: left(l), total: erpToNum(l.qty) || 0,
        no: o.ourNo || "—", deadline: o.deadline || "", id: o.id,
      });
    });
  });
  // ОБЕДИНЯВАНЕ ПО КОД (Данко, 01.12.2026): AI импортът понякога записва
  // КЛИЕНТСКОТО име на детайла, затова един код се появяваше с различни
  // имена. Кодът е верният ключ; за име печели нашето — от каталога
  // (productId), иначе най-често срещаното КИРИЛСКО име по редовете.
  const nameOf = {};
  rows.forEach(r => {
    const k = r.code || ("~" + r.rawName.toLowerCase());
    const c = nameOf[k] = nameOf[k] || { prod: "", counts: {} };
    if (r.prodName) c.prod = r.prodName;
    const nm = r.rawName || "—";
    c.counts[nm] = (c.counts[nm] || 0) + 1;
  });
  const canonName = k => {
    const c = nameOf[k]; if (!c) return "—";
    if (c.prod) return c.prod;
    const names = Object.entries(c.counts);
    const cyr = names.filter(([n2]) => /[А-Яа-я]/.test(n2));
    const pick = (cyr.length ? cyr : names).sort((a, b) => b[1] - a[1]);
    return (pick[0] && pick[0][0]) || "—";
  };
  rows.forEach(r => {
    r.key = r.code || ("~" + r.rawName.toLowerCase());
    const nm = canonName(r.key);
    r.model = `${r.code}${r.code ? " · " : ""}${nm}`;
    r.alias = (r.rawName && r.rawName !== nm) ? r.rawName : "";
  });
  rows.sort((a, b) => a.model.localeCompare(b.model, "bg", { numeric: true }) || String(a.deadline || "9999").localeCompare(String(b.deadline || "9999")));
  // ПУСНАТО В ПРОИЗВОДСТВО (Данко, 09.12.2026): по поточните задачи — всяка
  // серия носи в source.orders дела на всяка заявка. Задачите на една верига
  // (по една на операция) ПОВТАРЯТ същия дял, затова за заявка+изделие се
  // взима МАКСИМУМЪТ, не сборът. Ключ: заявка + изделие (pid, иначе код).
  const launchedBy = {};
  try {
    const { data } = await erpSelectAll("tasks", "id,data", "data->source->>flow", "true");
    (data || []).forEach(r => {
      const src = (r.data || {}).source || {};
      if (src.kind !== "series") return;
      (src.orders || []).forEach(o2 => {
        const q = Number(o2 && o2.qty) || 0;
        if (q <= 0) return;
        const sid = String(o2.id);
        if (src.pid != null) { const k = sid + "¦p" + src.pid; if (q > (launchedBy[k] || 0)) launchedBy[k] = q; }
        const c2 = String(src.code || "").trim();
        if (c2) { const k = sid + "¦c" + c2; if (q > (launchedBy[k] || 0)) launchedBy[k] = q; }
      });
    });
  } catch (e) { console.warn("механизми: пуснатото в производство не се зареди:", e); }
  // Съвпадение на 3 стъпки (Данко, 09.12.2026 — казусът заявка №376):
  // 1) задача за САМОТО изделие (pid/код); 2) задача за ВЪЗЕЛ от рецептата му —
  // механизъм без собствени операции (напр. „Италия“: сглобката е външна) се
  // пуска само чрез възлите си, бройката им се превежда обратно през
  // количеството в рецептата; 3) печатът „пусната в производство“ на самата
  // заявка — редове изцяло от склад/външни нямат никакви задачи.
  const pidByCode = code => {
    if (!code || typeof ERP === "undefined" || !Array.isArray(ERP.products)) return null;
    const hits = ERP.products.filter(p => String(p.code || "").trim() === String(code));
    return hits.length === 1 ? hits[0].id : null;
  };
  const coLaunched = {};
  current.forEach(o => { if (o.production && o.production.at) coLaunched[String(o.id)] = true; });
  rows.forEach(r => {
    const sid = String(r.id);
    r.launchedVia = "";
    r.launched = (r.pid != null && launchedBy[sid + "¦p" + r.pid] != null)
      ? launchedBy[sid + "¦p" + r.pid]
      : (r.code ? (launchedBy[sid + "¦c" + r.code] || 0) : 0);
    if (r.launched > 0) return;
    // 2) през възлите на рецептата (бройка възли ÷ бр. за 1 изделие)
    let best = 0;
    const pid0 = r.pid || pidByCode(r.code);
    if (pid0 && typeof ERP !== "undefined" && ERP.linesByProduct) {
      (function walk(pid, mult, anc, depth) {
        if (depth > 6) return;
        (ERP.linesByProduct[pid] || []).forEach(l => {
          const cid = l.child_product_id;
          if (!cid || anc.has(cid)) return;
          const per = (Number(l.quantity) || 1) * mult;
          const q = Number(launchedBy[sid + "¦p" + cid]) || 0;
          if (q > 0 && per > 0) best = Math.max(best, Math.round(q / per));
          walk(cid, per, new Set([...anc, cid]), depth + 1);
        });
      })(pid0, 1, new Set([pid0]), 0);
    }
    if (best > 0) { r.launched = Math.min(best, r.total); r.launchedVia = "parts"; return; }
    // 3) заявката е пускана цялата → редът се смята пуснат (склад/външно)
    if (coLaunched[sid]) { r.launched = r.total; r.launchedVia = "order"; }
  });
  const prodCell = r => r.launched <= 0
    ? `<span style="color:#b91c1c;font-weight:700">✖ не е пускано</span>`
    : (r.launchedVia === "order"
      ? `<span style="color:#15803d;font-weight:700" title="Заявката е пусната в производство, но за това изделие няма отделни задачи — вероятно се покрива от склада или от външни операции.">✅ пусната (цялата заявка)</span>`
      : (r.launched >= r.total
        ? `<span style="color:#15803d;font-weight:700"${r.launchedVia === "parts" ? ` title="Пуснато чрез възлите от рецептата — самият механизъм няма собствени задачи (сглобката е външна или от склад)."` : ""}>✅ пуснато (${erpNum(r.launched)} бр.)</span>`
        : `<span style="color:#b45309;font-weight:700"${r.launchedVia === "parts" ? ` title="Сметнато по пуснатите възли от рецептата."` : ""}>◔ частично: ${erpNum(r.launched)} от ${erpNum(r.total)} бр.</span>`));
  // Обобщение по модел (ключ = кодът): общо бройки + клиентите.
  const byModel = {};
  rows.forEach(r => {
    const m = byModel[r.model] = byModel[r.model] || { qty: 0, clients: {}, code: r.code, pid: null, texts: new Set(), launchedQty: 0, totQty: 0, nos: new Set() };
    if (r.no && r.no !== "—") m.nos.add(String(r.no));
    m.qty += r.qty;
    m.launchedQty += Math.min(r.launched, r.total);
    m.totQty += r.total;
    if (!m.pid && r.pid) m.pid = r.pid;
    m.clients[r.client] = (m.clients[r.client] || 0) + r.qty;
    [r.model, r.rawName, r.prodName].forEach(t => { if (t) m.texts.add(String(t)); });
  });
  const gProdCell = d => d.launchedQty <= 0
    ? `<span style="color:#b91c1c;font-weight:700">✖ не е пускано</span>`
    : (d.launchedQty >= d.totQty
      ? `<span style="color:#15803d;font-weight:700">✅ всичко пуснато</span>`
      : `<span style="color:#b45309;font-weight:700">◔ пуснато ${erpNum(d.launchedQty)} от ${erpNum(d.totQty)} бр.</span>`);
  // ГРУПИ (Данко, 01.12.2026): „Италия“ = в РЕЦЕПТАТА има възел/материал
  // „заготовка Италия“ (не по името на механизма!); „45 градуса“ = изброените
  // кодове + „45 градуса" в името; „МПК"; „Други".
  const ITALY_RX = /заготовка[\s‐-―-]*италия/;
  const hasItalyBlank = pid => {
    if (!pid || typeof ERP === "undefined" || !ERP.linesByProduct) return false;
    let found = false;
    (function walk(id, anc) {
      if (found) return;
      (ERP.linesByProduct[id] || []).forEach(l => {
        if (found) return;
        if (l.material_id) {
          const mm = (ERP.matById && ERP.matById[l.material_id]) || {};
          if (ITALY_RX.test(String(mm.name || "").toLowerCase())) { found = true; return; }
        }
        if (l.child_product_id && !anc.has(l.child_product_id)) {
          const c = (ERP.prodById && ERP.prodById[l.child_product_id]) || {};
          if (ITALY_RX.test(String(c.name || "").toLowerCase())) { found = true; return; }
          walk(l.child_product_id, new Set([...anc, l.child_product_id]));
        }
      });
    })(pid, new Set([pid]));
    return found;
  };
  const pidOfCode = code => {
    if (!code || typeof ERP === "undefined" || !Array.isArray(ERP.products)) return null;
    const hits = ERP.products.filter(p => String(p.code || "").trim() === String(code));
    return hits.length === 1 ? hits[0].id : null;
  };
  const MECH45 = new Set(["101102", "101003", "101104", "101101"]);
  const mechGroupOf = d => {
    const t = [...d.texts].join(" ").toLowerCase();
    if (MECH45.has(String(d.code))) return "45 градуса";
    const pid = d.pid || pidOfCode(d.code);
    if (hasItalyBlank(pid) || ITALY_RX.test(t)) return "Италия (заготовка Италия)";
    if (/45\s*[‐-―-]?\s*градус/.test(t)) return "45 градуса";
    // МПК = абревиатурата или ТОЧНО „механизъм потапящ малък с крак“
    // (Данко, 01.12.2026). Другите потапящи (напр. „Потапящ НИКОЛЕТИ
    // с крак“) са към „Други“.
    if (/мпк|\bmpk\b/i.test(t) || /механизъм\s+потапящ\s+малък\s+с\s+крак/.test(t)) return "МПК";
    return "Други";
  };
  const GROUP_ORDER = ["Италия (заготовка Италия)", "45 градуса", "МПК", "Други"];
  const models = Object.entries(byModel).sort((a, b) => b[1].qty - a[1].qty);
  const byGroup = {};
  models.forEach(([m, d]) => {
    const g = mechGroupOf(d);
    (byGroup[g] = byGroup[g] || []).push([m, d]);
  });
  const groups = GROUP_ORDER.filter(g => byGroup[g] && byGroup[g].length).map(g => ({
    name: g, items: byGroup[g], qty: byGroup[g].reduce((s, [, d]) => s + d.qty, 0),
  }));
  const totQty = rows.reduce((s, r) => s + r.qty, 0);
  // ПОДРЕДБА „ПО ЗАЯВКИ“ (Данко, 16.12.2026): същите редове, групирани по
  // заявка — №, клиент, срок, и моделите ѝ отдолу.
  const mode2 = mode === "orders" ? "orders" : (mode === "dest" ? "dest" : "models");
  const byOrder = new Map();
  rows.forEach(r => {
    const k = String(r.id);
    const g = byOrder.get(k) || { no: String(r.no), client: r.client, deadline: r.deadline, id: r.id, qty: 0, items: [] };
    g.qty += r.qty;
    g.items.push(r);
    byOrder.set(k, g);
  });
  const orderGroups = [...byOrder.values()].sort((a, b) =>
    a.no.localeCompare(b.no, "bg", { numeric: true }) || a.client.localeCompare(b.client, "bg"));
  const ordersHtml = `
    <h4 class="erp-group-head">По заявки</h4>
    <div class="pay-scroll"><table class="report-table erp-table corep-table">
      <thead><tr><th>Модел</th><th class="num">Бройка (остава)</th><th>В производство</th></tr></thead>
      <tbody>${orderGroups.map(g => `
        <tr class="corep-prod"><td colspan="3">📋 №${escapeHtml(g.no)} · ${escapeHtml(g.client)}<span class="corep-meta">${g.items.length} ${g.items.length === 1 ? "модел" : "модела"} · <b>${erpNum(g.qty)}</b> бр. · срок ${erpDMY(g.deadline) || "—"} <button class="btn btn-small" data-mopen="${escapeAttr(String(g.id))}" style="margin-left:8px">Отвори →</button></span></td></tr>
        ${g.items.map(r => `<tr>
          <td data-label="Модел" style="padding-left:22px">${escapeHtml(r.model)}${r.alias ? `<div class="erp-muted" style="font-size:11.5px" title="Името, записано в заявката (вероятно клиентското — от AI импорта)">при клиента: ${escapeHtml(r.alias)}</div>` : ""}</td>
          <td class="num" data-label="Бройка"><b>${erpNum(r.qty)}</b>${r.qty !== r.total ? ` <span class="erp-muted">от ${erpNum(r.total)}</span>` : ""}</td>
          <td data-label="В производство">${prodCell(r)}</td>
        </tr>`).join("")}`).join("")}</tbody>
    </table></div>`;
  // ПОДРЕДБА „ПО ДЕСТИНАЦИИ“ (Данко, 16.12.2026): consignee-градът на
  // заявката — Matera и Montebelluna на САМАК са различни товари, трябва
  // да се гледат поотделно. Пощенският код се маха за ключа и етикета.
  const destOf = o => {
    const raw = String(((o || {}).consignee || {}).city || "").trim();
    const label = raw.replace(/^[\s\d,.\-]+/, "").replace(/[\s,]+$/, "");
    if (!label) return { key: "~none", label: "Без дестинация" };
    return { key: label.replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim().toLowerCase(), label };
  };
  const destByOrder = {};
  current.forEach(o => { destByOrder[String(o.id)] = destOf(o); });
  const byDest = new Map();
  rows.forEach(r => {
    const di = destByOrder[String(r.id)] || { key: "~none", label: "Без дестинация" };
    const d = byDest.get(di.key) || { label: di.label, orders: new Set(), models: new Map(), qty: 0 };
    d.orders.add(String(r.id));
    d.qty += r.qty;
    const m = d.models.get(r.model) || { qty: 0, launchedQty: 0, totQty: 0, nos: new Set(), clients: {} };
    m.qty += r.qty; m.launchedQty += Math.min(r.launched, r.total); m.totQty += r.total;
    if (r.no && r.no !== "—") m.nos.add(String(r.no));
    m.clients[r.client] = (m.clients[r.client] || 0) + r.qty;
    d.models.set(r.model, m);
    byDest.set(di.key, d);
  });
  const destGroups = [...byDest.values()].sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label, "bg"));
  const destHtml = `
    <h4 class="erp-group-head">По дестинации</h4>
    <div class="pay-scroll"><table class="report-table erp-table corep-table">
      <thead><tr><th>Модел</th><th class="num">Общо бройки</th><th>В производство</th><th>Заявка №</th><th>За кого</th></tr></thead>
      <tbody>${destGroups.map(d => `
        <tr class="corep-prod"><td colspan="5">🗺 ${escapeHtml(d.label)}<span class="corep-meta">${d.models.size} ${d.models.size === 1 ? "модел" : "модела"} · <b>${erpNum(d.qty)}</b> бр. · ${d.orders.size} ${d.orders.size === 1 ? "заявка" : "заявки"}</span></td></tr>
        ${[...d.models.entries()].sort((a, b) => b[1].qty - a[1].qty).map(([mn, m]) => `<tr>
          <td data-label="Модел" style="padding-left:22px">${escapeHtml(mn)}</td>
          <td class="num" data-label="Бройки"><b>${erpNum(m.qty)}</b></td>
          <td data-label="В производство">${gProdCell(m)}</td>
          <td data-label="Заявка №" style="white-space:nowrap"><b>${[...m.nos].sort((a, b) => a.localeCompare(b, "bg", { numeric: true })).map(n2 => "№" + escapeHtml(n2)).join(" · ") || "—"}</b></td>
          <td data-label="За кого">${Object.entries(m.clients).sort((a, b) => b[1] - a[1]).map(([c, q2]) => `${escapeHtml(c)} (${erpNum(q2)})`).join(" · ")}</td>
        </tr>`).join("")}`).join("")}</tbody>
    </table></div>`;
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="comech-back">← Назад</button>
      <span class="erp-count">⚙ Механизми по текущите заявки</span>
      <button class="btn btn-small${mode2 === "models" ? " btn-primary" : ""}" id="comech-by-models">📂 По модели</button>
      <button class="btn btn-small${mode2 === "orders" ? " btn-primary" : ""}" id="comech-by-orders">📋 По заявки</button>
      <button class="btn btn-small${mode2 === "dest" ? " btn-primary" : ""}" id="comech-by-dest" title="Групирано по мястото на доставка (Consignee-града от заявката) — напр. Matera и Montebelluna поотделно">🗺 По дестинации</button>
      <span class="spacer"></span>
      <span class="erp-count"><b>${models.length}</b> модела · <b>${erpNum(totQty)}</b> бр. общо</span>
    </div>
    <p class="hint" style="margin:4px 0 8px">Механизмите от незавършените заявки; бройката е ОСТАВАЩАТА за доставяне. „В производство“ (по Цеховете): ✅ пуснато · ◔ частично · ✖ не е пускано.</p>
    ${rows.length ? (mode2 === "orders" ? ordersHtml : mode2 === "dest" ? destHtml : `
    <h4 class="erp-group-head">По групи и модели</h4>
    <div class="pay-scroll"><table class="report-table erp-table corep-table">
      <thead><tr><th>Модел</th><th class="num">Общо бройки</th><th>В производство</th><th>Заявка №</th><th>За кого</th></tr></thead>
      <tbody>${groups.map(g => `
        <tr class="corep-prod"><td colspan="5">📂 ${escapeHtml(g.name)}<span class="corep-meta">${g.items.length} ${g.items.length === 1 ? "модел" : "модела"} · <b>${erpNum(g.qty)}</b> бр.</span></td></tr>
        ${g.items.map(([m, d]) => `<tr>
          <td data-label="Модел" style="padding-left:22px"><b>${escapeHtml(m)}</b></td>
          <td class="num" data-label="Бройки"><b>${erpNum(d.qty)}</b></td>
          <td data-label="В производство">${gProdCell(d)}</td>
          <td data-label="Заявка №" style="white-space:nowrap"><b>${[...d.nos].sort((a, b) => a.localeCompare(b, "bg", { numeric: true })).map(n2 => "№" + escapeHtml(n2)).join(" · ") || "—"}</b></td>
          <td data-label="За кого">${Object.entries(d.clients).sort((a, b) => b[1] - a[1]).map(([c, q]) => `${escapeHtml(c)} (${erpNum(q)})`).join(" · ")}</td>
        </tr>`).join("")}`).join("")}</tbody>
    </table></div>
    <h4 class="erp-group-head" style="margin-top:14px">Всички редове</h4>
    <div class="pay-scroll"><table class="report-table erp-table corep-table">
      <thead><tr><th>Модел</th><th>Клиент</th><th class="num">Бройка (остава)</th><th>В производство</th><th>Заявка №</th><th>Срок</th><th></th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td data-label="Модел">${escapeHtml(r.model)}${r.alias ? `<div class="erp-muted" style="font-size:11.5px" title="Името, записано в заявката (вероятно клиентското — от AI импорта)">при клиента: ${escapeHtml(r.alias)}</div>` : ""}</td>
        <td data-label="Клиент">${escapeHtml(r.client)}</td>
        <td class="num" data-label="Бройка"><b>${erpNum(r.qty)}</b>${r.qty !== r.total ? ` <span class="erp-muted">от ${erpNum(r.total)}</span>` : ""}</td>
        <td data-label="В производство">${prodCell(r)}</td>
        <td data-label="Заявка" style="white-space:nowrap"><b>№${escapeHtml(String(r.no))}</b></td>
        <td data-label="Срок">${erpDMY(r.deadline) || "—"}</td>
        <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-mopen="${escapeAttr(String(r.id))}">Отвори →</button></td>
      </tr>`).join("")}</tbody>
    </table></div>`) : `<p class="report-empty">В текущите заявки няма редове-механизми.</p>`}`;
  v.querySelector("#comech-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  const mSwitch = (id, m2) => { const b = v.querySelector(id); if (b) b.addEventListener("click", () => erpCOMechView(v, onBack, m2)); };
  mSwitch("#comech-by-models", "models");
  mSwitch("#comech-by-orders", "orders");
  mSwitch("#comech-by-dest", "dest");
  v.querySelectorAll("[data-mopen]").forEach(b => b.addEventListener("click", () => erpOpenCO(b.dataset.mopen)));
}

/* ---------- 🔁 Повтарящи се продукти по поръчки (Данко, 16.12.2026) ----------
   Едно и също изделие, поръчано в ДВЕ или повече РАЗЛИЧНИ незавършени
   заявки — от един и същ клиент или от различни (напр. САМАК със Slide
   Tom, ЕГТ). Отваря се В ЕКРАНА на раздела, с „← Назад“; бройките са
   ОСТАВАЩИТЕ за доставяне. Режим „👪 Подобни“: продукти от едно
   СЕМЕЙСТВО — еднакво име, щом се махнат размерите/числата (Slide Tom
   C600 и Slide Tom C750 са два кода, но едно семейство). Падащото
   „Клиент“ изброява САМО клиентите, при които има повторения в
   текущия режим (Данко, 16.12.2026). Филтрите се помнят, докато е
   отворена Системата. */
let erpCORepMode = "same", erpCORepClient = "", erpCORepQ = "";
async function erpCORepeatView(v, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}   // ERP.prodById за нашите имена
  const left = l => { const q = erpToNum(l.qty) || 0; return Math.max(0, q - Math.min(Math.max(0, Number(l.delivered) || 0), q)); };
  const current0 = (erpCOList || []).filter(o => !erpCODoneish(o));
  const mode = erpCORepMode === "fam" ? "fam" : "same";
  // СЕМЕЙСТВО: името без частите с цифри и без мерните единици —
  // „Slide Tom C600“ и „Slide Tom C750“ → „slide tom“.
  const UNIT_RX = /^(мм|см|м|mm|cm|m|бр|br|pcs|ф|х|x)\.?$/i;
  const famSplit = nm => String(nm || "")
    .replace(/[„“”"'’()\[\],;:·•]/g, " ")
    .split(/[\s\/\-–—]+/)
    .filter(t => t && !/\d/.test(t) && !UNIT_RX.test(t));
  // Групиране по изделие. Ключът: кодът, иначе продуктът от каталога,
  // иначе името — както в „⚙ Механизми“: AI импортът понякога записва
  // КЛИЕНТСКОТО име, затова един и същ продукт не се брои по името.
  const buildGroups = list => {
    const bp = new Map();
    list.forEach(o => (o.lines || []).forEach(l => {
      if (left(l) <= 0) return;   // изцяло доставените редове не влизат
      const code = String(l.code || "").trim();
      const name = String(l.name || "").trim();
      const key = code ? "c" + code : (l.productId ? "p" + l.productId : "~" + name.toLowerCase());
      const g = bp.get(key) || { code: "", pid: null, prodName: "", counts: {}, qty: 0, total: 0, orders: new Map(), clients: new Set() };
      if (!g.code && code) g.code = code;
      if (!g.pid && l.productId) g.pid = l.productId;
      if (g.pid && !g.prodName && typeof ERP !== "undefined" && ERP.prodById && ERP.prodById[g.pid]) g.prodName = String(ERP.prodById[g.pid].name || "").trim();
      if (name) g.counts[name] = (g.counts[name] || 0) + 1;
      g.qty += left(l); g.total += erpToNum(l.qty) || 0;
      const ok = String(o.id);
      const og = g.orders.get(ok) || { id: o.id, no: String(o.ourNo || "—"), client: o.clientName || "—", deadline: o.deadline || "", qty: 0, total: 0 };
      og.qty += left(l); og.total += erpToNum(l.qty) || 0;
      g.orders.set(ok, og);
      g.clients.add(o.clientName || "—");
      bp.set(key, g);
    }));
    bp.forEach(g => {
      if (!g.prodName) {   // без продукт от каталога: най-често срещаното КИРИЛСКО име
        const names = Object.entries(g.counts);
        const cyr = names.filter(([n2]) => /[А-Яа-я]/.test(n2));
        const pick = (cyr.length ? cyr : names).sort((a, b) => b[1] - a[1]);
        g.prodName = (pick[0] && pick[0][0]) || "—";
      }
      g.list = [...g.orders.values()].sort((a, b) => a.no.localeCompare(b.no, "bg", { numeric: true }));
    });
    return bp;
  };
  const famKeyOf = g => famSplit(g.prodName).join(" ").toLowerCase();
  // Има ли ГРУПА от групи повторение в дадения режим?
  const hasRepeats = bp => {
    if (mode === "same") return [...bp.values()].some(g => g.orders.size >= 2);
    const cnt = {};
    bp.forEach(g => { const fk = famKeyOf(g); if (fk) cnt[fk] = (cnt[fk] || 0) + 1; });
    return Object.values(cnt).some(n => n >= 2);
  };
  // В падащото „Клиент“ — САМО клиентите с повторения в ТОЗИ режим.
  const clientOpts = [...new Set(current0.map(o => o.clientName).filter(Boolean))]
    .filter(c => hasRepeats(buildGroups(current0.filter(o => o.clientName === c))))
    .sort((a, b) => a.localeCompare(b, "bg"));
  if (erpCORepClient && !clientOpts.includes(erpCORepClient)) erpCORepClient = "";
  // Филтърът по клиент действа ПРЕДИ броенето: „повтарящи се при САМАК“ =
  // продукт в две или повече заявки НА САМАК.
  const byProd = buildGroups(erpCORepClient ? current0.filter(o => o.clientName === erpCORepClient) : current0);
  // Търсачката по продукт гледа кода, нашето име И записаните в заявките
  // имена (вкл. клиентските от AI импорта, напр. „SLITTA…“).
  const q = String(erpCORepQ || "").trim().toLowerCase();
  const gMatch = g => !q || (g.code + " " + g.prodName + " " + Object.keys(g.counts).join(" ")).toLowerCase().includes(q);
  // Общите парчета HTML: лентата на продукт и редовете на заявките му.
  const prodBanner = (g, cls) => `<tr class="${cls}"><td colspan="5">📦 <span class="dp-code" data-code="${escapeAttr(g.code)}"${g.pid ? ` data-pid="${escapeAttr(String(g.pid))}"` : ""} title="Посочи за чертежа">${g.code ? `<b>${escapeHtml(g.code)}</b> · ` : ""}${escapeHtml(g.prodName)}</span><span class="corep-meta">${g.list.length} ${g.list.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(g.qty)}</b> бр.${erpCORepClient ? "" : " · " + [...g.clients].map(c => escapeHtml(c)).join(", ")}</span></td></tr>`;
  const orderRows = g => g.list.map(x => `<tr>
          <td data-label="Заявка №" class="corep-ind"><b>№${escapeHtml(x.no)}</b></td>
          <td data-label="Клиент">${escapeHtml(x.client)}</td>
          <td class="num" data-label="Бройка"><b>${erpNum(x.qty)}</b>${x.qty !== x.total ? ` <span class="erp-muted">от ${erpNum(x.total)}</span>` : ""}</td>
          <td data-label="Срок">${erpDMY(x.deadline) || `<span class="erp-muted">—</span>`}</td>
          <td class="erp-row-actions" data-label=""><button class="btn btn-small" data-ropen="${escapeAttr(String(x.id))}">Отвори →</button></td>
        </tr>`).join("");
  let bodyHtml = "", countHtml = "", emptyText = "";
  if (mode === "same") {
    // Повтарящ се = среща се в ДВЕ или повече различни заявки
    // (два реда в ЕДНА и съща заявка не го правят повтарящ се).
    const reps = [...byProd.values()].filter(g => g.orders.size >= 2 && gMatch(g));
    reps.sort((a, b) => b.orders.size - a.orders.size || b.qty - a.qty || a.prodName.localeCompare(b.prodName, "bg"));
    const totOrders = new Set();
    reps.forEach(g => g.list.forEach(x => totOrders.add(String(x.id))));
    countHtml = `<b>${reps.length}</b> ${reps.length === 1 ? "продукт" : "продукта"} · в <b>${totOrders.size}</b> заявки`;
    bodyHtml = reps.map(g => prodBanner(g, "corep-prod") + orderRows(g)).join("");
    emptyText = "Няма продукт, който да се среща в две или повече незавършени заявки" + (erpCORepClient || q ? " при тези филтри." : ".");
  } else {
    // Семейство се показва само с ДВА или повече различни продукта (кода).
    const fams = new Map();
    byProd.forEach(g => {
      const fk = famKeyOf(g);
      if (!fk) return;   // име само от цифри/размери — няма семейство
      const f = fams.get(fk) || { label: famSplit(g.prodName).join(" "), prods: [], qty: 0, orders: new Set(), clients: new Set() };
      f.prods.push(g); f.qty += g.qty;
      g.list.forEach(x => f.orders.add(String(x.id)));
      g.clients.forEach(c => f.clients.add(c));
      fams.set(fk, f);
    });
    const famList = [...fams.values()].filter(f => f.prods.length >= 2 && (!q || f.label.toLowerCase().includes(q) || f.prods.some(gMatch)));
    famList.forEach(f => f.prods.sort((a, b) => String(a.code).localeCompare(String(b.code), "bg", { numeric: true })));
    famList.sort((a, b) => b.prods.length - a.prods.length || b.qty - a.qty || a.label.localeCompare(b.label, "bg"));
    const totProds = famList.reduce((s, f) => s + f.prods.length, 0);
    countHtml = `<b>${famList.length}</b> ${famList.length === 1 ? "семейство" : "семейства"} · <b>${totProds}</b> продукта`;
    bodyHtml = famList.map(f => `
        <tr class="corep-fam"><td colspan="5">👪 ${escapeHtml(f.label)}<span class="corep-meta">${f.prods.length} продукта · ${f.orders.size} ${f.orders.size === 1 ? "заявка" : "заявки"} · <b>${erpNum(f.qty)}</b> бр.${erpCORepClient ? "" : " · " + [...f.clients].map(c => escapeHtml(c)).join(", ")}</span></td></tr>
        ${f.prods.map(g => prodBanner(g, "corep-sub") + orderRows(g)).join("")}`).join("");
    emptyText = "Няма семейство с два или повече подобни продукта в незавършените заявки" + (erpCORepClient || q ? " при тези филтри." : ".");
  }
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="corep-back">← Назад</button>
      <span class="erp-count">🔁 Повтарящи се продукти</span>
      <button class="btn btn-small${mode === "same" ? " btn-primary" : ""}" id="corep-same" title="Един и същ продукт (код) в две или повече различни заявки">🔁 Еднакви</button>
      <button class="btn btn-small${mode === "fam" ? " btn-primary" : ""}" id="corep-fam" title="Продукти от едно семейство — еднакво име, различни размери/кодове (напр. Slide Tom C600 и C750)">👪 Подобни</button>
      <label class="erp-inline" title="Само клиентите, при които има повторения в този режим">Клиент
        <select id="corep-fclient"><option value="">Всички (${clientOpts.length})</option>${clientOpts.map(c => `<option ${c === erpCORepClient ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}</select>
      </label>
      <input type="search" id="corep-q" placeholder="🔎 продукт / код… (Enter)" value="${escapeAttr(erpCORepQ)}" autocomplete="off" style="width:180px;flex:0 1 auto" />
      <span class="spacer"></span>
      <span class="erp-count">${countHtml}</span>
    </div>
    <p class="hint" style="margin:4px 0 8px">Бройката е ОСТАВАЩАТА за доставяне — изцяло доставените редове и завършените заявки не влизат. Посочи името на продукта за чертежа.</p>
    ${bodyHtml ? `<div class="pay-scroll"><table class="report-table erp-table corep-table">
      <thead><tr><th>Заявка №</th><th>Клиент</th><th class="num">Бройка (остава)</th><th>Срок</th><th></th></tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table></div>` : `<p class="report-empty">${emptyText}</p>`}`;
  v.querySelector("#corep-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  const rr = () => erpCORepeatView(v, onBack);
  const sameB = v.querySelector("#corep-same");
  if (sameB) sameB.addEventListener("click", () => { erpCORepMode = "same"; rr(); });
  const famB = v.querySelector("#corep-fam");
  if (famB) famB.addEventListener("click", () => { erpCORepMode = "fam"; rr(); });
  const fClient = v.querySelector("#corep-fclient");
  if (fClient) fClient.addEventListener("change", e => { erpCORepClient = e.target.value; rr(); });
  const qEl = v.querySelector("#corep-q");
  if (qEl) {
    if (typeof uiSearchEnter === "function") uiSearchEnter(qEl, val => { erpCORepQ = val; rr(); });
    else qEl.addEventListener("keydown", e => { if (e.key === "Enter") { erpCORepQ = qEl.value; rr(); } });
  }
  v.querySelectorAll("[data-ropen]").forEach(b => b.addEventListener("click", () => erpOpenCO(b.dataset.ropen)));
}

/* ---------- 🚚 Разгъване в „По плана“ (Данко, 14.12.2026) ----------
   В подредбата „По плана“ кликът върху заявка НЕ отваря формата, а я
   разгъва на място: изделията от заявката (поръчано/доставено) и докъде
   е стигнало производството — всяка пусната верига с операциите ѝ по
   цехове и готово/всичко. „Отвори →“ продължава да отваря заявката. */
let CO_PROG_TASKS = null, CO_PROG_AT = 0;
async function erpCOProgTasks() {
  const now = Date.now();
  if (CO_PROG_TASKS && now - CO_PROG_AT < 60000) return CO_PROG_TASKS;
  const { data } = await erpSelectAll("tasks", "data,done", "data->source->>flow", "true");
  CO_PROG_TASKS = data || []; CO_PROG_AT = now;
  return CO_PROG_TASKS;
}
async function erpCOProgressHtml(o) {
  const sid = String(o.id);
  let tasks = [];
  try { tasks = await erpCOProgTasks(); } catch (e) { return `<p class="erp-error" style="margin:6px 0">Задачите не се заредиха: ${escapeHtml(e.message || String(e))}</p>`; }
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}   // ERP.matById за „чака материал“
  // Веригите на ТАЗИ заявка, групирани по изделие (възел): операциите по ред.
  // SERIES индексът (по seriesKey, от ВСИЧКИ задачи) храни проверката на
  // сглобките: gate ключовете сочат завършващата операция на всеки възел.
  const chains = {}, SERIES = {};
  tasks.forEach(r => {
    const d = r.data || {}, src = d.source || {};
    if (src.kind !== "series") return;
    if (src.seriesKey) SERIES[String(src.seriesKey)] = { made: Number(d.produced) || 0, code: String(src.code || d.code || ""), name: String(src.product || d.product || "") };
    const me = (src.orders || []).find(x => String((x && x.id) || "") === sid);
    if (!me) return;
    const key = String(src.pid != null ? src.pid : (src.code || d.code || "?"));
    const g = chains[key] = chains[key] || { code: String(src.code || d.code || ""), name: String(src.product || d.product || ""), role: src.role || "", share: 0, shared: false, ops: [] };
    if ((src.orders || []).length > 1) g.shared = true;
    const sq = Number(me.qty) || 0; if (sq > g.share) g.share = sq;
    g.ops.push({ step: Number(src.step) || 0, op: String(d.operation || ""), ws: String(d.workshop || ""), qty: Number(d.qty) || 0, made: Number(d.produced) || 0, done: !!r.done,
      gate: Array.isArray(src.gate) ? src.gate : null, mats: Array.isArray(src.materials) ? src.materials : null });
  });
  Object.values(chains).forEach(g => g.ops.sort((a, b) => a.step - b.step));
  const chainKeys = Object.keys(chains).sort((a, b) =>
    (chains[a].role === "final" ? 0 : 1) - (chains[b].role === "final" ? 0 : 1) ||
    chains[a].code.localeCompare(chains[b].code, "bg", { numeric: true }));
  const opChip = s => {
    const ok = s.done || (s.qty > 0 && s.made >= s.qty);
    const col = ok ? "#15803d" : (s.made > 0 ? "#b45309" : "#64748b");
    return `<span style="white-space:nowrap;color:${col}">${escapeHtml(s.op)} <span class="erp-muted">(${escapeHtml(s.ws)})</span>: <b>${erpNum(s.made)}/${erpNum(s.qty)}</b>${ok ? " ✓" : ""}</span>`;
  };
  // ЗАЩО СТОИ (Данко, 14.12.2026): първата незавършена операция на веригата +
  // какво ѝ липсва — възли за сглобката (gate), предишната операция, материал
  // в склада. Ако нищо не липсва — „ред е на цех …“.
  const r2 = x => Math.round(x * 100) / 100;
  const reasonOf = g => {
    const pend = g.ops.find(s => !(s.done || (s.qty > 0 && s.made >= s.qty)));
    if (!pend) return `<span style="color:#15803d">✅ всичко по веригата е готово</span>`;
    const i = g.ops.indexOf(pend);
    const left = Math.max(0, pend.qty - pend.made);
    if (pend.gate && pend.gate.length) {   // сглобка: чака ли възлите?
      const waits = [];
      pend.gate.forEach(ge => {
        const pt = SERIES[String(ge.key)];
        const have = (pt ? pt.made : 0) + (Number(ge.stock) || 0);
        const need = pend.qty * (Number(ge.per) || 1);
        if (have + 1e-9 < need) waits.push(`${pt ? `<b>${escapeHtml(pt.code)}</b> ${escapeHtml(pt.name)}` : escapeHtml(String(ge.key).split("¦")[0])} — готови ${erpNum(have)} от ${erpNum(need)}`);
      });
      if (waits.length) return `<span style="color:#b91c1c">⏸ „${escapeHtml(pend.op)}“ чака ВЪЗЛИТЕ за сглобката: ${waits.join(" · ")}</span>`;
    }
    if (i > 0) {   // чака ли предишната операция?
      const prev = g.ops[i - 1];
      const avail = Math.max(0, prev.made - pend.made);
      if (avail <= 0) return `<span style="color:#b91c1c">⏸ „${escapeHtml(pend.op)}“ (${escapeHtml(pend.ws)}) чака „${escapeHtml(prev.op)}“ (${escapeHtml(prev.ws)}) — там са готови ${erpNum(prev.made)} от ${erpNum(prev.qty)}</span>`;
      return `<span style="color:#2563eb">▶ може да продължи: ${erpNum(avail)} бр. чакат цех ${escapeHtml(pend.ws)} за „${escapeHtml(pend.op)}“</span>`;
    }
    if (pend.mats && pend.mats.length && typeof ERP !== "undefined" && ERP.matById) {   // първа операция: материалът?
      const miss = [];
      pend.mats.forEach(mm => {
        const m = ERP.matById[mm.mid] || ERP.matById[Number(mm.mid)];
        const need = left * (Number(mm.per) || 0);
        if (m && need > 0 && (Number(m.stock) || 0) + 1e-9 < need) miss.push(`${escapeHtml(m.name || "материал " + mm.mid)} — има ${erpNum(r2(Number(m.stock) || 0))}, трябват ${erpNum(r2(need))} ${escapeHtml(m.unit || "")}`);
      });
      if (miss.length) return `<span style="color:#b91c1c">⏸ чака МАТЕРИАЛ: ${miss.join(" · ")}</span>`;
    }
    const base = pend.made > 0
      ? `▶ работи се: „${escapeHtml(pend.op)}“ (${escapeHtml(pend.ws)}) — готови ${erpNum(pend.made)} от ${erpNum(pend.qty)}`
      : `▶ не е започната — ред е на цех ${escapeHtml(pend.ws)} („${escapeHtml(pend.op)}“)${pend.mats && pend.mats.length ? ", материалът е наличен" : ""}`;
    const nxt = g.ops[i + 1];
    const navail = nxt ? Math.max(0, pend.made - nxt.made) : 0;
    return `<span style="color:#2563eb">${base}${nxt && navail > 0 ? ` · „${escapeHtml(nxt.op)}“ (${escapeHtml(nxt.ws)}) може да продължи с ${erpNum(navail)} бр.` : ""}</span>`;
  };
  const chainBlock = g => `
    <div style="margin:3px 0">
      <b>${escapeHtml(g.code)}</b> ${escapeHtml(g.name)} <span class="erp-muted">· дял на заявката: ${erpNum(g.share)} бр.${g.shared ? " · обща серия с други заявки (бройките по операциите са общите)" : ""}</span><br>
      <span style="font-size:12.5px">${g.ops.map(opChip).join(' <span class="erp-muted">→</span> ')}</span>
      <div style="font-size:12.5px;margin-top:1px">${reasonOf(g)}</div>
    </div>`;
  // ПО ИЗДЕЛИЯ (Данко, 14.12.2026): всеки ред от заявката носи СВОИТЕ вериги —
  // тази на самото изделие + възлите от рецептата му. Клик на реда ги разгъва.
  const allDone = g => g.ops.every(s => s.done || (s.qty > 0 && s.made >= s.qty));
  const usedKeys = new Set();
  const lineKeys = (o.lines || []).map(l => {
    const pid0 = l.productId || null;
    const set = new Set();
    if (pid0 != null) {
      set.add(String(pid0));
      if (typeof ERP !== "undefined" && ERP.linesByProduct) {
        (function walk(pid, anc, depth) {
          if (depth > 6) return;
          (ERP.linesByProduct[pid] || []).forEach(rl => {
            const cid = rl.child_product_id;
            if (!cid || anc.has(cid)) return;
            set.add(String(cid));
            walk(cid, new Set([...anc, cid]), depth + 1);
          });
        })(pid0, new Set([pid0]), 0);
      }
    }
    const lc = String(l.code || "").trim();
    const ks = chainKeys.filter(k => set.has(k) || (lc && chains[k].code === lc));
    // Веригата на САМОТО изделие най-отгоре, после възлите по код.
    ks.sort((a, b) => ((chains[a].code === lc || (pid0 != null && a === String(pid0))) ? 0 : 1) - ((chains[b].code === lc || (pid0 != null && b === String(pid0))) ? 0 : 1));
    ks.forEach(k => usedKeys.add(k));
    return ks;
  });
  const linesHtml = (o.lines || []).map((l, i) => {
    const q = erpToNum(l.qty) || 0, dl = Math.min(Math.max(0, Number(l.delivered) || 0), q);
    const ks = lineKeys[i];
    const state = !ks.length
      ? `<span class="erp-muted" title="Няма пуснати задачи за това изделие">—</span>`
      : (ks.every(k => allDone(chains[k])) ? `<span style="color:#15803d;font-weight:700">✅ готово ▾</span>`
        : (ks.some(k => reasonOf(chains[k]).indexOf("⏸") >= 0) ? `<span style="color:#b91c1c;font-weight:700">⏸ стои — виж защо ▾</span>`
          : `<span style="color:#2563eb;font-weight:700">▶ върви ▾</span>`));
    return `<tr class="erp-clickable" data-progline="${i}" title="Клик: напредъкът на ТОВА изделие по цеховете — и защо стои">
      <td data-label="Код" style="white-space:nowrap"><b>${escapeHtml(l.code || "—")}</b></td>
      <td data-label="Изделие">${escapeHtml(l.name || "")}</td>
      <td class="num" data-label="Поръчани">${erpNum(q)}</td>
      <td class="num" data-label="Доставени">${dl ? erpNum(dl) : "—"}${dl && dl >= q ? " ✅" : ""}</td>
      <td data-label="Производство">${state}</td>
    </tr>
    <tr class="co-prog-sub" data-sub="${i}" style="display:none"><td colspan="5" style="background:#fff">${ks.length
      ? ks.map(k => chainBlock(chains[k])).join("")
      : `<p class="erp-muted" style="margin:4px 0">Няма пуснато производство за това изделие (или е покрито от склада / външна доставка).</p>`}</td></tr>`;
  }).join("");
  const rest = chainKeys.filter(k => !usedKeys.has(k));
  return `
    <div style="padding:6px 4px 2px">
      <table class="report-table erp-table" style="margin:0 0 4px"><thead><tr><th>Код</th><th>Изделие</th><th class="num">Поръчани</th><th class="num">Доставени</th><th>Производство</th></tr></thead><tbody>${linesHtml}</tbody></table>
      ${rest.length ? `<div style="font-weight:700;margin:6px 0 2px">🏭 Други вериги по заявката (извън рецептите на редовете)</div>${rest.map(k => chainBlock(chains[k])).join("")}` : ""}
    </div>`;
}
function erpCOPlanRowToggle(tr) {
  const next = tr.nextElementSibling;
  if (next && next.classList.contains("co-prog-row")) { next.remove(); return; }
  // Други отворени разгъвания се затварят — едно по едно е по-прегледно.
  const tb = tr.parentElement;
  if (tb) tb.querySelectorAll("tr.co-prog-row").forEach(x => x.remove());
  const o = (erpCOList || []).find(x => String(x.id) === String(tr.dataset.id));
  if (!o) return;
  const det = document.createElement("tr");
  det.className = "co-prog-row";
  det.innerHTML = `<td colspan="11" style="background:#f8fafc"><p class="erp-loading" style="margin:6px 0">Гледам докъде е стигнало производството…</p></td>`;
  tr.after(det);
  erpCOProgressHtml(o).then(html => {
    det.firstElementChild.innerHTML = html;
    // Клик върху ред-изделие → разгъва неговите вериги (и „защо стои“).
    det.querySelectorAll("tr[data-progline]").forEach(tr2 => tr2.addEventListener("click", () => {
      const sub = det.querySelector(`tr.co-prog-sub[data-sub="${tr2.dataset.progline}"]`);
      if (sub) sub.style.display = sub.style.display === "none" ? "" : "none";
    }));
  }).catch(e => { det.firstElementChild.innerHTML = `<p class="erp-error" style="margin:6px 0">${escapeHtml((e && e.message) || String(e))}</p>`; });
}

/* ---------- 🛒 „Какво поръчва клиентът“ (Данко, 03.12.2026) ----------
   При РЪЧНО въвеждане на заявка: малък диалог-избор с продуктите на клиента —
   от ценовата му листа + наученото от историята: цена (с новите цени, щом
   датата им е дошла), колко често поръчва, типична бройка, последна заявка.
   ИЗБИРАШ НЯКОЛКО (клик = маркира), „➕ Добави избраните“ ги вкарва в
   заявката с ПРАЗНИ бройки — те се пишат ръчно във формата. AI импортът
   не минава оттук. */
async function erpCOWhatOrders(o) {
  const inp = document.getElementById("co-client");
  const name = ((inp && inp.value) || o.clientName || "").trim();
  if (!name) { alert("Първо избери клиент."); return; }
  o.clientName = name;
  const { wrap, close } = erpDialog(`
    <h3>🛒 Какво поръчва ${escapeHtml(name)}</h3>
    <p class="hint" style="margin:0 0 6px">От ценовата листа и историята на заявките. <b>Клик маркира</b> (може няколко), после „➕ Добави избраните“ ги вкарва в заявката — с цената, но с <b>празна бройка</b>: бройките пишеш ръчно във формата.</p>
    <input type="search" id="cwo-q" placeholder="търси код или име…" autocomplete="off" />
    <div id="cwo-list" class="erp-lp-list" style="max-height:52vh;overflow:auto"><p class="erp-loading">Зареждане…</p></div>
    <div class="erp-dialog-actions"><span class="erp-muted" id="cwo-st"></span><span class="spacer"></span><button class="btn" id="cwo-cancel">Отказ</button><button class="btn btn-primary" id="cwo-add" disabled>➕ Добави избраните</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#cwo-cancel").addEventListener("click", close);
  // Листата на клиента (по id или име) + периодичността от заявките.
  let entries = {};
  try {
    if (typeof erpPLEnsureCache === "function") await erpPLEnsureCache();
    const n = name.toLowerCase();
    const d = (typeof PL_CACHE !== "undefined" && PL_CACHE)
      ? ((o.clientId != null && PL_CACHE[String(o.clientId)]) || Object.values(PL_CACHE).find(x => String(x.clientName || "").trim().toLowerCase() === n))
      : null;
    entries = (d && d.entries) || {};
  } catch (e) {}
  let stats = {};
  try { if (typeof erpPLStats === "function") stats = await erpPLStats(name) || {}; } catch (e) {}
  const pids = new Set(Object.keys(entries));
  Object.keys(stats).forEach(k => { if (k[0] === "p") pids.add(String(k.slice(1))); });
  const rows = [...pids].map(pid => {
    const p = ERP.prodById[pid] || ERP.prodById[Number(pid)] || {};
    if (!p.id) return null;
    const st = stats["p" + pid] || (p.code ? stats["c" + String(p.code).trim().toLowerCase()] : null) || null;
    const price = (typeof erpCOClientPrice === "function") ? erpCOClientPrice(o, p.id) : null;
    return { pid: p.id, code: p.code || "", name: p.name || "", cname: (entries[pid] || {}).cname || "", price: price || 0, st };
  }).filter(Boolean);
  rows.sort((a, b) => String((b.st && b.st.last) || "").localeCompare(String((a.st && a.st.last) || "")) || a.name.localeCompare(b.name, "bg"));
  const listEl = wrap.querySelector("#cwo-list");
  const addBtn = wrap.querySelector("#cwo-add");
  const sel = new Set();
  const updBar = () => {
    addBtn.disabled = !sel.size;
    addBtn.textContent = sel.size ? `➕ Добави избраните (${sel.size})` : "➕ Добави избраните";
    const st2 = wrap.querySelector("#cwo-st");
    if (st2) st2.textContent = sel.size ? `Избрани: ${sel.size}` : "";
  };
  const paint = q => {
    q = (q || "").toLowerCase().trim();
    const vis = rows.filter(r => !q || (r.code + " " + r.name + " " + r.cname).toLowerCase().includes(q));
    listEl.innerHTML = vis.map(r => `<button type="button" class="erp-lp-item" data-pid="${r.pid}" style="${sel.has(r.pid) ? "background:#dcfce7;border-color:#86efac" : ""}">
        <span style="display:inline-block;width:20px">${sel.has(r.pid) ? "✅" : "⬜"}</span><b>${escapeHtml(r.code)}</b> ${escapeHtml(r.name)}${r.cname && r.cname !== r.name ? ` <span class="erp-muted">(при клиента: ${escapeHtml(r.cname)})</span>` : ""}<br>
        <span class="erp-muted" style="padding-left:20px">${r.price ? erpNum(r.price) + " € · " : ""}${r.st ? `${r.st.n} ${r.st.n === 1 ? "заявка" : "заявки"}${r.st.per ? ` · ~на ${r.st.per} дни` : ""} · ~${erpNum(r.st.qty)} бр. · посл. ${erpDMY(r.st.last) || "—"}` : "няма заявки досега (само в листата)"}</span>
      </button>`).join("")
      || `<p class="report-empty">${rows.length ? "Няма съвпадения." : "Този клиент още няма ценова листа и заявки — добави редовете на ръка от формата."}</p>`;
    listEl.querySelectorAll(".erp-lp-item").forEach(btn => btn.addEventListener("click", () => {
      const pid = Number(btn.dataset.pid);
      if (sel.has(pid)) sel.delete(pid); else sel.add(pid);
      paint(wrap.querySelector("#cwo-q").value);
      updBar();
    }));
  };
  paint("");
  updBar();
  wrap.querySelector("#cwo-q").addEventListener("input", e => paint(e.target.value));
  addBtn.addEventListener("click", () => {
    if (!sel.size) return;
    o.lines = o.lines || [];
    // В реда на списъка (последно поръчваните първи); бройката остава ПРАЗНА.
    rows.filter(r => sel.has(r.pid)).forEach(r => {
      const p = ERP.prodById[r.pid] || {};
      o.lines.push({ productId: r.pid, code: p.code || "", name: p.name || "", ourName: p.name || "", clientName: r.cname || "", qty: "", unitPrice: r.price || "" });
    });
    close();
    erpCORefreshLines(o);
  });
}
