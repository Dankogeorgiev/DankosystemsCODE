// ============================================================
// Настройки за връзка с облака (Supabase)
// ------------------------------------------------------------
// Попълни двете стойности по-долу с данните от твоя Supabase проект:
//   Supabase → Project Settings (зъбчатото колело) → "API"
//     • Project URL            -> сложи го в SUPABASE_URL
//     • Project API keys: anon -> сложи го в SUPABASE_ANON_KEY
//
// Тези стойности са безопасни за публикуване (ключът "anon" е
// предназначен за браузъра; достъпът се пази от правилата в базата).
// ============================================================
window.DANKO_CONFIG = {
  SUPABASE_URL: "https://hwbblteomrrahfrsyuow.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_c5aOG4PykNHjAJDV82-wiQ_Y9yS9ba2",

  // Имейли за уведомяване (по избор). Ако оставиш списъка празен, всеки
  // задава своя списък през бутона „⚙ Имейли“. Пример:
  // NOTIFY_EMAILS: ["ivan@danko.bg", "maria@danko.bg"],
  NOTIFY_EMAILS: [],
};

// ============================================================
// „Днес“ по БЪЛГАРСКО време (версия 1246)
// ------------------------------------------------------------
// new Date().toISOString() дава датата по Гринуич — между полунощ и 02:00
// (зиме) / 03:00 (лете) наше време тя е още ВЧЕРАШНАТА. Затова „днес“ навсякъде
// в Системата се взема оттук, никога с toISOString(). Файлът се зарежда пръв
// на всички страници (и цеховите), за да са помощниците налични навсякъде.
//   dankoToday()            → "ГГГГ-ММ-ДД" днес в София
//   dankoToday(дата/час)    → на коя дата в София се пада даден момент
//   dankoDayAdd(дни, месеци) → днес ± дни/месеци (сметка по обед — без изместване)
// ============================================================
function dankoToday(at) {
  const d = at == null ? new Date() : (at instanceof Date ? at : new Date(at));
  try {
    if (!dankoToday.fmt) dankoToday.fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia", year: "numeric", month: "2-digit", day: "2-digit" });
    const p = {};
    dankoToday.fmt.formatToParts(d).forEach(x => { p[x.type] = x.value; });
    const s = `${p.year}-${p.month}-${p.day}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  } catch (e) {}
  // Резерва (много стар браузър без часови зони): датата по часовника на устройството.
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function dankoDayAdd(days, months, from) {
  const d = new Date((from || dankoToday()) + "T12:00:00Z");
  if (months) d.setUTCMonth(d.getUTCMonth() + Number(months));
  if (days) d.setUTCDate(d.getUTCDate() + Number(days));
  return d.toISOString().slice(0, 10);
}
