/* Данко Системс — АВТОМАТИЧНИ имейли през Brevo (Edge функция send-inquiry).
   Замества ръчното отваряне на Gmail: писмата се изпращат директно от системата,
   от името на FROM_EMAIL (настроен в Supabase secrets, напр. Gmail адреса,
   потвърден като подател в Brevo).
   Дава: erpMailSend (универсално), erpMailDiag (диагностика кое къса),
   erpMailInvoice (фактура към клиента), erpMailOrderDialog (заявка: получена и
   планирана / срок / готова), erpMailOrderAck (потвърждение след запис).
   Пада меко: ако функцията не тръгне, отваря старото Gmail compose (erp-email.js). */

// Личният мейл на влезлия потребител — праща му се копие (CC) на всичко изпратено
// от негово име. Цеховите профили (@danko.local) не са реални пощи → без копие.
function erpMailMyCc() {
  const e = (typeof MY_ACCESS !== "undefined" && MY_ACCESS && MY_ACCESS.email) || "";
  return (e.includes("@") && !e.toLowerCase().endsWith("@danko.local")) ? e : "";
}

async function erpMailSend({ to, subject, html, text, replyTo, direct, cc, attachments }) {
  const list = (Array.isArray(to) ? to : [to]).filter(e => e && String(e).includes("@"));
  if (!list.length) return { ok: false, error: "Няма валиден имейл на получател." };
  // Копие до личния мейл (ако не е изрично подадено друго).
  const ccList = (cc === undefined ? [erpMailMyCc()] : (Array.isArray(cc) ? cc : [cc]))
    .filter(e => e && String(e).includes("@") && !list.includes(e));
  // „Отговори" при получателя → отива при ЧОВЕКА, пуснал писмото (личния му мейл),
  // а не в пощата-подател (zapitvane@…), която никой не следи.
  if (!replyTo) replyTo = erpMailMyCc();
  try {
    const { data, error } = await sb.functions.invoke("send-inquiry", {
      body: { to: list, cc: ccList, subject: subject || "", html: html || "", text: text || "", replyTo: replyTo || "", direct: !!direct, attachments: attachments || [] },
    });
    if (error) {
      // Тялото на грешката често носи истинската причина (Brevo отказа: ...).
      let msg = error.message || String(error);
      try { const ctx = await error.context.json(); if (ctx && ctx.error) msg = ctx.error; } catch (e) {}
      return { ok: false, error: msg };
    }
    if (data && data.error) return { ok: false, error: data.error };
    return { ok: true, sent: (data && data.sent) || list.length };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}

// Превежда техническата грешка в ясно обяснение какво да се оправи.
function erpMailExplain(err) {
  const s = String(err || "");
  if (/NOT_FOUND|Requested function was not found/i.test(s)) return "Функцията send-inquiry НЕ е деплойната в Supabase → Edge Functions.";
  if (/Failed to fetch|FunctionsFetchError|Failed to send a request/i.test(s)) return "Функцията не отговаря — провери дали е деплойната и дали Verify JWT е ИЗКЛЮЧЕН.";
  if (/BREVO_API_KEY|FROM_EMAIL|не е настроен/i.test(s)) return "Липсват тайни ключове в Supabase → Edge Functions → Secrets: BREVO_API_KEY и FROM_EMAIL.";
  if (/401|unauthori[sz]ed|Key not found|invalid.*key/i.test(s)) return "BREVO_API_KEY е невалиден — генерирай нов в Brevo → Settings → SMTP & API.";
  if (/sender/i.test(s)) return "Подателят (FROM_EMAIL) не е потвърден в Brevo → Senders & IP → Add sender.";
  return "";
}

/* ---------- Диагностика (тест на връзката) ---------- */
async function erpMailDiag() {
  const my = (typeof MY_ACCESS !== "undefined" && MY_ACCESS.email) || "";
  const { wrap, close } = erpDialog(`
    <h3>✉ Тест на имейла</h3>
    <p class="hint" style="margin:0 0 8px">Изпраща тестово писмо, за да провери цялата верига: приложение → Supabase функция → Brevo → пощата. Ако нещо къса, ще ти кажа точно какво.</p>
    <label>До (твой имейл) <input type="email" id="md-to" value="${escapeAttr(my)}" /></label>
    <div id="md-result" style="margin-top:10px"></div>
    <div class="erp-dialog-actions"><button class="btn" id="md-close">Затвори</button><button class="btn btn-primary" id="md-send">📤 Изпрати тест</button></div>`);
  wrap.querySelector("#md-close").addEventListener("click", close);
  wrap.querySelector("#md-send").addEventListener("click", async () => {
    const btn = wrap.querySelector("#md-send"); const res = wrap.querySelector("#md-result");
    btn.disabled = true; btn.textContent = "Изпращам…";
    res.innerHTML = '<span class="erp-muted">Проверявам…</span>';
    const r = await erpMailSend({
      to: wrap.querySelector("#md-to").value.trim(), direct: true,
      subject: "Тест от СИСТЕМАТА — имейлите работят ✓",
      text: "Това е тестово писмо от Данко Системс. Ако го четеш — всичко е настроено.",
      html: "<p>Това е <b>тестово писмо</b> от Данко Системс.</p><p>Ако го четеш — всичко е настроено ✓</p>",
    });
    btn.disabled = false; btn.textContent = "📤 Изпрати тест";
    if (r.ok) res.innerHTML = '<div style="background:#dcfce7;color:#166534;padding:10px 12px;border-radius:8px"><b>✓ Изпратено!</b> Провери пощата (и папка Spam).</div>';
    else {
      const why = erpMailExplain(r.error);
      res.innerHTML = `<div style="background:#fef2f2;color:#991b1b;padding:10px 12px;border-radius:8px"><b>✗ Не тръгна.</b><br>${escapeHtml(r.error)}${why ? `<br><br>👉 <b>${escapeHtml(why)}</b>` : ""}</div>`;
    }
  });
}

/* ---------- Допълнителни имейли по клиент (запомнят се) ---------- */
async function erpMailExtraGet(clientKey) {
  const k = String(clientKey || "").trim().toLowerCase();
  if (!k) return [];
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "extra_mails").maybeSingle();
    return ((data && data.data && data.data.byClient) || {})[k] || [];
  } catch (e) { return []; }
}
async function erpMailExtraSave(clientKey, emails) {
  const k = String(clientKey || "").trim().toLowerCase();
  if (!k) return;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "extra_mails").maybeSingle();
    const d = (data && data.data) || {};
    d.byClient = d.byClient || {};
    d.byClient[k] = emails;
    await sb.from("app_config").upsert({ id: "extra_mails", data: d, updated_at: new Date().toISOString() });
  } catch (e) {}
}

/* Последният имейл, на който е ПРАТЕНА фактура на този клиент (Данко,
   23.10.2026): помни се и излиза сам в „До" при следващата фактура. */
async function erpMailLastToGet(clientKey) {
  const k = String(clientKey || "").trim().toLowerCase();
  if (!k) return "";
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "extra_mails").maybeSingle();
    return ((data && data.data && data.data.lastTo) || {})[k] || "";
  } catch (e) { return ""; }
}
async function erpMailLastToSave(clientKey, toV) {
  const k = String(clientKey || "").trim().toLowerCase();
  const v = String(toV || "").trim();
  if (!k || !v || !v.includes("@")) return;
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "extra_mails").maybeSingle();
    const d = (data && data.data) || {};
    d.lastTo = d.lastTo || {};
    d.lastTo[k] = v;
    await sb.from("app_config").upsert({ id: "extra_mails", data: d, updated_at: new Date().toISOString() });
  } catch (e) {}
}

