/* Данко Системс — ЕРП „Опаковки".
   Как се опакова всяко изделие за всеки клиент. Едно и също изделие може да се
   опакова различно за различни клиенти → ключ = наш код + клиент.
   Полета: наш код · клиент · име на продукта според клиента (или № чертеж) ·
   кг за брой · кг за кашон · брой кашони на палет · допълнителни аксесоари.
   Оттук се черпи информацията за Придружаващите документи (Packing List,
   Стокова разписка, Палет опис, транспорт/палети) — виж erpDocLineKg/erpDocAutoRows.
   Пази се в app_config id="packaging": { list:[ {...} ] }.
   Ползва ERP/erpView/erpDialog/escapeHtml/escapeAttr, глобалния sb, erpLoadClients. */

let PACKAGING = null;
let PACK_LAYOUTS = null; // запомнени палетни подредби: ключ клиент|кодове → шаблон
let packQuery = "";

async function erpPackLoad() {
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "packaging").maybeSingle();
    PACKAGING = (data && data.data && data.data.list) || [];
    PACK_LAYOUTS = (data && data.data && data.data.layouts) || {};
    PACK_EN_AUTO = (data && data.data && data.data.enAuto) || {};   // наученият превод
  }
  catch (e) { PACKAGING = []; PACK_LAYOUTS = PACK_LAYOUTS || {}; }
  erpPackIdxBust();
}
async function erpPackSave() {
  erpPackIdxBust();   // списъкът може да е променен на място — индексът да се престрои
  const { error } = await sb.from("app_config").upsert({ id: "packaging", data: { list: PACKAGING || [], layouts: PACK_LAYOUTS || {}, enAuto: PACK_EN_AUTO || {} }, updated_at: new Date().toISOString() });
  if (error) { alert("Грешка при запис: " + error.message + (/row-level security|violates/i.test(error.message || "") ? "\n\nПусни app-config-rls-fix.sql в Supabase." : "")); return false; }
  return true;
}
function packNextId() { let m = 0; (PACKAGING || []).forEach(p => { const n = Number(p.id) || 0; if (n > m) m = n; }); return m + 1; }
function packNum(v) { const n = parseFloat(String(v == null ? "" : v).replace(/\s/g, "").replace(",", ".")); return isNaN(n) ? 0 : n; }
function packNorm(s) { return String(s || "").trim().toLowerCase(); }

/* Стандартните кашони на Данко Системс (30.07.2026) — падащ списък навсякъде,
   където се избира кашон; изборът попълва и размера автоматично. */
const PACK_BOX_STD = [
  { name: "Малък кашон", size: "48×22×12" },
  { name: "Среден кашон", size: "60×30×12" },
  { name: "Голям кашон", size: "80×36×23" },
  { name: "Кашон МПК 85", size: "85×26×25" },
  { name: "Тава", size: "120×80×8" },
  { name: "Плик", size: "" },          // опаковка в плик (без кашон) — по Данко, 01.11.2026
  { name: "Връзка тръби", size: "" },  // сноп тръби — обикновено 20 бр. (попълва се само̀)
  { name: "Европалет", size: "120×80" },  // детайлите се нареждат ДИРЕКТНО на палета (1 опаковка = 1 палет)
  { name: "Нестандартна", size: "" },  // свободно описание (бившата колона „Нест. опаковка")
];
// Старите кратки имена („Малък", „Голям", „МПК 85"…) продължават да се
// разпознават — записите по заявки и картотеката не се пипат.
const PACK_BOX_ALIASES = { "малък": "Малък кашон", "среден": "Среден кашон", "голям": "Голям кашон", "мпк 85": "Кашон МПК 85" };
function packBoxStdFind(name) {
  let n = packNorm(name);
  if (!n) return null;
  if (PACK_BOX_ALIASES[n]) n = packNorm(PACK_BOX_ALIASES[n]);
  return PACK_BOX_STD.find(b => packNorm(b.name) === n || packNorm(b.name + " " + b.size) === n || packNorm(b.name + " · " + b.size) === n) || null;
}
function packBoxDatalistHtml() {
  return `<datalist id="pack-boxlist">${PACK_BOX_STD.map(b => `<option value="${escapeAttr(b.name)}" label="${escapeAttr(b.size)}"></option>`).join("")}</datalist>`;
}

/* Ключовете на редовете в o.packing.rows: кодът на продукта; при ДВА реда с
   ЕДИН И СЪЩ код (заявка 292 на ВКФ Ренцел — 102501 на два реда) вторият
   получава „код#2", иначе двата реда пишат в един запис и взаимно си трият
   избраната опаковка при всяко пре-рендериране (Данко, 04.11.2026).
   Първото срещане остава само кодът — старите записани опаковки важат. */
function packRowKeysOf(o) {
  const seen = new Map();
  return (o.lines || []).map((l, i) => {
    const base = String(l.code || i);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return n > 1 ? base + "#" + n : base;
  });
}

/* ---------- Търсене на опаковка (ключ: наш код + клиент) ----------
   Първо точно (код + клиент); ако няма — общ запис за кода (без клиент);
   ако и той липсва — единствен запис за кода (ако е само един). Връща spec или null. */
let PACK_IDX = null;   // индекс по код — чисти се при запис/зареждане (erpPackIdxBust)
function erpPackIdxBust() { PACK_IDX = null; }
function erpPackFind(code, clientName) {
  if (!PACKAGING || !code) return null;
  if (!PACK_IDX) {
    PACK_IDX = new Map();
    PACKAGING.forEach(p => { const k = packNorm(p.code); if (!k) return; (PACK_IDX.get(k) || PACK_IDX.set(k, []).get(k)).push(p); });
  }
  const c = packNorm(code), cl = packNorm(clientName);
  const arr = PACK_IDX.get(c) || [];
  let hit = cl ? arr.find(p => packNorm(p.clientName) === cl) : null;
  if (hit) return hit;
  hit = arr.find(p => !packNorm(p.clientName));
  if (hit) return hit;
  return arr.length === 1 ? arr[0] : null;
}

/* ---------- Списък ---------- */
// Епохата гони надбягването списък ↔ редактор: който започне ПОСЛЕДЕН, печели
// екрана (иначе фоновият рендер на списъка стъпкваше отворения редактор).
let ERP_PACK_EPOCH = 0;
async function erpRenderPackaging() {
  const myEpoch = ++ERP_PACK_EPOCH;
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Зареждане…</p>`;
  await erpPackLoad();
  // Заявките — за секцията „Заявки за опаковане" (Опаковъчната верига).
  try { if ((typeof erpCOList === "undefined" || !erpCOList) && typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders(); } catch (e) {}
  let clients = [];
  try { if (typeof erpLoadClients === "function") clients = await erpLoadClients(); } catch (e) {}
  if (myEpoch !== ERP_PACK_EPOCH) return;   // по-нов екран пое раздела, докато зареждахме
  const clientNames = clients.map(c => c.company).filter(Boolean);
  v.innerHTML = `
    <div class="erp-toolbar" style="margin-bottom:6px">
      <b>🎁 Опаковки</b>
      <span class="erp-muted" style="font-size:12px">описи, спецификации и опаковъчната верига</span>
      <span class="spacer"></span>
      <button class="btn btn-small" id="pack-label-any" title="Етикет за ПРОИЗВОЛЕН продукт: избираш от всички продукти (търсене по код/име), данните се зареждат и всичко се коригира ръчно преди печата на Godex принтера">🏷 Принтирай етикет</button>
      <button class="btn btn-small btn-primary" id="pack-ai-opis-top" title="Claude пише палетния опис в стила на старите описи на клиента (архива 2019 → днес)">🤖 Опис с AI</button>
    </div>
    <div id="pack-orders-box">${packOrdersListHtml()}</div>
    <div class="erp-toolbar">
      <span class="erp-count" id="pack-count"></span>
      <input type="search" id="pack-q" placeholder="🔎 код / клиент / име… (Enter)" value="${escapeAttr(packQuery)}" style="min-width:220px" autocomplete="off" />
      <span class="spacer"></span>
      <button class="btn btn-small" id="pack-arc-import" title="Еднократно: качва архива от старите палетни описи (packing-archive.json) в базата — храната на „🤖 Опис с AI"">⬆ Стари описи (импорт)</button>
      <button class="btn btn-small" id="pack-ai-opis" title="Claude пише палетния опис в стила на старите описи на клиента">🤖 Опис с AI</button>
      <button class="btn btn-small btn-primary" id="pack-new">+ Нова опаковка</button>
    </div>
    <p class="hint">Как се опакова всяко изделие <b>за всеки клиент</b>. Оттук Придружаващите документи (Packing List, Стокова разписка, Палет опис) вземат теглото на брой, кашоните и палетите. Едно изделие може да има различна опаковка за различни клиенти.</p>
    <table class="report-table erp-table">
      <thead><tr>
        <th>Наш код</th><th>Клиент</th><th>Име по клиента / № чертеж</th><th>Вид опаковка</th><th>Размер</th><th>Нест. опаковка</th>
        <th class="num">бр/опаковка</th><th class="num">кг/брой</th><th class="num">кг/опаковка</th><th class="num">опаковки/палет</th>
        <th>Аксесоари на палета</th><th></th>
      </tr></thead>
      <tbody id="pack-tbody"></tbody>
    </table>
    <datalist id="pack-codes">${(typeof ERP !== "undefined" && ERP.products ? ERP.products : []).slice(0, 4000).map(p => `<option value="${escapeAttr(p.code || "")}">${escapeAttr(p.name || "")}</option>`).join("")}</datalist>
    <datalist id="pack-clients">${clientNames.map(n => `<option value="${escapeAttr(n)}"></option>`).join("")}</datalist>
    ${packBoxDatalistHtml()}`;
  uiSearchEnter(document.getElementById("pack-q"), val => { packQuery = val; erpPackFillRows(); });
  document.getElementById("pack-new").addEventListener("click", () => erpPackForm(null));
  const arcBtn = document.getElementById("pack-arc-import");
  if (arcBtn) arcBtn.addEventListener("click", () => { if (typeof palArcImport === "function") palArcImport(arcBtn); });
  const aiBtn = document.getElementById("pack-ai-opis");
  if (aiBtn) aiBtn.addEventListener("click", () => { if (typeof erpPalletAI === "function") erpPalletAI({}); });
  const aiTop = document.getElementById("pack-ai-opis-top");
  if (aiTop) aiTop.addEventListener("click", () => { if (typeof erpPalletAI === "function") erpPalletAI({}); });
  const labAny = document.getElementById("pack-label-any");
  if (labAny) labAny.addEventListener("click", packLabelPickProduct);
  // Опаковъчната верига: папки по клиент + отваряне в опаковъчния изглед.
  packOrdersWire();
  erpPackFillRows();
}
// Пълни само тялото (търсене в паметта — без нова заявка).
function erpPackFillRows() {
  const tb = document.getElementById("pack-tbody"); if (!tb) return;
  const q = packNorm(packQuery);
  let rows = (PACKAGING || []).filter(p => !q || `${p.code || ""} ${p.clientName || ""} ${p.clientProductName || ""}`.toLowerCase().includes(q));
  rows.sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "bg") || String(a.clientName || "").localeCompare(String(b.clientName || ""), "bg"));
  const cnt = document.getElementById("pack-count"); if (cnt) cnt.textContent = rows.length + " опаковки";
  const n = v => (v === "" || v == null) ? "" : (typeof erpNum === "function" ? erpNum(v) : v);
  tb.innerHTML = rows.map(p => `<tr class="erp-clickable" data-id="${p.id}">
    <td data-label="Наш код">${p.code ? `<b>${escapeHtml(p.code)}</b>` : '<span class="pack-nocode" title="Записът чака да се попълни нашият код — дотогава не влиза в придружаващите документи">⚠ без код</span>'}</td>
    <td data-label="Клиент">${escapeHtml(p.clientName || "— (за всички)")}</td>
    <td data-label="Име по клиента">${escapeHtml(p.clientProductName || "")}</td>
    <td data-label="Вид опаковка">${escapeHtml(p.boxType || "")}</td>
    <td data-label="Размер кашон">${escapeHtml(p.boxSize || "")}</td>
    <td data-label="Нест. опаковка">${escapeHtml(p.nonStdPacking || "")}</td>
    <td class="num" data-label="бр/опаковка">${n(p.piecesPerBox)}</td>
    <td class="num" data-label="кг/брой">${n(p.kgPerPiece)}</td>
    <td class="num" data-label="кг/опаковка">${n(p.kgPerBox)}</td>
    <td class="num" data-label="опаковки/палет">${n(p.boxesPerPallet)}</td>
    <td data-label="Аксесоари">${escapeHtml(p.accessories || "")}</td>
    <td class="erp-row-actions"><button class="btn btn-small" data-edit="${p.id}">✎</button> <button class="btn btn-small btn-danger" data-del="${p.id}">×</button></td>
  </tr>`).join("") || `<tr><td colspan="12" class="report-empty">Няма опаковки. Натисни „+ Нова опаковка".</td></tr>`;
  tb.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); erpPackForm((PACKAGING || []).find(x => String(x.id) === String(b.dataset.edit))); }));
  tb.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); erpPackDelete(Number(b.dataset.del)); }));
  tb.querySelectorAll("tr[data-id]").forEach(tr => tr.addEventListener("click", () => erpPackForm((PACKAGING || []).find(x => String(x.id) === String(tr.dataset.id)))));
}

