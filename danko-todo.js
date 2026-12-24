/* Данко Системс — 📝 Личните To do списъци (под „Добре дошли" + плаващ бутон).
   ВСЕКИ офис профил (isAdmin) има СВОЙ списък и вижда САМО него.
   Хранилище: app_config id = "todo_<имейл>" (исторически: Данко → danko_todo,
   Григор → todo_grigor). Формат: { items: [{id, t, done, at, from?, byCfg?, orig?, notified?,
   sent?, link?, toCfg?, due?, files?}] }. files = [{name, url, path, size, type}] —
   прикачените файлове (📎, v1249; качват се в кофата „drawings", папка todo/<списък>/;
   при възложена задача се огледват и в другия ѝ край). link връзва задачата при човека с реда „→ Име: …“ при
   възложителя (отметне ли я човекът, отмята се и при възложителя); due = ГГГГ-ММ-ДД
   (идва от Claude в чата: „напомни ми в петък…“). В СЪЩИТЕ списъци пише и Claude
   (MCP: add_todo / complete_todo / delete_todo) — форматът там е огледало на този файл.

   ЗАПИСЪТ Е ПО ЕДИН РЕД (todoMutate): чете се пресният списък, променя се само
   нужният ред и се записва условно (по updated_at); при разминаване — наново.
   Така ред, добавен междувременно от чата или от колега, не се губи.

   ВЪЗЛАГАНЕ (само Данко, Григор и Миро): пишеш „Кажи на Юлия да оправи
   крепежите на ЕГТ" → в списъка на Юлия излиза „от Данко: Юлия, моля те
   оправи крепежите на ЕГТ". Когато тя го отметне, при възложителя излиза
   „✔ Юлия свърши: …". Екраните се опресняват сами на 5 минути + бутон ↻. */

let TODO_ITEMS = null;

const TODO_PEOPLE = {
  // boss: true = възлага на ВСИЧКИ („Кажи на Х да…"); assignTo: [имейли] =
  // възлага САМО на изброените (Таня → Данко, по Данко 04.11.2026).
  "dankog@gmail.com":                { cfg: "danko_todo",  name: "Данко",    boss: true },
  "grigor.baykov@dankosystems.com":  { cfg: "todo_grigor", name: "Григор",   boss: true },
  "miroslav.pilev@dankosystems.com": { cfg: "todo_miro",   name: "Миро",     boss: true },
  "danko.orders@gmail.com":          { cfg: "todo_julia",  name: "Деси" },   // Деси пое акаунта (23.11.2026); конфигът остава същият
  "office@dankosystems.com":         { cfg: "todo_krisi",  name: "Таня", assignTo: ["dankog@gmail.com"] },   // Таня пое офиса (списъкът е същият конфиг)
};
function todoMe() {
  if (typeof MY_ACCESS === "undefined" || !MY_ACCESS || !MY_ACCESS.isAdmin) return null;
  const e = String(MY_ACCESS.email || "").toLowerCase();
  if (!e) return null;
  if (TODO_PEOPLE[e]) return { email: e, ...TODO_PEOPLE[e] };
  // Непознат офис профил → пак си има личен списък, кръстен на имейла.
  return { email: e, cfg: "todo_" + e.replace(/[^a-z0-9]+/g, "_"), name: e.split("@")[0] };
}
function todoAllowed() { return !!todoMe(); }

/* ---------- Облакът ---------- */
async function todoFetchRow(cfgId) {
  const { data, error } = await sb.from("app_config").select("data,updated_at").eq("id", cfgId).maybeSingle();
  if (error) throw error;
  return data || null;
}
async function todoFetch(cfgId) {
  const row = await todoFetchRow(cfgId);
  return (row && row.data && Array.isArray(row.data.items)) ? row.data.items : [];
}
/* Една промяна по списък: fn получава КОПИЕ на пресните редове и връща новите.
   Записва условно — ако някой (колега, Claude в чата) е писал между прочита и
   записа, чете наново и прилага промяната върху новото. Връща записаните редове. */