/* ---------- Общ прозорец за изпращане ---------- */
function erpMailComposeDialog({ title, to, subject, html, text, onSent, clientKey, extra, attachments, note, cancelLabel }) {
  const { wrap, close } = erpDialog(`
    <h3>${escapeHtml(title || "✉ Изпращане на имейл")}</h3>
    ${note ? `<p class="hint" style="margin:0 0 8px">${escapeHtml(note)}</p>` : ""}
    <label>До <input type="email" id="mc-to" list="mc-contacts" value="${escapeAttr(to || "")}" placeholder="имейл на получателя (или избери от Контактите)" /></label>
    ${typeof erpMailContactsDatalist === "function" ? erpMailContactsDatalist() : ""}
    <label>Още получатели <input type="text" id="mc-extra" value="${escapeAttr((extra || []).join(", "))}" placeholder="втори, трети имейл — през запетая" />${clientKey ? '<span class="erp-muted" style="font-size:12px">запомнят се за клиента</span>' : ""}</label>
    <label>Тема <input type="text" id="mc-subject" value="${escapeAttr(subject || "")}" /></label>
    <label>Съобщение <textarea id="mc-text" rows="7">${escapeHtml(text || "")}</textarea></label>
    ${(attachments || []).length ? `<p class="hint" style="margin:6px 0 0">📎 Прикачен файл: <b>${(attachments || []).map(a => escapeHtml(a.name)).join(", ")}</b></p>` : ""}
    <div style="margin:6px 0 0">
      <label class="btn btn-small" style="cursor:pointer" title="Прикачи файлове от компютъра — подпечатано ЧМР, Packing List, снимки…">📎 Добави файл (ЧМР, Packing List…)<input type="file" id="mc-files" multiple hidden /></label>
      <span id="mc-files-list" class="erp-muted" style="font-size:12px;margin-left:8px"></span>
    </div>
    ${erpMailMyCc() ? `<p class="hint" style="margin:6px 0 0">📩 Копие ще получиш и ти: <b>${escapeHtml(erpMailMyCc())}</b></p>` : ""}
    ${html ? '<p class="hint" style="margin:6px 0 0">Писмото ще включи и оформена таблица с данните (HTML).</p>' : ""}
    <div id="mc-result" style="margin-top:8px"></div>
    <div class="erp-dialog-actions"><button class="btn" id="mc-cancel">${escapeHtml(cancelLabel || "Отказ")}</button><button class="btn btn-primary" id="mc-send">📤 Изпрати</button></div>`);
  // По-голям прозорец (Данко, 20.10.2026): широк + просторно поле за писмото.
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  const mcTxt = wrap.querySelector("#mc-text");
  if (mcTxt) { mcTxt.rows = 14; mcTxt.style.minHeight = "260px"; }
  wrap.querySelector("#mc-cancel").addEventListener("click", close);
  // 📎 Файлове от компютъра (Данко, 24.10.2026): ЧМР, Packing List и др. —
  // четат се като base64 и заминават с писмото при „Изпрати".
  const userFiles = [];
  const filesInp = wrap.querySelector("#mc-files");
  const filesList = wrap.querySelector("#mc-files-list");
  const paintFiles = () => {
    if (!filesList) return;
    filesList.innerHTML = userFiles.map((f, i) =>
      `<span style="white-space:nowrap">📄 ${escapeHtml(f.name)} <a data-frm="${i}" style="cursor:pointer;color:#dc2626" title="Махни файла">✕</a></span>`).join(" · ");
    filesList.querySelectorAll("[data-frm]").forEach(a => a.addEventListener("click", () => { userFiles.splice(Number(a.dataset.frm), 1); paintFiles(); }));
    const totalMb = userFiles.reduce((s, f) => s + (f.size || 0), 0) / 1048576;
    if (totalMb > 8) filesList.innerHTML += ` <b style="color:#dc2626">⚠ ${totalMb.toFixed(1)} MB — писмото може да е твърде тежко (лимит ~10 MB)</b>`;
  };
  if (filesInp) filesInp.addEventListener("change", () => {
    [...(filesInp.files || [])].forEach(f => {
      const rd = new FileReader();
      rd.onload = () => {
        userFiles.push({ name: f.name, size: f.size, content: String(rd.result).split(",")[1] || "" });
        paintFiles();
      };
      rd.readAsDataURL(f);
    });
    filesInp.value = "";
  });
  wrap.querySelector("#mc-send").addEventListener("click", async () => {
    const btn = wrap.querySelector("#mc-send"); const res = wrap.querySelector("#mc-result");
    const toV = wrap.querySelector("#mc-to").value.trim();
    const extras = (wrap.querySelector("#mc-extra").value || "").split(/[,;]+/).map(x => x.trim()).filter(x => x.includes("@") && x !== toV);
    const subjV = wrap.querySelector("#mc-subject").value.trim();
    const textV = wrap.querySelector("#mc-text").value;
    if (!toV) { alert("Въведи имейл на получателя."); return; }
    btn.disabled = true; btn.textContent = "Изпращам…";
    const bodyHtml = html ? `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111"><p>${escapeHtml(textV).replace(/\n/g, "<br>")}</p>${html}</div>` : "";
    const allAtt = [...(attachments || []), ...userFiles.map(f => ({ name: f.name, content: f.content }))];
    const r = await erpMailSend({ to: [toV, ...extras], subject: subjV, text: textV, html: bodyHtml, direct: true, attachments: allAtt });
    btn.disabled = false; btn.textContent = "📤 Изпрати";
    if (r.ok) {
      if (clientKey) erpMailExtraSave(clientKey, extras);   // запомни доп. имейлите за клиента
      res.innerHTML = '<div style="background:#dcfce7;color:#166534;padding:8px 10px;border-radius:8px">✓ Изпратено!</div>'; setTimeout(() => { close(); if (onSent) onSent(toV, { subject: subjV, text: textV, extras }); }, 900);
    } else {
      const why = erpMailExplain(r.error);
      res.innerHTML = `<div style="background:#fef2f2;color:#991b1b;padding:8px 10px;border-radius:8px">✗ ${escapeHtml(r.error)}${why ? `<br>👉 <b>${escapeHtml(why)}</b>` : ""}</div>`;
    }
  });
}

/* ---------- PDF на фактурата (за прикачане към имейла) ----------
   Рендира печатния HTML в скрит iframe → html2canvas → jsPDF (A4, по
   страници) → base64. Библиотеките (vendor-*.js) се зареждат при нужда. */
function erpLoadScript(src, globalName) {
  return new Promise((resolve, reject) => {
    if (globalName && window[globalName]) return resolve();
    const s = document.createElement("script");
    s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error("не се зареди " + src));
    document.head.appendChild(s);
  });
}
/* Проверка „изцяло бял канвас": проби по 20 реда (по една лента на ред, после
   стъпки по 60px). Погрешно бял PDF е по-лош от излишен втори рендер. */
