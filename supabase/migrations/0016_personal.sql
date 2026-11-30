-- 0016 · Personal: ficha ampliada, temporadas, cuadrillas y registro de jornada («pasar lista»)

-- 1. Ficha del trabajador
alter table trabajadores drop constraint if exists trabajadores_tipo_trabajador_check;
alter table trabajadores add constraint trabajadores_tipo_trabajador_check
  check (tipo_trabajador in ('propietario','fijo','fijo_discontinuo','eventual','autonomo','ett'));
alter table trabajadores add column if not exists nss text;                 -- nº afiliación Seguridad Social
alter table trabajadores add column if not exists categoria text;           -- tractorista, peón, encargado…
alter table trabajadores add column if not exists modalidad_pago text not null default 'hora';
alter table trabajadores drop constraint if exists trabajadores_modalidad_pago_check;
alter table trabajadores add constraint trabajadores_modalidad_pago_check check (modalidad_pago in ('hora','jornada','destajo'));
alter table trabajadores add column if not exists precio_jornada numeric(10,2);   -- coste de una jornada completa
alter table trabajadores add column if not exists horas_jornada numeric(4,2) not null default 6.5;
alter table trabajadores add column if not exists precio_destajo numeric(10,4);   -- € por unidad (fase 2)
alter table trabajadores add column if not exists unidad_destajo text;            -- kg, caja, árbol…
alter table trabajadores add column if not exists fecha_caducidad_carne date;
alter table trabajadores add column if not exists observaciones text;

-- Coste por hora efectivo: si cobra por jornada, precio jornada / horas de la jornada
create or replace function coste_hora_trabajador(p_id uuid) returns numeric
language sql stable security invoker set search_path = public as $$
  select case when t.modalidad_pago = 'jornada' and t.precio_jornada is not null
              then round(t.precio_jornada / nullif(t.horas_jornada, 0), 4)
              else t.coste_hora end
    from trabajadores t where t.id = p_id
$$;

create or replace function lineas_parte_defaults() returns trigger
language plpgsql as $$
declare v_horas numeric;
begin
  select horas_totales into v_horas from partes_trabajo where id = new.parte_trabajo_id;
  if new.horas is null then new.horas := v_horas; end if;
  if new.coste_hora is null then
    if tg_table_name = 'partes_trabajo_trabajadores' then
      new.coste_hora := coste_hora_trabajador(new.trabajador_id);
    elsif tg_table_name = 'partes_trabajo_maquinaria' then
      select coste_hora into new.coste_hora from maquinaria where id = new.maquinaria_id;
    elsif tg_table_name = 'partes_trabajo_aperos' then
      select coste_hora into new.coste_hora from aperos where id = new.apero_id;
    end if;
  end if;
  return new;
end $$;

-- 2. Temporadas (periodos de alta y baja). El temporero que repite conserva su ficha.
create table if not exists trabajador_periodos (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null references empresas(id) on delete cascade,
  trabajador_id uuid not null references trabajadores(id) on delete cascade,
  fecha_alta    date not null,
  fecha_baja    date,
  observaciones text,
  created_at    timestamptz not null default now(),
  check (fecha_baja is null or fecha_baja >= fecha_alta)
);
create index if not exists idx_periodos_trab on trabajador_periodos(trabajador_id, fecha_alta desc);
alter table trabajador_periodos enable row level security;
drop policy if exists periodos_sel on trabajador_periodos;
create policy periodos_sel on trabajador_periodos for select
  using (es_gestor(empresa_id) or exists (select 1 from trabajadores t where t.id = trabajador_id and t.usuario_id = auth.uid()));
drop policy if exists periodos_wr on trabajador_periodos;
create policy periodos_wr on trabajador_periodos for all using (es_gestor(empresa_id)) with check (es_gestor(empresa_id));

