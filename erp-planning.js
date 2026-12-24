/* Данко Системс — „🗓 ПЛАНИРАНЕ“ (Данко, 16-17.12.2026).
   Отваря се от началния екран (бутонът „🗓 Планиране“, бившият „🚚 План
   за седмицата“) и от „Заявки от клиенти“. Замени стария План за
   седмицата (loading-plan.js): колоната „План“ в Заявките чете ОТТУК
   (plnOrderPlanInfo). Всяка заявка със СРОК се настанява САМА в
   седмицата на срока си (жълто блокче „авто“ — PLN_AUTO), докато не се
   пипне ръчно. „💾 Запамети“ пази подредбата в app_config
   "planning_draft" (с котва-понеделник, та седмиците да са календарни;
   предишната версия отива в planning_draft_backup) — нищо не тръгва
   към производство/цеховете. „🖨 Принтирай“ работи.
   Устройство: тясна колона с клиентите и заявките им в папки + ЧЕТИРИ
   седмици (с номера на седмицата отгоре); стрелките ◀ ▶ местят кой
   прозорец от седмици се вижда (Данко, 16.12.2026 — края на годината).
   Двоен клик на заявка в папката → квадратче в първата седмица с
   ВСИЧКИ продукти. Клик на квадратче го избира; клик в друга седмица
   го мести (работи и с влачене). ✕ на квадратчето го връща при
   клиента, а ✕ на ОТДЕЛЕН продукт го мести в СЛЕДВАЩАТА седмица —
   така една заявка може да се достави на части (Данко, 16.12.2026). */

let PLN_LINES = {};           // "orderId¦lineIdx" → седмица (число) ИЛИ { седмица: бройка } при разделяне
let PLN_SEL = null;           // избраното квадратче: "orderId¦week"
let PLN_START = 0;            // първата ПОКАЗАНА седмица (стрелките ◀ ▶ я местят)
const PLN_WEEKS = 4;          // по 4 седмици напред (Данко, 16.12.2026)
const PLN_OPEN = new Set();   // отворените клиентски папки
const PLN_PREVIEW = new Set(); // заявки с отворен преглед на продуктите
let PLN_LOADED = false;       // запазеният план е прочетен веднъж
let PLN_SAVED_AT = null;      // кога е запазен за последно (ISO)
let PLN_SEQ = {};             // седмица → [orderId, …]: ръчната подредба в колоната
let PLN_DRAG_T = 0;           // влачене над ◀ ▶: кога прозорецът се мести за последно
let PLN_WGROUP = false;       // екранът на седмицата: групирай заявките по клиент
// АВТОМАТИЧНОТО НАСТАНЯВАНЕ (Данко, 17.12.2026): orderId → true значи
// „настанена сама по срока“ (жълтеникаво блокче „авто“); false значи
// „пипната/махната ръчно“ — не се настанява повторно. Пази се в черновата.
let PLN_AUTO = {};
// orderId → с колко седмици е изостанала: имаше планирани бройки в седмица,
// която вече МИНА — при зареждане те се преместват в текущата, а тук се
// помни изоставането (за „⚠ изостава“ в Заявки от клиенти).
let PLN_LATE = {};
// Авто-блокче, пипнато ръчно, спира да е „авто“ (цветът се маха).
function plnTouch(id) { if (PLN_AUTO[String(id)]) PLN_AUTO[String(id)] = false; }

// „Остатък“ (Данко, 16.12.2026) = блокче на заявка, която има част и в
// ПО-РАННА седмица. Смята се от самия план — не се пази отделно и затова
// никога не остарява при местене.
function plnIsRem(id, w) {
  id = String(id);
  let minW = Infinity;
  Object.keys(PLN_LINES).forEach(k => {
    if (k.split("¦")[0] !== id) return;
    const v = PLN_LINES[k];
    if (typeof v === "number") minW = Math.min(minW, v);
    else if (v) Object.keys(v).forEach(x => { if ((Number(v[x]) || 0) > 0) minW = Math.min(minW, Number(x)); });
  });
  return Number(w) > minW;
}

/* ОСТАТЪКЪТ ЗА ДОСТАВКА (Данко, 17.12.2026): Продажбите пълнят delivered
   по редовете на заявката; Планирането работи САМО с остатъка
   (поръчано − доставено) — изпратеното не се планира повторно. */
function plnRemQty(l) {
  const q = erpToNum((l || {}).qty) || 0;
  return Math.max(0, q - Math.min(Math.max(0, Number((l || {}).delivered) || 0), q));
}

/* ДВЕ НИВА (Данко, 16.12.2026): един ред може да се достави на ЧАСТИ по
   седмици. PLN_LINES пази число (целият ред в една седмица — старият вид,
   старите чернови се четат без промяна) или { седмица: бройка }. ЖЕЛЯЗНО
   ПРАВИЛО: сборът на частите ВИНАГИ е ОСТАТЪКЪТ на реда — количество
   не се губи и не се трие, само се мести между седмици. Частта, пратена
   напред при намаляване/премахване, се бележи „Остатък“ (PLN_REM). */
function plnPartsOf(key, fullQty) {
  const v = PLN_LINES[key];
  if (v == null) return [];
  if (typeof v === "number") return [[v, fullQty]];
  return Object.entries(v).map(([w, q]) => [Number(w), Number(q) || 0])
    .filter(p => p[1] > 0).sort((a, b) => a[0] - b[0]);
}
function plnSetParts(key, parts) {
  const sum = {};
  parts.forEach(([w, q]) => { if (q > 0) sum[w] = (sum[w] || 0) + q; });
  const ws = Object.keys(sum);
  if (!ws.length) { delete PLN_LINES[key]; return; }
  if (ws.length === 1) { PLN_LINES[key] = Number(ws[0]); return; }   // една част = целият ред
  const o = {}; ws.sort((a, b) => a - b).forEach(w => { o[w] = sum[w]; });
  PLN_LINES[key] = o;
}
// Мести до q бройки от ред key от седмица from към седмица to. НИЩО не се
// губи: каквото излезе от from, влиза в to.
function plnShiftQty(key, fullQty, from, to, q) {
  if (from === to) return 0;
  const parts = plnPartsOf(key, fullQty);
  const src = parts.find(p => p[0] === from);
  if (!src || !(q > 0)) return 0;
  const take = Math.min(q, src[1]);
  src[1] -= take;
  const dst = parts.find(p => p[0] === to);
  if (dst) dst[1] += take; else parts.push([to, take]);
  plnSetParts(key, parts);
  return take;
}
// Намества частите на ред към ОСТАТЪКА му (нова доставка по Продажби или
// редакция на бройката). Намаление се реже от НАЙ-РАННИТЕ седмици — те са
// изпратените; увеличение отива в последната. Остатък 0 маха реда от
// плана (напълно доставен). Връща true при промяна — за тихия запис.
function plnFitLine(key, rem) {
  const v = PLN_LINES[key];
  if (v == null) return false;
  if (!(rem > 0)) { delete PLN_LINES[key]; return true; }
  if (typeof v === "number") return false;   // целият ред в една седмица — бройката идва отвън
  const parts = plnPartsOf(key, rem);
  let diff = parts.reduce((s, p) => s + p[1], 0) - rem;
  if (!diff) return false;
  if (diff > 0) for (let i = 0; i < parts.length && diff > 0; i++) {
    const cut = Math.min(diff, parts[i][1]); parts[i][1] -= cut; diff -= cut;
  } else parts[parts.length - 1][1] -= diff;
  plnSetParts(key, parts);
  return true;
}

/* Ръчна подредба в колоната (Данко, 16.12.2026): влачиш квадратче върху
   друго в същата седмица → застава ПРЕД него. Пази се в PLN_SEQ и влиза
   в „Запамети – Тест“. */
function plnSeqPlace(id, week, beforeId) {
  id = String(id);
  Object.keys(PLN_SEQ).forEach(w => { PLN_SEQ[w] = PLN_SEQ[w].filter(x => x !== id); });
  const arr = PLN_SEQ[week] = PLN_SEQ[week] || [];
  const at = beforeId != null ? arr.indexOf(String(beforeId)) : -1;
  if (at >= 0) arr.splice(at, 0, id); else arr.push(id);
}
function plnSeqSort(entries, week) {
  const seq = PLN_SEQ[week] || [];
  return entries.slice().sort((a, b) => {
    const ia = seq.indexOf(String(a[0])), ib = seq.indexOf(String(b[0]));
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  });
}

