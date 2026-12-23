/* Данко Системс — Следене на мостри (споделена облачна версия)
   Данните се пазят в Supabase (облак) и се споделят между всички влезли
   потребители. Чертежите се качват в Supabase Storage.
   Настройките за връзка са в config.js. */

const OPERATIONS = [
  { key: "laser",      label: "Лазерно рязане" },
  { key: "bending",    label: "Огъване" },
  { key: "welding",    label: "Заварване" },
  { key: "additional", label: "Допълнителни операции" },
  { key: "painting",   label: "Боядисване" },
  { key: "assembly",   label: "Сглобяване" },
];

const BUCKET = "drawings";

// Категории материали за нестандартни поръчки (фиксирани редове).
const ORDER_MATERIAL_CATEGORIES = ["Профили", "Ламарини", "Крепежи", "Цвят по RAL", "Други покупни"];

let sb = null;            // Supabase клиент

/* Общи помощници за бързина (ползват се от всички модули):
   uiDebounce — изчаква да спреш да пишеш, преди да пре-рисува тежка таблица;
   BG_COLLATOR — един готов сравнител за българска азбука (localeCompare
   създава нов при всяко повикване и бави сортирането на големи списъци). */
function uiDebounce(fn, ms) { let t = null; return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms || 200); }; }
/* Търсене САМО с Enter (правило на Данко, 10.10.2026): живото търсене на
   всяка буква пре-рисува големите списъци и влачи. Enter прилага; X-то на
   полето (изчистване) също прилага веднага. Малките диалог-пикери (избор на
   материал/продукт) остават на живо — те са мигновени. */
function uiSearchEnter(el, apply) {
  if (!el) return;
  el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); apply(el.value); } });
  el.addEventListener("search", () => { if (!el.value) apply(""); });
}
const BG_COLLATOR = (typeof Intl !== "undefined" && Intl.Collator) ? new Intl.Collator("bg") : null;
function bgCmp(a, b) { return BG_COLLATOR ? BG_COLLATOR.compare(String(a || ""), String(b || "")) : String(a || "").localeCompare(String(b || ""), "bg"); }
let session = null;
let appStarted = false;

let samples = [];
let currentId = null;
let saveTimer = null;
let MY_ACCESS = { isAdmin: true };   // { isAdmin, workshop, email }
const pending = new Map(); // id -> sample (изчакват запис)

/* ---------- Достъп (роли) ---------- */
const EMAIL_TO_WORKSHOP = {
  laseri: "Лазери", cnc: "CNC цех", presi: "Преси", abkant: "Абкант",
  zavarka: "Заваръчно", zanitvane: "Занитване", nit: "Занитване", boyadjiino: "Бояджийно",
  rogosh: "ЦЕХ РОГОШ",
};
function workshopFromEmail(e) {
  return EMAIL_TO_WORKSHOP[(e.split("@")[0] || "").toLowerCase()] || "";
}
// Профили с достъп до НЯКОЛКО цеха (виждат задачите на всичките).
const EMAIL_TO_WORKSHOPS = {
  rqz: ["Разкрой тръби", "Заготовки", "Заваръчно"],
};
function workshopsFromEmail(e) {
  const arr = EMAIL_TO_WORKSHOPS[(e.split("@")[0] || "").toLowerCase()];
  return Array.isArray(arr) && arr.length ? arr : null;
}
async function loadAccess(email) {
  let cfg = {};
  try {
    const { data } = await sb.from("app_config").select("*").eq("id", "roles").maybeSingle();
    cfg = (data && data.data) || {};
  } catch {}
  const byEmail = cfg.byEmail || {};
  const e = (email || "").toLowerCase();
  if (byEmail[e]) {
    const r = byEmail[e] || {};
    if (r.role === "admin" || r.admin === true) {
      MY_ACCESS = { isAdmin: true, email: e };                               // пълен админ
    } else if (r.role === "production" || r.production === true) {
      MY_ACCESS = { isAdmin: true, email: e, production: true };             // цялото производство, без финансите
    } else {
      const ws = Array.isArray(r.workshops) && r.workshops.length ? r.workshops : null;
      MY_ACCESS = { isAdmin: false, workshop: ws ? ws[0] : r.workshop, workshops: ws || undefined, email: e };   // цехов достъп (един или няколко цеха)
    }
  } else if (e.endsWith("@danko.local")) {
    // Всеки вътрешен @danko.local акаунт е цехов (не админ). Някои виждат няколко цеха.
    const multi = workshopsFromEmail(e);
    if (multi) MY_ACCESS = { isAdmin: false, workshop: multi[0], workshops: multi, email: e };
    else MY_ACCESS = { isAdmin: false, workshop: workshopFromEmail(e), email: e };
  } else {
    MY_ACCESS = { isAdmin: true, email: e };
  }
}
// Достъп до Финансите (заплати/маржове) — само за изрично изброените имейли.
const FINANCE_EMAILS = ["dankog@gmail.com", "office@dankosystems.com", "grigor.baykov@dankosystems.com", "danko.orders@gmail.com"];   // Данко, Таня, Григор, Деси (пое danko.orders на 23.11.2026)
// Достъп до Пулс — отделно от Финансите.
const PULSE_EMAILS = ["dankog@gmail.com", "grigor.baykov@dankosystems.com", "office@dankosystems.com"];   // Данко + Григор + Кристина (29.09.2026)
// Персонални поздрави при вход (по имейл).
const LOGIN_GREETINGS = { "rusenmochukov@gmail.com": "Мачкай, Руси! 💪" };
function showLoginGreeting() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  const msg = LOGIN_GREETINGS[e];
  if (!msg) return;
  const t = document.createElement("div");
  t.className = "login-greeting";
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 600); }, 4000);
}
function financeAllowed() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return FINANCE_EMAILS.map(x => x.toLowerCase()).includes(e);
}
function pulseAllowed() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return PULSE_EMAILS.map(x => x.toLowerCase()).includes(e);
}
// Пускане в производство (заявки, поръчки, производство за склад) — само за
// изрично изброените имейли. Останалите виждат всичко, но без бутона.
const PRODUCE_EMAILS = ["dankog@gmail.com", "grigor.baykov@dankosystems.com"];  // Данко + Григор
function produceAllowed() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return PRODUCE_EMAILS.map(x => x.toLowerCase()).includes(e);
}
// План за седмицата (какво излиза) — засега само изброените.
// Останалите не виждат бутона и не могат да отворят модула.
const WEEKPLAN_EMAILS = ["dankog@gmail.com", "grigor.baykov@dankosystems.com", "angelov@dankosystems.com"];  // Данко, Григор, Ангелов
function weekPlanAllowed() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return WEEKPLAN_EMAILS.map(x => x.toLowerCase()).includes(e);
}
// Осчетоводяване на продажба/фактура (изписване от склада + отмяна) —
// само за изрично изброените. Останалите виждат всичко, но без бутоните.
const POST_EMAILS = ["dankog@gmail.com", "grigor.baykov@dankosystems.com"];     // Данко + Григор
function postAllowed() {
  const e = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase();
  return POST_EMAILS.map(x => x.toLowerCase()).includes(e);
}

