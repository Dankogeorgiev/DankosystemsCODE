/* Данко Системс — „🔍 Намери код с AI“ (по Данко, 14.12.2026).
   Работникът/офисът описва детайла: клиент, дебелина в мм, ламарина или
   тръба, как мисли, че се казва — и/или КАЧВА СНИМКА на детайла.
   Търсенето е на два етапа:
   1) МЕСТНО стесняване (без мрежа): продуктите се точкуват по клиента
      (owner_client), думите от описанието, вида (тръба/ламарина) и
      дебелината (от името и от материалите в рецептата) + наученото от
      псевдонимите. Числата са си наши — AI не решава сам от нулата.
   2) AI през СЪЩЕСТВУВАЩАТА Edge функция „assistant“ (ключът стои в
      Supabase, не в браузъра):
      • със СНИМКА: чертежите на най-добрите кандидати се рисуват на
        картинки в браузъра (снимки направо; PDF през pdf.js — същата
        машина като миниатюрите в Цехове) и Claude ги СРАВНЯВА ПО ФОРМА
        със снимката → връща най-сходните с увереност и защо;
      • без снимка: Claude подбира от списъка с кандидати по описанието
        (разговорен български, правописни волности) — само кодове ОТ
        списъка, нищо измислено.
   Резултатите са с код-котва (dp-code) — посочваш и виждаш чертежа.
   openFindCode(prefill, onPick) се вика от ПЪЛНЕЖ (бутончетата 🤖 до
   полето за код) и може да се закачи на всеки екран. При избор с клиент
   + описание се учи псевдоним (както заприходяването в ПЪЛНЕЖ). */

const FC_MAX_VISION = 16;    // максимум чертежи в едно AI сравнение
const FC_MAX_TEXT = 60;      // максимум кандидати в текстовото търсене

/* ---------- Нормализации и точкуване (местни, без мрежа) ---------- */
function fcNorm(s) {
  return String(s == null ? "" : s).toLowerCase().replace(/х/g, "x").replace(/,/g, ".").replace(/\s+/g, " ").trim();
}
/* Имената на материалите от рецептата (само първото ниво — за дебелината). */
function fcMatHay(p) {
  try {
    return ((ERP.linesByProduct && ERP.linesByProduct[p.id]) || [])
      .map(l => (l.material_id && ERP.matById && ERP.matById[l.material_id]) ? ERP.matById[l.material_id].name : "")
      .filter(Boolean).join(" · ");
  } catch (e) { return ""; }
}
function fcThickRe(th) {
  const t = fcNorm(th).replace(/мм|mm/g, "").trim();
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return null;
  const alt = t.includes(".") ? t.replace(".", "[.,]") : t + "([.,]0)?";
  return new RegExp("(^|[^0-9.,])" + alt + "(\\s*(мм|mm))?([^0-9]|$)", "i");
}
/* Точки за продукт срещу запитването. Връща само s > 0. */
function fcPool(q) {
  const prods = (typeof ERP !== "undefined" && ERP.products) || [];
  const qc = fcNorm(q.client);
  const toks = fcNorm(q.name).split(" ").filter(w => w.length >= 3);
  const re = fcThickRe(q.thick);
  // Наученото (псевдонимите) — най-силният сигнал.
  let learnedId = null;
  if (qc && typeof erpAIAliasFind === "function") {
    try { learnedId = erpAIAliasFind(null, q.client, q.name) || null; } catch (e) {}
  }
  const out = [];
  prods.forEach(p => {
    let s = 0;
    const pn = fcNorm(p.name);
    const pc = fcNorm(p.owner_client);
    if (qc) { if (pc && (pc.includes(qc) || qc.includes(pc))) s += 5; else if (pc) s -= 2; }
    toks.forEach(w => { if (pn.includes(w)) s += 2; });
    const isTube = /тръб/.test(pn);
    if (q.kind === "тръба") s += isTube ? 2 : -5;
    if (q.kind === "ламарина") s += isTube ? -5 : 1;
    if (re && re.test(pn + " " + fcNorm(fcMatHay(p)))) s += 3;
    if (learnedId && String(p.id) === String(learnedId)) s += 8;
    if (s > 0) out.push({ p, s, learned: learnedId && String(p.id) === String(learnedId) });
  });
  out.sort((a, b) => b.s - a.s || String(a.p.code || "").localeCompare(String(b.p.code || "")));
  return out;
}