/* „💾 Запамети“ (Данко, 16-17.12.2026): помни подредбата на ЦЕЛИЯ план в
   app_config "planning_draft", за да не се губи при затваряне. Пише се
   с КОТВА (anchor = понеделникът на записа): седмиците в плана са
   календарни и НЕ пълзят с датата — при четене офсетите се наместват.
   Преди всеки запис предишната версия отива в planning_draft_backup. */
function plnMondayISO(d) {
  const m = plnMonday(d || new Date());
  const p = n => String(n).padStart(2, "0");
  return `${m.getFullYear()}-${p(m.getMonth() + 1)}-${p(m.getDate())}`;
}
async function plnSaveDraft(silent) {
  const saved = new Date().toISOString();
  try {   // снимка на предишната версия — за връщане при нужда
    const prev = await sb.from("app_config").select("data").eq("id", "planning_draft").maybeSingle();
    if (prev && prev.data && prev.data.data)
      await sb.from("app_config").upsert({ id: "planning_draft_backup", data: prev.data.data, updated_at: saved });
  } catch (e) {}
  const { error } = await sb.from("app_config").upsert(
    { id: "planning_draft", data: { saved, anchor: plnMondayISO(), lines: PLN_LINES, seq: PLN_SEQ, wgroup: PLN_WGROUP, auto: PLN_AUTO, late: PLN_LATE }, updated_at: saved });
  if (error) {
    if (!silent) alert("Грешка при записа на плана: " + error.message);
    else console.warn("Планиране: тих запис не мина —", error.message);
    return false;
  }
  PLN_SAVED_AT = saved;
  return true;
}

/* Чете запазения план ВЕДНЪЖ (ползва се и от „Заявки от клиенти“ за
   колоната „План“). Ако котвата е от минала седмица, всички офсети се
   изместват към днешния понеделник; планирано в седмица, която е МИНАЛА,
   отива в ТЕКУЩАТА (нищо не изпада), а заявката се бележи „изостава“. */
async function plnEnsureDraft() {
  if (PLN_LOADED) return;
  PLN_LOADED = true;
  try {
    const r = await sb.from("app_config").select("data").eq("id", "planning_draft").maybeSingle();
    const d = r && r.data && r.data.data;
    if (!d || !d.lines || Object.keys(PLN_LINES).length) return;
    PLN_LINES = d.lines; PLN_SEQ = d.seq || {}; PLN_WGROUP = !!d.wgroup;
    PLN_AUTO = d.auto || {}; PLN_LATE = d.late || {}; PLN_SAVED_AT = d.saved || null;
    // Наместване по котвата: офсет 1 при котва от миналата седмица = офсет 0 днес.
    const anchor = d.anchor ? new Date(d.anchor + "T00:00:00") : null;
    const shift = anchor && !isNaN(anchor.getTime())
      ? Math.round((plnMonday(new Date()) - plnMonday(anchor)) / (7 * 864e5)) : 0;
    if (shift > 0) {
      const moved = {};
      Object.keys(PLN_LINES).forEach(k => {
        const v = PLN_LINES[k], id = k.split("¦")[0];
        const fix = w => { const nw = Number(w) - shift; if (nw < 0) PLN_LATE[id] = Math.max(Number(PLN_LATE[id]) || 0, -nw); return Math.max(0, nw); };
        if (typeof v === "number") moved[k] = fix(v);
        else if (v) { const o = {}; Object.keys(v).forEach(w => { const nw = fix(w); o[nw] = (Number(o[nw]) || 0) + (Number(v[w]) || 0); }); moved[k] = o; }
      });
      PLN_LINES = moved;
      Object.keys(PLN_LINES).forEach(k => {   // {седмица:бройка} с една част → число
        const v = PLN_LINES[k];
        if (v && typeof v === "object") { const ws = Object.keys(v); if (ws.length === 1) PLN_LINES[k] = Number(ws[0]); }
      });
      const seq2 = {};
      Object.keys(PLN_SEQ).forEach(w => { const nw = Math.max(0, Number(w) - shift); seq2[nw] = (seq2[nw] || []).concat(PLN_SEQ[w] || []); });
      PLN_SEQ = seq2;
    }
  } catch (e) {}
}

/* Справка за „Заявки от клиенти“ — колоната „План“ и подредбата „По плана“:
   в коя седмица е заявката по Планирането + „изпратено X от Y“ по
   доставените бройки на редовете. null = не е в плана. */
function plnOrderPlanInfo(o) {
  if (!o || o.id == null) return null;
  const id = String(o.id);
  let minOff = Infinity;
  Object.keys(PLN_LINES).forEach(k => {
    if (k.split("¦")[0] !== id) return;
    const v = PLN_LINES[k];
    if (typeof v === "number") minOff = Math.min(minOff, v);
    else if (v) Object.keys(v).forEach(w => { if ((Number(v[w]) || 0) > 0) minOff = Math.min(minOff, Number(w)); });
  });
  if (minOff === Infinity) return null;
  const from = plnMonday(new Date()); from.setDate(from.getDate() + 7 * minOff);
  const to = new Date(from); to.setDate(to.getDate() + 6);
  let tot = 0, del = 0;
  (o.lines || []).forEach(l => { const q = erpToNum(l && l.qty) || 0; tot += q; del += Math.min(q, Number((l || {}).delivered) || 0); });
  const weeks = Number(PLN_LATE[id]) || 0;
  const p = n => String(n).padStart(2, "0");
  return {
    week: `${from.getFullYear()}-${p(from.getMonth() + 1)}-${p(from.getDate())}`,   // понеделник ISO (за подредбата)
    weekNo: plnWeekNo(from), from: plnDM(from), to: plnDM(to),
    plan: tot, sent: del, left: Math.max(0, tot - del),
    pct: tot > 0 ? Math.round(del * 100 / tot) : 0,
    done: tot > 0 && del >= tot,
    late: weeks > 0 && del < tot, weeks,
    auto: PLN_AUTO[id] === true,
  };
}
function plnSavedLbl(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return `${plnDM(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function plnMonday(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function plnWeekNo(d) {   // ISO номер на седмицата (както в Плана за товарене)
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() + 3 - ((x.getDay() + 6) % 7));
  const w1 = new Date(x.getFullYear(), 0, 4);
  return 1 + Math.round(((x - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7);
}
function plnDM(d) { return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`; }

// Дестинацията от получателя, изчистена за показване: без пощенския
// код и скобите, с нормални букви — „75100 Matera,“ → „Matera“,
// „31044 MONTEBELLUNA (TV)“ → „Montebelluna“ (Данко, 16.12.2026).
function plnDest(o) {
  const raw = String(((o || {}).consignee || {}).city || "").trim();
  const base = raw.replace(/^[\s\d,.\-]+/, "").replace(/[\s,]+$/, "")
    .replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
  return base.replace(/\S+/g, w => w[0] + w.slice(1).toLowerCase());
}

/* Печат на една седмица — СЪЩИЯТ вид като разпечатката на „🚚 План за
   седмицата“ (lpPrintWeek в loading-plan.js): лента на заявка със
   сбора вдясно, таблица с рамки и колона „Готово ✓“ за отмятане на
   ръка, бутон „🖨 Печат“ и A4 (Данко, 16.12.2026). */
const PLN_PRINT_COLS = `<colgroup>
  <col style="width:12%"><col><col style="width:12%"><col style="width:12%"></colgroup>`;
