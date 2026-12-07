-- 0019 · Aceituna: rendimiento de laboratorio, índice corrector y MGMS
-- rendimiento_pct sigue siendo el que se liquida (rendimiento industrial):
--   industrial = laboratorio − índice corrector
--   laboratorio = MGMS × (100 − humedad) / 100
alter table entregas_cosecha add column if not exists rendimiento_lab_pct numeric(6,2);
alter table entregas_cosecha add column if not exists indice_corrector numeric(6,2);
alter table entregas_cosecha add column if not exists mgms_pct numeric(6,2);
comment on column entregas_cosecha.rendimiento_pct is 'Rendimiento graso industrial % (el que se liquida)';

create or replace function guardar_entrega(payload jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_emp uuid := (payload->>'empresa_id')::uuid;
  v_id  uuid := nullif(payload->>'id','')::uuid;
  v_dest uuid := nullif(payload->>'destino_id','')::uuid;
  n numeric;
begin
  if not es_miembro(v_emp) then raise exception 'Sin acceso a esta empresa'; end if;
  if v_dest is null and coalesce(trim(payload->>'destino_nombre'),'') <> '' then
    select id into v_dest from destinos_cosecha where empresa_id = v_emp and lower(nombre) = lower(trim(payload->>'destino_nombre'));
    if v_dest is null then
      insert into destinos_cosecha (empresa_id, nombre, tipo)
      values (v_emp, trim(payload->>'destino_nombre'), coalesce(nullif(payload->>'destino_tipo',''),'almazara'))
      returning id into v_dest;
    end if;
  end if;

  if v_id is null then
    insert into entregas_cosecha (empresa_id, destino_id, cultivo_id, fecha, numero_ticket, calidad, variedad,
      kilos_brutos, kilos_netos, rendimiento_pct, humedad_pct, impurezas_pct, acidez, precio, precio_unidad,
      documento_id, observaciones)
    values (v_emp, v_dest, (payload->>'cultivo_id')::uuid,
      coalesce(nullif(payload->>'fecha','')::date, current_date), payload->>'numero_ticket',
      nullif(trim(payload->>'calidad'),''), nullif(trim(payload->>'variedad'),''),
      nullif(payload->>'kilos_brutos','')::numeric, (payload->>'kilos_netos')::numeric,
      nullif(payload->>'rendimiento_pct','')::numeric, nullif(payload->>'humedad_pct','')::numeric,
      nullif(payload->>'impurezas_pct','')::numeric, nullif(payload->>'acidez','')::numeric,
      case when es_gestor(v_emp) then nullif(payload->>'precio','')::numeric end,
      coalesce(nullif(payload->>'precio_unidad',''),'kg'),
      nullif(payload->>'documento_id','')::uuid, payload->>'observaciones')
    returning id into v_id;
  else
    update entregas_cosecha set
      destino_id = v_dest, cultivo_id = (payload->>'cultivo_id')::uuid,
      fecha = coalesce(nullif(payload->>'fecha','')::date, fecha),
      numero_ticket = payload->>'numero_ticket',
      calidad = nullif(trim(payload->>'calidad'),''), variedad = nullif(trim(payload->>'variedad'),''),
      kilos_brutos = nullif(payload->>'kilos_brutos','')::numeric, kilos_netos = (payload->>'kilos_netos')::numeric,
      rendimiento_pct = nullif(payload->>'rendimiento_pct','')::numeric, humedad_pct = nullif(payload->>'humedad_pct','')::numeric,
      impurezas_pct = nullif(payload->>'impurezas_pct','')::numeric, acidez = nullif(payload->>'acidez','')::numeric,
      precio = case when es_gestor(v_emp) then nullif(payload->>'precio','')::numeric else precio end,
      precio_unidad = coalesce(nullif(payload->>'precio_unidad',''), precio_unidad),
      documento_id = coalesce(nullif(payload->>'documento_id','')::uuid, documento_id),
      observaciones = payload->>'observaciones'
    where id = v_id;
    if not found then raise exception 'Entrega no encontrada o sin permiso'; end if;
    delete from entregas_cosecha_recintos where entrega_id = v_id;
  end if;

  -- Rendimientos de aceituna (0019): laboratorio, índice corrector y MGMS
  update entregas_cosecha set
    rendimiento_lab_pct = nullif(payload->>'rendimiento_lab_pct','')::numeric,
    indice_corrector    = nullif(payload->>'indice_corrector','')::numeric,
    mgms_pct            = nullif(payload->>'mgms_pct','')::numeric
  where id = v_id;

  insert into entregas_cosecha_recintos (entrega_id, recinto_id)
  select v_id, r.id from recintos r
   where r.empresa_id = v_emp
     and r.id in (select (jsonb_array_elements_text(coalesce(payload->'recinto_ids','[]'::jsonb)))::uuid);
  return v_id;
end $$;