function erpPdfCanvasBlank(canvas) {
  try {
    if (!canvas || !canvas.width || !canvas.height) return true;
    const ctx = canvas.getContext("2d");
    const rows = 20, stepX = 60;
    for (let i = 0; i < rows; i++) {
      const y = Math.min(canvas.height - 1, Math.floor(canvas.height * (i + 0.5) / rows));
      const line = ctx.getImageData(0, y, canvas.width, 1).data;
      for (let x = 0; x < canvas.width; x += stepX) {
        const p = x * 4;
        if (line[p + 3] > 0 && (line[p] < 245 || line[p + 1] < 245 || line[p + 2] < 245)) return false;
      }
    }
    return true;
  } catch (e) { return false; }   // не блокирай при грешка — приеми, че има съдържание
}

async function erpInvPdfBase64(o) {
  if (typeof erpInvPrintHTML !== "function") throw new Error("Модул Фактуриране не е зареден.");
  await erpLoadScript("vendor-html2canvas.js?v=1", "html2canvas");
  await erpLoadScript("vendor-jspdf.js?v=1", "jspdf");
  // ИЗНОСНА фактура (EN серия): erpInvPrintHTML за нея НЕ връща HTML, а отваря
  // печатния прозорец — това беше причината за „белия PDF". Тук се взема
  // СЪЩИЯТ износен изглед като низ (returnHtml), без бутоните.
  const ser = (typeof erpInvSeries !== "undefined" && erpInvSeries && erpInvSeries[o.seriesKey]) || null;
  const en = ser ? ser.lang === "en" : String(o.seriesKey || "") === "1";
  const html = (en && typeof erpInvPrintExport === "function")
    ? erpInvPrintExport(o, { returnHtml: true })
    : erpInvPrintHTML(o, true);   // само оригиналът, без бутони
  if (!html || typeof html !== "string") throw new Error("печатният изглед не върна съдържание");
  const fr = document.createElement("iframe");
  // БЕЗ visibility:hidden — html2canvas рисува ПРАЗНО върху скрити елементи в
  // някои браузъри (причината за „белия PDF"). Крием го само извън екрана.
  fr.style.cssText = "position:fixed;left:-12000px;top:0;width:820px;height:1400px;border:0";
  document.body.appendChild(fr);
  try {
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    const idoc = fr.contentDocument;
    // Чакат се ИЗРИЧНО шрифтовете и всички изображения (логото) — не слепешком.
    try { if (idoc.fonts && idoc.fonts.ready) await Promise.race([idoc.fonts.ready, new Promise(r => setTimeout(r, 2000))]); } catch (e) {}
    await Promise.all([...idoc.images].filter(img => !img.complete).map(img => new Promise(r => { img.onload = img.onerror = r; setTimeout(r, 2500); })));
    await new Promise(r => setTimeout(r, 150));
    const body = idoc.body;
    fr.style.height = Math.max(1400, (body.scrollHeight || 0) + 40) + "px";   // целият документ, без вътрешен скрол
    let canvas = await window.html2canvas(body, { scale: 2, backgroundColor: "#ffffff", logging: false });
    // Застраховка: изцяло бял канвас (закъснял рендер) → още един опит.
    if (erpPdfCanvasBlank(canvas)) {
      await new Promise(r => setTimeout(r, 1200));
      canvas = await window.html2canvas(body, { scale: 2, backgroundColor: "#ffffff", logging: false });
    }
    if (erpPdfCanvasBlank(canvas)) throw new Error("рендерът върна празна страница — опитай още веднъж");
    const pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
    const pw = 210, margin = 8, iw = pw - margin * 2;
    const pageHpx = Math.floor((297 - margin * 2) * canvas.width / iw);   // A4 страница в px от канваса
    let y = 0, page = 0;
    while (y < canvas.height && page < 20) {
      const sliceH = Math.min(pageHpx, canvas.height - y);
      const c2 = document.createElement("canvas"); c2.width = canvas.width; c2.height = sliceH;
      c2.getContext("2d").drawImage(canvas, 0, y, canvas.width, sliceH, 0, 0, canvas.width, sliceH);
      if (page > 0) pdf.addPage();
      pdf.addImage(c2.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, iw, sliceH * iw / canvas.width);
      y += sliceH; page++;
    }
    return pdf.output("datauristring").split(",")[1];
  } finally { fr.remove(); }
}

/* ⤓ PDF с един клик (бутонът във Фактуриране, по Данко 12.10.2026):
   същият PDF, който отива по имейла, но направо като свален файл —
   без да се минава през Печат → Запази като PDF. */
async function erpInvPdfDownload(o, btn) {
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Правя PDF…"; }
  try {
    const b64 = await erpInvPdfBase64(o);
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const blob = new Blob([buf], { type: "application/pdf" });
    const en = String(o.seriesKey || "") === "1";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${en ? "Invoice" : "Фактура"}-${String(o.docNo || "чернова").replace(/[^0-9A-Za-zА-Яа-я_-]+/g, "_")}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 4000);
  } catch (e) {
    alert("PDF не се получи: " + (e.message || e) + "\nПолзвай 🖨 Печат → Запази като PDF.");
  } finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}

/* ---------- Фактура към клиента ----------
   Износна фактура (серия 1) → целият имейл е НА АНГЛИЙСКИ (тема, текст,
   таблица, банкови данни от ERP_SELLER_EN); вътрешна → на български. */
