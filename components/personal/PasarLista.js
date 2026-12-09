"use client";
// «Pasar lista»: registro de jornada del día por cuadrillas.
// Cada grupo (normalmente una cuadrilla) tiene un horario común, una labor y unas parcelas.
// Al guardar se registra la jornada de cada presente y se crea un parte por grupo (coste a las parcelas).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Boton, Campo, Fichas, Hoja, Input, Tarjeta, claseInput } from "@/components/ui";
import { hoyISO, nombreRecinto, num } from "@/lib/formato";

const HORARIO = { entrada: "08:00", salida: "14:30", pausa_min: 0 };
const horasDe = (e, s, p) => {
  if (!e || !s) return null;
  const [h1, m1] = e.split(":").map(Number);
  const [h2, m2] = s.split(":").map(Number);
  return Math.max(0, Math.round(((h2 * 60 + m2 - (h1 * 60 + m1) - (+p || 0)) / 60) * 100) / 100);
};
const nombreT = (t) => `${t.nombre}${t.apellidos ? " " + t.apellidos : ""}`;
const corta = (x) => (x ? String(x).slice(0, 5) : "");

function horarioGuardado() {
  try {
    return { ...HORARIO, ...JSON.parse(localStorage.getItem("cultivix-horario") || "{}") };
  } catch {
    return HORARIO;
  }
}