/* ---------- Картинки: снимка/чертеж → малък JPEG (base64) ---------- */
function fcImgToJpeg(src, max) {
  return new Promise((ok, bad) => {
    const im = new Image();
    im.onload = () => {
      try {
        const sc = Math.min(1, max / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round((im.naturalWidth || 1) * sc));
        c.height = Math.max(1, Math.round((im.naturalHeight || 1) * sc));
        const x = c.getContext("2d");
        x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
        x.drawImage(im, 0, 0, c.width, c.height);
        ok(c.toDataURL("image/jpeg", 0.82));
      } catch (e) { bad(e); }
    };
    im.onerror = () => bad(new Error("картинката не се зареди"));
    im.src = src;
  });
}
async function fcFileToJpeg(file, max) {
  const bu = URL.createObjectURL(file);
  try { return await fcImgToJpeg(bu, max); } finally { try { URL.revokeObjectURL(bu); } catch (e) {} }
}
async function fcUrlToJpeg(url, max) {
  const res = await fetch(url);
  const blob = await res.blob();
  const bu = URL.createObjectURL(blob);
  try { return await fcImgToJpeg(bu, max); } finally { try { URL.revokeObjectURL(bu); } catch (e) {} }
}
/* PDF чертеж → картинка (стр. 1), през същия pdf.js като миниатюрите в Цехове. */
async function fcPdfToJpeg(url, max) {
  if (typeof abkPdfJs !== "function") throw new Error("pdf.js не е наличен");
  const lib = await abkPdfJs();
  const pdf = await lib.getDocument({ url }).promise;
  try {
    const page = await pdf.getPage(1);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: max / Math.max(v1.width, v1.height) });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: x, viewport: vp }).promise;
    return c.toDataURL("image/jpeg", 0.82);
  } finally { try { pdf.destroy(); } catch (e) {} }
}
function fcImgBlock(dataUrl) {
  const i = String(dataUrl).indexOf(",");
  const meta = String(dataUrl).slice(0, i);
  const mm = meta.match(/^data:([^;]+)/);
  return { type: "image", source: { type: "base64", media_type: (mm && mm[1]) || "image/jpeg", data: String(dataUrl).slice(i + 1) } };
}
function fcKindOf(d) {
  const t = String(d.type || "").toLowerCase(), u = String(d.url || d.name || "").toLowerCase().split("?")[0];
  if (t.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/.test(u)) return "image";
  if (t === "application/pdf" || /\.pdf$/.test(u)) return "pdf";
  return "other";
}
/* Чертежите на няколко продукта наведнъж (products.drawings). */
async function fcDrawings(pids) {
  const map = {};
  for (let i = 0; i < pids.length; i += 100) {
    try {
      const { data } = await sb.from("products").select("id,drawings").in("id", pids.slice(i, i + 100)).not("drawings", "is", null);
      (data || []).forEach(p => {
        const l = (Array.isArray(p.drawings) ? p.drawings : []).filter(d => d && d.url);
        if (l.length) map[p.id] = l;
      });
    } catch (e) {}
  }
  return map;
}

/* ---------- Викане на Claude през assistant функцията ---------- */
async function fcAI(payload) {
  const cfg = window.DANKO_CONFIG || {};
  let token = cfg.SUPABASE_ANON_KEY;
  try { const { data } = await sb.auth.getSession(); if (data && data.session && data.session.access_token) token = data.session.access_token; } catch (e) {}
  const res = await fetch(cfg.SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    body: JSON.stringify(payload),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error) throw new Error(j.error);
  return j;   // { text, parsed }
}

