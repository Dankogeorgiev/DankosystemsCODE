-- Данко Системс — НОВО ИЗДЕЛИЕ ПО ОБРАЗЕЦ през Claude (MCP), задание 5.
-- Пуска се ВЕДНЪЖ в Supabase → SQL Editor (може и повторно — нищо не чупи).
--
-- Какво прави: една функция, която записва новите изделия и рецептите им
-- В ЕДНА ТРАНЗАКЦИЯ — ако някой запис падне, не остава нищо (няма половин
-- дърво). Функцията САМО ДОБАВЯ нови редове в products и recipe_lines; нито
-- един съществуващ ред на изделие или рецепта не се променя и не се трие.
--
-- Кодовете се взимат тук, под ключ: следващият свободен пореден номер по
-- същото правило като при ръчно въвеждане (най-големият цифров код сред
-- изделия, материали и операции + 1).
--
-- Вика я само Edge функцията mcp (service_role), след „Създай изделието“.

create or replace function public.mcp_clone_products(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_draft   text := nullif(trim(coalesce(p->>'draftId', '')), '');
  v_n       int  := coalesce(jsonb_array_length(case when jsonb_typeof(p->'nodes') = 'array' then p->'nodes' else '[]'::jsonb end), 0);
  v_reg     jsonb;
  v_prev    jsonb;
  v_dup     text;
  v_max     numeric;
  v_i       int := 0;
  v_node    jsonb;
  v_line    jsonb;
  v_id      bigint;
  v_code    text;
  v_child   bigint;
  v_line_id bigint;
  v_map     jsonb := '{}'::jsonb;   -- ключ на възела → новото id
  v_codes   jsonb := '{}'::jsonb;   -- ключ на възела → новия код
  v_items   jsonb := '[]'::jsonb;
  v_manual  jsonb := '{}'::jsonb;   -- пренесени ръчни себестойности (ново id → EUR)
  v_lcost   jsonb := '{}'::jsonb;   -- пренесени ръчни цени по ред (нов ред → EUR)
  v_root    text := p->>'rootKey';
  v_root_id bigint;
  v_rec     jsonb;
  v_ck      text;
  v_ac      text;
  v_entry   jsonb;
  v_pl      text;
begin
  if v_draft is null then raise exception 'bad_input: липсва draftId'; end if;
  if v_n < 1 or v_n > 60 then raise exception 'bad_input: брой нови изделия % (позволени 1–60)', v_n; end if;
  if v_root is null then raise exception 'bad_input: липсва rootKey'; end if;

  -- Един запис наведнъж: кодовете и проверките са под ключ до края на транзакцията.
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
     where lower(trim(pr.name)) in (select lower(trim(n->>'name')) from jsonb_array_elements(p->'nodes') n);
    if v_dup is not null then raise exception 'duplicate_name: %', v_dup; end if;
  end if;

  -- Следващият свободен код — както erpNextCode в приложението.
  select coalesce(max(c::numeric), 0) into v_max
    from (select code as c from products
          union all select code from materials
          union all select code from operations) t
   where c ~ '^[0-9]+$' and length(c) <= 18;
  if v_max <= 0 then raise exception 'no_code_base: няма цифрови кодове, от които да продължи номерацията'; end if;

  -- 1) Новите изделия (всяко е копие на образеца си: група, мярка, клиент, тип).
  for v_node in select * from jsonb_array_elements(p->'nodes') loop
    v_i := v_i + 1;
    if coalesce(trim(v_node->>'name'), '') = '' or coalesce(v_node->>'key', '') = '' then
      raise exception 'bad_input: възел без име или ключ';
    end if;
    if v_map ? (v_node->>'key') then raise exception 'bad_input: повторен ключ %', v_node->>'key'; end if;
    if not exists (select 1 from products where id = (v_node->>'fromId')::bigint) then
      raise exception 'source_missing: образецът с id % вече го няма', v_node->>'fromId';
    end if;
    v_code := trunc(v_max + v_i)::text;
    insert into products (code, name, is_semifinished, group_name, needs_recipe, owner_client, unit, drawings)
    values (v_code,
            trim(v_node->>'name'),
            coalesce((v_node->>'is_semifinished')::boolean, false),
            nullif(v_node->>'group_name', ''),
            coalesce((v_node->>'needs_recipe')::boolean, false),
            nullif(v_node->>'owner_client', ''),
            coalesce(nullif(v_node->>'unit', ''), 'бр.'),
            '[]'::jsonb)                       -- чертежите НЕ се копират
    returning id into v_id;
    v_map   := v_map   || jsonb_build_object(v_node->>'key', v_id);
    v_codes := v_codes || jsonb_build_object(v_node->>'key', v_code);
    v_items := v_items || jsonb_build_object(
      'key', v_node->>'key', 'id', v_id, 'code', v_code, 'name', trim(v_node->>'name'),
      'fromId', (v_node->>'fromId')::bigint, 'fromCode', v_node->>'fromCode',
      'needsDrawing', coalesce((v_node->>'needsDrawing')::boolean, false),
      'role', v_node->>'role');
    if (v_node->>'manualCost') is not null then
      v_manual := v_manual || jsonb_build_object(v_id::text, (v_node->>'manualCost')::numeric);
    end if;
  end loop;

  v_root_id := (v_map->>v_root)::bigint;
  if v_root_id is null then raise exception 'bad_input: rootKey % не е сред възлите', v_root; end if;

  -- 2) Рецептите им. Ред към друго НОВО изделие идва с child_key; към общо — с child_id.
  for v_node in select * from jsonb_array_elements(p->'nodes') loop
    v_id := (v_map->>(v_node->>'key'))::bigint;
    for v_line in select * from jsonb_array_elements(case when jsonb_typeof(v_node->'lines') = 'array' then v_node->'lines' else '[]'::jsonb end) loop
      v_child := null;
      if (v_line->>'child_key') is not null then
        v_child := (v_map->>(v_line->>'child_key'))::bigint;
        if v_child is null then raise exception 'bad_input: непознат child_key %', v_line->>'child_key'; end if;
      elsif (v_line->>'child_id') is not null then
        v_child := (v_line->>'child_id')::bigint;
      end if;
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

  -- 3) Регистърът на създаденото през Claude (за справката „Чакат чертеж“ и срещу дубликати).
  v_rec := jsonb_build_object(
    'draftId', v_draft, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'by', p->>'by', 'createdVia', 'mcp',
    'sourceId', (p->>'sourceId')::bigint, 'sourceCode', p->>'sourceCode', 'suffix', p->>'suffix',
    'rootId', v_root_id, 'rootCode', v_codes->>v_root, 'items', v_items);
  insert into app_config (id, data, updated_at)
  values ('mcp_product_clones', jsonb_build_object('list', jsonb_build_array(v_rec)), now())
  on conflict (id) do update
    set data = jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{list}',
                         (case when jsonb_typeof(app_config.data->'list') = 'array' then app_config.data->'list' else '[]'::jsonb end) || v_rec, true),
        updated_at = now();

  -- 4) Пренесени ръчни себестойности (за да е цената на копието като на образеца).
  if v_manual <> '{}'::jsonb then
    insert into app_config (id, data, updated_at) values ('manual_costs', v_manual, now())
    on conflict (id) do update set data = coalesce(app_config.data, '{}'::jsonb) || v_manual, updated_at = now();
  end if;
  if v_lcost <> '{}'::jsonb then
    insert into app_config (id, data, updated_at) values ('line_costs', v_lcost, now())
    on conflict (id) do update set data = coalesce(app_config.data, '{}'::jsonb) || v_lcost, updated_at = now();
  end if;

  -- 5) Клиентското име на върховото изделие (за разпознаване в заявките).
  if jsonb_typeof(p->'alias') = 'object' then
    v_ck := p->'alias'->>'clientKey';
    v_ac := p->'alias'->>'code';
    if coalesce(v_ck, '') = '' or coalesce(v_ac, '') = '' then raise exception 'bad_input: непълен псевдоним'; end if;
    v_entry := coalesce(p->'alias'->'entry', '{}'::jsonb)
               || jsonb_build_object('productId', v_root_id, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
    insert into app_config (id, data, updated_at)
    values ('product_aliases', jsonb_build_object('byClient', jsonb_build_object(v_ck, jsonb_build_object(v_ac, v_entry))), now())
    on conflict (id) do update
      set data = jsonb_set(
                   jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{byClient}', coalesce(app_config.data->'byClient', '{}'::jsonb), true),
                   array['byClient', v_ck],
                   coalesce(app_config.data->'byClient'->v_ck, '{}'::jsonb) || jsonb_build_object(v_ac, v_entry), true),
          updated_at = now();
  end if;

  -- 6) Цена в ценовата листа на клиента (само ако е подадена) — нов ключ за новото изделие.
  if jsonb_typeof(p->'price') = 'object' then
    if (p->'price'->>'clientId') is null or (p->'price'->'entry'->>'price') is null then raise exception 'bad_input: непълна цена'; end if;
    v_pl := 'pricelist_' || ((p->'price'->>'clientId')::bigint)::text;
    insert into app_config (id, data, updated_at)
    values (v_pl, jsonb_build_object('clientId', (p->'price'->>'clientId')::bigint, 'clientName', p->'price'->>'clientName',
                                     'entries', jsonb_build_object(v_root_id::text, p->'price'->'entry')), now())
    on conflict (id) do update
      set data = jsonb_set(coalesce(app_config.data, '{}'::jsonb), '{entries}',
                           coalesce(app_config.data->'entries', '{}'::jsonb) || jsonb_build_object(v_root_id::text, p->'price'->'entry'), true),
          updated_at = now();
  end if;

  return jsonb_build_object('ok', true, 'already', false, 'record', v_rec);
end;
$$;

revoke all on function public.mcp_clone_products(jsonb) from public;
revoke all on function public.mcp_clone_products(jsonb) from anon;
revoke all on function public.mcp_clone_products(jsonb) from authenticated;
grant execute on function public.mcp_clone_products(jsonb) to service_role;

-- Регистърът да съществува (за да го чете приложението без грешка).
insert into app_config (id, data) values ('mcp_product_clones', '{"list":[]}'::jsonb) on conflict (id) do nothing;
insert into app_config (id, data) values ('mcp_clone_drafts',  '{"list":[]}'::jsonb) on conflict (id) do nothing;

select 'Готово: mcp_clone_products е създадена.' as status;
