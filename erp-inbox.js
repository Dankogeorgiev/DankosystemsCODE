/* Данко Системс — ЕРП „📬 Поща" (версия 1240).
   Една входна точка за документите, които идват отвън:
     • кутия „Фактури" (таблица invoice_inbox) — фактури от доставчици;
     • кутия „Заявки"  (таблица orders_inbox)  — заявки от клиенти (писмата от
       danko.orders + файлове, пуснати на ръка тук).
   Тук файловете САМО влизат и се разчитат — нищо не се записва в Покупки,
   склада или Заявките, докато човек не натисне „Обработи на ръка" или Данко
   не каже на Claude в чата „осчетоводи фактурите" / „обработи заявките".

   ОГЛЕДАЛА (пипаш едното — пипаш и другото, supabase/functions/mcp/index.ts):
     pinQuickCheck = piQuickCheck   (кога редът е „нова" и кога „за преглед")
     pinOrderNotes = piOrderNotes   (какво липсва на една заявка)
     PIN_ORD_ST    = PI_ORD_ST      (статусите на orders_inbox с думите на таба) */

const PIN = { box: "invoices", filter: "wait", inv: null, ord: null, busy: false };

const PIN_ST = {
  "нова":         ["🆕 нова", "background:#dbeafe;color:#1e40af"],
  "за преглед":   ["🟡 за преглед", "background:#fef3c7;color:#92400e"],
  "в чернова":    ["✍ в чернова (чака в чата)", "background:#ede9fe;color:#5b21b6"],
  "осчетоводена": ["✅ осчетоводена", "background:#dcfce7;color:#166534"],
  "одобрена":     ["✅ одобрена", "background:#dcfce7;color:#166534"],
  "отказана":     ["✕ отказана", "background:#fee2e2;color:#991b1b"],
  "дубликат":     ["⧉ дубликат", "background:#e2e8f0;color:#475569"],
  "грешка":       ["⚠ грешка", "background:#fee2e2;color:#991b1b"],
};
const PIN_ORD_ST = { "за_преглед": "нова", "одобрена": "одобрена", "отказана": "отказана", "не_е_заявка": "отказана", "грешка": "грешка" };
const PIN_PARSEABLE = /^(application\/pdf|image\/(png|jpe?g|webp|gif))$/i;