/* ---------- Форма (добавяне/редакция) ---------- */
function erpPackForm(rec) {
  const isNew = !rec;
  const r = rec ? { ...rec } : { id: null, code: "", clientName: "", clientProductName: "", kgPerPiece: "", kgPerBox: "", piecesPerBox: "", boxesPerPallet: "", boxType: "", accessories: "" };
  const { wrap, close } = erpDialog(`
    <h3>${isNew ? "Нова опаковка" : "Редакция на опаковка"}</h3>
    <div class="erp-co-grid">
      <label>Наш код (може празно — попълва се после) <input type="text" id="pk-code" list="pack-codes" value="${escapeAttr(r.code || "")}" placeholder="напр. 30..." /></label>
      <label>Клиент <input type="text" id="pk-client" list="pack-clients" value="${escapeAttr(r.clientName || "")}" placeholder="празно = за всички клиенти" /></label>
      <label>Име по клиента / № чертеж <input type="text" id="pk-cpname" value="${escapeAttr(r.clientProductName || "")}" placeholder="както клиента поръчва" /></label>
      <label>Вид опаковка <input type="text" id="pk-boxtype" list="pack-boxlist" value="${escapeAttr(r.boxType || "")}" placeholder="Малък / Среден / Голям / МПК 85 / Тава…" /></label>
      <label>Размер кашон <input type="text" id="pk-boxsize" value="${escapeAttr(r.boxSize || "")}" placeholder="напр. 600×400×300" /></label>
      <label>Нест. опаковка <input type="text" id="pk-nonstd" value="${escapeAttr(r.nonStdPacking || "")}" placeholder="напр. на тави, насипно, вързано…" /></label>
      <label>Броя в кашон <input type="number" id="pk-ppb" step="1" min="0" value="${escapeAttr(String(r.piecesPerBox ?? ""))}" /></label>
      <label>Килограми за брой <input type="number" id="pk-kgp" step="any" min="0" value="${escapeAttr(String(r.kgPerPiece ?? ""))}" /></label>
      <label>Килограми за кашон <input type="number" id="pk-kgb" step="any" min="0" value="${escapeAttr(String(r.kgPerBox ?? ""))}" /></label>
      <label>Брой кашони на палет <input type="number" id="pk-bpp" step="any" min="0" value="${escapeAttr(String(r.boxesPerPallet ?? ""))}" /></label>
    </div>
    <label class="erp-co-note">Допълнителни аксесоари на палета <input type="text" id="pk-acc" value="${escapeAttr(r.accessories || "")}" placeholder="напр. капак, ъгли, стреч, разделители…" /></label>
    <div class="pack-preview" id="pk-preview"></div>
    <div class="erp-dialog-actions"><button class="btn" id="pk-cancel">Отказ</button><button class="btn btn-primary" id="pk-save">💾 Запази</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  // Обобщение под аксесоарите: наш код + описание (нашето име на продукта) + бройки.
  const preview = () => {
    const g = id => (wrap.querySelector("#" + id).value || "").trim();
    const code = g("pk-code");
    const p = (typeof ERP !== "undefined" && ERP.products ? ERP.products : []).find(x => String(x.code || "").trim() === code);
    const kgP = packNum(g("pk-kgp")), kgB = packNum(g("pk-kgb")), bpp = packNum(g("pk-bpp")), ppb = packNum(g("pk-ppb"));
    const perBox = ppb > 0 ? Math.round(ppb) : ((kgP > 0 && kgB > 0) ? Math.max(1, Math.round(kgB / kgP)) : 0);
    const box = wrap.querySelector("#pk-preview"); if (!box) return;
    const head = code
      ? `<b>${escapeHtml(code)}</b>${p ? " · " + escapeHtml(p.name || "") : ' · <span class="erp-muted">няма продукт с този код</span>'}`
      : `<span class="erp-muted">⚠ без наш код (ще се допълни после)</span>`;
    box.innerHTML = head
      + (perBox ? ` · <b>${perBox} бр.</b> в кашон` : "")
      + (perBox && bpp ? ` · <b>${perBox * bpp} бр.</b> на палет (${bpp} кашона)` : "");
  };
  ["pk-code", "pk-kgp", "pk-kgb", "pk-bpp", "pk-ppb"].forEach(id => wrap.querySelector("#" + id).addEventListener("input", preview));
  // Стандартен кашон от списъка → размерът се попълва сам.
  const bt = wrap.querySelector("#pk-boxtype");
  if (bt) bt.addEventListener("change", () => { const std = packBoxStdFind(bt.value); if (std) { bt.value = std.name; const s = wrap.querySelector("#pk-boxsize"); if (s) s.value = std.size; } });
  preview();
  wrap.querySelector("#pk-cancel").addEventListener("click", close);
  wrap.querySelector("#pk-save").addEventListener("click", async () => {
    const g = id => (wrap.querySelector("#" + id).value || "").trim();
    const code = g("pk-code");
    // Кодът НЕ е задължителен: някой попълва информацията, кодът се добавя после.
    // Без код и без нищо друго обаче няма смисъл от запис.
    if (!code && !g("pk-cpname") && !g("pk-client")) { alert("Попълни поне наш код, клиент или име по клиента."); return; }
    const rc = {
      code, clientName: g("pk-client"), clientProductName: g("pk-cpname"),
      boxType: g("pk-boxtype"), boxSize: g("pk-boxsize"), nonStdPacking: g("pk-nonstd"),
      kgPerPiece: packNum(g("pk-kgp")), kgPerBox: packNum(g("pk-kgb")),
      piecesPerBox: packNum(g("pk-ppb")), boxesPerPallet: packNum(g("pk-bpp")), accessories: g("pk-acc"),
    };
    if (isNew) {
      // Дедуп: по код+клиент (ако има код) или по име по клиента+клиент (ако няма).
      const ex = (PACKAGING || []).find(p => code
        ? (packNorm(p.code) === packNorm(rc.code) && packNorm(p.clientName) === packNorm(rc.clientName))
        : (!packNorm(p.code) && packNorm(p.clientProductName) === packNorm(rc.clientProductName) && packNorm(p.clientName) === packNorm(rc.clientName) && packNorm(rc.clientProductName)));
      if (ex) Object.assign(ex, rc);
      else (PACKAGING = PACKAGING || []).push({ id: packNextId(), ...rc });
    } else {
      const ex = (PACKAGING || []).find(p => p.id === r.id);
      if (ex) Object.assign(ex, rc);
    }
    if (await erpPackSave()) { close(); erpPackFillRows(); }
  });
}
async function erpPackDelete(id) {
  const p = (PACKAGING || []).find(x => x.id === id); if (!p) return;
  if (!confirm(`Да изтрия ли опаковката за код ${p.code}${p.clientName ? " · " + p.clientName : ""}?`)) return;
  PACKAGING = (PACKAGING || []).filter(x => x.id !== id);
  if (await erpPackSave()) erpPackFillRows();
}

/* ---------- Достъп до опаковката за придружаващите документи ----------
   Използва се от erp-invoices.js (erpDocLineKg/erpDocAutoRows). Гарантира, че
   PACKAGING е зареден дори ако табът „Опаковки" не е отварян в тази сесия. */
async function erpPackEnsureLoaded() { if (!PACKAGING) await erpPackLoad(); }

/* ================== ОПАКОВЪЧНА ВЕРИГА (заявка → Опаковки → документи) ==================
   НОВАТА връзка (30.07.2026, Данко): всяка въведена заявка (наш № + клиентски №)
   се появява тук; отваря се в опаковъчен изглед с колони КОД / Бройка /
   КГ за брой / Вид кашон / Броя в кашон / Кашони на палет + Сума на палетите.
   Оттук се печатат РЕАЛНИТЕ Packing List, Стокова разписка и Палет опис
   (по палети) — директно от заявката, без да минават през фактурата
   (старата „ФАКТУРНА ВЕРИГА" остава като резервен път).
   Данните се пазят В ЗАЯВКАТА (o.packing) и дообучават картотеката горе. */

let PACK_CO_OPEN = new Set(); // отворени клиентски папки в „Заявки за опаковане"
let PACK_CO_SEL = new Set();  // избрани заявки за ОБЩО опаковане (две+ наведнъж)

function packOrderRowHtml(o) {
  const packed = o.packing && Object.keys(o.packing.rows || {}).length;
  // Статус-клетката НЕ бива да може да убие списъка (клик на папка умираше
  // тихо, ако някоя заявка хвърли при рисуване — Данко, 01.11).
  let status = "";
  try { status = (typeof erpCOStatusCell === "function") ? erpCOStatusCell(o) : escapeHtml(o.status || "нова"); }
  catch (e) { status = escapeHtml(o.status || "нова"); }
  return `<tr class="erp-clickable" data-packco="${o.id}">
    <td class="pack-selcell" data-label="Заедно"><input type="checkbox" class="packsel" data-packselid="${o.id}"${PACK_CO_SEL.has(String(o.id)) ? " checked" : ""} title="Избери за ОБЩО опаковане (две+ заявки на едно товарене, с общ Packing List)" /></td>
    <td data-label="Наш №"><b>${escapeHtml(o.ourNo || "—")}</b></td>
    <td data-label="Клиентски №">${escapeHtml(o.clientNo || "—")}</td>
    <td data-label="Дата">${erpDMY(o.date)}</td>
    <td class="num" data-label="Редове">${(o.lines || []).length}</td>
    <td data-label="Статус">${status}</td>
    <td data-label="Опаковка">${packed ? '<span class="erp-co-status" style="background:#dcfce7;color:#166534">✓ попълнена</span>' : '<span class="erp-muted">—</span>'}</td>
    <td class="erp-row-actions"><button class="btn btn-small" data-packco-open="${o.id}">Опаковай →</button></td>
  </tr>`;
}

let PACK_CO_DONE = false;   // показвай и завършените заявки (архивните опаковки)
function packOrdersListHtml() {
  const list = ((typeof erpCOList !== "undefined" && erpCOList) || [])
    .filter(o => PACK_CO_DONE || (o.status || "нова") !== "завършена")
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  if (!list.length) return "";
  // Папки по клиент — както в Заявки: всеки клиент си е в папка.
  const byClient = new Map();
  list.forEach(o => { const c = o.clientName || "— без клиент"; if (!byClient.has(c)) byClient.set(c, []); byClient.get(c).push(o); });
  const clients = [...byClient.keys()].sort((a, b) => a.localeCompare(b, "bg"));
  const body = clients.map(c => {
    const rows = byClient.get(c);
    const packed = rows.filter(o => o.packing && Object.keys(o.packing.rows || {}).length).length;
    const open = PACK_CO_OPEN.has(c);
    return `<tr class="co-folder erp-clickable" data-packfolder="${escapeAttr(c)}">
      <td colspan="8">📁 ${open ? "▾" : "▸"} <b>${escapeHtml(c)}</b> — ${rows.length} ${rows.length === 1 ? "заявка" : "заявки"} · опаковани ${packed}/${rows.length}</td>
    </tr>` + (open ? rows.map(o => { try { return packOrderRowHtml(o); } catch (e) { return `<tr><td colspan="8" class="erp-warn">⚠ Заявка № ${escapeHtml(String(o.ourNo || o.id))} не се показа: ${escapeHtml(e.message || String(e))}</td></tr>`; } }).join("") : "");
  }).join("");
  return `
    <div class="pack-orders">
      <h4 class="erp-group-head" style="margin-top:0">📦 Заявки за опаковане (${list.length}) <span class="erp-muted" style="font-weight:400;font-size:12px">— за общо товарене отметни 2+ заявки в колоната „Заедно"</span>
        <label class="erp-inline" style="font-weight:400;font-size:12px;margin-left:10px"><input type="checkbox" id="pack-showdone" ${PACK_CO_DONE ? "checked" : ""} /> покажи и завършените</label></h4>
      <div class="pack-combobar" id="pack-combobar"${PACK_CO_SEL.size ? "" : " hidden"}>
        ✔ Избрани: <b id="pack-selcnt">${PACK_CO_SEL.size}</b> заявки за ЕДНО товарене
        <button type="button" class="btn btn-small btn-primary" id="pack-combine">📦 Опаковай заедно</button>
        <button type="button" class="btn btn-small" id="pack-selclear">откажи</button>
      </div>
      <div class="pack-combofloat" id="pack-combofloat"${PACK_CO_SEL.size ? "" : " hidden"}>
        ✔ <b id="pack-selcnt2">${PACK_CO_SEL.size}</b> заявки за едно товарене
        <button type="button" class="btn btn-small btn-primary" id="pack-combine2">📦 Опаковай заедно</button>
        <button type="button" class="btn btn-small" id="pack-selclear2">✕</button>
      </div>
      <table class="report-table erp-table" style="margin-bottom:8px">
        <thead><tr><th class="pack-selcell" title="Избери 2+ заявки за общо товарене">Заедно</th><th>Наш №</th><th>Клиентски №</th><th>Дата</th><th class="num">Редове</th><th>Статус</th><th>Опаковка</th><th></th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

// Кабелира секцията; папка се отваря/затваря с прерисуване САМО на кутията (без заявки към базата).
function packOrdersWire() {
  const box = document.getElementById("pack-orders-box"); if (!box) return;
  box.querySelectorAll("[data-packfolder]").forEach(tr => tr.addEventListener("click", () => {
    const c = tr.dataset.packfolder;
    if (PACK_CO_OPEN.has(c)) PACK_CO_OPEN.delete(c); else PACK_CO_OPEN.add(c);
    try { box.innerHTML = packOrdersListHtml(); packOrdersWire(); }
    catch (e) { alert("Списъкът не се прерисува: " + (e.message || e)); }
  }));
  const sd = box.querySelector("#pack-showdone");
  if (sd) sd.addEventListener("change", () => {
    PACK_CO_DONE = sd.checked;
    try { box.innerHTML = packOrdersListHtml(); packOrdersWire(); }
    catch (e) { alert("Списъкът не се прерисува: " + (e.message || e)); }
  });
  box.querySelectorAll("[data-packco-open]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); erpPackOrderOpen(b.dataset.packcoOpen); }));
  box.querySelectorAll("tr[data-packco]").forEach(tr => tr.addEventListener("click", () => erpPackOrderOpen(tr.dataset.packco)));
  // Общо опаковане: отметки + бутон „Опаковай заедно".
  const syncBar = () => {
    ["#pack-combobar", "#pack-combofloat"].forEach(id => { const b = box.querySelector(id); if (b) b.hidden = PACK_CO_SEL.size === 0; });
    ["#pack-selcnt", "#pack-selcnt2"].forEach(id => { const c = box.querySelector(id); if (c) c.textContent = PACK_CO_SEL.size; });
  };
  box.querySelectorAll(".packsel").forEach(cb => {
    cb.addEventListener("click", e => e.stopPropagation());
    cb.addEventListener("change", e => {
      e.stopPropagation();
      const id = String(cb.dataset.packselid);
      if (cb.checked) PACK_CO_SEL.add(id); else PACK_CO_SEL.delete(id);
      syncBar();
    });
  });
  const doCombine = () => {
    const ids = [...PACK_CO_SEL];
    if (!ids.length) return;
    if (ids.length === 1) { PACK_CO_SEL = new Set(); erpPackOrderOpen(ids[0]); return; }
    PACK_CO_SEL = new Set();
    erpPackOrderOpen(ids[0], ids.slice(1));
  };
  const doClear = () => { PACK_CO_SEL = new Set(); box.innerHTML = packOrdersListHtml(); packOrdersWire(); };
  ["#pack-combine", "#pack-combine2"].forEach(id => { const b = box.querySelector(id); if (b) b.addEventListener("click", doCombine); });
  ["#pack-selclear", "#pack-selclear2"].forEach(id => { const b = box.querySelector(id); if (b) b.addEventListener("click", doClear); });
  syncBar();
}

// Тегло на 1 брой: картотеката (код+клиент) → рецептата → ръчно.
function packKgFor(code, clientName, productId) {
  const spec = erpPackFind(code, clientName);
  if (spec && packNum(spec.kgPerPiece) > 0) return packNum(spec.kgPerPiece);
  if (productId && typeof erpProductWeightKg === "function") {
    const kg = erpProductWeightKg(productId);
    if (kg > 0) return Math.round(kg * 1000) / 1000;
  }
  return 0;
}

async function erpPackOrderOpen(orderId, moreIds) {
  const all = ((typeof erpCOList !== "undefined" && erpCOList) || []);
  const main = all.find(x => String(x.id) === String(orderId));
  if (!main) { alert("Заявката не е намерена."); return; }
  // Редакторът живее в раздел „Опаковки": повикан отдругаде (напр. от
  // „🎁 Опаковка на заявката" в Работния доклад), първо превключваме раздела —
  // иначе стъпкваше доклада в НЕГОВИЯ pane (находка 01.11.2026).
  if (typeof erpSetTab === "function" && typeof ERP !== "undefined" && ERP.tab !== "packaging") erpSetTab("packaging");
  ++ERP_PACK_EPOCH;   // прекратява евентуален течащ рендер на списъка — редакторът печели
  const others = (moreIds || []).map(id => all.find(x => String(x.id) === String(id))).filter(Boolean);
  try { await erpEnsureLoaded(); } catch (e) {}
  main.packing = main.packing || { rows: {}, palletKg: 20 };
  let o = main;
  if (others.length) {
    // ОБЩО опаковане на 2+ заявки: редовете се сливат по код (количествата се
    // събират), планът/документите са общи; спецификациите се записват във
    // ВСЯКА заявка, а общият план остава в първата.
    if (others.some(x => (x.clientName || "") !== (main.clientName || ""))
      && !confirm("Избраните заявки са на РАЗЛИЧНИ клиенти — документите ще излязат с клиента на първата. Продължавам ли?")) return;
    const merged = new Map();
    [main, ...others].forEach(src => (src.lines || []).forEach(l => {
      const k = String(l.code || l.name || "");
      const cur = merged.get(k);
      if (cur) cur.qty = (erpToNum(cur.qty) || 0) + (erpToNum(l.qty) || 0);
      else merged.set(k, { ...l });
    }));
    o = {
      id: main.id,
      ourNo: [main, ...others].map(x => x.ourNo || "—").join(" + "),
      clientNo: [main, ...others].map(x => x.clientNo || "—").join(" + "),
      clientName: main.clientName, date: main.date,
      lines: [...merged.values()],
      packing: main.packing,
      __combined: [main, ...others],
    };
  }
  const v = erpView();
  const P = o.packing;
  const ROW_KEYS = packRowKeysOf(o);   // уникални и при повторен код
  const rowState = i => {
    const l = (o.lines || [])[i] || {};
    const key = ROW_KEYS[i];
    const r = P.rows[key] || {};
    const spec = erpPackFind(l.code, o.clientName);
    return {
      key, li: i, code: l.code || "", name: l.name || "",
      // „име при клиента" — за английските документи в прегледа на живо.
      enAlt: String(l.clientName || (spec && spec.clientProductName) || "").trim(),
      // Бройката може да се коригира РЪЧНО за опаковането (частична пратка и пр.)
      // — пази се в опаковката (r.qty), заявката НЕ се пипа.
      qty: r.qty != null ? (erpToNum(r.qty) || 0) : packLeftQty(l),
      baseQty: packLeftQty(l),
      ordered: erpToNum(l.qty) || 0,
      kgPer: r.kgPer != null ? r.kgPer : packKgFor(l.code, o.clientName, l.productId),
      boxType: r.boxType != null ? r.boxType : ((spec && spec.boxType) || ""),
      boxSize: r.boxSize != null ? r.boxSize : ((spec && spec.boxSize) || ""),
      nonstd: r.nonstd != null ? r.nonstd : ((spec && spec.nonStdPacking) || ""),
      addBox: r.addBox != null ? r.addBox : ((spec && spec.addBoxNote) || ""),
      perBox: r.perBox != null ? r.perBox : (spec && packNum(spec.piecesPerBox) > 0 ? Math.round(packNum(spec.piecesPerBox)) : ((spec && packNum(spec.kgPerBox) > 0 && packNum(spec.kgPerPiece) > 0) ? Math.round(packNum(spec.kgPerBox) / packNum(spec.kgPerPiece)) : "")),
      perPallet: r.perPallet != null ? r.perPallet : ((spec && spec.boxesPerPallet) || ""),   // може и дробно (напр. 7,5)
      rideOn: Number(r.rideOn) || (r.ride ? 1 : 0),   // 🚛 качва се ВЪРХУ палет № N (0 = свой палет)
      // Мерната единица: „броя" или „к-т ×2" (ляв+десен) — при комплекти
      // кашоните, бройките и килограмите се смятат върху двойното.
      unitMult: r.unitMult != null ? (Number(r.unitMult) || 1) : ((spec && Number(spec.unitMult)) || 1),
      sideMode: r.sideMode || (spec && spec.sideMode) || "set",   // к-т на палет / по страна
    };
  };
  const packIsEuro = bt => /европалет/i.test(String(bt || ""));
  const calc = st => {
    const euro = packIsEuro(st.boxType);
    const perPallet = euro ? 1 : packNum(st.perPallet);
    // Европалет с ПРАЗНО „броя върху палета" = всичко на ЕДИН палет (Данко, 02.11):
    // палетите излизат веднага, без да чакат бройката.
    const perBox = euro && !(packNum(st.perBox) > 0) && st.qty > 0 ? st.qty : st.perBox;
    const rc = packRowCalc(st.qty, perBox, st.kgPer, st.unitMult);
    const pallets = (!(st.rideOn > 0) && rc.boxes > 0 && perPallet > 0) ? rc.boxes / perPallet : 0;
    // perPallet/perBox се връщат ЕФЕКТИВНИ — планът и подписът ги ползват.
    return { boxes: rc.boxes, bdText: rc.bdText, pallets, netKg: rc.netKg, effQty: rc.effQty, perPallet, perBox };
  };
  // ➕ ДОБАВЕНИТЕ редове (по Данко, 01.11): болтове, амортисьори, каквото
  // клиентът поиска — не са по заявката, но влизат в таблицата, плана и
  // документите наравно с другите. Пазят се в o.packing.extras.
  const extraState = j => {
    const x = (P.extras || [])[j] || {};
    const spec = erpPackFind(x.code, o.clientName);
    return {
      key: "x" + j, xi: j, extra: true,
      code: x.code || "", name: x.name || "",
      qty: erpToNum(x.qty) || 0, baseQty: erpToNum(x.qty) || 0,
      kgPer: x.kgPer != null && x.kgPer !== "" ? x.kgPer : ((spec && spec.kgPerPiece) || ""),
      boxType: x.boxType != null && x.boxType !== "" ? x.boxType : ((spec && spec.boxType) || ""),
      boxSize: x.boxSize || ((spec && spec.boxSize) || ""),
      nonstd: x.nonstd || "", addBox: x.addBox || "",
      perBox: x.perBox != null && x.perBox !== "" ? x.perBox : (spec && packNum(spec.piecesPerBox) > 0 ? Math.round(packNum(spec.piecesPerBox)) : ""),
      perPallet: x.perPallet != null && x.perPallet !== "" ? x.perPallet : ((spec && spec.boxesPerPallet) || ""),
      rideOn: Number(x.rideOn) || 0,
      unitMult: Number(x.unitMult) || 1,
      sideMode: x.sideMode || "set",
    };
  };
  // 🚚 Частично товарене (Данко, 02.11): извадените с ✕ редове (P.skip) не
  // влизат в таблицата, плана и документите — връщат се от лентата отдолу.
  const allStates = () => (o.lines || []).map((_, i) => rowState(i)).filter(st => st.qty > 0 && !(P.skip && P.skip[st.key])).concat((P.extras || []).map((_, j) => extraState(j)));
  // ✔ Избраните редове (квадратчетата) — за „Премахни" и „⚡ Бърза опаковка".
  const PKO_SEL = new Set();
  /* ⚡ БЪРЗАТА ОПАКОВКА (по Данко, 02.11.2026): свободен Палетен опис за
     малки/нестандартни пратки — предпопълва се с избраните редове (или със
     запазения), пише се НАПРАВО в него (вид опаковка „чувал", бележки…),
     нищо не е задължително. Пази се в o.packing.quickDoc. */
  const packQuick = keys => {
    const en = packIsExport(o);
    const states = allStates().map(st => ({ ...st, ...calc(st) }));
    const sel = (keys || []).length ? states.filter(st => keys.includes(st.key)) : [];
    let bodyHtml;
    if (!sel.length && P.quickDoc && P.quickDoc.html) bodyHtml = P.quickDoc.html;
    else {
      const rowsSrc = sel.length ? sel : states;
      const L = en ? { t: "PALLET LIST", code: "Code", name: "Description", qty: "Qty", box: "Packing", note: "Note", net: "Net" }
        : { t: "ПАЛЕТЕН ОПИС", code: "Код", name: "Наименование", qty: "Количество", box: "Вид опаковка", note: "Бележка", net: "Нето" };
      const NM = r => en ? packEnRowName(r) : (r.name || "");
      const T = x => en ? packEnText(x) : String(x == null ? "" : x);
      bodyHtml = `${packDocHead(o, L.t, en)}
        <table><thead><tr><th>${L.code}</th><th>${L.name}</th><th class="c">${L.qty}</th><th>${L.box}</th><th>${L.note}</th></tr></thead>
        <tbody>${rowsSrc.map(r => `<tr><td><b>${escapeHtml(r.code)}</b></td><td>${escapeHtml(NM(r))}</td><td class="r">${erpNum(r.effQty != null ? r.effQty : r.qty)}</td><td>${escapeHtml(T(r.boxType || ""))}</td><td><br></td></tr>`).join("")}
        ${"<tr><td><br></td><td><br></td><td><br></td><td><br></td><td><br></td></tr>".repeat(3)}</tbody></table>
        <p><b>${L.net}:</b> ${Math.round(rowsSrc.reduce((s2, r) => s2 + (r.netKg || 0), 0) * 10) / 10} ${en ? "kg" : "кг"}</p>`;
    }
    const { wrap, close } = erpDialog(`
      <h3>⚡ Бърза опаковка — ${en ? "Pallet List" : "Палетен опис"}</h3>
      <p class="hint" style="margin:0 0 6px">Пиши свободно направо в описа — вид опаковка (напр. „чувал"), бройки, бележки. Нищо не е задължително. „💾 Запази" го оставя по заявката (⚡ бутонът горе го отваря пак).</p>
      <div class="pko-doc-body" id="pq-body" contenteditable="true" style="max-height:60vh;border:1px solid #e2e8f0;border-radius:8px">${bodyHtml}</div>
      <div class="erp-dialog-actions">
        <button class="btn btn-small btn-primary" id="pq-save">💾 Запази</button>
        <button class="btn btn-small" id="pq-print" title="Печат / PDF както го виждаш">🖨 Печат</button>
        <span class="spacer" style="flex:1"></span>
        <button class="btn" id="pq-close">Затвори</button>
      </div>`);
    try { wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide"); } catch (e) {}
    wrap.querySelector("#pq-close").addEventListener("click", close);
    wrap.querySelector("#pq-print").addEventListener("click", () => {
      invPrintWindow((en ? "Pallet List (quick) — order " : "Палетен опис (бърз) — заявка ") + (o.ourNo || ""), wrap.querySelector("#pq-body").innerHTML, en ? "en" : "bg");
    });
    wrap.querySelector("#pq-save").addEventListener("click", async () => {
      const b = wrap.querySelector("#pq-save"); b.disabled = true; b.textContent = "Записва…";
      P.quickDoc = { html: wrap.querySelector("#pq-body").innerHTML, at: new Date().toISOString() };
      try { await erpSaveCO(o.__combined ? o.__combined[0] : o); b.textContent = "✓ Записано"; }
      catch (e) { alert("Грешка при запис: " + (e.message || e)); }
      setTimeout(() => { b.disabled = false; b.textContent = "💾 Запази"; }, 1200);
    });
    PKO_SEL.clear();
    v.querySelectorAll(".pko-sel").forEach(cb => { cb.checked = false; });
    const bar = v.querySelector("#pko-selbar"); if (bar) bar.hidden = true;
  };
  const render = () => {
    const states = allStates();
    const totals = states.reduce((t, st) => {
      const c = calc(st);
      t.qty += c.effQty; t.boxes += c.boxes; t.pallets += c.pallets; t.net += c.netKg;   // ОБЩО в реални БРОЯ
      return t;
    }, { qty: 0, boxes: 0, pallets: 0, net: 0 });
    const built = packPlanPallets(states.map(st => ({ ...st, ...calc(st) })), P);
    const rideMax = built.length;   // върху кой палет може да се качи дребното
    // Палетите се КРЪЩАВАТ (по Данко, 02.11): редът показва „Палет 1 · Палет 2",
    // не гола бройка — така лесно се добавят описания и дребно върху тях.
    const palsByCode = {};
    built.forEach(p => (p.items || []).forEach(it => { (palsByCode[it.code] = palsByCode[it.code] || new Set()).add(p.no); }));
    const palNames = st => {
      const set = palsByCode[st.code];
      if (!set || !set.size) return "";
      const ns = [...set].sort((a, b) => a - b);
      const parts = [];
      let a0 = ns[0], prev = ns[0];
      for (let k2 = 1; k2 <= ns.length; k2++) {
        const n = ns[k2];
        if (n === prev + 1) { prev = n; continue; }
        parts.push(a0 === prev ? "Палет " + a0 : (prev - a0 === 1 ? `Палет ${a0}<br>Палет ${prev}` : `Палети ${a0}–${prev}`));
        a0 = prev = n;
      }
      return parts.join("<br>");
    };
    const palletsUp = built.length || Math.ceil(totals.pallets - 1e-9);
    const smallCnt = built.filter(p => p.small).length;
    const palletsKg = built.length ? packPalletsKg(built, P.palletKg) : palletsUp * packNum(P.palletKg || 20);
    const gross = Math.round((totals.net + palletsKg) * 10) / 10;
    v.innerHTML = `
      <div class="erp-toolbar">
        <button class="btn btn-small" id="pko-back">← Опаковки</button>
        <span class="erp-count">📦 Опаковане — ${o.__combined ? `<b style="color:#b45309">${o.__combined.length} заявки ЗАЕДНО</b> ` : "заявка "}<b>${escapeHtml(o.ourNo || "—")}</b>${o.clientNo ? " · клиентски № " + escapeHtml(o.clientNo) : ""} · ${escapeHtml(o.clientName || "")}</span>
        <span class="spacer"></span>
        <button class="btn btn-small" id="pko-addrow" title="Добави ред към опаковката: продукт/материал от номенклатурата, аксесоар или свободен текст (болтове, амортисьори, каквото клиентът поиска). Влиза в таблицата, плана и документите наравно с другите.">➕ Добави ред</button>
        <button class="btn btn-small" id="pko-quick" title="Бързата опаковка: свободен Палетен опис за малки/нестандартни пратки — пишеш каквото искаш (напр. „чувал") и го запазваш по заявката${P.quickDoc ? ". ИМА ЗАПАЗЕН." : ""}">⚡ Бърза опаковка${P.quickDoc ? " ✍" : ""}</button>
        <button class="btn btn-small btn-primary" id="pko-save" title="Записва опаковката към заявката И я запомня като стандарт за клиента (кашони, тегла, палетна подредба, добавките към палетите) — следваща заявка се подрежда така сама">💾 Запази опаковката</button>
      </div>
      <div class="pko-skipbar" id="pko-selbar" ${PKO_SEL.size ? "" : "hidden"}>✔ Избрани: <b id="pko-selcnt">${PKO_SEL.size}</b> реда ·
        <button type="button" class="btn btn-small" id="pko-sel-skip" title="Няма да се товарят в тази пратка — отиват в лентата под таблицата, връщат се с ↩">🚚 Премахни от опаковката</button>
        <button type="button" class="btn btn-small btn-primary" id="pko-sel-quick" title="Бърз Палетен опис САМО с избраните редове — пишеш свободно (вид опаковка, бележки), нищо не е задължително">⚡ Бърза опаковка</button>
        <button type="button" class="btn btn-small" id="pko-sel-label" title="Етикети за избраните редове: продуктът и № на заявката се зареждат сами, всичко останало (бройка, страна, брой етикети, текстове) коригираш ръчно преди печата">🏷 Принтирай етикет</button>
        <button type="button" class="btn btn-small" id="pko-sel-clear">откажи</button>
      </div>
      <table class="report-table erp-table">
        <thead><tr><th>КОД</th><th>Продукт</th><th class="num">Количество</th><th class="num">КГ за брой</th><th>Вид опаковка</th><th class="num">брой в опаковка</th><th>Добавка</th><th class="num">опаковки на палет</th><th class="num">Опаковки</th><th class="num">Палети</th><th class="num">Нето кг</th></tr></thead>
        <tbody>${states.map((st, i) => { const c = calc(st); const euro = packIsEuro(st.boxType); return `<tr data-i="${st.extra ? i : st.li}"${st.extra ? ` data-xi="${st.xi}" class="pko-extra-row"` : ""}>
          <td><b>${escapeHtml(st.code)}</b>${st.extra ? `<button type="button" class="btn btn-small btn-danger pko-xdel" data-xi="${st.xi}" title="Махни добавения ред" style="margin-left:6px;padding:0 6px">×</button>` : `<input type="checkbox" class="pko-sel" data-key="${escapeAttr(st.key)}" ${PKO_SEL.has(st.key) ? "checked" : ""} title="Маркирай реда — отгоре излизат „Премахни от опаковката" и „⚡ Бърза опаковка"" style="margin-left:6px" />`}</td>
          <td>${escapeHtml(st.name)}${st.extra ? ' <span class="erp-muted" style="font-size:11px" title="Добавен ред — не е от заявката, но влиза в документите">➕ добавен</span>' : ""}</td>
          <td class="num" style="white-space:nowrap"><input type="number" step="any" min="0" class="pko-qty" data-i="${i}" value="${escapeAttr(String(st.qty))}" style="width:62px" />
            <select class="pko-unit" data-i="${i}" title="Мерната единица: „к-т ×2“ = ляв + десен. Превключването ПРЕИЗЧИСЛЯВА количеството (300 броя = 150 к-та), така че желязото и килограмите остават същите">
              <option value="1" ${(st.unitMult || 1) === 1 ? "selected" : ""}>броя</option>
              <option value="2" ${st.unitMult === 2 ? "selected" : ""}>к-та ×2</option>
            </select>
            ${st.unitMult > 1 ? `<br><span class="erp-muted" style="font-size:11px">= ${erpNum(st.qty)} леви + ${erpNum(st.qty)} десни</span><br><select class="pko-split" data-i="${i}" title="Подредбата на палета при комплекти: „к-т на палет" = леви и десни заедно на един палет; „по страна" = палет само с една страна">
              <option value="set" ${st.sideMode !== "side" ? "selected" : ""}>🧩 к-т на палет</option>
              <option value="side" ${st.sideMode === "side" ? "selected" : ""}>⬅➡ по страна</option>
            </select>` : ""}${st.qty !== st.baseQty ? `<br><span class="erp-muted" style="font-size:11px" title="Остатъкът за доставка по заявката — изтрий корекцията, за да се върне">остава: ${erpNum(st.baseQty)}</span>` : ""}${st.ordered > st.baseQty ? `<br><span class="erp-muted" style="font-size:11px" title="Заявката е частично доставена — опакова се само остатъкът">доставени ${erpNum(st.ordered - st.baseQty)} от ${erpNum(st.ordered)}</span>` : ""}</td>
          <td class="num"><input type="number" step="any" min="0" class="pko-kg" data-i="${i}" value="${escapeAttr(String(st.kgPer || ""))}" style="width:80px" /></td>
          <td><input type="text" class="pko-box" data-i="${i}" list="pack-boxlist" value="${escapeAttr(st.boxType)}" style="width:130px" placeholder="Малък / Плик / Връзка…" title="Вид опаковка — избери от списъка или опиши свободно (нестандартна)" /><input type="hidden" class="pko-boxsize" data-i="${i}" value="${escapeAttr(st.boxSize)}" /></td>
          <td class="num"><input type="number" step="1" min="0" class="pko-perbox" data-i="${i}" style="width:70px;${euro && !packNum(st.perBox) ? "background:#fef9c3;border:2px solid #f59e0b" : ""}" value="${escapeAttr(String(st.perBox || ""))}" ${euro ? `placeholder="бр./палет" title="ЕВРОПАЛЕТ: пишеш колко БРОЯ се нареждат върху един палет — палетите се смятат сами"` : ""} />${euro ? `<div class="erp-muted" style="font-size:10.5px" title="При Европалет това поле е бройката върху палета; оставиш ли го празно — всичко отива на 1 палет">броя върху палета · празно = 1 палет</div>` : ""}</td>
          <td><input type="text" class="pko-addbox" data-i="${i}" value="${escapeAttr(st.addBox || "")}" style="width:150px" placeholder="${c.rest ? escapeAttr("1 кашон × " + erpNum(c.rest) + " бр.") : "непълен кашон…"}" title="Непълният кашон (остатъкът) — опиши го както го правите: вид кашон и бройка" /></td>
          <td class="num" style="white-space:nowrap"><input type="number" step="any" min="0" class="pko-perpal" data-i="${i}" value="${euro ? "1" : escapeAttr(String(st.perPallet || ""))}" style="width:64px" title="${euro ? "Европалет: 1 опаковка = 1 палет (смята се само̀ от броя върху палета)" : "Може и дробно число (напр. 7,5 кашона на палет)"}" ${st.rideOn || euro ? "disabled" : ""} /><select class="pko-ride" data-i="${i}" style="max-width:136px" title="🚛 Дребното (пликове, връзки тръби) не прави свой палет — качва се ВЪРХУ избрания от вече генерираните палети">
            <option value="0">—</option>
            ${Array.from({ length: Math.max(rideMax, 1) }, (_, k) => `<option value="${k + 1}" ${st.rideOn === k + 1 ? "selected" : ""}>🚛 върху палет ${k + 1}</option>`).join("")}
          </select></td>
          <td class="num"><b>${c.boxes || "—"}</b>${c.boxes > 1 && c.bdText ? `<br><span class="erp-muted" style="white-space:nowrap">${c.bdText}</span>` : ""}${c.boxes > 0 ? `<br><button type="button" class="btn btn-small pko-label" data-i="${i}" title="Етикети за опаковките на този ред — по един на кашон/връзка/плик, с бройката в него (при к-та ×2: ЛЕВИ/ДЕСНИ). За чуждестранни клиенти — на английски, с името от Packing list. Печата се на Godex принтера през драйвера му.">🏷 Етикети (${c.boxes})</button>` : ""}</td>
          <td class="num" style="white-space:nowrap;font-size:12px">${st.rideOn ? `<span class="erp-muted" title="качват се върху палет ${st.rideOn}">🚛 палет ${st.rideOn}</span>` : (palNames(st) ? `<span title="по плана долу${c.pallets ? " · сметка: " + (Math.round(c.pallets * 100) / 100) + " палета" : ""}">${palNames(st)}</span>` : (c.pallets ? (Math.round(c.pallets * 100) / 100) : "—"))}</td>
          <td class="num">${c.netKg || "—"}</td>
        </tr>`; }).join("")}</tbody>
        <tfoot><tr style="font-weight:700;background:#f8fafc">
          <td colspan="2">ОБЩО</td><td class="num">${erpNum(totals.qty)}</td><td></td><td></td><td></td><td></td><td></td><td></td>
          <td class="num">${totals.boxes}</td><td class="num" id="pko-palfoot">${palletsUp}${totals.pallets ? ` <span class="erp-muted">(${Math.round(totals.pallets * 100) / 100})</span>` : ""}</td><td class="num">${Math.round(totals.net * 10) / 10}</td>
        </tr></tfoot>
      </table>
      ${(() => { const sk = Object.keys(P.skip || {}).filter(k => P.skip[k]); if (!sk.length) return ""; const nameOf = k => { const l = (o.lines || []).find((l2, i2) => String(l2.code || i2) === k) || {}; return (l.code ? l.code + " · " : "") + (l.name || k); }; return `<div class="pko-skipbar">🚚 <b>Частично товарене</b> — няма да се товарят: ${sk.map(k => `<span class="pko-skipchip">${escapeHtml(nameOf(k))} <button type="button" class="pko-unskip" data-key="${escapeAttr(k)}" title="Върни реда в опаковката">↩</button></span>`).join(" ")}</div>`; })()}
      ${(() => { const done = (o.lines || []).filter((l, i) => (erpToNum(l.qty) || 0) > 0 && packLeftQty(l) <= 0 && !((P.rows[ROW_KEYS[i]] || {}).qty > 0)); if (!done.length) return ""; return `<div class="pko-donebar">✅ <b>Доставени изцяло</b> — не се товарят: ${done.map(l => `<span class="pko-donechip">${escapeHtml((l.code ? l.code + " · " : "") + (l.name || ""))} <span class="erp-muted">(${erpNum(erpToNum(l.qty) || 0)} бр.)</span></span>`).join(" ")}</div>`; })()}
      <div class="costk-stats">
        <span>Сума на палетите: <b id="pko-palsum">${palletsUp}</b><span class="erp-muted" id="pko-palbrk">${smallCnt ? ` (${palletsUp - smallCnt} × 120×80 + ${smallCnt} × 60×80)` : ""}</span></span>
        <span>Опаковки: <b>${totals.boxes}</b></span>
        <span>Нето: <b>${Math.round(totals.net * 10) / 10} кг</b></span>
        <span title="Теглото на празния евро палет 120×80; малкият 60×80 се брои наполовина">Тегло на палет 120×80: <input type="number" step="any" id="pko-palkg" value="${escapeAttr(String(P.palletKg || 20))}" style="width:64px" /> кг</span>
        <span>Бруто: <b id="pko-gross">${gross} кг</b></span>
      </div>
      <div id="pko-plan"></div>
      <div class="erp-co-actions">
        <button class="btn btn-small" id="pko-packing">🖨 Packing List</button>
        <button class="btn btn-small" id="pko-goods">🖨 Стокова разписка</button>
        <button class="btn btn-small" id="pko-pallets">🖨 Палет опис (по палети)</button>
        <button class="btn btn-small" id="pko-palai" title="Claude пише описа в стила на старите описи на този клиент (архива 2019 → днес)">🤖 Опис с AI</button>
        <span class="erp-muted">Документите се пълнят от ТАЗИ таблица (Опаковъчната верига).</span>
      </div>
      <div id="pko-docs"></div>
      ${packBoxDatalistHtml()}`;
    const collect = () => {
      v.querySelectorAll("tr[data-i]").forEach(tr => {
        // ➕ Добавен ред → пише се в P.extras[j] (цялото му състояние).
        if (tr.dataset.xi != null) {
          const x = (P.extras || [])[Number(tr.dataset.xi)];
          if (!x) return;
          x.qty = erpToNum((tr.querySelector(".pko-qty") || {}).value) || 0;
          x.kgPer = erpToNum((tr.querySelector(".pko-kg") || {}).value) || 0;
          x.boxType = ((tr.querySelector(".pko-box") || {}).value || "").trim();
          x.boxSize = ((tr.querySelector(".pko-boxsize") || {}).value || "").trim();
          x.rideOn = Number((tr.querySelector(".pko-ride") || {}).value) || 0;
          x.unitMult = Number((tr.querySelector(".pko-unit") || {}).value) || 1;
          x.sideMode = ((tr.querySelector(".pko-split") || {}).value) || "set";
          x.addBox = ((tr.querySelector(".pko-addbox") || {}).value || "").trim();
          x.perBox = erpToNum((tr.querySelector(".pko-perbox") || {}).value) || 0;
          x.perPallet = packIsEuro(x.boxType) ? 1 : (erpToNum((tr.querySelector(".pko-perpal") || {}).value) || 0);
          return;
        }
        const i = Number(tr.dataset.i);
        const l = (o.lines || [])[i] || {};
        const key = ROW_KEYS[i];
        P.rows[key] = {
          kgPer: erpToNum((tr.querySelector(".pko-kg") || {}).value) || 0,
          boxType: ((tr.querySelector(".pko-box") || {}).value || "").trim(),
          boxSize: ((tr.querySelector(".pko-boxsize") || {}).value || "").trim(),
          // Полето „Нест. опаковка" слезе от екрана (01.11) — старата стойност
          // се пренася, за да не се губи от документите.
          nonstd: String((P.rows[key] || {}).nonstd != null ? P.rows[key].nonstd : (((erpPackFind(l.code, o.clientName) || {}).nonStdPacking) || "")).trim(),
          rideOn: Number((tr.querySelector(".pko-ride") || {}).value) || 0,
          unitMult: Number((tr.querySelector(".pko-unit") || {}).value) || 1,
          sideMode: ((tr.querySelector(".pko-split") || {}).value) || "set",
          addBox: ((tr.querySelector(".pko-addbox") || {}).value || "").trim(),
          perBox: erpToNum((tr.querySelector(".pko-perbox") || {}).value) || 0,
          perPallet: packIsEuro(((tr.querySelector(".pko-box") || {}).value || "")) ? 1 : (erpToNum((tr.querySelector(".pko-perpal") || {}).value) || 0),
        };
        // Ръчна корекция на бройката: пази се САМО ако се различава от заявката
        // (върнеш ли оригиналното число, корекцията пада и следи заявката).
        const qv = erpToNum((tr.querySelector(".pko-qty") || {}).value) || 0;
        if (qv !== packLeftQty(l)) P.rows[key].qty = qv;
      });
      P.palletKg = erpToNum((document.getElementById("pko-palkg") || {}).value) || 20;
    };
    v.querySelector("#pko-back").addEventListener("click", () => erpRenderPackaging());
    // Стандартен кашон от списъка → размерът на реда се попълва сам (преди collect).
    v.querySelectorAll(".pko-box").forEach(el => el.addEventListener("change", () => {
      const std = packBoxStdFind(el.value);
      if (std) { el.value = std.name; const tr = el.closest("tr"); const s = tr && tr.querySelector(".pko-boxsize"); if (s) s.value = std.size; }
      // Връзка тръби: почти винаги 20 бр. — попълва се само̀, ако е празно.
      if (std && std.name === "Връзка тръби") { const tr = el.closest("tr"); const pb = tr && tr.querySelector(".pko-perbox"); if (pb && !erpToNum(pb.value)) pb.value = 20; }
      // Лимитите на рампата (по Данко): Голям кашон → 15/палет, Малък → 20/палет,
      // Европалет → 1 (самата „опаковка" Е палетът — детайлите са директно отгоре).
      if (std) {
        const lim = std.name === "Голям кашон" ? 15 : std.name === "Малък кашон" ? 20 : std.name === "Европалет" ? 1 : 0;
        const tr = el.closest("tr"); const pp = tr && tr.querySelector(".pko-perpal");
        if (lim && pp && !erpToNum(pp.value) && !pp.disabled) pp.value = lim;
        // Европалет → курсорът отива право в „броя върху палета" (след ререндера).
        if (std.name === "Европалет" && tr) {
          const di = tr.dataset.i;
          setTimeout(() => { const el2 = v.querySelector(`tr[data-i="${di}"] .pko-perbox`); if (el2) { el2.focus(); el2.select && el2.select(); } }, 80);
        }
      }
    }));
    // Смяната на мерната единица ПРЕИЗЧИСЛЯВА количеството (Данко, 18.12.2026):
    // 300 броя → 150 к-та и обратно — желязото е същото, затова и килограмите,
    // кашоните и палетите не се удвояват (кг-то за брой е за ЦЯЛ комплект).
    // Слуша се ПРЕДИ общия collect(), за да запише вече преизчислената бройка.
    v.querySelectorAll(".pko-unit").forEach(el => el.addEventListener("change", () => {
      const st = states[Number(el.dataset.i)];
      const oldMult = (st && Number(st.unitMult)) || 1;
      const newMult = Number(el.value) || 1;
      if (oldMult === newMult) return;
      const td = el.closest("td");
      const qi = td && td.querySelector(".pko-qty");
      if (!qi) return;
      const q = erpToNum(qi.value) || 0;
      if (q > 0) qi.value = String(Math.round(q * oldMult / newMult * 1000) / 1000);
    }));
    v.querySelectorAll(".pko-qty,.pko-kg,.pko-box,.pko-perbox,.pko-addbox,.pko-perpal,.pko-unit,.pko-ride,.pko-split").forEach(el => el.addEventListener("change", () => { collect(); render(); }));
    // 🏷 Етикети за опаковките на реда (Данко, 03.12.2026).
    v.querySelectorAll(".pko-label").forEach(b => b.addEventListener("click", () => {
      const st = states[Number(b.dataset.i)];
      if (st) packLabelsPrint(o, st, calc(st));
    }));
    const palkg = v.querySelector("#pko-palkg"); if (palkg) palkg.addEventListener("change", () => { collect(); render(); });
    v.querySelector("#pko-save").addEventListener("click", async () => {
      collect();
      const btn = v.querySelector("#pko-save"); btn.disabled = true; btn.textContent = "Записва…";
      try {
        if (o.__combined) {
          // Общият план остава в първата заявка (packing e нейният обект);
          // спецификациите по код се копират и в останалите заявки.
          for (const oc of o.__combined) {
            if (oc !== o.__combined[0]) {
              oc.packing = oc.packing || { rows: {}, palletKg: P.palletKg };
              const ocKeys = packRowKeysOf(oc);
              (oc.lines || []).forEach((l, i) => {
                const key = ocKeys[i];
                // Спецификациите — да; ръчната ОБЩА бройка — не (тя е за общия товар).
                if (P.rows[key]) { const { qty, ...spec } = P.rows[key]; oc.packing.rows[key] = spec; }
              });
              oc.packing.palletKg = P.palletKg;
            }
            await erpSaveCO(oc);
          }
        } else await erpSaveCO(o);
        // Дообучаване на картотеката: код+клиент → кг/брой, кашон, кашони/палет.
        (o.lines || []).forEach((l, i) => {
          const r = P.rows[ROW_KEYS[i]];
          if (!r || !l.code) return;
          let spec = (PACKAGING || []).find(p => packNorm(p.code) === packNorm(l.code) && packNorm(p.clientName) === packNorm(o.clientName));
          if (!spec) { spec = { id: packNextId(), code: l.code, clientName: o.clientName || "" }; PACKAGING.push(spec); }
          if (r.kgPer > 0) spec.kgPerPiece = r.kgPer;
          if (r.boxType) spec.boxType = r.boxType;
          if (r.boxSize) spec.boxSize = r.boxSize;
          if (r.nonstd) spec.nonStdPacking = r.nonstd;
          if (r.addBox) spec.addBoxNote = r.addBox;
          if (r.perBox > 0) spec.piecesPerBox = r.perBox;
          if (r.perBox > 0 && r.kgPer > 0) spec.kgPerBox = Math.round(r.perBox * r.kgPer * 100) / 100;
          if (r.perPallet > 0) spec.boxesPerPallet = r.perPallet;   // може и дробно (7,5)
          if (Number(r.unitMult) > 1) spec.unitMult = Number(r.unitMult); else delete spec.unitMult;
          if (r.sideMode === "side") spec.sideMode = "side"; else delete spec.sideMode;
        });
        // Стандартните палети (🧠 Запомни) → шаблон за клиента.
        try {
          if (Array.isArray(P.plan) && o.clientName) {
            const tpl = packLayoutTemplate(P);
            PACK_LAYOUTS = PACK_LAYOUTS || {};
            if (tpl) PACK_LAYOUTS[packNorm(o.clientName)] = tpl;
            else if ((P.plan || []).length) delete PACK_LAYOUTS[packNorm(o.clientName)];
          }
        } catch (e) {}
        await erpPackSave();
        btn.textContent = "✓ Записано"; setTimeout(() => { btn.textContent = "💾 Запази опаковката"; btn.disabled = false; }, 1200);
      } catch (e) { btn.disabled = false; btn.textContent = "💾 Запази опаковката"; alert("Грешка при запис: " + (e.message || e)); }
    });
    // Печат — трите документа от опаковъчните данни.
    const docRows = () => allStates().map(st => ({ ...st, ...calc(st) }));
    v.querySelector("#pko-packing").addEventListener("click", () => { collect(); packPrintPacking(o, docRows(), P); });
    v.querySelector("#pko-goods").addEventListener("click", () => { collect(); packPrintGoods(o, docRows()); });
    v.querySelector("#pko-pallets").addEventListener("click", () => {
      collect();
      const trayCnt = (P.tray || []).reduce((s, x) => s + x.boxes, 0);
      if (trayCnt && !confirm(`Внимание: ${trayCnt} кашона са „Настрани" и НЯМА да влязат в Палет описа. Да печатам ли все пак?`)) return;
      packPrintPallets(o, docRows(), P);
    });
    const palai = v.querySelector("#pko-palai");
    if (palai) palai.addEventListener("click", async () => {
      collect();
      if (typeof erpPalletAI !== "function") { alert("Модулът erp-pallet-ai.js не е зареден."); return; }
      erpPalletAI({ clientName: o.clientName, itemsText: await palItemsFromOrder(o), orderNo: o.clientNo || o.ourNo || "", orderId: o.id });
    });
    const addRowBtn = v.querySelector("#pko-addrow");
    if (addRowBtn) addRowBtn.addEventListener("click", () => { collect(); packAddRowPanel(o, P, () => render(), addRowBtn); });
    v.querySelectorAll(".pko-xdel").forEach(b => b.addEventListener("click", () => {
      collect();
      (P.extras || []).splice(Number(b.dataset.xi), 1);
      render();
    }));
    v.querySelectorAll(".pko-sel").forEach(cb => cb.addEventListener("change", () => {
      if (cb.checked) PKO_SEL.add(cb.dataset.key); else PKO_SEL.delete(cb.dataset.key);
      const bar = v.querySelector("#pko-selbar"); if (bar) bar.hidden = !PKO_SEL.size;
      const c = v.querySelector("#pko-selcnt"); if (c) c.textContent = PKO_SEL.size;
    }));
    const selSkip = v.querySelector("#pko-sel-skip");
    if (selSkip) selSkip.addEventListener("click", () => {
      collect();
      P.skip = P.skip || {};
      [...PKO_SEL].forEach(k => { P.skip[k] = 1; });
      PKO_SEL.clear();
      render();
    });
    const selQuick = v.querySelector("#pko-sel-quick");
    if (selQuick) selQuick.addEventListener("click", () => { collect(); packQuick([...PKO_SEL]); });
    const selLabel = v.querySelector("#pko-sel-label");
    if (selLabel) selLabel.addEventListener("click", () => {
      const sts = states.filter(st => PKO_SEL.has(st.key));
      if (!sts.length) { alert("Маркирай поне един ред с отметката пред кода."); return; }
      packLabelManualDialog(o, sts.map(st => ({ st, c: calc(st) })));
    });
    const selClear = v.querySelector("#pko-sel-clear");
    if (selClear) selClear.addEventListener("click", () => { PKO_SEL.clear(); render(); });
    const quickBtn = v.querySelector("#pko-quick");
    if (quickBtn) quickBtn.addEventListener("click", () => { collect(); packQuick([...PKO_SEL]); });
    v.querySelectorAll(".pko-unskip").forEach(b => b.addEventListener("click", () => {
      collect();
      if (P.skip) delete P.skip[b.dataset.key];
      render();
    }));
    renderPlan();
    renderDocs();
  };
  /* --- 📄 Документите НА ЖИВО (по Данко, 01.11): Пакинг листът и Палет
     описът се виждат до плана, пишеш корекции НАПРАВО в тях и „💾" ги пази
     (P.docEdits). Корекциите излизат във ВСИЧКИ разпечатки и в Работния
     доклад — докато данните не се променят (тогава падат, с предупреждение). */
  const renderDocs = () => {
    const docs = v.querySelector("#pko-docs"); if (!docs) return;
    const rows = allStates().map(st => ({ ...st, ...calc(st) }));
    if (!rows.some(r => r.boxes > 0)) { docs.innerHTML = ""; return; }
    const sig = packDocSig(rows, P);
    const ov = k => P.docEdits && P.docEdits[k] && P.docEdits[k].html ? P.docEdits[k] : null;
    const stale = k => { const x = ov(k); return x && x.sig !== sig; };
    const live = k => { const x = ov(k); return x && x.sig === sig; };
    const pkHtml = live("packing") ? P.docEdits.packing.html : packBodyPacking(o, rows, P);
    const plHtml = live("pallets") ? P.docEdits.pallets.html : packBodyPallets(o, rows, P).body;
    const card = (k, icon, title, html) => `
      <div class="pko-doc">
        <div class="pko-doc-head"><b>${icon} ${title}</b>
          ${live(k) ? '<span class="pko-doc-ed">✍ с корекции</span>' : stale(k) ? '<span class="pko-doc-ed" title="Данните горе се промениха след корекциите — документът е построен наново">⚠ корекциите паднаха</span>' : ""}
          <span class="spacer" style="flex:1"></span>
          <button type="button" class="btn btn-small btn-primary pko-doc-save" data-k="${k}" title="Пази корекциите от екрана — излизат във всички разпечатки и в Работния доклад">💾 Запази корекциите</button>
          <button type="button" class="btn btn-small pko-doc-print" data-k="${k}" title="Печат / PDF на документа както го виждаш (с корекциите от екрана)">🖨 Печат</button>
        </div>
        <div class="pko-doc-body" contenteditable="true" data-doc="${k}">${html}</div>
      </div>`;
    docs.innerHTML = `<h4 class="erp-group-head">📄 Документите на живо <span class="erp-muted" style="font-weight:400;font-size:12px">— пиши корекции направо в тях; „💾 Запази корекциите" ги пази и те излизат във ВСИЧКИ разпечатки (и в Работния доклад), докато данните горе не се променят</span></h4>
      <div class="pko-docs-wrap">${card("packing", "📦", "Пакинг лист", pkHtml)}${card("pallets", "🧱", "Палет опис", plHtml)}</div>`;
    docs.querySelectorAll(".pko-doc-save").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.k;
      const bodyEl = docs.querySelector(`.pko-doc-body[data-doc="${k}"]`);
      P.docEdits = P.docEdits || {};
      P.docEdits[k] = { html: bodyEl.innerHTML, sig };
      renderDocs();
    }));
    docs.querySelectorAll(".pko-doc-print").forEach(b => b.addEventListener("click", () => {
      const k = b.dataset.k;
      const bodyEl = docs.querySelector(`.pko-doc-body[data-doc="${k}"]`);
      const en = packIsExport(o);
      const title = (k === "packing" ? (en ? "Packing List — order " : "Пакинг лист — заявка ") : (en ? "Pallet List — order " : "Палет опис — заявка ")) + (o.ourNo || "");
      invPrintWindow(title, bodyEl.innerHTML, en ? "en" : "bg");
    }));
    // 🤖 Преводът пристига → документите БЕЗ запазени корекции се преначертават.
    if (packIsExport(o)) packEnLearn(() => renderDocs());
  };
  /* --- 3D редактор на палетния план ---
     Всеки КАШОН е отделна кутия. Клик маркира/отмаркира (може много
     наведнъж), после „⤵ Тук (N)" на целевия палет. Влаченето мести
     един кашон (или цялата селекция, ако влачиш маркиран). „Настрани"
     е страничният ред за разпределяне — кашоните там НЕ влизат в описа. */
  const SEL = new Set();   // избрани кашони: "pi:gi:k" (pi = -1 → Настрани)
  const contOf = pi => pi < 0 ? (P.tray = P.tray || []) : ((P.plan[pi] || {}).g || null);
  const moveSel = toPi => {
    if (!SEL.size) return;
    const byGroup = new Map();
    SEL.forEach(key => { const [pi, gi] = key.split(":").map(Number); if (pi === toPi) return; const k = pi + ":" + gi; byGroup.set(k, (byGroup.get(k) || 0) + 1); });
    const target = contOf(toPi); if (!target) { SEL.clear(); return; }
    const touched = new Set();
    byGroup.forEach((cnt, k) => {
      const [pi, gi] = k.split(":").map(Number);
      const cont = contOf(pi); if (!cont) return;
      const g = cont[gi]; if (!g) return;
      const n = Math.min(cnt, g.boxes);
      g.boxes -= n; touched.add(pi);
      const same = target.find(x => x !== g && x.code === g.code && x.per === g.per && !x.part === !g.part);
      if (same) same.boxes += n; else target.push({ code: g.code, boxes: n, per: g.per, part: g.part });
    });
    touched.forEach(pi => { const cont = contOf(pi); for (let i = cont.length - 1; i >= 0; i--) if (cont[i].boxes <= 0) cont.splice(i, 1); });
    SEL.clear();
    renderPlan(); refreshStats();   // само планът + числата — БЕЗ пълен ререндер (скорост)
  };
  // Обновява само числата, които зависят от палетния план (без ререндер на екрана).
  const refreshStats = () => {
    const states = allStates().map(st => ({ ...st, ...calc(st) }));
    const net = states.reduce((s, c) => s + (c.netKg || 0), 0);
    const fracSum = states.reduce((s, c) => s + (c.pallets || 0), 0);
    const built = packPlanPallets(states, P);
    const palletsUp = built.length || Math.ceil(fracSum - 1e-9);
    const smallCnt = built.filter(p => p.small).length;
    const palKg = built.length ? packPalletsKg(built, P.palletKg) : palletsUp * packNum(P.palletKg || 20);
    const s1 = v.querySelector("#pko-palsum"); if (s1) s1.textContent = palletsUp;
    const s2 = v.querySelector("#pko-palbrk"); if (s2) s2.textContent = smallCnt ? ` (${palletsUp - smallCnt} × 120×80 + ${smallCnt} × 60×80)` : "";
    const s3 = v.querySelector("#pko-gross"); if (s3) s3.textContent = (Math.round((net + palKg) * 10) / 10) + " кг";
    const s4 = v.querySelector("#pko-palfoot"); if (s4) s4.innerHTML = `${palletsUp}${fracSum ? ` <span class="erp-muted">(${Math.round(fracSum * 100) / 100})</span>` : ""}`;
    renderDocs();   // документите на живо следват всяка промяна по плана
  };
  const renderPlan = () => {
    const box = v.querySelector("#pko-plan"); if (!box) return;
    const rows = allStates().map(st => ({ ...st, ...calc(st) })).filter(r => r.boxes > 0);
    if (!rows.length) { box.innerHTML = ""; return; }
    const sig = packPlanSig(rows);
    if (!Array.isArray(P.plan) || P.planSig !== sig) {
      // Първо запомнената подредба на клиента (ако има), иначе автоматиката.
      P.plan = packPlanFromTemplate(rows, o.clientName) || packPlanAuto(rows);
      P.planSig = sig; P.tray = []; SEL.clear();
    }
    packPlanNorm(P);
    P.tray = P.tray || [];
    const info = {}; rows.forEach(r => { info[r.code] = r; });
    /* --- Истинска 3D визия (изометрия). Всичко е в СМ, после се проектира:
       екранX = (x − y)·K, екранY = (x + y)/2·K − z·K. Кашонът е с реалните
       размери: най-голямото число = дължина, средното = ширина, най-малкото
       = височина. Палетът е 120×80 (или 60×80), дебелина 12 см. --- */
    const K = 1.4, PALH = 12;
    // Пликът не е кашон: рисува се като ТОРБА (ниска, 2-3 кг) — по Данко, 01.11.
    const isBagCode = code => /плик/i.test(String((info[code] || {}).boxType || ""));
    const dimsOf = code => {
      if (isBagCode(code)) return { l: 36, w: 26, h: 13, bag: 1 };
      if (/европалет/i.test(String((info[code] || {}).boxType || ""))) return { l: 118, w: 78, h: 36 };
      const nums = (String((info[code] || {}).boxSize || "").match(/\d+/g) || []).map(Number).filter(n => n > 0).sort((a, b) => b - a);
      if (!nums.length) return { l: 40, w: 30, h: 25 };
      const l = Math.min(nums[0], 200);
      const w = nums[1] ? Math.min(nums[1], 120) : Math.round(l * 0.7);
      const h = nums[2] || Math.round(w * 0.8);
      return { l, w, h };
    };
    /* РЕАЛНИТЕ схеми на рампата (чертежите на Данко, 02.11.2026), на евро
       палет 120×80: ГОЛЯМ кашон (80×36×23) — 2 по дължина един до друг +
       3-ти НАПРЕЧНО (3 на слой); СРЕДЕН кашон (60×30×12) — 6 на слой: по
       3 в две половини, средният ОБЪРНАТ НАСТРАНИ (на ребро, 60×12, h=30). */
    const packLayerSlots = bt => /голям кашон/i.test(bt)
      ? { h: 23, slots: [{ x: 0, y: 0, l: 80, w: 36, h: 23 }, { x: 0, y: 36, l: 80, w: 36, h: 23 }, { x: 80, y: 0, l: 36, w: 80, h: 23 }] }
      : /среден кашон/i.test(bt)
        ? { h: 30, slots: [{ x: 0, y: 0, l: 60, w: 30, h: 12 }, { x: 0, y: 30, l: 60, w: 12, h: 30 }, { x: 0, y: 42, l: 60, w: 30, h: 12 }, { x: 60, y: 0, l: 60, w: 30, h: 12 }, { x: 60, y: 30, l: 60, w: 12, h: 30 }, { x: 60, y: 42, l: 60, w: 30, h: 12 }] }
        : null;
    const layoutBoxes = (g, PL, PW) => {
      const units = [];
      (g || []).forEach((x, gi) => { const d = dimsOf(x.code); for (let k = 0; k < x.boxes; k++) units.push({ ...d, code: x.code, per: x.per, part: x.part, gi, k }); });
      // Еднородни палети от Голям/Среден кашон → точната схема на рампата.
      if (units.length && PL === 120 && PW === 80) {
        const bts = [...new Set(units.map(u => String((info[u.code] || {}).boxType || "")))];
        const pat = bts.length && bts.every(bt => /голям кашон/i.test(bt)) ? packLayerSlots("Голям кашон")
          : bts.length && bts.every(bt => /среден кашон/i.test(bt)) ? packLayerSlots("Среден кашон") : null;
        if (pat) {
          units.forEach((u, idx) => {
            const sl = pat.slots[idx % pat.slots.length];
            u.x = sl.x; u.y = sl.y; u.z = Math.floor(idx / pat.slots.length) * pat.h;
            u.l = sl.l; u.w = sl.w; u.h = sl.h;
          });
          return { units };
        }
      }
      let cx = 0, cy = 0, cz = 0, rowW = 0, layH = 0;
      units.forEach(u => {
        const l = Math.min(u.l, PL), w = Math.min(u.w, PW);
        if (cx + l > PL + 0.01) { cx = 0; cy += rowW; rowW = 0; }
        if (cy + w > PW + 0.01) { cy = 0; cx = 0; cz += layH; layH = 0; rowW = 0; }
        u.x = cx; u.y = cy; u.z = cz; u.l = l; u.w = w;
        cx += l; rowW = Math.max(rowW, w); layH = Math.max(layH, u.h);
      });
      return { units };
    };
    const pal3d = (p, pi) => {
      // Обикновен палет 120×80 / 60×80, или „подът" (буферът) — широка площ без палет.
      const PL = p.floor ? 200 : (p.small ? 60 : 120), PW = p.floor ? 130 : 80;
      const baseH = p.floor ? 3 : PALH, baseCol = p.floor ? "#c9d2dd" : "#b07a34";
      const { units } = layoutBoxes(p.g, PL, PW);
      const maxTop = Math.max(30, ...units.map(u => u.z + u.h));
      const offX = PW * K + 4, offY = maxTop * K + 4;
      const W = Math.round((PL + PW) * K + 8), H = Math.round((PL + PW) * 0.5 * K + (maxTop + baseH) * K + 8);
      const pr = (x, y, z) => [Math.round((x - y) * K + offX), Math.round(((x + y) * 0.5 - z) * K + offY)];
      const face = (p0, a, b, c, d, wdt, hgt, col, br, key, tip, sel) =>
        `<div class="pk3i-f${sel ? " selq" : ""}" ${key ? `data-key="${key}" draggable="true" title="${tip || ""}"` : ""} style="width:${Math.round(wdt)}px;height:${Math.round(hgt)}px;background:${col};filter:brightness(${br});transform:matrix(${a},${b},${c},${d},${p0[0]},${p0[1]})"></div>`;
      const cub = (x, y, z, l, w, h, col, key, sel, tip) =>
        face(pr(x + l, y, z + h), -K, .5 * K, 0, K, w, h, col, .6, key, tip, sel)
          + face(pr(x, y + w, z + h), K, .5 * K, 0, K, l, h, col, .84, key, tip, sel)
          + face(pr(x, y, z + h), K, .5 * K, -K, .5 * K, l, w, col, 1.1, key, tip, sel);
      let html = cub(0, 0, -baseH, PL, PW, baseH, baseCol, null, false);
      [...units].sort((a, b) => (a.x + a.y + a.z) - (b.x + b.y + b.z)).forEach(u => {
        const key = pi + ":" + u.gi + ":" + u.k;
        const inf = info[u.code] || {};
        const tip = `${escapeAttr(u.code)} · ${escapeAttr(inf.name || "")} — 1 ${u.bag ? "плик" : "кашон"} × ${u.per} бр.${u.part ? " (непълен)" : ""}${inf.boxSize ? " · " + escapeAttr(inf.boxSize) : ""}. Клик = маркирай, влачи = премести.`;
        if (u.bag) {
          const c = pr(u.x + u.l / 2, u.y + u.w / 2, u.z);
          const bw = Math.round((u.l + u.w) * K * 0.72), bh = Math.round(u.h * K + (u.l + u.w) * 0.2 * K);
          html += `<div class="pk3i-bag${SEL.has(key) ? " selq" : ""}" data-key="${key}" draggable="true" title="${tip}" style="left:${c[0] - Math.round(bw / 2)}px;top:${c[1] - bh}px;width:${bw}px;height:${bh}px"></div>`;
        } else html += cub(u.x, u.y, u.z, u.l, u.w, u.h, packColor(u.code), key, SEL.has(key), tip);
        if (u.part) { const c = pr(u.x + u.l / 2, u.y + u.w / 2, u.z + u.h); html += `<span class="pk3i-part" style="left:${c[0]}px;top:${c[1]}px">${u.per} бр.</span>`; }
      });
      // По една табелка на артикул — четима, не се върти с кутиите.
      const byG = new Map();
      units.forEach(u => { const c = pr(u.x + u.l / 2, u.y + u.w / 2, u.z + u.h); const a = byG.get(u.gi) || { n: 0, sx: 0, sy: 0, gi: u.gi }; a.n++; a.sx += c[0]; a.sy += c[1]; byG.set(u.gi, a); });
      byG.forEach(a => {
        const g = (p.g || [])[a.gi]; if (!g) return;
        html += `<span class="pk3i-lbl">${escapeHtml(packBoxLabel((info[g.code] || {}).name, g.code))} · ${g.boxes}×${g.per}</span>`.replace("class=\"pk3i-lbl\"", `class="pk3i-lbl" style="left:${Math.round(a.sx / a.n)}px;top:${Math.round(a.sy / a.n) - 8}px"`);
      });
      return `<div class="pk3i-scene" style="width:${W}px;height:${H}px">${html}</div>`;
    };
    const dropBtn = pi => `<button class="btn btn-small btn-primary" data-moveto="${pi}" style="display:none">⤵ Тук</button>`;
    const palletHtml = (p, pi) => {
      const g = p.g || [];
      // Малкият палет 60×80 побира половината кашони на 120×80.
      const capOf = x => { const c = packNum((info[x.code] || {}).perPallet) || x.boxes || 1; return p.small ? Math.max(1, c / 2) : c; };
      // Дребното „върху палет" (пликове, връзки) НЕ пълни процента — то е отгоре.
      const pct = Math.round(g.reduce((s, x) => (Number((info[x.code] || {}).rideOn) > 0 ? s : s + x.boxes / capOf(x)), 0) * 100);
      const kg = g.reduce((s, x) => s + x.boxes * x.per * packNum((info[x.code] || {}).kgPer), 0);
      return `<div class="pk3d-pallet${pct > 100 ? " pk3d-overfull" : ""}" data-pi="${pi}">
        <div class="pk3d-head"><b>Палет №${pi + 1}</b><span><button type="button" class="btn btn-small" data-palsize="${pi}" title="Смени размера: стандартен евро 120×80 ↔ малък 60×80">${p.small ? "60×80" : "120×80"}</button> ${pct}%${kg ? " · " + Math.round(kg * 10) / 10 + " кг" : ""}${g.length > 1 ? " · комбиниран" : ""}</span></div>
        <div class="pk3d-fill${pct > 100 ? " over" : ""}"><div style="width:${Math.min(100, pct)}%"></div></div>
        ${g.length ? pal3d(p, pi) : `${pal3d(p, pi)}<div class="erp-muted" style="text-align:center">празен палет</div>`}
        ${(p.extra || []).length ? `<div class="pk3d-extra">${p.extra.map((x, xi) => `<div class="pk3d-extrarow"><span>${x.kind === "acc" ? "🔩" : x.kind === "prod" ? "📦" : "✍"} ${escapeHtml(x.text)}</span><button class="btn btn-small" data-exdel="${pi}:${xi}" title="Махни от палета">×</button></div>`).join("")}</div>` : ""}
        <div class="pk3d-actions">
          ${dropBtn(pi)}
          <button class="btn btn-small" data-exadd="${pi}" title="Добави към ПАЛЕТНИЯ ОПИС на този палет: продукт от заявката, аксесоар или свободен текст — само имена и бройки">➕ Добави</button>
          ${g.length ? "" : `<button class="btn btn-small btn-danger" data-delpal="${pi}">× Махни</button>`}
        </div>
      </div>`;
    };
    // 🎯 БУФЕРЪТ (подът): кашоните извън палетите лежат на земята — пак 3D.
    const trayCnt = P.tray.reduce((s, x) => s + x.boxes, 0);
    const floorHtml = `<div class="pk3d-pallet pk3d-floor" data-pi="-1" title="Хвърли кашони тук (влачене), или маркирай и кликни върху пода — отиват в буфера">
        <div class="pk3d-head"><b>🎯 Под (буфер)</b><span>${trayCnt ? trayCnt + " кашона · ⚠ не влизат в Палет описа" : "хвърли кашони тук"}</span></div>
        ${trayCnt ? pal3d({ g: P.tray, floor: 1 }, -1) : '<div class="pk3d-floorempty"><span class="big">🎯</span><span>Пусни кашони тук —<br>лягат на пода, после ги качваш обратно</span></div>'}
        <div class="pk3d-actions">${dropBtn(-1)}</div>
      </div>`;
    box.innerHTML = `<h4 class="erp-group-head">🧱 План на палетите <span class="erp-muted" style="font-weight:400;font-size:12px">— клик върху кашон = маркирай (много), после „⤵ Тук" или клик върху пода; влаченето също работи. „🧠 Запомни" = стандартен палет за клиента.</span></h4>
      <div class="hint" id="pk3d-selbar" style="margin:4px 0" hidden>✔ Маркирани: <b id="pk3d-selcnt">0</b> кашона — „⤵ Тук" на целта (палет или пода), или <button class="btn btn-small" id="pk3d-desel">откажи</button></div>
      <div class="pk3d-wrap">${P.plan.map(palletHtml).join("")}
        ${floorHtml}
        <div class="pk3d-pallet pk3d-newpal">
          <button class="btn btn-small" id="pk3d-add">+ Палет</button>
          <button class="btn btn-small" id="pk3d-auto" title="Строи плана наново: цели палети по изделие + комбинирани остатъци">↺ Авто подредба</button>
          <button class="btn btn-small" id="pk3d-clear" title="Сваля всички кашони на пода — редиш палетите от нулата">⬇ Всичко на пода</button>
        </div>
      </div>`;
    const updateSelUI = () => {
      const bar = box.querySelector("#pk3d-selbar"); if (bar) bar.hidden = !SEL.size;
      const c = box.querySelector("#pk3d-selcnt"); if (c) c.textContent = SEL.size;
      box.querySelectorAll("[data-moveto]").forEach(b => { b.style.display = SEL.size ? "" : "none"; b.textContent = "⤵ Тук (" + SEL.size + ")"; });
    };
    box.querySelectorAll("[data-key]").forEach(b => {
      const key = b.dataset.key;
      // Маркиране БЕЗ прерисуване — само класове + броячи (мигновено).
      b.addEventListener("click", e => {
        e.stopPropagation();
        if (SEL.has(key)) SEL.delete(key); else SEL.add(key);
        box.querySelectorAll(`[data-key="${key}"]`).forEach(f => f.classList.toggle("selq", SEL.has(key)));
        updateSelUI();
      });
      b.addEventListener("dragstart", e => { e.dataTransfer.setData("text/plain", key); });
    });
    box.querySelectorAll(".pk3d-pallet[data-pi]").forEach(card => {
      card.addEventListener("dragover", e => { e.preventDefault(); card.classList.add("pk3d-over"); });
      card.addEventListener("dragleave", () => card.classList.remove("pk3d-over"));
      card.addEventListener("drop", e => {
        e.preventDefault(); card.classList.remove("pk3d-over");
        const m = String(e.dataTransfer.getData("text/plain") || "").match(/^(-?\d+):(\d+):(\d+)$/);
        if (!m) return;
        const key = m[0], toPi = Number(card.dataset.pi);
        // влачиш маркиран кашон → мести цялата селекция; иначе само този
        setTimeout(() => { if (!SEL.has(key)) { SEL.clear(); SEL.add(key); } moveSel(toPi); }, 0);
      });
    });
    box.querySelectorAll("[data-moveto]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); moveSel(Number(b.dataset.moveto)); }));
    box.querySelectorAll("[data-delpal]").forEach(b => b.addEventListener("click", () => { P.plan.splice(Number(b.dataset.delpal), 1); SEL.clear(); renderPlan(); refreshStats(); }));
    box.querySelectorAll("[data-palsize]").forEach(b => b.addEventListener("click", e => {
      e.stopPropagation();
      const p = P.plan[Number(b.dataset.palsize)]; if (!p) return;
      p.small = p.small ? 0 : 1;
      renderPlan(); refreshStats();
    }));
    const desel = box.querySelector("#pk3d-desel"); if (desel) desel.addEventListener("click", () => { SEL.clear(); renderPlan(); });
    const fl = box.querySelector(".pk3d-floor"); if (fl) fl.addEventListener("click", e => {
      if (e.target.closest("[data-key]") || e.target.closest("button")) return;
      if (SEL.size) moveSel(-1);
    });
    box.querySelectorAll("[data-exadd]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); packExtraPanel(o, P, Number(b.dataset.exadd), () => { renderPlan(); }, b); }));
    box.querySelectorAll("[data-exdel]").forEach(b => b.addEventListener("click", e => {
      e.stopPropagation();
      const [pi, xi] = b.dataset.exdel.split(":").map(Number);
      const p = P.plan[pi]; if (!p || !p.extra) return;
      p.extra.splice(xi, 1); renderPlan();
    }));
    const add = box.querySelector("#pk3d-add"); if (add) add.addEventListener("click", () => { P.plan.push({ small: 0, g: [] }); renderPlan(); });
    const auto = box.querySelector("#pk3d-auto"); if (auto) auto.addEventListener("click", () => { P.plan = packPlanAuto(rows); P.planSig = sig; P.tray = []; SEL.clear(); renderPlan(); refreshStats(); });
    const clr = box.querySelector("#pk3d-clear"); if (clr) clr.addEventListener("click", () => {
      P.plan.forEach(p => (p.g || []).forEach(g => {
        const same = P.tray.find(x => x.code === g.code && x.per === g.per && !x.part === !g.part);
        if (same) same.boxes += g.boxes; else P.tray.push({ ...g });
      }));
      P.plan.forEach(p => { p.g = []; });
      SEL.clear(); renderPlan(); refreshStats();
    });
    updateSelUI();
  };
  render();
}

/* ---------- Печат от ОПАКОВКИ за заявка извън опаковъчния изглед ----------
   Стокова разписка / Packing List / Палет опис ВИНАГИ черпят от Опаковки:
   o.packing (записаното по заявката) + картотеката. Ползва се от бутоните
   в Заявки и във Фактури. kind: "goods" | "packing" | "pallets". */
async function erpPackDocRows(o) {
  if (!PACKAGING) { try { await erpPackLoad(); } catch (e) {} }
  const P = o.packing || {};
  // ➕ Добавените редове (болтове, амортисьори, по молба на клиента) —
  // влизат в документите наравно с редовете по заявката.
  const extras = (P.extras || []).map((x, j) => {
    const spec = erpPackFind(x.code, o.clientName);
    const mult = Number(x.unitMult) || 1;
    const st = {
      key: "x" + j, code: x.code || "", name: x.name || "",
      enAlt: String((spec && spec.clientProductName) || "").trim(),
      qty: erpToNum(x.qty) || 0, unitMult: mult, sideMode: x.sideMode || "set",
      kgPer: x.kgPer != null && x.kgPer !== "" ? x.kgPer : ((spec && spec.kgPerPiece) || 0),
      boxType: x.boxType || ((spec && spec.boxType) || ""),
      boxSize: x.boxSize || ((spec && spec.boxSize) || ""),
      nonstd: x.nonstd || "", addBox: x.addBox || "",
      perBox: x.perBox != null && x.perBox !== "" ? x.perBox : (spec && packNum(spec.piecesPerBox) > 0 ? Math.round(packNum(spec.piecesPerBox)) : 0),
      perPallet: /европалет/i.test(String(x.boxType || "")) ? 1 : (x.perPallet != null && x.perPallet !== "" ? x.perPallet : ((spec && spec.boxesPerPallet) || 0)),
      rideOn: Number(x.rideOn) || 0,
    };
    if (/европалет/i.test(String(st.boxType || "")) && !(packNum(st.perBox) > 0) && st.qty > 0) st.perBox = st.qty;
    const perPallet = packNum(st.perPallet);
    const rc = packRowCalc(st.qty, st.perBox, st.kgPer, st.unitMult);
    return { ...st, boxes: rc.boxes, bdText: rc.bdText, effQty: rc.effQty, pallets: (st.rideOn > 0 || !(rc.boxes > 0 && perPallet > 0)) ? 0 : rc.boxes / perPallet, netKg: rc.netKg };
  });
  const docKeys = packRowKeysOf(o);   // същите ключове като екрана (код / „код#2")
  return (o.lines || []).map((l, i) => {
    const key = docKeys[i];
    const r = (P.rows || {})[key] || {};
    const spec = erpPackFind(l.code, o.clientName);
    const mult = (r.unitMult != null ? Number(r.unitMult) : Number((spec || {}).unitMult)) || 1;
    const st = {
      key, code: l.code || "", name: l.name || "",
      // „име при клиента" (от реда на заявката или картотеката) — за
      // английските документи то бие машинния превод.
      enAlt: String(l.clientName || (spec && spec.clientProductName) || "").trim(),
      // qty е в ЕДИНИЦАТА на реда (броя или К-ТА); kgPer е за единица —
      // кг-то при комплекти НЕ се удвоява, бройките/кашоните — да (по страни).
      qty: r.qty != null ? (erpToNum(r.qty) || 0) : packLeftQty(l),
      unitMult: mult, sideMode: r.sideMode || (spec || {}).sideMode || "set",
      kgPer: r.kgPer != null ? r.kgPer : packKgFor(l.code, o.clientName, l.productId),
      boxType: r.boxType != null ? r.boxType : ((spec && spec.boxType) || ""),
      boxSize: r.boxSize != null ? r.boxSize : ((spec && spec.boxSize) || ""),
      nonstd: r.nonstd != null ? r.nonstd : ((spec && spec.nonStdPacking) || ""),
      addBox: r.addBox != null ? r.addBox : ((spec && spec.addBoxNote) || ""),
      perBox: r.perBox != null ? r.perBox : (spec && packNum(spec.piecesPerBox) > 0 ? Math.round(packNum(spec.piecesPerBox)) : ((spec && packNum(spec.kgPerBox) > 0 && packNum(spec.kgPerPiece) > 0) ? Math.round(packNum(spec.kgPerBox) / packNum(spec.kgPerPiece)) : 0)),
      perPallet: r.perPallet != null ? r.perPallet : ((spec && spec.boxesPerPallet) || 0),
      rideOn: Number(r.rideOn) || (r.ride ? 1 : 0),   // 🚛 върху палет № N (по заявка)
    };
    if (/европалет/i.test(String(st.boxType || ""))) {
      st.perPallet = 1;   // 1 опаковка = 1 палет
      if (!(packNum(st.perBox) > 0) && st.qty > 0) st.perBox = st.qty;   // празно = всичко на 1 палет
    }
    const perPallet = packNum(st.perPallet);
    const rc = packRowCalc(st.qty, st.perBox, st.kgPer, st.unitMult);
    return { ...st, boxes: rc.boxes, bdText: rc.bdText, effQty: rc.effQty, pallets: (st.rideOn > 0 || !(rc.boxes > 0 && perPallet > 0)) ? 0 : rc.boxes / perPallet, netKg: rc.netKg };
  }).filter(r => r.qty > 0 && !(P.skip && P.skip[r.key])).concat(extras);
}
async function erpPackPrintFor(o, kind) {
  if (!o) { alert("Няма заявка."); return; }
  const rows = await erpPackDocRows(o);
  const P = o.packing || { rows: {}, palletKg: 20 };
  if (!rows.some(r => r.boxes > 0)) {
    if (confirm("Опаковката на тази заявка НЕ е попълнена — тези документи черпят кашоните и теглата от ОПАКОВКИ.\nДа отворя ли опаковъчния изглед, за да я попълниш?")) {
      if (typeof erpPackOrderOpen === "function") { erpPackOrderOpen(o.id); return; }
    }
  }
  if (kind === "goods") packPrintGoods(o, rows);
  else if (kind === "packing") packPrintPacking(o, rows, P);
  else packPrintPallets(o, rows, P);
}
/* Заявката, свързана с фактура — по Order No (клиентския/нашия номер). */
async function erpPackOrderForInvoice(inv) {
  try { if ((typeof erpCOList === "undefined" || !erpCOList) && typeof erpLoadCustomerOrders === "function") await erpLoadCustomerOrders(); } catch (e) {}
  const list = (typeof erpCOList !== "undefined" && erpCOList) || [];
  const ref = String((inv && inv.orderRef) || "").trim().toLowerCase();
  if (!ref) return null;
  return list.find(x => String(x.clientNo || "").trim().toLowerCase() === ref || String(x.ourNo || "").trim().toLowerCase() === ref) || null;
}

/* Остатъкът за доставка по ред от заявката: поръчано − доставено (както
   в Работния доклад). Опаковката по подразбиране е ЗА ОСТАТЪКА (Данко, 02.11). */
function packLeftQty(l) {
  const q = erpToNum((l || {}).qty) || 0;
  return Math.max(0, q - Math.min(Math.max(0, Number((l || {}).delivered) || 0), q));
}

/* Кашоните на едно изделие: пълни кашони + един непълен с остатъка.
   Пример: 150 бр. по 56 в кашон → 2×56 + 1×38 (текстът е за жените на кашоните). */
function packBoxBreakdown(qty, perBox) {
  const pb = packNum(perBox);
  if (!(pb > 0) || !(qty > 0)) return { full: 0, rest: 0, boxes: 0, text: "" };
  const full = Math.floor(qty / pb);
  const rest = Math.round((qty - full * pb) * 100) / 100;
  const boxes = full + (rest > 0 ? 1 : 0);
  const parts = [];
  if (full > 0) parts.push(`${full}×${pb}`);
  if (rest > 0) parts.push(`1×${rest}`);
  return { full, rest, boxes, text: parts.join(" + ") };
}

/* Сметката на един ред С МЕРНА ЕДИНИЦА (по Данко, 01.11.2026):
   „к-та ×2" = ляв + десен. КИЛОГРАМИТЕ СА ЗА КОМПЛЕКТ (не се удвояват!),
   а БРОЙКИТЕ и КАШОНИТЕ се удвояват — кашон съдържа САМО леви или САМО
   десни: 200 к-та по 30 в кашон → леви 6×30 + 1×20 и десни 6×30 + 1×20. */
function packRowCalc(qty, perBox, kgPer, unitMult) {
  const mult = Number(unitMult) || 1;
  if (mult === 2) {
    const side = packBoxBreakdown(qty, perBox);   // по страна: бройката на страната = броя к-та
    return {
      boxes: side.boxes * 2,
      bdText: side.boxes ? `леви: ${side.text} · десни: ${side.text}` : "",
      effQty: qty * 2,
      netKg: Math.round(qty * packNum(kgPer) * 10) / 10,   // кг-то е ЗА К-Т
      sideBd: side,
    };
  }
  const bd = packBoxBreakdown(qty, perBox);
  return { boxes: bd.boxes, bdText: bd.text, effQty: qty, netKg: Math.round(qty * packNum(kgPer) * 10) / 10, sideBd: null };
}

/* Разпределя кашоните по палети — както се прави на рампата:
   1) всяко изделие първо пълни ЦЕЛИ палети само със свои кашони;
   2) остатъчните кашони от ВСИЧКИ изделия се комбинират на общи палети —
      частта от палета на всяко изделие е кашони ÷ кашони-на-палет,
      редим най-големите остатъци първи и допълваме, докато палетът се напълни. */
function packBuildPallets(rows) {
  // „Върху другите": дребното (пликове, връзки тръби) НЕ прави свой палет —
  // качва се върху опаковките на първия палет (по Данко, 01.11.2026).
  const rideNo = r => Number(r.rideOn) || (r.ride ? 1 : 0);
  const rideRows = rows.filter(r => rideNo(r) > 0 && r.boxes > 0);
  rows = rows.filter(r => !(rideNo(r) > 0));
  // Комплектите (×2) се цепят на ЛЕВИ и ДЕСНИ: кашон само с една страна;
  // бройката на страната = броят к-та, кг-то на страната = половината к-т.
  const expanded = [];
  rows.forEach(r => {
    if ((Number(r.unitMult) || 1) === 2 && r.boxes > 0) {
      ["леви", "десни"].forEach(side => expanded.push({
        ...r, kgPer: packNum(r.kgPer) / 2, unitMult: 1,
        name: (r.name ? r.name + " — " : "") + side,
        noMix: r.sideMode === "side",   // „по страна": палет само с една страна
      }));
    } else expanded.push(r);
  });
  rows = expanded;
  // Само редове с РЪЧНО въведено „опаковки на палет" влизат в подредбата
  // (по Данко, 01.11: без мълчаливо „всичко на един палет" при празно поле).
  const items = rows.filter(r => r.boxes > 0 && packNum(r.perPallet) > 0).map(r => {
    const pb = packNum(r.perBox) || 0;
    const bd = packBoxBreakdown(r.qty, pb);
    return { r, pb, perPal: packNum(r.perPallet), full: bd.full, rest: bd.rest, noMix: !!r.noMix };
  });
  const left = it => it.full + (it.rest > 0 ? 1 : 0);
  const take = (it, n) => { // сваля n кашона от изделието (пълните първи, непълният последен)
    const f = Math.min(n, it.full); it.full -= f;
    let restQty = 0;
    if (f < n && it.rest > 0) { restQty = it.rest; it.rest = 0; }
    const boxes = f + (restQty > 0 ? 1 : 0);
    const qty = f * it.pb + restQty;
    const parts = []; if (f > 0) parts.push(`${f}×${it.pb}`); if (restQty > 0) parts.push(`1×${restQty}`);
    return { code: it.r.code, name: it.r.name, boxes, qty, full: f, rest: restQty, pb: it.pb, text: parts.join(" + "), kg: Math.round(qty * packNum(it.r.kgPer) * 10) / 10 };
  };
  const pallets = [];
  // 1) цели палети по изделие
  items.forEach(it => { while (left(it) >= it.perPal) pallets.push({ items: [take(it, it.perPal)] }); });
  // 2а) „по страна": остатъкът отива на СОБСТВЕН палет — страните не се смесват
  items.filter(it => it.noMix && left(it) > 0).forEach(it => pallets.push({ items: [take(it, left(it))] }));
  // 2б) остатъците — на общи (комбинирани) палети, first-fit по заетата част
  const mixed = [];
  items.filter(it => !it.noMix && left(it) > 0)
    .map(it => ({ it, frac: left(it) / it.perPal }))
    .sort((a, b) => b.frac - a.frac)
    .forEach(x => {
      let m = mixed.find(mm => mm.frac + x.frac <= 1.0001);
      if (!m) { m = { frac: 0, items: [] }; mixed.push(m); }
      m.items.push(take(x.it, left(x.it))); m.frac += x.frac;
    });
  mixed.forEach(m => pallets.push({ items: m.items }));
  if (rideRows.length) {
    if (!pallets.length) pallets.push({ items: [] });   // само дребно → пак трябва палет
    rideRows.forEach(r => {
      // Качва се върху ИЗБРАНИЯ палет (по Данко, 01.11); ако го няма — върху последния.
      const idx = Math.min(Math.max(1, rideNo(r)), pallets.length) - 1;
      pallets[idx].items.push({
        code: r.code, name: r.name, boxes: r.boxes, qty: r.qty, full: r.boxes, rest: 0,
        pb: packNum(r.perBox) || 0, text: "отгоре върху палета",
        kg: Math.round(r.qty * packNum(r.kgPer) * 10) / 10,
      });
    });
  }
  pallets.forEach((p, i) => { p.no = i + 1; });
  return pallets;
}

/* --- РЪЧНИЯТ план на палетите (редактируем; пази се в o.packing.plan) ---
   Планът е списък от палети; всеки палет е списък групи {code, boxes, per, part}
   (part = непълен кашон). Подписът пази плана валиден: промени ли се заявката
   (бройки/кашони), планът се строи наново от автоматиката. */
// „v2" в подписа: плановете отпреди фикса на комплектите (01.11, вечерта)
// се строят наново — старите бяха с изгубени/дублирани кашони по страни.
function packPlanSig(rows) { return "v2;" + rows.map(r => `${r.code}|${r.qty}|${packNum(r.perBox)}|${packNum(r.perPallet)}|${Number(r.rideOn) || (r.ride ? 1 : 0)}|${Number(r.unitMult) || 1}|${r.sideMode || ""}`).join(";"); }
/* Палет в плана: { small: 0|1, g: [групи] }. small = малък палет 60×80
   (половин вместимост и половин тегло); стандартът е ЕВРО ПАЛЕТ 120×80. */
function packPlanNorm(P) {
  if (P && Array.isArray(P.plan)) P.plan = P.plan.map(p => Array.isArray(p) ? { small: 0, g: p } : (p && Array.isArray(p.g) ? p : { small: 0, g: [] }));
}
function packPlanAuto(rows) {
  return packBuildPallets(rows).map(p => {
    const g = [];
    p.items.forEach(x => {
      if (x.full > 0) g.push({ code: x.code, boxes: x.full, per: x.pb });
      if (x.rest > 0) g.push({ code: x.code, boxes: 1, per: x.rest, part: 1 });
    });
    return { small: 0, g };
  });
}
/* Палетите за ДОКУМЕНТИТЕ: ръчният план (ако е валиден), иначе автоматиката. */
function packPlanPallets(rows, P) {
  rows = rows.filter(r => r.boxes > 0);
  if (!P || !Array.isArray(P.plan) || P.planSig !== packPlanSig(rows)) return packBuildPallets(rows).map(p => ({ ...p, small: 0 }));
  packPlanNorm(P);
  const info = {}; rows.forEach(r => { info[r.code] = r; });
  return P.plan.map(p => {
    const by = new Map();
    (p.g || []).forEach(x => {
      const it = by.get(x.code) || { code: x.code, name: (info[x.code] || {}).name || "", boxes: 0, qty: 0, parts: [] };
      it.boxes += x.boxes; it.qty += x.boxes * x.per; it.parts.push(`${x.boxes}×${x.per}`);
      by.set(x.code, it);
    });
    return { small: p.small ? 1 : 0, extra: (p.extra || []).slice(), items: [...by.values()].map(it => ({ ...it, text: it.parts.join(" + "), kg: Math.round(it.qty * packNum((info[it.code] || {}).kgPer) * 10) / 10 })) };
  }).filter(p => p.items.length || (p.extra || []).length).map((p, i) => ({ ...p, no: i + 1 }));
}
/* --- СТАНДАРТНИ ПАЛЕТИ (запомнени по клиент) ---
   Запомнят се само палетите с отметка „🧠 Запомни" — с ТОЧНИТЕ бройки
   кашони (стандартният палет на клиента). При нова заявка всеки
   стандартен палет се нарежда отново и се ПОВТАРЯ, докато има пълни
   кашони за него; остатъкът минава през автоматиката. */
function packLayoutTemplate(P) {
  // Целият план се пази като стандарт за клиента (със „Запази опаковката") —
  // палетите се повтарят при следваща заявка, докато има пълни кашони.
  const pallets = (P.plan || []).map(p => {
    const per = {}; (p.g || []).forEach(x => { per[x.code] = (per[x.code] || 0) + x.boxes; });
    return { small: p.small ? 1 : 0, extra: (p.extra || []).slice(), items: Object.keys(per).map(code => ({ code, boxes: per[code] })) };
  }).filter(p => p.items.length);
  return pallets.length ? { pallets } : null;
}
function packPlanFromTemplate(rows, clientName) {
  const t = PACK_LAYOUTS && PACK_LAYOUTS[packNorm(clientName)];
  if (!t || !Array.isArray(t.pallets) || !t.pallets.length) return null;
  // Комплектите (×2) се редят по СТРАНИ — старите шаблони не знаят за това
  // (брояха кашоните без удвояването и планът губеше/дублираше кашони).
  // При к-та шаблонът отстъпва на автоматиката (случая ЕМ ЕС 261, 01.11).
  if (rows.some(r => (Number(r.unitMult) || 1) > 1)) return null;
  const avail = {}, pbOf = {};
  rows.forEach(r => { const bd = packBoxBreakdown(r.qty, packNum(r.perBox)); avail[r.code] = { full: bd.full, rest: bd.rest }; pbOf[r.code] = packNum(r.perBox); });
  const plan = [];
  let made = false;
  t.pallets.forEach(tp => {
    const items = (tp.items || []).filter(it => it.boxes > 0);
    if (!items.length) return;
    const fits = () => items.every(it => avail[it.code] && avail[it.code].full >= it.boxes);
    let guard = 0;
    while (fits() && guard++ < 500) {   // повтаряме стандартния палет, докато има пълни кашони
      const g = items.map(it => { avail[it.code].full -= it.boxes; return { code: it.code, boxes: it.boxes, per: pbOf[it.code] }; });
      plan.push({ small: tp.small ? 1 : 0, g, extra: (tp.extra || []).map(x => ({ ...x })) });
      made = true;
    }
  });
  if (!made) return null;
  // Остатъкът (вкл. непълните кашони) — през автоматиката.
  const restRows = rows.map(r => {
    const a = avail[r.code]; if (!a) return null;
    const qty = a.full * pbOf[r.code] + a.rest;
    return qty > 0 ? { ...r, qty, boxes: a.full + (a.rest > 0 ? 1 : 0) } : null;
  }).filter(Boolean);
  packPlanAuto(restRows).forEach(p => plan.push(p));
  return plan;
}

/* Тегло на празния палет: 120×80 = настройката; 60×80 = половината. */
function packPalletsKg(pallets, palletKg) {
  const pk = packNum(palletKg || 20);
  return Math.round(pallets.reduce((s, p) => s + (p.small ? pk / 2 : pk), 0) * 10) / 10;
}
/* ➕ Нов РЕД в опаковъчната таблица (по Данко, 01.11.2026): продукт/материал
   от номенклатурата, аксесоар или свободен текст — клиентите често искат
   болтове, амортисьори и др., които не са по заявката, но пътуват с нея.
   Редът влиза в таблицата, плана и документите наравно с останалите. */
function packAddRowPanel(o, P, after, nearEl) {
  document.getElementById("pax-panel")?.remove();
  const prods = ((typeof ERP !== "undefined" && ERP.products) || []);
  const mats = ((typeof ERP !== "undefined" && ERP.materials) || []);
  const accCodes = (typeof NIT_ACCESSORY_CODES !== "undefined") ? [...NIT_ACCESSORY_CODES] : [];
  const accMats = (typeof NIT_ACCESSORY_MAT_CODES !== "undefined") ? [...NIT_ACCESSORY_MAT_CODES] : [];
  const nameOf = code => {
    const p = prods.find(x => String(x.code || "").trim() === String(code)); if (p) return p.name || "";
    const m = mats.find(x => String(x.code || "").trim() === String(code)); return m ? (m.name || "") : "";
  };
  const accAll = [...accCodes, ...accMats].map(c => ({ code: c, name: nameOf(c) }))
    .sort((a, b) => String(a.name || a.code).localeCompare(String(b.name || b.code), "bg"));
  const el = document.createElement("div");
  el.id = "pax-panel"; el.className = "pex-panel";
  el.innerHTML = `
    <div class="pex-head" id="pax-drag">➕ Добави ред към <b>опаковката</b><span class="spacer" style="flex:1"></span><button class="btn btn-small" id="pax-close" title="Затвори">✕</button></div>
    <div class="pex-body">
      <div class="pex-row"><label>Продукт / материал</label>
        <input type="text" id="pax-code" list="pax-codes" placeholder="код или име…" />
        <input type="text" id="pax-qcode" placeholder="бройки" /></div>
      <div class="pex-row"><label>Аксесоар</label>
        <select id="pax-acc"><option value="">— избери —</option>${accAll.map(a => `<option value="${escapeAttr(a.code)}">${escapeHtml(a.code + (a.name ? " · " + a.name : ""))}</option>`).join("")}</select>
        <input type="text" id="pax-qacc" placeholder="бройки" /></div>
      <div class="pex-row"><label>Свободен текст</label>
        <input type="text" id="pax-free" placeholder="напр. Болтове М8, амортисьори…" />
        <input type="text" id="pax-qfree" placeholder="бройки" /></div>
      <datalist id="pax-codes">${[...prods, ...mats].slice(0, 2500).map(x => `<option value="${escapeAttr(String(x.code || ""))}">${escapeHtml(String(x.code || "") + " · " + String(x.name || ""))}</option>`).join("")}</datalist>
      <p class="hint" style="margin:6px 0 0">Редът влиза в таблицата (попълваш кг, вид опаковка, бройки) и излиза в Пакинг листа и Палет описа наравно с другите.</p>
      <div class="pex-actions"><button class="btn btn-small btn-primary" id="pax-add">➕ Добави</button><span class="erp-muted" id="pax-msg"></span></div>
    </div>`;
  document.body.appendChild(el);
  const r = nearEl ? nearEl.getBoundingClientRect() : { left: 80, bottom: 120 };
  el.style.left = Math.max(8, Math.min(window.innerWidth - 380, r.left - 220)) + "px";
  el.style.top = Math.max(8, Math.min(window.innerHeight - 300, r.bottom + 6)) + "px";
  const head = el.querySelector("#pax-drag");
  let dx = 0, dy = 0, moving = false;
  head.addEventListener("mousedown", e => { moving = true; dx = e.clientX - el.offsetLeft; dy = e.clientY - el.offsetTop; e.preventDefault(); });
  document.addEventListener("mousemove", e => { if (!moving) return; el.style.left = (e.clientX - dx) + "px"; el.style.top = (e.clientY - dy) + "px"; });
  document.addEventListener("mouseup", () => { moving = false; });
  el.querySelector("#pax-close").addEventListener("click", () => el.remove());
  el.querySelector("#pax-add").addEventListener("click", () => {
    P.extras = P.extras || [];
    const q = id => (el.querySelector(id).value || "").trim();
    let n = 0;
    const code = q("#pax-code").split("·")[0].trim();
    if (code) { P.extras.push({ code, name: nameOf(code) || "", qty: erpToNum(q("#pax-qcode")) || 0 }); n++; }
    const ac = q("#pax-acc");
    if (ac) { P.extras.push({ code: ac, name: nameOf(ac) || "", qty: erpToNum(q("#pax-qacc")) || 0 }); n++; }
    const fr = q("#pax-free");
    if (fr) { P.extras.push({ code: "", name: fr, qty: erpToNum(q("#pax-qfree")) || 0 }); n++; }
    if (!n) { el.querySelector("#pax-msg").textContent = "избери или напиши какво да добавя"; return; }
    el.remove();
    if (after) after();
  });
}

/* ➕ Добавяне към ОПИСА на палета: продукт от заявката, аксесоар или свободен
   текст. Само имена и количество за описа — НИКАКВИ наличности и складови
   движения (това е как физически се реди палетът). Пази се в plan[i].extra. */
function packExtraPanel(o, P, pi, after, nearEl) {
  const pal = P.plan[pi]; if (!pal) return;
  document.getElementById("pex-panel")?.remove();
  const lines = (o.lines || []).filter(l => l.code || l.name);
  const accCodes = (typeof NIT_ACCESSORY_CODES !== "undefined") ? [...NIT_ACCESSORY_CODES] : [];
  const accMats = (typeof NIT_ACCESSORY_MAT_CODES !== "undefined") ? [...NIT_ACCESSORY_MAT_CODES] : [];
  const nameOf = code => {
    const p = (typeof ERP !== "undefined" && ERP.products ? ERP.products : []).find(x => String(x.code || "").trim() === String(code));
    if (p) return p.name || "";
    const m = (typeof ERP !== "undefined" && ERP.materials ? ERP.materials : []).find(x => String(x.code || "").trim() === String(code));
    return m ? (m.name || "") : "";
  };
  const accAll = [...accCodes.map(c => ({ code: c, name: nameOf(c) })), ...accMats.map(c => ({ code: c, name: nameOf(c) }))]
    .sort((a, b) => String(a.name || a.code).localeCompare(String(b.name || b.code), "bg"));
  const el = document.createElement("div");
  el.id = "pex-panel"; el.className = "pex-panel";
  el.innerHTML = `
    <div class="pex-head" id="pex-drag">➕ Добави към <b>Палет №${pi + 1}</b><span class="spacer" style="flex:1"></span><button class="btn btn-small" id="pex-close" title="Затвори">✕</button></div>
    <div class="pex-body">
      <div class="pex-row"><label>Продукт от заявката</label>
        <select id="pex-prod"><option value="">— избери —</option>${lines.map((l, i) => `<option value="${i}">${escapeHtml((l.code ? l.code + " · " : "") + (l.name || ""))}</option>`).join("")}</select>
        <input type="text" id="pex-qprod" placeholder="бройки" /></div>
      <div class="pex-row"><label>Аксесоар</label>
        <select id="pex-acc"><option value="">— избери —</option>${accAll.map(a => `<option value="${escapeAttr(a.code)}">${escapeHtml(a.code + (a.name ? " · " + a.name : ""))}</option>`).join("")}</select>
        <input type="text" id="pex-qacc" placeholder="бройки" /></div>
      <div class="pex-row"><label>Свободен текст</label>
        <input type="text" id="pex-free" placeholder="напр. капак + стреч, разделители…" />
        <input type="text" id="pex-qfree" placeholder="бройки" /></div>
      <p class="hint" style="margin:6px 0 0">Отива в <b>ПАЛЕТНИЯ ОПИС</b> — само имена и бройки, наличности не се пипат. (Стоковата разписка си остава по заявката.)</p>
      <div class="pex-actions"><button class="btn btn-small btn-primary" id="pex-add">➕ Добави</button><span class="erp-muted" id="pex-msg"></span></div>
    </div>`;
  document.body.appendChild(el);
  // Позиция до бутона; после се влачи за заглавието където поиска потребителят.
  // position: fixed → координатите са спрямо ЕКРАНА (ЕРП изгледът е слой с
  // висок z-index; при absolute панелът оставаше зад него и не се виждаше).
  const r = nearEl ? nearEl.getBoundingClientRect() : { left: 80, bottom: 120 };
  el.style.left = Math.max(8, Math.min(window.innerWidth - 380, r.left)) + "px";
  el.style.top = Math.max(8, Math.min(window.innerHeight - 260, r.bottom + 6)) + "px";
  const head = el.querySelector("#pex-drag");
  let dx = 0, dy = 0, moving = false;
  head.addEventListener("mousedown", e => { moving = true; dx = e.clientX - el.offsetLeft; dy = e.clientY - el.offsetTop; e.preventDefault(); });
  document.addEventListener("mousemove", e => { if (!moving) return; el.style.left = (e.clientX - dx) + "px"; el.style.top = (e.clientY - dy) + "px"; });
  document.addEventListener("mouseup", () => { moving = false; });
  el.querySelector("#pex-close").addEventListener("click", () => el.remove());
  el.querySelector("#pex-add").addEventListener("click", () => {
    const add = (kind, code, name, qty) => {
      pal.extra = pal.extra || [];
      const qt = qty ? (qty + (/^\d+([.,]\d+)?$/.test(qty) ? " бр." : "")) : "";
      pal.extra.push({ kind, code, name, qty: qt, text: (code ? code + " · " : "") + name + (qt ? " — " + qt : "") });
    };
    const q = id => (el.querySelector(id).value || "").trim();
    let n = 0;
    const li = el.querySelector("#pex-prod").value;
    if (li !== "") { const l = lines[Number(li)]; add("prod", l.code || "", l.name || "", q("#pex-qprod")); n++; }
    const ac = el.querySelector("#pex-acc").value;
    if (ac) { add("acc", ac, nameOf(ac) || "", q("#pex-qacc")); n++; }
    const free = (el.querySelector("#pex-free").value || "").trim();
    if (free) { add("free", "", free, q("#pex-qfree")); n++; }
    if (!n) { el.querySelector("#pex-msg").textContent = "Избери продукт, аксесоар или напиши текст."; return; }
    el.querySelector("#pex-prod").value = ""; el.querySelector("#pex-acc").value = "";
    ["#pex-free", "#pex-qprod", "#pex-qacc", "#pex-qfree"].forEach(id => { el.querySelector(id).value = ""; });
    el.querySelector("#pex-msg").textContent = `✓ добавени ${n} — панелът остава отворен`;
    if (after) after();
  });
}

/* Етикет на кутията в 3D плана — първите дума-две от ИМЕТО (Hook, Bench legs…). */
function packBoxLabel(name, code) {
  const ws = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!ws.length) return String(code || "");
  let l = ws[0];
  if (ws[1] && (l + " " + ws[1]).length <= 16) l += " " + ws[1];
  return l;
}
/* Цвят на изделие в 3D плана — постоянен за даден код. */
function packColor(code) {
  let h = 0; const s = String(code || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return `hsl(${h},62%,46%)`;
}
/* Клиент на латиница (без кирилица) = ИЗНОС → придружаващите документи на английски. */
function packIsExport(o) { const n = String((o && o.clientName) || ""); return /[A-Za-z]/.test(n) && !/[А-Яа-я]/.test(n); }

/* ---------- АВТОМАТИЧЕН АНГЛИЙСКИ за документите (по Данко, 01.11.2026) ----------
   Packing List, Палет описът и ЧМР-то НИКОГА не носят кирилица: първо целите
   изрази, после дума по дума през речника на производството, а каквото остане
   на кирилица се транслитерира (БДС латиница). Екраните ОСТАВАТ на български —
   превежда се само това, което излиза на хартия. */
const PACK_EN_PHRASES = [
  ["отгоре върху палета", "on top of the pallet"],
  ["връзка тръби", "tube bundle"], ["връзки тръби", "tube bundles"],
  ["непълен кашон", "partial box"], ["к-та", "sets"], ["к-т", "set"],
];
const PACK_EN_DICT = {
  "механизъм": "mechanism", "механизма": "mechanism", "механизми": "mechanisms", "механизмите": "mechanisms",
  "тръба": "tube", "тръби": "tubes", "тръбен": "tube", "тръбна": "tube",
  "планка": "plate", "планки": "plates", "възел": "assembly", "възли": "assemblies",
  "детайл": "part", "детайли": "parts", "изделие": "product", "изделия": "products",
  "спирачка": "brake", "спирачки": "brakes", "колело": "wheel", "колела": "wheels",
  "болт": "bolt", "болта": "bolts", "болтове": "bolts", "гайка": "nut", "гайки": "nuts",
  "шайба": "washer", "шайби": "washers", "пружина": "spring", "пружини": "springs",
  "ос": "axle", "оси": "axles", "лагер": "bearing", "лагери": "bearings",
  "втулка": "bushing", "втулки": "bushings", "рамка": "frame", "рамки": "frames",
  "крак": "leg", "крака": "legs", "капак": "cover", "капаци": "covers",
  "панта": "hinge", "панти": "hinges", "ухо": "ear", "уши": "ears",
  "шина": "rail", "шини": "rails", "профил": "profile", "профили": "profiles",
  "ламарина": "sheet metal", "лента": "strip", "щрипс": "strip",
  "конзола": "bracket", "конзоли": "brackets", "държач": "holder", "държачи": "holders",
  "фиксатор": "lock", "фиксатори": "locks", "ограничител": "stopper", "ограничители": "stoppers",
  "винт": "screw", "винта": "screws", "винтове": "screws", "нит": "rivet", "нитове": "rivets",
  "скоба": "clamp", "скоби": "clamps", "кука": "hook", "куки": "hooks",
  "халка": "ring", "халки": "rings", "прът": "rod", "пръти": "rods",
  "щифт": "pin", "щифтове": "pins", "дръжка": "handle", "дръжки": "handles",
  "седалка": "seat", "облегалка": "backrest", "легло": "bed", "диван": "sofa",
  "фотьойл": "armchair", "табуретка": "stool", "маса": "table", "стол": "chair", "столове": "chairs",
  "метален": "metal", "метална": "metal", "метални": "metal",
  "черен": "black", "черна": "black", "черни": "black", "бял": "white", "бяла": "white", "бели": "white",
  "ляв": "left", "лява": "left", "ляво": "left", "леви": "left", "левия": "left",
  "десен": "right", "дясна": "right", "дясно": "right", "десни": "right", "десния": "right",
  "малък": "small", "малка": "small", "малки": "small",
  "среден": "medium", "средна": "medium", "средни": "medium",
  "голям": "large", "голяма": "large", "големи": "large",
  "къс": "short", "къса": "short", "дълъг": "long", "дълга": "long",
  "горен": "upper", "горна": "upper", "долен": "lower", "долна": "lower",
  "преден": "front", "предна": "front", "заден": "rear", "задна": "rear",
  "двоен": "double", "двойна": "double", "единичен": "single", "единична": "single",
  "комплект": "set", "комплекта": "sets", "комплекти": "sets", "чифт": "pair", "чифта": "pairs",
  "брой": "pcs", "броя": "pcs", "бройка": "qty", "бр": "pcs",
  "кашон": "box", "кашона": "boxes", "кашони": "boxes", "кашонът": "box",
  "палет": "pallet", "палета": "pallets", "палети": "pallets", "европалет": "euro pallet",
  "плик": "bag", "плика": "bags", "пликове": "bags", "тава": "tray", "тави": "trays",
  "връзка": "bundle", "връзки": "bundles", "опаковка": "package", "опаковки": "packages",
  "нестандартна": "custom", "нестандартен": "custom", "нестандартни": "custom",
  "заявка": "order", "клиент": "client", "комбиниран": "mixed",
  "кг": "kg", "см": "cm", "мм": "mm", "и": "and", "с": "with", "за": "for", "по": "per", "на": "of", "от": "of",
};
const PACK_TRANSLIT = { "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sht", "ъ": "a", "ь": "y", "ю": "yu", "я": "ya" };
function packTranslitWord(w) {
  const out = [...w].map(ch => {
    const lo = ch.toLowerCase(); const t = PACK_TRANSLIT[lo];
    if (t == null) return ch;
    return ch === lo ? t : (t.charAt(0).toUpperCase() + t.slice(1));
  }).join("");
  // Изцяло главна дума (БЪЛГАРИЯ) остава изцяло главна (BALGARIYA).
  return (w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase()) ? out.toUpperCase() : out;
}
function packEnCase(src, en) {
  if (src === src.toUpperCase() && src.length > 1) return en.toUpperCase();
  if (src.charAt(0) === src.charAt(0).toUpperCase()) return en.charAt(0).toUpperCase() + en.slice(1);
  return en;
}
/* 🤖 Наученият от Claude речник (цели фрази, по Данко 02.11: „ПРЕВЕЖДА се,
   не се изписва на латиница!"). Пази се в app_config "packaging" → enAuto.
   PACK_EN_MISS събира фразите, които речникът не покри — packEnLearn ги
   праща за превод и кешът расте; транслитерацията е само последна резерва. */
let PACK_EN_AUTO = {};
const PACK_EN_MISS = new Set();
let PACK_EN_LEARNING = false;
function packEnText(s) {
  let out = String(s == null ? "" : s);
  if (!/[А-Яа-я]/.test(out)) return out;
  const auto = PACK_EN_AUTO[out.trim().toLowerCase()];
  if (auto) return auto;
  PACK_EN_PHRASES.forEach(([bg, en]) => {
    out = out.replace(new RegExp(bg.replace(/[-]/g, "[-]"), "gi"), m => packEnCase(m, en));
  });
  let missed = false;
  out = out.replace(/[А-Яа-я]+/g, w => {
    const d = PACK_EN_DICT[w.toLowerCase()];
    if (d) return packEnCase(w, d);
    missed = true;                      // речникът не стигна → транслитерация
    return packTranslitWord(w);
  });
  if (missed) PACK_EN_MISS.add(String(s).trim());   // … и фразата отива за ПРЕВОД
  return out;
}
/* Праща непреведените фрази на Claude (функцията assistant), кешира отговора
   и вика onDone при нови преводи — „Документите на живо" се preначертават. */
async function packEnLearn(onDone) {
  try {
    if (PACK_EN_LEARNING || !PACK_EN_MISS.size) return;
    const cfg = (typeof window !== "undefined" && window.DANKO_CONFIG) || null;
    if (!cfg || !cfg.SUPABASE_URL || typeof fetch !== "function" || typeof sb === "undefined" || !sb) return;
    PACK_EN_LEARNING = true;
    const phrases = [...PACK_EN_MISS].filter(x => /[А-Яа-я]/.test(x)).slice(0, 40);
    if (!phrases.length) { PACK_EN_LEARNING = false; return; }
    let token = cfg.SUPABASE_ANON_KEY;
    try { const { data } = await sb.auth.getSession(); if (data && data.session && data.session.access_token) token = data.session.access_token; } catch (e) {}
    const res = await fetch(cfg.SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
      body: JSON.stringify({
        model: "claude-sonnet-5", max_tokens: 2000,
        system: "Ти си преводач на производствени термини за мебелни механизми (разтегателни дивани) от български на английски. Отговаряш САМО с JSON обект {\"българска фраза\": \"English translation\"} — нищо друго. Превеждай кратко и технически (mechanism, tube, plate, brake, bolt, left/right…). Кодове, числа, размери и думите на латиница остават непроменени.",
        messages: [{ role: "user", content: JSON.stringify(phrases) }],
      }),
    });
    const j = await res.json().catch(() => ({}));
    const txt = String((j && j.text) || "").replace(/^```(json)?/m, "").replace(/```\s*$/m, "").trim();
    const map = JSON.parse(txt);
    let added = 0;
    Object.keys(map || {}).forEach(bg => {
      const en = String(map[bg] || "").trim();
      if (!en || /[А-Яа-я]/.test(en)) return;   // преводът трябва да е на латиница
      PACK_EN_AUTO[String(bg).trim().toLowerCase()] = en;
      PACK_EN_MISS.delete(String(bg).trim());
      added++;
    });
    if (added) {
      try { await erpPackSave(); } catch (e) {}
      if (onDone) { try { onDone(); } catch (e) {} }
    }
  } catch (e) { /* тихо — транслитерацията остава до следващия опит */ }
  finally { PACK_EN_LEARNING = false; }
}
/* Името на реда за документ: „име при клиента" от заявката / картотеката
   (ако е на латиница) бие машинния превод на нашето име. */
function packEnRowName(r) {
  const alt = String((r && r.enAlt) || "").trim();
  if (alt && !/[А-Яа-я]/.test(alt)) return alt;
  return packEnText((r && r.name) || "");
}
function packDocHead(o, title, en) {
  const L = en ? { ord: "Order", cl: "Client", dt: "Date" } : { ord: "Заявка", cl: "Клиент", dt: "Дата" };
  const cl = en ? packEnText(o.clientName || "") : (o.clientName || "");
  return `<div class="head"><div><h1>${title}</h1>
      <div>${L.ord}: <b>${escapeHtml(o.ourNo || "—")}</b>${o.clientNo ? " · Order No: <b>" + escapeHtml(o.clientNo) + "</b>" : ""}</div></div>
    <div style="text-align:right">${L.cl}: <b>${escapeHtml(cl)}</b><br>${L.dt}: <b>${erpDMY(new Date().toISOString().slice(0, 10))}</b></div></div>`;
}
/* Подписът на данните за документите: редове + палетен план + тегло на
   палета. Пази корекциите в P.docEdits валидни — промяна в данните ги сваля. */
function packDocSig(rows, P) {
  const plan = packPlanPallets(rows, P)
    .map(p => (p.small ? "s" : "") + p.items.map(it => `${it.code}:${it.boxes}:${erpNum(it.qty)}`).join(",") + "|" + (p.extra || []).map(x => x.text).join("+")).join(";");
  return "d1;" + rows.map(r => [r.code, r.name, r.qty, r.effQty, r.boxes, r.kgPer, r.boxType, r.perBox, r.addBox, r.nonstd, r.netKg, Number(r.rideOn) || 0].join("|")).join(";")
    + "#" + plan + "#" + packNum(P && P.palletKg || 20);
}
/* ФИНАЛНИТЕ документи: ръчните корекции от „Документите на живо" (P.docEdits),
   ако са още валидни; иначе — прясно построените. Ползват се ОТВСЯКЪДЕ. */
function packBodyPackingFinal(o, rows, P) {
  const ov = P && P.docEdits && P.docEdits.packing;
  if (ov && ov.html && ov.sig === packDocSig(rows, P)) return ov.html;
  return packBodyPacking(o, rows, P);
}
function packBodyPalletsFinal(o, rows, P) {
  const r = packBodyPallets(o, rows, P);
  const ov = P && P.docEdits && P.docEdits.pallets;
  if (ov && ov.html && ov.sig === packDocSig(rows, P)) return { ...r, body: ov.html };
  return r;
}
// Тялото на Пакинг листа — отделно, за да се вгражда и в „⚙ Работен доклад".
// ПРАВИЛОТО НА ЕЗИКА (по Данко, 02.11.2026): клиент на кирилица = вътрешен
// пазар → ВСИЧКО на български; клиент на латиница = износ → всичко на
// английски, с ИСТИНСКИ ПРЕВОД (не транслитерация).
function packBodyPacking(o, rows, P) {
  const en = packIsExport(o);
  const L = en
    ? { title: "PACKING LIST", code: "Code", desc: "Description", qty: "Qty", kgpc: "kg / pc", box: "Box type", pb: "Pcs / box", boxes: "Boxes", net: "Net kg", tot: "TOTAL", pal: "Pallets", tnet: "Total net weight", tgr: "Total gross weight", kg: "kg", eur: "EUR", total: "total" }
    : { title: "ПАКИНГ ЛИСТ", code: "Код", desc: "Наименование", qty: "Бройка", kgpc: "кг / бр.", box: "Вид опаковка", pb: "Бр. в опаковка", boxes: "Опаковки", net: "Нето кг", tot: "ОБЩО", pal: "Палети", tnet: "Общо нето", tgr: "Общо бруто", kg: "кг", eur: "ЕВРО", total: "общо" };
  const T = s => en ? packEnText(s) : String(s == null ? "" : s);
  const NM = r => en ? packEnRowName(r) : (r.name || "");
  const tot = rows.reduce((t, r) => { t.q += (r.effQty != null ? r.effQty : r.qty); t.b += r.boxes; t.p += r.pallets; t.n += r.netKg; return t; }, { q: 0, b: 0, p: 0, n: 0 });
  const plPallets = packPlanPallets(rows, P);
  const palletsUp = plPallets.length || Math.ceil(tot.p - 1e-9);
  const plSmall = plPallets.filter(p => p.small).length;
  const plKg = plPallets.length ? packPalletsKg(plPallets, P.palletKg) : palletsUp * packNum(P.palletKg || 20);
  const gross = Math.round((tot.n + plKg) * 10) / 10;
  const body = `${packDocHead(o, L.title, en)}
    <table><thead><tr><th>№</th><th>${L.code}</th><th>${L.desc}</th><th class="c">${L.qty}</th><th class="c">${L.kgpc}</th><th class="c">${L.box}</th><th class="c">${L.pb}</th><th class="c">${L.boxes}</th><th class="c">${L.net}</th></tr></thead>
    <tbody>${(() => {
      let idx = 0, out = "";
      const boxCell = r => `${escapeHtml(T(r.boxType))}${/европалет/i.test(String(r.boxType || "")) && packNum(r.perBox) > 0 ? ` — ${erpNum(packNum(r.perBox))} ${en ? "pcs per pallet" : "бр. на палет"}` : ""}${r.nonstd ? " · " + escapeHtml(T(r.nonstd)) : ""}`;
      rows.forEach(r => {
        // Комплектите (×2) се пишат на ДВА реда — ЛЕВИ и ДЕСНИ (Данко, 02.11):
        // кашон съдържа само една страна, затова и документът ги дели така.
        if ((Number(r.unitMult) || 1) === 2 && packNum(r.perBox) > 0 && r.qty > 0) {
          const side = packBoxBreakdown(r.qty, packNum(r.perBox));
          const half = Math.round(packNum(r.kgPer) / 2 * 1000) / 1000;
          const netHalf = Math.round(r.qty * packNum(r.kgPer) / 2 * 10) / 10;
          [[en ? "left" : "леви", netHalf], [en ? "right" : "десни", Math.round((r.netKg - netHalf) * 10) / 10]].forEach(([sideName, net]) => {
            idx++;
            out += `<tr><td class="c">${idx}</td><td><b>${escapeHtml(r.code)}</b></td><td>${escapeHtml(NM(r))} — <b>${sideName}</b></td><td class="r">${erpNum(r.qty)}</td><td class="r">${half || ""}</td><td>${boxCell(r)}</td><td class="r">${r.perBox || ""}</td><td class="r">${side.boxes || ""}${side.boxes > 1 && side.text ? `<br><small>${escapeHtml(side.text)}</small>` : ""}${r.addBox ? `<br><small>+ ${escapeHtml(T(r.addBox))}</small>` : ""}</td><td class="r">${net || ""}</td></tr>`;
          });
          return;
        }
        idx++;
        out += `<tr><td class="c">${idx}</td><td><b>${escapeHtml(r.code)}</b></td><td>${escapeHtml(NM(r))}</td><td class="r">${erpNum(r.effQty != null ? r.effQty : r.qty)}</td><td class="r">${(Number(r.unitMult) || 1) > 1 ? (Math.round(packNum(r.kgPer) / r.unitMult * 1000) / 1000) : (r.kgPer || "")}</td><td>${boxCell(r)}</td><td class="r">${r.perBox || ""}</td><td class="r">${r.boxes || ""}${r.boxes > 1 && r.bdText ? `<br><small>${escapeHtml(T(r.bdText))}</small>` : ""}${r.addBox ? `<br><small>+ ${escapeHtml(T(r.addBox))}</small>` : ""}</td><td class="r">${r.netKg || ""}</td></tr>`;
      });
      return out;
    })()}</tbody>
    <tfoot><tr><td colspan="3"><b>${L.tot}</b></td><td class="r"><b>${erpNum(tot.q)}</b></td><td></td><td></td><td></td><td class="r"><b>${tot.b}</b></td><td class="r"><b>${Math.round(tot.n * 10) / 10}</b></td></tr></tfoot></table>
    <div class="kv"><b>${L.pal}:</b> ${plSmall ? `${palletsUp - plSmall} × ${L.eur} 120×80 (${packNum(P.palletKg || 20)} ${L.kg}) + ${plSmall} × 60×80 (${packNum(P.palletKg || 20) / 2} ${L.kg})` : `${palletsUp} × ${L.eur} 120×80 (${packNum(P.palletKg || 20)} ${L.kg})`} — ${L.total} ${plKg} ${L.kg}</div>
    <div class="kv"><b>${L.tnet}:</b> ${Math.round(tot.n * 10) / 10} ${L.kg} · <b>${L.tgr}:</b> ${gross} ${L.kg}</div>`;
  if (en) packEnLearn();   // непреведените думи отиват за превод от Claude (кешира се)
  return body;
}
function packPrintPacking(o, rows, P) {
  const en = packIsExport(o);
  invPrintWindow((en ? "Packing List — order " : "Пакинг лист — заявка ") + (o.ourNo || ""), packBodyPackingFinal(o, rows, P), en ? "en" : "bg");
}
function packPrintGoods(o, rows) {
  const en = packIsExport(o);
  const L = en ? { title: "DELIVERY NOTE", code: "Code", name: "Description", qty: "Qty", boxes: "Boxes", from: "Issued by", to: "Received by", win: "Delivery Note — order " }
    : { title: "СТОКОВА РАЗПИСКА", code: "Код", name: "Наименование", qty: "Бройка", boxes: "Кашони", from: "Предал", to: "Приел", win: "Стокова разписка — заявка " };
  const body = `${packDocHead(o, L.title, en)}
    <table><thead><tr><th>№</th><th>${L.code}</th><th>${L.name}</th><th class="c">${L.qty}</th><th class="c">${L.boxes}</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr><td class="c">${i + 1}</td><td><b>${escapeHtml(r.code)}</b></td><td>${escapeHtml(r.name)}</td><td class="r">${erpNum(r.effQty != null ? r.effQty : r.qty)}</td><td class="r">${r.boxes || ""}${r.boxes > 1 && r.bdText ? `<br><small>${r.bdText}</small>` : ""}${r.addBox ? `<br><small>+ ${escapeHtml(r.addBox)}</small>` : ""}</td></tr>`).join("")}</tbody></table>
    <div class="foot"><div>${L.from}: ................</div><div>${L.to}: ................</div></div>`;
  invPrintWindow(L.win + (o.ourNo || ""), body, en ? "en" : "bg");
}
// Тялото на Палет описа — отделно, за да се вгражда и в „⚙ Работен доклад".
function packBodyPallets(o, rows, P) {
  const pallets = packPlanPallets(rows, P);
  // ПРАВИЛОТО НА ЕЗИКА (Данко, 02.11): кирилица клиент → БГ; латиница → EN с превод.
  const en = packIsExport(o);
  const L = en
    ? { title: "PALLET LIST", pal: "PALLET No", mix: "mixed", net: "Net weight", plt: "Pallet", gr: "Gross weight", code: "Code", name: "Description", boxes: "Boxes", qty: "Qty", kg: "Net kg", tot: "Total pallets", ord: "Order No", none: "No pallets — fill in boxes per pallet.", win: "Pallet List — order " }
    : { title: "ПАЛЕТ ОПИС", pal: "ПАЛЕТ №", mix: "комбиниран", net: "Нето", plt: "Палет", gr: "Бруто", code: "Код", name: "Наименование", boxes: "Кашони", qty: "Бройка", kg: "Нето кг", tot: "Общо палети", ord: "Поръчка №", none: "Няма палети — попълни кашоните на палет.", win: "Палет опис — заявка " };
  const kgU = en ? "kg" : "кг";
  // Име по код за документите: „име при клиента" бие превода на нашето.
  const enBy = {}; if (en) (rows || []).forEach(r => { if (r && r.code) enBy[r.code] = packEnRowName(r); });
  // Европалетните редове: код → броя на палет (пише се на всеки палет в описа).
  const euroPer = {}; (rows || []).forEach(r => { if (r && r.code && /европалет/i.test(String(r.boxType || "")) && packNum(r.perBox) > 0) euroPer[r.code] = packNum(r.perBox); });
  const enItem = x => {
    if (!en) return x.name || "";
    const side = /—\s*леви\s*$/.test(x.name || "") ? " — left" : /—\s*десни\s*$/.test(x.name || "") ? " — right" : "";
    const base = enBy[x.code];
    return base ? base + side : packEnText(x.name || "");
  };
  if (en) packEnLearn();   // непреведеното отива към Claude и се кешира
  const base = new URL(".", location.href).href;
  // Всеки палет на ОТДЕЛЕН лист А4 (вертикален) с ЛОГО, ЕДЪР шрифт и подпис.
  // Името на клиента — с ВЪЗМОЖНО НАЙ-ГОЛЕМИ букви в празното дъно на листа
  // (Данко, 02.11): от метри се вижда чии са палетите при товарене.
  const clientNm = String(o.clientName || "").trim();
  const nmSize = clientNm.length <= 10 ? 120 : clientNm.length <= 18 ? 92 : clientNm.length <= 28 ? 66 : 48;
  const pageCss = `<style>
    .palpage{font-size:17px;min-height:250mm;display:flex;flex-direction:column}
    .palpage .pal-client{margin-top:auto;padding-top:26px;text-align:center;font-weight:900;text-transform:uppercase;line-height:1.04;word-break:break-word;letter-spacing:2px;font-size:${nmSize}px}
    .palpage h1{font-size:28px}
    .palpage .head > div{font-size:21px;line-height:1.45}
    .palpage table th,.palpage table td{font-size:17px;padding:8px 10px}
    .palpage .kv{font-size:18px;margin:8px 0}
    .palpage .made{margin-top:30px;font-size:12px;color:#666;text-align:center}
  </style>`;
  const body = pageCss + (pallets.map((p, idx) => {
    const kg = Math.round(p.items.reduce((s, x) => s + x.kg, 0) * 10) / 10;
    const palKg = p.small ? packNum(P.palletKg || 20) / 2 : packNum(P.palletKg || 20);
    return `<div class="palpage" style="${idx < pallets.length - 1 ? "page-break-after:always" : ""}">
      <div class="lg"><img src="${base}welcome.svg?v=144" alt="DankoSystems" /></div>
      ${packDocHead(o, L.title, en)}
      <h2 style="margin:12px 0 6px;font-size:34px;letter-spacing:1px">${L.pal} ${p.no} / ${pallets.length} <span style="font-weight:400;font-size:21px;color:#555">· ${p.small ? "60×80" : "EUR 120×80"}${p.items.length > 1 ? " · " + L.mix : ""}</span></h2>
      <div class="kv" style="font-size:22px"><b>${L.ord}:</b> ${escapeHtml(o.clientNo || "—")}</div>
      <table><thead><tr><th>${L.code}</th><th>${L.name}</th><th class="c">${L.boxes}</th><th class="c">${L.qty}</th><th class="c">${L.kg}</th></tr></thead>
      <tbody>${p.items.map(x => { const eu = euroPer[x.code]; return `<tr><td><b>${escapeHtml(x.code)}</b></td><td>${escapeHtml(enItem(x))}</td><td class="r">${eu ? `<small>${en ? "euro pallet" : "европалет"} · ${erpNum(eu)} ${en ? "pcs per pallet" : "бр. на палет"}</small>` : `${x.boxes}${x.text && x.boxes > 1 ? ` <small>(${escapeHtml(en ? packEnText(x.text) : x.text)})</small>` : ""}`}</td><td class="r">${erpNum(x.qty)}</td><td class="r">${x.kg}</td></tr>`; }).join("")}${(p.extra || []).map(x => `<tr><td><b>${escapeHtml(x.code || "")}</b></td><td>${escapeHtml(en ? packEnText(x.name || x.text || "") : (x.name || x.text || ""))}</td><td class="r">—</td><td class="r">${escapeHtml(en ? packEnText(String(x.qty || "")) : String(x.qty || ""))}</td><td class="r">—</td></tr>`).join("")}</tbody></table>
      <div class="kv"><b>${L.net}:</b> ${kg} ${kgU} · <b>${L.plt}:</b> ${palKg} ${kgU} · <b>${L.gr}:</b> ${Math.round((kg + palKg) * 10) / 10} ${kgU}</div>
      ${idx === pallets.length - 1 ? `<div class="kv"><b>${L.tot}:</b> ${pallets.length}</div>` : ""}
      <div class="pal-client">${escapeHtml(clientNm)}</div>
      <div class="made">The Systems</div>
    </div>`;
  }).join("") || `<p>${L.none}</p>`);
  return { body, en, win: L.win };
}
function packPrintPallets(o, rows, P) {
  const r = packBodyPalletsFinal(o, rows, P);
  invPrintWindow(r.win + (o.ourNo || ""), r.body, r.en ? "en" : "bg", { noLogo: true, noMade: true });
}

/* ---------- 🏷 ЕТИКЕТИ ЗА ОПАКОВКИТЕ (Данко, 03.12.2026) ----------
   По един етикет на ВСЯКА опаковка (кашон/връзка/плик) от реда, с бройката
   в нея: „4×30 + 1×20“ = 4 етикета по 30 + 1 етикет с 20. При „к-та ×2“
   всеки етикет носи ЛЕВИ или ДЕСНИ. Чуждестранен клиент (име на латиница,
   както при Палетния опис) → етикетът е на АНГЛИЙСКИ, името на артикула —
   същото като в Packing list (packEnRowName). Печат: на Godex принтера
   през Windows драйвера му (избира се в прозореца за печат).
   ДИЗАЙНЪТ И РАЗМЕРЪТ по-долу са ВРЕМЕННИ — чакат точните от Данко
   (GoLabel .ezpx дизайна); сменя се само packLabelHtml + размерите. */
// Размерът на етикетите на Данко, мерен с шублер (04.12.2026): 73×58 мм,
// междина между етикетите на ролката: 2.6 мм. Междината НЕ влиза в страницата —
// Godex принтерът я прескача сам по сензора, стига В ДРАЙВЕРА да е зададено
// етикет 73×58 с Gap 2.6 мм (иначе грешката се натрупва при много етикети).
let PACK_LABEL_W = 73, PACK_LABEL_H = 58, PACK_LABEL_GAP = 2.6;

// Списъкът етикети за един ред: [{ side, qty }] — по един на опаковка.
function packLabelsFor(st, c, en) {
  const bd = packBoxBreakdown(st.qty, c.perBox);
  if (!bd.boxes) return [];
  const sides = (Number(st.unitMult) || 1) === 2 ? (en ? ["LEFT", "RIGHT"] : ["ЛЕВИ", "ДЕСНИ"]) : [""];
  const out = [];
  sides.forEach(side => {
    for (let k = 0; k < bd.full; k++) out.push({ side, qty: packNum(c.perBox) });
    if (bd.rest > 0) out.push({ side, qty: bd.rest });
  });
  return out;
}

// Печатът от реда на опаковката — минава през ОБЩИЯ прозорец (дизайнът е
// на едно място: packLabelsWindow).
function packLabelsPrint(o, st, c) {
  const en = !/[А-Яа-я]/.test(String(o.clientName || "").trim());   // както Палетния опис
  const code = st.code || "";
  const name = en ? packEnRowName(st) : (st.name || "");
  const labels = packLabelsFor(st, c, en).map(L => ({ ...L, code, name }));
  if (!labels.length) { alert("Редът още няма сметнати опаковки — попълни „брой в опаковка“."); return; }
  packLabelsWindow(labels, {
    en,
    client: en ? packEnText(o.clientName || "") : (o.clientName || ""),
    clientKey: o.clientName || "",
    ourNo: String(o.ourNo || ""),
    clientNo: String(o.clientNo || ""),
  });
}

/* ---------- 🏷 Принтирай етикет — РЪЧНИЯТ път (Данко, 03.12.2026) ----------
   От лентата „Избрани: N реда": продуктът, клиентът и № на заявката се
   зареждат сами, а ВСИЧКО се коригира ръчно преди печата — текстове,
   страна (ЛЕВИ/ДЕСНИ/нищо), бройка в опаковката и колко етикета да
   излязат. Печатът е същият прозорец като бутона „🏷 Етикети“ на реда.
   БЕЛЕЖКА ЗА ОКОНЧАТЕЛНИЯ ДИЗАЙН (по Данко): на всеки етикет да се
   печатат НАШИЯТ № на поръчката И КЛИЕНТСКИЯТ № — да се включат в
   макета, когато дойде. */
/* Паметта на ЕТИКЕТИТЕ (Данко, 03–04.12.2026): всяка РЪЧНА корекция в
   етикетния диалог — бройка И име — се запомня за продукта (по код + клиент,
   после само по код). Следващият етикет зарежда ПОСЛЕДНАТА ръчна корекция,
   за да са етикетите винаги еднакви. Пази се в app_config pack_label_qty
   (старите записи са само число-бройка — четат се и те). */
let PACK_LABELQ = null;
async function packLabelQLoad() {
  if (PACK_LABELQ) return PACK_LABELQ;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "pack_label_qty").maybeSingle();
    PACK_LABELQ = (data && data.data && data.data.map) || {};
  } catch (e) { PACK_LABELQ = {}; }
  return PACK_LABELQ;
}
function packLabelQGet(code, clientName) {
  if (!PACK_LABELQ) return null;
  const c = packNorm(code); if (!c) return null;
  const v = PACK_LABELQ[c + "¦" + packNorm(clientName)] != null ? PACK_LABELQ[c + "¦" + packNorm(clientName)] : PACK_LABELQ[c + "¦"];
  if (v == null) return null;
  if (typeof v === "object") return { qty: packNum(v.q) || 0, name: String(v.name || "") };
  return { qty: packNum(v) || 0, name: "" };   // стар формат: само бройка
}
async function packLabelQRemember(entries) {
  // entries: [{ code, clientName, qty, name }] — пише и двата ключа (с клиент и общия).
  try {
    await packLabelQLoad();
    let changed = false;
    entries.forEach(({ code, clientName, qty, name }) => {
      const c = packNorm(code); const q = packNum(qty);
      if (!c || !(q > 0)) return;
      const val = { q, name: String(name || "").trim() };
      [c + "¦" + packNorm(clientName), c + "¦"].forEach(k => {
        const old = PACK_LABELQ[k];
        if (!old || typeof old !== "object" || old.q !== val.q || (old.name || "") !== val.name) { PACK_LABELQ[k] = val; changed = true; }
      });
    });
    if (changed) await sb.from("app_config").upsert({ id: "pack_label_qty", data: { map: PACK_LABELQ }, updated_at: new Date().toISOString() });
  } catch (e) { console.warn("памет на етикетите:", e); }
}

/* Клиенти БЕЗ лого на етикета (Данко, 04.12.2026 — някои клиенти не искат
   нашето лого на своите етикети). Управлява се с отметката „Лого на етикета“
   в печатния прозорец — свалиш ли я, изборът СЕ ЗАПОМНЯ за клиента
   (app_config pack_label_nologo) и следващите му етикети излизат без лого. */
let PACK_LABEL_NOLOGO = null;
async function packLabelNoLogoLoad() {
  if (PACK_LABEL_NOLOGO) return PACK_LABEL_NOLOGO;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "pack_label_nologo").maybeSingle();
    PACK_LABEL_NOLOGO = (data && data.data && data.data.map) || {};
  } catch (e) { PACK_LABEL_NOLOGO = {}; }
  return PACK_LABEL_NOLOGO;
}
async function packLabelNoLogoSet(clientName, noLogo) {
  const k = packNorm(clientName);
  if (!k) return;
  try {
    await packLabelNoLogoLoad();
    if (!!PACK_LABEL_NOLOGO[k] === !!noLogo) return;
    if (noLogo) PACK_LABEL_NOLOGO[k] = true; else delete PACK_LABEL_NOLOGO[k];
    await sb.from("app_config").upsert({ id: "pack_label_nologo", data: { map: PACK_LABEL_NOLOGO }, updated_at: new Date().toISOString() });
  } catch (e) { console.warn("настройка без лого:", e); }
}
window.packLabelNoLogoSet = packLabelNoLogoSet;   // вика се от печатния прозорец (opener)

async function packLabelManualDialog(o, items) {
  const en = !/[А-Яа-я]/.test(String(o.clientName || "").trim());
  await packLabelQLoad();
  // Редове за редакция: при „к-та ×2“ — по един за ЛЕВИ и ДЕСНИ.
  const rows = [];
  items.forEach(({ st, c }) => {
    // ПОСЛЕДНАТА ръчна корекция печели (име и бройка) — етикетите да са
    // винаги еднакви; без памет: името по правилата, бройката от опаковката.
    const mem = packLabelQGet(st.code, o.clientName);
    const name = (mem && mem.name) || (en ? packEnRowName(st) : (st.name || ""));
    const qty = (mem && mem.qty > 0) ? mem.qty : (packNum(c.perBox) > 0 ? packNum(c.perBox) : (packNum(st.qty) || ""));
    const nLab = c.boxes || 1;
    if ((Number(st.unitMult) || 1) === 2) {
      const half = Math.max(1, Math.ceil(nLab / 2));
      rows.push({ code: st.code || "", name, side: en ? "LEFT" : "ЛЕВИ", qty, n: half });
      rows.push({ code: st.code || "", name, side: en ? "RIGHT" : "ДЕСНИ", qty, n: half });
    } else rows.push({ code: st.code || "", name, side: "", qty, n: nLab });
  });
  const { wrap, close } = erpDialog(`
    <h3>🏷 Принтирай етикет${items.length > 1 ? "и" : ""}</h3>
    <p class="hint" style="margin:0 0 8px">Всичко по-долу е редактируемо — печата се каквото виждаш. „Брой етикети" = колко еднакви етикета да излязат за реда.</p>
    <div class="erp-toolbar" style="margin:0 0 6px">
      <label class="erp-inline">Клиент <input type="text" id="plm-client" value="${escapeAttr(en ? packEnText(o.clientName || "") : (o.clientName || ""))}" style="min-width:220px" /></label>
      <label class="erp-inline">Наш № <input type="text" id="plm-ourno" value="${escapeAttr(String(o.ourNo || ""))}" style="width:90px" /></label>
      <label class="erp-inline">Клиентски № <input type="text" id="plm-clino" value="${escapeAttr(String(o.clientNo || ""))}" style="width:120px" /></label>
    </div>
    <table class="report-table erp-table"><thead><tr><th>Код</th><th>Име на етикета</th><th>Страна</th><th class="num">Бройка</th><th class="num">Брой етикети</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr data-i="${i}">
        <td><input type="text" class="plm-code" value="${escapeAttr(r.code)}" style="width:90px" /></td>
        <td><input type="text" class="plm-name" value="${escapeAttr(r.name)}" style="min-width:240px;width:100%" /></td>
        <td><input type="text" class="plm-side" value="${escapeAttr(r.side)}" placeholder="—" style="width:90px" title="ЛЕВИ / ДЕСНИ / LEFT / RIGHT или празно" /></td>
        <td class="num"><input type="number" class="plm-qty" step="any" min="0" value="${escapeAttr(String(r.qty))}" style="width:86px" /></td>
        <td class="num"><input type="number" class="plm-n" step="1" min="1" value="${escapeAttr(String(r.n))}" style="width:70px" /></td>
      </tr>`).join("")}</tbody></table>
    <div class="erp-dialog-actions"><button class="btn" id="plm-cancel">Отказ</button><button class="btn btn-primary" id="plm-print">🖨 Печатай</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#plm-cancel").addEventListener("click", close);
  wrap.querySelector("#plm-print").addEventListener("click", () => {
    const client = wrap.querySelector("#plm-client").value.trim();
    const ourNo = wrap.querySelector("#plm-ourno").value.trim();
    const clientNo = wrap.querySelector("#plm-clino").value.trim();
    const labels = [];
    let meta = null;
    wrap.querySelectorAll("tbody tr").forEach(tr => {
      const code = tr.querySelector(".plm-code").value.trim();
      const name = tr.querySelector(".plm-name").value.trim();
      const side = tr.querySelector(".plm-side").value.trim();
      const qty = erpToNum(tr.querySelector(".plm-qty").value) || 0;
      const n = Math.max(0, Math.round(erpToNum(tr.querySelector(".plm-n").value) || 0));
      for (let k = 0; k < n; k++) labels.push({ side, qty, code, name });
      if (!meta && n > 0) meta = { code, name };
    });
    if (!labels.length) { alert("Няма нито един етикет за печат (виж „Брой етикети“)."); return; }
    // Бройките се ЗАПОМНЯТ за продукта — следващият етикет ги зарежда сам.
    const mem = [];
    wrap.querySelectorAll("tbody tr").forEach(tr => {
      const code = tr.querySelector(".plm-code").value.trim();
      const name = tr.querySelector(".plm-name").value.trim();
      const qty = erpToNum(tr.querySelector(".plm-qty").value) || 0;
      if (code && qty > 0) mem.push({ code, clientName: o.clientName || "", qty, name });
    });
    packLabelQRemember(mem);
    packLabelsWindow(labels, { en, client, clientKey: o.clientName || client, ourNo, clientNo });
    close();
  });
}

/* ОБЩИЯТ печатен прозорец — ЕДИНСТВЕНОТО място с дизайна на етикета.
   74×58 мм, логото на Данко Системс отгоре (както на реалните етикети),
   долу НАШИЯТ № и КЛИЕНТСКИЯТ № на поръчката. Подредбата на останалото
   е работна — чака финалния макет от GoLabel. */
function packLabelsWindow(labels, d) {
  const w = window.open("", "_blank");
  if (!w) { alert("Изскачащият прозорец е блокиран. Разреши popup за този сайт и опитай пак."); return; }
  // Прозорецът е отворен ВЕДНАГА (срещу popup блокера); съдържанието идва
  // след като се зареди настройката „без лого“ за клиента.
  packLabelNoLogoLoad().catch(() => ({})).then(map => {
    const noLogo = !!(map && map[packNorm(d.clientKey || "")]);
    packLabelsFill(w, labels, d, noLogo);
  });
}

function packLabelsFill(w, labels, d, noLogo) {
  // Долу: наш № / клиентски № / НАШИЯТ КОД — на един ред с наклонени черти
  // (Данко, 04.12.2026): „Заявка 350 / PO-777 / 101133“.
  const ordTxt = L => {
    const parts = [];
    if (d.ourNo) parts.push((d.en ? "Order " : "Заявка ") + d.ourNo);
    else if (d.clientNo) parts.push((d.en ? "Order " : "Заявка ") + d.clientNo);
    if (d.ourNo && d.clientNo) parts.push(d.clientNo);
    if (L.code) parts.push(L.code);
    return parts.join(" / ");
  };
  // Името на клиента НЕ се печата на етикета (Данко, 04.12.2026) — полето
  // „Клиент“ в диалога остава само за езика и паметта.
  // Етикетното лого: рисувано НАПРАВО в етикета (SVG, контурният надпис в
  // капсула) — няма файл за чакане, печата се ВИНАГИ, остро на термопринтер.
  const logoSvg = `<svg class="l-logo" viewBox="0 0 360 64" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="3" width="354" height="58" rx="29" fill="none" stroke="#000" stroke-width="4"/>
    <circle cx="31" cy="32" r="8" fill="none" stroke="#000" stroke-width="4"/>
    <circle cx="329" cy="32" r="8" fill="none" stroke="#000" stroke-width="4"/>
    <text x="180" y="45" text-anchor="middle" font-family="Arial, sans-serif" font-size="38" font-weight="900" letter-spacing="1" fill="#fff" stroke="#000" stroke-width="2.6" paint-order="stroke">DankoSystems</text>
  </svg>`;
  // contenteditable: всеки текст се поправя ръчно направо тук, преди печата.
  const one = L => `<div class="lab" contenteditable="true" spellcheck="false">
    <div class="l-top" contenteditable="false">${logoSvg}</div>
    <div class="l-name">${escapeHtml(L.name)}</div>
    ${L.side ? `<div class="l-side">${escapeHtml(L.side)}</div>` : ""}
    <div class="l-qty"><b>${erpNum(L.qty)}</b> ${d.en ? "pcs" : "бр."}</div>
    ${ordTxt(L) ? `<div class="l-foot">${escapeHtml(ordTxt(L))}</div>` : ""}
  </div>`;
  w.document.write(`<!doctype html><html lang="bg"><head><meta charset="utf-8"><title>Етикети</title>
  <style>
    * { box-sizing: border-box; margin: 0; }
    @page { size: ${PACK_LABEL_W}mm ${PACK_LABEL_H}mm; margin: 0; }
    body { font-family: Arial, "DejaVu Sans", sans-serif; color: #000; }
    /* ВСИЧКИ редове центрирани, СБИТИ (да се побира на 1 етикет = 1 страница;
       преливане правеше „страница 1/2" и разместваше ролката). */
    .lab { width: ${PACK_LABEL_W}mm; height: ${PACK_LABEL_H}mm; padding: 4.5mm 2.5mm 1mm; page-break-after: always;
      display: flex; flex-direction: column; overflow: hidden; text-align: center; }
    .lab:last-child { page-break-after: auto; }   /* без празна последна страница */
    .l-top { height: 9mm; margin-bottom: 4mm; }
    .l-logo { height: 9mm; max-width: 74%; }
    /* Клиент без наше лого (напр. не го желае на етикетите си): логото се
       маха, а съдържанието слиза малко по-надолу, за да стои центрирано. */
    body.nologo .l-top { display: none; }
    body.nologo .lab { padding-top: 10mm; }
    .lab:focus-within, .lab:hover { outline: 1px dashed #93c5fd; outline-offset: -1px; }
    @media print { .lab { outline: none !important; } }
    .l-name { font-size: 17pt; font-weight: 800; line-height: 1.08; margin: 1mm 0; }
    .l-side { font-size: 15pt; font-weight: 800; letter-spacing: 2px; margin: 0.5mm 0; }
    .l-qty { font-size: 17pt; font-weight: 800; margin: 0.5mm 0; }
    .l-foot { font-size: 9pt; color: #111; margin-top: 6mm; }
    .noprint { padding: 10px; background: #f1f5f9; font-size: 14px; }
    .noprint button { background: #1d4ed8; color: #fff; border: 0; padding: 8px 18px; border-radius: 8px; font-size: 14px; cursor: pointer; }
    @media print { .noprint { display: none; } }
  </style></head><body${noLogo ? ' class="nologo"' : ""}>
    <div class="noprint"><button id="dolabel-print">🖨 Печат (${labels.length} етикета)</button>
      <label style="margin-left:8px;white-space:nowrap"><input type="checkbox" id="lab-logo"${noLogo ? "" : " checked"} /> лого на етикета <span style="color:#64748b">(запомня се за клиента)</span></label>
      ✏ <b>Цъкни върху текст</b>, за да го поправиш — печата се каквото виждаш.
      <div style="margin-top:6px;font-size:12.5px;line-height:1.6">⚙ <b>Настройки за точен печат</b> (един път):
        в прозореца за печат → Още настройки: <b>Полета: Няма</b> · <b>Горен/долен колонтитул: ИЗКЛ.</b> (маха „:blank“) · Мащаб 100.
        В Godex драйвера (Printing Preferences): етикет <b>${PACK_LABEL_W}×${PACK_LABEL_H} мм</b>, междина (Gap) <b>${PACK_LABEL_GAP} мм</b> —
        така принтерът се наглася на всеки етикет по сензора и грешка НЕ се натрупва.</div></div>
    <script>
      // Печатът чака ЛОГОТО да се зареди — иначе излиза етикет без лого.
      document.getElementById("dolabel-print").addEventListener("click", function () {
        var imgs = Array.prototype.slice.call(document.images);
        var pending = imgs.filter(function (i) { return !i.complete; });
        if (!pending.length) { window.print(); return; }
        var left = pending.length;
        var done = function () { if (--left <= 0) window.print(); };
        pending.forEach(function (i) { i.onload = done; i.onerror = done; });
        setTimeout(function () { if (left > 0) { left = 0; window.print(); } }, 3000);
      });
      // Отметката „лого на етикета“: показва/крие логото ВЕДНАГА и запомня
      // избора за клиента (през отворилия прозорец — packLabelNoLogoSet).
      document.getElementById("lab-logo").addEventListener("change", function () {
        document.body.classList.toggle("nologo", !this.checked);
        try {
          if (window.opener && window.opener.packLabelNoLogoSet) window.opener.packLabelNoLogoSet(${JSON.stringify(String(d.clientKey || ""))}, !this.checked);
        } catch (e) {}
      });
    <\/script>
    ${labels.map(one).join("")}
  </body></html>`);
  w.document.close();
  w.focus();
}

/* ---------- 🏷 Етикет за ПРОИЗВОЛЕН продукт (Данко, 03.12.2026) ----------
   От горната лента на Опаковки: избор от ВСИЧКИ продукти (търсене по код/име,
   както в екрана Продукти), после познатият прозорец „Принтирай етикет" —
   клиентът-собственик и данните от каталога Опаковки се зареждат, всичко се
   коригира ръчно. */
async function packLabelPickProduct() {
  try { if (typeof erpEnsureLoaded === "function") await erpEnsureLoaded(); } catch (e) {}
  const { wrap, close } = erpDialog(`
    <h3>🏷 Принтирай етикет — избери продукт</h3>
    <input type="search" id="plp-q" placeholder="🔎 търси код или име… (както в Продукти)" autocomplete="off" />
    <div id="plp-list" class="erp-lp-list" style="max-height:52vh;overflow:auto"></div>
    <div class="erp-dialog-actions"><button class="btn" id="plp-cancel">Затвори</button></div>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#plp-cancel").addEventListener("click", close);
  const listEl = wrap.querySelector("#plp-list");
  const render = q => {
    q = (q || "").toLowerCase().trim();
    let list = (ERP.products || []).slice();
    if (q) list = list.filter(p => ((p.code || "") + " " + (p.name || "") + " " + (p.owner_client || "")).toLowerCase().includes(q));
    list.sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "bg", { numeric: true }));
    listEl.innerHTML = list.slice(0, 80).map(p =>
      `<button type="button" class="erp-lp-item" data-id="${p.id}"><b>${escapeHtml(p.code || "")}</b> ${escapeHtml(p.name || "")}${p.owner_client ? ` <span class="erp-muted">· ${escapeHtml(p.owner_client)}</span>` : ""}</button>`).join("")
      || `<p class="report-empty">Няма съвпадения.</p>`;
    listEl.querySelectorAll(".erp-lp-item").forEach(b => b.addEventListener("click", () => {
      const p = ERP.prodById[Number(b.dataset.id)];
      if (!p) return;
      close();
      const clientName = String(p.owner_client || "").trim();
      const spec = (typeof erpPackFind === "function") ? erpPackFind(p.code, clientName) : null;
      const st = {
        code: p.code || "", name: p.name || "",
        enAlt: String((spec && spec.clientProductName) || "").trim(),
        qty: (spec && packNum(spec.piecesPerBox)) || "",
        unitMult: (spec && Number(spec.unitMult)) || 1,
      };
      const c = { perBox: (spec && packNum(spec.piecesPerBox)) || 0, boxes: 1 };
      packLabelManualDialog({ clientName, ourNo: "", clientNo: "" }, [{ st, c }]);
    }));
  };
  render("");
  wrap.querySelector("#plp-q").addEventListener("input", e => render(e.target.value));
}
