-- Данко Системс — РЕЦЕПТИ ПРЕЗ CLAUDE: ново изделие от нулата и промяна на рецепта.
-- Пуска се ВЕДНЪЖ в Supabase → SQL Editor (може и повторно — нищо не чупи).
--
-- Какво създава:
--   1) таблица recipe_versions — снимка на рецептата ПРЕДИ всяка промяна,
--      направена през чата или с „Върни тази версия“ (кой, кога, защо);
--   2) функция mcp_create_products — записва нови изделия и рецептите им
--      В ЕДНА ТРАНЗАКЦИЯ (всички или нищо); само ДОБАВЯ редове;
--   3) функция mcp_recipe_apply — променя ЕДНА рецепта в една транзакция и
--      преди това пази старата ѝ версия; без снимка няма промяна.
--
-- Двете функции ги вика само Edge функцията mcp (service_role) — след бутон
-- „Създай…“ / „Запиши промяната“ / „Върни тази версия“.

-- ============ 1. Версии на рецептите ============
create table if not exists public.recipe_versions (
  id            bigint generated always as identity primary key,
  product_id    bigint not null references public.products(id) on delete cascade,
  version       int    not null,                    -- 1, 2, 3… за изделието
  lines         jsonb  not null default '[]'::jsonb, -- редовете ПРЕДИ промяната (с ръчните цени по ред)
  summary       text,                               -- какво е променено
  reason        text,                               -- защо (както го е казал Данко)
  changed_by    text,
  source        text,                               -- 'mcp' (чатът) | 'screen' (Системата)
  draft_id      text,
  restored_from int,                                -- при връщане: коя версия е върната
  created_at    timestamptz not null default now(),
  unique (product_id, version)
);
create index if not exists idx_recipe_versions_product on public.recipe_versions(product_id);
create unique index if not exists idx_recipe_versions_draft on public.recipe_versions(draft_id) where draft_id is not null;

alter table public.recipe_versions enable row level security;
drop policy if exists "recipe_versions auth read" on public.recipe_versions;
create policy "recipe_versions auth read" on public.recipe_versions
  for select to authenticated using (true);
-- Писане — само през mcp_recipe_apply (service_role); политика за запис няма нарочно.