function applyAccess() {
  // 💰 Финанси е ТАБ в ЕРП (при другите финансови бутони) — вижда се само
  // от финансовия достъп; за останалите изчезва.
  const finTab = document.querySelector('.erp-tab[data-tab="finance"]');
  if (finTab) finTab.style.display = financeAllowed() ? "" : "none";
  // Пулс на НАЧАЛНИЯ екран — само за Данко (в ЕРП остава по PULSE_EMAILS).
  const pulse = document.getElementById("btn-pulse");
  if (pulse) pulse.style.display = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase() === "dankog@gmail.com" ? "" : "none";
  const pulseErp = document.getElementById("erp-pulse-btn");
  if (pulseErp) pulseErp.style.display = pulseAllowed() ? "" : "none";
  // CRM Sales agent — по списъка CRM_EMAILS (crm-sales.js).
  if (typeof crmApplyAccess === "function") crmApplyAccess();
  // 📅 Офис календарът — бутон + лентата „⏰ Следва" (office-calendar.js).
  if (typeof calApplyAccess === "function") calApplyAccess();
  if (typeof sysGuideBtnApply === "function") sysGuideBtnApply();
  // 📝 To do списъкът на Данко (danko-todo.js).
  if (typeof todoApplyAccess === "function") todoApplyAccess();
  // 💼 Офис на началния екран — пълните админи (производството не го вижда).
  const offBtn = document.getElementById("btn-office");
  if (offBtn) offBtn.style.display = (MY_ACCESS.isAdmin && !MY_ACCESS.production) ? "" : "none";
  // 🌸 Поздравът за Таня (office@) — вижда се до ✕, после се помни в браузъра.
  const th = document.getElementById("tanya-hello");
  if (th) {
    const isTanya = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase() === "office@dankosystems.com";
    let seen = false; try { seen = localStorage.getItem("tanyaHelloClosed") === "1"; } catch (e) {}
    th.hidden = !(isTanya && !seen);
    const tx = document.getElementById("tanya-hello-x");
    if (tx && !tx._wired) { tx._wired = true; tx.addEventListener("click", () => { th.hidden = true; try { localStorage.setItem("tanyaHelloClosed", "1"); } catch (e) {} }); }
  }
  // 🌷 Поздравът за Деси (danko.orders@) — вижда се до ✕, после се помни в браузъра.
  const dh = document.getElementById("desi-hello");
  if (dh) {
    const isDesi = ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase() === "danko.orders@gmail.com";
    let seenD = false; try { seenD = localStorage.getItem("desiHelloClosed") === "1"; } catch (e) {}
    dh.hidden = !(isDesi && !seenD);
    const dx = document.getElementById("desi-hello-x");
    if (dx && !dx._wired) { dx._wired = true; dx.addEventListener("click", () => { dh.hidden = true; try { localStorage.setItem("desiHelloClosed", "1"); } catch (e) {} }); }
    const dop = document.getElementById("desi-hello-open");
    if (dop && !dop._wired) { dop._wired = true; dop.addEventListener("click", async () => {
      try { if (typeof openErp === "function") await openErp(); } catch (e) {}
      if (typeof erpSetTab === "function") erpSetTab("sysguide");
    }); }
  }
  // Отпуски на началния екран — само за изрично изброените (erp-leaves.js),
  // БЕЗ тези с пълен офисен достъп: те ги имат в 💼 Офис (по Данко, 09.10.2026).
  const lvBtn = document.getElementById("btn-leaves-main");
  if (lvBtn) lvBtn.style.display = (typeof leavesMainAllowed === "function" && leavesMainAllowed() && !(MY_ACCESS.isAdmin && !MY_ACCESS.production)) ? "" : "none";
  // План за седмицата — само Данко и Григор.
  const wkBtn = document.getElementById("btn-loading");
  if (wkBtn) wkBtn.style.display = weekPlanAllowed() ? "" : "none";
  const adminOnly = document.querySelectorAll(
    '#btn-new,#btn-new-order,#btn-new-claim,#btn-claim-report,#btn-offer,#btn-erp,#btn-findcode,#btn-main-messages,#btn-contacts,#btn-painting,#btn-painting-manual,#btn-welding-roboti,#btn-welding-rachno');
  if (MY_ACCESS.isAdmin) {
    adminOnly.forEach(el => el.style.display = "");
    document.querySelector(".layout").style.display = "";
    // Производствен достъп: крием финансовите ЕРП табове (Финанси/Пулс вече са скрити чрез financeAllowed).
    // „🗄 Back up" (data-tab="import") е само за пълните админи (Данко, 17.12.2026).
    const prod = !!MY_ACCESS.production;
    document.querySelectorAll('.erp-tab[data-tab="sales"], .erp-tab[data-tab="pricelists"], .erp-tab[data-tab="purchases"], .erp-tab[data-tab="inbox"], .erp-tab[data-tab="import"]')
      .forEach(el => el.style.display = prod ? "none" : "");
    // Мига „🗄 Back up", ако резервното копие е отпреди повече от 7 дни.
    if (!prod && typeof erpBackupNag === "function") erpBackupNag();
    document.body.classList.toggle("hide-cost", prod);   // скрива себестойностите навсякъде
    document.body.classList.toggle("hide-sell", prod);   // скрива продажните цени (Заявки)
    return;
  }
  // Цехов достъп: скриваме всичко освен „Цехове“ и отваряме модула заключен.
  adminOnly.forEach(el => el.style.display = "none");
  document.querySelector(".layout").style.display = "none";
  // ЦЕХ РОГОШ е сериен монтаж — само дневен отчет (без списък със задачи).
  if (MY_ACCESS.workshop === "ЦЕХ РОГОШ" && typeof openRogosh === "function") { openRogosh(); return; }
  if (MY_ACCESS.workshop === "Занитване" && typeof openNit === "function") { openNit(); return; }
  if (typeof openTasks === "function") openTasks();
}

function getCurrent() { return samples.find(s => s.id === currentId); }

/* ---------- Връзка с базата ---------- */
function rowToSample(row) {
  const s = row.data || {};
  s.id = row.id;
  s.updatedAt = row.updated_at;
  // Допълване на липсващи полета (за по-стари записи).
  if (s.type === undefined) s.type = "sample";
  if (s.type === "claim") { ensureClaimDefaults(s); return s; }
  if (s.deadline === undefined) s.deadline = "";
  if (s.completed === undefined) s.completed = !!row.completed;
  if (s.packaging === undefined) s.packaging = "";
  if (s.shippingMethod === undefined) s.shippingMethod = "";
  if (s.shippingAddress === undefined) s.shippingAddress = "";
  s.materials = s.materials || [];
  s.materials.forEach(m => {
    if (m.status === undefined) m.status = "not-ordered";
    if (m.note === undefined) m.note = "";
  });
  s.drawings = s.drawings || [];
  s.analysisFiles = s.analysisFiles || [];
  s.process = s.process || {};
  OPERATIONS.forEach(op => { if (!s.process[op.key]) s.process[op.key] = { done: false, responsible: "" }; });
  return s;
}

async function loadSamples() {
  const { data, error } = await sb.from("samples")
    .select("*").order("updated_at", { ascending: false });
  if (error) { alert("Грешка при зареждане от облака: " + error.message); return; }
  samples = (data || []).map(rowToSample);
}

async function saveSample(s) {
  const { error } = await sb.from("samples")
    .update({ data: s, completed: !!s.completed, updated_at: s.updatedAt })
    .eq("id", s.id);
  if (error) setStatus("⚠ Грешка при запис", true);
}

/* ---------- Записване при промяна (с изчакване) ---------- */
function touch(s) {
  s.updatedAt = new Date().toISOString();
  pending.set(s.id, s);
  setStatus("Запазва…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSaves, 600);
}
async function flushSaves() {
  const items = [...pending.values()];
  pending.clear();
  for (const s of items) await saveSample(s);
  setStatus("✓ Запазено в облака");
  setTimeout(() => clearStatusIf("✓ Запазено в облака"), 1500);
  renderList();
}
function setStatus(txt, isErr) {
  ["save-status", "claim-save-status"].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.textContent = txt; el.style.color = isErr ? "#dc2626" : ""; }
  });
}
function clearStatusIf(txt) {
  ["save-status", "claim-save-status"].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.textContent === txt) el.textContent = "";
  });
}

/* ---------- Създаване / изтриване ---------- */
function blankSample(type = "sample") {
  const s = {
    type,                  // "sample" (мостра) или "order" (нестандартна поръчка)
    createdAt: new Date().toISOString(),
    clientName: "", clientInfo: "", sampleInfo: "",
    deadline: "", completed: false,
    drawings: [], materials: [],
    analysisFiles: [],
    packaging: "", shippingMethod: "", shippingAddress: "",
    process: {}, analysis: "",
  };
  OPERATIONS.forEach(op => { s.process[op.key] = { done: false, responsible: "" }; });
  return s;
}

