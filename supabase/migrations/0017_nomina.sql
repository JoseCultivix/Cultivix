-- 0017 · Pago por nómina (sueldo mensual): su coste/hora se reparte entre los trabajos del mes
alter table trabajadores drop constraint if exists trabajadores_modalidad_pago_check;
alter table trabajadores add constraint trabajadores_modalidad_pago_check check (modalidad_pago in ('nomina','hora','jornada','destajo'));
alter table trabajadores add column if not exists coste_mensual numeric(10,2);          -- nómina bruta + Seg. Social empresa, pagas extra prorrateadas
alter table trabajadores add column if not exists horas_mes numeric(6,2) not null default 150;

create or replace function coste_hora_trabajador(p_id uuid) returns numeric
language sql stable security invoker set search_path = public as $$
  select case
           when t.modalidad_pago = 'jornada' and t.precio_jornada is not null then round(t.precio_jornada / nullif(t.horas_jornada, 0), 4)
           when t.modalidad_pago = 'nomina' and t.coste_mensual is not null then round(t.coste_mensual / nullif(t.horas_mes, 0), 4)
           else t.coste_hora end
    from trabajadores t where t.id = p_id
$$;
