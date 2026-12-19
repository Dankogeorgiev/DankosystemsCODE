// Данко Системс — Edge функция „assistant": сигурен посредник към Claude API.
// Ключът ANTHROPIC_API_KEY стои тук (в секретите на Supabase), НЕ в браузъра.
// Достъпът е само за влезли потребители (Supabase проверява JWT автоматично).
//
// Качване:
//   1) Supabase Dashboard → Edge Functions → Deploy a new function → име: assistant
//      → постави съдържанието на този файл.
//   2) Project Settings → Edge Functions → Secrets → добави ANTHROPIC_API_KEY = sk-ant-...
//   (или през CLI: supabase functions deploy assistant && supabase secrets set ANTHROPIC_API_KEY=...)
//
// ЖИВИ СПРАВКИ (Данко, 16.12.2026): заявка с { erp_tools: true } пуска Claude
// с ИНСТРУМЕНТИТЕ на MCP функцията „mcp“ (същите 28 справки само за четене) —
// функцията сама им вика tools/call със секретния MCP ключ; ключът НИКОГА не
// стига до браузъра. Достъп имат САМО имейлите от секрета ASST_ERP_EMAILS
// (запетая между тях). Ползва се MCP_TOKEN_LIMITED, ако е зададен (без
// заплатите), иначе MCP_TOKEN.

const ENV = (k: string) => (typeof Deno !== "undefined" && (Deno as any).env ? ((Deno as any).env.get(k) || "") : "");

// По-евтин и бърз модел за помощ. Извикващият може да поиска по-силен модел
// (напр. „🤖 Опис с AI" праща model: "claude-sonnet-5") — само от белия списък.
const MODEL = "claude-haiku-4-5-20251001";
const ALLOWED_MODELS = new Set(["claude-haiku-4-5-20251001", "claude-sonnet-5"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, "content-type": "application/json" } });
}

async function anthropic(payload: any): Promise<{ ok: boolean; status: number; data: any }> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": ENV("ANTHROPIC_API_KEY"),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await r.json();
  return { ok: r.ok, status: r.status, data };
}