async function todoMutate(cfgId, fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await todoFetchRow(cfgId);
    const cur = (row && row.data && Array.isArray(row.data.items)) ? row.data.items : [];
    const next = fn(cur.map(x => (x && typeof x === "object" ? { ...x } : x))) || cur;
    const nowIso = new Date().toISOString();
    if (!row) {
      const { error } = await sb.from("app_config").insert({ id: cfgId, data: { items: next }, updated_at: nowIso });
      if (!error) return next;
      if (String(error.code) === "23505") continue;       // създаден междувременно → наново
      throw error;
    }
    let q = sb.from("app_config").update({ data: { ...(row.data || {}), items: next }, updated_at: nowIso }).eq("id", cfgId);
    q = row.updated_at ? q.eq("updated_at", row.updated_at) : q.is("updated_at", null);
    const { data: wrote, error } = await q.select("id");
    if (error) throw error;
    if (wrote && wrote.length) return next;
  }
  throw new Error("списъкът се променя в момента и от другаде — опитай пак след малко");
}
async function todoLoad() {
  const me = todoMe();
  if (!me) return [];
  if (TODO_ITEMS) return TODO_ITEMS;
  try { TODO_ITEMS = await todoFetch(me.cfg); } catch (e) { TODO_ITEMS = []; }
  return TODO_ITEMS;
}
/* Промяна по МОЯ списък; екранът взима пресните редове (вкл. добавените от чата). */
async function todoMine(fn) {
  const me = todoMe();
  if (!me) return false;
  try { TODO_ITEMS = await todoMutate(me.cfg, fn); return true; }
  catch (e) { alert("Грешка при запис на To do: " + (e.message || e)); return false; }
}
/* Пуска запис в чужд списък (възлагане / разписка „свършено"). */
async function todoPushTo(cfgId, item) {
  try { await todoMutate(cfgId, items => [item, ...items]); return true; }
  catch (e) { alert("Не успях да пратя задачата: " + (e.message || e)); return false; }
}
const todoIsCfg = c => typeof c === "string" && /^(danko_todo|todo_[a-z0-9_]{1,60})$/.test(c) && c !== "todo_people";
function todoToday() {
  try { return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" }); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
const todoDueOk = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
/* Подредба: несвършените горе; сред тях първо просрочените и днешните (по срок), после най-новите. */
function todoSorted(items) {
  const today = todoToday();
  const hot = i => (!i.done && todoDueOk(i.due) && i.due <= today) ? 0 : 1;
  return (items || []).slice().sort((a, b) =>
    ((a.done ? 1 : 0) - (b.done ? 1 : 0)) || (hot(a) - hot(b)) ||
    (hot(a) === 0 ? String(a.due).localeCompare(String(b.due)) : 0) ||
    String(b.at || "").localeCompare(String(a.at || "")));
}

/* ---------- 📎 Прикачени файлове ---------- */
const TODO_FILE_MAX = 20 * 1024 * 1024;   // 20 MB на файл
function todoPickFiles() {
  return new Promise(resolve => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.multiple = true; inp.style.display = "none";
    let done = false;
    const fin = list => { if (done) return; done = true; inp.remove(); resolve(list); };
    inp.addEventListener("change", () => fin([...(inp.files || [])]));
    inp.addEventListener("cancel", () => fin([]));
    document.body.appendChild(inp);
    inp.click();
  });
}
async function todoUploadFiles(files) {
  const me = todoMe();
  if (!me || !files || !files.length) return [];
  const big = files.filter(f => f.size > TODO_FILE_MAX);
  if (big.length) { alert("Твърде голям файл (над 20 MB): " + big.map(f => f.name).join(", ")); return []; }
  const bucket = (typeof BUCKET !== "undefined" && BUCKET) || "drawings";
  const safe = n => (typeof safeName === "function") ? safeName(n) : String(n || "file").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
  const out = [];
  for (const file of files) {
    const rnd = (window.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, "").slice(0, 16) : Math.random().toString(36).slice(2, 12);
    const path = `todo/${me.cfg}/${Date.now()}-${rnd}-${safe(file.name)}`;
    const up = await sb.storage.from(bucket).upload(path, file);
    if (up.error) { alert(`Файлът „${file.name}“ не се качи: ${up.error.message}`); continue; }
    const { data: pub } = sb.storage.from(bucket).getPublicUrl(path);
    out.push({ name: file.name, url: (pub && pub.publicUrl) || "", path, size: file.size, type: file.type || "" });
  }
  return out;
}
/* Възложена задача: файловете на моя ред се огледват в другия ѝ край (по link). */
async function todoMirrorFiles(it) {
  const me = todoMe();
  if (!it || !it.link || !me) return;
  const other = it.sent ? it.toCfg : it.byCfg;
  if (!todoIsCfg(other) || other === me.cfg) return;
  try {
    await todoMutate(other, items => {
      const l = items.find(r => r && r.link === it.link && !!r.sent !== !!it.sent);
      if (l) { if ((it.files || []).length) l.files = it.files.map(x => ({ ...x })); else delete l.files; }
      return items;
    });
  } catch (e) { /* другият край остава без файла — не спира работата */ }
}

/* ---------- „Кажи на Юлия да …" ---------- */
function todoParseAssign(text) {
  const me = todoMe();
  if (!me || (!me.boss && !(me.assignTo || []).length)) return null;
  // Хваща ВСЯКА форма на „кажи на <име> …": главни/малки букви, двоеточие,
  // запетая, точки, тирета, многоточие — каквото и да стои след името.
  const m = String(text || "").match(/^\s*кажи\s+на\s+([А-Яа-яA-Za-z]+)[\s:,.;!?\-–—…]+(.+)$/i);
  if (!m) return null;
  const who = m[1].toLowerCase();
  const target = Object.entries(TODO_PEOPLE)
    .map(([email, p]) => ({ email, ...p }))
    .find(p => p.name.toLowerCase() === who || p.email.split("@")[0].toLowerCase() === who);
  if (!target || target.email === me.email) return null;
  if (!me.boss && !(me.assignTo || []).includes(target.email)) return null;   // право само към изброените
  const rest = m[2].trim();
  // „да оправи…" → задача („моля те оправи…"); свободен текст → предава се дословно.
  const isTask = /^да\s+/i.test(rest);
  const msg = isTask ? `${target.name}, моля те ${rest.replace(/^да\s+/i, "")}` : rest;
  return { target, text: msg, orig: isTask ? rest.replace(/^да\s+/i, "") : rest };
}

/* ---------- Рисуване ---------- */
function todoRenderInto(box) {
  if (!box) return;
  const me = todoMe();
  const esc = (typeof escapeHtml === "function") ? escapeHtml : (s => String(s));
  const fmtD = iso => {
    const s = String(iso || "").slice(0, 10).split("-");
    return s.length === 3 ? `${s[2]}.${s[1]}.${s[0].slice(2)}` : "";
  };
  const items = todoSorted(TODO_ITEMS);
  const today = todoToday();
  box.innerHTML = items.map(i => {
    const remind = !i.done && /напомни\s*ми/i.test(i.t || "");
    const due = todoDueOk(i.due) ? i.due : "";
    const dueCls = !due || i.done ? "" : (due < today ? " late" : (due === today ? " today" : ""));
    const dueTxt = due ? (dueCls === " today" ? "днес" : fmtD(due).slice(0, 5)) : "";
    return `
    <div class="todo-row ${i.done ? "done" : ""}${remind ? " remind" : ""}${i.sent ? " sent" : ""}${dueCls ? " due" + dueCls.trim() : ""}" data-id="${esc(i.id)}">
      <input type="checkbox" class="todo-chk" ${i.done ? "checked" : ""} title="Свършено" />
      <span class="todo-text">${i.from ? `<b class="todo-from">от ${esc(i.from)}:</b> ` : ""}${remind ? "⏰ " : ""}${esc(i.t)}${(Array.isArray(i.files) && i.files.length) ? `<span class="todo-files">${i.files.map((f, n) => `<span class="todo-filechip"><a href="${esc(/^https?:\/\//i.test(String(f.url || "")) ? f.url : "#")}" target="_blank" rel="noopener" title="Отвори файла">📎 ${esc(f.name || "файл")}</a><button type="button" class="todo-file-x" data-n="${n}" title="Махни файла от бележката">×</button></span>`).join("")}</span>` : ""}</span>
      ${due ? `<span class="todo-due${dueCls}" title="${dueCls === " late" ? "Просрочено — срокът беше " : "Срок: "}${fmtD(due)}">📅 ${dueTxt}</span>` : ""}
      <span class="todo-date" title="Записана на">${fmtD(i.at)}</span>
      <button class="todo-file" title="Прикачи файл към тази бележка">📎</button>
      <button class="todo-del" title="Изтрий">×</button>
    </div>`;
  }).join("") || `<p class="todo-empty">Списъкът е празен — запиши си първата задача.</p>`;
  box.querySelectorAll(".todo-chk").forEach(cb => cb.addEventListener("change", async () => {
    const id = cb.closest(".todo-row").dataset.id;
    const done = cb.checked ? 1 : 0;
    let it = null, receipt = false;
    const ok = await todoMine(items => {
      const x = items.find(r => r && String(r.id) === id);
      if (!x) return items;
      x.done = done;
      // Разписка към възложителя: „✔ Юлия свърши: …" (само първия път).
      receipt = !!(done && x.byCfg && !x.notified && me && x.byCfg !== me.cfg);
      if (receipt) x.notified = 1;
      it = { ...x };
      return items;
    });
    if (ok && it && it.byCfg && me && it.byCfg !== me.cfg && todoIsCfg(it.byCfg) && (receipt || it.link)) {
      // При възложителя: редът „→ Име: …" (по link) следва отметката; при първото „свършено" — и разписка.
      try {
        await todoMutate(it.byCfg, items => {
          if (it.link) { const l = items.find(r => r && r.link === it.link && r.sent); if (l) l.done = done; }
          return receipt ? [{ id: String(Date.now()), t: `✔ ${me.name} свърши: ${it.orig || it.t}`, done: 0, at: new Date().toISOString() }, ...items] : items;
        });
      } catch (e) { /* разписката не спира работата */ }
    }
    // Обратната посока: отмятам своя ред „→ Име: …" → отмята се и задачата при човека (без разписка до мен).
    if (ok && it && it.sent && it.link && me && todoIsCfg(it.toCfg) && it.toCfg !== me.cfg) {
      try {
        await todoMutate(it.toCfg, items => {
          const l = items.find(r => r && r.link === it.link && !r.sent);
          if (l) { l.done = done; if (done && l.byCfg) l.notified = 1; }
          return items;
        });
      } catch (e) { /* свързаният ред не спира работата */ }
    }
    todoRender();
  }));
  // 📎 Прикачване на файл(ове) към реда.
  box.querySelectorAll(".todo-file").forEach(b => b.addEventListener("click", async () => {
    const id = b.closest(".todo-row").dataset.id;
    const picked = await todoPickFiles();
    if (!picked.length) return;
    b.disabled = true; b.textContent = "⏳";
    const up = await todoUploadFiles(picked);
    if (up.length) {
      let it = null;
      const ok = await todoMine(items => {
        const x = items.find(r => r && String(r.id) === id);
        if (!x) return items;
        x.files = [...(Array.isArray(x.files) ? x.files : []), ...up];
        it = { ...x };
        return items;
      });
      if (ok && !it) alert("Бележката вече я няма — файлът не е прикачен.");
      if (ok && it) await todoMirrorFiles(it);
    }
    todoRender();
  }));
  // × до файла: маха го от бележката (и от другия край на възложена задача).
  box.querySelectorAll(".todo-file-x").forEach(b => b.addEventListener("click", async () => {
    const id = b.closest(".todo-row").dataset.id, n = Number(b.dataset.n);
    const cur = (TODO_ITEMS || []).find(r => r && String(r.id) === id);
    const f = cur && Array.isArray(cur.files) ? cur.files[n] : null;
    if (!f || !confirm(`Да махна ли файла „${f.name || "файл"}“ от бележката?`)) return;
    let it = null;
    const ok = await todoMine(items => {
      const x = items.find(r => r && String(r.id) === id);
      if (!x || !Array.isArray(x.files)) return items;
      x.files = x.files.filter(y => !(y && y.path === f.path && y.url === f.url));
      if (!x.files.length) delete x.files;
      it = { ...x };
      return items;
    });
    if (ok && it) {
      await todoMirrorFiles(it);
      // Самият файл се трие от хранилището (без грешка, ако не стане).
      try { if (f.path) await sb.storage.from((typeof BUCKET !== "undefined" && BUCKET) || "drawings").remove([f.path]); } catch (e) {}
    }
    todoRender();
  }));
  box.querySelectorAll(".todo-del").forEach(b => b.addEventListener("click", async () => {
    const id = b.closest(".todo-row").dataset.id;
    let gone = null;
    const ok = await todoMine(items => {
      gone = items.find(x => x && String(x.id) === id) || null;
      return items.filter(x => !(x && String(x.id) === id));
    });
    // Възложена задача: трие се и другият ѝ край (редът „→ Име: …" при възложителя / задачата при човека).
    const other = gone && gone.link ? (gone.sent ? gone.toCfg : gone.byCfg) : "";
    if (ok && other && me && todoIsCfg(other) && other !== me.cfg) {
      try { await todoMutate(other, items => items.filter(r => !(r && r.link === gone.link && !!r.sent !== !!gone.sent))); }
      catch (e) { /* другият край остава — може да се изтрие и оттам */ }
    }
    todoRender();
  }));
}
function todoRender() {
  todoRenderInto(document.getElementById("todo-list"));
  todoRenderInto(document.getElementById("todo-welcome-list"));
}
async function todoRefresh() {
  TODO_ITEMS = null;
  try { await todoLoad(); } catch (e) {}
  todoRender();
}

/* ---------- Еднократно свързване на старите възложени задачи ----------
   Преди v1235 редът „→ Име: текст" при възложителя и задачата при човека не
   носеха общ link. Тук всеки мой несвързан ред „→ Име: …" намира своята задача
   при човека (от мен, същият текст, записана до 15 секунди от него) и двата
   получават общ link. Върви тихо при вход; пипа само полетата link/toCfg. */
async function todoLinkOld() {
  const me = todoMe();
  if (!me) return 0;
  const mine = (TODO_ITEMS || []).filter(r => r && r.sent && !r.link && /^→ [^:]+: /.test(r.t || ""));
  if (!mine.length) return 0;
  const lists = {};
  let n = 0;
  for (const r of mine) {
    const m = String(r.t).match(/^→ ([^:]+): ([\s\S]*)$/);
    const who = m[1].trim().toLowerCase(), text = m[2].trim();
    const person = Object.values(TODO_PEOPLE).find(p => p.name.toLowerCase() === who);
    if (!person || person.cfg === me.cfg) continue;
    try {
      if (!lists[person.cfg]) lists[person.cfg] = await todoFetch(person.cfg);
      const at = Date.parse(r.at || "");
      const hit = lists[person.cfg].find(x => x && !x.link && !x.sent && x.byCfg === me.cfg &&
        (String(x.orig || "").trim() === text || String(x.t || "").trim() === text) &&
        Math.abs(Date.parse(x.at || "") - at) <= 15000);
      if (!hit) continue;
      const link = "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      let done = false;
      await todoMutate(person.cfg, items => {
        const x = items.find(i => i && String(i.id) === String(hit.id) && !i.link);
        if (x) { x.link = link; done = true; }
        return items;
      });
      if (!done) continue;
      hit.link = link;
      TODO_ITEMS = await todoMutate(me.cfg, items => {
        const x = items.find(i => i && String(i.id) === String(r.id) && !i.link);
        if (x) { x.link = link; x.toCfg = person.cfg; }
        return items;
      });
      n++;
    } catch (e) { /* остава несвързан — нищо не се чупи */ }
  }
  return n;
}

/* ---------- Добавяне ---------- */
async function todoAdd(inputId, files) {
  const inp = document.getElementById(inputId || "todo-new");
  if (!inp) return;
  files = Array.isArray(files) && files.length ? files : null;
  // Само файл, без текст → бележката носи името на файла.
  const t = (inp.value || "").trim() || (files ? files.map(f => f.name).join(", ") : "");
  if (!t) return;
  const me = todoMe();
  const withFiles = o => (files ? { ...o, files: files.map(f => ({ ...f })) } : o);
  // Възлагане: „Кажи на Юлия да …" → отива в НЕЙНИЯ списък.
  const asg = todoParseAssign(t);
  if (asg) {
    const link = "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const ok = await todoPushTo(asg.target.cfg, withFiles({
      id: String(Date.now()), t: asg.text, orig: asg.orig, done: 0,
      at: new Date().toISOString(), from: me.name, byCfg: me.cfg, link,
    }));
    if (ok) {
      // Копие и при изпращача: „→ Юлия: …" — да се вижда какво е възложено (link го връзва със задачата).
      await todoMine(items => [withFiles({ id: "s" + Date.now(), t: `→ ${asg.target.name}: ${asg.orig}`, done: 0, at: new Date().toISOString(), sent: 1, link, toCfg: asg.target.cfg }), ...items]);
      todoRender();
      inp.value = "";
      inp.placeholder = `✓ изпратено в To do на ${asg.target.name}`;
      setTimeout(() => { inp.placeholder = todoPlaceholder(); }, 2500);
    }
    return;
  }
  if (await todoMine(items => [withFiles({ id: String(Date.now()), t, done: 0, at: new Date().toISOString() }), ...items])) inp.value = "";
  todoRender();
  inp.focus();
}
/* 📎 до „Добави": нова бележка с прикачен файл (текстът от полето, ако има). */
async function todoAddWithFiles(inputId, btn) {
  const picked = await todoPickFiles();
  if (!picked.length) return;
  const old = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳"; }
  try {
    const up = await todoUploadFiles(picked);
    if (up.length) await todoAdd(inputId, up);
  } finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}
