-- ============================================================
-- Данко Системс — таб „📬 Поща“, кутия „Фактури“ (версия 1239).
-- Пуска се ВЕДНЪЖ в Supabase → SQL Editor (може и повторно — нищо не чупи).
--
-- 1) invoice_inbox — кутията за входящи фактури от доставчици. Файлът влиза
--    (качен от офиса, пратен в чата или по имейл), разчита се и ЧАКА.
--    В Покупки/Задължения/Склад не се записва нищо, докато човек не одобри.
-- 2) mcp_confirm_purchase — „Осчетоводи“ от чата с Claude: покупка +
--    задължение + склад + статус в кутията в ЕДНА транзакция (всичко или нищо).
--    Вика се само от Edge функцията mcp (service role).
-- ============================================================

create table if not exists public.invoice_inbox (
  id               uuid primary key default gen_random_uuid(),
  source           text not null default 'upload',   -- upload | chat | email
  uploaded_by      text,                              -- кой я е качил (имейл) / „Claude (чат)“
  gmail_message_id text unique,                       -- само за дошлите по имейл
  received_at      timestamptz not null default now(),
  from_email       text,
  from_name        text,
  subject          text,
  body_text        text,
  files            jsonb not null default '[]'::jsonb,  -- [{name, type, path, url, size}]
  parsed           jsonb,                               -- разчетеното (схемата на parse-document = aiParsed в Покупки)
  confidence       numeric,
  status           text not null default 'нова',
    -- 'нова' | 'за преглед' | 'в чернова' | 'осчетоводена' | 'отказана' | 'дубликат' | 'грешка'
  purchase_id      text,                                -- връзка към purchases.id след осчетоводяване
  draft            jsonb,                               -- черновата от чата (purchase_draft_from_inbox)
  decided_by       text,
  decided_at       timestamptz,
  notes            text,                                -- предупреждения / причина за отказ
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists invoice_inbox_status_idx on public.invoice_inbox(status, received_at desc);

alter table public.invoice_inbox enable row level security;
drop policy if exists "invoice inbox auth all" on public.invoice_inbox;
create policy "invoice inbox auth all" on public.invoice_inbox
  for all to authenticated using (true) with check (true);

-- Нормализация на № на фактура / име на доставчик за сравнение — същата като
-- erpPuEq в erp-purchases.js (без интервали, без водещи нули, малки букви).
create or replace function public.mcp_pu_norm(t text) returns text
language sql immutable as $$
  select lower(regexp_replace(regexp_replace(coalesce(t, ''), '\s+', '', 'g'), '^0+', ''))
$$;

create or replace function public.mcp_confirm_purchase(p jsonb) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ib        invoice_inbox%rowtype;
  v_data    jsonb   := coalesce(p->'purchase', '{}'::jsonb);
  v_post    boolean := coalesce((p->>'post_stock')::boolean, false);
  v_credit  boolean := coalesce((p->>'is_credit')::boolean, false);
  v_allow   boolean := coalesce((p->>'allow_duplicate')::boolean, false);
  v_ref     text    := p->>'stock_ref';
  v_by      text    := p->>'created_by';
  v_now_iso text    := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_pid     uuid;
  dup       record;
  mv        jsonb;
  v_mid     bigint;
  v_qty     numeric;
  v_price   numeric;
  v_stock   numeric;
  v_avg     numeric;
  v_base    numeric;
  v_new     numeric;
  v_mem     jsonb := '{}'::jsonb;      -- наличност/средна по материал в рамките на документа
  v_moves   int   := 0;
  v_avgs    jsonb := '[]'::jsonb;
  cfg       jsonb;
  lst       jsonb;
  op        jsonb;
  v_pay_id  numeric;
  v_pay_ids jsonb := '[]'::jsonb;
  v_key     text;
  rec       jsonb;
  kv        record;
  v_alias_n int := 0;
  v_po_done boolean := false;
begin
  -- 1) Редът в кутията: заключваме го и проверяваме, че черновата е същата.
  select * into ib from invoice_inbox where id = (p->>'inbox_id')::uuid for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'inbox_not_found');
  end if;
  if ib.status = 'осчетоводена' then
    return jsonb_build_object('ok', false, 'error', 'already_posted', 'purchase_id', ib.purchase_id);
  end if;
  if ib.status <> 'в чернова'
     or coalesce(ib.draft->>'id', '') <> coalesce(p->>'draft_id', '')
     or coalesce(ib.draft->>'hash', '') <> coalesce(p->>'draft_hash', '') then
    return jsonb_build_object('ok', false, 'error', 'draft_changed');
  end if;

  -- 2) Дубликат: същият № при същия доставчик (КИ се сравнява само с КИ).
  if coalesce(v_data->>'invoiceNo', '') = '' or coalesce(v_data->>'supplierName', '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_fields');
  end if;
  if not v_allow then
    select id, data->>'date' as doc_date, posted into dup
      from purchases
     where mcp_pu_norm(data->>'invoiceNo') = mcp_pu_norm(v_data->>'invoiceNo')
       and mcp_pu_norm(data->>'supplierName') = mcp_pu_norm(v_data->>'supplierName')
       and (coalesce(data->>'docType', '') = 'credit') = v_credit
     limit 1;
    if found then
      return jsonb_build_object('ok', false, 'error', 'duplicate', 'purchase_id', dup.id, 'date', dup.doc_date, 'posted', dup.posted);
    end if;
    if v_post and coalesce(v_ref, '') <> '' and exists (select 1 from stock_movements where ref = v_ref) then
      return jsonb_build_object('ok', false, 'error', 'stock_ref_exists', 'ref', v_ref);
    end if;
  end if;

  -- 3) Покупката.
  if v_post then
    v_data := v_data || jsonb_build_object('postedAt', v_now_iso);
  end if;
  insert into purchases (data, posted) values (v_data, v_post) returning id into v_pid;

  -- 4) Складът: движения + средни цени (същата формула като erpPostPurchase).
  if v_post then
    for mv in select * from jsonb_array_elements(coalesce(p->'moves', '[]'::jsonb)) loop
      v_mid   := (mv->>'material_id')::bigint;
      v_qty   := (mv->>'qty')::numeric;
      v_price := coalesce((mv->>'price_eur')::numeric, 0);
      if v_qty is null or v_qty <= 0 then
        raise exception 'mcp_confirm_purchase: количество <= 0 за материал %', v_mid;
      end if;
      if v_mem ? v_mid::text then
        v_stock := (v_mem->v_mid::text->>'stock')::numeric;
        v_avg   := (v_mem->v_mid::text->>'avg')::numeric;
      else
        select coalesce(avg_cost, 0) into v_avg from materials where id = v_mid for update;
        if not found then
          raise exception 'mcp_confirm_purchase: няма материал с id %', v_mid;
        end if;
        select coalesce(sum(quantity), 0) into v_stock from stock_movements where material_id = v_mid;
      end if;
      if v_credit then
        insert into stock_movements (material_id, kind, quantity, ref, created_by)
          values (v_mid, 'изписване', -v_qty, v_ref, v_by);
        v_stock := v_stock - v_qty;
      else
        insert into stock_movements (material_id, kind, quantity, ref, created_by)
          values (v_mid, 'входящ', v_qty, v_ref, v_by);
        if v_price > 0 then
          v_base := greatest(0, v_stock);
          if v_base + v_qty > 0 then
            v_new := (v_base * v_avg + v_qty * v_price) / (v_base + v_qty);
          else
            v_new := v_price;
          end if;
          update materials set avg_cost = v_new where id = v_mid;
          v_avgs := v_avgs || jsonb_build_array(jsonb_build_object('material_id', v_mid, 'old', v_avg, 'new', round(v_new, 4)));
          v_avg := v_new;
        end if;
        v_stock := v_stock + v_qty;
      end if;
      v_mem := v_mem || jsonb_build_object(v_mid::text, jsonb_build_object('stock', v_stock, 'avg', v_avg));
      v_moves := v_moves + 1;
    end loop;
  end if;

  -- 5) Задължения (app_config payables): пипат се САМО посочените редове.
  if jsonb_array_length(coalesce(p->'payable_ops', '[]'::jsonb)) > 0 then
    select data into cfg from app_config where id = 'payables' for update;
    if not found then
      insert into app_config (id, data) values ('payables', '{"list":[]}'::jsonb);
      cfg := '{"list":[]}'::jsonb;
    end if;
    lst := case when jsonb_typeof(cfg->'list') = 'array' then cfg->'list' else '[]'::jsonb end;
    for op in select * from jsonb_array_elements(p->'payable_ops') loop
      if op->>'op' = 'add' then
        select coalesce(max((e->>'id')::numeric), 0) + 1 into v_pay_id
          from jsonb_array_elements(lst) e where (e->>'id') ~ '^[0-9]+(\.[0-9]+)?$';
        lst := lst || jsonb_build_array(
          jsonb_build_object('id', v_pay_id, 'paid', false, 'paidDate', '', 'forToday', false, 'addedAt', v_now_iso)
          || (op->'row') || jsonb_build_object('srcPurchaseId', v_pid));
        v_pay_ids := v_pay_ids || to_jsonb(v_pay_id);
      elsif op->>'op' = 'merge' then
        select coalesce(jsonb_agg(case when e->>'srcPurchaseId' = op->>'src' and coalesce(e->'paid', 'false'::jsonb) <> 'true'::jsonb
                                       then e || (op->'fields') else e end order by ord), '[]'::jsonb)
          into lst from jsonb_array_elements(lst) with ordinality t(e, ord);
      elsif op->>'op' = 'remove' then
        select coalesce(jsonb_agg(e order by ord), '[]'::jsonb) into lst
          from jsonb_array_elements(lst) with ordinality t(e, ord)
         where not (e->>'srcPurchaseId' = op->>'src' and coalesce(e->'paid', 'false'::jsonb) <> 'true'::jsonb);
      end if;
    end loop;
    update app_config set data = jsonb_set(cfg, '{list}', lst, true), updated_at = now() where id = 'payables';
  end if;

  -- 6) Научени псевдоними (описание на доставчика → наш материал).
  v_key := coalesce(p->'aliases'->>'key', '');
  if v_key <> '' and jsonb_typeof(p->'aliases'->'map') = 'object' and (p->'aliases'->'map') <> '{}'::jsonb then
    select data into cfg from app_config where id = 'material_aliases' for update;
    if not found then
      insert into app_config (id, data) values ('material_aliases', '{"byClient":{}}'::jsonb);
      cfg := '{"byClient":{}}'::jsonb;
    end if;
    if jsonb_typeof(cfg->'byClient') <> 'object' or cfg->'byClient' is null then
      cfg := jsonb_set(cfg, '{byClient}', '{}'::jsonb, true);
    end if;
    cfg := jsonb_set(cfg, array['byClient', v_key], coalesce(cfg->'byClient'->v_key, '{}'::jsonb) || (p->'aliases'->'map'), true);
    update app_config set data = cfg, updated_at = now() where id = 'material_aliases';
    select count(*) into v_alias_n from jsonb_object_keys(p->'aliases'->'map');
  end if;

  -- 7) Паспорт на доставчика: пълнят се САМО празните полета; записаното не се пипа.
  v_key := coalesce(p->'supplier_fill'->>'key', '');
  if v_key <> '' and jsonb_typeof(p->'supplier_fill'->'fields') = 'object' then
    select data into cfg from app_config where id = 'supplier_profiles' for update;
    if not found then
      insert into app_config (id, data) values ('supplier_profiles', '{"byKey":{}}'::jsonb);
      cfg := '{"byKey":{}}'::jsonb;
    end if;
    if jsonb_typeof(cfg->'byKey') <> 'object' or cfg->'byKey' is null then
      cfg := jsonb_set(cfg, '{byKey}', '{}'::jsonb, true);
    end if;
    rec := coalesce(cfg->'byKey'->v_key, jsonb_build_object('name', p->'supplier_fill'->>'name'));
    lst := rec;
    for kv in select key, value from jsonb_each_text(p->'supplier_fill'->'fields') loop
      if coalesce(kv.value, '') <> '' and coalesce(rec->>kv.key, '') = '' then
        rec := rec || jsonb_build_object(kv.key, kv.value);
        if kv.key = 'iban' then
          rec := rec || jsonb_build_object('ibanSrc', 'ai');
        end if;
      end if;
    end loop;
    if rec <> lst or cfg->'byKey'->v_key is null then
      cfg := jsonb_set(cfg, array['byKey', v_key], rec, true);
      update app_config set data = cfg, updated_at = now() where id = 'supplier_profiles';
    end if;
  end if;

  -- 8) Поръчката на материали (mat_requests): доставена / частично.
  if p->'po' is not null and coalesce(p->'po'->>'id', '') <> '' then
    select data into cfg from app_config where id = 'mat_requests' for update;
    if found and jsonb_typeof(cfg->'list') = 'array' then
      select coalesce(jsonb_agg(case when e->>'id' = p->'po'->>'id'
               then e || coalesce(p->'po'->'set', '{}'::jsonb)
                      || jsonb_build_object('deliveries', coalesce(e->'deliveries', '[]'::jsonb)
                           || jsonb_build_array(coalesce(p->'po'->'delivery', '{}'::jsonb) || jsonb_build_object('purchaseId', v_pid)))
               else e end order by ord), '[]'::jsonb)
        into lst from jsonb_array_elements(cfg->'list') with ordinality t(e, ord);
      update app_config set data = jsonb_set(cfg, '{list}', lst, true), updated_at = now() where id = 'mat_requests';
      v_po_done := true;
    end if;
  end if;

  -- 9) Кутията: осчетоводена + връзка към покупката.
  update invoice_inbox
     set status = 'осчетоводена', purchase_id = v_pid::text, decided_by = v_by, decided_at = now(), updated_at = now(),
         draft = coalesce(draft, '{}'::jsonb) || jsonb_build_object('status', 'потвърдена', 'confirmedAt', v_now_iso)
   where id = ib.id;

  return jsonb_build_object('ok', true, 'purchase_id', v_pid, 'posted', v_post, 'stock_moves', v_moves,
    'avg_updates', v_avgs, 'payable_ids', v_pay_ids, 'new_aliases', v_alias_n, 'po_updated', v_po_done);
end;
$$;

revoke all on function public.mcp_confirm_purchase(jsonb) from public;
revoke all on function public.mcp_confirm_purchase(jsonb) from anon;
revoke all on function public.mcp_confirm_purchase(jsonb) from authenticated;
grant execute on function public.mcp_confirm_purchase(jsonb) to service_role;


-- ============================================================
-- Кутия „Заявки“ (съществуващата orders_inbox): офисът вече може и сам да
-- пуска файлове в нея, а редът пази връзка към създадената заявка.
-- ============================================================
do $$
begin
  if to_regclass('public.orders_inbox') is not null then
    alter table public.orders_inbox add column if not exists source text not null default 'email';
    alter table public.orders_inbox add column if not exists uploaded_by text;
    alter table public.orders_inbox add column if not exists order_id text;
    drop policy if exists "inbox insert" on public.orders_inbox;
    create policy "inbox insert" on public.orders_inbox for insert to authenticated with check (true);
  end if;
end $$;

notify pgrst, 'reload schema';

-- Проверка (трябва да върне 1 ред „ok“):
select 'ok' as invoice_inbox_gotova, count(*) as redove from public.invoice_inbox;