-- ============ 2. Нови изделия от нулата ============
create or replace function public.mcp_create_products(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_draft   text := nullif(trim(coalesce(p->>'draftId', '')), '');
  v_nodes   jsonb := case when jsonb_typeof(p->'nodes') = 'array' then p->'nodes' else '[]'::jsonb end;
  v_n       int;
  v_reg     jsonb;
  v_prev    jsonb;
  v_dup     text;
  v_max     numeric;
  v_i       int := 0;
  v_node    jsonb;
  v_line    jsonb;
  v_al      jsonb;
  v_id      bigint;
  v_code    text;
  v_child   bigint;
  v_line_id bigint;
  v_map     jsonb := '{}'::jsonb;   -- ключ → новото id
  v_codes   jsonb := '{}'::jsonb;   -- ключ → новия код
  v_items   jsonb := '[]'::jsonb;
  v_lcost   jsonb := '{}'::jsonb;   -- ръчни цени по ред (нов ред → EUR)
  v_root    text := nullif(p->>'rootKey', '');
  v_root_id bigint;
  v_rec     jsonb;
  v_ck      text;
  v_ac      text;
  v_entry   jsonb;
  v_pl      text;
  v_at      text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
begin
  v_n := jsonb_array_length(v_nodes);
  if v_draft is null then raise exception 'bad_input: липсва draftId'; end if;
  if v_n < 1 or v_n > 120 then raise exception 'bad_input: брой нови изделия % (позволени 1–120)', v_n; end if;

  -- СЪЩИЯТ ключ като mcp_clone_products: кодовете идват от един общ брояч.
  perform pg_advisory_xact_lock(hashtext('mcp_clone_products'));

  -- Повторно извикване за същата чернова → връща вече записаното (без дубликати).
  select data into v_reg from app_config where id = 'mcp_product_clones' for update;
  select e into v_prev
    from jsonb_array_elements(case when jsonb_typeof(v_reg->'list') = 'array' then v_reg->'list' else '[]'::jsonb end) e
   where e->>'draftId' = v_draft
   limit 1;
  if v_prev is not null then
    return jsonb_build_object('ok', true, 'already', true, 'record', v_prev);
  end if;

  -- Без дубликати по име (освен при изрично allowDuplicate).
  if not coalesce((p->>'allowDuplicate')::boolean, false) then
    select string_agg(coalesce(pr.code, '—') || ' ' || pr.name, '; ') into v_dup
      from products pr
     where lower(trim(pr.name)) in (select lower(trim(n->>'name')) from jsonb_array_elements(v_nodes) n);
    if v_dup is not null then raise exception 'duplicate_name: %', v_dup; end if;
  end if;

  -- Следващият свободен код — както erpNextCode в приложението.
  select coalesce(max(c::numeric), 0) into v_max
    from (select code as c from products
          union all select code from materials
          union all select code from operations) t
   where c ~ '^[0-9]+$' and length(c) <= 18;
  if v_max <= 0 then raise exception 'no_code_base: няма цифрови кодове, от които да продължи номерацията'; end if;

  -- 1) Изделията.
  for v_node in select * from jsonb_array_elements(v_nodes) loop
    v_i := v_i + 1;
    if coalesce(trim(v_node->>'name'), '') = '' or coalesce(v_node->>'key', '') = '' then
      raise exception 'bad_input: изделие без име или ключ';
    end if;
    if v_map ? (v_node->>'key') then raise exception 'bad_input: повторен ключ %', v_node->>'key'; end if;
    v_code := trunc(v_max + v_i)::text;
    insert into products (code, name, is_semifinished, group_name, needs_recipe, owner_client, unit, drawings)
    values (v_code,
            trim(v_node->>'name'),
            coalesce((v_node->>'is_semifinished')::boolean, false),
            nullif(v_node->>'group_name', ''),
            false,
            nullif(v_node->>'owner_client', ''),
            coalesce(nullif(v_node->>'unit', ''), 'бр.'),
            case when jsonb_typeof(v_node->'drawings') = 'array' then v_node->'drawings' else '[]'::jsonb end)
    returning id into v_id;
    v_map   := v_map   || jsonb_build_object(v_node->>'key', v_id);
    v_codes := v_codes || jsonb_build_object(v_node->>'key', v_code);
    v_items := v_items || jsonb_build_object(
      'key', v_node->>'key', 'id', v_id, 'code', v_code, 'name', trim(v_node->>'name'),
      'needsDrawing', coalesce((v_node->>'needsDrawing')::boolean, false),
      'role', v_node->>'role', 'file', nullif(v_node->>'drawingFile', ''));
  end loop;

  if v_root is null then v_root := v_nodes->(v_n - 1)->>'key'; end if;
  v_root_id := (v_map->>v_root)::bigint;
  if v_root_id is null then raise exception 'bad_input: rootKey % не е сред изделията', v_root; end if;

  -- 2) Рецептите. Ред към друго НОВО изделие идва с child_key; към съществуващо — с child_id.
  for v_node in select * from jsonb_array_elements(v_nodes) loop
    v_id := (v_map->>(v_node->>'key'))::bigint;
    for v_line in select * from jsonb_array_elements(case when jsonb_typeof(v_node->'lines') = 'array' then v_node->'lines' else '[]'::jsonb end) loop
      v_child := null;
      if (v_line->>'child_key') is not null then
        v_child := (v_map->>(v_line->>'child_key'))::bigint;
        if v_child is null then raise exception 'bad_input: непознат child_key %', v_line->>'child_key'; end if;
      elsif (v_line->>'child_id') is not null then
        v_child := (v_line->>'child_id')::bigint;
      end if;
      if coalesce((v_line->>'quantity')::numeric, 0) <= 0 then raise exception 'bad_input: ред с количество 0 в %', v_node->>'name'; end if;
      insert into recipe_lines (product_id, position, material_id, child_product_id, operation_id, quantity, unit)
      values (v_id,
              (v_line->>'position')::int,
              (v_line->>'material_id')::bigint,
              v_child,
              (v_line->>'operation_id')::bigint,
              (v_line->>'quantity')::numeric,
              v_line->>'unit')
      returning id into v_line_id;
      if (v_line->>'lineCost') is not null then
        v_lcost := v_lcost || jsonb_build_object(v_line_id::text, (v_line->>'lineCost')::numeric);
      end if;
    end loop;
  end loop;

  -- 3) Регистърът на създаденото през Claude (за „Чакат чертеж“ и срещу повторен запис).
  v_rec := jsonb_build_object(
    'draftId', v_draft, 'at', v_at, 'by', p->>'by', 'createdVia', coalesce(nullif(p->>'via', ''), 'mcp-new'),
    'sourceId', null, 'sourceCode', '', 'suffix', '',
    'rootId', v_root_id, 'rootCode', v_codes->>v_root, 'items', v_items);
  insert into app_config (id, data, updated_at)
  values ('mcp_product_clones', jsonb_build_object('list', jsonb_build_array(v_rec)), now())
  on conflict (id) do update
    set data = jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{list}',
                         (case when jsonb_typeof(app_config.data->'list') = 'array' then app_config.data->'list' else '[]'::jsonb end) || v_rec, true),
        updated_at = now();

  -- 4) Ръчните цени по ред (там, където ги пази Системата).
  if v_lcost <> '{}'::jsonb then
    insert into app_config (id, data, updated_at) values ('line_costs', v_lcost, now())
    on conflict (id) do update set data = coalesce(app_config.data, '{}'::jsonb) || v_lcost, updated_at = now();
  end if;

  -- 5) Клиентските кодове/имена (за разпознаване в заявките).
  for v_al in select * from jsonb_array_elements(case when jsonb_typeof(p->'aliases') = 'array' then p->'aliases' else '[]'::jsonb end) loop
    v_ck := v_al->>'clientKey';
    v_ac := v_al->>'code';
    v_id := (v_map->>(v_al->>'key'))::bigint;
    if coalesce(v_ck, '') = '' or coalesce(v_ac, '') = '' or v_id is null then raise exception 'bad_input: непълен псевдоним'; end if;
    if exists (select 1 from app_config c join products pr on pr.id = (c.data->'byClient'->v_ck->v_ac->>'productId')::bigint
                where c.id = 'product_aliases' and (c.data->'byClient'->v_ck->v_ac->>'productId') ~ '^[0-9]+$' and pr.id <> v_id) then
      continue;   -- означението вече се разпознава като друго изделие — остава така
    end if;
    v_entry := coalesce(v_al->'entry', '{}'::jsonb) || jsonb_build_object('productId', v_id, 'at', v_at);
    insert into app_config (id, data, updated_at)
    values ('product_aliases', jsonb_build_object('byClient', jsonb_build_object(v_ck, jsonb_build_object(v_ac, v_entry))), now())
    on conflict (id) do update
      set data = jsonb_set(
                   jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{byClient}', coalesce(app_config.data->'byClient', '{}'::jsonb), true),
                   array['byClient', v_ck],
                   coalesce(app_config.data->'byClient'->v_ck, '{}'::jsonb) || jsonb_build_object(v_ac, v_entry), true),
          updated_at = now();
  end loop;

  -- 6) Цени в ценовата листа на клиента (само където са подадени).
  for v_al in select * from jsonb_array_elements(case when jsonb_typeof(p->'prices') = 'array' then p->'prices' else '[]'::jsonb end) loop
    v_id := (v_map->>(v_al->>'key'))::bigint;
    if (v_al->>'clientId') is null or (v_al->'entry'->>'price') is null or v_id is null then raise exception 'bad_input: непълна цена'; end if;
    v_pl := 'pricelist_' || ((v_al->>'clientId')::bigint)::text;
    insert into app_config (id, data, updated_at)
    values (v_pl, jsonb_build_object('clientId', (v_al->>'clientId')::bigint, 'clientName', v_al->>'clientName',
                                     'entries', jsonb_build_object(v_id::text, v_al->'entry')), now())
    on conflict (id) do update
      set data = jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{entries}',
                           coalesce(app_config.data->'entries', '{}'::jsonb) || jsonb_build_object(v_id::text, v_al->'entry'), true),
          updated_at = now();
  end loop;

  return jsonb_build_object('ok', true, 'already', false, 'record', v_rec);
