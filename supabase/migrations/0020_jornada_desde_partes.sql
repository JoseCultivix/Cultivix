-- 0020 · Las horas de los partes de trabajo cuentan como jornada del trabajador
-- jornadas.origen: 'lista' (pasar lista, manda) o 'partes' (calculada de los partes del día).
alter table jornadas add column if not exists origen text not null default 'lista';
alter table jornadas drop constraint if exists jornadas_origen_check;
alter table jornadas add constraint jornadas_origen_check check (origen in ('lista','partes'));

-- Partes válidos de un trabajador en un día (no los de pasar lista, que ya tienen su jornada)
create or replace function partes_del_dia(p_trab uuid, p_fecha date) returns setof uuid
language sql stable security invoker set search_path = public as $$
  select p.id from partes_trabajo p join partes_trabajo_trabajadores x on x.parte_trabajo_id = p.id
   where x.trabajador_id = p_trab and p.fecha = p_fecha and p.estado in ('pendiente','validado') and p.origen <> 'lista'
$$;

-- Rehace la jornada «de partes» de un trabajador en un día. Si pasó lista ese día, no se toca.
create or replace function sincronizar_jornada(p_trab uuid, p_fecha date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid; v_tipo text; v_horas numeric; v_ent time; v_sal time; v_uno uuid; v_n int;
begin
  select empresa_id, tipo_trabajador into v_emp, v_tipo from trabajadores where id = p_trab;
  if v_emp is null or v_tipo = 'propietario' then return; end if;
  if exists (select 1 from jornadas where trabajador_id = p_trab and fecha = p_fecha and origen = 'lista') then return; end if;
  select coalesce(sum(coalesce(x.horas, p.horas_totales, 0)), 0),
         min((p.inicio at time zone 'Europe/Madrid')::time), max((p.fin at time zone 'Europe/Madrid')::time),
         count(distinct p.id), min(p.id::text)::uuid
    into v_horas, v_ent, v_sal, v_n, v_uno
    from partes_trabajo p join partes_trabajo_trabajadores x on x.parte_trabajo_id = p.id
   where x.trabajador_id = p_trab and p.fecha = p_fecha and p.estado in ('pendiente','validado') and p.origen <> 'lista';
  if v_horas <= 0 then
    delete from jornadas where trabajador_id = p_trab and fecha = p_fecha and origen = 'partes';
    return;
  end if;
  v_horas := least(v_horas, 24);
  insert into jornadas (empresa_id, trabajador_id, fecha, entrada, salida, pausa_min, horas, parte_trabajo_id, origen, observaciones)
  values (v_emp, p_trab, p_fecha, v_ent, v_sal, 0, v_horas, case when v_n = 1 then v_uno end, 'partes', 'Desde partes de trabajo')
  on conflict (trabajador_id, fecha) do update set
    entrada = excluded.entrada, salida = excluded.salida, horas = excluded.horas, parte_trabajo_id = excluded.parte_trabajo_id
  where jornadas.origen = 'partes';
end $$;

create or replace function trg_jornada_desde_ptt() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_f date;
begin
  if tg_op in ('INSERT','UPDATE') then
    select fecha into v_f from partes_trabajo where id = new.parte_trabajo_id;
    if v_f is not null then perform sincronizar_jornada(new.trabajador_id, v_f); end if;
  end if;
  if tg_op in ('DELETE','UPDATE') then
    select fecha into v_f from partes_trabajo where id = old.parte_trabajo_id;
    if v_f is not null then perform sincronizar_jornada(old.trabajador_id, v_f); end if;
  end if;
  return null;
end $$;
drop trigger if exists trg_ptt_jornada on partes_trabajo_trabajadores;
create trigger trg_ptt_jornada after insert or update or delete on partes_trabajo_trabajadores
  for each row execute function trg_jornada_desde_ptt();

-- Si cambia la fecha, el estado, las horas o el horario del parte, o se borra
create or replace function trg_jornada_desde_parte() returns trigger
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if tg_op = 'DELETE' then
    -- Al borrar el parte, sus líneas se borran en cascada y su trigger ya no encuentra la fecha: se rehace aquí
    for t in select trabajador_id from partes_trabajo_trabajadores where parte_trabajo_id = old.id loop
      delete from partes_trabajo_trabajadores where parte_trabajo_id = old.id and trabajador_id = t;
      perform sincronizar_jornada(t, old.fecha);
    end loop;
    return old;
  end if;
  if (new.fecha, new.estado, new.horas_totales, new.inicio, new.fin, new.origen) is distinct from (old.fecha, old.estado, old.horas_totales, old.inicio, old.fin, old.origen) then
    for t in select trabajador_id from partes_trabajo_trabajadores where parte_trabajo_id = new.id loop
      perform sincronizar_jornada(t, new.fecha);
      if old.fecha <> new.fecha then perform sincronizar_jornada(t, old.fecha); end if;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists trg_parte_jornada_upd on partes_trabajo;
create trigger trg_parte_jornada_upd after update on partes_trabajo for each row execute function trg_jornada_desde_parte();
drop trigger if exists trg_parte_jornada_del on partes_trabajo;
create trigger trg_parte_jornada_del before delete on partes_trabajo for each row execute function trg_jornada_desde_parte();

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
  v_quitados uuid[];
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
      insert into jornadas (empresa_id, trabajador_id, fecha, entrada, salida, pausa_min, horas, cuadrilla_id, parte_trabajo_id, observaciones, origen)
      values (v_emp, (t->>'trabajador_id')::uuid, v_fecha, nullif(t->>'entrada','')::time, nullif(t->>'salida','')::time,
              coalesce(nullif(t->>'pausa_min','')::int, 0), v_horas, nullif(g->>'cuadrilla_id','')::uuid, v_parte, nullif(t->>'observaciones',''), 'lista')
      on conflict (trabajador_id, fecha) do update set
        entrada = excluded.entrada, salida = excluded.salida, pausa_min = excluded.pausa_min, horas = excluded.horas,
        cuadrilla_id = excluded.cuadrilla_id, parte_trabajo_id = excluded.parte_trabajo_id, observaciones = excluded.observaciones,
        origen = 'lista';
      if v_parte is not null then
        update partes_trabajo_trabajadores set horas = v_horas
         where parte_trabajo_id = v_parte and trabajador_id = (t->>'trabajador_id')::uuid;
      end if;
    end loop;
  end loop;

  -- Lo que ya no está en la lista de ese día se quita (jornadas y partes creados al pasar lista)
  -- Quien ya no está en la lista: se quita su jornada de lista y se rehace desde sus partes, si tiene
  select coalesce(array_agg(trabajador_id), '{}') into v_quitados from jornadas
   where empresa_id = v_emp and fecha = v_fecha and origen = 'lista' and not (trabajador_id = any(v_presentes));
  delete from jornadas where empresa_id = v_emp and fecha = v_fecha and origen = 'lista' and not (trabajador_id = any(v_presentes));
  delete from partes_trabajo where empresa_id = v_emp and fecha = v_fecha and origen = 'lista' and not (id = any(v_partes));
  perform sincronizar_jornada(q, v_fecha) from unnest(v_quitados) q;

  return jsonb_build_object('jornadas', coalesce(array_length(v_presentes,1),0), 'partes', coalesce(array_length(v_partes,1),0));
end $$;

create or replace view v_jornadas_detalle with (security_invoker = true) as
select j.empresa_id, j.id as jornada_id, j.fecha, j.trabajador_id,
  t.nombre || coalesce(' ' || t.apellidos, '') as trabajador, t.dni, t.nss, t.tipo_trabajador, t.modalidad_pago,
  j.entrada, j.salida, j.pausa_min, j.horas,
  round(j.horas * coalesce(coste_hora_trabajador(t.id), 0), 2) as coste,
  c.nombre as cuadrilla, j.parte_trabajo_id,
  coalesce(l.nombre, (select string_agg(distinct l2.nombre, ', ') from partes_del_dia(j.trabajador_id, j.fecha) d join partes_trabajo p2 on p2.id = d left join labores l2 on l2.id = p2.labor_id)) as labor,
  (select string_agg(distinct coalesce(f.nombre, ''), ', ') from partes_trabajo_recintos x join recintos r on r.id = x.recinto_id
     join parcelas pa on pa.id = r.parcela_id left join fincas f on f.id = pa.finca_id
    where x.parte_trabajo_id = j.parte_trabajo_id or (j.origen = 'partes' and x.parte_trabajo_id in (select partes_del_dia(j.trabajador_id, j.fecha)))) as fincas,
  (select string_agg(distinct pa.nombre, ', ') from partes_trabajo_recintos x join recintos r on r.id = x.recinto_id
     join parcelas pa on pa.id = r.parcela_id
    where x.parte_trabajo_id = j.parte_trabajo_id or (j.origen = 'partes' and x.parte_trabajo_id in (select partes_del_dia(j.trabajador_id, j.fecha)))) as parcelas,
  j.observaciones, j.updated_at, j.origen
from jornadas j
join trabajadores t on t.id = j.trabajador_id
left join cuadrillas c on c.id = j.cuadrilla_id
left join partes_trabajo p on p.id = j.parte_trabajo_id
left join labores l on l.id = p.labor_id;

-- Jornadas de los partes que ya había
select sincronizar_jornada(s.trabajador_id, s.fecha)
  from (select distinct x.trabajador_id, p.fecha from partes_trabajo p join partes_trabajo_trabajadores x on x.parte_trabajo_id = p.id
         where p.estado in ('pendiente','validado') and p.origen <> 'lista') s;