async function newSample(type = "sample") {
  const draft = blankSample(type);
  const { data, error } = await sb.from("samples")
    .insert({ data: draft, completed: false }).select().single();
  if (error) { alert("Грешка при създаване: " + error.message); return; }
  const s = rowToSample(data);
  samples.unshift(s);
  markSampleSeen(s.id);   // създателят вече я „вижда" — без известие за собствената
  currentId = s.id;
  renderList();
  renderForm();
}

async function deleteSample() {
  const s = getCurrent(); if (!s) return;
  if (!confirm("Сигурен ли си, че искаш да изтриеш тази мостра? Действието е за всички.")) return;
  const paths = [...(s.drawings || []), ...(s.analysisFiles || [])]
    .map(d => d.path).filter(Boolean);
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  const { error } = await sb.from("samples").delete().eq("id", s.id);
  if (error) { alert("Грешка при изтриване: " + error.message); return; }
  samples = samples.filter(x => x.id !== s.id);
  currentId = null;
  renderList();
  renderForm();
}

/* ---------- Списък ---------- */
function searchText(s) {
  if (s.type === "claim") {
    const items = (s.items || []).map(it => `${it.name} ${it.description}`).join(" ");
    return `${s.client?.company || ""} ${s.regNo || ""} ${items}`.toLowerCase();
  }
  return (s.clientName + " " + s.sampleInfo).toLowerCase();
}

// Отваря „менюто" на даден тип (мостри/поръчки/рекламации): филтрира списъка
// и показва началния екран — оттам с бутона се добавя нов запис.
function openTypeMenu(type) {
  const tf = document.getElementById("type-filter");
  if (tf) tf.value = type;
  currentId = null;
  const rep = document.getElementById("report"); if (rep) rep.hidden = true;
  renderList();
  renderForm();   // показва welcome, когато няма избран запис
}

/* ---------- Известие за нови мостри (badge на „+ Мостра", както при съобщения) ----------
   Всеки админ вижда колко НОВИ мостри за правене има (създадени от някого и още
   непрегледани от него). „Видяно" се пази локално по имейл — щом админът отвори
   мострата от списъка, тя се маркира като видяна и badge-ът намалява. */
function sampleSeenKey() { return "seenSamples:" + ((MY_ACCESS && MY_ACCESS.email) || "").toLowerCase(); }
function loadSeenSamples() {
  let rec = null;
  try { rec = JSON.parse(localStorage.getItem(sampleSeenKey()) || "null"); } catch (e) {}
  if (!rec || !Array.isArray(rec.ids)) {
    // Първо зареждане за този потребител — приемаме всички налични мостри за
    // „видени" (базова линия), за да не светне badge за старите записи.
    const ids = (samples || []).filter(s => (s.type || "sample") === "sample").map(s => s.id);
    rec = { ids };
    try { localStorage.setItem(sampleSeenKey(), JSON.stringify(rec)); } catch (e) {}
  }
  return new Set(rec.ids);
}
function markSampleSeen(id) {
  if (id == null) return;
  const seen = loadSeenSamples();
  if (seen.has(id)) return;
  seen.add(id);
  try { localStorage.setItem(sampleSeenKey(), JSON.stringify({ ids: [...seen] })); } catch (e) {}
}
function newSamplesCount() {
  if (!(MY_ACCESS && MY_ACCESS.isAdmin)) return 0;
  const seen = loadSeenSamples();
  return (samples || []).filter(s => (s.type || "sample") === "sample" && !s.completed && !seen.has(s.id)).length;
}

/* ---------- Напомняне за срок за изпълнение (ден преди срока) ---------- */
// Статус на срока на мостра: „overdue" (просрочена) / „today" (днес) /
// „tomorrow" (утре — ден преди срока) / null (още има време или няма срок).
function sampleDueInfo(s) {
  if (!s || (s.type || "sample") !== "sample" || s.completed || !s.deadline) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(s.deadline); if (isNaN(d.getTime())) return null; d.setHours(0, 0, 0, 0);
  const days = Math.round((d - today) / 86400000);
  if (days < 0) return { k: "overdue", days, label: "просрочена", icon: "🔴" };
  if (days === 0) return { k: "today", days, label: "днес е срокът", icon: "⏰" };
  if (days === 1) return { k: "tomorrow", days, label: "утре е срокът", icon: "⏰" };
  return null;   // повече от ден напред — още не напомняме
}
// Мостри с наближаващ/изтекъл срок (за напомнянето) — само за админи.
function dueSoonSamples() {
  if (!(MY_ACCESS && MY_ACCESS.isAdmin)) return [];
  return (samples || []).map(s => ({ s, due: sampleDueInfo(s) })).filter(x => x.due);
}
// Рисува лентата с напомняне над списъка (ден преди срока / днес / просрочени).
function renderDueReminder() {
  const host = document.getElementById("due-reminder");
  if (!host) return;
  const list = dueSoonSamples();
  if (!list.length) { host.hidden = true; host.innerHTML = ""; return; }
  const order = { overdue: 0, today: 1, tomorrow: 2 };
  list.sort((a, b) => (order[a.due.k] - order[b.due.k]) || (new Date(a.s.deadline) - new Date(b.s.deadline)));
  const rows = list.slice(0, 6).map(x => {
    const s = x.s, due = x.due;
    const name = escapeHtml(s.clientName || "(без клиент)");
    const info = escapeHtml(firstLine(s.sampleInfo) || "");
    return `<button type="button" class="due-item due-${due.k}" data-goto="${s.id}" title="Отвори мострата">
        <span class="due-ic">${due.icon}</span>
        <span class="due-txt"><b>${name}</b>${info ? " · " + info : ""}</span>
        <span class="due-when">${due.label} (${formatDate(s.deadline)})</span>
      </button>`;
  }).join("");
  const more = list.length > 6 ? `<div class="due-more">…и още ${list.length - 6}</div>` : "";
  host.innerHTML = `<div class="due-head">⏰ Напомняне за срок за изпълнение — <b>${list.length}</b> ${list.length === 1 ? "мостра" : "мостри"}</div>${rows}${more}`;
  host.hidden = false;
  host.querySelectorAll("[data-goto]").forEach(b => b.addEventListener("click", () => {
    const id = Number(b.dataset.goto);
    const tf = document.getElementById("type-filter"); if (tf) tf.value = "sample";
    markSampleSeen(id); currentId = id; renderList(); renderForm();
  }));
}

// Бутон(и) за добавяне в списъка според избрания тип.
function renderListAddBtn(tf) {
  const host = document.getElementById("list-add");
  if (!host) return;
  const n = newSamplesCount();
  const badge = n > 0 ? ` <span class="sample-new-badge msg-badge" title="Нови мостри за правене">${n}</span>` : "";
  const one = (label, t) => `<button class="btn btn-primary btn-block list-add-btn" data-add="${t}">+ ${label}${t === "sample" ? badge : ""}</button>`;
  if (tf === "sample") host.innerHTML = one("Нова мостра", "sample");
  else if (tf === "order") host.innerHTML = one("Нова нестандартна поръчка", "order");
  else if (tf === "claim") host.innerHTML = one("Нова рекламация", "claim");
  else host.innerHTML = `<div class="list-add-row">
      <button class="btn btn-small" data-add="sample">+ Мостра${badge}</button>
      <button class="btn btn-small" data-add="order">+ Поръчка</button>
      <button class="btn btn-small" data-add="claim">+ Рекламация</button></div>`;
  host.querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => {
    const t = b.dataset.add;
    if (t === "claim") newClaim(); else newSample(t);
  }));
}