end;
$$;

revoke all on function public.mcp_create_products(jsonb) from public;
revoke all on function public.mcp_create_products(jsonb) from anon;
revoke all on function public.mcp_create_products(jsonb) from authenticated;
grant execute on function public.mcp_create_products(jsonb) to service_role;

-- ============ 3. Промяна на една рецепта (с версия преди това) ============
-- p = { draftId, productId, by, source, reason, summary, restoredFrom,
--       before: [{id, position, material_id, child_product_id, operation_id, quantity, unit, lineCost}],
--       target: [{id|null, position, material_id, child_product_id, operation_id, quantity, unit, lineCost|null}] }
-- before = рецептата, каквато я е видял Данко в черновата. Ако междувременно е
-- пипната, функцията отказва (recipe_changed) и нищо не се записва.
create or replace function public.mcp_recipe_apply(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_draft  text   := nullif(trim(coalesce(p->>'draftId', '')), '');
  v_pid    bigint := (p->>'productId')::bigint;
  v_before jsonb  := case when jsonb_typeof(p->'before') = 'array' then p->'before' else '[]'::jsonb end;
  v_target jsonb  := case when jsonb_typeof(p->'target') = 'array' then p->'target' else null end;
  v_prev   record;
  v_lc     jsonb;
  v_now    jsonb;
  v_exp    jsonb;
  v_ver    int;
  v_line   jsonb;
  v_id     bigint;
  v_new    jsonb := '[]'::jsonb;
  v_set    jsonb := '{}'::jsonb;    -- ръчни цени за слагане (ред → EUR)
  v_del    text[] := '{}';          -- ръчни цени за махане (ключове)
  v_keep   bigint[] := '{}';
  v_cycle  boolean;
begin
  if v_draft is null then raise exception 'bad_input: липсва draftId'; end if;
  if v_pid is null then raise exception 'bad_input: липсва productId'; end if;
  if v_target is null then raise exception 'bad_input: липсва target'; end if;
  if jsonb_array_length(v_target) > 200 then raise exception 'bad_input: твърде много редове'; end if;

  perform pg_advisory_xact_lock(hashtext('mcp_recipe_apply'));
  if not exists (select 1 from products where id = v_pid for update) then
    raise exception 'not_found: изделието с id % вече го няма', v_pid;
  end if;

  -- Повторно извикване за същата чернова → вече е записано.
  select version, id into v_prev from recipe_versions where draft_id = v_draft limit 1;
  if found then
    return jsonb_build_object('ok', true, 'already', true, 'version', v_prev.version);
  end if;

  select coalesce(data, '{}'::jsonb) into v_lc from app_config where id = 'line_costs' for update;
  v_lc := coalesce(v_lc, '{}'::jsonb);

  -- Рецептата СЕГА (с ръчните цени) — тя е и снимката на старата версия.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'position', l.position, 'material_id', l.material_id, 'child_product_id', l.child_product_id,
           'operation_id', l.operation_id, 'quantity', l.quantity, 'unit', l.unit, 'line_cost', l.line_cost,
           'lineCost', case when trim(v_lc->>(l.id::text)) ~ '^-?([0-9]+\.?[0-9]*|\.[0-9]+)$' then trim(v_lc->>(l.id::text))::numeric else null end)
         order by l.position nulls last, l.id), '[]'::jsonb)
    into v_now
    from recipe_lines l where l.product_id = v_pid;

  -- Същата ли е, каквато я видя Данко? (сравнение по ред: id, съставка, количество, ръчна цена,
  -- място в реда и мярка — пренареждане от екрана след черновата също е промяна)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', (e->>'id')::bigint, 'm', (e->>'material_id')::bigint, 'c', (e->>'child_product_id')::bigint, 'o', (e->>'operation_id')::bigint,
           'q', round((e->>'quantity')::numeric, 4), 'lc', round((e->>'lineCost')::numeric, 4),
           'p', (e->>'position')::int, 'u', nullif(e->>'unit', '')) order by (e->>'id')::bigint), '[]'::jsonb)
    into v_exp from jsonb_array_elements(v_before) e;
  if v_exp <> (select coalesce(jsonb_agg(jsonb_build_object(
           'id', (e->>'id')::bigint, 'm', (e->>'material_id')::bigint, 'c', (e->>'child_product_id')::bigint, 'o', (e->>'operation_id')::bigint,
           'q', round((e->>'quantity')::numeric, 4), 'lc', round((e->>'lineCost')::numeric, 4),
           'p', (e->>'position')::int, 'u', nullif(e->>'unit', '')) order by (e->>'id')::bigint), '[]'::jsonb)
         from jsonb_array_elements(v_now) e) then
    raise exception 'recipe_changed: рецептата е променена след черновата';
  end if;

  -- 1) СТАРАТА ВЕРСИЯ — първо снимката, после промяната.
  select coalesce(max(version), 0) + 1 into v_ver from recipe_versions where product_id = v_pid;
  insert into recipe_versions (product_id, version, lines, summary, reason, changed_by, source, draft_id, restored_from)
  values (v_pid, v_ver, v_now, nullif(p->>'summary', ''), nullif(p->>'reason', ''), nullif(p->>'by', ''),
          coalesce(nullif(p->>'source', ''), 'mcp'), v_draft, (p->>'restoredFrom')::int);

  -- 2) Редовете: съществуващите се обновяват на място (id-то им се пази), новите се добавят.
  for v_line in select * from jsonb_array_elements(v_target) loop
    if ((v_line->>'material_id') is not null)::int + ((v_line->>'child_product_id') is not null)::int + ((v_line->>'operation_id') is not null)::int <> 1 then
      raise exception 'bad_input: ред без съставка или с повече от една';
    end if;
    if (v_line->>'quantity') is null or (v_line->>'quantity')::numeric < 0 then raise exception 'bad_input: ред без количество или с отрицателно'; end if;
    if (v_line->>'child_product_id')::bigint = v_pid then raise exception 'cycle: изделието не може да съдържа себе си'; end if;
    v_id := (v_line->>'id')::bigint;
    if v_id is not null then
      update recipe_lines
         set position = (v_line->>'position')::int,
             material_id = (v_line->>'material_id')::bigint,
             child_product_id = (v_line->>'child_product_id')::bigint,
             operation_id = (v_line->>'operation_id')::bigint,
             quantity = (v_line->>'quantity')::numeric,
             unit = v_line->>'unit'
       where id = v_id and product_id = v_pid;
      if not found then raise exception 'recipe_changed: ред % вече го няма', v_id; end if;
    else
      insert into recipe_lines (product_id, position, material_id, child_product_id, operation_id, quantity, unit)
      values (v_pid, (v_line->>'position')::int, (v_line->>'material_id')::bigint, (v_line->>'child_product_id')::bigint,
              (v_line->>'operation_id')::bigint, (v_line->>'quantity')::numeric, v_line->>'unit')
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
    if (v_line->>'lineCost') is not null and (v_line->>'operation_id') is not null then
      v_set := v_set || jsonb_build_object(v_id::text, (v_line->>'lineCost')::numeric);
    else
      v_del := v_del || v_id::text;
    end if;
    v_new := v_new || jsonb_build_object('id', v_id, 'position', (v_line->>'position')::int);
  end loop;

  -- 3) Махнатите редове (и ръчните им цени).
  select coalesce(array_agg(l.id::text), '{}') || v_del into v_del
    from recipe_lines l where l.product_id = v_pid and not (l.id = any(v_keep));
  delete from recipe_lines where product_id = v_pid and not (id = any(v_keep));

  -- 4) Цикъл в дървото (изделието да не се окаже вложено в себе си през друг възел).
  with recursive down(id) as (
    select child_product_id from recipe_lines where product_id = v_pid and child_product_id is not null
    union
    select l.child_product_id from recipe_lines l join down d on l.product_id = d.id where l.child_product_id is not null
  )
  select exists (select 1 from down where id = v_pid) into v_cycle;
  if v_cycle then raise exception 'cycle: изделието се оказва вложено в самото себе си'; end if;

  -- 5) Ръчните цени по ред — само ключовете на тази рецепта.
  if v_set <> '{}'::jsonb or exists (select 1 from unnest(v_del) k where v_lc ? k) then
    insert into app_config (id, data, updated_at) values ('line_costs', v_set, now())
    on conflict (id) do update
      set data = (coalesce(app_config.data, '{}'::jsonb) - v_del) || v_set, updated_at = now();
  end if;

  return jsonb_build_object('ok', true, 'already', false, 'version', v_ver, 'lines', v_new);
end;
$$;

revoke all on function public.mcp_recipe_apply(jsonb) from public;
revoke all on function public.mcp_recipe_apply(jsonb) from anon;
revoke all on function public.mcp_recipe_apply(jsonb) from authenticated;
grant execute on function public.mcp_recipe_apply(jsonb) to service_role;

-- Регистрите да съществуват (за да ги чете приложението без грешка).
insert into app_config (id, data) values ('mcp_product_clones', '{"list":[]}'::jsonb) on conflict (id) do nothing;
insert into app_config (id, data) values ('mcp_recipe_drafts',  '{"list":[]}'::jsonb) on conflict (id) do nothing;

select 'Готово: recipe_versions, mcp_create_products и mcp_recipe_apply са създадени.' as status;