function erpMailInvoiceExport(o) { return String(o.seriesKey || "") === "1"; }
function erpMailInvoiceHtml(o) {
  const en = erpMailInvoiceExport(o);
  const t = erpInvTotals(o); const cur = erpInvCur(o);
  const s = (en && typeof ERP_SELLER_EN !== "undefined") ? ERP_SELLER_EN : (ERP_SELLER || {});
  const L = en
    ? { date: "Date", to: "Customer", no: "No", code: "Code", name: "Description", qty: "Qty", price: "Unit price", amount: "Amount", base: "Tax base", vat: "VAT", total: "Total due", due: "Maturity date", days: "days", pay: "Bank payment" }
    : { date: "Дата", to: "Получател", no: "№", code: "Код", name: "Наименование", qty: "Кол.", price: "Ед. цена", amount: "Стойност", base: "Данъчна основа", vat: "ДДС", total: "Обща сума", due: "Падеж", days: "дни", pay: "Плащане по банка" };
  const fmtD = d => (typeof erpDMY === "function") ? erpDMY(d) : (d || "");
  const rows = (o.lines || []).map((l, i) => `<tr>
    <td style="border:1px solid #cbd5e1;padding:5px 7px">${i + 1}</td>
    <td style="border:1px solid #cbd5e1;padding:5px 7px">${escapeHtml(l.code || "")}</td>
    <td style="border:1px solid #cbd5e1;padding:5px 7px">${escapeHtml(l.name || "")}</td>
    <td style="border:1px solid #cbd5e1;padding:5px 7px;text-align:right">${erpNum(l.qty)} ${escapeHtml(en ? (l.unit === "бр." || !l.unit ? "pcs" : l.unit) : (l.unit || ""))}</td>
    <td style="border:1px solid #cbd5e1;padding:5px 7px;text-align:right">${erpNum(l.unitPrice)}</td>
    <td style="border:1px solid #cbd5e1;padding:5px 7px;text-align:right">${erpInvMoney((erpToNum(l.qty) || 0) * (erpToNum(l.unitPrice) || 0), cur)}</td></tr>`).join("");
  const k = INV_KINDS[o.kind] || {};
  const vatLine = en && !t.vat
    ? `<p style="margin:2px 0">${L.base}: <b>${erpInvMoney(t.base, cur)}</b> · ${L.vat} 0% — ${escapeHtml((o.vatBasis && (typeof INV_VAT_EXEMPT_OLD === "undefined" || String(o.vatBasis).trim() !== INV_VAT_EXEMPT_OLD)) ? o.vatBasis : (typeof invVatBasisFor === "function" ? invVatBasisFor(o) : o.vatBasis || ""))}</p>`
    : `<p style="margin:2px 0">${L.base}: <b>${erpInvMoney(t.base, cur)}</b> · ${L.vat} ${t.rate}%: <b>${erpInvMoney(t.vat, cur)}</b></p>`;
  return `
  <h2 style="color:#0f766e;margin:14px 0 4px">${escapeHtml(en ? (k.en || "INVOICE") : (k.bg || "ФАКТУРА"))} № ${escapeHtml(o.docNo || "")}</h2>
  <p style="margin:2px 0">${L.date}: <b>${escapeHtml(fmtD(o.issueDate))}</b> · ${L.to}: <b>${escapeHtml((o.client && o.client.name) || "")}</b></p>
  ${o.orderRef ? `<p style="margin:2px 0">${en ? "Your order" : "Поръчка"}: <b>${escapeHtml(o.orderRef)}</b></p>` : ""}
  <table style="border-collapse:collapse;width:100%;margin:8px 0;font-size:13px">
    <tr style="background:#ecfdf5;color:#065f46"><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.no}</th><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.code}</th><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.name}</th><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.qty}</th><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.price}</th><th style="border:1px solid #cbd5e1;padding:5px 7px">${L.amount}</th></tr>
    ${rows}
  </table>
  ${vatLine}
  <p style="margin:2px 0;font-size:16px">${L.total}: <b style="color:#0f766e">${erpInvMoney(t.total, cur)}</b></p>
  ${(o.dueDate || Number(o.termDays) > 0) ? `<p style="margin:2px 0">${L.due}: <b>${escapeHtml(fmtD(o.dueDate))}</b>${Number(o.termDays) > 0 ? ` (${o.termDays} ${L.days})` : ""}</p>` : ""}
  ${s.iban ? `<p style="margin:8px 0 2px">${L.pay}: <b>IBAN ${escapeHtml(s.iban)}</b>${s.bic ? " · BIC " + escapeHtml(s.bic) : ""}${s.bank ? " · " + escapeHtml(s.bank) : ""}</p>` : ""}
  <p style="color:#64748b;font-size:12px;margin-top:12px">${escapeHtml(s.name || "Данко Системс")} · ${en ? "VAT " + escapeHtml(s.vat || "") : "ЕИК " + escapeHtml(s.eik || "")} · ${escapeHtml([s.address, s.city, en ? s.country : ""].filter(Boolean).join(", "))}</p>`;
}
async function erpMailInvoice(o) {
  const rec = (typeof erpPartnerEmail === "function") ? await erpPartnerEmail("customer", o.clientId, o.client && o.client.name) : null;
  // 🧾 Ролята „получава фактури" от картона на фирмата е С ПРЕДИМСТВО —
  // заявката идва от един човек, фактурата отива при друг (Данко, 25.09).
  const invc = (typeof compInvoiceEmail === "function") ? await compInvoiceEmail(o.clientId, o.client && o.client.name) : null;
  if (invc && rec) { rec.email = invc.email; if (invc.person) rec.person = invc.person; }
  const k = INV_KINDS[o.kind] || {};
  const en = erpMailInvoiceExport(o);
  const fmtD = d => (typeof erpDMY === "function") ? erpDMY(d) : (d || "");
  // Запомнените допълнителни имейли на клиента + PDF на фактурата за прикачане.
  const clientKey = (o.client && o.client.name) || "";
  const extra = await erpMailExtraGet(clientKey);
  // Последният ползван фактурен имейл на клиента е С ПРЕДИМСТВО — той е
  // реалната практика (Данко, 23.10.2026); ролята/контактът са резерва.
  const lastTo = await erpMailLastToGet(clientKey);
  let attachments = [];
  try {
    const b64 = await erpInvPdfBase64(o);
    if (b64) attachments = [{ name: (en ? (k.en || "Invoice").replace(/\s+/g, "_") : "Faktura") + "-" + String(o.docNo || "draft").replace(/[^\w.-]+/g, "_") + ".pdf", content: b64 }];
  } catch (e) { alert("⚠ PDF-ът не се генерира (" + (e.message || e) + ") — писмото ще тръгне без прикачен файл, с таблицата в тялото."); }
  erpMailComposeDialog({
    clientKey, extra, attachments,
    // Изпратено ли е НАИСТИНА (Brevo потвърди) → бележи се на фактурата: кога
    // и на кого. Списъкът във Фактуриране показва „✉ да" до Статус.
    onSent: async toV => {
      try {
        // Имейлът се помни за клиента → излиза сам при следващата фактура.
        try { await erpMailLastToSave(clientKey, toV); } catch (e2) {}
        o.emailedAt = new Date().toISOString(); o.emailedTo = toV || "";
        if (o.id) await erpSaveInvoice(o);
        const local = ((typeof erpInvoices !== "undefined" && erpInvoices) || []).find(x => x.id === o.id);
        if (local) { local.emailedAt = o.emailedAt; local.emailedTo = o.emailedTo; }
        // Ако списъкът е отворен — опреснява се, за да светне „✉ да" веднага.
        if (document.getElementById("inv-q") && typeof erpRenderInvoices === "function") erpRenderInvoices();
      } catch (e) { console.warn("бележка за изпратена фактура:", e); }
    },
    title: "✉ " + (k.label || "Фактура") + (o.docNo ? " № " + o.docNo : "") + " → клиента" + (en ? " (EN)" : ""),
    to: lastTo || (invc && invc.email) || (rec && rec.email) || "",
    subject: en
      ? `${(k.en || "Invoice").charAt(0) + (k.en || "Invoice").slice(1).toLowerCase()} No ${o.docNo || ""} — DANKO SYSTEMS Ltd.`
      : `${k.bg || "Фактура"} № ${o.docNo || ""} — ${(ERP_SELLER && ERP_SELLER.name) || "Данко Системс"}`,
    text: en
      ? `Dear${rec && rec.person ? " " + rec.person : " Sir or Madam"},\n\nPlease find attached ${(k.en || "invoice").toLowerCase()} No ${o.docNo || ""} dated ${fmtD(o.issueDate)}.\n\nShould you have any questions, please do not hesitate to contact us.\n\nBest regards,\nDANKO SYSTEMS Ltd.`
      : `Здравейте${rec && rec.person ? " " + rec.person : ""},\n\nПриложено изпращаме ${k.label || "фактура"} № ${o.docNo || ""} от ${fmtD(o.issueDate)}.\n\nПоздрави,\nекип Данко Системс`,
    html: erpMailInvoiceHtml(o),
  });
}

/* ---------- Заявка: „готова" / „кога ще е готова" ---------- */
/* Клиентът за писмо по заявка: имейл и лице от КОНТАКТИ (таб Контакти) —
   основният източник; партньорите са резерва и дават държавата (за езика). */
