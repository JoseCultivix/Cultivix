-- 0014 · Inspecciones ITEAF de los equipos de tratamiento
-- Las inspecciones se guardan en maquinaria_documentos (tipo 'inspeccion_equipo_fito'),
-- una fila por inspección: así queda el historial con sus certificados.

alter table maquinaria add column if not exists requiere_iteaf boolean not null default false;
alter table aperos add column if not exists requiere_iteaf boolean not null default false;
alter table aperos add column if not exists numero_roma text;
alter table aperos add column if not exists fecha_ultima_inspeccion date;

alter table maquinaria_documentos add column if not exists resultado text;
alter table maquinaria_documentos drop constraint if exists maquinaria_documentos_resultado_check;
alter table maquinaria_documentos add constraint maquinaria_documentos_resultado_check check (resultado is null or resultado in ('favorable','desfavorable'));
alter table maquinaria_documentos add column if not exists entidad text;      -- estación ITEAF
alter table maquinaria_documentos add column if not exists numero text;       -- nº de certificado / boletín
alter table maquinaria_documentos add column if not exists observaciones text;

-- Marca como "obligados a ITEAF" los equipos de tratamiento que ya existen (se puede cambiar en su ficha)
update maquinaria set requiere_iteaf = true
 where not requiere_iteaf and (coalesce(tipo,'') || ' ' || nombre) ~* '(atomiz|pulveriz|cuba|nebuliz|espolvore|sulfat|fitosanit)';
update aperos set requiere_iteaf = true
 where not requiere_iteaf and (coalesce(tipo,'') || ' ' || nombre) ~* '(atomiz|pulveriz|cuba|nebuliz|espolvore|sulfat|fitosanit)';

-- La fecha de la última inspección que ya se hubiera puesto en la ficha pasa al historial (validez 3 años)
insert into maquinaria_documentos (empresa_id, maquinaria_id, tipo_documento, nombre_documento, fecha_emision, fecha_caducidad, resultado)
select m.empresa_id, m.id, 'inspeccion_equipo_fito', 'ITEAF', m.fecha_ultima_inspeccion, (m.fecha_ultima_inspeccion + interval '3 years')::date, 'favorable'
  from maquinaria m
 where m.fecha_ultima_inspeccion is not null
   and not exists (select 1 from maquinaria_documentos d where d.maquinaria_id = m.id and d.tipo_documento = 'inspeccion_equipo_fito');
update maquinaria set requiere_iteaf = true where fecha_ultima_inspeccion is not null;

-- Mantiene fecha_ultima_inspeccion (la usa el cuaderno oficial) = última inspección favorable
create or replace function sincronizar_iteaf() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_maq uuid; v_ape uuid;
begin
  v_maq := coalesce(new.maquinaria_id, old.maquinaria_id);
  v_ape := coalesce(new.apero_id, old.apero_id);
  if coalesce(new.tipo_documento, old.tipo_documento) <> 'inspeccion_equipo_fito' then return null; end if;
  if v_maq is not null then
    update maquinaria set fecha_ultima_inspeccion = (select max(fecha_emision) from maquinaria_documentos
      where maquinaria_id = v_maq and tipo_documento = 'inspeccion_equipo_fito' and coalesce(resultado,'favorable') = 'favorable')
     where id = v_maq;
  end if;
  if v_ape is not null then
    update aperos set fecha_ultima_inspeccion = (select max(fecha_emision) from maquinaria_documentos
      where apero_id = v_ape and tipo_documento = 'inspeccion_equipo_fito' and coalesce(resultado,'favorable') = 'favorable')
     where id = v_ape;
  end if;
  return null;
end $$;
drop trigger if exists trg_sinc_iteaf on maquinaria_documentos;
create trigger trg_sinc_iteaf after insert or update or delete on maquinaria_documentos
  for each row execute function sincronizar_iteaf();

-- Estado ITEAF de cada equipo obligado: vigente, por caducar, caducada, desfavorable o sin registrar
create or replace view v_iteaf_equipos with (security_invoker = true) as
select e.empresa_id, e.maquinaria_id, e.apero_id, e.nombre,
  u.fecha_emision as ultima_fecha, u.fecha_caducidad as valida_hasta, u.resultado,
  case when u.id is null then 'sin_registrar'
       when coalesce(u.resultado,'favorable') = 'desfavorable' then 'desfavorable'
       when u.fecha_caducidad is not null and u.fecha_caducidad < current_date then 'caducada'
       when u.fecha_caducidad is not null and u.fecha_caducidad <= current_date + 60 then 'por_caducar'
       else 'vigente' end as estado
from (
  select empresa_id, id as maquinaria_id, null::uuid as apero_id, nombre from maquinaria where requiere_iteaf and activa
  union all
  select empresa_id, null, id, nombre from aperos where requiere_iteaf and activo
) e
left join lateral (
  select d.* from maquinaria_documentos d
   where d.tipo_documento = 'inspeccion_equipo_fito'
     and (d.maquinaria_id = e.maquinaria_id or d.apero_id = e.apero_id)
   order by d.fecha_emision desc nulls last, d.created_at desc limit 1
) u on true;

-- Avisos: los documentos solo avisan por el último de cada tipo; la ITEAF tiene sus propios avisos
create or replace view v_alertas with (security_invoker = true) as
select d.empresa_id, 'documento_maquinaria'::text as tipo,
  case when d.fecha_caducidad < current_date then 'alta' else 'media' end as prioridad,
  case d.tipo_documento when 'itv' then 'ITV' when 'seguro' then 'Seguro' when 'roma' then 'ROMA'
       when 'permiso_circulacion' then 'Permiso de circulación' when 'ficha_tecnica' then 'Ficha técnica'
       else coalesce(nullif(d.nombre_documento,''), 'Documento') end || ' de ' || coalesce(m.nombre, ap.nombre) ||
    case when d.fecha_caducidad < current_date then ' caducó hace ' || (current_date - d.fecha_caducidad) || ' días'
         else ' vence en ' || (d.fecha_caducidad - current_date) || ' días' end as texto,
  d.fecha_caducidad as fecha, '/maquinaria'::text as enlace