function todoPlaceholder() {
  const me = todoMe();
  if (!me) return "Какво имаш да свършиш? Enter добавя";
  if (me.boss) return "Какво имаш да свършиш? (или: Кажи на Юлия да…) Enter добавя";
  if ((me.assignTo || []).length) {
    const first = TODO_PEOPLE[me.assignTo[0]];
    return `Какво имаш да свършиш? (или: Кажи на ${first ? first.name : "…"} да…) Enter добавя`;
  }
  return "Какво имаш да свършиш? Enter добавя";
}

/* Вика се от applyAccess (app.js) след вход. */
async function todoApplyAccess() {
  const fab = document.getElementById("btn-todo");
  const modal = document.getElementById("todo-modal");
  const wcard = document.getElementById("todo-welcome");
  if (!fab || !modal) return;
  const me = todoMe();
  if (!me) { fab.hidden = true; modal.hidden = true; if (wcard) wcard.hidden = true; return; }
  fab.hidden = false;
  if (wcard) wcard.hidden = false;
  const mt = document.getElementById("todo-mtitle"); if (mt) mt.textContent = `📝 To do — ${me.name}`;
  const wt = document.getElementById("todo-wtitle"); if (wt) wt.textContent = `📝 Какво имам да правя (${me.name})`;
  ["todo-new", "todo-new-w"].forEach(id => { const el = document.getElementById(id); if (el) el.placeholder = todoPlaceholder(); });
  TODO_ITEMS = null;
  todoLoad().then(todoRender).then(todoLinkOld).then(n => { if (n) todoRender(); }).catch(() => {});
  // Комуникацията диша: опресняване на всеки 5 минути.
  if (!window._todoTimer) window._todoTimer = setInterval(() => { if (todoMe()) todoRefresh(); }, 5 * 60000);
  if (!fab.dataset.wired) {
    fab.dataset.wired = "1";
    fab.addEventListener("click", async () => {
      modal.hidden = false;
      await todoRefresh();
      const inp = document.getElementById("todo-new");
      if (inp) setTimeout(() => inp.focus(), 50);
    });
    document.getElementById("todo-close").addEventListener("click", () => { modal.hidden = true; });
    document.getElementById("todo-add").addEventListener("click", () => todoAdd("todo-new"));
    document.getElementById("todo-new").addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); todoAdd("todo-new"); }
    });
    const wAdd = document.getElementById("todo-add-w"), wInp = document.getElementById("todo-new-w");
    if (wAdd) wAdd.addEventListener("click", () => todoAdd("todo-new-w"));
    if (wInp) wInp.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); todoAdd("todo-new-w"); }
    });
    [["todo-attach", "todo-new"], ["todo-attach-w", "todo-new-w"]].forEach(([bid, iid]) => {
      const b = document.getElementById(bid);
      if (b) b.addEventListener("click", () => todoAddWithFiles(iid, b));
    });
    ["todo-refresh", "todo-refresh-w"].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", todoRefresh);
    });
  }
}

