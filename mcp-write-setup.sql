-- Данко Системс — MCP действия за ЗАПИС (проформи и фактури), етап 1.
-- Пусни ВЕДНЪЖ в Supabase (SQL Editor → New query → постави → Run).
-- Прави: 1) одитна таблица mcp_audit_log; 2) атомарната функция за издаване
-- mcp_issue_document (номерът се взима в СЪЩАТА транзакция, в която документът
-- се записва — офисът и MCP не могат да вземат един и същ номер);
-- 3) запис mcp_write_settings (таванът по сума, по Данко 21.12.2026: 10 000 €).
-- (Фирменият профил company_profile го попълва Системата сама — виж т. 3 долу.)

-- 1) Одит: всяко извикване на записващ инструмент, включително отказаните.
--    RLS без правила → четене/писане САМО със service role ключа (Edge функцията).
create table if not exists mcp_audit_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  tool    text not null,
  input   jsonb,
  result  jsonb,
  doc_id  bigint,
  doc_no  text,
  ok      boolean not null default false
);
alter table mcp_audit_log enable row level security;

-- 2) Атомарно издаване. Проверките и номерът са в ЕДНА транзакция:
--    провал където и да е → нищо не се записва и броячът се връща.
--    Връща jsonb: { ok, docNo } или { ok:false, error:"<код>" }.
create or replace function mcp_issue_document(
  p_draft_id   bigint,
  p_max_total  numeric
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r         invoices%rowtype;
  cfg_row   app_config%rowtype;
  ser       jsonb;
  sk        text;
  is_pf     boolean;
  n         bigint;
  max_used  bigint;
  prefix    text;
  new_no    text;
  total_eur numeric;
begin
  select * into r from invoices where id = p_draft_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'draft_not_found');
  end if;
  if r.posted or r.doc_no is not null or coalesce(r.data->>'status','') <> 'чернова' then
    return jsonb_build_object('ok', false, 'error', 'already_issued');
  end if;
  -- Променена ли е черновата след издаването на кода за потвърждение?
  -- Всяка редакция (от офиса или от MCP) мести updated_at; при чернова той
  -- трябва да е ТОЧНО моментът, запомнен в data.mcp.draftTs.
  if r.data->'mcp'->>'draftTs' is null
     or r.updated_at is distinct from (r.data->'mcp'->>'draftTs')::timestamptz then
    return jsonb_build_object('ok', false, 'error', 'draft_changed');
  end if;
  total_eur := coalesce((r.data->'totals'->>'totalEur')::numeric, 0);
  if p_max_total is not null and p_max_total > 0 and abs(total_eur) > p_max_total then
    return jsonb_build_object('ok', false, 'error', 'over_limit');
  end if;

  sk := coalesce(nullif(r.data->>'seriesKey',''), '2');
  is_pf := (r.kind = 'proforma');

  select * into cfg_row from app_config where id = 'invoice_series' for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'series_missing');
  end if;
  ser := cfg_row.data->'series'->sk;
  if ser is null then
    return jsonb_build_object('ok', false, 'error', 'series_missing');
  end if;

  if is_pf then
    n := greatest(1, floor(coalesce((ser->>'pfNext')::numeric, 1))::bigint);
    prefix := coalesce(ser->>'pfPrefix', case when ser->>'lang' = 'en' then 'PF-' else 'ПФ-' end);
    new_no := prefix || lpad(n::text, 6, '0');
    -- Ако този проформен номер вече е зает (изоставащ брояч) — прескача напред.
    while exists (select 1 from invoices where doc_no = new_no) loop
      n := n + 1;
      new_no := prefix || lpad(n::text, 6, '0');
    end loop;
    update app_config
       set data = jsonb_set(data, array['series', sk, 'pfNext'], to_jsonb(n + 1)),
           updated_at = now()
     where id = 'invoice_series';
  else
    n := floor(coalesce((ser->>'next')::numeric, 0))::bigint;
    -- Самолекуване като в Системата: броячът се сверява с реално издадените
    -- номера на серията (10 цифри, започват с цифрата на серията).
    select max(doc_no::bigint) into max_used
      from invoices
     where doc_no ~ ('^' || left(sk, 1) || '[0-9]{9}$');
    if max_used is not null and n <= max_used then
      n := max_used + 1;
    end if;
    if n <= 0 then
      return jsonb_build_object('ok', false, 'error', 'series_missing');
    end if;
    new_no := n::text;
    update app_config
       set data = jsonb_set(data, array['series', sk, 'next'], to_jsonb(n + 1)),
           updated_at = now()
     where id = 'invoice_series';
  end if;

  update invoices
     set doc_no = new_no,
         posted = true,
         data = r.data || jsonb_build_object(
           'status', 'издадена',
           'issuedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'createdVia', 'mcp'
         ),
         updated_at = now()
   where id = p_draft_id;

  return jsonb_build_object('ok', true, 'docNo', new_no, 'id', p_draft_id);
end;
$$;

-- Функцията е само за Edge функцията (service role) — никой друг.
revoke all on function mcp_issue_document(bigint, numeric) from public;
revoke all on function mcp_issue_document(bigint, numeric) from anon;
revoke all on function mcp_issue_document(bigint, numeric) from authenticated;
grant execute on function mcp_issue_document(bigint, numeric) to service_role;

-- 3) Фирмените данни (app_config → company_profile) НЕ са тук: IBAN и
--    имена не стоят в репото. Системата ги записва сама от данните, които
--    печата днес, първия път, когато някой отвори ЕРП → Фактуриране.

-- 4) Настройки на записа през MCP (таванът се сменя тук, без нов деплой).
insert into app_config (id, data, updated_at)
values ('mcp_write_settings', '{"maxAutoTotalEur": 10000}'::jsonb, now())
on conflict (id) do nothing;