function plnPrintWeek(week, groups) {
  if (!groups.length) { alert("Няма какво да се печата за тази седмица."); return; }
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const totQty = groups.reduce((s, g) => s + (Number(g.totNum) || 0), 0);
  const body = groups.map(g => `<h3>${esc(g.client)} · заявка № ${esc(g.no)}${g.dest ? " · " + esc(g.dest) : ""}${g.deadline ? " · срок " + esc(g.deadline) : ""}
      <span style="float:right;font-weight:400">${esc(g.tot)} бр.</span></h3>
    <table>${PLN_PRINT_COLS}<thead><tr><th>Код</th><th>Изделие</th><th class="r">Бройка</th><th>Готово ✓</th></tr></thead>
    <tbody>${g.items.map(it => `<tr><td>${esc(it.code)}</td><td>${esc(it.name)}</td><td class="r">${esc(it.qty)}</td><td></td></tr>`).join("")}</tbody></table>`).join("");
  const html = `<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Планиране — седмица ${week.no}</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:13px;font-weight:400;color:#555;margin:0 0 12px}
    h3{font-size:14px;margin:14px 0 4px;background:#eef2ff;padding:5px 8px;border-radius:6px;break-after:avoid;page-break-after:avoid}
    table{width:100%;border-collapse:collapse;margin-bottom:6px;table-layout:fixed}
    th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left;word-wrap:break-word}
    th{background:#f1f5f9}.r{text-align:right}
    thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Печат</button></div>
    <h1>Планиране — седмица ${week.no}</h1>
    <h2>${plnDM(week.from)}–${plnDM(week.to)}.${week.to.getFullYear()} · ${groups.length} ${groups.length === 1 ? "заявка" : "заявки"} · ${esc(erpNum(totQty))} бр.</h2>
    ${body}</body></html>`;
  const w2 = window.open("", "_blank");
  if (!w2) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w2.document.write(html);
  w2.document.close();
  w2.focus();
}

/* 🇬🇧 Report SAMAC (Данко, 16.12.2026): на английски, по седмици — какво
   е планирано за доставка, кога и за коя дестинация (Matera/Montebelluna).
   Печата се като другите разпечатки: бутон 🖨 Print → принтер или PDF.
   ИЗЦЯЛО на английски, БЕЗ кирилица (Данко, 16.12.2026): взема се
   клиентското име/код на продукта от поръчката на САМАК (clientName/
   clientCode — напр. ALZAPENISOLA SMALL); няма ли, нашето име се превежда
   по речника (Тръба=Tube, Механизъм=Mechanism…), а непозната дума се
   изписва на латиница. */
const PLN_EN_WORDS = {
  "тръба": "tube", "тръби": "tubes", "механизъм": "mechanism", "механизми": "mechanisms",
  "планка": "plate", "планки": "plates", "прозорец": "window", "винкел": "angle",
  "колело": "wheel", "колела": "wheels", "пружина": "spring", "пружини": "springs",
  "капак": "cover", "държач": "holder", "основа": "base", "крак": "leg", "крака": "legs",
  "рамка": "frame", "кутия": "box", "панта": "hinge", "панти": "hinges", "ос": "axle",
  "болт": "bolt", "гайка": "nut", "шайба": "washer", "втулка": "bushing",
  "градуса": "degrees", "градус": "degree", "телескоп": "telescope", "комплект": "set",
  "малък": "small", "малка": "small", "малко": "small", "малки": "small",
  "голям": "large", "голяма": "large", "големи": "large",
  "бял": "white", "бяла": "white", "бяло": "white", "бели": "white",
  "черен": "black", "черна": "black", "черно": "black", "черни": "black",
  "сив": "grey", "сива": "grey", "поцинкован": "galvanized", "поцинкована": "galvanized",
  "боядисан": "painted", "боядисана": "painted", "гол": "bare", "гола": "bare",
  "ляв": "left", "лява": "left", "десен": "right", "дясна": "right",
  "горен": "upper", "горна": "upper", "долен": "lower", "долна": "lower",
  "потапящ": "dip-coated", "италия": "Italy", "с": "with", "без": "without",
  "за": "for", "и": "and", "мм": "mm", "см": "cm", "бр": "pcs",
};
const PLN_TRANSLIT = { "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sht", "ъ": "a", "ь": "y", "ю": "yu", "я": "ya" };
function plnEnWord(w) {
  const hit = PLN_EN_WORDS[w.toLowerCase().replace(/[.,]+$/, "")];
  if (hit) return hit;
  if (!/[а-я]/i.test(w)) return w;   // латиница/цифри — остава както е
  return w.replace(/[а-яА-Я]/g, c => {
    const lo = PLN_TRANSLIT[c.toLowerCase()] || "";
    return c === c.toLowerCase() ? lo : (lo.charAt(0).toUpperCase() + lo.slice(1));
  });
}
function plnEnItem(l) {
  const cn = String((l || {}).clientName || "").trim();
  if (cn) return cn;   // как САМАК си нарича продукта — най-ясното за тях
  const out = String((l || {}).name || (l || {}).code || "").split(/\s+/).map(plnEnWord).join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}