/* 🖨 Печат на списъка: едри букви, квадратчета за отмятане на хартия,
   първо несвършените. Работи за всеки профил със To do. */
function todoPrint() {
  const me = todoMe();
  if (!me) return;
  const esc = (typeof escapeHtml === "function") ? escapeHtml : (s => String(s));
  const fmtD = iso => {
    const s = String(iso || "").slice(0, 10).split("-");
    return s.length === 3 ? `${s[2]}.${s[1]}.${s[0]}` : "";
  };
  const items = todoSorted(TODO_ITEMS);
  const w = window.open("", "_blank");
  if (!w) { alert("Браузърът блокира прозореца — разреши popups."); return; }
  const today = new Date().toLocaleDateString("bg-BG");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>To do — ${esc(me.name)}</title><style>
    body { font-family: Arial, "Segoe UI", sans-serif; margin: 24px; color: #111; }
    h1 { font-size: 23pt; margin: 0 0 4px; }
    .sub { font-size: 12pt; color: #555; margin-bottom: 16px; }
    .row { display: flex; gap: 13px; align-items: flex-start; padding: 11px 4px; border-bottom: 1.5px solid #cbd5e1; font-size: 15.5pt; line-height: 1.45; }
    .bx { flex: 0 0 auto; width: 20px; height: 20px; border: 2.5px solid #111; border-radius: 4px; margin-top: 4px; text-align: center; font-size: 13.5pt; line-height: 18px; }
    .done .bx::before { content: "✔"; }
    .done .tx { text-decoration: line-through; color: #777; }
    .from { font-weight: 700; }
    .dt { margin-left: auto; flex: 0 0 auto; font-size: 11pt; color: #777; padding-top: 7px; }
    .noprint { position: fixed; top: 8px; right: 8px; padding: 10px 18px; font-size: 14pt; }
    @media print { .noprint { display: none; } }
  </style></head><body>
    <h1>📝 To do — ${esc(me.name)}</h1>
    <div class="sub">${today}${items.length ? ` · ${items.filter(i => !i.done).length} за правене` : ""}</div>
    ${items.map(i => `<div class="row${i.done ? " done" : ""}"><div class="bx"></div><div class="tx">${i.from ? `<span class="from">от ${esc(i.from)}:</span> ` : ""}${esc(i.t)}${todoDueOk(i.due) ? ` <b>(срок ${fmtD(i.due)})</b>` : ""}${(Array.isArray(i.files) && i.files.length) ? ` <span style="color:#555">📎 ${i.files.map(f => esc(f.name || "файл")).join(", ")}</span>` : ""}</div><div class="dt">${fmtD(i.at)}</div></div>`).join("") || `<p style="font-size:16pt">Списъкът е празен.</p>`}
    <button class="noprint" onclick="window.print()">🖨 Печат</button>
  </body></html>`);
  w.document.close();
  setTimeout(() => { try { w.print(); } catch (e) {} }, 400);
}
(function todoPrintInit() {
  ["todo-print", "todo-print-w"].forEach(id => {
    const b = document.getElementById(id);
    if (b) b.addEventListener("click", todoPrint);
  });
})();