function renderList() {
  const ul = document.getElementById("sample-list");
  const term = document.getElementById("search").value.trim().toLowerCase();
  ul.innerHTML = "";

  const tf = document.getElementById("type-filter").value;
  renderListAddBtn(tf);
  const filtered = samples.filter(s => {
    if (tf !== "all" && (s.type || "sample") !== tf) return false;
    return !term || searchText(s).includes(term);
  });

  document.getElementById("empty-list").style.display = filtered.length ? "none" : "block";

  const seenSet = loadSeenSamples();
  filtered.forEach(s => {
    const li = document.createElement("li");
    if (s.id === currentId) li.classList.add("active");
    if (s.completed) li.classList.add("completed");
    const isNew = (s.type || "sample") === "sample" && !s.completed && !seenSet.has(s.id);
    if (isNew) li.classList.add("s-unseen");
    const due = sampleDueInfo(s);
    if (due) li.classList.add("s-due-" + due.k);
    if (s.type === "claim") {
      const badge = s.completed ? `<span class="badge badge-done">Приключена</span>` : "";
      const subj = (s.items || []).map(it => it.description || it.name).filter(Boolean)[0] || "Без описание";
      const dl = s.deadline ? ` · ⏱ ${formatDate(s.deadline)}` : "";
      li.innerHTML = `
        <div class="s-type"><span class="badge badge-claim">Рекламация №${escapeHtml(String(s.regNo || "—"))}</span> ${badge}</div>
        <div class="s-name">${escapeHtml(s.client?.company) || "(без клиент)"}</div>
        <div class="s-sub">${escapeHtml(firstLine(subj))}</div>
        <div class="s-progress">${s.date ? formatDate(s.date) : ""}${dl}</div>`;
    } else {
      const done = OPERATIONS.filter(op => s.process[op.key]?.done).length;
      const badge = s.completed ? `<span class="badge badge-done">Завършена</span>` : "";
      const dl = s.deadline ? ` · ⏱ ${formatDate(s.deadline)}` : "";
      li.innerHTML = `
        <div class="s-type">${typeBadge(s)}${isNew ? ` <span class="s-new-flag">🆕 нова</span>` : ""}${due ? ` <span class="s-due-flag s-due-flag-${due.k}">${due.icon} ${escapeHtml(due.label)}</span>` : ""}</div>
        <div class="s-name">${escapeHtml(s.clientName) || "(без име на клиент)"} ${badge}</div>
        <div class="s-sub">${escapeHtml(firstLine(s.sampleInfo)) || "Без описание"}</div>
        <div class="s-progress">${done}/${OPERATIONS.length} операции${dl}</div>`;
    }
    li.addEventListener("click", () => { markSampleSeen(s.id); currentId = s.id; renderList(); renderForm(); });
    ul.appendChild(li);
  });
  renderDueReminder();
}

/* ---------- Форма ---------- */
function renderForm() {
  const sForm = document.getElementById("sample-form");
  const cForm = document.getElementById("claim-form");
  const welcome = document.getElementById("welcome");
  document.getElementById("report").hidden = true;
  document.getElementById("claim-report").hidden = true;
  const s = getCurrent();

  if (!s) { sForm.hidden = true; cForm.hidden = true; welcome.hidden = false; return; }
  welcome.hidden = true;
  if (s.type === "claim") { sForm.hidden = true; renderClaimForm(s); return; }
  cForm.hidden = true;
  renderSampleForm(s);
}

function renderSampleForm(s) {
  const form = document.getElementById("sample-form");
  form.hidden = false;

  document.getElementById("section3-label").textContent =
    s.type === "order" ? "Информация за поръчката" : "Информация за мострата";
  document.getElementById("clientName").value = s.clientName;
  document.getElementById("clientInfo").value = s.clientInfo;
  document.getElementById("sampleInfo").value = s.sampleInfo;
  document.getElementById("deadline").value = s.deadline || "";
  document.getElementById("completed").checked = !!s.completed;
  document.getElementById("packaging").value = s.packaging || "";
  document.getElementById("shippingMethod").value = s.shippingMethod || "";
  document.getElementById("shippingAddress").value = s.shippingAddress || "";
  document.getElementById("analysis").value = s.analysis;

  renderDrawings(s);
  renderMaterials(s);
  renderProcess(s);
  renderAnalysisFiles(s);
  updateProgress(s);
  if (typeof erpRenderOrderPanel === "function") erpRenderOrderPanel(s);
  setStatus("");
}

function drawingsListId(s) {
  return s.type === "claim" ? "claim-drawings-list" : "drawings-list";
}

function renderDrawings(s) {
  const ul = document.getElementById(drawingsListId(s));
  ul.innerHTML = "";
  s.drawings.forEach((f, i) => {
    const src = f.url || f.dataUrl || "";
    const li = document.createElement("li");
    const preview = f.type && f.type.startsWith("image/")
      ? `<img src="${src}" alt="${escapeHtml(f.name)}" />`
      : `<span class="pdf-icon">📄</span>`;
    li.innerHTML = `
      <a href="${src}" target="_blank" download="${escapeHtml(f.name)}">${preview}</a>
      <div class="file-name">${escapeHtml(f.name)}</div>
      <button type="button" class="remove-file" title="Премахни">×</button>`;
    li.querySelector(".remove-file").addEventListener("click", () => removeDrawing(s, i));
    ul.appendChild(li);
  });
}

async function removeDrawing(s, i) {
  const f = s.drawings[i];
  if (f && f.path) await sb.storage.from(BUCKET).remove([f.path]);
  s.drawings.splice(i, 1);
  touch(s);
  renderDrawings(s);
}

/* Файлове с коментар (точка 9 — Анализ и коментари) */
function renderAnalysisFiles(s) {
  const wrap = document.getElementById("analysis-files");
  wrap.innerHTML = "";
  (s.analysisFiles || []).forEach((f, i) => {
    const src = f.url || f.dataUrl || "";
    const item = document.createElement("div");
    item.className = "afile";
    const preview = f.type && f.type.startsWith("image/")
      ? `<img src="${src}" alt="${escapeHtml(f.name)}" />`
      : `<span class="pdf-icon">📄</span>`;
    item.innerHTML = `
      <a class="afile-prev" href="${src}" target="_blank">${preview}</a>
      <div class="afile-main">
        <div class="afile-name"><a href="${src}" target="_blank" download="${escapeHtml(f.name)}">${escapeHtml(f.name)}</a></div>
        <textarea class="afile-comment" rows="2" placeholder="Коментар към файла...">${escapeHtml(f.comment || "")}</textarea>
      </div>
      <button type="button" class="remove-file afile-x" title="Премахни">×</button>`;
    item.querySelector(".afile-comment").addEventListener("input", e => { f.comment = e.target.value; touch(s); });
    item.querySelector(".afile-x").addEventListener("click", () => removeAnalysisFile(s, i));
    wrap.appendChild(item);
  });
}