/* ---------- Живите справки: мост към MCP функцията ---------- */
// Имейлът на влезлия — от JWT-то, което Supabase ВЕЧЕ е проверил (Verify JWT е
// включено за тази функция), тук само го четем.
function callerEmail(req: Request): string {
  try {
    const auth = req.headers.get("authorization") || "";
    const tok = auth.replace(/^Bearer\s+/i, "").trim();
    const part = tok.split(".")[1] || "";
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
    const payload = JSON.parse(atob(b64));
    return String(payload.email || "").toLowerCase().trim();
  } catch (_e) { return ""; }
}
function erpToolsAllowed(email: string): boolean {
  if (!email) return false;
  const list = ENV("ASST_ERP_EMAILS").toLowerCase().split(/[\s,;]+/).filter(Boolean);
  return list.includes(email);
}
async function mcpRpc(method: string, params: any): Promise<any> {
  const token = ENV("MCP_TOKEN_LIMITED") || ENV("MCP_TOKEN");
  if (!token) throw new Error("Няма MCP_TOKEN/MCP_TOKEN_LIMITED в секретите — живите справки не са настроени.");
  const base = ENV("SUPABASE_URL").replace(/\/$/, "");
  const r = await fetch(base + "/functions/v1/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", "x-mcp-token": token },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || {} }),
  });
  const j = await r.json();
  if (j && j.error) throw new Error("MCP: " + (j.error.message || "грешка"));
  return j && j.result;
}
async function mcpTools(): Promise<any[]> {
  const res = await mcpRpc("tools/list", {});
  return ((res && res.tools) || []).map((t: any) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}
// Разговор с инструменти: Claude сам решава коя справка да викне; въртим до
// 6 обиколки (стига за 5-6 справки в един въпрос), после молим за финален текст.
async function erpToolsChat(system: string, messages: any[], maxTokens: number): Promise<any> {
  const tools = await mcpTools();
  if (!tools.length) throw new Error("MCP функцията не върна инструменти.");
  const work = messages.map((m: any) => ({ role: m.role, content: m.content }));
  const used: string[] = [];
  for (let round = 0; round < 6; round++) {
    const last = round === 5;
    const { ok, status, data } = await anthropic({
      model: "claude-sonnet-5",
      max_tokens: Math.min(Number(maxTokens) || 2000, 4000),
      system, messages: work, tools,
      // Последната обиколка: без нови справки — само финалният отговор.
      ...(last ? { tool_choice: { type: "none" } } : {}),
    });
    if (!ok) return { error: data?.error?.message || ("Claude API грешка (" + status + ")"), status };
    const toolUses = (data.content || []).filter((b: any) => b.type === "tool_use");
    if (!toolUses.length) {
      const text = (data.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
      return { text: text || "(празен отговор)", erp_tools_used: used, stop_reason: data.stop_reason };
    }
    work.push({ role: "assistant", content: data.content });
    const results: any[] = [];
    for (const tu of toolUses) {
      used.push(tu.name);
      let out = "";
      try {
        const res = await mcpRpc("tools/call", { name: tu.name, arguments: tu.input || {} });
        out = String(((res && res.content) || []).map((c: any) => c.text || "").join("\n")) || "(празно)";
      } catch (e: any) { out = "Грешка в справката: " + String(e && e.message || e); }
      // Таван на едно връщане — да не издуем контекста (и сметката).
      if (out.length > 60000) out = out.slice(0, 60000) + "…(отрязано)";
      results.push({ type: "tool_result", tool_use_id: tu.id, content: out });
    }
    work.push({ role: "user", content: results });
  }
  return { error: "Справките не се събраха в 6 обиколки — задай по-тесен въпрос." };
}

/* ---------- Входът ---------- */
const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Ползвай POST." }, 405);
  if (!ENV("ANTHROPIC_API_KEY")) return json({ error: "Липсва ANTHROPIC_API_KEY в секретите на функцията." }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Невалиден JSON." }, 400); }
  const { system, messages, max_tokens, model, tools, tool_choice, erp_tools } = body || {};
  if (!Array.isArray(messages) || !messages.length) return json({ error: "Липсват съобщения." }, 400);

  // ЖИВИ СПРАВКИ — само за имейлите от ASST_ERP_EMAILS.
  if (erp_tools) {
    const email = callerEmail(req);
    if (!erpToolsAllowed(email)) return json({ error: "Този акаунт няма достъп до живите справки.", forbidden: true }, 403);
    try {
      const out = await erpToolsChat(String(system || ""), messages, Number(max_tokens) || 2000);
      return out.error ? json({ error: out.error }, out.status || 502) : json(out);
    } catch (e) {
      return json({ error: "Живите справки се провалиха: " + String((e as any)?.message || e) }, 502);
    }
  }

  try {
    const payload: any = {
      model: ALLOWED_MODELS.has(String(model || "")) ? String(model) : MODEL,
      max_tokens: Math.min(Number(max_tokens) || 1024, 16384),
      system: String(system || ""),
      messages,
    };
    // Структуриран отговор през tool: подателят дава схема, ние принуждаваме
    // отговора през нея (tool_choice) — това и ИЗКЛЮЧВА разсъжденията, които
    // при дълги документи (многостранична ведомост) изяждаха целия бюджет.
    if (Array.isArray(tools) && tools.length) {
      payload.tools = tools;
      if (tool_choice) payload.tool_choice = tool_choice;
    }
    const { ok, status, data } = await anthropic(payload);
    if (!ok) return json({ error: data?.error?.message || ("Claude API грешка (" + status + ")") }, status);
    const text = (data.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
    const tu = (data.content || []).find((b: any) => b.type === "tool_use");
    // Празен отговор = нещо не е наред (напр. всичко е отишло в thinking или
    // отговорът е отрязан) — кажи КАКВО върна Claude, за да се вижда причината.
    if (!text && !tu) {
      const types = (data.content || []).map((b: any) => b.type).join(",") || "нищо";
      return json({ error: `Claude върна празен текст (stop_reason: ${data.stop_reason || "?"}, блокове: ${types})` }, 502);
    }
    return json({ text, parsed: tu ? tu.input : null, stop_reason: data.stop_reason });
  } catch (e) {
    return json({ error: "Грешка при връзка с Claude: " + String((e as any)?.message || e) }, 502);
  }
};

// В Supabase (Deno) тръгва сървърът; в тестовете файлът само изнася handler-а.
if (typeof Deno !== "undefined" && (Deno as any).serve) (Deno as any).serve(handler);
export { handler };