function pinWho() { return (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || ""; }
function pinMoney(n) { return (Number(n) || 0).toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function pinIsUs(s) { return /данко\s*системс|danko\s*systems/i.test(String(s || "")) || /115789385/.test(String(s || "")); }
function pinNum(v) { return typeof erpToNum === "function" ? erpToNum(v) : (Number(v) || 0); }
function pinIsCredit(p) { return /кредит|credit/i.test(String((p && p.doc_kind) || "")); }
function pinEq(s) { return String(s || "").replace(/\s+/g, "").replace(/^0+/, "").toLowerCase(); }   // = erpPuEq

function pinRawLineTotal(l) {
  if (l && l.total != null && l.total !== "") return Number(l.total) || 0;
  const per = pinNum(l && l.price_per) > 0 ? pinNum(l.price_per) : 1;
  const q = pinNum(l && l.quantity_kg) > 0 ? pinNum(l.quantity_kg) : (l && l.quantity != null ? pinNum(l.quantity) : 1);
  return q * pinNum(l && l.unit_price) / per;
}
/* Вид на валутата по документа (= piCurKind в чата и erpPuAICurKind + „bgnAsk“
   в erp-ai-purchases.js): лева на документ от 2026 нататък → „bgnAsk“. */
function pinCurKind(cur, docDate) {
  const c = String(cur || "").trim();
  if (!c) return "empty";
  if (/eur|евро|€/i.test(c)) return "eur";
  if (/bgn|лв|лев|\blv\b|leva/i.test(c)) {
    const d = /^\d{4}-\d{2}-\d{2}/.test(String(docDate || "")) ? String(docDate) : new Date().toISOString().slice(0, 10);
    return d >= "2026-01-01" ? "bgnAsk" : "bgn";
  }
  return "foreign";
}
/* Бърза проверка при влизане → „нова" или „за преглед" + бележки (= piQuickCheck). */
function pinQuickCheck(parsed) {
  const p = parsed || {};
  const notes = [];
  const lines = Array.isArray(p.lines) ? p.lines : [];
  const kind = String(p.doc_kind || "").toLowerCase();
  if (kind && !/фактура|invoice|кредит|credit|дебит|debit/.test(kind)) notes.push(`документът изглежда е „${p.doc_kind}“, не фактура`);
  if (!String(p.client_name || "").trim() || pinIsUs(p.client_name)) notes.push("доставчикът не е разчетен");
  if (!String(p.order_no || "").trim()) notes.push("няма № на документа");
  if (!String(p.order_date || "").trim()) notes.push("няма дата");
  if (!lines.length) notes.push("не са разчетени редове");
  if (p.net_total == null) notes.push("няма разчетена сума без ДДС");
  else if (lines.length) {
    const sum = Math.round(lines.reduce((s, l) => s + pinRawLineTotal(l), 0) * 100) / 100;
    if (Math.abs(Math.abs(sum) - Math.abs(Number(p.net_total))) > 0.02) notes.push(`сборът на редовете (${pinMoney(sum)}) ≠ сумата без ДДС по документа (${pinMoney(Number(p.net_total))})`);
  }
  if (p.net_total != null && p.vat_total != null && p.grand_total != null
    && Math.abs(Number(p.net_total) + Number(p.vat_total) - Number(p.grand_total)) > 0.02) notes.push("сума без ДДС + ДДС ≠ общо");
  const cur = String(p.currency || "").trim();
  const ck = pinCurKind(cur, p.order_date);
  if (ck === "bgnAsk") notes.push(`разчетено е „${cur}“ — от 2026 фактурите са в евро, приема се евро; провери сумите`);
  else if (ck === "bgn" || ck === "foreign") notes.push(`валута ${cur} — осчетоводява се само в EUR`);
  return { status: notes.length ? "за преглед" : "нова", notes };
}
/* Какво липсва на една заявка (= piOrderNotes). */
function pinOrderNotes(parsed) {
  const p = parsed || {}; const lines = Array.isArray(p.lines) ? p.lines : [];
  const out = [];
  if (!String(p.client_name || "").trim() || pinIsUs(p.client_name)) out.push("клиентът не е разчетен");
  if (!lines.length) out.push("не са разчетени редове");
  const noQty = lines.filter(l => !(pinNum(l.quantity) > 0)).length, noPrice = lines.filter(l => l.unit_price == null || l.unit_price === "").length;
  if (noQty) out.push(`липсват бройки на ${noQty} ${noQty === 1 ? "ред" : "реда"}`);
  if (noPrice) out.push(`без цена: ${noPrice} ${noPrice === 1 ? "ред" : "реда"}`);
  if (!p.due_date) out.push("няма срок за доставка");
  return out;
}
/* Статусът на реда с думите на таба (заявките пазят старите си статуси в базата). */
function pinStatus(r, box) {
  if (box === "invoices") return r.status || "нова";
  const s = PIN_ORD_ST[r.status] || r.status || "нова";
  return s === "нова" && pinOrderNotes(r.parsed).length ? "за преглед" : s;
}
function pinNotes(r, box) {
  if (box === "invoices") return String(r.notes || "").split(" · ").filter(Boolean);
  return [...(pinStatus(r, box) === "за преглед" || r.status === "за_преглед" ? pinOrderNotes(r.parsed) : []), ...(r.notes ? [String(r.notes)] : [])];
}
function pinWaiting(r, box) { const s = pinStatus(r, box); return s === "нова" || s === "за преглед"; }
function pinFrom(r) {
  if (r.source === "upload") return "качен от " + (String(r.uploaded_by || "").split("@")[0] || "офиса");
  if (r.source === "chat") return "от чата (Claude)";
  return r.from_name || r.from_email || "имейл";
}
function pinSummary(r, box) {
  const p = r.parsed || {}; const n = (p.lines || []).length;
  const who = pinIsUs(p.client_name) ? "" : String(p.client_name || "");
  if (box === "invoices") {
    const tot = p.grand_total != null ? pinMoney(p.grand_total) + " " + (p.currency && !/eur|евро|€/i.test(p.currency) ? p.currency : "€") + " с ДДС" : "";
    return [who || "— доставчик?", (pinIsCredit(p) ? "КИ № " : "№ ") + (p.order_no || "?"), p.order_date ? erpDMY(String(p.order_date)) : "", tot, n ? n + (n === 1 ? " ред" : " реда") : ""].filter(Boolean).join(" · ");
  }
  return [who || (r.subject ? "„" + r.subject + "“" : "— клиент?"), p.order_no ? "№ " + p.order_no : "", n ? n + (n === 1 ? " ред" : " реда") : "", p.due_date ? "срок " + erpDMY(String(p.due_date)) : ""].filter(Boolean).join(" · ");
}

/* ---------- Данни ---------- */
async function pinLoad() {
  const a = await sb.from("invoice_inbox").select("*").order("received_at", { ascending: false }).limit(300);
  if (a.error) throw a.error;
  PIN.inv = a.data || [];
  const b = await sb.from("orders_inbox").select("*").order("received_at", { ascending: false }).limit(300);
  PIN.ord = b.error ? [] : (b.data || []);
  PIN.ordError = b.error ? (b.error.message || String(b.error)) : "";
}
/* Броячът върху бутона на таба: чакащите в двете кутии. */
async function pinBadge() {
  const btn = document.querySelector('.erp-tab[data-tab="inbox"]');
  if (!btn || typeof sb === "undefined" || !sb) return;
  let n = 0;
  try { const r = await sb.from("invoice_inbox").select("id", { count: "exact", head: true }).in("status", ["нова", "за преглед"]); n += Number(r.count) || 0; } catch (e) {}
  try { const r = await sb.from("orders_inbox").select("id", { count: "exact", head: true }).eq("status", "за_преглед"); n += Number(r.count) || 0; } catch (e) {}
  btn.textContent = n ? `📬 Поща (${n})` : "📬 Поща";
}
async function pinParse(url, mediaType, docType, onRetry) {
  const cfg = window.DANKO_CONFIG || {};
  let token = cfg.SUPABASE_ANON_KEY;
  try { const { data } = await sb.auth.getSession(); if (data && data.session && data.session.access_token) token = data.session.access_token; } catch (e) {}
  for (let attempt = 1; attempt <= 3; attempt++) {
    let err = "", j = {};
    try {
      const res = await fetch(cfg.SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/parse-document", {
        method: "POST", headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
        body: JSON.stringify({ file_url: url, media_type: mediaType, doc_type: docType }),
      });
      j = await res.json().catch(() => ({}));
      err = (!res.ok || j.error) ? String(j.error || ("HTTP " + res.status)) : "";
    } catch (e) { err = String((e && e.message) || e); }
    if (!err) return { parsed: j.parsed || {} };
    if (attempt < 3 && /overloaded|529|rate.?limit|too many|timeout|failed to fetch/i.test(err)) {
      if (onRetry) onRetry(attempt + 1);
      await new Promise(r => setTimeout(r, attempt * 5000));
      continue;
    }
    return { error: err };
  }
  return { error: "разчитането не мина" };
}
async function pinStore(file, dir) {
  const path = `${dir}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safeName(file.name)}`;
  const up = await sb.storage.from(BUCKET).upload(path, file);
  if (up.error) throw new Error("Качване: " + up.error.message);
  const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(path);
  return { name: file.name, type: file.type || "", path, url: pub.publicUrl, size: file.size };
}
/* Същата фактура вече е в Покупки или в кутията? → текст за бележката. */
function pinFindDup(parsed, exceptId) {
  const p = parsed || {};
  const no = String(p.order_no || "").trim(), sup = String(p.client_name || "").trim();
  if (!no || !sup) return "";
  const credit = pinIsCredit(p);
  const inPu = ((typeof erpPurchases !== "undefined" && erpPurchases) || []).find(x => (x.docType === "credit") === credit && pinEq(x.invoiceNo) === pinEq(no) && pinEq(x.supplierName) === pinEq(sup));
  if (inPu) return `вече е въведена в Покупки${inPu.date ? " на " + erpDMY(inPu.date) : ""}`;
  const inBox = (PIN.inv || []).find(r => r.id !== exceptId && !["отказана", "грешка"].includes(r.status) && r.parsed && pinIsCredit(r.parsed) === credit
    && pinEq(r.parsed.order_no) === pinEq(no) && pinEq(r.parsed.client_name) === pinEq(sup));
  if (inBox) return `вече е в кутията (${erpDMY(String(inBox.received_at || "").slice(0, 10))})`;
  return "";
}
/* Един файл с фактура → ред в invoice_inbox. */
async function pinAddInvoice(file, say) {
  say(`Качвам „${file.name}“…`);
  const f = await pinStore(file, "invoices-inbox");
  let parsed = null, status = "грешка", notes = [];
  if (!PIN_PARSEABLE.test(file.type || "")) notes.push("файлът не е PDF или снимка — не се разчита автоматично; обработи го на ръка");
  else {
    say(`Claude разчита „${file.name}“…`);
    const pr = await pinParse(f.url, file.type, "фактура_доставчик", n => say(`Claude е претоварен — опитвам пак (${n}/3)…`));
    if (pr.error) notes.push("разчитането не мина: " + String(pr.error).slice(0, 160));
    else {
      parsed = pr.parsed;
      const qc = pinQuickCheck(parsed);
      status = qc.status; notes = qc.notes;
      const dup = pinFindDup(parsed, null);
      if (dup) { status = "дубликат"; notes = [dup]; }
    }
  }
  const row = { source: "upload", uploaded_by: pinWho(), files: [f], parsed, status, notes: notes.join(" · ") || null, subject: file.name };
  const { data, error } = await sb.from("invoice_inbox").insert(row).select("*").single();
  if (error) throw new Error("Редът не се записа: " + error.message);
  (PIN.inv = PIN.inv || []).unshift(data);
  return data;
}
/* Няколко файла заедно = ЕДНА заявка (PDF + чертежи) → един ред в orders_inbox. */
async function pinAddOrder(files, say) {
  const stored = [];
  for (const file of files) { say(`Качвам „${file.name}“…`); stored.push(await pinStore(file, "inbox/upload")); }
  const main = files.findIndex(f => PIN_PARSEABLE.test(f.type || ""));
  let parsed = null, status = "за_преглед", notes = "";
  if (main < 0) notes = "няма PDF или снимка за разчитане (Excel/Word се въвеждат на ръка)";
  else {
    say(`Claude разчита „${files[main].name}“…`);
    const pr = await pinParse(stored[main].url, files[main].type, "заявка", n => say(`Claude е претоварен — опитвам пак (${n}/3)…`));
    if (pr.error) { status = "грешка"; notes = "разчитането не мина: " + String(pr.error).slice(0, 160); }
    else parsed = pr.parsed;
  }
  const row = {
    gmail_message_id: "upload-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8), received_at: new Date().toISOString(),
    from_name: pinWho(), subject: files.map(f => f.name).join(", ").slice(0, 200), is_order: true, parsed, files: stored, status, notes: notes || null,
    source: "upload", uploaded_by: pinWho(),
  };
  const { data, error } = await sb.from("orders_inbox").insert(row).select("*").single();
  if (error) throw new Error("Редът не се записа: " + error.message + " (пуснат ли е invoice-inbox-setup.sql?)");
  (PIN.ord = PIN.ord || []).unshift(data);
  return data;
}
async function pinHandleFiles(fileList) {
  const files = Array.from(fileList || []).filter(f => f && f.size > 0);
  if (!files.length || PIN.busy) return;
  const big = files.find(f => f.size > 20 * 1024 * 1024);
  if (big) { alert(`„${big.name}“ е над 20 MB — намали го и опитай пак.`); return; }
  PIN.busy = true;
  const st = document.getElementById("pin-status");
  const say = t => { if (st) st.textContent = "⏳ " + t; };
  const done = [], failed = [];
  try {
    if (PIN.box === "invoices") {
      try { if (typeof erpLoadPurchases === "function") await erpLoadPurchases(); } catch (e) {}
      for (const f of files) {
        try { done.push(await pinAddInvoice(f, say)); } catch (e) { failed.push(`${f.name}: ${(e && e.message) || e}`); }
      }
    } else {
      try { done.push(await pinAddOrder(files, say)); } catch (e) { failed.push(String((e && e.message) || e)); }
    }
  } finally { PIN.busy = false; }
  PIN.filter = "wait";
  PIN.flash = failed.length
    ? "⚠ " + failed.join(" | ")
    : (PIN.box === "invoices"
      ? `✓ Влязоха ${done.length} ${done.length === 1 ? "файл" : "файла"}` + (done.some(r => r.status === "дубликат") ? ` (${done.filter(r => r.status === "дубликат").length} са дубликати — виж „Дубликати“)` : "") + (done.some(r => r.status === "грешка") ? " — има неразчетени (виж „Грешки“)" : "")
      : "✓ Заявката влезе в кутията.");
  pinDraw();
  pinBadge();
}

/* ---------- Екранът ---------- */
async function erpRenderInbox() {
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Зареждане на пощата…</p>`;
  try { await pinLoad(); }
  catch (e) {
    v.innerHTML = `<div class="erp-error"><h3>📬 „Поща“ още не е настроена</h3><p>${escapeHtml((e && e.message) || String(e))}</p>
      <p class="hint">Пусни файла <code>invoice-inbox-setup.sql</code> в Supabase (SQL Editor) — той прави таблицата за входящите фактури. После презареди страницата.</p></div>`;
    return;
  }
  pinDraw();
  pinBadge();
}
function pinRows() {
  const box = PIN.box, all = (box === "invoices" ? PIN.inv : PIN.ord) || [];
  const f = PIN.filter;
  return all.filter(r => {
    const s = pinStatus(r, box);
    if (f === "wait") return s === "нова" || s === "за преглед";
    if (f === "done") return s === "осчетоводена" || s === "одобрена";
    if (f === "all") return true;
    return s === f;
  });
}
function pinChip(s) { const c = PIN_ST[s] || [s, "background:#e2e8f0"]; return `<span class="erp-co-status" style="${c[1]};white-space:nowrap">${c[0]}</span>`; }
function pinFilesHtml(r) {
  return (r.files || []).map(f => f.url
    ? `<a class="erp-tag" style="background:#f1f5f9;color:#0f172a" href="${escapeAttr(f.url)}" target="_blank" rel="noopener">📎 ${escapeHtml(String(f.name || "файл").slice(0, 40))}</a>`
    : `<span class="erp-tag" style="background:#fee2e2;color:#991b1b">⚠ ${escapeHtml(f.name || "файл")}</span>`).join(" ") || `<span class="erp-muted">—</span>`;
}
function pinDraw() {
  const v = erpView();
  const box = PIN.box, isInv = box === "invoices";
  const all = (isInv ? PIN.inv : PIN.ord) || [];
  const cnt = fn => all.filter(r => fn(pinStatus(r, box))).length;
  const wInv = (PIN.inv || []).filter(r => pinWaiting(r, "invoices")).length, wOrd = (PIN.ord || []).filter(r => pinWaiting(r, "orders")).length;
  const rows = pinRows();
  const sub = (k, l, n) => `<button class="btn ${box === k ? "btn-primary" : ""}" data-pinbox="${k}">${l}${n ? ` (${n})` : ""}</button>`;
  const fl = (k, l) => `<button class="btn btn-small ${PIN.filter === k ? "btn-primary" : ""}" data-pinf="${k}">${l}</button>`;
  const doneWord = isInv ? "Осчетоводени" : "Одобрени";
  v.innerHTML = `
    <div class="erp-toolbar">
      ${sub("invoices", "🧾 Фактури", wInv)} ${sub("orders", "📥 Заявки", wOrd)}
      <span class="spacer"></span>
      <button class="btn btn-small" id="pin-refresh" title="Зарежда наново (и новите писма със заявки)">🔄 Опресни</button>
    </div>
    <div id="pin-drop" style="border:2px dashed #94a3b8;border-radius:12px;padding:14px 16px;margin:8px 0;background:#f8fafc;text-align:center">
      <b>${isInv ? "Пусни тук фактури от доставчици" : "Пусни тук заявка от клиент"}</b> (PDF или снимка) или
      <button class="btn btn-primary" id="pin-pick">📎 Качи</button>
      <input type="file" id="pin-file" multiple accept="application/pdf,image/*${isInv ? "" : ",.xlsx,.xls,.doc,.docx"}" style="display:none" />
      <div class="hint" style="margin-top:6px">${isInv
        ? "Може няколко наведнъж — всеки файл е отделна фактура. Тук само се разчитат; в Покупки влизат чак след „Обработи на ръка“ или „осчетоводи фактурите“ в чата с Claude."
        : "Няколко файла, пуснати ЗАЕДНО, са една заявка (поръчката + чертежите). Заявка се създава чак след „Обработи на ръка“ или „обработи заявките“ в чата с Claude."}</div>
      <div id="pin-status" style="margin-top:6px;font-weight:600">${escapeHtml(PIN.flash || "")}</div>
    </div>
    <div class="erp-toolbar" style="flex-wrap:wrap;gap:6px">
      ${fl("wait", `⏳ Чакащи (${cnt(s => s === "нова" || s === "за преглед")})`)}
      ${isInv ? fl("в чернова", `✍ В чернова (${cnt(s => s === "в чернова")})`) : ""}
      ${fl("done", `✅ ${doneWord} (${cnt(s => s === "осчетоводена" || s === "одобрена")})`)}
      ${fl("отказана", `✕ Отказани (${cnt(s => s === "отказана")})`)}
      ${isInv ? fl("дубликат", `⧉ Дубликати (${cnt(s => s === "дубликат")})`) : ""}
      ${fl("грешка", `⚠ Грешки (${cnt(s => s === "грешка")})`)}
      ${fl("all", "Всички")}
    </div>
    ${!isInv && PIN.ordError ? `<p class="erp-warn">Кутията „Заявки“ не се зареди: ${escapeHtml(PIN.ordError)}</p>` : ""}
    <table class="report-table erp-table">
      <thead><tr><th>Получено</th><th>От</th><th>Файлове</th><th>Разчетено</th><th>Предупреждения</th><th>Статус</th><th></th></tr></thead>
      <tbody>
        ${rows.map(r => {
          const s = pinStatus(r, box), notes = pinNotes(r, box);
          const canAct = s === "нова" || s === "за преглед" || s === "грешка" || s === "дубликат" || s === "в чернова";
          return `<tr data-pin="${r.id}">
            <td data-label="Получено">${r.received_at ? erpDMY(String(r.received_at).slice(0, 10)) + " " + new Date(r.received_at).toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit" }) : "—"}</td>
            <td data-label="От">${escapeHtml(pinFrom(r))}${r.source === "email" || (!r.source && r.from_email) ? `<div class="t-code">${escapeHtml(r.from_email || "")}</div>` : ""}</td>
            <td data-label="Файлове">${pinFilesHtml(r)}</td>
            <td data-label="Разчетено">${escapeHtml(pinSummary(r, box))}</td>
            <td data-label="Предупреждения" style="max-width:280px;color:#92400e">${notes.length ? escapeHtml(notes.join(" · ").slice(0, 220)) : `<span class="erp-muted">—</span>`}</td>
            <td data-label="Статус">${pinChip(s)}</td>
            <td class="erp-row-actions" data-label="">
              <button class="btn btn-small" data-pinopen="${r.id}">Отвори</button>
              ${canAct ? `<button class="btn btn-small btn-primary" data-pinman="${r.id}">Обработи на ръка</button>
              <button class="btn btn-small btn-danger" data-pinrej="${r.id}">Отхвърли</button>` : ""}
            </td>
          </tr>`;
        }).join("") || `<tr><td colspan="7" class="report-empty">${PIN.filter === "wait" ? "Няма чакащи — кутията е чиста. ✅" : "Няма редове в този статус."}</td></tr>`}
      </tbody>
    </table>`;
  PIN.flash = "";
  v.querySelectorAll("[data-pinbox]").forEach(b => b.addEventListener("click", () => { PIN.box = b.dataset.pinbox; PIN.filter = "wait"; pinDraw(); }));
  v.querySelectorAll("[data-pinf]").forEach(b => b.addEventListener("click", () => { PIN.filter = b.dataset.pinf; pinDraw(); }));
  v.querySelector("#pin-refresh").addEventListener("click", async () => {
    if (PIN.box === "orders" && typeof inboxPollNow === "function") { const st = v.querySelector("#pin-status"); if (st) st.textContent = "⏳ проверявам пощата за заявки…"; try { await inboxPollNow(); } catch (e) {} }
    erpRenderInbox();
  });
  const drop = v.querySelector("#pin-drop"), inp = v.querySelector("#pin-file");
  v.querySelector("#pin-pick").addEventListener("click", () => inp.click());
  inp.addEventListener("change", () => { const fs = Array.from(inp.files || []); inp.value = ""; pinHandleFiles(fs); });
  ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.style.background = "#dbeafe"; drop.style.borderColor = "#2563eb"; }));
  ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.style.background = "#f8fafc"; drop.style.borderColor = "#94a3b8"; }));
  drop.addEventListener("drop", e => { if (e.dataTransfer && e.dataTransfer.files) pinHandleFiles(e.dataTransfer.files); });
  const find = id => ((PIN.box === "invoices" ? PIN.inv : PIN.ord) || []).find(x => String(x.id) === String(id));
  v.querySelectorAll("[data-pinopen]").forEach(b => b.addEventListener("click", () => { const r = find(b.dataset.pinopen); if (r) pinDetail(r); }));
  v.querySelectorAll("[data-pinman]").forEach(b => b.addEventListener("click", () => { const r = find(b.dataset.pinman); if (r) pinManual(r); }));
  v.querySelectorAll("[data-pinrej]").forEach(b => b.addEventListener("click", () => { const r = find(b.dataset.pinrej); if (r) pinReject(r); }));
}

/* „Отвори": файлът и разчетеното едно до друго — В ЕКРАНА, с „← Назад". */
function pinDetail(r) {
  const v = erpView();
  const box = PIN.box, isInv = box === "invoices";
  const p = r.parsed || {}, lines = p.lines || [];
  const s = pinStatus(r, box), notes = pinNotes(r, box);
  const f0 = (r.files || []).find(f => f.url && /pdf|image/i.test(f.type || "")) || (r.files || []).find(f => f.url);
  const preview = !f0 ? `<p class="erp-muted">няма файл</p>`
    : /image/i.test(f0.type || "") ? `<img src="${escapeAttr(f0.url)}" alt="" style="max-width:100%;border:1px solid #e2e8f0;border-radius:8px" />`
    : /pdf/i.test(f0.type || "") ? `<iframe src="${escapeAttr(f0.url)}" title="файл" style="width:100%;height:70vh;border:1px solid #e2e8f0;border-radius:8px"></iframe>`
    : `<p class="erp-muted">Този вид файл не се показва тук — отвори го от връзката горе.</p>`;
  const canAct = ["нова", "за преглед", "грешка", "дубликат", "в чернова"].includes(s);
  const head = isInv
    ? [["Доставчик", pinIsUs(p.client_name) ? "" : p.client_name], ["Документ", (p.doc_kind || "фактура") + (p.order_no ? " № " + p.order_no : "")], ["Дата", p.order_date ? erpDMY(String(p.order_date)) : ""], ["Падеж", p.due_date ? erpDMY(String(p.due_date)) : ""],
       ["Към фактура №", p.credit_to_no], ["ЕИК / ДДС №", [p.supplier_eik, p.supplier_vat].filter(Boolean).join(" / ")], ["IBAN по документа", p.supplier_iban], ["Без ДДС", p.net_total != null ? pinMoney(p.net_total) : ""], ["ДДС", p.vat_total != null ? pinMoney(p.vat_total) : ""], ["Общо", p.grand_total != null ? pinMoney(p.grand_total) + " " + (p.currency || "") : ""]]
    : [["Клиент", pinIsUs(p.client_name) ? "" : p.client_name], ["№ на клиента", p.order_no], ["Дата", p.order_date ? erpDMY(String(p.order_date)) : ""], ["Срок", p.due_date ? erpDMY(String(p.due_date)) : ""], ["От", [r.from_name, r.from_email].filter(Boolean).join(" · ")], ["Тема", r.subject]];
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="pin-back">← Назад</button>
      <span class="erp-count">${isInv ? "🧾 Входяща фактура" : "📥 Входяща заявка"} · ${escapeHtml(pinFrom(r))} · ${r.received_at ? erpDMY(String(r.received_at).slice(0, 10)) : ""}</span>
      ${pinChip(s)}
      <span class="spacer"></span>
      ${canAct ? `<button class="btn btn-small" id="pin-reparse" title="Claude разчита файла отначало">↻ Разчети наново</button>
        <button class="btn btn-small btn-danger" id="pin-rej">Отхвърли</button>
        <button class="btn btn-small btn-primary" id="pin-man">Обработи на ръка</button>` : ""}
      ${s === "отказана" || s === "дубликат" ? `<button class="btn btn-small" id="pin-restore" title="Връща реда при чакащите">↩ Върни в кутията</button>` : ""}
    </div>
    ${notes.length ? `<p style="background:#fef3c7;color:#92400e;padding:8px 12px;border-radius:8px;margin:6px 0">🟡 ${escapeHtml(notes.join(" · "))}</p>` : ""}
    ${r.purchase_id ? `<p class="hint">Записана е в Покупки${r.decided_by ? " от " + escapeHtml(String(r.decided_by).split("@")[0]) : ""}${r.decided_at ? " на " + erpDMY(String(r.decided_at).slice(0, 10)) : ""}.</p>` : ""}
    ${r.order_id ? `<p class="hint">От нея е създадена заявка в Системата.</p>` : ""}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;align-items:start">
      <div>
        <h4 style="margin:4px 0">Разчетено от Claude</h4>
        <table class="report-table"><tbody>${head.filter(x => x[1]).map(x => `<tr><th style="text-align:left;width:38%">${escapeHtml(x[0])}</th><td>${escapeHtml(String(x[1]))}</td></tr>`).join("") || `<tr><td class="report-empty">Нищо не е разчетено.</td></tr>`}</tbody></table>
        <div style="overflow:auto;margin-top:8px">
        <table class="report-table erp-table">
          <thead><tr><th>#</th><th>Код</th><th>Описание</th><th class="num">К-во</th><th class="num">Цена</th><th class="num">Стойност</th></tr></thead>
          <tbody>${lines.map((l, i) => `<tr>
            <td data-label="#">${i + 1}</td><td data-label="Код">${escapeHtml(String(l.client_code || "—"))}</td>
            <td data-label="Описание">${escapeHtml(String(l.client_name || ""))}${l.note ? `<div class="t-code">${escapeHtml(String(l.note).slice(0, 160))}</div>` : ""}</td>
            <td class="num" data-label="К-во">${l.quantity != null ? escapeHtml(String(l.quantity)) + " " + escapeHtml(String(l.unit || "")) : "—"}${l.quantity_kg ? `<div class="t-code">${escapeHtml(String(l.quantity_kg))} кг</div>` : ""}</td>
            <td class="num" data-label="Цена">${l.unit_price != null ? escapeHtml(String(l.unit_price)) + (pinNum(l.price_per) > 1 ? " / " + escapeHtml(String(l.price_per)) : "") : "—"}</td>
            <td class="num" data-label="Стойност">${l.total != null ? pinMoney(l.total) : "—"}</td></tr>`).join("") || `<tr><td colspan="6" class="report-empty">Няма разчетени редове.</td></tr>`}</tbody>
        </table></div>
        ${!isInv && r.body_text ? `<h4 style="margin:10px 0 4px">Текстът на писмото</h4><pre style="max-height:30vh;overflow:auto;white-space:pre-wrap;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px;font-size:12px">${escapeHtml(String(r.body_text).slice(0, 5000))}</pre>` : ""}
      </div>
      <div>
        <h4 style="margin:4px 0">Файлът</h4>
        <p style="margin:0 0 6px">${pinFilesHtml(r)}</p>
        ${preview}
      </div>
    </div>`;
  v.querySelector("#pin-back").addEventListener("click", pinDraw);
  const on = (id, fn) => { const el = v.querySelector(id); if (el) el.addEventListener("click", fn); };
  on("#pin-man", () => pinManual(r));
  on("#pin-rej", () => pinReject(r));
  on("#pin-restore", async () => {
    const upd = isInv ? { status: pinQuickCheck(r.parsed).status, notes: pinQuickCheck(r.parsed).notes.join(" · ") || null, decided_by: null, decided_at: null } : { status: "за_преглед", decided_by: null, decided_at: null };
    if (await pinUpdate(r, upd)) { pinDraw(); pinBadge(); }
  });
  on("#pin-reparse", async () => {
    const btn = v.querySelector("#pin-reparse");
    const f = (r.files || []).find(x => x.url && PIN_PARSEABLE.test(x.type || ""));
    if (!f) { alert("Няма PDF или снимка за разчитане в този ред."); return; }
    btn.disabled = true; btn.textContent = "⏳ Claude разчита…";
    const pr = await pinParse(f.url, f.type, isInv ? "фактура_доставчик" : "заявка");
    if (pr.error) { alert("Разчитането не мина: " + String(pr.error).slice(0, 200)); btn.disabled = false; btn.textContent = "↻ Разчети наново"; return; }
    let upd;
    if (isInv) {
      try { if (typeof erpLoadPurchases === "function") await erpLoadPurchases(); } catch (e) {}
      const qc = pinQuickCheck(pr.parsed), dup = pinFindDup(pr.parsed, r.id);
      upd = { parsed: pr.parsed, status: dup ? "дубликат" : qc.status, notes: (dup ? [dup] : qc.notes).join(" · ") || null, draft: null };
    } else upd = { parsed: pr.parsed, status: "за_преглед", notes: null };
    if (await pinUpdate(r, upd)) { pinDetail(r); pinBadge(); }
  });
}
async function pinUpdate(r, upd) {
  const table = PIN.box === "invoices" ? "invoice_inbox" : "orders_inbox";
  const { error } = await sb.from(table).update(upd).eq("id", r.id);
  if (error) { alert("Грешка при записа: " + error.message); return false; }
  Object.assign(r, upd);
  return true;
}
async function pinReject(r) {
  const isInv = PIN.box === "invoices";
  const why = prompt(isInv ? "Защо я отхвърляш? (напр. „не е фактура“, „двойно пусната“)" : "Защо я отхвърляш? (напр. „не е заявка — запитване“)", isInv ? "не е фактура" : "не е заявка");
  if (why == null) return;
  const reason = String(why).trim().slice(0, 300);
  if (!reason) { alert("Напиши причина — остава към реда, за да се знае защо е отхвърлен."); return; }
  const base = { decided_by: pinWho(), decided_at: new Date().toISOString() };
  const upd = isInv
    ? { ...base, status: "отказана", draft: null, notes: ["отказана: " + reason, r.notes].filter(Boolean).join(" · ").slice(0, 600) }
    : { ...base, status: /не е заявка/i.test(reason) ? "не_е_заявка" : "отказана", notes: [reason, r.notes].filter(Boolean).join(" · ").slice(0, 600) };
  if (await pinUpdate(r, upd)) { pinDraw(); pinBadge(); }
}
/* „Обработи на ръка": отваря ПОЗНАТИЯ преглед (Покупки → 🤖 AI фактура /
   Заявки → 🤖 Разчети заявка), попълнен с разчетеното. Записът е там. */
async function pinManual(r) {
  if (PIN.box === "orders") {
    if (typeof inboxApprove !== "function") { alert("Модулът за входящи заявки не е зареден."); return; }
    await inboxApprove(r);   // маркира „одобрена“ и отваря прегледа на заявката
    pinBadge();
    return;
  }
  if (r.status === "осчетоводена") { alert("Тази фактура вече е записана в Покупки."); return; }
  if (r.status === "дубликат" && !confirm("Тази фактура изглежда вече въведена (" + (r.notes || "дубликат") + ").\nДа я отворя ли въпреки това?")) return;
  if (!r.parsed) { alert("Файлът не е разчетен. Натисни „Отвори“ → „↻ Разчети наново“, или я въведи от Покупки → „+ Нова покупка“ и после отхвърли реда тук."); return; }
  if (typeof erpPuAIRender !== "function") { alert("Модулът Покупки (AI фактура) не е зареден."); return; }
  const v = erpView();
  v.innerHTML = `<p class="erp-loading">Отварям прегледа на фактурата…</p>`;
  try {
    await erpEnsureLoaded();
    if (typeof erpMatLoadAliases === "function") await erpMatLoadAliases();
    const f0 = (r.files || []).find(f => f.url) || { name: r.subject || "фактура", type: "", path: "", url: "" };
    await erpPuAIRender(JSON.parse(JSON.stringify(r.parsed)), { name: f0.name, type: f0.type, path: f0.path, url: f0.url }, null);
    if (typeof PAI !== "undefined" && PAI) PAI.inboxId = r.id;   // erpPuAIConfirm връзва реда с покупката
  } catch (e) {
    alert("Прегледът не се отвори: " + ((e && e.message) || e));
    pinDraw();
  }
}
/* Вика се от erpPuAIConfirm СЛЕД записа на покупката (erp-ai-purchases.js). */
async function pinLinkPurchase(inboxId, purchaseId) {
  if (!inboxId || !purchaseId) return;
  const upd = { status: "осчетоводена", purchase_id: String(purchaseId), draft: null, decided_by: pinWho(), decided_at: new Date().toISOString() };
  const { error } = await sb.from("invoice_inbox").update(upd).eq("id", inboxId);
  if (error) { console.warn("поща → покупка:", error); return; }
  const r = (PIN.inv || []).find(x => x.id === inboxId);
  if (r) Object.assign(r, upd);
  pinBadge();
}
