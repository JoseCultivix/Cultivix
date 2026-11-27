-- 0015 · Estado del cultivo (BBCH) en cada tratamiento y código OEPP del cultivo
alter table aplicaciones add column if not exists estado_fenologico text; -- nombre que ve el agricultor (p. ej. «Plena floración»)
alter table aplicaciones add column if not exists bbch text;              -- código BBCH de dos cifras (p. ej. «65»)

alter table cultivos add column if not exists codigo_oepp text;
update cultivos set codigo_oepp = v.c from (values
  ('Olivar','OLVEU'), ('Pistacho','PIAVE'), ('Almendro','PRNDU'), ('Viñedo','VITVI'), ('Espárrago verde','ASPOF')) v(n, c)
where cultivos.empresa_id is null and cultivos.nombre = v.n and cultivos.codigo_oepp is null;

create or replace function guardar_parte(payload jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_emp   uuid := (payload->>'empresa_id')::uuid;
  v_id    uuid := nullif(payload->>'id','')::uuid;
  v_estado text := coalesce(payload->>'estado', 'pendiente');
  v_sup   numeric;
  v_apl   uuid;
  v_trab  uuid[];
  p jsonb;
begin
  if v_emp is null then raise exception 'empresa_id obligatorio'; end if;
  if not es_miembro(v_emp) then raise exception 'Sin acceso a esta empresa'; end if;
  -- Un trabajador nunca valida su propio parte (FLUJO-061)
  if not es_gestor(v_emp) and v_estado = 'validado' then v_estado := 'pendiente'; end if;

  -- Idempotencia offline
  if v_id is null and payload ? 'id_local' then
    select id into v_id from partes_trabajo where empresa_id = v_emp and id_local = payload->>'id_local';
    if v_id is not null and not (payload ? 'forzar_actualizacion') then return v_id; end if;
  end if;

  if v_id is null then
    insert into partes_trabajo (empresa_id, labor_id, fecha, inicio, fin, horas_totales, estado, origen,
      observaciones, gps_inicio, gps_fin, recorrido, tipo_trabajo, cliente_id, precio_terceros, id_local)
    values (v_emp, nullif(payload->>'labor_id','')::uuid,
      coalesce(nullif(payload->>'fecha','')::date, current_date),
      nullif(payload->>'inicio','')::timestamptz, nullif(payload->>'fin','')::timestamptz,
      nullif(payload->>'horas_totales','')::numeric, v_estado, coalesce(payload->>'origen','manual'),
      payload->>'observaciones', payload->'gps_inicio', payload->'gps_fin', payload->'recorrido',
      coalesce(payload->>'tipo_trabajo','propio'), nullif(payload->>'cliente_id','')::uuid,
      nullif(payload->>'precio_terceros','')::numeric, payload->>'id_local')
    returning id into v_id;
  else
    update partes_trabajo set
      labor_id      = nullif(payload->>'labor_id','')::uuid,
      fecha         = coalesce(nullif(payload->>'fecha','')::date, fecha),
      inicio        = coalesce(nullif(payload->>'inicio','')::timestamptz, inicio),
      fin           = nullif(payload->>'fin','')::timestamptz,
      horas_totales = coalesce(nullif(payload->>'horas_totales','')::numeric, horas_totales),
      estado        = v_estado,
      observaciones = payload->>'observaciones',
      gps_fin       = coalesce(payload->'gps_fin', gps_fin),
      recorrido     = coalesce(payload->'recorrido', recorrido),
      tipo_trabajo  = coalesce(payload->>'tipo_trabajo', tipo_trabajo),
      cliente_id    = nullif(payload->>'cliente_id','')::uuid,
      precio_terceros = nullif(payload->>'precio_terceros','')::numeric
    where id = v_id;
    if not found then raise exception 'Parte no encontrado o sin permiso'; end if;
    delete from partes_trabajo_recintos     where parte_trabajo_id = v_id;
    delete from partes_trabajo_trabajadores where parte_trabajo_id = v_id;
    delete from partes_trabajo_maquinaria   where parte_trabajo_id = v_id;
    delete from partes_trabajo_aperos       where parte_trabajo_id = v_id;
    delete from aplicaciones                where parte_trabajo_id = v_id;
    delete from riegos_parte                where parte_trabajo_id = v_id;
  end if;

  -- Si se dan horas pero no inicio/fin, respétalas
  if payload ? 'horas_totales' and nullif(payload->>'horas_totales','') is not null then
    update partes_trabajo set horas_totales = (payload->>'horas_totales')::numeric
     where id = v_id and (inicio is null or fin is null);
  end if;

  insert into partes_trabajo_recintos (parte_trabajo_id, recinto_id, superficie_trabajada_ha, detectado_gps)
  select v_id, r.id, r.superficie_sigpac_ha, coalesce((payload->>'detectado_gps')::boolean, false)
    from recintos r
   where r.empresa_id = v_emp
     and r.id in (select (jsonb_array_elements_text(coalesce(payload->'recinto_ids','[]'::jsonb)))::uuid);

  select array_agg(x::uuid) into v_trab
    from jsonb_array_elements_text(coalesce(payload->'trabajador_ids','[]'::jsonb)) x;
  if v_trab is null or array_length(v_trab,1) is null then
    -- Por defecto: quien registra el parte
    select array_agg(id) into v_trab from trabajadores where empresa_id = v_emp and usuario_id = auth.uid();
  end if;
  insert into partes_trabajo_trabajadores (parte_trabajo_id, trabajador_id)
  select v_id, t from unnest(coalesce(v_trab, array[]::uuid[])) t;

  insert into partes_trabajo_maquinaria (parte_trabajo_id, maquinaria_id)
  select v_id, (x)::uuid from jsonb_array_elements_text(coalesce(payload->'maquinaria_ids','[]'::jsonb)) x;

  insert into partes_trabajo_aperos (parte_trabajo_id, apero_id)
  select v_id, (x)::uuid from jsonb_array_elements_text(coalesce(payload->'apero_ids','[]'::jsonb)) x;

  -- Aplicación de productos (genera cuaderno de campo y consume stock lógico)
  if payload ? 'aplicacion' and jsonb_typeof(payload->'aplicacion') = 'object'
     and jsonb_array_length(coalesce(payload->'aplicacion'->'productos','[]'::jsonb)) > 0 then
    select coalesce(sum(superficie_trabajada_ha),0) into v_sup from partes_trabajo_recintos where parte_trabajo_id = v_id;
    insert into aplicaciones (empresa_id, parte_trabajo_id, tipo, plaga_o_motivo, volumen_caldo_l_ha,
                             metodo_aplicacion, eficacia, justificacion, estado_fenologico, bbch)
    values (v_emp, v_id, coalesce(payload->'aplicacion'->>'tipo','fitosanitario'),
            payload->'aplicacion'->>'plaga_o_motivo',
            nullif(payload->'aplicacion'->>'volumen_caldo_l_ha','')::numeric,
            nullif(payload->'aplicacion'->>'metodo_aplicacion',''),
            nullif(payload->'aplicacion'->>'eficacia',''),
            nullif(payload->'aplicacion'->>'justificacion',''),
            nullif(payload->'aplicacion'->>'estado_fenologico',''),
            nullif(payload->'aplicacion'->>'bbch',''))
    returning id into v_apl;
    for p in select * from jsonb_array_elements(payload->'aplicacion'->'productos') loop
      insert into aplicaciones_productos (aplicacion_id, producto_id, dosis_ha, unidad_dosis, cantidad_total)
      values (v_apl, (p->>'producto_id')::uuid, nullif(p->>'dosis_ha','')::numeric, p->>'unidad_dosis',
              coalesce(nullif(p->>'cantidad_total','')::numeric,
                       round(nullif(p->>'dosis_ha','')::numeric * nullif(v_sup,0), 3)));
    end loop;
  end if;

  -- Riego: agua aplicada (m³/ha o total) y sistema
  if payload ? 'riego' and jsonb_typeof(payload->'riego') = 'object'
     and (nullif(payload->'riego'->>'m3_ha','') is not null or nullif(payload->'riego'->>'volumen_m3','') is not null) then
    select coalesce(sum(superficie_trabajada_ha),0) into v_sup from partes_trabajo_recintos where parte_trabajo_id = v_id;
    insert into riegos_parte (parte_trabajo_id, sistema, m3_ha, volumen_m3, origen_agua, fertirrigacion)
    values (v_id, nullif(payload->'riego'->>'sistema',''),
            coalesce(nullif(payload->'riego'->>'m3_ha','')::numeric,
                     round(nullif(payload->'riego'->>'volumen_m3','')::numeric / nullif(v_sup,0), 2)),
            coalesce(nullif(payload->'riego'->>'volumen_m3','')::numeric,
                     round(nullif(payload->'riego'->>'m3_ha','')::numeric * nullif(v_sup,0), 2)),
            nullif(payload->'riego'->>'origen_agua',''),
            coalesce((payload->'riego'->>'fertirrigacion')::boolean, false));
  end if;

  if es_gestor(v_emp) and v_estado = 'validado' then
    update partes_trabajo set validado_por = auth.uid(), validado_en = now()
     where id = v_id and validado_por is null;
  end if;

  return v_id;
end $$;


create or replace view v_cuaderno_campo with (security_invoker = true) as
select p.empresa_id, p.id as parte_trabajo_id, p.fecha, ptr.campana_id,
  r.id as recinto_id, r.referencia_sigpac, pa.nombre as parcela, r.superficie_sigpac_ha,
  ptr.superficie_trabajada_ha,
  (select cu.nombre from cultivos cu where cu.id = cultivo_de_recinto(r.id, p.fecha)) as cultivo,
  a.tipo as tipo_aplicacion, a.plaga_o_motivo,
  pr.nombre as producto, pr.numero_registro, pr.materia_activa,
  ap.dosis_ha, ap.unidad_dosis,
  coalesce(round(ap.dosis_ha * ptr.superficie_trabajada_ha, 3), ap.cantidad_total) as cantidad_recinto,
  ap.cantidad_total as cantidad_total_parte,
  l.nombre as labor,
  (select string_agg(m.nombre, ', ') from partes_trabajo_maquinaria x join maquinaria m on m.id = x.maquinaria_id
     where x.parte_trabajo_id = p.id) as maquinaria,
  (select string_agg(t.nombre || coalesce(' '||t.apellidos,''), ', ') from partes_trabajo_trabajadores x
     join trabajadores t on t.id = x.trabajador_id where x.parte_trabajo_id = p.id) as aplicador,
  p.estado,
  -- columnas nuevas (0008)
  a.id as aplicacion_id, pr.id as producto_id, pr.tipo as tipo_producto, pr.unidad as unidad_producto,
  pr.riqueza_n, pr.riqueza_p2o5, pr.riqueza_k2o, pr.n_organico,
  a.metodo_aplicacion, a.eficacia, a.justificacion, a.volumen_caldo_l_ha,
  (select string_agg(coalesce(m.numero_roma, '—'), ', ') from partes_trabajo_maquinaria x join maquinaria m on m.id = x.maquinaria_id
     where x.parte_trabajo_id = p.id) as numero_roma,
  (select string_agg(coalesce(t.numero_ropo, '—'), ', ') from partes_trabajo_trabajadores x
     join trabajadores t on t.id = x.trabajador_id where x.parte_trabajo_id = p.id) as numero_ropo,
  pr.plazo_seguridad_dias,
  ase.nombre as asesor, ase.numero_ropo as asesor_ropo,
  -- columnas nuevas (0015)
  a.estado_fenologico, a.bbch,
  (select cu.codigo_oepp from cultivos cu where cu.id = cultivo_de_recinto(r.id, p.fecha)) as codigo_oepp,
  (select rc.variedad from recinto_cultivos rc join campanas c on c.id = rc.campana_id
     where rc.recinto_id = r.id and p.fecha between c.fecha_inicio and c.fecha_fin
     order by c.fecha_inicio desc limit 1) as variedad
from partes_trabajo p
join aplicaciones a on a.parte_trabajo_id = p.id
join aplicaciones_productos ap on ap.aplicacion_id = a.id
join productos pr on pr.id = ap.producto_id
join partes_trabajo_recintos ptr on ptr.parte_trabajo_id = p.id
join recintos r on r.id = ptr.recinto_id
join parcelas pa on pa.id = r.parcela_id
left join labores l on l.id = p.labor_id
left join asesores ase on ase.id = a.asesor_id
where p.estado in ('validado','pendiente');