/* ---------- Екранчето ---------- */
function openFindCode(prefill, onPick) {
  prefill = prefill || {};
  const clients = [...new Set(((typeof ERP !== "undefined" && ERP.products) || [])
    .map(p => String(p.owner_client || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
  const { wrap, close } = erpDialog(`
    <h3>🔍 Намери код с AI</h3>
    <p class="hint" style="margin:0 0 8px">Опиши каквото знаеш — всяко поле стеснява търсенето. Най-силно работи СНИМКАТА: Claude сравнява формата ѝ с чертежите на кандидатите. Посочиш ли код в резултата — виждаш чертежа му.</p>
    <div class="fc-form">
      <label>Клиент<input type="text" id="fc-client" list="fc-clients" value="${escapeAttr(prefill.client || "")}" placeholder="за кого е" /></label>
      <label>Дебелина, мм<input type="text" id="fc-thick" value="${escapeAttr(prefill.thick || "")}" placeholder="напр. 3" style="width:90px" /></label>
      <label>Вид<select id="fc-kind">
        <option value="">— не знам —</option>
        <option value="ламарина" ${prefill.kind === "ламарина" ? "selected" : ""}>Ламарина (лист)</option>
        <option value="тръба" ${prefill.kind === "тръба" ? "selected" : ""}>Тръба</option>
      </select></label>
      <label class="fc-wide">Как се казва / какво е<input type="text" id="fc-name" value="${escapeAttr(prefill.name || "")}" placeholder="напр. планка със 4 отвора, конзола, капак…" /></label>
      <label class="fc-photo-lbl">📷 Снимка на детайла
        <input type="file" id="fc-photo" accept="image/*" capture="environment" hidden />
        <span class="btn btn-small" id="fc-photo-btn">📷 Качи / снимай</span>
        <img id="fc-photo-prev" hidden alt="" />
        <span class="erp-muted" id="fc-photo-nm" style="font-size:11.5px"></span>
      </label>
    </div>
    <div class="erp-dialog-actions" style="margin-top:6px">
      <button class="btn btn-primary" id="fc-go">🔍 Търси</button>
      <span id="fc-status" class="erp-muted"></span>
      <span class="spacer"></span>
      <button class="btn" id="fc-close">Затвори</button>
    </div>
    <div id="fc-results"></div>
    <datalist id="fc-clients">${clients.map(c => `<option value="${escapeAttr(c)}"></option>`).join("")}</datalist>`);
  wrap.querySelector(".erp-dialog-box").classList.add("erp-dialog-wide");
  wrap.querySelector("#fc-close").addEventListener("click", close);

  // От началния екран каталогът може още да не е зареден — дърпаме го отзад
  // и допълваме списъка с клиентите, щом дойде.
  if (typeof erpEnsureLoaded === "function") {
    try {
      erpEnsureLoaded().then(() => {
        const dl = wrap.querySelector("#fc-clients");
        if (dl && !dl.children.length) {
          const cs = [...new Set(((typeof ERP !== "undefined" && ERP.products) || [])
            .map(p => String(p.owner_client || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "bg"));
          dl.innerHTML = cs.map(c => `<option value="${escapeAttr(c)}"></option>`).join("");
        }
      }).catch(() => {});
    } catch (e) {}
  }

  let photoData = null;   // JPEG dataURL на качената снимка
  const photoInp = wrap.querySelector("#fc-photo");
  wrap.querySelector("#fc-photo-btn").addEventListener("click", () => photoInp.click());
  photoInp.addEventListener("change", async () => {
    const f = photoInp.files && photoInp.files[0];
    if (!f) return;
    try {
      photoData = await fcFileToJpeg(f, 1000);
      const pv = wrap.querySelector("#fc-photo-prev");
      pv.src = photoData; pv.hidden = false;
      wrap.querySelector("#fc-photo-nm").textContent = f.name || "снимка";
    } catch (e) { alert("Снимката не се прочете: " + (e.message || e)); }
  });
  // 📷 prefill.camera: на телефон/таблет камерата се пуска ДИРЕКТНО при отваряне
  // (Данко, 14.12.2026). Работи, защото сме още в жеста на цъкването.
  if (prefill.camera) { try { photoInp.click(); } catch (e) {} }

  const status = t => { const el = wrap.querySelector("#fc-status"); if (el) el.textContent = t || ""; };
  const resBox = wrap.querySelector("#fc-results");

  const q = () => ({
    client: wrap.querySelector("#fc-client").value.trim(),
    thick: wrap.querySelector("#fc-thick").value.trim(),
    kind: wrap.querySelector("#fc-kind").value,
    name: wrap.querySelector("#fc-name").value.trim(),
  });

  /* Един ред-резултат. thumb е по избор (при визуалното търсене го имаме). */
  const resRow = (p, conf, why, learned, thumb) => `
    <div class="fc-res">
      ${thumb ? `<img class="fc-thumb" src="${thumb}" alt="" />` : ""}
      <div class="fc-res-main">
        <div>${conf ? `<span class="fc-conf fc-conf-${conf === "висока" ? "hi" : conf === "средна" ? "mid" : "lo"}">${escapeHtml(conf)}</span>` : ""}
          ${learned ? "⭐" : ""}<span class="dp-code fc-code" data-code="${escapeAttr(p.code || "")}">${escapeHtml(p.code || "?")}</span>
          <span class="fc-nm">${escapeHtml(p.name || "")}</span>
          ${p.owner_client ? `<span class="fc-cl">· ${escapeHtml(p.owner_client)}</span>` : ""}</div>
        ${why ? `<div class="fc-why">${escapeHtml(why)}</div>` : ""}
      </div>
      <button type="button" class="btn btn-small btn-primary fc-pick" data-code="${escapeAttr(p.code || "")}" data-pid="${escapeAttr(String(p.id))}">${onPick ? "✓ Избери" : "📋 Копирай"}</button>
    </div>`;

  const showResults = html => {
    resBox.innerHTML = html;
    resBox.querySelectorAll(".fc-pick").forEach(b => b.addEventListener("click", async () => {
      const code = b.dataset.code;
      const p = ((typeof ERP !== "undefined" && ERP.prodById) || {})[b.dataset.pid] || { id: b.dataset.pid, code };
      // 🧠 Учене: клиент + описание → този код (както при заприходяване в ПЪЛНЕЖ).
      const qq = q();
      if (qq.client && qq.name && typeof erpAILearnAliases === "function") {
        try { erpAILearnAliases(null, qq.client, [{ code: qq.name, productId: p.id, clientName: qq.client }]).catch(() => {}); } catch (e) {}
      }
      if (onPick) { onPick(code, p); close(); return; }
      try { await navigator.clipboard.writeText(code); b.textContent = "✓ копиран"; }
      catch (e) { prompt("Кодът (копирай го):", code); }
    }));
  };

  wrap.querySelector("#fc-go").addEventListener("click", async () => {
    const qq = q();
    if (!photoData && qq.name.length < 3 && !qq.client) {
      alert("Попълни поне клиента или дума от името — или качи снимка + клиент.");
      return;
    }
    const go = wrap.querySelector("#fc-go");
    go.disabled = true;
    resBox.innerHTML = "";
    try {
      if (typeof erpEnsureLoaded === "function") { try { await erpEnsureLoaded(); } catch (e) {} }
      if (typeof erpAILoadAliases === "function") { try { await erpAILoadAliases(); } catch (e) {} }
      status("стеснявам кандидатите…");
      const pool = fcPool(qq);
      if (!pool.length) {
        showResults(`<p class="hint">Нищо не пасва на описаното. Пробвай с по-малко полета (само клиент, само дума от името) или провери изписването.</p>`);
        return;
      }
      if (photoData) await fcVisionSearch(qq, pool, { status, showResults, resRow });
      else await fcTextSearch(qq, pool, { status, showResults, resRow });
    } catch (e) {
      status("");
      showResults(`<p class="hint" style="background:#fee2e2;color:#991b1b;padding:8px 10px;border-radius:8px">Грешка: ${escapeHtml(e.message || String(e))}</p>`);
    } finally { go.disabled = false; status(""); }

    /* --- Търсене СЪС СНИМКА: чертежите на кандидатите → Claude vision --- */
    async function fcVisionSearch(qq, pool, ui) {
      // Само кандидати С ЧЕРТЕЖ (индексът на draw-preview знае кои са).
      if (window.DrawPreview && DrawPreview.ensure) { try { await DrawPreview.ensure(); } catch (e) {} }
      const by = (window.DrawPreview && DrawPreview.byCode) || {};
      const dpKey = code => String(code == null ? "" : code).trim().toLowerCase().replace(/\s+/g, " ");
      const withDraw = pool.filter(c => by[dpKey(c.p.code)]);
      if (!withDraw.length) {
        await fcTextSearch(qq, pool, ui, "Никой от кандидатите няма качен чертеж — сравних само по описанието:");
        return;
      }
      const cands = withDraw.slice(0, FC_MAX_VISION).map(c => c.p);
      ui.status(`тегля чертежите на ${cands.length} кандидата…`);
      const draws = await fcDrawings(cands.map(p => p.id).filter(Boolean));
      const items = [];
      for (let i = 0; i < cands.length; i++) {
        const p = cands[i];
        const list = draws[p.id] || [];
        const img = list.find(d => fcKindOf(d) === "image"), pdf = list.find(d => fcKindOf(d) === "pdf");
        if (!img && !pdf) continue;
        ui.status(`рисувам чертежите… (${items.length + 1}/${cands.length})`);
        try {
          const du = img ? await fcUrlToJpeg(img.url, 700) : await fcPdfToJpeg(pdf.url, 700);
          items.push({ p, thumb: du });
        } catch (e) { /* проблемен чертеж — прескачаме го */ }
      }
      if (!items.length) {
        await fcTextSearch(qq, pool, ui, "Чертежите на кандидатите не се отвориха — сравних само по описанието:");
        return;
      }
      ui.status(`Claude сравнява снимката с ${items.length} чертежа…`);
      const content = [
        { type: "text", text: "СНИМКА на търсения детайл:" },
        fcImgBlock(photoData),
      ];
      items.forEach((it, i) => {
        content.push({ type: "text", text: `Кандидат ${i + 1}: код ${it.p.code || "?"} — ${it.p.name || ""}${it.p.owner_client ? " (клиент: " + it.p.owner_client + ")" : ""}` });
        content.push(fcImgBlock(it.thumb));
      });
      content.push({ type: "text", text: "Кои кандидати са най-сходни ПО ФОРМА със снимката? Извикай rank_matches (до 5, от най-сходния). Ако никой не прилича — празен списък." });
      const j = await fcAI({
        model: "claude-sonnet-5", max_tokens: 1500,
        system: "Ти сравняваш СНИМКА на метален детайл с ЧЕРТЕЖИ на детайли-кандидати от каталога на металообработваща фирма. Гледай ФОРМАТА: контур, пропорции, отвори (брой и разположение), изрези, прегъвки. Цветът, фонът, отблясъците и качеството на снимката НЯМАТ значение. Чертежът е технически (2D проекции) — съпоставяй проекциите с формата от снимката. Отговаряй САМО чрез инструмента rank_matches, на български.",
        tools: [{
          name: "rank_matches",
          description: "Класира кандидатите по визуално сходство със снимката.",
          input_schema: {
            type: "object",
            properties: {
              matches: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    idx: { type: "integer", description: "Номерът на кандидата (1, 2, …)" },
                    confidence: { type: "string", enum: ["висока", "средна", "ниска"] },
                    why: { type: "string", description: "Кратко, по какво личи сходството/разликата" },
                  },
                  required: ["idx", "confidence"],
                },
              },
            },
            required: ["matches"],
          },
        }],
        tool_choice: { type: "tool", name: "rank_matches" },
        messages: [{ role: "user", content }],
      });
      const matches = ((j.parsed && j.parsed.matches) || []).filter(m => items[Number(m.idx) - 1]);
      const used = new Set();
      let html = matches.map(m => {
        const it = items[Number(m.idx) - 1];
        used.add(String(it.p.id));
        return ui.resRow(it.p, m.confidence, m.why, false, it.thumb);
      }).join("");
      if (!html) html = `<p class="hint">Claude не откри убедително сходство между снимката и чертежите на кандидатите. Пробвай друга снимка (отгоре, на равен фон) или добави дума от името.</p>`;
      else html = `<h4 class="erp-group-head">📷 По снимката (сравнени ${items.length} чертежа)</h4>` + html;
      const extra = pool.filter(c => !used.has(String(c.p.id))).slice(0, 4);
      if (extra.length) html += `<h4 class="erp-group-head">Още кандидати по описанието</h4>` + extra.map(c => ui.resRow(c.p, "", "", c.learned)).join("");
      ui.showResults(html);
    }

    /* --- Търсене БЕЗ снимка: Claude подбира от списъка по описанието --- */
    async function fcTextSearch(qq, pool, ui, note) {
      const top = pool.slice(0, FC_MAX_TEXT);
      ui.status("Claude подбира по описанието…");
      const lines = top.map((c, i) => `${i + 1}. ${c.p.code || "?"} · ${c.p.name || ""} · клиент: ${c.p.owner_client || "—"}${fcMatHay(c.p) ? " · материали: " + fcMatHay(c.p) : ""}`);
      const j = await fcAI({
        max_tokens: 1000,
        system: "Подбираш кой каталожен код отговаря на описание от работник в металообработваща фирма (разговорен български, възможни правописни волности). Връщай САМО кодове от дадения СПИСЪК С КАНДИДАТИ — никакви измислени. Отговаряй само чрез инструмента pick_codes, до 5 кода от най-вероятния надолу; ако никой не пасва — празен списък.",
        tools: [{
          name: "pick_codes",
          description: "Избира най-вероятните кодове от списъка с кандидати.",
          input_schema: {
            type: "object",
            properties: {
              matches: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    code: { type: "string" },
                    confidence: { type: "string", enum: ["висока", "средна", "ниска"] },
                    why: { type: "string" },
                  },
                  required: ["code"],
                },
              },
            },
            required: ["matches"],
          },
        }],
        tool_choice: { type: "tool", name: "pick_codes" },
        messages: [{
          role: "user", content:
            `ОПИСАНИЕ: ${qq.name || "—"}\nКлиент: ${qq.client || "—"}\nДебелина: ${qq.thick || "—"} мм\nВид: ${qq.kind || "—"}\n\nКАНДИДАТИ:\n${lines.join("\n")}\n\nИзвикай pick_codes.`,
        }],
      });
      const byCode = {};
      top.forEach(c => { byCode[fcNorm(c.p.code)] = c; });
      const matches = ((j.parsed && j.parsed.matches) || []).map(m => ({ m, c: byCode[fcNorm(m.code)] })).filter(x => x.c);
      const used = new Set();
      let html = matches.map(x => { used.add(String(x.c.p.id)); return ui.resRow(x.c.p, x.m.confidence || "", x.m.why || "", x.c.learned); }).join("");
      if (html) html = `<h4 class="erp-group-head">🤖 ${escapeHtml(note || "По описанието")}</h4>` + html;
      const extra = pool.filter(c => !used.has(String(c.p.id))).slice(0, 5);
      if (extra.length) html += `<h4 class="erp-group-head">${html ? "Още кандидати" : "Най-близки по точките (AI не посочи друго)"}</h4>` + extra.map(c => ui.resRow(c.p, "", "", c.learned)).join("");
      if (!html) html = `<p class="hint">Няма близки кандидати. Пробвай с по-малко полета или друго изписване.</p>`;
      ui.showResults(html);
    }
  });
}

/* ---------- Закачане по екраните ---------- */
/* На устройство с пръст (телефон/таблет) камерата се пуска направо. */
function fcTouchCam() { return "ontouchstart" in window || (navigator.maxTouchPoints || 0) > 0; }

/* Бутонът на НАЧАЛНИЯ екран (Данко, 14.12.2026): отваря търсенето;
   на телефон/таблет направо пуска камерата за снимка на детайла. */
(function fcWireMainBtn() {
  const b = document.getElementById("btn-findcode");
  if (!b || b._fcWired) return;
  b._fcWired = true;
  b.addEventListener("click", () => openFindCode({ camera: fcTouchCam() }, null));
})();
