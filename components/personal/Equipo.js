"use client";
// Trabajadores (ficha ampliada y temporadas) y cuadrillas
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Boton, BotonEliminar, Campo, Etiqueta, Fichas, Input, Tarjeta } from "@/components/ui";
import { CARNES } from "@/lib/ccaa";
import { eliminarRegistro } from "@/lib/eliminar";
import { euros, fechaCorta, hoyISO, num } from "@/lib/formato";

export const TIPOS_TRABAJADOR = {
  fijo: "Fijo",
  fijo_discontinuo: "Fijo discontinuo",
  eventual: "Eventual / temporero",
  autonomo: "Autónomo",
  ett: "ETT / empresa de servicios",
  propietario: "Titular",
};
export const MODALIDADES = { nomina: "Nómina (sueldo al mes)", hora: "Por hora", jornada: "Por jornada (peonada)", destajo: "A destajo" };
export const nombreT = (t) => `${t.nombre}${t.apellidos ? " " + t.apellidos : ""}`;
const n = (x) => (x === "" || x == null ? null : Number(String(x).replace(",", ".")));
const fechaLarga = (f) => (f ? new Date(f + "T12:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) : "");

export function deAltaHoy(t) {
  const h = hoyISO();
  return (!t.fecha_alta || t.fecha_alta <= h) && (!t.fecha_baja || t.fecha_baja >= h);
}

export function ListaTrabajadores({ trabajadores, onAbrir, onNuevo }) {
  const [ver, setVer] = useState("alta");
  const alta = trabajadores.filter(deAltaHoy);
  const baja = trabajadores.filter((t) => !deAltaHoy(t));
  const lista = ver === "alta" ? alta : baja;
  return (
    <div className="space-y-3">
      <Boton className="w-full" onClick={onNuevo}>
        ➕ Nuevo trabajador
      </Boton>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-200/70 p-1 font-bold">
        {[
          ["alta", `De alta (${alta.length})`],
          ["baja", `De baja (${baja.length})`],
        ].map(([v, t]) => (
          <button key={v} type="button" onClick={() => setVer(v)} className={`rounded-xl py-2 ${ver === v ? "bg-white text-olivo-900 shadow-sm" : "text-stone-600"}`}>
            {t}
          </button>
        ))}
      </div>
      {ver === "baja" && baja.length > 0 && <p className="text-sm text-stone-600">Los temporeros que repiten están aquí: ábrelos y pulsa «Dar de alta de nuevo». Conservan todo su historial.</p>}
      {!lista.length && <p className="text-stone-500">{ver === "alta" ? "No hay nadie de alta." : "Nadie de baja."}</p>}
      {lista.map((t) => (
        <button key={t.id} type="button" onClick={() => onAbrir(t)} className="block w-full text-left">
          <Tarjeta className="!p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="block truncate text-[17px] font-extrabold text-olivo-900">{nombreT(t)}</span>
                <span className="block text-sm text-stone-600">
                  {[TIPOS_TRABAJADOR[t.tipo_trabajador], t.categoria, t.modalidad_pago === "nomina" ? `Nómina${t.coste_mensual ? ` ${euros(t.coste_mensual)}/mes` : ""}` : t.modalidad_pago === "jornada" && t.precio_jornada ? `${euros(t.precio_jornada)}/jornada` : t.coste_hora ? `${euros(t.coste_hora)}/h` : null].filter(Boolean).join(" · ")}
                </span>
                <span className="block text-xs text-stone-500">{deAltaHoy(t) ? `De alta desde el ${fechaLarga(t.fecha_alta)}` : t.fecha_baja ? `Baja el ${fechaLarga(t.fecha_baja)}` : ""}</span>
              </span>
              {t.usuario_id && <Etiqueta>📱 App</Etiqueta>}
            </div>
          </Tarjeta>
        </button>
      ))}
    </div>
  );
}

export function FichaTrabajador({ item, onHecho }) {
  const { empresaId, notificar } = useApp();
  const [f, setF] = useState(
    item || { nombre: "", apellidos: "", dni: "", nss: "", telefono: "", categoria: "", tipo_trabajador: "eventual", modalidad_pago: "jornada", coste_hora: "", precio_jornada: "", horas_jornada: 6.5, coste_mensual: "", horas_mes: 150, numero_ropo: "", tipo_carne: "", fecha_caducidad_carne: "", observaciones: "", fecha_alta: hoyISO() }
  );
  const [guardando, setGuardando] = useState(false);
  const c = (k) => ({ value: f[k] ?? "", onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const costeHoraJornada = f.modalidad_pago === "jornada" && n(f.precio_jornada) && n(f.horas_jornada) ? n(f.precio_jornada) / n(f.horas_jornada) : null;
  const costeHoraNomina = f.modalidad_pago === "nomina" && n(f.coste_mensual) && n(f.horas_mes) ? n(f.coste_mensual) / n(f.horas_mes) : null;

  async function guardar() {
    setGuardando(true);
    try {
      const datos = {
        empresa_id: empresaId,
        nombre: f.nombre.trim(),
        apellidos: f.apellidos?.trim() || null,
        dni: f.dni?.trim().toUpperCase() || null,
        nss: f.nss?.trim() || null,
        telefono: f.telefono?.trim() || null,
        categoria: f.categoria?.trim() || null,
        tipo_trabajador: f.tipo_trabajador,
        modalidad_pago: f.modalidad_pago,
        coste_hora:
          f.modalidad_pago === "jornada" && costeHoraJornada
            ? Math.round(costeHoraJornada * 100) / 100
            : f.modalidad_pago === "nomina" && costeHoraNomina
              ? Math.round(costeHoraNomina * 100) / 100
              : n(f.coste_hora) || 0,
        coste_mensual: n(f.coste_mensual),
        horas_mes: n(f.horas_mes) || 150,
        precio_jornada: n(f.precio_jornada),
        horas_jornada: n(f.horas_jornada) || 6.5,
        numero_ropo: f.numero_ropo?.trim() || null,
        tipo_carne: f.tipo_carne || null,
        fecha_caducidad_carne: f.fecha_caducidad_carne || null,
        observaciones: f.observaciones?.trim() || null,
      };
      if (item) {
        const { error } = await supabase.from("trabajadores").update(datos).eq("id", item.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("trabajadores").insert({ ...datos, fecha_alta: f.fecha_alta || hoyISO() }).select("id").single();
        if (error) throw error;
        const { error: e2 } = await supabase.from("trabajador_periodos").insert({ empresa_id: empresaId, trabajador_id: data.id, fecha_alta: f.fecha_alta || hoyISO() });
        if (e2) throw e2;
      }
      onHecho(item ? "Ficha guardada ✓" : "Trabajador dado de alta ✓");
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Nombre">
          <Input {...c("nombre")} />
        </Campo>
        <Campo etiqueta="Apellidos">
          <Input {...c("apellidos")} />
        </Campo>
        <Campo etiqueta="DNI / NIE">
          <Input {...c("dni")} />
        </Campo>
        <Campo etiqueta="Nº Seg. Social">
          <Input {...c("nss")} inputMode="numeric" />
        </Campo>
        <Campo etiqueta="Teléfono">
          <Input {...c("telefono")} inputMode="tel" />
        </Campo>
        <Campo etiqueta="Categoría">
          <Input {...c("categoria")} list="categorias-trab" placeholder="Peón, tractorista…" />
        </Campo>
        <datalist id="categorias-trab">
          {["Peón", "Tractorista", "Encargado", "Capataz", "Podador", "Aplicador fitosanitarios"].map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        {!item && (
          <Campo etiqueta="Fecha de alta" className="col-span-2">
            <Input type="date" {...c("fecha_alta")} />
          </Campo>
        )}
      </div>

      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Tipo de contrato</p>
        <Fichas opciones={Object.entries(TIPOS_TRABAJADOR).filter(([v]) => v !== "propietario" || f.tipo_trabajador === "propietario").map(([value, label]) => ({ value, label }))} valor={f.tipo_trabajador} onCambio={(v) => setF({ ...f, tipo_trabajador: v || "eventual" })} />
      </div>

      <div className="space-y-3 rounded-2xl bg-olivo-50 p-3">
        <p className="text-sm font-bold text-olivo-900">¿Cómo se le paga?</p>
        <Fichas opciones={Object.entries(MODALIDADES).map(([value, label]) => ({ value, label }))} valor={f.modalidad_pago} onCambio={(v) => setF({ ...f, modalidad_pago: v || "hora" })} />
        {f.modalidad_pago === "nomina" ? (
          <div className="grid grid-cols-2 gap-2">
            <Campo etiqueta="Coste al mes (€)" ayuda="Nómina bruta + Seg. Social de empresa, con las pagas extra prorrateadas (te lo da la gestoría)">
              <Input {...c("coste_mensual")} inputMode="decimal" />
            </Campo>
            <Campo etiqueta="Horas al mes" ayuda="Las de su contrato; unas 150 con 1.800 h al año">
              <Input {...c("horas_mes")} inputMode="decimal" />
            </Campo>
            {costeHoraNomina && (
              <p className="col-span-2 text-sm text-olivo-900">
                Equivale a {euros(costeHoraNomina)}/hora. La nómina la sigue haciendo la gestoría: aquí solo sirve para repartir su coste entre las parcelas según los trabajos de cada día.
              </p>
            )}
          </div>
        ) : f.modalidad_pago === "jornada" ? (
          <div className="grid grid-cols-2 gap-2">
            <Campo etiqueta="Coste de la jornada (€)" ayuda="Salario + Seg. Social">
              <Input {...c("precio_jornada")} inputMode="decimal" />
            </Campo>
            <Campo etiqueta="Horas de la jornada">
              <Input {...c("horas_jornada")} inputMode="decimal" />
            </Campo>
            {costeHoraJornada && <p className="col-span-2 text-sm text-olivo-900">Equivale a {euros(costeHoraJornada)}/hora: si un día trabaja menos horas, se cuenta la parte proporcional.</p>}
          </div>
        ) : (
          <Campo etiqueta="Coste por hora (€)" ayuda={f.modalidad_pago === "destajo" ? "Para las horas que no sean a destajo. El destajo (kilos, cajas) llegará en la siguiente fase." : "Salario + Seg. Social"}>
            <Input {...c("coste_hora")} inputMode="decimal" />
          </Campo>
        )}
      </div>

      <div className="space-y-2 rounded-2xl bg-tierra-50 p-3">
        <p className="text-sm font-bold text-tierra-700">Si aplica fitosanitarios (sale en el cuaderno)</p>
        <Campo etiqueta="Nº inscripción ROPO / carné">
          <Input {...c("numero_ropo")} />
        </Campo>
        <Fichas opciones={Object.entries(CARNES).map(([value, label]) => ({ value, label }))} valor={f.tipo_carne} onCambio={(v) => setF({ ...f, tipo_carne: v || "" })} />
        <Campo etiqueta="El carné caduca el">
          <Input type="date" {...c("fecha_caducidad_carne")} />
        </Campo>
      </div>

      <Campo etiqueta="Observaciones">
        <Input {...c("observaciones")} />
      </Campo>

      <Boton grande className="w-full" disabled={!f.nombre?.trim() || guardando} onClick={guardar}>
        {guardando ? "Guardando…" : item ? "Guardar ficha" : "Dar de alta"}
      </Boton>

      {item && <Temporadas trabajador={item} onCambio={onHecho} />}

      {item && !item.usuario_id && item.tipo_trabajador !== "propietario" && (
        <BotonEliminar
          texto="🗑️ Eliminar trabajador"
          pregunta="Solo se puede eliminar si no tiene jornadas ni trabajos registrados. Si los tiene, dale de baja."
          onEliminar={() => eliminarRegistro("trabajadores", item.id)}
          textoHecho="Trabajador eliminado"
          onHecho={onHecho}
        />
      )}
    </div>
  );
}

function Temporadas({ trabajador, onCambio }) {
  const { empresaId, notificar } = useApp();
  const periodos = [...(trabajador.trabajador_periodos || [])].sort((a, b) => b.fecha_alta.localeCompare(a.fecha_alta));
  const abierto = periodos.find((p) => !p.fecha_baja || p.fecha_baja >= hoyISO());
  const [fecha, setFecha] = useState(hoyISO());
  const [ocupado, setOcupado] = useState(false);
  async function accion(fn, msg) {
    setOcupado(true);
    try {
      const { error } = await fn();
      if (error) throw error;
      onCambio(msg);
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="space-y-3 rounded-2xl border-2 border-stone-200 bg-white p-3">
      <p className="font-extrabold text-olivo-900">📅 Altas y bajas</p>
      <div className="flex items-end gap-2">
        <Campo etiqueta={abierto ? "Fecha de baja" : "Fecha de alta"} className="flex-1">
          <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </Campo>
        {abierto ? (
          <Boton variante="secundario" disabled={ocupado || !fecha} onClick={() => accion(() => supabase.from("trabajador_periodos").update({ fecha_baja: fecha }).eq("id", abierto.id), "Baja registrada ✓")}>
            Dar de baja
          </Boton>
        ) : (
          <Boton disabled={ocupado || !fecha} onClick={() => accion(() => supabase.from("trabajador_periodos").insert({ empresa_id: empresaId, trabajador_id: trabajador.id, fecha_alta: fecha }), "Dado de alta de nuevo ✓")}>
            Dar de alta de nuevo
          </Boton>
        )}
      </div>
      {periodos.length > 0 && (
        <div className="space-y-1">
          {periodos.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-xl bg-stone-50 px-3 py-2 text-[15px]">
              <span>
                {fechaLarga(p.fecha_alta)} → {p.fecha_baja ? fechaLarga(p.fecha_baja) : <b>sigue de alta</b>}
              </span>
              {periodos.length > 1 && (
                <button type="button" className="text-sm text-red-700" onClick={() => confirm("¿Borrar este periodo?") && accion(() => supabase.from("trabajador_periodos").delete().eq("id", p.id), "Periodo borrado")}>
                  🗑️
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Cuadrillas({ cuadrillas, trabajadores, onCambio }) {
  const [editar, setEditar] = useState(null);
  if (editar) return <FormCuadrilla item={editar.id ? editar : null} trabajadores={trabajadores} onHecho={(m) => { setEditar(null); onCambio(m); }} onCancelar={() => setEditar(null)} />;
  return (
    <div className="space-y-3">
      <p className="text-[15px] text-stone-600">Agrupa a la gente que suele trabajar junta. Al pasar lista aparecen agrupados y apuntas a toda la cuadrilla de una vez.</p>
      <Boton className="w-full" onClick={() => setEditar({})}>
        ➕ Nueva cuadrilla
      </Boton>
      {!cuadrillas.length && <p className="text-stone-500">Todavía no hay cuadrillas.</p>}
      {cuadrillas.map((c) => {
        const jefe = trabajadores.find((t) => t.id === c.jefe_id);
        const miembros = c.miembros.map((id) => trabajadores.find((t) => t.id === id)).filter(Boolean);
        return (
          <button key={c.id} type="button" className="block w-full text-left" onClick={() => setEditar(c)}>
            <Tarjeta className={`!p-3 ${c.activa ? "" : "opacity-60"}`}>
              <p className="text-[17px] font-extrabold text-olivo-900">
                👥 {c.nombre} <span className="text-sm font-semibold text-stone-500">· {miembros.length} personas</span>
              </p>
              {jefe && <p className="text-sm text-stone-600">Jefe: {nombreT(jefe)}</p>}
              <p className="text-sm text-stone-500">{miembros.map((t) => t.nombre).join(", ")}</p>
              {!c.activa && <p className="text-xs font-bold text-stone-500">Desactivada</p>}
            </Tarjeta>
          </button>
        );
      })}
    </div>
  );
}

function FormCuadrilla({ item, trabajadores, onHecho, onCancelar }) {
  const { empresaId, notificar } = useApp();
  const [nombre, setNombre] = useState(item?.nombre || "");
  const [jefe, setJefe] = useState(item?.jefe_id || "");
  const [miembros, setMiembros] = useState(item?.miembros || []);
  const [activa, setActiva] = useState(item ? item.activa : true);
  const [guardando, setGuardando] = useState(false);
  const candidatos = trabajadores.filter((t) => deAltaHoy(t) || miembros.includes(t.id)).filter((t) => t.tipo_trabajador !== "propietario");
  async function guardar() {
    setGuardando(true);
    try {
      let id = item?.id;
      const datos = { empresa_id: empresaId, nombre: nombre.trim(), jefe_id: jefe || null, activa };
      if (id) {
        const { error } = await supabase.from("cuadrillas").update(datos).eq("id", id);
        if (error) throw error;
        await supabase.from("cuadrilla_miembros").delete().eq("cuadrilla_id", id);
      } else {
        const { data, error } = await supabase.from("cuadrillas").insert(datos).select("id").single();
        if (error) throw error;
        id = data.id;
      }
      const todos = [...new Set([...(jefe ? [jefe] : []), ...miembros])];
      if (todos.length) {
        const { error } = await supabase.from("cuadrilla_miembros").insert(todos.map((t) => ({ cuadrilla_id: id, trabajador_id: t })));
        if (error) throw error;
      }
      onHecho("Cuadrilla guardada ✓");
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setGuardando(false);
    }
  }
  return (
    <div className="space-y-4">
      <Campo etiqueta="Nombre de la cuadrilla">
        <Input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Cuadrilla de Juan, Recogida…" />
      </Campo>
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">¿Quiénes la forman?</p>
        <Fichas multiple opciones={candidatos.map((t) => ({ value: t.id, label: nombreT(t) }))} valor={miembros} onCambio={setMiembros} vacio="No hay trabajadores de alta." />
      </div>
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Jefe de cuadrilla (opcional)</p>
        <Fichas opciones={candidatos.filter((t) => miembros.includes(t.id)).map((t) => ({ value: t.id, label: nombreT(t) }))} valor={jefe} onCambio={(v) => setJefe(v || "")} vacio="Elige primero a los miembros." />
      </div>
      {item && (
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" className="h-5 w-5 accent-olivo-700" checked={activa} onChange={(e) => setActiva(e.target.checked)} />
          Cuadrilla activa (sale al pasar lista)
        </label>
      )}
      <Boton grande className="w-full" disabled={!nombre.trim() || guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar cuadrilla"}
      </Boton>
      <Boton variante="secundario" className="w-full" onClick={onCancelar}>
        Volver
      </Boton>
      {item && <BotonEliminar texto="🗑️ Eliminar cuadrilla" onEliminar={() => eliminarRegistro("cuadrillas", item.id)} textoHecho="Cuadrilla eliminada" onHecho={onHecho} />}
    </div>
  );
}

export { num };