-- La ficha refleja el último periodo: activo si está de alta hoy
create or replace function sincronizar_periodos() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_t uuid := coalesce(new.trabajador_id, old.trabajador_id); u record;
begin
  select * into u from trabajador_periodos where trabajador_id = v_t order by fecha_alta desc, created_at desc limit 1;
  if found then
    update trabajadores set fecha_alta = u.fecha_alta, fecha_baja = u.fecha_baja,
           activo = (u.fecha_alta <= current_date + 30 and (u.fecha_baja is null or u.fecha_baja >= current_date))
     where id = v_t;
  end if;
  return null;
end $$;
drop trigger if exists trg_sinc_periodos on trabajador_periodos;
create trigger trg_sinc_periodos after insert or update or delete on trabajador_periodos
  for each row execute function sincronizar_periodos();

-- Periodos de los trabajadores que ya existen
insert into trabajador_periodos (empresa_id, trabajador_id, fecha_alta, fecha_baja)
select t.empresa_id, t.id, coalesce(t.fecha_alta, t.created_at::date),
       case when t.activo then null else coalesce(t.fecha_baja, current_date) end
  from trabajadores t
 where not exists (select 1 from trabajador_periodos p where p.trabajador_id = t.id);

-- 3. Cuadrillas
create table if not exists cuadrillas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas(id) on delete cascade,
  nombre      text not null,
  jefe_id     uuid references trabajadores(id) on delete set null,
  activa      boolean not null default true,
  created_at  timestamptz not null default now()
);
create table if not exists cuadrilla_miembros (
  cuadrilla_id  uuid not null references cuadrillas(id) on delete cascade,
  trabajador_id uuid not null references trabajadores(id) on delete cascade,
  primary key (cuadrilla_id, trabajador_id)
);
alter table cuadrillas enable row level security;
alter table cuadrilla_miembros enable row level security;
drop policy if exists cuadrillas_sel on cuadrillas;
create policy cuadrillas_sel on cuadrillas for select using (es_miembro(empresa_id));
drop policy if exists cuadrillas_wr on cuadrillas;
create policy cuadrillas_wr on cuadrillas for all using (es_gestor(empresa_id)) with check (es_gestor(empresa_id));
drop policy if exists cmiembros_sel on cuadrilla_miembros;
create policy cmiembros_sel on cuadrilla_miembros for select using (exists (select 1 from cuadrillas c where c.id = cuadrilla_id and es_miembro(c.empresa_id)));
drop policy if exists cmiembros_wr on cuadrilla_miembros;
create policy cmiembros_wr on cuadrilla_miembros for all
  using (exists (select 1 from cuadrillas c where c.id = cuadrilla_id and es_gestor(c.empresa_id)))
  with check (exists (select 1 from cuadrillas c where c.id = cuadrilla_id and es_gestor(c.empresa_id)));