export default function PasarLista({ trabajadores, cuadrillas, fechaInicial }) {
  const { empresaId, labores, recintos, notificar } = useApp();
  const [fecha, setFecha] = useState(fechaInicial || hoyISO());
  const [grupos, setGrupos] = useState(null);
  const [yaGuardado, setYaGuardado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [editarDonde, setEditarDonde] = useState(null); // índice del grupo
  const [editarPersona, setEditarPersona] = useState(null); // {g, id}
  const [desdePartes, setDesdePartes] = useState([]); // jornadas que salen de los partes de trabajo

  // Trabajadores de alta ese día (o con jornada registrada ese día)
  const deAlta = (t) => (!t.fecha_alta || t.fecha_alta <= fecha) && (!t.fecha_baja || t.fecha_baja >= fecha) && t.tipo_trabajador !== "propietario";

  async function cargar() {
    setGrupos(null);
    const { data: js_ } = await supabase
      .from("jornadas")
      .select("*, partes_trabajo(id, labor_id, observaciones, partes_trabajo_recintos(recinto_id))")
      .eq("empresa_id", empresaId)
      .eq("fecha", fecha);
    const h = horarioGuardado();
    // Quien ya tiene horas por sus partes de trabajo no entra en la lista (si no, se contaría dos veces)
    const dp = (js_ || []).filter((j) => j.origen === "partes");
    setDesdePartes(dp);
    const conParte = new Set(dp.map((j) => j.trabajador_id));
    const js = (js_ || []).filter((j) => j.origen !== "partes");
    const enLista = new Set([...js.map((j) => j.trabajador_id), ...conParte]);
    if (js?.length) {
      // Reconstruir los grupos de lo ya guardado
      const mapa = new Map();
      for (const j of js) {
        const clave = j.parte_trabajo_id || "c" + (j.cuadrilla_id || "-");
        if (!mapa.has(clave)) {
          const c = cuadrillas.find((x) => x.id === j.cuadrilla_id);
          mapa.set(clave, {
            clave,
            parte_id: j.parte_trabajo_id,
            cuadrilla_id: j.cuadrilla_id,
            titulo: c?.nombre || "Sin cuadrilla",
            entrada: corta(j.entrada) || h.entrada,
            salida: corta(j.salida) || h.salida,
            pausa_min: j.pausa_min ?? h.pausa_min,
            labor_id: j.partes_trabajo?.labor_id || "",
            recinto_ids: (j.partes_trabajo?.partes_trabajo_recintos || []).map((r) => r.recinto_id),
            observaciones: j.partes_trabajo?.observaciones || "",
            personas: {},
          });
        }
        mapa.get(clave).personas[j.trabajador_id] = { presente: true, entrada: corta(j.entrada), salida: corta(j.salida), pausa_min: j.pausa_min, horas: j.horas, propio: false };
      }
      const gs = [...mapa.values()];
      // Quien tuvo un horario distinto al de su grupo lo conserva como «horario propio»
      for (const g of gs)
        for (const p of Object.values(g.personas))
          if (p.entrada && p.salida && (p.entrada !== g.entrada || p.salida !== g.salida || (p.pausa_min ?? 0) != g.pausa_min)) p.propio = true;
      // Los de alta que no vinieron, a su cuadrilla (o a "Sin cuadrilla") como ausentes
      for (const t of trabajadores.filter((t) => deAlta(t) && !enLista.has(t.id))) {
        const c = cuadrillas.find((x) => x.activa && x.miembros.includes(t.id));
        let g = gs.find((x) => x.cuadrilla_id === (c?.id || null));
        if (!g) {
          g = { clave: "n" + (c?.id || "-"), parte_id: null, cuadrilla_id: c?.id || null, titulo: c?.nombre || "Sin cuadrilla", ...h, labor_id: "", recinto_ids: [], observaciones: "", personas: {} };
          gs.push(g);
        }
        g.personas[t.id] = { presente: false };
      }
      setGrupos(gs);
      setYaGuardado(true);
    } else {
      // Día nuevo: un grupo por cuadrilla y otro para el resto
      const gs = [];
      const usados = new Set();
      for (const c of cuadrillas.filter((c) => c.activa)) {
        const miembros = c.miembros.filter((id) => trabajadores.some((t) => t.id === id && deAlta(t)) && !usados.has(id) && !conParte.has(id));
        if (!miembros.length) continue;
        miembros.forEach((id) => usados.add(id));
        gs.push({ clave: "c" + c.id, parte_id: null, cuadrilla_id: c.id, titulo: c.nombre, ...h, labor_id: "", recinto_ids: [], observaciones: "", personas: Object.fromEntries(miembros.map((id) => [id, { presente: false }])) });
      }
      const resto = trabajadores.filter((t) => deAlta(t) && !usados.has(t.id) && !conParte.has(t.id));
      if (resto.length) gs.push({ clave: "resto", parte_id: null, cuadrilla_id: null, titulo: gs.length ? "Sin cuadrilla" : "Trabajadores", ...h, labor_id: "", recinto_ids: [], observaciones: "", personas: Object.fromEntries(resto.map((t) => [t.id, { presente: false }])) });
      setGrupos(gs);
      setYaGuardado(false);
    }
  }
  useEffect(() => {
    if (empresaId) cargar();
  }, [empresaId, fecha, trabajadores.length, cuadrillas.length]); // eslint-disable-line

  const setGrupo = (i, patch) => setGrupos((gs) => gs.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  const setPersona = (i, id, patch) => setGrupos((gs) => gs.map((g, k) => (k === i ? { ...g, personas: { ...g.personas, [id]: { ...g.personas[id], ...patch } } } : g)));

  const presentes = (grupos || []).reduce((s, g) => s + Object.values(g.personas).filter((p) => p.presente).length, 0);
  const tieneHorarioPropio = (p) => p.propio || (p.entrada && p.salida);

  async function guardar() {
    setGuardando(true);
    try {
      const payload = {
        empresa_id: empresaId,
        fecha,
        grupos: grupos
          .map((g) => ({
            parte_id: g.parte_id,
            cuadrilla_id: g.cuadrilla_id,
            labor_id: g.labor_id || null,
            recinto_ids: g.recinto_ids,
            observaciones: g.observaciones,
            trabajadores: Object.entries(g.personas)
              .filter(([, p]) => p.presente)
              .map(([id, p]) => {
                const propio = p.propio && p.entrada && p.salida;
                return { trabajador_id: id, entrada: propio ? p.entrada : g.entrada, salida: propio ? p.salida : g.salida, pausa_min: propio ? p.pausa_min ?? g.pausa_min : g.pausa_min };
              }),
          }))
          .filter((g) => g.trabajadores.length || g.parte_id),
      };
      const { data, error } = await supabase.rpc("guardar_lista_dia", { payload });
      if (error) throw error;
      const g0 = grupos[0];
      if (g0) localStorage.setItem("cultivix-horario", JSON.stringify({ entrada: g0.entrada, salida: g0.salida, pausa_min: g0.pausa_min }));
      notificar(`Lista guardada ✓ ${data.jornadas} jornada(s)${data.partes ? ` · ${data.partes} parte(s) de trabajo` : ""}`);
      await cargar();
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setGuardando(false);
    }
  }

  // Mover a alguien a otro grupo (p. ej. un día va con otra cuadrilla)
  function moverA(origen, id, destino) {
    setGrupos((gs) => {
      const p = gs[origen].personas[id];
      return gs.map((g, k) => {
        if (k === origen) {
          const { [id]: _, ...resto } = g.personas;
          return { ...g, personas: resto };
        }
        if (k === destino) return { ...g, personas: { ...g.personas, [id]: { ...p, presente: true } } };
        return g;
      });
    });
  }
  function nuevoGrupo() {
    const h = horarioGuardado();
    setGrupos((gs) => [...gs, { clave: "g" + Date.now(), parte_id: null, cuadrilla_id: null, titulo: `Grupo ${gs.length + 1}`, ...h, labor_id: "", recinto_ids: [], observaciones: "", personas: {} }]);
  }

  const hoy = hoyISO();
  if (!trabajadores.length)
    return <p className="rounded-2xl bg-white p-4 text-stone-600">Primero da de alta a tus trabajadores en la pestaña «Trabajadores».</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-2">
        <Campo etiqueta="Día" className="flex-1">
          <Input type="date" max={hoy} value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
        </Campo>
        {fecha !== hoy && (
          <Boton variante="secundario" onClick={() => setFecha(hoy)}>
            Hoy
          </Boton>
        )}
      </div>
      {yaGuardado && <p className="rounded-xl bg-olivo-50 px-3 py-2 text-sm font-semibold text-olivo-900">✓ La lista de este día ya está guardada. Puedes corregirla y volver a guardar: queda registro de cada cambio.</p>}
      {!grupos ? (
        <p className="text-stone-500">Cargando…</p>
      ) : (
        grupos.map((g, i) => {
          const ids = Object.keys(g.personas);
          const nPres = ids.filter((id) => g.personas[id].presente).length;
          const labor = labores.find((l) => l.id === g.labor_id);
          const hs = horasDe(g.entrada, g.salida, g.pausa_min);
          const rs = recintos.filter((r) => g.recinto_ids.includes(r.id));
          return (
            <Tarjeta key={g.clave} className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-lg font-extrabold text-olivo-900">
                  {g.cuadrilla_id ? "👥 " : ""}
                  {g.titulo} <span className="text-sm font-semibold text-stone-500">· {nPres}/{ids.length}</span>
                </p>
                <button
                  type="button"
                  className="text-sm font-bold text-olivo-700"
                  onClick={() => setGrupos((gs) => gs.map((x, k) => (k === i ? { ...x, personas: Object.fromEntries(ids.map((id) => [id, { ...x.personas[id], presente: nPres < ids.length }])) } : x)))}
                >
                  {nPres < ids.length ? "Todos vinieron" : "Quitar todos"}
                </button>
              </div>

              <div className="grid grid-cols-[1fr_1fr_5.5rem] gap-2">
                <Campo etiqueta="Entrada">
                  <Input type="time" className="!px-2" value={g.entrada} onChange={(e) => setGrupo(i, { entrada: e.target.value })} />
                </Campo>
                <Campo etiqueta="Salida">
                  <Input type="time" className="!px-2" value={g.salida} onChange={(e) => setGrupo(i, { salida: e.target.value })} />
                </Campo>
                <Campo etiqueta="Pausa min">
                  <Input inputMode="numeric" value={g.pausa_min} onChange={(e) => setGrupo(i, { pausa_min: e.target.value.replace(/\D/g, "") })} />
                </Campo>
              </div>
              <p className="-mt-1 text-sm text-stone-600">Jornada: <b>{hs != null ? `${num(hs, 2)} h` : "—"}</b></p>

              <button type="button" onClick={() => setEditarDonde(i)} className="w-full rounded-2xl border-2 border-dashed border-stone-300 bg-white p-3 text-left">
                {labor || rs.length ? (
                  <>
                    <span className="block font-bold text-stone-800">{labor?.nombre || "Sin labor"}</span>
                    <span className="block text-sm text-stone-600">{rs.length ? rs.map((r) => nombreRecinto(r, r.n_en_parcela)).join(", ") : "Sin parcelas"}</span>
                  </>
                ) : (
                  <span className="font-bold text-olivo-700">🗺️ ¿Qué han hecho y dónde? (opcional)</span>
                )}
                <span className="mt-0.5 block text-xs text-stone-500">Con labor y parcelas se crea el parte de trabajo y su coste va a esas parcelas.</span>
              </button>

              <div className="divide-y divide-stone-100">
                {ids.map((id) => {
                  const t = trabajadores.find((x) => x.id === id);
                  const p = g.personas[id];
                  if (!t) return null;
                  const propio = tieneHorarioPropio(p) && p.propio;
                  return (
                    <div key={id} className="flex items-center gap-3 py-2">
                      <button
                        type="button"
                        aria-label={`${nombreT(t)} ${p.presente ? "presente" : "ausente"}`}
                        onClick={() => setPersona(i, id, { presente: !p.presente })}
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border-2 text-lg font-black ${p.presente ? "border-olivo-700 bg-olivo-700 text-white" : "border-stone-300 bg-white text-transparent"}`}
                      >
                        ✓
                      </button>
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setPersona(i, id, { presente: !p.presente })}>
                        <span className={`block truncate text-[17px] font-semibold ${p.presente ? "text-stone-900" : "text-stone-400"}`}>{nombreT(t)}</span>
                        {p.presente && propio && (
                          <span className="block text-xs font-semibold text-amber-700">
                            Horario propio {p.entrada}–{p.salida} · {num(horasDe(p.entrada, p.salida, p.pausa_min ?? g.pausa_min), 2)} h
                          </span>
                        )}
                      </button>
                      {p.presente && (
                        <button type="button" className="shrink-0 text-sm font-bold text-olivo-700" onClick={() => setEditarPersona({ g: i, id })}>
                          ⏱️
                        </button>
                      )}
                    </div>
                  );
                })}
                {!ids.length && <p className="py-2 text-sm text-stone-500">Nadie en este grupo todavía. Mueve aquí a alguien con ⏱️ desde otro grupo.</p>}
              </div>
            </Tarjeta>
          );
        })
      )}

      {desdePartes.length > 0 && (
        <Tarjeta className="space-y-1">
          <p className="font-extrabold text-olivo-900">📋 Ya registrados por sus partes de trabajo</p>
          {desdePartes.map((j) => {
            const t = trabajadores.find((x) => x.id === j.trabajador_id);
            return (
              <p key={j.id} className="text-[15px] text-stone-700">
                {t ? nombreT(t) : "Trabajador"} · <b>{num(j.horas, 2)} h</b>
                {j.entrada && j.salida ? ` (${corta(j.entrada)}–${corta(j.salida)})` : ""}
              </p>
            );
          })}
          <p className="text-xs text-stone-500">Sus horas salen de los trabajos apuntados ese día. Para cambiarlas, edita el parte en Partes o en el Calendario.</p>
        </Tarjeta>
      )}

      {grupos && (
        <>
          <button type="button" onClick={nuevoGrupo} className="w-full text-sm font-bold text-olivo-700">
            ➕ Otro grupo (parte de la gente trabaja en otro sitio)
          </button>
          <Boton grande className="sticky bottom-20 w-full shadow-lg" disabled={guardando} onClick={guardar}>
            {guardando ? "Guardando…" : `Guardar lista · ${presentes} ${presentes === 1 ? "persona" : "personas"}`}
          </Boton>
        </>
      )}

      <Hoja abierta={editarDonde != null} onCerrar={() => setEditarDonde(null)} titulo="¿Qué han hecho y dónde?">
        {editarDonde != null && grupos?.[editarDonde] && (
          <DondeYQue
            grupo={grupos[editarDonde]}
            onCambio={(patch) => setGrupo(editarDonde, patch)}
            onListo={() => setEditarDonde(null)}
          />
        )}
      </Hoja>
      <Hoja abierta={!!editarPersona} onCerrar={() => setEditarPersona(null)} titulo={editarPersona ? nombreT(trabajadores.find((t) => t.id === editarPersona.id) || {}) : ""}>
        {editarPersona && grupos?.[editarPersona.g] && (
          <HorarioPersona
            grupo={grupos[editarPersona.g]}
            persona={grupos[editarPersona.g].personas[editarPersona.id]}
            otros={grupos.map((g, k) => ({ k, titulo: g.titulo })).filter((x) => x.k !== editarPersona.g)}
            onCambio={(patch) => setPersona(editarPersona.g, editarPersona.id, patch)}
            onMover={(destino) => {
              moverA(editarPersona.g, editarPersona.id, destino);
              setEditarPersona(null);
            }}
            onListo={() => setEditarPersona(null)}
          />
        )}
      </Hoja>
    </div>
  );
}

function DondeYQue({ grupo, onCambio, onListo }) {
  const { labores, recintos } = useApp();
  const [todas, setTodas] = useState(false);
  const opsLabor = useMemo(() => {
    const ops = labores.map((l) => ({ value: l.id, label: l.nombre }));
    if (todas || ops.length <= 16) return ops;
    const top = ops.slice(0, 10);
    if (grupo.labor_id && !top.some((o) => o.value === grupo.labor_id)) top.unshift(ops.find((o) => o.value === grupo.labor_id));
    return top;
  }, [labores, todas, grupo.labor_id]);
  const labor = labores.find((l) => l.id === grupo.labor_id);
  const esAplic = labor && ["fitosanitario", "herbicida", "fertilizacion"].includes(labor.categoria);
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Labor</p>
        <Fichas opciones={opsLabor} valor={grupo.labor_id} onCambio={(v) => onCambio({ labor_id: v || "" })} />
        {!todas && labores.length > 16 && (
          <button type="button" className="mt-2 text-sm font-semibold text-olivo-700" onClick={() => setTodas(true)}>
            Ver todas las labores
          </button>
        )}
        {esAplic && <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">Los tratamientos y abonados apúntalos desde «Trabajo» con sus productos. Aquí solo quedarán las horas del personal.</p>}
      </div>
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Parcelas</p>
        <Fichas
          multiple
          opciones={recintos.map((r) => ({ value: r.id, label: nombreRecinto(r, r.n_en_parcela), extra: `${r.cultivo ? r.cultivo + " · " : ""}${num(r.superficie_sigpac_ha)} ha` }))}
          valor={grupo.recinto_ids}
          onCambio={(v) => onCambio({ recinto_ids: v })}
        />
      </div>
      <Campo etiqueta="Observaciones (opcional)">
        <Input value={grupo.observaciones} onChange={(e) => onCambio({ observaciones: e.target.value })} />
      </Campo>
      <Boton grande className="w-full" onClick={onListo}>
        Listo
      </Boton>
    </div>
  );
}

function HorarioPersona({ grupo, persona, otros, onCambio, onMover, onListo }) {
  const propio = !!persona.propio;
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-3 rounded-2xl border-2 border-stone-200 bg-white p-3 font-semibold">
        <input
          type="checkbox"
          className="h-5 w-5 accent-olivo-700"
          checked={propio}
          onChange={(e) => onCambio(e.target.checked ? { propio: true, entrada: persona.entrada || grupo.entrada, salida: persona.salida || grupo.salida, pausa_min: persona.pausa_min ?? grupo.pausa_min } : { propio: false, entrada: "", salida: "" })}
        />
        Hoy tiene otro horario (llegó tarde, se fue antes…)
      </label>
      {propio && (
        <div className="grid grid-cols-3 gap-2">
          <Campo etiqueta="Entrada">
            <Input type="time" value={persona.entrada} onChange={(e) => onCambio({ entrada: e.target.value })} />
          </Campo>
          <Campo etiqueta="Salida">
            <Input type="time" value={persona.salida} onChange={(e) => onCambio({ salida: e.target.value })} />
          </Campo>
          <Campo etiqueta="Descanso">
            <Input inputMode="numeric" value={persona.pausa_min ?? ""} onChange={(e) => onCambio({ pausa_min: e.target.value.replace(/\D/g, "") })} />
          </Campo>
        </div>
      )}
      {otros.length > 0 && (
        <Campo etiqueta="Hoy trabaja con otro grupo">
          <select className={claseInput} value="" onChange={(e) => e.target.value !== "" && onMover(Number(e.target.value))}>
            <option value="">— Elegir grupo —</option>
            {otros.map((o) => (
              <option key={o.k} value={o.k}>
                {o.titulo}
              </option>
            ))}
          </select>
        </Campo>
      )}
      <Boton grande className="w-full" onClick={onListo}>
        Listo
      </Boton>
    </div>
  );
}