async function handleAnalysisFiles(files) {
  const s = getCurrent(); if (!s) return;
  s.analysisFiles = s.analysisFiles || [];
  for (const file of files) {
    const path = `${s.id}/analysis-${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file);
    if (error) { alert("Грешка при качване на „" + file.name + "“: " + error.message); continue; }
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    s.analysisFiles.push({ name: file.name, type: file.type, path, url: data.publicUrl, comment: "" });
    renderAnalysisFiles(s);
    touch(s);
  }
}

async function removeAnalysisFile(s, i) {
  const f = s.analysisFiles[i];
  if (f && f.path) await sb.storage.from(BUCKET).remove([f.path]);
  s.analysisFiles.splice(i, 1);
  touch(s);
  renderAnalysisFiles(s);
}

// Прехвърля по-стари поръчки към новия модел (категория + отделни редове).
function migrateOrderMaterials(s) {
  (s.materials || []).forEach(m => {
    if (!m.category) {
      if (ORDER_MATERIAL_CATEGORIES.includes(m.name)) { m.category = m.name; m.name = ""; }
      else { m.category = "Други покупни"; }
    }
  });
}

// Създава един ред с полета (материал, количество, статус, забележка, изтриване).
function buildMaterialRow(s, m, i) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="text" class="mat-name" value="${escapeAttr(m.name)}" placeholder="Материал" /></td>
    <td><input type="text" class="mat-qty" value="${escapeAttr(m.qty)}" placeholder="бр. / кг / м" /></td>
    <td><select class="mat-status ${m.status === "ordered" ? "is-ordered" : "is-not"}">
      <option value="not-ordered"${m.status === "ordered" ? "" : " selected"}>Непоръчан</option>
      <option value="ordered"${m.status === "ordered" ? " selected" : ""}>Поръчан</option>
    </select></td>
    <td><input type="text" class="mat-note" value="${escapeAttr(m.note)}" placeholder="Доставчик, кога ще дойде..." /></td>
    <td><button type="button" class="remove-row" title="Изтрий реда">×</button></td>`;
  const name = tr.querySelector(".mat-name");
  const q = tr.querySelector(".mat-qty");
  const note = tr.querySelector(".mat-note");
  const statusSel = tr.querySelector(".mat-status");
  name.addEventListener("input", () => { m.name = name.value; touch(s); });
  q.addEventListener("input", () => { m.qty = q.value; touch(s); });
  note.addEventListener("input", () => { m.note = note.value; touch(s); });
  statusSel.addEventListener("change", () => {
    m.status = statusSel.value;
    statusSel.classList.toggle("is-ordered", m.status === "ordered");
    statusSel.classList.toggle("is-not", m.status !== "ordered");
    touch(s);
  });
  tr.querySelector(".remove-row").addEventListener("click", () => {
    s.materials.splice(i, 1); touch(s); renderMaterials(s);
  });
  return tr;
}

function renderMaterials(s) {
  const tbody = document.getElementById("materials-body");
  const addBtn = document.getElementById("btn-add-material");
  tbody.innerHTML = "";
  addBtn.style.display = "none";
  migrateOrderMaterials(s);
  ORDER_MATERIAL_CATEGORIES.forEach(cat => {
    const header = document.createElement("tr");
    header.className = "mat-cat-header";
    header.innerHTML = `<td colspan="5">${escapeHtml(cat)}</td>`;
    tbody.appendChild(header);

    s.materials.forEach((m, i) => {
      if (m.category === cat) tbody.appendChild(buildMaterialRow(s, m, i));
    });

    const addRow = document.createElement("tr");
    addRow.className = "mat-add-row";
    addRow.innerHTML = `<td colspan="5"><button type="button" class="btn btn-small mat-add">+ Добави</button></td>`;
    addRow.querySelector(".mat-add").addEventListener("click", () => {
      s.materials.push({ category: cat, name: "", qty: "", status: "not-ordered", note: "" });
      touch(s); renderMaterials(s);
    });
    tbody.appendChild(addRow);
  });
}

function renderProcess(s) {
  const wrap = document.getElementById("process-list");
  wrap.innerHTML = "";
  OPERATIONS.forEach(op => {
    const st = s.process[op.key];
    const div = document.createElement("div");
    div.className = "process-item" + (st.done ? " done" : "");
    div.innerHTML = `
      <input type="checkbox" ${st.done ? "checked" : ""} />
      <span class="op-name">${op.label}</span>
      <span class="resp"><span>Отговорник:</span>
        <input type="text" value="${escapeAttr(st.responsible)}" placeholder="Име" /></span>`;
    const checkbox = div.querySelector('input[type="checkbox"]');
    const respInput = div.querySelector('.resp input');
    checkbox.addEventListener("change", () => {
      st.done = checkbox.checked;
      div.classList.toggle("done", st.done);
      touch(s); updateProgress(s); renderList();
    });
    respInput.addEventListener("input", () => { st.responsible = respInput.value; touch(s); });
    wrap.appendChild(div);
  });
}

function updateProgress(s) {
  const done = OPERATIONS.filter(op => s.process[op.key]?.done).length;
  const pct = Math.round((done / OPERATIONS.length) * 100);
  document.getElementById("progress-fill").style.width = pct + "%";
  document.getElementById("progress-text").textContent = `${done} / ${OPERATIONS.length} операции`;
}

function bindSimpleField(id, apply) {
  document.getElementById(id).addEventListener("input", () => {
    const s = getCurrent(); if (!s) return;
    apply(s, document.getElementById(id).value); touch(s);
  });
}

/* ---------- Обща справка ---------- */
function typeBadge(s) {
  return s.type === "order"
    ? `<span class="badge badge-order">Поръчка</span>`
    : `<span class="badge badge-sample">Мостра</span>`;
}
function materialsSummary(s) {
  const mats = s.materials || [];
  if (!mats.length) return "—";
  const ordered = mats.filter(m => m.status === "ordered").length;
  return `${ordered}/${mats.length} поръчани`;
}

function renderReport() {
  document.getElementById("welcome").hidden = true;
  document.getElementById("sample-form").hidden = true;
  document.getElementById("claim-form").hidden = true;
  document.getElementById("claim-report").hidden = true;
  document.getElementById("report").hidden = false;
  currentId = null;
  renderList();

  const prod = samples.filter(s => s.type !== "claim");
  const total = prod.length;
  const completed = prod.filter(s => s.completed).length;
  const inProgress = total - completed;
  const overdue = prod.filter(isOverdue).length;
  document.getElementById("report-summary").innerHTML = `
    <div class="stat"><span class="stat-num">${total}</span> мостри общо</div>
    <div class="stat"><span class="stat-num">${inProgress}</span> в процес</div>
    <div class="stat"><span class="stat-num">${completed}</span> завършени</div>
    <div class="stat ${overdue ? "stat-warn" : ""}"><span class="stat-num">${overdue}</span> просрочени</div>`;

  const body = document.getElementById("report-body");
  body.innerHTML = "";
  if (!total) {
    body.innerHTML = `<tr><td colspan="6" class="report-empty">Няма въведени мостри.</td></tr>`;
    return;
  }
  prod.forEach(s => {
    const done = OPERATIONS.filter(op => s.process[op.key]?.done).length;
    const pct = Math.round((done / OPERATIONS.length) * 100);
    const overdueCls = isOverdue(s) ? "cell-overdue" : "";
    const statusBadge = s.completed
      ? `<span class="badge badge-done">Завършена</span>`
      : `<span class="badge badge-progress">В процес</span>`;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${typeBadge(s)} ${escapeHtml(s.clientName) || "—"}</td>
      <td>${escapeHtml(firstLine(s.sampleInfo)) || "—"}</td>
      <td class="${overdueCls}">${s.deadline ? formatDate(s.deadline) : "—"}</td>
      <td>${materialsSummary(s)}</td>
      <td><div class="mini-bar"><span style="width:${pct}%"></span></div>
          <span class="mini-num">${done}/${OPERATIONS.length}</span></td>
      <td>${statusBadge}</td>`;
    tr.style.cursor = "pointer";
    tr.addEventListener("click", () => { currentId = s.id; renderList(); renderForm(); });
    body.appendChild(tr);
  });
}

function isOverdue(s) {
  if (s.completed || !s.deadline) return false;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return new Date(s.deadline) < today;
}

/* ---------- Уведомяване по имейл (отваря имейл програмата) ---------- */
function getNotifyEmails() {
  const cfg = (window.DANKO_CONFIG && window.DANKO_CONFIG.NOTIFY_EMAILS) || [];
  if (cfg.length) return cfg;
  try { return JSON.parse(localStorage.getItem("danko_notify_emails")) || []; } catch { return []; }
}
function editNotifyEmails() {
  const cur = getNotifyEmails().join(", ");
  const v = prompt("Имейли за уведомяване (разделени със запетая):", cur);
  if (v === null) return;
  const list = v.split(/[,\s]+/).map(x => x.trim()).filter(Boolean);
  localStorage.setItem("danko_notify_emails", JSON.stringify(list));
  alert(list.length ? "Запазени получатели:\n" + list.join(", ") : "Списъкът е изчистен.");
}
function notifyOverdue() {
  const overdue = samples.filter(s => s.type !== "claim" && isOverdue(s));
  if (!overdue.length) { alert("Няма просрочени мостри/поръчки. 🎉"); return; }
  const emails = getNotifyEmails();
  if (!emails.length) { alert("Първо задай имейли за уведомяване (бутон „⚙ Имейли“)."); return; }
  const lines = overdue.map(s => {
    const t = s.type === "order" ? "Поръчка" : "Мостра";
    const name = s.clientName || "(без клиент)";
    const desc = firstLine(s.sampleInfo) || "";
    return `• [${t}] ${name}${desc ? " — " + desc : ""} — срок: ${formatDate(s.deadline)}`;
  });
  const subject = `Просрочени мостри/поръчки (${overdue.length}) — Данко Системс`;
  const body = `Здравейте,\n\nСледните позиции са с изтекъл краен срок:\n\n${lines.join("\n")}\n\nМоля, предприемете действия.\n\nДанко Системс`;
  window.location.href = `mailto:${encodeURIComponent(emails.join(","))}` +
    `?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/* ===================== РЕКЛАМАЦИИ ===================== */
const CLAIM_DEMANDS = {
  acceptWithReserve: "приема с резерви", returned: "отказан и върнат",
  personal: "персонално решение", rework: "преработка от производителя",
  refund: "възстановяване на сума", other: "друго",
};

function getByPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setByPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let o = obj;
  keys.forEach(k => { if (typeof o[k] !== "object" || o[k] === null) o[k] = {}; o = o[k]; });
  o[last] = value;
}

function blankClaim(regNo) {
  return {
    type: "claim",
    createdAt: new Date().toISOString(),
    regNo,
    date: "", deadline: "", completedDate: "",
    client: { company: "", person: "", contacts: "", ref: "" },
    orderNo: "", totalQty: "", drawingNo: "", loadingDate: "",
    acceptedBy: "",
    items: [],
    drawings: [],
    claimsClient: { acceptWithReserve: false, returned: false, personal: false, rework: false, refund: false, other: false },
    otherText: "", clientComment: "",
    problem: { what: "", why: "", where: "", when: "", who: "", how: "", extra: "" },
    rootCause: "",
    causes: { man: false, machine: false, material: false, method: false, external: false, transport: false },
    actions: [
      { person: "Стефан", action: "", date: "" },
      { person: "Деян", action: "", date: "" },
      { person: "Таня", action: "", date: "" },
      { person: "Данко", action: "", date: "" },
    ],
    resolution: "", value: "", completed: false,
  };
}

function ensureClaimDefaults(s) {
  const d = blankClaim(s.regNo || 0);
  // плитко сливане на липсващи ключове
  for (const k in d) if (s[k] === undefined) s[k] = d[k];
  s.client = Object.assign({}, d.client, s.client);
  s.claimsClient = Object.assign({}, d.claimsClient, s.claimsClient);
  s.problem = Object.assign({}, d.problem, s.problem);
  s.causes = Object.assign({}, d.causes, s.causes);
  s.items = s.items || [];
  s.actions = s.actions || d.actions;
  s.drawings = s.drawings || [];
}

async function newClaim() {
  const maxNo = samples.filter(s => s.type === "claim")
    .reduce((m, s) => Math.max(m, Number(s.regNo) || 0), 0);
  const draft = blankClaim(maxNo + 1);
  const { data, error } = await sb.from("samples")
    .insert({ data: draft, completed: false }).select().single();
  if (error) { alert("Грешка при създаване: " + error.message); return; }
  const s = rowToSample(data);
  samples.unshift(s);
  currentId = s.id;
  renderList();
  renderForm();
}

function renderClaimForm(s) {
  const form = document.getElementById("claim-form");
  form.hidden = false;
  document.getElementById("claim-regno").textContent = s.regNo || "—";

  form.querySelectorAll("[data-field]").forEach(el => {
    const val = getByPath(s, el.dataset.field);
    if (el.type === "checkbox") el.checked = !!val;
    else el.value = val == null ? "" : val;
  });

  renderClaimItems(s);
  renderClaimActions(s);
  renderDrawings(s);
  setStatus("");
}

function renderClaimItems(s) {
  const tbody = document.getElementById("claim-items-body");
  tbody.innerHTML = "";
  s.items.forEach((it, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><input type="text" value="${escapeAttr(it.articleNo)}" placeholder="Арт. №" /></td>
      <td><input type="text" value="${escapeAttr(it.name)}" placeholder="Наименование" /></td>
      <td><input type="text" value="${escapeAttr(it.description)}" placeholder="Описание на проблема" /></td>
      <td><input type="text" value="${escapeAttr(it.qty)}" placeholder="бр." /></td>
      <td><input type="text" value="${escapeAttr(it.value)}" placeholder="стойност" /></td>
      <td><button type="button" class="remove-row" title="Изтрий">×</button></td>`;
    const [a, n, d, q, v] = tr.querySelectorAll("input");
    a.addEventListener("input", () => { it.articleNo = a.value; touch(s); });
    n.addEventListener("input", () => { it.name = n.value; touch(s); });
    d.addEventListener("input", () => { it.description = d.value; touch(s); });
    q.addEventListener("input", () => { it.qty = q.value; touch(s); });
    v.addEventListener("input", () => { it.value = v.value; touch(s); });
    tr.querySelector(".remove-row").addEventListener("click", () => {
      s.items.splice(i, 1); touch(s); renderClaimItems(s);
    });
    tbody.appendChild(tr);
  });
}

function renderClaimActions(s) {
  const tbody = document.getElementById("claim-actions-body");
  tbody.innerHTML = "";
  s.actions.forEach((ac, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><input type="text" value="${escapeAttr(ac.person)}" placeholder="Име" /></td>
      <td><input type="text" value="${escapeAttr(ac.action)}" placeholder="Предприети действия" /></td>
      <td><input type="date" value="${escapeAttr(ac.date)}" /></td>
      <td><button type="button" class="remove-row" title="Изтрий">×</button></td>`;
    const [p, a, dt] = tr.querySelectorAll("input");
    p.addEventListener("input", () => { ac.person = p.value; touch(s); });
    a.addEventListener("input", () => { ac.action = a.value; touch(s); });
    dt.addEventListener("input", () => { ac.date = dt.value; touch(s); });
    tr.querySelector(".remove-row").addEventListener("click", () => {
      s.actions.splice(i, 1); touch(s); renderClaimActions(s);
    });
    tbody.appendChild(tr);
  });
}

function claimDemandsText(s) {
  const picked = Object.keys(CLAIM_DEMANDS).filter(k => s.claimsClient?.[k]).map(k => CLAIM_DEMANDS[k]);
  return picked.join(", ") || "—";
}

function renderClaimRegister() {
  document.getElementById("welcome").hidden = true;
  document.getElementById("sample-form").hidden = true;
  document.getElementById("claim-form").hidden = true;
  document.getElementById("report").hidden = true;
  document.getElementById("claim-report").hidden = false;
  currentId = null;
  renderList();

  const body = document.getElementById("claim-report-body");
  const claims = samples.filter(s => s.type === "claim").sort((a, b) => (a.regNo || 0) - (b.regNo || 0));
  body.innerHTML = "";
  if (!claims.length) {
    body.innerHTML = `<tr><td colspan="9" class="report-empty">Няма въведени рекламации.</td></tr>`;
    return;
  }
  claims.forEach(s => {
    const subj = (s.items || []).map(it => it.description || it.name).filter(Boolean).join("; ") || "—";
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(String(s.regNo || "—"))}</td>
      <td>${s.date ? formatDate(s.date) : "—"}</td>
      <td>${escapeHtml(s.client?.company) || "—"}</td>
      <td>${escapeHtml(subj)}</td>
      <td>${escapeHtml(claimDemandsText(s))}</td>
      <td>${escapeHtml(s.acceptedBy) || "—"}</td>
      <td>${escapeHtml(firstLine(s.resolution)) || "—"}</td>
      <td>${s.completedDate ? formatDate(s.completedDate) : "—"}</td>
      <td>${escapeHtml(s.value) || "—"}</td>`;
    tr.style.cursor = "pointer";
    tr.addEventListener("click", () => { currentId = s.id; renderList(); renderForm(); });
    body.appendChild(tr);
  });
}

/* ---------- Експорт / Импорт ---------- */
function exportData() {
  const blob = new Blob([JSON.stringify(samples, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `danko-mostri-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    let arr;
    try {
      arr = JSON.parse(reader.result);
      if (!Array.isArray(arr)) throw new Error();
    } catch {
      alert("Файлът не може да бъде прочетен. Очаква се JSON, експортиран от това приложение.");
      return;
    }
    if (!confirm(`Импорт на ${arr.length} мостри в облака? Те ще се ДОБАВЯТ към съществуващите.`)) return;
    const rows = arr.map(s => { delete s.id; return { data: s, completed: !!s.completed }; });
    const { error } = await sb.from("samples").insert(rows);
    if (error) { alert("Грешка при импорт: " + error.message); return; }
    await loadSamples();
    currentId = null;
    renderList();
    renderForm();
  };
  reader.readAsText(file);
}

/* ---------- Качване на чертежи ---------- */
async function handleDrawingFiles(files) {
  const s = getCurrent(); if (!s) return;
  for (const file of files) {
    const path = `${s.id}/${Date.now()}-${safeName(file.name)}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file);
    if (error) { alert("Грешка при качване на „" + file.name + "“: " + error.message); continue; }
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    s.drawings.push({ name: file.name, type: file.type, path, url: data.publicUrl });
    renderDrawings(s);
    touch(s);
  }
}

/* ---------- Realtime (промени на живо) ---------- */
function subscribeRealtime() {
  sb.channel("samples-changes")
    .on("postgres_changes", { event: "*", schema: "public", table: "samples" }, payload => {
      if (payload.eventType === "DELETE") {
        const id = payload.old.id;
        samples = samples.filter(x => x.id !== id);
        if (currentId === id) { currentId = null; renderForm(); }
        renderList();
        return;
      }
      const row = payload.new;
      // Не пипаме мострата, която е отворена в момента (за да не прекъсваме писане).
      if (row.id === currentId) return;
      const incoming = rowToSample(row);
      const idx = samples.findIndex(x => x.id === row.id);
      if (idx === -1) samples.unshift(incoming); else samples[idx] = incoming;
      renderList();
    })
    .subscribe();
}

/* ---------- Помощни ---------- */
function escapeHtml(str = "") {
  return String(str).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(str = "") { return escapeHtml(str); }
function firstLine(str = "") { return String(str).split("\n")[0]; }
function formatDate(iso) { try { return new Date(iso).toLocaleDateString("bg-BG"); } catch { return ""; } }
function safeName(name = "file") {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60) || "file";
}

/* ---------- Вход / изход ---------- */
async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  const btn = document.getElementById("login-submit");
  setLoginError("");
  btn.disabled = true; btn.textContent = "Влизане…";
  let res;
  try {
    res = await sb.auth.signInWithPassword({ email, password });
  } catch (ex) {
    btn.disabled = false; btn.textContent = "Вход";
    setLoginError("Проблем с връзката. Опитай отново.");
    return;
  }
  btn.disabled = false; btn.textContent = "Вход";
  if (res.error) {
    setLoginError(translateAuthError(res.error.message));
  } else if (res.data && res.data.session) {
    await onSignedIn(res.data.session);
  }
}
function setLoginError(txt) { document.getElementById("login-error").textContent = txt; }
function translateAuthError(msg = "") {
  if (/invalid login credentials/i.test(msg)) return "Грешен имейл или парола.";
  if (/email not confirmed/i.test(msg)) return "Имейлът не е потвърден. Свържи се с администратора.";
  return "Грешка при вход: " + msg;
}

function showLogin() {
  document.getElementById("login").hidden = false;
  document.querySelectorAll(".app-chrome").forEach(el => el.hidden = true);
}

/* ---------- 🔑 Смяна на паролата (на ВЛЕЗЛИЯ акаунт) ----------
   Влизаш с акаунта, чиято парола искаш да смениш (напр. danko.order@...),
   натискаш 🔑 до „Изход" и пишеш новата. Сменя се в Supabase Auth
   (sb.auth.updateUser). Забравена парола се оправя само от Supabase →
   Authentication → Users. */
function openPasswordChange() {
  const email = (session && session.user && session.user.email) || "";
  const { wrap, close } = erpDialog(`
    <h3>🔑 Смяна на парола</h3>
    <p class="hint" style="margin:0 0 8px">Сменя паролата на акаунта, с който си влязъл: <b>${escapeHtml(email)}</b>. Най-малко 6 знака.</p>
    <label>Нова парола <input type="password" id="pw-new" autocomplete="new-password" /></label>
    <label>Новата парола още веднъж <input type="password" id="pw-new2" autocomplete="new-password" /></label>
    <div class="erp-dialog-actions"><button class="btn" id="pw-cancel">Отказ</button><button class="btn btn-primary" id="pw-save">💾 Смени паролата</button></div>`);
  wrap.querySelector("#pw-cancel").addEventListener("click", close);
  wrap.querySelector("#pw-save").addEventListener("click", async () => {
    const p1 = wrap.querySelector("#pw-new").value, p2 = wrap.querySelector("#pw-new2").value;
    if (p1.length < 6) { alert("Паролата трябва да е поне 6 знака."); return; }
    if (p1 !== p2) { alert("Двете пароли не съвпадат — напиши ги отново."); return; }
    const btn = wrap.querySelector("#pw-save"); btn.disabled = true; btn.textContent = "Сменям…";
    try {
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) { alert("Грешка при смяната: " + error.message); btn.disabled = false; btn.textContent = "💾 Смени паролата"; return; }
      close();
      alert(`✅ Паролата на ${email} е сменена. От следващия вход важи новата.`);
    } catch (ex) {
      alert("Проблем с връзката — опитай пак.");
      btn.disabled = false; btn.textContent = "💾 Смени паролата";
    }
  });
}

async function onSignedIn(s) {
  if (appStarted) return;
  appStarted = true;
  session = s;
  document.getElementById("login").hidden = true;
  document.getElementById("config-error").hidden = true;
  // 📷 QR СКАН-РЕЖИМ (от етикет на палет): #scan=<id> отваря САМО скан-екрана,
  // без главния интерфейс — телефоните в цеха влизат с общия акаунт и остават
  // влезли. Преди показването на .app-chrome, за да не светне нищо отдолу.
  // ID-то може да е и число, и UUID — не само цифри (хвана ни на живо).
  const qrHash = (location.hash.match(/#scan=([A-Za-z0-9-]+)/) || [])[1];
  if (qrHash && typeof qrScanOpen === "function") {
    qrScanOpen(qrHash);
    return;
  }
  document.querySelectorAll(".app-chrome").forEach(el => el.hidden = false);
  document.getElementById("user-email").textContent = s.user?.email || "";
  await loadAccess(s.user?.email || "");
  showLoginGreeting();

  // Цехов акаунт: директно в цеха, без основния екран (мостри/контакти/рекламации).
  if (!MY_ACCESS.isAdmin) {
    applyAccess();
    return;
  }

  await loadSamples();
  await offerLocalImport();
  subscribeRealtime();
  renderList();
  renderForm();
  applyAccess();
  // Напомнянето за срок зависи от текущата дата — опресняваме периодично, за да
  // светне „утре е срокът" и когато приложението е оставено отворено през нощта.
  if (!window._dueReminderTimer) window._dueReminderTimer = setInterval(() => { try { renderDueReminder(); } catch (e) {} }, 15 * 60 * 1000);
  if (typeof ensureMessagesBadge === "function") ensureMessagesBadge();
  // Директен линк към цех: ?cex=Лазери → отваря направо този цех
  try {
    const cex = new URLSearchParams(location.search).get("cex");
    if (cex && typeof openWorkshopDirect === "function") openWorkshopDirect(cex);
  } catch (e) {}
}

function onSignedOut() {
  appStarted = false;
  session = null;
  samples = [];
  currentId = null;
  MY_ACCESS = { isAdmin: true };
  // Скан-екранът (QR) е плътен слой върху всичко — без това логин формата
  // остава скрита под него и телефонът изглежда „забит".
  const qs = document.getElementById("qr-scan"); if (qs) qs.remove();
  const tm = document.getElementById("tasks-modal"); if (tm) tm.hidden = true;
  const cm = document.getElementById("contacts-modal"); if (cm) cm.hidden = true;
  const layout = document.querySelector(".layout"); if (layout) layout.style.display = "";
  showLogin();
}

async function offerLocalImport() {
  let local = [];
  try { local = JSON.parse(localStorage.getItem("danko_samples_v1")) || []; } catch {}
  if (local.length && samples.length === 0) {
    if (confirm(`Открити са ${local.length} мостри, запазени само на този компютър (от по-старата версия). Да ги кача ли в облака, за да са споделени?`)) {
      const rows = local.map(s => { delete s.id; return { data: s, completed: !!s.completed }; });
      const { error } = await sb.from("samples").insert(rows);
      if (error) { alert("Грешка при качване на локалните данни: " + error.message); return; }
      localStorage.removeItem("danko_samples_v1");
      await loadSamples();
    }
  }
}

/* ---------- Инициализация ---------- */
function wireHandlers() {
  document.getElementById("login-form").addEventListener("submit", handleLogin);
  document.getElementById("btn-logout").addEventListener("click", () => sb.auth.signOut());
  const pwBtn = document.getElementById("btn-passwd");
  if (pwBtn) pwBtn.addEventListener("click", () => { try { openPasswordChange(); } catch (e) { alert("Грешка: " + (e.message || e)); } });

  document.getElementById("btn-new").addEventListener("click", () => {
    document.body.classList.remove("samples-hidden");   // списъкът е изгледът на Мострите
    openTypeMenu("sample");
  });
  // Лентата с мострите е СКРИТА по подразбиране (Данко, 26.09). „🧪 Мостри"
  // я показва (списъкът е нейният изглед), ✕ в самата лента я скрива пак.
  document.body.classList.add("samples-hidden");
  const sbHide = document.getElementById("sb-hide");
  if (sbHide) sbHide.addEventListener("click", () => document.body.classList.add("samples-hidden"));
  // „Нестандартни поръчки" вече живеят в ЕРП → Заявки от клиенти (бързите изделия);
  // старият бутон е махнат, старите записи се виждат при филтър „Всички".
  const oldOrderBtn = document.getElementById("btn-new-order");
  if (oldOrderBtn) oldOrderBtn.addEventListener("click", () => openTypeMenu("order"));
  document.getElementById("btn-report-close").addEventListener("click", () => {
    document.getElementById("report").hidden = true; renderForm();
  });
  document.getElementById("btn-report-print").addEventListener("click", () => window.print());
  document.getElementById("btn-notify-overdue").addEventListener("click", notifyOverdue);
  document.getElementById("btn-notify-emails").addEventListener("click", editNotifyEmails);
  document.getElementById("search").addEventListener("input", uiDebounce(renderList, 200));
  document.getElementById("type-filter").addEventListener("change", renderList);
  document.getElementById("btn-print").addEventListener("click", () => window.print());
  document.getElementById("btn-delete").addEventListener("click", deleteSample);

  bindSimpleField("clientName", (s, v) => s.clientName = v);
  bindSimpleField("clientInfo", (s, v) => s.clientInfo = v);
  bindSimpleField("sampleInfo", (s, v) => s.sampleInfo = v);
  bindSimpleField("deadline", (s, v) => s.deadline = v);
  bindSimpleField("packaging", (s, v) => s.packaging = v);
  bindSimpleField("shippingMethod", (s, v) => s.shippingMethod = v);
  bindSimpleField("shippingAddress", (s, v) => s.shippingAddress = v);
  bindSimpleField("analysis", (s, v) => s.analysis = v);
  document.getElementById("completed").addEventListener("change", () => {
    const s = getCurrent(); if (!s) return;
    s.completed = document.getElementById("completed").checked;
    touch(s); renderList();
  });
  document.getElementById("btn-add-material").addEventListener("click", () => {
    const s = getCurrent(); if (!s) return;
    s.materials.push({ name: "", qty: "", status: "not-ordered", note: "" });
    touch(s); renderMaterials(s);
  });
  document.getElementById("drawings-file").addEventListener("change", e => {
    handleDrawingFiles([...e.target.files]);
    e.target.value = "";
  });
  document.getElementById("analysis-file").addEventListener("change", e => {
    handleAnalysisFiles([...e.target.files]);
    e.target.value = "";
  });

  /* --- Рекламации --- */
  document.getElementById("btn-new-claim").addEventListener("click", () => openTypeMenu("claim"));
  document.getElementById("btn-claim-report").addEventListener("click", renderClaimRegister);
  document.getElementById("btn-claim-report-close").addEventListener("click", () => {
    document.getElementById("claim-report").hidden = true; renderForm();
  });
  document.getElementById("btn-claim-report-print").addEventListener("click", () => window.print());
  document.getElementById("btn-claim-print").addEventListener("click", () => window.print());
  document.getElementById("btn-claim-delete").addEventListener("click", deleteSample);
  document.getElementById("btn-add-claim-item").addEventListener("click", () => {
    const s = getCurrent(); if (!s) return;
    s.items.push({ articleNo: "", name: "", description: "", qty: "", value: "" });
    touch(s); renderClaimItems(s);
  });
  document.getElementById("btn-add-claim-action").addEventListener("click", () => {
    const s = getCurrent(); if (!s) return;
    s.actions.push({ person: "", action: "", date: "" });
    touch(s); renderClaimActions(s);
  });
  document.getElementById("claim-drawings-file").addEventListener("change", e => {
    handleDrawingFiles([...e.target.files]);
    e.target.value = "";
  });
  // Едно слушане за всички полета на бланката (data-field).
  const claimFieldHandler = e => {
    const el = e.target.closest("[data-field]");
    if (!el) return;
    const s = getCurrent(); if (!s) return;
    const val = el.type === "checkbox" ? el.checked : el.value;
    setByPath(s, el.dataset.field, val);
    touch(s);
    if (el.dataset.field === "completed") renderList();
  };
  document.getElementById("claim-form").addEventListener("input", claimFieldHandler);
  document.getElementById("claim-form").addEventListener("change", claimFieldHandler);
}

async function init() {
  wireHandlers();

  const cfg = window.DANKO_CONFIG || {};
  const notSet = v => !v || /ПОПЪЛНИ/.test(v);
  if (notSet(cfg.SUPABASE_URL) || notSet(cfg.SUPABASE_ANON_KEY)) {
    document.getElementById("config-error").hidden = false;
    return;
  }
  if (!window.supabase) {
    document.getElementById("config-error").hidden = false;
    document.querySelector("#config-error p").textContent =
      "Библиотеката Supabase не се зареди. Провери връзката с интернет и опресни страницата.";
    return;
  }

  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  const { data: { session: s } } = await sb.auth.getSession();
  if (s) await onSignedIn(s); else showLogin();

  // Само за изход. Входът се обработва директно в handleLogin/init,
  // за да се избегне известно "заключване" при тежки заявки в това събитие.
  sb.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT" && appStarted) onSignedOut();
  });
}

document.addEventListener("DOMContentLoaded", init);

/* ---------- Защита от случайно излизане от Системата ----------
   1) Backspace ИЗВЪН поле за писане в някои браузъри/тъчпади прави "назад".
   2) Страничният бутон на мишката / плъзгане наляво по тъчпада също.
   Системата е една страница, затова "назад" я затваряше цялата (заедно с
   отворените прозорци). Слагаме капан в историята: оставаме на място. */
(function () {
  const isTyping = el => {
    if (!el) return false;
    const t = (el.tagName || "").toLowerCase();
    return t === "input" || t === "textarea" || t === "select" || el.isContentEditable;
  };
  document.addEventListener("keydown", e => {
    if (e.key === "Backspace" && !isTyping(e.target)) e.preventDefault();
  });
  try {
    history.pushState({ ds: 1 }, "", location.href);
    window.addEventListener("popstate", () => {
      // Връщаме се веднага на място — "назад" вече не затваря Системата.
      history.pushState({ ds: 1 }, "", location.href);
    });
  } catch (e) { /* стар браузър без History API — оставяме както е */ }
})();