async function erpMailOrderClient(o) {
  try { if (typeof CONTACTS !== "undefined" && (!CONTACTS || !CONTACTS.length) && typeof cLoad === "function") await cLoad(); } catch (e) {}
  const cn = String(o.clientName || "").trim().toLowerCase();
  let con = null;
  if (cn && typeof CONTACTS !== "undefined" && CONTACTS) {
    con = CONTACTS.find(c => String(c.company || "").trim().toLowerCase() === cn)
      || CONTACTS.find(c => (c.company || "").trim() && String(c.company).toLowerCase().includes(cn))
      || CONTACTS.find(c => (c.company || "").trim() && cn.includes(String(c.company).trim().toLowerCase()));
  }
  let rec = null;
  try {
    if (o.clientId != null) {
      const { data } = await sb.from("partners").select("email,person,name,country").eq("id", o.clientId).maybeSingle();
      rec = data || null;
    }
    if (!rec && o.clientName) {
      const { data } = await sb.from("partners").select("email,person,name,country").eq("kind", "customer").ilike("name", String(o.clientName).trim()).limit(1);
      rec = (data && data[0]) || null;
    }
  } catch (e) { /* без партньор — имейлът се пише на ръка */ }
  return {
    con, rec,
    person: (con && con.contact_person) || (rec && rec.person) || "",
    toMail: (con && (con.email || con.invoice_email)) || (rec && rec.email) || "",
    country: (rec && rec.country) || "",
  };
}

/* ---------- Потвърждение „заявката е получена и планирана“ (Данко, 23.12.2026) ----------
   Език по държавата на клиента: България → български, всички други → английски.
   Без държава в картона: име на кирилица → български. Писмото носи нашия и
   клиентския №, изделията с бройките и срока — БЕЗ цени. Нищо не тръгва само:
   след записа на НОВА заявка писмото се показва готово, с „Изпрати“ / „Пропусни“. */
function erpMailClientIsBg(o, country) {
  const c = String(country || "").trim().toLowerCase().replace(/\./g, "");
  if (c) return /^(bg|bgr|bulgaria|българия|р българия|република българия)$/.test(c);
  return /[а-яё]/i.test(String(o.clientName || ""));
}
function erpMailOrderAckTpl(o, person, bg, cnames) {
  const no = String(o.ourNo || "").trim(), cno = String(o.clientNo || "").trim();
  const due = erpDMY(o.deadline) || "";
  const qtyOf = l => (l.qty !== "" && l.qty != null && erpToNum(l.qty)) ? erpNum(erpToNum(l.qty)) : "";
  const unitEn = u => { const x = String(u || "").trim().toLowerCase().replace(/\./g, ""); return (!x || x === "бр") ? "pcs" : (x === "кг" ? "kg" : (x === "м" ? "m" : (x === "к-т" || x === "компл" ? "set" : u))); };
  const rows = (o.lines || []).map(l => {
    const q = qtyOf(l);
    if (bg) {
      const nm = String(l.name || l.code || "").trim();
      return nm ? `• ${nm}${q ? " — " + q + " " + (l.unit || "бр.") : ""}` : "";
    }
    // За чужд клиент — името, с което ТОЙ познава изделието (от реда или от ценовата му листа).
    const nm = String(l.clientName || (cnames && l.productId && cnames[l.productId]) || l.name || l.code || "").trim();
    const cc = String(l.clientCode || "").trim();
    return nm ? `• ${cc && !nm.includes(cc) ? cc + " " : ""}${nm}${q ? " — " + q + " " + unitEn(l.unit) : ""}` : "";
  }).filter(Boolean).join("\n");
  if (bg) return {
    subject: "Потвърждение на поръчка" + (no ? " №" + no : "") + (cno ? " (Ваш № " + cno + ")" : ""),
    text: `Здравейте${person ? " " + person : ""},

Благодарим Ви за поръчката. Получихме я и я включихме в производствения си план.

${no ? "Наш № на поръчката: " + no + "\n" : ""}${cno ? "Ваш №: " + cno + "\n" : ""}Очаквана дата на готовност: ${due || "(попълни дата)"}
${rows ? "\nПоръчани изделия:\n" + rows + "\n" : ""}
Ако забележите неточност в изделията или количествата, моля, отговорете на това писмо.
Ще Ви уведомим, щом поръчката бъде готова за експедиция.

Поздрави,
екип Данко Системс`,
  };
  return {
    subject: "Order confirmation" + (no ? " No. " + no : "") + (cno ? " (your ref. " + cno + ")" : "") + " — DANKO Systems",
    text: `Hello${person ? " " + person : ""},

Thank you for your order. We have received it and scheduled it for production.

${no ? "Our order No.: " + no + "\n" : ""}${cno ? "Your reference: " + cno + "\n" : ""}Expected readiness date: ${due || "(fill in the date)"}
${rows ? "\nItems ordered:\n" + rows + "\n" : ""}
If anything in the items or quantities is not correct, please reply to this e-mail.
We will let you know as soon as the order is ready for dispatch.

Best regards,
DANKO Systems team`,
  };
}
// Отбелязва на заявката, че потвърждението е изпратено (без да пипа друго по нея).
async function erpMailOrderAckMark(o, to) {
  const mark = { at: new Date().toISOString(), to: to || "" };
  o.ackMail = mark;
  if (!o.id) return;
  try {
    const { data: row } = await sb.from("customer_orders").select("data").eq("id", o.id).maybeSingle();
    if (row && row.data) await sb.from("customer_orders").update({ data: { ...row.data, ackMail: mark } }).eq("id", o.id);
  } catch (e) { console.warn("отбелязване на потвърждението:", e); }
}
async function erpMailOrderAck(o, opts) {
  opts = opts || {};
  const cl = opts.client || await erpMailOrderClient(o);
  const bg = erpMailClientIsBg(o, cl.country);
  let cnames = null;
  if (!bg && o.clientId != null) {
    try {
      const { data } = await sb.from("app_config").select("data").eq("id", "pricelist_" + o.clientId).maybeSingle();
      const en = (data && data.data && data.data.entries) || {};
      cnames = {};
      Object.keys(en).forEach(pid => { const c = String((en[pid] || {}).cname || "").trim(); if (c) cnames[pid] = c; });
    } catch (e) { cnames = null; }
  }
  const tpl = erpMailOrderAckTpl(o, cl.person, bg, cnames);
  const no = o.ourNo ? "№" + o.ourNo : "";
  erpMailComposeDialog({
    title: "✉ Потвърждение до клиента — заявка " + no + " е получена и планирана",
    note: opts.afterSave
      ? `Заявката е записана. Това е готовото писмо до ${o.clientName || "клиента"} — провери го и натисни „Изпрати“, или „Пропусни“. Можеш да го пратиш и по-късно от бутона „✉ Съобщи на клиента“ в заявката.`
      : (o.ackMail && o.ackMail.at ? `Внимание: потвърждение вече е изпращано на ${erpDMY(String(o.ackMail.at).slice(0, 10))}${o.ackMail.to ? " до " + o.ackMail.to : ""}.` : ""),
    to: cl.toMail, subject: tpl.subject, text: tpl.text,
    cancelLabel: opts.afterSave ? "Пропусни" : "",
    onSent: toV => { erpMailOrderAckMark(o, toV); },
  });
}