function plnSamacReport(oById) {
  const lq = l => plnRemQty(l);   // и репортът е по остатъка за доставка
  const mon0 = plnMonday(new Date());
  // Разпознава клиента и като „САМАК“, и като „S.A.M.A.C. SRL“ — точките,
  // интервалите и тиретата се махат преди проверката (Данко, 16.12.2026).
  const isSamac = o => /самак|samac/i.test(String((o || {}).clientName || "").replace(/[^a-zа-яё]/gi, ""));
  const byWeek = new Map();   // офсет на седмица → Map(orderId → [{i, q}])
  Object.keys(PLN_LINES).forEach(k => {
    const [id, idx] = k.split("¦");
    const o = oById[id];
    if (!o || !isSamac(o)) return;
    plnPartsOf(k, lq((o.lines || [])[Number(idx)])).forEach(([w, q]) => {
      if (!byWeek.has(w)) byWeek.set(w, new Map());
      const m = byWeek.get(w);
      if (!m.has(id)) m.set(id, []);
      m.get(id).push({ i: Number(idx), q });
    });
  });
  if (!byWeek.size) { alert("В плана още няма заявки на САМАК — сложи ги в седмица и пробвай пак."); return; }
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fmtEn = d => `${String(d.getDate()).padStart(2, "0")} ${MON[d.getMonth()]}`;
  const num = n => Number(n || 0).toLocaleString("en-GB");   // 1,000 — не кирилски формат
  let grand = 0;
  // Сбито: ЕДНА таблица на седмица — Order · Destination · Code · Item · Qty.
  const secs = [...byWeek.keys()].sort((a, b) => a - b).map(w => {
    const from = new Date(mon0); from.setDate(from.getDate() + 7 * w);
    const to = new Date(from); to.setDate(to.getDate() + 6);
    let wTot = 0;
    const rows = [...byWeek.get(w).entries()].map(([id, items]) => {
      const o = oById[id];
      items.sort((a, b) => a.i - b.i);
      const dest = plnDest(o);
      const rem = plnIsRem(id, w);
      return items.map((it, k) => {
        const l = (o.lines || [])[it.i] || {};
        const full = lq(l);
        wTot += it.q;
        // До нашия номер стои и ТЕХНИЯТ номер на поръчката (clientNo,
        // напр. 2.029) — Данко, 16.12.2026.
        return `<tr>${k === 0 ? `<td rowspan="${items.length}" class="ord">${esc(String(o.ourNo || "—"))}${o.clientNo ? `<br><span class="cno">ref ${esc(String(o.clientNo))}</span>` : ""}${rem ? `<br><span class="rem">balance</span>` : ""}</td><td rowspan="${items.length}" class="dest">${esc(dest || "—")}</td>` : ""}<td>${esc(String(l.clientCode || l.code || ""))}</td><td>${esc(plnEnItem(l))}</td><td class="r"><b>${esc(num(it.q))}</b>${it.q < full ? ` <span class="part">of ${esc(num(full))}</span>` : ""}</td></tr>`;
      }).join("");
    }).join("");
    grand += wTot;
    return `<h2 class="wk">Week ${plnWeekNo(from)} · ${fmtEn(from)} – ${fmtEn(to)} ${to.getFullYear()} <span style="float:right">${esc(num(wTot))} pcs</span></h2>
    <table><colgroup><col style="width:11%"><col style="width:14%"><col style="width:14%"><col><col style="width:13%"></colgroup>
    <thead><tr><th>Order</th><th>Destination</th><th>Code</th><th>Item</th><th class="r">Qty</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
  }).join("");
  const now = new Date();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SAMAC — Delivery Plan</title>
    <style>body{font-family:Arial,sans-serif;margin:14px 18px;color:#111}
    h1{font-size:20px;margin:0 0 2px}p.sub{font-size:13px;color:#555;margin:0 0 12px}
    h2.wk{font-size:15px;margin:14px 0 4px;background:#dbeafe;padding:6px 8px;border-radius:6px;break-after:avoid;page-break-after:avoid}
    .ord{font-weight:700}.dest{color:#4338ca;font-weight:600}
    .cno{color:#64748b;font-weight:400;font-size:11px;white-space:nowrap}
    .rem{background:#fef3c7;color:#92400e;border-radius:6px;padding:0 5px;font-size:10px;font-weight:700}
    .part{color:#64748b;font-weight:400;font-size:11px}
    table{width:100%;border-collapse:collapse;margin-bottom:6px;table-layout:fixed}
    th,td{border:1px solid #94a3b8;padding:4px 6px;font-size:12px;text-align:left;word-wrap:break-word;vertical-align:top}
    th{background:#f1f5f9}.r{text-align:right}
    thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
    @page{size:A4 portrait;margin:10mm}@media print{.noprint{display:none}}</style></head><body>
    <div class="noprint" style="text-align:center;margin-bottom:8px"><button onclick="window.print()" style="padding:8px 18px;font-size:14px">🖨 Print / PDF</button></div>
    <h1>SAMAC — Delivery Plan</h1>
    <p class="sub">Prepared on ${fmtEn(now)} ${now.getFullYear()} · total planned: <b>${esc(num(grand))} pcs</b></p>
    ${secs}</body></html>`;
  const w2 = window.open("", "_blank");
  if (!w2) { alert("Изскачащият прозорец е блокиран. Разреши popup за сайта."); return; }
  w2.document.write(html);
  w2.document.close();
  w2.focus();
}

async function erpPlanningView(v, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  // Запазеният план се чете веднъж при отваряне.
  await plnEnsureDraft();
  // САМО ОСТАТЪКЪТ се планира (Данко, 17.12.2026): напълно доставена
  // заявка (всички редове изпратени по Продажби) изчезва от Планирането,
  // дори още да не е маркирана „завършена“ — остава ѝ фактуриране.
  const current = (erpCOList || []).filter(o =>
    !erpCODoneish(o) && (o.lines || []).some(l => plnRemQty(l) > 0));
  const oById = {};
  current.forEach(o => { oById[String(o.id)] = o; });
  // Редове на изчезнали/завършени/напълно доставени заявки отпадат тихо.
  let fitChanged = 0;
  Object.keys(PLN_LINES).forEach(k => { if (!oById[k.split("¦")[0]]) { delete PLN_LINES[k]; fitChanged++; } });
  [PLN_AUTO, PLN_LATE].forEach(m => Object.keys(m).forEach(id => { if (!oById[id]) delete m[id]; }));
  // Частично доставените редове се свиват до остатъка си — доставеното
  // пада от най-ранните седмици в плана (те са изпратените).
  Object.keys(PLN_LINES).forEach(k => {
    const [id, idx] = k.split("¦");
    if (plnFitLine(k, plnRemQty((oById[id].lines || [])[Number(idx)]))) fitChanged++;
  });
  const byClient = new Map();
  current.forEach(o => {
    const c = o.clientName || "—";
    if (!byClient.has(c)) byClient.set(c, []);
    byClient.get(c).push(o);
  });
  const clients = [...byClient.entries()].sort((a, b) => a[0].localeCompare(b[0], "bg"));
  clients.forEach(([, list]) => list.sort((a, b) => String(a.ourNo || "").localeCompare(String(b.ourNo || ""), "bg", { numeric: true })));

  // Четирите показани седмици: от PLN_START (стрелките я местят) нататък.
  // Седмица 53 (между Коледа и Нова година) е ПОЧИВНА и не се планира —
  // прескача се: след 52 идва направо 1-ва (Данко, 16.12.2026).
  const mon0 = plnMonday(new Date());
  const wkFrom = off => { const d = new Date(mon0); d.setDate(d.getDate() + 7 * off); return d; };
  const plnSkip = off => plnWeekNo(wkFrom(off)) === 53;
  const plnNextOff = off => { let n = off + 1; while (plnSkip(n)) n++; return n; };
  while (plnSkip(PLN_START)) PLN_START++;
  const weeks = [];
  for (let off = PLN_START; weeks.length < PLN_WEEKS; off++) {
    if (plnSkip(off)) continue;
    const from = wkFrom(off);
    const to = new Date(from); to.setDate(to.getDate() + 6);
    weeks.push({ idx: off, no: plnWeekNo(from), from, to });
  }
  const LAST = weeks[weeks.length - 1].idx;

  // Бройката на ред ВИНАГИ е остатъкът за доставка (поръчано − доставено).
  const lineQty = l => plnRemQty(l);
  const linesOf = o => (o.lines || []).map((l, i) => ({ l, i })).filter(x => lineQty(x.l) > 0);
  const placedOf = id => Object.keys(PLN_LINES).filter(k => k.split("¦")[0] === String(id));
  const inPlan = id => placedOf(id).length > 0;

  // АВТОМАТИЧНО НАСТАНЯВАНЕ (Данко, 17.12.2026): заявка със СРОК, която не
  // е в плана и не е пипана ръчно, се самонастанява в седмицата на срока си
  // (минал срок → текущата седмица; почивната 53-та → следващата). Блокчето
  // е жълтеникаво с етикет „авто“, докато Данко не го премести/пипне.
  let autoPlaced = 0;
  current.forEach(o => {
    const id = String(o.id);
    if (!o.deadline || inPlan(id) || PLN_AUTO[id] !== undefined) return;
    const dl = new Date(String(o.deadline).slice(0, 10) + "T00:00:00");
    if (isNaN(dl.getTime())) return;
    let off = Math.round((plnMonday(dl) - mon0) / (7 * 864e5));
    if (off < 0) off = 0;
    while (plnSkip(off)) off++;
    linesOf(o).forEach(x => { PLN_LINES[id + "¦" + x.i] = off; });
    if (inPlan(id)) { PLN_AUTO[id] = true; plnSeqPlace(id, off); autoPlaced++; }
    else PLN_AUTO[id] = false;   // заявка без редове — не опитвай повторно
  });
  if (autoPlaced || fitChanged) plnSaveDraft(true);   // тих запис — авто-настаненото и свитото по доставките да не се губят

  // Взетото от стария Производствен план: дестинацията на блокчето,
  // статусът като цветна лентичка, срокът с ЧЕРВЕНО при просрочие и
  // сборът на седмицата в заглавието ѝ. Само визия — нищо не се записва.
  const today = (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; })();
  const dueHtml = o => {
    if (!o.deadline) return "";
    const late = new Date(o.deadline) < today;
    return ` · <span${late ? ` class="pln-late" title="Срокът е минал"` : ""}>срок ${erpDMY(o.deadline)}</span>`;
  };

  // Квадратче = заявка + НЕЙНИТЕ части в тази седмица: {i: ред, q: бройка
  // за седмицата}. При разделена доставка пише „× q (от пълните)“; блокче
  // „Остатък“ носи жълт етикет пред ✕ (Данко, 16.12.2026). ✕ до продукта
  // праща частта за СЛЕДВАЩАТА седмица (в последната няма ✕).
  const cardHtml = (o, w, items) => {
    const key = String(o.id) + "¦" + w;
    const tot = items.reduce((s, it) => s + it.q, 0);
    const isRem = plnIsRem(o.id, w);
    const lis = items.map(it => {
      const l = (o.lines || [])[it.i] || {};
      const full = lineQty(l);
      const dlv = Math.min(Math.max(0, Number(l.delivered) || 0), erpToNum(l.qty) || 0);
      return `<div class="pln-line"><span>${escapeHtml(String(l.name || l.code || "—"))} <b>× ${erpNum(it.q)}</b>${it.q < full ? ` <span class="erp-muted" title="Останалите са в друга седмица">(от ${erpNum(full)})</span>` : ""}${dlv > 0 ? ` <span class="pln-dlv" title="Вече доставени по Продажбите — планира се само остатъкът">✔ ${erpNum(dlv)} дост.</span>` : ""}</span>${w < LAST ? `<button type="button" class="pln-lx" data-lx="${escapeAttr(String(o.id) + "¦" + it.i + "¦" + w)}" title="Няма да се доставя тази седмица — отива като Остатък в следващата">✕</button>` : ""}</div>`;
    }).join("");
    const dest = plnDest(o);
    const isAuto = PLN_AUTO[String(o.id)] === true;
    return `<div class="pln-card${PLN_SEL === key ? " pln-sel" : ""}${isAuto ? " pln-auto" : ""}" data-card="${escapeAttr(key)}" draggable="true" title="${isAuto ? "Настанена АВТОМАТИЧНО по срока на заявката. " : ""}Клик = избери, после клик в друга седмица я мести. Може и с влачене.">
      ${isRem ? `<span class="pln-remtag" title="Остатък от заявката — останалото количество, пратено за тази седмица">Остатък</span>` : isAuto ? `<span class="pln-autotag" title="Настанена автоматично в седмицата на срока си — премести я, ако трябва другаде (цветът се маха при пипане)">авто</span>` : ""}<button type="button" class="pln-x" data-unplace="${escapeAttr(key)}" title="${isRem ? "Връща остатъка при основната част на заявката (нищо не се губи)" : "Махни от плана (връща се при клиента)"}">✕</button>
      <div class="pln-cl">№${escapeHtml(String(o.ourNo || "—"))} · ${escapeHtml(o.clientName || "—")}</div>
      ${dest || o.status ? `<div class="pln-sub">${dest ? `🗺 ${escapeHtml(dest)}` : ""}${o.status ? `<span class="pln-badge pln-st-${o.status === "в производство" ? "prod" : "new"}">${escapeHtml(o.status)}</span>` : ""}</div>` : ""}
      ${lis || `<div class="pln-line erp-muted">няма редове</div>`}
      <div class="pln-tot">общо <b>${erpNum(tot)}</b> бр.${dueHtml(o)}</div>
    </div>`;
  };

  // Квадратчетата по седмици: offset на седмица → (orderId → [{i, q}]).
  // ЖЕЛЯЗНОТО ПРАВИЛО се пази тук: първо всяка разделена линия се намества
  // към остатъка си (plnFitLine по-горе), после частите се раздават.
  const weekCards = {};
  weeks.forEach(w => { weekCards[w.idx] = new Map(); });
  let offView = 0; // части в седмици ИЗВЪН показания прозорец (пазят се)
  Object.keys(PLN_LINES).forEach(k => {
    const [id, idx] = k.split("¦");
    if (!oById[id]) return;
    const full = lineQty((oById[id].lines || [])[Number(idx)]);
    plnPartsOf(k, full).forEach(([wi, q]) => {
      if (!weekCards[wi]) { offView++; return; }
      if (!weekCards[wi].has(id)) weekCards[wi].set(id, []);
      weekCards[wi].get(id).push({ i: Number(idx), q });
    });
  });
  Object.values(weekCards).forEach(m => m.forEach(a => a.sort((x, y) => x.i - y.i)));

  const planOrders = new Set(Object.keys(PLN_LINES).map(k => k.split("¦")[0]));
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pln-back">← Назад</button>
      <span class="erp-count">🗓 Планиране</span>
      <span class="erp-muted" style="font-size:12.5px">нова заявка със срок се настанява сама (жълто блокче „авто“); доставеното по Продажбите пада само̀ — планира се само остатъкът; „💾 Запамети“ пази подредбата${PLN_SAVED_AT ? ` · запазено ${plnSavedLbl(PLN_SAVED_AT)}` : ""}</span>
      <span class="spacer"></span>
      <button class="btn btn-small" id="pln-prev-w" ${PLN_START <= 0 ? "disabled" : ""} title="Към по-ранните седмици">◀</button>
      <span class="erp-count">седмици ${weeks[0].no}–${weeks[weeks.length - 1].no}</span>
      <button class="btn btn-small" id="pln-next-w" title="Към по-късните седмици">▶</button>
      <span class="erp-count" style="margin-left:14px"><b>${planOrders.size}</b> заявки в плана${offView ? ` <span class="erp-muted">(част са извън показаните седмици)</span>` : ""}</span>
      <button class="btn btn-small" id="pln-samac" title="Репорт на английски за SAMAC: какво е планирано за доставка, за коя седмица и за коя дестинация">🇬🇧 Report SAMAC</button>
      <button class="btn btn-small" id="pln-plan" title="Очаквани заявки (по ритъма на клиентите) + натоварване на цеховете срещу реалния им капацитет">📅 План</button>
    </div>
    <p class="hint" style="margin:4px 0 8px">Цъкни папка на клиент → излизат заявките му. ЕДИН клик на заявка → показва какво е поръчано; ДВОЕН клик → квадратче в първата седмица с всичките ѝ продукти. Цъкни „Седмица N“ → цялата седмица на цял екран: там групираш по клиент, махаш продукти и сменяш бройки — останалото става „Остатък“ за следващата седмица. Клик на квадратче го избира, клик в друга седмица го мести (може и с влачене); ✕ горе го връща при клиента, а ✕ до ОТДЕЛЕН продукт го праща за СЛЕДВАЩАТА седмица. Влачиш квадратче ВЪРХУ друго → застава пред него.</p>
    <div class="pln-grid">
      <div class="pln-folders">
        <div class="pln-head">📁 Клиенти и заявки</div>
        ${clients.map(([c, list]) => `
          <div class="pln-folder" data-folder="${escapeAttr(c)}" title="${escapeAttr(c)}">${PLN_OPEN.has(c) ? "📂" : "📁"} <span class="pln-fname">${escapeHtml(c)}</span> <span class="erp-muted">(${list.length})</span></div>
          ${PLN_OPEN.has(c) ? list.map(o => {
            const placed = inPlan(o.id);
            const oid = String(o.id);
            // Преглед на заявката с ЕДИН клик на реда (Данко, 16.12.2026):
            // какво е поръчано, без да се слага в плана (това е двойният клик).
            const prev = PLN_PREVIEW.has(oid) ? `<div class="pln-prev">${linesOf(o).map(x => {
              const dlv = Math.min(Math.max(0, Number(x.l.delivered) || 0), erpToNum(x.l.qty) || 0);
              return `<div class="pln-line"><span>${escapeHtml(String(x.l.name || x.l.code || "—"))} <b>× ${erpNum(lineQty(x.l))}</b>${dlv > 0 ? ` <span class="pln-dlv" title="Вече доставени по Продажбите — показан е остатъкът">✔ ${erpNum(dlv)} дост.</span>` : ""}</span></div>`;
            }).join("") || `<div class="pln-line erp-muted">няма редове</div>`}
              <div class="pln-line pln-pt"><span>общо <b>${erpNum(linesOf(o).reduce((s, x) => s + lineQty(x.l), 0))}</b> бр.${dueHtml(o)}</span></div></div>` : "";
            const dst = plnDest(o); // дестинацията до номера — Matera/Montebelluna (Данко, 16.12.2026)
            return `<div class="pln-order${placed ? " pln-placed" : ""}" data-order="${escapeAttr(oid)}" draggable="true" title="${dst ? escapeAttr(dst) + " — " : ""}Клик = покажи продуктите; ${placed ? "вече е в плана" : "двоен клик → в първата седмица (или завлечи в седмица)"}">📋 №${escapeHtml(String(o.ourNo || "—"))}${dst ? ` · <b class="pln-odest">🗺 ${escapeHtml(dst)}</b>` : ""}${o.deadline ? ` · срок ${erpDMY(o.deadline)}` : ""}${placed ? " · 🗓 в плана" : ""}</div>${prev}`;
          }).join("") : ""}`).join("") || `<p class="report-empty">Няма незавършени заявки.</p>`}
      </div>
      ${weeks.map(w => {
        const cards = plnSeqSort([...weekCards[w.idx].entries()], w.idx);
        const wTot = cards.reduce((s, [, items]) => s + items.reduce((s2, it) => s2 + it.q, 0), 0);
        // Сума за фактуриране през седмицата: планираните бройки × продажната
        // цена (EUR без ДДС). САМО на екрана — в разпечатките я НЯМА
        // (Данко, 16.12.2026).
        const wVal = cards.reduce((s, [id, items]) => s + items.reduce((s2, it) => {
          const l = (oById[id].lines || [])[it.i] || {};
          return s2 + it.q * (erpToNum(l.unitPrice) || 0);
        }, 0), 0);
        return `
      <div class="pln-week" data-week="${w.idx}">
        <div class="pln-wbtns">
          <button type="button" class="btn btn-small" data-wsave="${w.idx}" title="Запомня подредбата на ЦЕЛИЯ план (предишната версия се пази отделно). Нищо не тръгва към производство.">💾 Запамети</button>
          <button type="button" class="btn btn-small" data-wprint="${w.idx}" title="Печат на седмицата: заявките с всички продукти и бройки">🖨 Принтирай</button>
        </div>
        <div class="pln-week-head" data-wopen="${w.idx}" title="Цъкни — цялата седмица на цял екран с всички поръчки">Седмица ${w.no}<span class="pln-wdate">${plnDM(w.from)} – ${plnDM(w.to)}</span>
          <span class="pln-wsum">${cards.length ? `${cards.length} ${cards.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(wTot)}</b> бр.` : "празна"}</span>
          ${cards.length ? `<span class="pln-wval" title="Колко ще се фактурира през седмицата: планираните бройки × продажната цена (EUR без ДДС). Само на екрана — не излиза при принтиране.">💶 ${erpEur(wVal)}</span>` : ""}</div>
        ${cards.map(([id, idxs]) => cardHtml(oById[id], w.idx, idxs)).join("") || `<div class="pln-empty">пусни заявка тук</div>`}
        ${w.idx === LAST ? `<div class="pln-nextdrop" data-nextdrop="${plnNextOff(LAST)}" title="Пусни блокче тук (или цъкни с избрано блокче) — отива в седмица ${plnWeekNo(wkFrom(plnNextOff(LAST)))}, след показаните. Виждаш я със стрелката ▶.">➡ седмица ${plnWeekNo(wkFrom(plnNextOff(LAST)))} (следващата)</div>` : ""}
      </div>`; }).join("")}
    </div>`;

  const rr = () => erpPlanningView(v, onBack);
  // Мести квадратчето (частите на заявката в седмица from) към to. Ако там
  // вече има нейна част от същия ред — бройките се събират, нищо не се губи.
  const moveCard = (id, from, to) => {
    if (from === to) return;
    plnTouch(id);
    placedOf(id).forEach(k => {
      const full = lineQty((oById[id].lines || [])[Number(k.split("¦")[1])]);
      plnShiftQty(k, full, from, to, Infinity);
    });
    plnSeqPlace(id, to);
  };
  v.querySelector("#pln-back").addEventListener("click", () => (typeof onBack === "function" ? onBack() : erpRenderCustomerOrders()));
  v.querySelector("#pln-prev-w").addEventListener("click", () => {
    if (PLN_START <= 0) return;
    PLN_START--;
    while (PLN_START > 0 && plnSkip(PLN_START)) PLN_START--;
    rr();
  });
  v.querySelector("#pln-next-w").addEventListener("click", () => { PLN_START = plnNextOff(PLN_START); rr(); });
  v.querySelector("#pln-samac").addEventListener("click", () => plnSamacReport(oById));
  // 📅 Планът за производство (прогноза + капацитет) — преместен тук от
  // лентата с табовете (Данко, 17.12.2026); „← Назад" връща Планирането.
  v.querySelector("#pln-plan").addEventListener("click", () => {
    if (typeof erpRenderPlan === "function") erpRenderPlan(() => erpPlanningView(v, onBack));
    else alert("Модулът План не е зареден.");
  });
  v.querySelectorAll("[data-folder]").forEach(el => el.addEventListener("click", () => {
    const c = el.dataset.folder;
    if (PLN_OPEN.has(c)) PLN_OPEN.delete(c); else PLN_OPEN.add(c);
    rr();
  }));
  v.querySelectorAll("[data-order]").forEach(el => {
    // Единичен клик = преглед на продуктите; изчаква малко, за да не се
    // бие с двойния клик (той слага заявката в плана) — Данко, 16.12.2026.
    let clkT = null;
    el.addEventListener("click", () => {
      clearTimeout(clkT);
      clkT = setTimeout(() => {
        const id = el.dataset.order;
        if (PLN_PREVIEW.has(id)) PLN_PREVIEW.delete(id); else PLN_PREVIEW.add(id);
        rr();
      }, 260);
    });
    el.addEventListener("dblclick", () => {
      clearTimeout(clkT);
      const id = el.dataset.order;
      if (!inPlan(id)) { linesOf(oById[id]).forEach(x => { PLN_LINES[id + "¦" + x.i] = PLN_START; }); plnSeqPlace(id, PLN_START); rr(); }
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", "o:" + el.dataset.order));
  });
  v.querySelectorAll("[data-card]").forEach(el => {
    el.addEventListener("click", ev => {
      if (ev.target.closest("[data-unplace],[data-lx]")) return;
      PLN_SEL = PLN_SEL === el.dataset.card ? null : el.dataset.card;
      rr();
    });
    el.addEventListener("dragstart", ev => ev.dataTransfer.setData("text/plain", "c:" + el.dataset.card));
    // Пускане ВЪРХУ квадратче: застава ПРЕД него — така се подрежда
    // нагоре/надолу в колоната (Данко, 16.12.2026). Работи и за влачене
    // от друга седмица, и за заявка от папката.
    el.addEventListener("dragover", ev => { ev.preventDefault(); ev.stopPropagation(); el.classList.add("pln-drop-before"); });
    el.addEventListener("dragleave", () => el.classList.remove("pln-drop-before"));
    el.addEventListener("drop", ev => {
      ev.preventDefault(); ev.stopPropagation();
      el.classList.remove("pln-drop-before");
      const [tid, tw] = el.dataset.card.split("¦");
      // Снимка на видимия ред на колоната → PLN_SEQ, за да е стабилна
      // подредбата и на неместените квадратчета.
      const col = el.closest(".pln-week");
      if (col) PLN_SEQ[Number(tw)] = [...col.querySelectorAll("[data-card]")].map(c => c.dataset.card.split("¦")[0]);
      const d = ev.dataTransfer.getData("text/plain") || "";
      if (d.startsWith("c:")) {
        const [id, w] = d.slice(2).split("¦");
        if (id !== tid) { moveCard(id, Number(w), Number(tw)); plnSeqPlace(id, Number(tw), tid); }
      } else if (d.startsWith("o:")) {
        const id = d.slice(2);
        if (oById[id]) { linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = Number(tw); }); plnSeqPlace(id, Number(tw), tid); }
      } else return;
      PLN_SEL = null;
      rr();
    });
  });
  v.querySelectorAll("[data-unplace]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, w] = el.dataset.unplace.split("¦");
    const wi = Number(w);
    PLN_AUTO[String(id)] = false;   // махната ръчно — да не се самонастани пак
    if (plnIsRem(id, wi)) {
      // ✕ на Остатък: бройките се ВРЪЩАТ при най-ранната друга част на
      // реда — нищо не изпада от плана. Ред без друга част се връща цял
      // при клиента (той пак се вижда в папката, не се губи).
      placedOf(id).forEach(k => {
        const full = lineQty((oById[id].lines || [])[Number(k.split("¦")[1])]);
        const others = plnPartsOf(k, full).filter(p => p[0] !== wi);
        if (others.length) plnShiftQty(k, full, wi, others[0][0], Infinity);
        else if (plnPartsOf(k, full).some(p => p[0] === wi)) delete PLN_LINES[k];
      });
    } else {
      // ✕ на нормално квадратче: редовете му (с ВСИЧКИТЕ им части, и
      // остатъците в други седмици) се връщат цели при клиента.
      placedOf(id).forEach(k => {
        const full = lineQty((oById[id].lines || [])[Number(k.split("¦")[1])]);
        if (plnPartsOf(k, full).some(p => p[0] === wi)) delete PLN_LINES[k];
      });
    }
    if (PLN_SEQ[w]) PLN_SEQ[w] = PLN_SEQ[w].filter(x => x !== String(id));
    if (PLN_SEL === el.dataset.unplace) PLN_SEL = null;
    rr();
  }));
  // ✕ на отделен продукт: частта му отива като Остатък в СЛЕДВАЩАТА
  // седмица (почивната 53-та се прескача).
  v.querySelectorAll("[data-lx]").forEach(el => el.addEventListener("click", ev => {
    ev.stopPropagation();
    const [id, idx, w] = el.dataset.lx.split("¦");
    if (Number(w) >= LAST) return;
    const nw = plnNextOff(Number(w));
    const full = lineQty((oById[id].lines || [])[Number(idx)]);
    plnTouch(id);
    plnShiftQty(id + "¦" + idx, full, Number(w), nw, Infinity);
    rr();
  }));
  // Клик на „Седмица N“ → цялата седмица на цял екран (с избрано
  // квадратче кликът продължава да МЕСТИ — тогава не отваряме).
  v.querySelectorAll("[data-wopen]").forEach(el => el.addEventListener("click", ev => {
    if (PLN_SEL != null) return;
    ev.stopPropagation();
    erpPlanningWeekView(v, Number(el.dataset.wopen), onBack);
  }));
  // „➡ седмица N (следващата)“ в последната колона: пускаш (или цъкаш с
  // избрано блокче) → блокчето отива ЕДНА седмица СЛЕД показаните — за
  // остатък, който трябва да иде още напред (Данко, 16.12.2026).
  v.querySelectorAll("[data-nextdrop]").forEach(el => {
    const to = Number(el.dataset.nextdrop);
    el.addEventListener("click", ev => {
      ev.stopPropagation();
      if (PLN_SEL == null) return;
      const [id, w] = PLN_SEL.split("¦");
      moveCard(id, Number(w), to);
      PLN_SEL = null;
      rr();
    });
    el.addEventListener("dragover", ev => { ev.preventDefault(); ev.stopPropagation(); el.classList.add("pln-over"); });
    el.addEventListener("dragleave", () => el.classList.remove("pln-over"));
    el.addEventListener("drop", ev => {
      ev.preventDefault(); ev.stopPropagation();
      const d = ev.dataTransfer.getData("text/plain") || "";
      if (d.startsWith("c:")) { const [id, w] = d.slice(2).split("¦"); moveCard(id, Number(w), to); }
      else if (d.startsWith("o:")) { const id = d.slice(2); if (oById[id]) { linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = to; }); plnSeqPlace(id, to); } }
      else return;
      PLN_SEL = null;
      rr();
    });
  });
  // Влачене НАД стрелките ◀ ▶ мести прозореца от седмици — така блокче
  // се завлачва и в седмица, която в момента не се вижда.
  [[v.querySelector("#pln-prev-w"), -1], [v.querySelector("#pln-next-w"), 1]].forEach(([b, dir]) => {
    if (!b) return;
    b.addEventListener("dragover", ev => {
      ev.preventDefault();
      const now = Date.now();
      if (now - PLN_DRAG_T < 600) return;
      if (dir < 0 && PLN_START <= 0) return;
      PLN_DRAG_T = now;
      if (dir < 0) { PLN_START--; while (PLN_START > 0 && plnSkip(PLN_START)) PLN_START--; }
      else PLN_START = plnNextOff(PLN_START);
      rr();
    });
  });
  v.querySelectorAll("[data-wsave]").forEach(el => el.addEventListener("click", async () => {
    el.disabled = true;
    if (await plnSaveDraft()) rr(); else el.disabled = false;
  }));
  v.querySelectorAll("[data-wprint]").forEach(el => el.addEventListener("click", () => {
    const wi = Number(el.dataset.wprint);
    const groups = plnSeqSort([...weekCards[wi].entries()], wi).map(([id, items]) => {
      const o = oById[id];
      return {
        no: String(o.ourNo || "—"), client: o.clientName || "—",
        dest: plnDest(o), deadline: o.deadline ? erpDMY(o.deadline) : "", status: o.status || "",
        items: items.map(it => { const l = (o.lines || [])[it.i] || {}; return { code: String(l.code || ""), name: String(l.name || l.code || "—"), qty: erpNum(it.q) }; }),
        tot: erpNum(items.reduce((s, it) => s + it.q, 0)),
        totNum: items.reduce((s, it) => s + it.q, 0),
      };
    });
    plnPrintWeek(weeks.find(x => x.idx === wi), groups);
  }));
  v.querySelectorAll("[data-week]").forEach(col => {
    const wi = Number(col.dataset.week);
    col.addEventListener("click", ev => {
      if (ev.target.closest("[data-card],[data-wsave],[data-wprint]")) return;
      if (PLN_SEL != null) { const [id, w] = PLN_SEL.split("¦"); moveCard(id, Number(w), wi); PLN_SEL = null; rr(); }
    });
    col.addEventListener("dragover", ev => { ev.preventDefault(); col.classList.add("pln-over"); });
    col.addEventListener("dragleave", () => col.classList.remove("pln-over"));
    col.addEventListener("drop", ev => {
      ev.preventDefault();
      const d = ev.dataTransfer.getData("text/plain") || "";
      if (d.startsWith("c:")) { const [id, w] = d.slice(2).split("¦"); moveCard(id, Number(w), wi); }
      else if (d.startsWith("o:")) { const id = d.slice(2); if (oById[id]) { linesOf(oById[id]).forEach(x => { if (PLN_LINES[id + "¦" + x.i] == null) PLN_LINES[id + "¦" + x.i] = wi; }); plnSeqPlace(id, wi); } }
      PLN_SEL = null;
      rr();
    });
  });
}

/* Цялата седмица на цял екран (Данко, 16.12.2026): цъкаш заглавието
   „Седмица N“ в Планирането → всички поръчки на седмицата в стегнат
   списък (corep-стил) с „← Назад“ и „🖨 Принтирай“. В екрана, не попъп.
   ВТОРОТО НИВО (Данко, 16.12.2026): тук се „реже“ седмицата —
   „👥 По клиенти“ групира заявките на един клиент; на всеки продукт има
   бройка за писане и ✕; намалиш ли бройката (или махнеш продукта),
   останалото количество отива като „Остатък“ в СЛЕДВАЩАТА седмица —
   блокче със същия №, което се мести като всяко друго. НИЩО не се
   трие: сборът по ред винаги е пълната бройка на заявката. */
async function erpPlanningWeekView(v, wIdx, onBack) {
  v = v || erpView();
  if (!erpCOList) { try { await erpLoadCustomerOrders(); } catch (e) {} }
  const oById = {};
  (erpCOList || []).filter(o => !erpCODoneish(o)).forEach(o => { oById[String(o.id)] = o; });
  const mon0 = plnMonday(new Date());
  const wkFrom = off => { const d = new Date(mon0); d.setDate(d.getDate() + 7 * off); return d; };
  const plnSkipW = off => plnWeekNo(wkFrom(off)) === 53;
  const nextOff = (off => { let n = off + 1; while (plnSkipW(n)) n++; return n; })(wIdx);
  const from = wkFrom(wIdx);
  const to = new Date(from); to.setDate(to.getDate() + 6);
  const week = { idx: wIdx, no: plnWeekNo(from), from, to };
  const nextNo = plnWeekNo(wkFrom(nextOff));
  // И тук бройката на ред е ОСТАТЪКЪТ за доставка (поръчано − доставено).
  const lineQty = l => plnRemQty(l);
  const byOrder = new Map();   // orderId → [{i, q, full, later}]
  Object.keys(PLN_LINES).forEach(k => {
    const [id, idx] = k.split("¦");
    if (!oById[id]) return;
    const full = lineQty((oById[id].lines || [])[Number(idx)]);
    plnFitLine(k, full);
    const parts = plnPartsOf(k, full);
    const here = parts.find(p => p[0] === wIdx);
    if (!here) return;
    if (!byOrder.has(id)) byOrder.set(id, []);
    // later = колко има в ПО-КЪСНИ седмици (може да се „придърпа“ обратно)
    byOrder.get(id).push({ i: Number(idx), q: here[1], full, later: parts.filter(p => p[0] > wIdx).reduce((s, p) => s + p[1], 0) });
  });
  byOrder.forEach(a => a.sort((x, y) => x.i - y.i));
  const today = (() => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; })();
  const groups = plnSeqSort([...byOrder.entries()], wIdx).map(([id, items]) => {
    const o = oById[id];
    const totNum = items.reduce((s, it) => s + it.q, 0);
    return {
      id, no: String(o.ourNo || "—"), client: o.clientName || "—",
      dest: plnDest(o), status: o.status || "", rem: plnIsRem(id, wIdx),
      deadline: o.deadline ? erpDMY(o.deadline) : "",
      late: o.deadline ? new Date(o.deadline) < today : false,
      items: items.map(it => { const l = (o.lines || [])[it.i] || {}; return { i: it.i, code: String(l.code || ""), name: String(l.name || l.code || "—"), qty: erpNum(it.q), qNum: it.q, full: it.full, later: it.later }; }),
      tot: erpNum(totNum), totNum,
    };
  });   // редът следва ръчната подредба от колоната (PLN_SEQ)
  const totQty = groups.reduce((s, g) => s + g.totNum, 0);

  // „👥 По клиенти“: заявките на един клиент една до друга, с обща лента.
  let sections;   // [{client, cnt, tot, groups:[g,…]}]
  if (PLN_WGROUP) {
    const m = new Map();
    groups.forEach(g => { if (!m.has(g.client)) m.set(g.client, []); m.get(g.client).push(g); });
    sections = [...m.entries()].map(([client, gs]) => ({ client, cnt: gs.length, tot: gs.reduce((s, g) => s + g.totNum, 0), groups: gs }));
  } else sections = [{ client: null, cnt: groups.length, tot: totQty, groups }];

  const bandHtml = g => `
    <tr class="corep-prod${g.rem ? " plw-remrow" : ""}"><td colspan="3">📋 №${escapeHtml(g.no)}${PLN_WGROUP ? "" : ` · ${escapeHtml(g.client)}`}${g.dest ? ` · 🗺 ${escapeHtml(g.dest)}` : ""}${g.status ? ` <span class="pln-badge pln-st-${g.status === "в производство" ? "prod" : "new"}">${escapeHtml(g.status)}</span>` : ""}${g.rem ? ` <span class="pln-remtag" title="Остатък от заявката — останалото количество от по-ранна седмица">Остатък</span>` : ""}<span class="corep-meta">${g.items.length} ${g.items.length === 1 ? "ред" : "реда"} · <b>${g.tot}</b> бр.${g.deadline ? ` · <span${g.late ? ` class="pln-late" title="Срокът е минал"` : ""}>срок ${escapeHtml(g.deadline)}</span>` : ""}${typeof erpOpenCO === "function" ? ` <button type="button" class="btn btn-small" data-wo="${escapeAttr(g.id)}" title="Отвори заявката">Отвори →</button>` : ""}</span></td></tr>
    ${g.items.map(it => `<tr><td><span class="dp-code" data-code="${escapeAttr(it.code)}">${escapeHtml(it.code)}</span></td><td>${escapeHtml(it.name)}${it.qNum < it.full ? ` <span class="erp-muted" title="Останалите ${erpNum(it.full - it.qNum)} бр. са в други седмици">(тук ${escapeHtml(it.qty)} от ${erpNum(it.full)})</span>` : ""}</td><td class="r plw-qcell"><input type="number" class="plw-q" data-pq="${escapeAttr(g.id + "¦" + it.i)}" min="0" max="${it.qNum + it.later}" step="1" value="${it.qNum}" title="Бройка за тази седмица. Намалиш ли я — разликата отива като Остатък в седмица ${nextNo}. Можеш и да я вдигнеш до ${erpNum(it.qNum + it.later)} (придърпва от по-късните седмици)." /><button type="button" class="pln-lx" data-prm="${escapeAttr(g.id + "¦" + it.i)}" title="Извади продукта от тази седмица — отива ЦЕЛИЯТ като Остатък в седмица ${nextNo} (нищо не се трие)">✕</button></td></tr>`).join("")}`;

  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="plw-back">← Назад към Планирането</button>
      <span class="erp-count">🗓 Седмица ${week.no} · ${plnDM(from)} – ${plnDM(to)}</span>
      <span class="erp-muted">${groups.length} ${groups.length === 1 ? "заявка" : "заявки"} · <b>${erpNum(totQty)}</b> бр.</span>
      <span class="spacer"></span>
      ${groups.length ? `<button class="btn btn-small${PLN_WGROUP ? " btn-primary" : ""}" id="plw-group" title="Групирай заявките на един и същи клиент една до друга">👥 По клиенти</button>
      <button class="btn btn-small" id="plw-print">🖨 Принтирай</button>` : ""}
    </div>
    ${groups.length ? `<p class="hint" style="margin:4px 0 8px">Сменяш бройката на продукт → разликата отива като <b>Остатък</b> в седмица ${nextNo} (блокче със същия №, местиш го като всяко друго). ✕ изважда целия продукт от седмицата — пак в Остатъка. Нищо не се трие: сборът по всеки ред си остава остатъкът за доставка (поръчано − доставено по Продажбите).</p>
    <table class="report-table corep-table"><thead><tr><th>Код</th><th>Изделие</th><th class="r">Бройка</th></tr></thead><tbody>
      ${sections.map(s => `${s.client != null ? `<tr class="plw-client"><td colspan="3">👥 ${escapeHtml(s.client)}<span class="corep-meta">${s.cnt} ${s.cnt === 1 ? "заявка" : "заявки"} · <b>${erpNum(s.tot)}</b> бр.</span></td></tr>` : ""}${s.groups.map(bandHtml).join("")}`).join("")}
    </tbody></table>` : `<p class="report-empty">Седмица ${week.no} е празна — още няма сложени заявки.</p>`}`;

  const rr = () => erpPlanningWeekView(v, wIdx, onBack);
  v.querySelector("#plw-back").addEventListener("click", () => erpPlanningView(v, onBack));
  const gb = v.querySelector("#plw-group");
  if (gb) gb.addEventListener("click", () => { PLN_WGROUP = !PLN_WGROUP; rr(); });
  const pr = v.querySelector("#plw-print");
  if (pr) pr.addEventListener("click", () => plnPrintWeek(week, groups));
  v.querySelectorAll("[data-wo]").forEach(el => el.addEventListener("click", () => erpOpenCO(el.dataset.wo)));
  // ✕ на продукт: ЦЯЛАТА му част за тази седмица → Остатък в следващата.
  v.querySelectorAll("[data-prm]").forEach(el => el.addEventListener("click", () => {
    const key = el.dataset.prm;
    const [id, idx] = key.split("¦");
    const full = lineQty((oById[id].lines || [])[Number(idx)]);
    plnTouch(id);
    plnShiftQty(key, full, wIdx, nextOff, Infinity);
    rr();
  }));
  // Смяна на бройката: по-малко → разликата в Остатък за следващата
  // седмица; повече → придърпва обратно от по-късните седмици.
  v.querySelectorAll(".plw-q").forEach(el => el.addEventListener("change", () => {
    const key = el.dataset.pq;
    const [id, idx] = key.split("¦");
    const full = lineQty((oById[id].lines || [])[Number(idx)]);
    plnTouch(id);
    const parts = plnPartsOf(key, full);
    const here = parts.find(p => p[0] === wIdx);
    if (!here) { rr(); return; }
    const later = parts.filter(p => p[0] > wIdx).reduce((s, p) => s + p[1], 0);
    let want = Math.floor(Number(el.value));
    if (!(want >= 0)) want = here[1];
    want = Math.min(want, here[1] + later);   // повече от наличното няма откъде
    if (want < here[1]) {
      plnShiftQty(key, full, wIdx, nextOff, here[1] - want);
    } else if (want > here[1]) {
      // придърпва от най-близката по-късна седмица, после от следващите
      let need = want - here[1];
      parts.filter(p => p[0] > wIdx).sort((a, b) => a[0] - b[0]).forEach(p => {
        if (need <= 0) return;
        need -= plnShiftQty(key, full, p[0], wIdx, need);
      });
    }
    rr();
  }));
}

/* 🗓 Планиране от НАЧАЛНИЯ екран (Данко, 17.12.2026): бутонът, който беше
   „🚚 План за седмицата“, отваря Планирането — вече СОБСТВЕН раздел в ЕРП
   лентата (data-tab="planning", до Опаковки). Правата са същите
   (weekPlanAllowed в app.js). */
document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("btn-loading");
  if (!btn || btn._plnWired) return;
  btn._plnWired = true;
  btn.addEventListener("click", () => {
    try {
      ERP.officeMode = false;
      ERP.tab = "planning";
      openErp();
    } catch (e) { alert("Планирането не се отвори: " + (e.message || e)); }
  });
});