-- 4. Registro de jornada (una fila por trabajador y día)
create table if not exists jornadas (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        uuid not null references empresas(id) on delete cascade,
  trabajador_id     uuid not null references trabajadores(id) on delete restrict,
  fecha             date not null,
  entrada           time,
  salida            time,
  pausa_min         integer not null default 0,
  horas             numeric(5,2) not null,
  cuadrilla_id      uuid references cuadrillas(id) on delete set null,
  parte_trabajo_id  uuid references partes_trabajo(id) on delete set null,
  observaciones     text,
  registrado_por    uuid references usuarios(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (trabajador_id, fecha),
  check (horas >= 0 and horas <= 24)
);
create index if not exists idx_jornadas_fecha on jornadas(empresa_id, fecha);
alter table jornadas enable row level security;
drop policy if exists jornadas_sel on jornadas;
create policy jornadas_sel on jornadas for select
  using (es_gestor(empresa_id) or exists (select 1 from trabajadores t where t.id = trabajador_id and t.usuario_id = auth.uid()));
drop policy if exists jornadas_wr on jornadas;
create policy jornadas_wr on jornadas for all using (es_gestor(empresa_id)) with check (es_gestor(empresa_id));
drop trigger if exists trg_jornadas_upd on jornadas;
create trigger trg_jornadas_upd before update on jornadas for each row execute function set_updated_at();

-- Historial de cambios del registro de jornada (no se puede alterar sin dejar rastro)
create table if not exists jornadas_historial (
  id          bigint generated always as identity primary key,
  jornada_id  uuid not null,
  empresa_id  uuid not null,
  accion      text not null check (accion in ('alta','cambio','borrado')),
  datos       jsonb not null,
  usuario_id  uuid default auth.uid(),
  momento     timestamptz not null default now()
);
create index if not exists idx_jhist on jornadas_historial(empresa_id, momento desc);
alter table jornadas_historial enable row level security;
drop policy if exists jhist_sel on jornadas_historial;
create policy jhist_sel on jornadas_historial for select using (es_gestor(empresa_id));
create or replace function historial_jornada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into jornadas_historial (jornada_id, empresa_id, accion, datos, usuario_id) values (new.id, new.empresa_id, 'alta', to_jsonb(new), auth.uid());
  elsif tg_op = 'UPDATE' then
    if (new.entrada, new.salida, new.pausa_min, new.horas) is distinct from (old.entrada, old.salida, old.pausa_min, old.horas) then
      insert into jornadas_historial (jornada_id, empresa_id, accion, datos, usuario_id)
      values (new.id, new.empresa_id, 'cambio', jsonb_build_object('antes', to_jsonb(old), 'despues', to_jsonb(new)), auth.uid());
    end if;
  else
    insert into jornadas_historial (jornada_id, empresa_id, accion, datos, usuario_id) values (old.id, old.empresa_id, 'borrado', to_jsonb(old), auth.uid());
  end if;
  return null;
end $$;
drop trigger if exists trg_hist_jornada on jornadas;
create trigger trg_hist_jornada after insert or update or delete on jornadas for each row execute function historial_jornada();

-- 5. Pasar lista: guarda las jornadas del día y crea/actualiza un parte por grupo (cuadrilla + labor + parcelas)
alter table partes_trabajo drop constraint if exists partes_trabajo_origen_check;
alter table partes_trabajo add constraint partes_trabajo_origen_check check (origen in ('manual','voz','ia','trabajador','offline','lista'));

create or replace function guardar_lista_dia(payload jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_emp   uuid := (payload->>'empresa_id')::uuid;
  v_fecha date := (payload->>'fecha')::date;
  g jsonb; t jsonb;
  v_parte uuid;
  v_horas numeric; v_max numeric;
  v_presentes uuid[] := '{}';
  v_partes uuid[] := '{}';
  v_ids jsonb;
begin
  if not es_gestor(v_emp) then raise exception 'Solo el titular o el encargado puede pasar lista'; end if;
  if v_fecha > current_date then raise exception 'No se puede registrar la jornada de un día futuro'; end if;

  for g in select * from jsonb_array_elements(coalesce(payload->'grupos','[]'::jsonb)) loop
    v_parte := nullif(g->>'parte_id','')::uuid;
    v_max := 0;
    v_ids := '[]'::jsonb;
    -- horas de cada trabajador: entrada/salida − pausa, o las horas indicadas
    for t in select * from jsonb_array_elements(coalesce(g->'trabajadores','[]'::jsonb)) loop
      v_horas := case
        when nullif(t->>'entrada','') is not null and nullif(t->>'salida','') is not null then
          round(greatest(0, extract(epoch from ((t->>'salida')::time - (t->>'entrada')::time)) / 3600.0 - coalesce(nullif(t->>'pausa_min','')::numeric, 0) / 60.0), 2)
        else coalesce(nullif(t->>'horas','')::numeric, 0) end;
      v_max := greatest(v_max, v_horas);
      v_presentes := v_presentes || (t->>'trabajador_id')::uuid;
      v_ids := v_ids || to_jsonb(t->>'trabajador_id');
    end loop;

    if nullif(g->>'labor_id','') is not null and jsonb_array_length(coalesce(g->'recinto_ids','[]'::jsonb)) > 0 and jsonb_array_length(v_ids) > 0 then
      v_parte := guardar_parte(jsonb_build_object(
        'empresa_id', v_emp, 'id', v_parte, 'fecha', v_fecha, 'labor_id', g->>'labor_id',
        'recinto_ids', g->'recinto_ids', 'trabajador_ids', v_ids,
        'maquinaria_ids', coalesce(g->'maquinaria_ids','[]'::jsonb), 'apero_ids', coalesce(g->'apero_ids','[]'::jsonb),
        'horas_totales', v_max, 'estado', 'validado', 'origen', 'lista',
        'observaciones', nullif(g->>'observaciones','')));
      update partes_trabajo set origen = 'lista' where id = v_parte;
      v_partes := v_partes || v_parte;
    elsif v_parte is not null then
      delete from partes_trabajo where id = v_parte and empresa_id = v_emp and origen = 'lista';
      v_parte := null;
    end if;

    for t in select * from jsonb_array_elements(coalesce(g->'trabajadores','[]'::jsonb)) loop
      v_horas := case
        when nullif(t->>'entrada','') is not null and nullif(t->>'salida','') is not null then
          round(greatest(0, extract(epoch from ((t->>'salida')::time - (t->>'entrada')::time)) / 3600.0 - coalesce(nullif(t->>'pausa_min','')::numeric, 0) / 60.0), 2)
        else coalesce(nullif(t->>'horas','')::numeric, 0) end;
      insert into jornadas (empresa_id, trabajador_id, fecha, entrada, salida, pausa_min, horas, cuadrilla_id, parte_trabajo_id, observaciones)
      values (v_emp, (t->>'trabajador_id')::uuid, v_fecha, nullif(t->>'entrada','')::time, nullif(t->>'salida','')::time,
              coalesce(nullif(t->>'pausa_min','')::int, 0), v_horas, nullif(g->>'cuadrilla_id','')::uuid, v_parte, nullif(t->>'observaciones',''))
      on conflict (trabajador_id, fecha) do update set
        entrada = excluded.entrada, salida = excluded.salida, pausa_min = excluded.pausa_min, horas = excluded.horas,
        cuadrilla_id = excluded.cuadrilla_id, parte_trabajo_id = excluded.parte_trabajo_id, observaciones = excluded.observaciones;
      if v_parte is not null then
        update partes_trabajo_trabajadores set horas = v_horas
         where parte_trabajo_id = v_parte and trabajador_id = (t->>'trabajador_id')::uuid;
      end if;
    end loop;
  end loop;

  -- Lo que ya no está en la lista de ese día se quita (jornadas y partes creados al pasar lista)
  delete from jornadas where empresa_id = v_emp and fecha = v_fecha and not (trabajador_id = any(v_presentes));
  delete from partes_trabajo where empresa_id = v_emp and fecha = v_fecha and origen = 'lista' and not (id = any(v_partes));

  return jsonb_build_object('jornadas', coalesce(array_length(v_presentes,1),0), 'partes', coalesce(array_length(v_partes,1),0));
end $$;
revoke execute on function guardar_lista_dia(jsonb) from public, anon;
grant execute on function guardar_lista_dia(jsonb) to authenticated;

-- 6. Resumen por trabajador y día (para consultas e informes)
create or replace view v_jornadas_detalle with (security_invoker = true) as
select j.empresa_id, j.id as jornada_id, j.fecha, j.trabajador_id,
  t.nombre || coalesce(' ' || t.apellidos, '') as trabajador, t.dni, t.nss, t.tipo_trabajador, t.modalidad_pago,
  j.entrada, j.salida, j.pausa_min, j.horas,
  round(j.horas * coalesce(coste_hora_trabajador(t.id), 0), 2) as coste,
  c.nombre as cuadrilla, j.parte_trabajo_id, l.nombre as labor,
  (select string_agg(distinct coalesce(f.nombre, ''), ', ') from partes_trabajo_recintos x join recintos r on r.id = x.recinto_id
     join parcelas pa on pa.id = r.parcela_id left join fincas f on f.id = pa.finca_id where x.parte_trabajo_id = j.parte_trabajo_id) as fincas,
  (select string_agg(distinct pa.nombre, ', ') from partes_trabajo_recintos x join recintos r on r.id = x.recinto_id
     join parcelas pa on pa.id = r.parcela_id where x.parte_trabajo_id = j.parte_trabajo_id) as parcelas,
  j.observaciones, j.updated_at
from jornadas j
join trabajadores t on t.id = j.trabajador_id
left join cuadrillas c on c.id = j.cuadrilla_id
left join partes_trabajo p on p.id = j.parte_trabajo_id
left join labores l on l.id = p.labor_id;

-- 7. Exportación RGPD con las tablas nuevas
create or replace function exportar_datos_empresa(p_empresa uuid) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare r jsonb := jsonb_build_object('exportado_en', now(), 'formato', 'Cultivix JSON v1'); t text; v jsonb;
begin
  if not es_admin(p_empresa) then raise exception 'Solo el titular o administrador puede exportar los datos'; end if;
  foreach t in array array['empresas','fincas','parcelas','recintos','campanas','recinto_cultivos','trabajadores',
    'maquinaria','aperos','maquinaria_documentos','averias','mantenimientos','labores','clientes','partes_trabajo',
    'proveedores','productos','albaranes_compra','stock_ajustes','aplicaciones','documentos','fotografias',
    'observaciones_agronomicas','destinos_cosecha','entregas_cosecha','liquidaciones_cosecha',
    'asesores','planes_abonado','consultas_agronomia','tareas_planificadas','compras_imputaciones','trabajador_periodos','cuadrillas','jornadas','jornadas_historial'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from %I x where %I = $1',
                   t, case when t = 'empresas' then 'id' else 'empresa_id' end)
      into v using p_empresa;
    r := r || jsonb_build_object(t, v);
  end loop;
  -- Tablas hijas sin empresa_id
  r := r || jsonb_build_object(
    'partes_trabajo_recintos', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from partes_trabajo_recintos x join partes_trabajo p on p.id = x.parte_trabajo_id where p.empresa_id = p_empresa),
    'partes_trabajo_trabajadores', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from partes_trabajo_trabajadores x join partes_trabajo p on p.id = x.parte_trabajo_id where p.empresa_id = p_empresa),
    'partes_trabajo_maquinaria', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from partes_trabajo_maquinaria x join partes_trabajo p on p.id = x.parte_trabajo_id where p.empresa_id = p_empresa),
    'partes_trabajo_aperos', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from partes_trabajo_aperos x join partes_trabajo p on p.id = x.parte_trabajo_id where p.empresa_id = p_empresa),
    'aplicaciones_productos', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from aplicaciones_productos x join aplicaciones a on a.id = x.aplicacion_id where a.empresa_id = p_empresa),
    'albaranes_compra_lineas', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from albaranes_compra_lineas x join albaranes_compra a on a.id = x.albaran_id where a.empresa_id = p_empresa),
    'riegos_parte', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from riegos_parte x join partes_trabajo p on p.id = x.parte_trabajo_id where p.empresa_id = p_empresa),
    'cuadrilla_miembros', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from cuadrilla_miembros x join cuadrillas c on c.id = x.cuadrilla_id where c.empresa_id = p_empresa),
    'entregas_cosecha_recintos', (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from entregas_cosecha_recintos x join entregas_cosecha e on e.id = x.entrega_id where e.empresa_id = p_empresa));
  return r;
end $$;