async function erpMailOrderDialog(o) {
  const cl = await erpMailOrderClient(o);
  const con = cl.con, person = cl.person, toMail = cl.toMail;
  const no = o.ourNo || "";
  const products = (o.lines || []).map(l => `• ${l.name || l.code || ""}${l.qty ? " — " + erpNum(l.qty) + " бр." : ""}`).filter(x => x.trim() !== "•").join("\n");
  const ready = {
    subject: "Поръчка" + (no ? " №" + no : "") + " е готова",
    text: `Здравейте${person ? " " + person : ""},\n\nВашата поръчка${no ? " №" + no : ""}${o.clientNo ? " (Ваш № " + o.clientNo + ")" : ""} е готова за получаване.\n${products ? "\n" + products + "\n" : ""}\nМоля, свържете се с нас за уговаряне на получаването/транспорта.\n\nПоздрави,\nекип Данко Системс`,
  };
  const term = {
    subject: "Поръчка" + (no ? " №" + no : "") + " е в производство — очаквана дата",
    text: `Здравейте${person ? " " + person : ""},\n\nВашата поръчка${no ? " №" + no : ""}${o.clientNo ? " (Ваш № " + o.clientNo + ")" : ""} е в производство.\nОчаквана дата на готовност: ${o.deadline || "(попълни дата)"}.\n${products ? "\n" + products + "\n" : ""}\nЩе Ви уведомим, щом бъде готова за експедиция.\n\nПоздрави,\nекип Данко Системс`,
  };
  const { wrap, close } = erpDialog(`
    <h3>✉ Имейл до клиента</h3>
    <p class="hint" style="margin:0 0 8px">👤 Клиент: <b>${escapeHtml(o.clientName || "—")}</b>${con ? ` · 📇 ${escapeHtml(con.contact_person || "")}${con.phone ? " · ☎ " + escapeHtml(con.phone) : ""} · ${toMail ? escapeHtml(toMail) : '<span class="erp-warn">няма имейл в Контакти</span>'}` : (toMail ? " · " + escapeHtml(toMail) : ' · <span class="erp-warn">не е намерен в Контакти — попълни имейла ръчно</span>')}</p>
    <p class="hint" style="margin:0 0 8px">Избери какво да съобщим на клиента за заявка ${escapeHtml(no ? "№" + no : "")}:</p>
    ${o.ackMail && o.ackMail.at ? `<p class="hint" style="margin:0 0 8px">✓ Потвърждение „получена и планирана“ е изпратено на ${escapeHtml(erpDMY(String(o.ackMail.at).slice(0, 10)))}${o.ackMail.to ? " до " + escapeHtml(o.ackMail.to) : ""}.</p>` : ""}
    <div class="erp-dialog-actions" style="justify-content:flex-start;flex-wrap:wrap">
      <button class="btn" id="mo-ack">📥 Получена и планирана</button>
      <button class="btn" id="mo-term">📅 Кога ще е готова (срок)</button>
      <button class="btn btn-primary" id="mo-ready">✅ Готова е</button>
      <span class="spacer" style="flex:1"></span>
      <button class="btn" id="mo-cancel">Отказ</button>
    </div>`);
  const open = tpl => { close(); erpMailComposeDialog({ title: "✉ До клиента — заявка " + (no ? "№" + no : ""), to: toMail, subject: tpl.subject, text: tpl.text }); };
  wrap.querySelector("#mo-ack").addEventListener("click", () => { close(); erpMailOrderAck(o, { client: cl }); });
  wrap.querySelector("#mo-term").addEventListener("click", () => open(term));
  wrap.querySelector("#mo-ready").addEventListener("click", () => open(ready));
  wrap.querySelector("#mo-cancel").addEventListener("click", close);
}

/* ---------- Запитване за ТРАНСПОРТ ----------
   От фактура или заявка: маршрут, палети и тегло се попълват сами (от
   Транспорт/Опаковки), получателят се избира от Контактите (превозвачи). */
function erpMailContactsDatalist() {
  const list = (typeof CONTACTS !== "undefined" && CONTACTS || []).filter(c => c.email);
  return `<datalist id="mc-contacts">${list.map(c => `<option value="${escapeAttr(c.email)}">${escapeAttr((c.company || c.name || "") + (c.category ? " · " + c.category : ""))}</option>`).join("")}</datalist>`;
}
function erpMailTransportInquiry(o) {
  const tr = (o && o.transport) || {};
  const pal = (typeof erpDocAutoRows === "function") ? erpDocAutoRows(o) : [];
  const totKg = pal.reduce((s, p) => s + (erpToNum(p.weightKg) || 0), 0);
  const cnt = (o.pallets && o.pallets.length) || (tr.totalPackages || pal.length || "");
  const text = `Здравейте,

Молим за оферта за транспорт:

• Маршрут: ${tr.loadPlace || "Пловдив, България"} → ${tr.unloadPlace || ((o.client && [o.client.city, o.client.country].filter(Boolean).join(", ")) || "(попълни)")}
• Товар: ${cnt || "(бр.)"} палета${totKg ? ", общо ~" + erpNum(totKg) + " кг" : ""}
• Готовност за товарене: ${tr.loadDate || "(дата)"}
${tr.incoterms ? "• Условие: " + tr.incoterms + "\n" : ""}
Моля, посочете цена и срок за доставка.

Поздрави,
Данко Системс`;
  erpMailComposeDialog({
    title: "🚚 Запитване за транспорт" + (o.__ref || o.docNo ? " — " + (o.__ref || "фактура № " + o.docNo) : ""),
    to: "", subject: "Запитване за транспорт — Данко Системс",
    text, datalist: "mc-contacts",
  });
}

/* ---------- Заявка за МАТЕРИАЛИ до доставчик (от Покупка) ---------- */
async function erpMailSupplierRequest(o) {
  const items = (o.lines || [])
    .filter(l => l.name || l.article || l.code)
    .map(l => `• ${l.code ? l.code + " " : ""}${l.article || l.name || ""}${l.qty ? " — " + erpNum(l.qty) + (l.unit ? " " + l.unit : "") : ""}`)
    .join("\n");
  if (!items) { alert("Добави поне един ред (материал/артикул) в покупката."); return; }
  const rec = (typeof erpPartnerEmail === "function") ? await erpPartnerEmail("supplier", o.supplierId, o.supplierName) : null;
  const person = (rec && rec.person) || "";
  const text = `Здравейте${person ? " " + person : ""},

Молим за потвърждение и доставка на следните материали:

${items}

Моля, потвърдете наличност, единични цени и срок на доставка.

Поздрави,
Данко Системс`;
  erpMailComposeDialog({
    title: "✉ Заявка за материали → " + (o.supplierName || "доставчик"),
    to: (invc && invc.email) || (rec && rec.email) || "", subject: "Заявка за доставка на материали — Данко Системс",
    text, datalist: "mc-contacts",
  });
}

/* ---------- ✉ Мейли за фактура (Данко, 06.11.2026) ----------
   Списък на всички ИЗПРАТЕНИ по имейл фактури, групирани по клиент:
   № и тип на документа, кога е изпратен и на кой имейл (o.emailedAt /
   o.emailedTo се пишат при реално изпращане — Brevo потвърди). Отгоре на
   групата стои и ЗАПОМНЕНИЯТ имейл на клиента (extra_mails.lastTo) —
   този, който излиза сам при следващата фактура.
   ВАЖНО (Данко, 06.11.2026): отваря се В ЕКРАНА (в раздела, с „← Назад"),
   НЕ като изскачащ прозорец — справките и списъците не са диалози. */