from (
  select distinct on (coalesce(maquinaria_id, apero_id), tipo_documento, case when tipo_documento = 'otro' then id end) *
  from maquinaria_documentos
  where tipo_documento <> 'inspeccion_equipo_fito'
  order by coalesce(maquinaria_id, apero_id), tipo_documento, case when tipo_documento = 'otro' then id end, fecha_caducidad desc nulls last
) d
left join maquinaria m on m.id = d.maquinaria_id
left join aperos ap on ap.id = d.apero_id
where d.fecha_caducidad is not null and d.fecha_caducidad <= current_date + d.dias_aviso
union all
select i.empresa_id, 'iteaf',
  case when i.estado in ('caducada','desfavorable') then 'alta' when i.estado = 'por_caducar' then 'media' else 'baja' end,
  case i.estado
    when 'sin_registrar' then 'Por hacer: registra la inspección ITEAF de ' || i.nombre
    when 'desfavorable' then 'ITEAF desfavorable de ' || i.nombre || ': no puede usarse para tratar hasta pasar la reinspección'
    when 'caducada' then 'ITEAF de ' || i.nombre || ' caducada desde el ' || to_char(i.valida_hasta, 'DD/MM/YYYY')
    else 'ITEAF de ' || i.nombre || ' vence el ' || to_char(i.valida_hasta, 'DD/MM/YYYY') end,
  i.valida_hasta, '/maquinaria?iteaf=' || coalesce(i.maquinaria_id, i.apero_id)
from v_iteaf_equipos i
where i.estado <> 'vigente'
union all
select empresa_id, 'partes_pendientes', 'media',
  count(*) || case when count(*) = 1 then ' parte pendiente de validar' else ' partes pendientes de validar' end,
  min(fecha), '/partes'
from partes_trabajo where estado = 'pendiente' group by empresa_id
union all
select empresa_id, 'trabajo_en_curso', 'media',
  'Tienes ' || count(*) || ' trabajo(s) sin cerrar', min(fecha), '/trabajo'
from partes_trabajo where estado = 'en_curso' and creado_por = auth.uid() group by empresa_id
union all
select s.empresa_id, 'stock_negativo', 'baja',
  'Stock negativo de ' || s.nombre || ' (' || round(s.stock,2) || ' ' || s.unidad || '): falta registrar una compra',
  null::date, '/productos'
from v_stock_productos s where s.stock < 0
union all
select empresa_id, 'cosecha_sin_liquidar', 'baja',
  count(*) || ' entrega(s) de cosecha sin precio desde hace más de 60 días', min(fecha), '/cosechas'
from entregas_cosecha where precio is null and fecha < current_date - 60 group by empresa_id
union all
select x.empresa_id, 'plazo_seguridad', 'alta',
  'No cosechar ' || x.parcela || ' antes del ' || to_char(x.fecha_segura, 'DD/MM') || ' (plazo de seguridad de ' || x.producto || ')',
  x.fecha_segura, '/plazos'
from (
  select distinct on (recinto_id) empresa_id, recinto_id, parcela, producto, fecha_segura
  from v_plazos_seguridad where fecha_segura > current_date
  order by recinto_id, fecha_segura desc
) x
union all
select mt.empresa_id, 'averia_pendiente', 'alta',
  'Avería sin reparar: ' || coalesce(m.nombre, ap.nombre) || ' — ' || left(coalesce(mt.descripcion,''), 60),
  mt.fecha, '/maquinaria'
from mantenimientos mt
left join maquinaria m on m.id = mt.maquinaria_id
left join aperos ap on ap.id = mt.apero_id
where mt.estado = 'pendiente'
union all
select u.empresa_id, 'mantenimiento',
  case when (u.proximo_mantenimiento is not null and u.proximo_mantenimiento < current_date)
         or (u.proximo_horas is not null and h.horas_estimadas >= u.proximo_horas) then 'alta' else 'media' end,
  initcap(replace(u.tipo, '_', ' ')) || ' de ' || coalesce(m.nombre, ap.nombre) ||
    case when u.proximo_mantenimiento is not null and u.proximo_mantenimiento <= current_date + 15
           then case when u.proximo_mantenimiento < current_date then ' (vencido el ' else ' (toca el ' end || to_char(u.proximo_mantenimiento, 'DD/MM') || ')'
         else ' (a las ' || round(u.proximo_horas) || ' h; lleva unas ' || round(h.horas_estimadas) || ' h)' end,
  u.proximo_mantenimiento, '/maquinaria'
from (
  select distinct on (coalesce(maquinaria_id, apero_id), tipo) *
  from mantenimientos where estado = 'hecho'
  order by coalesce(maquinaria_id, apero_id), tipo, fecha desc, created_at desc
) u
left join maquinaria m on m.id = u.maquinaria_id
left join aperos ap on ap.id = u.apero_id
left join v_horas_equipo h on h.maquinaria_id = u.maquinaria_id
where (u.proximo_mantenimiento is not null and u.proximo_mantenimiento <= current_date + 15)
   or (u.proximo_horas is not null and h.horas_estimadas is not null and h.horas_estimadas >= u.proximo_horas - 10);
