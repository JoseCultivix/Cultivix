-- 0018 · Coste de la maquinaria propia sin duplicar gastos
-- coste_hora pasa a ser SOLO amortización (lo único que no se apunta en otro sitio).
-- Gasoil, reparaciones y seguro llegan desde Compras; el tractorista, desde Personal.
-- La tarifa de terceros se guarda aparte y no se suma a los costes: sirve para comparar.
alter table maquinaria add column if not exists tarifa_terceros_hora numeric(10,2);
alter table maquinaria add column if not exists valor_compra numeric(12,2);
alter table maquinaria add column if not exists valor_residual numeric(12,2);
alter table maquinaria add column if not exists vida_util_anios numeric(5,1);
alter table maquinaria add column if not exists horas_anio numeric(7,1);
alter table aperos add column if not exists tarifa_terceros_hora numeric(10,2);
alter table aperos add column if not exists valor_compra numeric(12,2);
alter table aperos add column if not exists valor_residual numeric(12,2);
alter table aperos add column if not exists vida_util_anios numeric(5,1);
alter table aperos add column if not exists horas_anio numeric(7,1);

-- Al cambiar la amortización de un equipo, se recalculan sus horas en los partes
create or replace function propagar_coste_equipo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.coste_hora is distinct from old.coste_hora then
    if tg_table_name = 'maquinaria' then
      update partes_trabajo_maquinaria set coste_hora = new.coste_hora where maquinaria_id = new.id;
    else
      update partes_trabajo_aperos set coste_hora = new.coste_hora where apero_id = new.id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_coste_maquinaria on maquinaria;
create trigger trg_coste_maquinaria after update of coste_hora on maquinaria for each row execute function propagar_coste_equipo();
drop trigger if exists trg_coste_aperos on aperos;
create trigger trg_coste_aperos after update of coste_hora on aperos for each row execute function propagar_coste_equipo();

-- Los €/hora que había puestos eran tarifas (incluían gasoil, mantenimiento…): pasan a «tarifa de terceros»
update maquinaria set tarifa_terceros_hora = coste_hora where coste_hora > 0 and tarifa_terceros_hora is null;
update maquinaria set coste_hora = 0 where coste_hora > 0;
update aperos set tarifa_terceros_hora = coste_hora where coste_hora > 0 and tarifa_terceros_hora is null;
update aperos set coste_hora = 0 where coste_hora > 0;