async function erpInvMailsView(v, onBack) {
  if (!v) return;
  v.innerHTML = `<p class="erp-loading">Чета изпратените фактури…</p>`;
  try { if (typeof erpInvoices !== "undefined" && !erpInvoices && typeof erpLoadInvoices === "function") await erpLoadInvoices(); } catch (e) {}
  let lastTo = {};
  try {
    const { data } = await sb.from("app_config").select("data").eq("id", "extra_mails").maybeSingle();
    lastTo = (data && data.data && data.data.lastTo) || {};
  } catch (e) {}
  const sent = ((typeof erpInvoices !== "undefined" && erpInvoices) || []).filter(o => o.emailedAt);
  v.innerHTML = `
    <div class="erp-toolbar">
      <button class="btn btn-small" id="im-back">← Назад</button>
      <span class="erp-count"><b>✉ Мейли за фактура</b></span>
      <input type="search" id="im-q" placeholder="🔎 клиент / имейл / № фактура" style="flex:1;min-width:200px" />
      <span class="erp-count" id="im-count"></span>
    </div>
    <div id="im-out"></div>
    <p class="hint">Тук влиза всяка фактура, изпратена с „✉ Изпрати" през Системата (след потвърждение от пощата). „Запомнен" е фактурният имейл, който излиза сам при следващата фактура към клиента.</p>`;
  v.querySelector("#im-back").addEventListener("click", () => { if (typeof onBack === "function") onBack(); });
  const fmt = ts => ts ? new Date(ts).toLocaleString("bg-BG", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const paint = () => {
    const q = (v.querySelector("#im-q").value || "").trim().toLowerCase();
    const list = sent.filter(o => !q || `${(o.client && o.client.name) || ""} ${o.emailedTo || ""} ${o.docNo || ""}`.toLowerCase().includes(q));
    const by = new Map();
    list.forEach(o => { const c = (o.client && o.client.name) || "— без клиент —"; if (!by.has(c)) by.set(c, []); by.get(c).push(o); });
    const groups = [...by.entries()].map(([name, docs]) => {
      docs.sort((a, b) => String(b.emailedAt).localeCompare(String(a.emailedAt)));
      return { name, docs, last: docs[0].emailedAt };
    }).sort((a, b) => String(b.last).localeCompare(String(a.last)));
    v.querySelector("#im-count").textContent = `${groups.length} клиенти · ${list.length} изпратени`;
    v.querySelector("#im-out").innerHTML = groups.map(g => {
      const mem = lastTo[String(g.name).trim().toLowerCase()] || "";
      return `
      <h4 class="erp-group-head" style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline">${escapeHtml(g.name)}
        ${mem ? `<span class="erp-muted" style="font-size:12.5px;font-weight:400" title="Запомненият фактурен имейл на клиента — излиза сам при следващата фактура към него">запомнен: <b>${escapeHtml(mem)}</b></span>` : ""}</h4>
      <table class="report-table erp-table" style="margin-bottom:12px">
        <thead><tr><th>№</th><th>Тип</th><th>Дата на документа</th><th>Изпратена на</th><th>Имейл</th></tr></thead>
        <tbody>${g.docs.map(o => {
          const k = (typeof INV_KINDS !== "undefined" && INV_KINDS[o.kind]) || {};
          return `<tr>
          <td data-label="№"><b>${escapeHtml(o.docNo || "—")}</b></td>
          <td data-label="Тип">${escapeHtml(k.label || o.kind || "")}</td>
          <td data-label="Дата на документа">${(typeof erpDMY === "function") ? erpDMY(o.issueDate) : escapeHtml(o.issueDate || "")}</td>
          <td data-label="Изпратена на">${fmt(o.emailedAt)}</td>
          <td data-label="Имейл">${escapeHtml(o.emailedTo || "—")}</td>
        </tr>`; }).join("")}</tbody>
      </table>`;
    }).join("") || `<p class="report-empty">Няма изпратени фактури${q ? " по това търсене" : " още"}. Фактурата влиза тук, щом бъде изпратена с „✉ Изпрати" (от списъка във Фактуриране или при издаване).</p>`;
  };
  v.querySelector("#im-q").addEventListener("input", paint);
  paint();
}

/* ---------- ✉ Напомняне за плащане (Вземания) — Данко, 20.11.2026 ----------
   От реда на неплатено вземане: готово ЛЮБЕЗНО напомнително писмо до СЪЩИЯ
   имейл, на който е пратена фактурата при издаване (емайлът на фактурата →
   запомненият на клиента → ролята „получава фактури"). Прикача копие на
   фактурата, когато я намери. След реално изпращане бележи на вземането
   кога и на кого е напомнено. */
async function erpRecvRemindMail(p, onDone, group) {
  if (!p || p.paid) return;
  // Отбелязани с ✓ няколко фактури на клиента → ЕДНО писмо, което описва всичките.
  const list = (Array.isArray(group) && group.length > 1) ? group : [p];
  const multi = list.length > 1;
  try { if (typeof erpInvoices !== "undefined" && !erpInvoices && typeof erpLoadInvoices === "function") await erpLoadInvoices(); } catch (e) {}
  // Фактурата на вземането: по връзката (srcInvoiceId), а старите/импортираните
  // вземания без връзка — по НОМЕРА на фактурата (водещите нули не пречат).
  const normNo = x => String(x == null ? "" : x).trim().replace(/^0+/, "");
  const invFor = r => {
    if (!r || typeof erpInvoices === "undefined" || !erpInvoices) return null;
    return (r.srcInvoiceId != null && erpInvoices.find(o => String(o.id) === String(r.srcInvoiceId)))
      || (normNo(r.invoiceNo) && erpInvoices.find(o => normNo(o.docNo) === normNo(r.invoiceNo)))
      || null;
  };
  const inv = invFor(p);
  const clientKey = p.client || "";
  // Имейлът: 1) на който е пратена фактурата; 2) запомненият фактурен на клиента;
  // 3) ролята „получава фактури" от картона; 4) контактът на клиента.
  let to = "";
  for (const r of list) { const i = invFor(r); if (i && i.emailedTo) { to = i.emailedTo; break; } }
  // Няма ли я точната фактура — имейлът от ПОСЛЕДНАТА изпратена фактура на клиента.
  if (!to && typeof erpInvoices !== "undefined" && erpInvoices) {
    const nc = s => String(s || "").toLowerCase().replace(/[^a-zа-я0-9]+/gi, "");
    const mine = erpInvoices.filter(o => o.emailedTo && nc(o.client && o.client.name) === nc(clientKey))
      .sort((a, c) => String(c.emailedAt || "").localeCompare(String(a.emailedAt || "")));
    if (mine[0]) to = mine[0].emailedTo;
  }
  if (!to) { try { to = await erpMailLastToGet(clientKey); } catch (e) {} }
  if (!to && typeof compInvoiceEmail === "function") { try { const r = await compInvoiceEmail(inv && inv.clientId, clientKey); if (r && r.email) to = r.email; } catch (e) {} }
  if (!to && typeof erpPartnerEmail === "function") { try { const r = await erpPartnerEmail("customer", inv && inv.clientId, clientKey); if (r && r.email) to = r.email; } catch (e) {} }
  const en = /[A-Za-z]/.test(clientKey) && !/[А-Яа-я]/.test(clientKey);
  const num2 = n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString(en ? "en-GB" : "bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtD = d => (typeof erpDMY === "function") ? erpDMY(d) : (d || "");
  const today = new Date().toISOString().slice(0, 10);
  const paidOf = r => (r.payments || []).reduce((s, x) => s + (Number(String(x.amount).replace(",", ".")) || 0), 0);
  const leftOf = r => Math.round(((Number(String(r.amount).replace(",", ".")) || 0) - paidOf(r)) * 100) / 100;
  const overdueOf = r => r.dueDate && r.dueDate < today ? Math.round((new Date(today) - new Date(r.dueDate)) / 864e5) : 0;
  const paidPart = paidOf(p), left = leftOf(p), overdueDays = overdueOf(p);
  const s = (typeof ERP_SELLER !== "undefined" && ERP_SELLER) || {};
  const sEn = (en && typeof ERP_SELLER_EN !== "undefined" && ERP_SELLER_EN) || s;
  const bank = (en ? sEn : s).iban ? (en
    ? `\nBank details: IBAN ${(sEn.iban || s.iban)}${(sEn.bic || s.bic) ? " · BIC " + (sEn.bic || s.bic) : ""}`
    : `\nПлащане по банка: IBAN ${s.iban}${s.bic ? " · BIC " + s.bic : ""}`) : "";
  const dueTxt = en
    ? (p.dueDate ? (overdueDays > 0 ? `was due on ${fmtD(p.dueDate)} (${overdueDays} days ago)` : `is due on ${fmtD(p.dueDate)}`) : "is awaiting payment")
    : (p.dueDate ? (overdueDays > 0 ? `е с падеж ${fmtD(p.dueDate)} (изтекъл преди ${overdueDays} дни)` : `е с падеж ${fmtD(p.dueDate)}`) : "очаква плащане");
  const partTxt = paidPart > 0
    ? (en ? `\nWe have received ${num2(paidPart)} EUR so far; the outstanding balance is ${num2(left)} EUR.` : `\nДо момента по нея са получени ${num2(paidPart)} EUR; остатъкът за плащане е ${num2(left)} EUR.`)
    : "";
  const nums = list.map(r => r.invoiceNo || "—").join(", ");
  const total = Math.round(list.reduce((su, r) => su + leftOf(r), 0) * 100) / 100;
  const subject = en
    ? `Kind payment reminder — ${multi ? "invoices No " + nums : "invoice No " + (p.invoiceNo || "")} — DANKO SYSTEMS Ltd.`
    : `Любезно напомняне за плащане — ${multi ? "фактури № " + nums : "фактура № " + (p.invoiceNo || "")} — ${s.name || "Данко Системс"}`;
  // Ред за всяка фактура при групово напомняне: №, дата, падеж/просрочие, платено, остатък.
  const lineOf = r => {
    const od = overdueOf(r), pp = paidOf(r), lf = leftOf(r);
    const due = en
      ? (r.dueDate ? (od > 0 ? `due ${fmtD(r.dueDate)} (overdue by ${od} days)` : `due ${fmtD(r.dueDate)}`) : "awaiting payment")
      : (r.dueDate ? (od > 0 ? `падеж ${fmtD(r.dueDate)} (изтекъл преди ${od} дни)` : `падеж ${fmtD(r.dueDate)}`) : "очаква плащане");
    const part = pp > 0 ? (en ? `, received so far ${num2(pp)} EUR` : `, получени до момента ${num2(pp)} EUR`) : "";
    return en
      ? `• Invoice No ${r.invoiceNo || "—"}${r.docDate ? ` dated ${fmtD(r.docDate)}` : ""} — ${num2(r.amount)} EUR, ${due}${part}; outstanding: ${num2(lf)} EUR`
      : `• Фактура № ${r.invoiceNo || "—"}${r.docDate ? ` от ${fmtD(r.docDate)}` : ""} — ${num2(r.amount)} EUR, ${due}${part}; остатък: ${num2(lf)} EUR`;
  };
  const text = multi ? (en
    ? `Dear Sir or Madam,

May we kindly remind you of the following invoices awaiting payment:

${list.map(lineOf).join("\n")}

Total outstanding: ${num2(total)} EUR.

We know that our clients value our work and the effort we put into every order, so we are sure this is simply an oversight.

If the payment has already been arranged, please accept our thanks and kindly disregard this message.${bank}

Best regards,
DANKO SYSTEMS Ltd.`
    : `Здравейте,

Позволяваме си любезно да Ви напомним за следните фактури, които очакват плащане:

${list.map(lineOf).join("\n")}

Общо за плащане: ${num2(total)} EUR.

Знаем, че нашите клиенти ценят нашия труд и усилията, които влагаме във всяка поръчка, затова сме сигурни, че става въпрос за пропуск.

Ако плащането вече е наредено, моля приемете нашите благодарности и не обръщайте внимание на това писмо.${bank}

Поздрави,
екип ${s.name || "Данко Системс"}`) : en
    ? `Dear Sir or Madam,

May we kindly remind you that invoice No ${p.invoiceNo || ""}${p.docDate ? ` dated ${fmtD(p.docDate)}` : ""}, amounting to ${num2(p.amount)} EUR, ${dueTxt}.${partTxt}

We know that our clients value our work and the effort we put into every order, so we are sure this is simply an oversight.

If the payment has already been arranged, please accept our thanks and kindly disregard this message.${bank}

Best regards,
DANKO SYSTEMS Ltd.`
    : `Здравейте,

Позволяваме си любезно да Ви напомним, че фактура № ${p.invoiceNo || ""}${p.docDate ? ` от ${fmtD(p.docDate)}` : ""}, на стойност ${num2(p.amount)} EUR, ${dueTxt}.${partTxt}

Знаем, че нашите клиенти ценят нашия труд и усилията, които влагаме във всяка поръчка, затова сме сигурни, че става въпрос за пропуск.

Ако плащането вече е наредено, моля приемете нашите благодарности и не обръщайте внимание на това писмо.${bank}

Поздрави,
екип ${s.name || "Данко Системс"}`;
  // Копие на фактурата — когато я намерим (не е задължително за напомнянето).
  let attachments = [];
  if (typeof erpInvPdfBase64 === "function") {
    for (const r of list) {
      const i = invFor(r);
      if (!i) continue;
      try {
        const b64 = await erpInvPdfBase64(i);
        if (b64) attachments.push({ name: (en ? "Invoice" : "Faktura") + "-" + String(i.docNo || r.invoiceNo || "").replace(/[^\w.-]+/g, "_") + ".pdf", content: b64 });
      } catch (e) {}
    }
  }
  const extra = await erpMailExtraGet(clientKey).catch(() => []);
  erpMailComposeDialog({
    clientKey, extra, attachments,
    title: "✉ Напомняне за плащане — " + (multi ? list.length + " фактури (№ " + nums + ")" : "ф. № " + (p.invoiceNo || "—")) + " → " + (clientKey || "клиента") + (en ? " (EN)" : ""),
    to, subject, text,
    onSent: async toV => {
      try {
        const when = new Date().toISOString();
        list.forEach(r => { r.remindedAt = when; r.remindedTo = toV || ""; });
        if (typeof erpRecvSave === "function") await erpRecvSave();
        if (typeof onDone === "function") onDone();
      } catch (e) { console.warn("бележка за напомняне:", e); }
    },
  });
}
