"use client";
import VerDocumento from "@/components/VerDocumento";
import { eliminarRegistro } from "@/lib/eliminar";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiPost, supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import SelectorCampana, { campanasSeleccionadas } from "@/components/SelectorCampana";
import { Boton, Campo, Cargando, Etiqueta, Fichas, Hoja, Input, Pagina, Seccion, Select, Tarjeta, Vacio, BotonEliminar } from "@/components/ui";
import { blobABase64, comprimirImagen } from "@/lib/imagen";
import { euros, fechaCorta, hoyISO, nombreRecinto, num } from "@/lib/formato";
import { actualizarBandeja, agregarABandeja, esFalloDeRed, leerDeBandeja, quitarDeBandeja, subirDocumento } from "@/lib/bandeja";

const CALIDADES = {
  olivar: ["Vuelo", "Suelo", "Árbol", "Mesa"],
  pistacho: ["Abierto", "Cerrado", "Extra", "Primera"],
  almendro: ["Grano", "Cáscara"],
  "espárrago verde": ["Extra", "Primera", "Segunda", "Industria"],
};
const TIPOS_DESTINO = ["almazara", "cooperativa", "comprador", "industria", "otro"];
const n = (x) => (x === "" || x == null ? null : Number(String(x).replace(",", ".")));
const esOlivar = (nombre) => (nombre || "").toLowerCase().startsWith("olivar");

export default function PaginaCosechas() {
  return (
    <Suspense>
      <Cosechas />
    </Suspense>
  );
}

function Cosechas() {
  const { empresaId, campanas, cultivos, recintos, esGestor, notificar } = useApp();
  const [sel, setSel] = useState("activas");
  const [pestana, setPestana] = useState("resumen");
  const [entregas, setEntregas] = useState(null);
  const [destinos, setDestinos] = useState([]);
  const [liqs, setLiqs] = useState([]);
  const q = useSearchParams();
  const [hoja, setHoja] = useState(q.get("nueva") === "1" ? { tipo: "entrega" } : null); // {tipo:'entrega'|'liquidar', item?, bandeja?}
  // Ticket fotografiado sin cobertura → se abre la entrega y se lee ahora
  useEffect(() => {
    const id = q.get("bandeja");
    if (!id) return;
    leerDeBandeja(id).then((it) => {
      if (it?.tipo === "cosecha") setHoja({ tipo: "entrega", bandeja: it });
      else notificar("Ese ticket ya estaba apuntado");
    });
  }, []); // eslint-disable-line
  const elegidas = useMemo(() => campanasSeleccionadas(campanas, sel), [campanas, sel]);
  const ids = elegidas.map((c) => c.id).join(",");

  const cargar = useCallback(async () => {
    const [d, e, l] = await Promise.all([
      supabase.from("destinos_cosecha").select("*").eq("empresa_id", empresaId).eq("activo", true).order("nombre"),
      ids
        ? supabase
            .from("entregas_cosecha")
            .select("*, cultivos(nombre), destinos_cosecha(nombre), entregas_cosecha_recintos(recinto_id, kilos)")
            .eq("empresa_id", empresaId)
            .in("campana_id", ids.split(","))
            .order("fecha", { ascending: false })
            .limit(500)
        : Promise.resolve({ data: [] }),
      esGestor && ids
        ? supabase.from("liquidaciones_cosecha").select("*, destinos_cosecha(nombre), cultivos(nombre)").eq("empresa_id", empresaId).in("campana_id", ids.split(",")).order("fecha", { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);
    setDestinos(d.data || []);
    setEntregas(e.data || []);
    setLiqs(l.data || []);
  }, [empresaId, ids, esGestor]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function hecho(m) {
    setHoja(null);
    await cargar();
    notificar(m);
  }

  // ---------- resumen por cultivo / calidad / destino ----------
  const resumen = useMemo(() => {
    const porCultivo = {};
    for (const e of entregas || []) {
      const k = e.cultivo_id;
      const c = (porCultivo[k] = porCultivo[k] || { nombre: e.cultivos?.nombre, kilos: 0, aceite: 0, kgConRend: 0, importe: 0, kgConPrecio: 0, sinPrecio: 0, n: 0, calidades: {}, destinos: {} });
      const kg = +e.kilos_netos || 0;
      c.kilos += kg;
      c.n++;
      if (e.kilos_aceite != null) {
        c.aceite += +e.kilos_aceite;
        c.kgConRend += kg;
      }
      if (e.importe != null) {
        c.importe += +e.importe;
        c.kgConPrecio += kg;
      } else c.sinPrecio += kg;
      const q = e.calidad || "Sin calidad";
      const cq = (c.calidades[q] = c.calidades[q] || { kilos: 0, importe: 0, kgConPrecio: 0, aceite: 0, kgConRend: 0 });
      cq.kilos += kg;
      if (e.importe != null) {
        cq.importe += +e.importe;
        cq.kgConPrecio += kg;
      }
      if (e.kilos_aceite != null) {
        cq.aceite += +e.kilos_aceite;
        cq.kgConRend += kg;
      }
      const dn = e.destinos_cosecha?.nombre || "Sin destino";
      c.destinos[dn] = (c.destinos[dn] || 0) + kg;
      // Reparto por finca y parcela: kilos indicados por recinto o, si no, en proporción a la superficie
      c.fincas = c.fincas || {};
      const rs = (e.entregas_cosecha_recintos || []).map((x) => ({ ...x, r: recintos.find((r) => r.id === x.recinto_id) })).filter((x) => x.r);
      const conKilos = rs.filter((x) => x.kilos != null).reduce((s2, x) => s2 + +x.kilos, 0);
      const resto = Math.max(0, kg - conKilos);
      const supSin = rs.filter((x) => x.kilos == null).reduce((s2, x) => s2 + (+x.r.superficie_sigpac_ha || 0), 0);
      const nSin = rs.filter((x) => x.kilos == null).length;
      if (!rs.length) {
        const f = (c.fincas["—"] = c.fincas["—"] || { nombre: "Sin parcela indicada", kilos: 0, parcelas: {} });
        f.kilos += kg;
      }
      for (const x of rs) {
        const kx = x.kilos != null ? +x.kilos : supSin > 0 ? (resto * (+x.r.superficie_sigpac_ha || 0)) / supSin : resto / nSin;
        const fn = x.r.finca_nombre || "Sin finca";
        const f = (c.fincas[fn] = c.fincas[fn] || { nombre: fn, kilos: 0, parcelas: {} });
        f.kilos += kx;
        const pn = x.r.parcela_nombre || "Parcela";
        f.parcelas[pn] = (f.parcelas[pn] || 0) + kx;
      }
    }
    // Superficie de cada cultivo para kg/ha
    for (const [k, c] of Object.entries(porCultivo)) c.ha = recintos.filter((r) => r.cultivo_id === k).reduce((s, r) => s + (+r.superficie_sigpac_ha || 0), 0);
    // Superficie del cultivo en cada finca y parcela
    for (const [k, c] of Object.entries(porCultivo))
      for (const f of Object.values(c.fincas || {})) {
        const rsF = recintos.filter((r) => r.cultivo_id === k && (r.finca_nombre || "Sin finca") === f.nombre);
        f.ha = rsF.reduce((s, r) => s + (+r.superficie_sigpac_ha || 0), 0);
        f.haParcela = {};
        for (const r of rsF) f.haParcela[r.parcela_nombre || "Parcela"] = (f.haParcela[r.parcela_nombre || "Parcela"] || 0) + (+r.superficie_sigpac_ha || 0);
      }
    return porCultivo;
  }, [entregas, recintos]);

  return (
    <Pagina titulo="Cosechas" subtitulo="Entregas, calidades y liquidaciones" volver="/mas" accion={<Boton onClick={() => setHoja({ tipo: "entrega" })}>+ Entrega</Boton>}>
      <SelectorCampana valor={sel} onCambio={setSel} />
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-2xl bg-stone-200/70 p-1 text-sm font-bold">
        {[["resumen", "Resumen"], ["entregas", "Entregas"], ...(esGestor ? [["liquidaciones", "Liquidaciones"]] : [])].map(([k, t]) => (
          <button key={k} type="button" onClick={() => setPestana(k)} className={`rounded-xl py-2.5 ${pestana === k ? "bg-white text-olivo-800 shadow" : "text-stone-600"}`}>
            {t}
          </button>
        ))}
      </div>

      {entregas === null ? (
        <Cargando />
      ) : entregas.length === 0 && pestana !== "liquidaciones" ? (
        <Vacio icono="🧺" titulo="Sin entregas en esta campaña" texto="Apunta cada ticket o albarán de entrega: kilos, calidad y destino. Con la foto del ticket se rellena solo.">
          <Boton onClick={() => setHoja({ tipo: "entrega" })}>Apuntar entrega</Boton>
        </Vacio>
      ) : pestana === "resumen" ? (
        <div className="space-y-4">
          {Object.entries(resumen).map(([k, c]) => (
            <Tarjeta key={k}>
              <div className="flex items-start justify-between">
                <p className="text-xl font-black text-olivo-900">{c.nombre}</p>
                <span className="text-sm text-stone-500">{c.n} entregas</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Dato t="Kilos" v={`${num(c.kilos, 0)} kg`} p={c.ha > 0 ? `${num(c.kilos / c.ha, 0)} kg/ha` : null} />
                {c.kgConRend > 0 && <Dato t="Aceite" v={`${num(c.aceite, 0)} kg`} p={`Rend. ${num((c.aceite / c.kgConRend) * 100, 1)} %`} />}
                {esGestor && <Dato t="Importe" v={euros(c.importe)} p={c.kgConPrecio > 0 ? `${euros(c.importe / c.kgConPrecio)}/kg` : null} />}
                {esGestor && c.sinPrecio > 0 && <Dato t="Sin liquidar" v={`${num(c.sinPrecio, 0)} kg`} p="pendiente de precio" alerta />}
              </div>
              <p className="mb-1 mt-4 text-xs font-bold uppercase text-stone-500">Por calidad</p>
              {Object.entries(c.calidades)
                .sort((a, b) => b[1].kilos - a[1].kilos)
                .map(([q, v]) => (
                  <div key={q} className="flex items-center justify-between border-b border-stone-100 py-1.5 text-[15px] last:border-0">
                    <span>
                      <b>{q}</b> <span className="text-stone-500">· {num((v.kilos / c.kilos) * 100, 0)} %</span>
                    </span>
                    <span className="text-right">
                      {num(v.kilos, 0)} kg
                      {v.kgConRend > 0 && <span className="text-stone-500"> · rend. {num((v.aceite / v.kgConRend) * 100, 1)} %</span>}
                      {esGestor && v.kgConPrecio > 0 && <span className="block text-xs text-stone-500">{euros(v.importe)} · {euros(v.importe / v.kgConPrecio)}/kg</span>}
                    </span>
                  </div>
                ))}
              {Object.keys(c.fincas || {}).length > 0 && (
                <>
                  <p className="mb-1 mt-4 text-xs font-bold uppercase text-stone-500">Por finca</p>
                  {Object.values(c.fincas)
                    .sort((a, b) => b.kilos - a.kilos)
                    .map((f) => (
                      <details key={f.nombre} className="border-b border-stone-100 py-1.5 last:border-0">
                        <summary className="flex cursor-pointer list-none items-center justify-between text-[15px]">
                          <span>
                            <b>{f.nombre}</b> <span className="text-stone-500">· {num((f.kilos / c.kilos) * 100, 0)} %</span>
                          </span>
                          <span className="text-right">
                            {num(f.kilos, 0)} kg
                            {f.ha > 0 && <span className="block text-xs text-stone-500">{num(f.kilos / f.ha, 0)} kg/ha · {num(f.ha, 2)} ha</span>}
                          </span>
                        </summary>
                        {Object.entries(f.parcelas)
                          .sort((a, b) => b[1] - a[1])
                          .map(([pn, kg]) => (
                            <div key={pn} className="flex justify-between py-1 pl-3 text-sm text-stone-600">
                              <span>{pn}</span>
                              <span>
                                {num(kg, 0)} kg{f.haParcela?.[pn] > 0 ? ` · ${num(kg / f.haParcela[pn], 0)} kg/ha` : ""}
                              </span>
                            </div>
                          ))}
                      </details>
                    ))}
                  <p className="mt-1 text-xs text-stone-400">Si una entrega es de varias parcelas sin kilos de cada una, se reparte según su superficie.</p>
                </>
              )}
              <p className="mb-1 mt-4 text-xs font-bold uppercase text-stone-500">Por destino</p>
              {Object.entries(c.destinos).map(([dn, kg]) => (
                <div key={dn} className="flex justify-between py-1 text-[15px]">
                  <span>{dn}</span>
                  <span>{num(kg, 0)} kg</span>
                </div>
              ))}
            </Tarjeta>
          ))}
        </div>
      ) : pestana === "entregas" ? (
        <div className="space-y-2">
          {entregas.map((e) => (
            <button key={e.id} type="button" onClick={() => (esGestor || !e.liquidacion_id) && setHoja({ tipo: "entrega", item: e })} className="block w-full rounded-2xl bg-white p-3 text-left shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <p className="text-lg font-extrabold text-olivo-900">
                  {num(e.kilos_netos, 0)} kg <span className="text-base font-semibold text-stone-600">{e.cultivos?.nombre}</span>
                </p>
                {e.precio != null ? <Etiqueta>{esGestor ? euros(e.importe) : "Liquidada"}</Etiqueta> : <Etiqueta color="ambar">Sin precio</Etiqueta>}
              </div>
              <p className="text-[15px] text-stone-700">
                {fechaCorta(e.fecha)} · {e.destinos_cosecha?.nombre || "Sin destino"}
                {e.numero_ticket ? ` · Ticket ${e.numero_ticket}` : ""}
                {e.documento_id ? " · 📷" : ""}
              </p>
              <p className="text-sm text-stone-500">
                {[
                  e.calidad,
                  e.rendimiento_pct != null && `rend. ind. ${num(e.rendimiento_pct, 2)} %`,
                  e.rendimiento_lab_pct != null && `lab. ${num(e.rendimiento_lab_pct, 2)} %`,
                  e.mgms_pct != null && `MGMS ${num(e.mgms_pct, 2)} %`,
                  e.humedad_pct != null && `hum. ${num(e.humedad_pct, 1)} %`,
                  e.entregas_cosecha_recintos?.length &&
                    recintos.filter((r) => e.entregas_cosecha_recintos.some((x) => x.recinto_id === r.id)).map((r) => r.parcela_nombre).join(", "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <Boton grande className="w-full" onClick={() => setHoja({ tipo: "liquidar" })} disabled={!entregas.some((e) => !e.liquidacion_id)}>
            💶 Registrar liquidación
          </Boton>
          {!entregas.some((e) => !e.liquidacion_id) && <p className="text-center text-sm text-stone-500">Todas las entregas de esta campaña tienen precio.</p>}
          {liqs.map((l) => (
            <Tarjeta key={l.id} className="!p-3" onClick={() => setHoja({ tipo: "verLiq", item: l })}>
              <div className="flex justify-between">
                <b>{l.destinos_cosecha?.nombre || "Destino"}</b>
                <b>{euros(l.importe_neto ?? l.importe_bruto)}</b>
              </div>
              <p className="text-sm text-stone-500">
                {fechaCorta(l.fecha)} · {l.numero || "s/n"} · {l.tipo} · {l.cultivos?.nombre || ""} · {entregas.filter((e) => e.liquidacion_id === l.id).length} entregas
              </p>
            </Tarjeta>
          ))}
        </div>
      )}

      <Hoja abierta={!!hoja} onCerrar={() => setHoja(null)} titulo={hoja?.tipo === "liquidar" || hoja?.tipo === "verLiq" ? "Liquidación" : hoja?.item ? "Editar entrega" : "Entrega de cosecha"}>
        {hoja?.tipo === "verLiq" && (
          <div className="space-y-3">
            <p className="text-lg font-extrabold text-olivo-900">
              {hoja.item.destinos_cosecha?.nombre || "Destino"} · {euros(hoja.item.importe_neto ?? hoja.item.importe_bruto)}
            </p>
            <p className="text-[15px] text-stone-700">
              {fechaCorta(hoja.item.fecha)} · nº {hoja.item.numero || "s/n"} · {hoja.item.tipo} · {hoja.item.cultivos?.nombre || ""}
            </p>
            <p className="text-sm text-stone-600">{(entregas || []).filter((e) => e.liquidacion_id === hoja.item.id).length} entrega(s) liquidadas con ella.</p>
            {hoja.item.documento_id && <VerDocumento documentoId={hoja.item.documento_id} texto="👁️ Ver documento" className="w-full" />}
            <p className="rounded-xl bg-amber-50 p-2 text-sm text-amber-900">Para corregir precios, elimínala y vuelve a registrarla: sus entregas volverán a quedar «sin precio».</p>
            <BotonEliminar
              texto="🗑️ Eliminar liquidación"
              pregunta="¿Eliminar esta liquidación? Sus entregas volverán a quedar sin precio y los ingresos se recalcularán. No se puede deshacer."
              onEliminar={async () => {
                const { error } = await supabase.from("entregas_cosecha").update({ precio: null, liquidacion_id: null }).eq("liquidacion_id", hoja.item.id);
                if (error) throw error;
                await eliminarRegistro("liquidaciones_cosecha", hoja.item.id);
              }}
              textoHecho="Liquidación eliminada"
              onHecho={hecho}
            />
          </div>
        )}
        {hoja?.tipo === "entrega" && <FormEntrega item={hoja.item} bandeja={hoja.bandeja} destinos={destinos} entregas={entregas || []} onHecho={hecho} />}
        {hoja?.tipo === "liquidar" && <FormLiquidacion destinos={destinos} entregas={(entregas || []).filter((e) => !e.liquidacion_id)} onHecho={hecho} />}
      </Hoja>
    </Pagina>
  );
}

function Dato({ t, v, p, alerta }) {
  return (
    <div className={`rounded-xl px-3 py-2 ${alerta ? "bg-amber-50" : "bg-olivo-50"}`}>
      <p className="text-xs font-semibold text-stone-500">{t}</p>
      <p className={`text-lg font-black ${alerta ? "text-amber-800" : "text-olivo-900"}`}>{v}</p>
      {p && <p className="text-xs text-stone-500">{p}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------
function FormEntrega({ item, bandeja, destinos, entregas, onHecho }) {
  const { empresaId, cultivos, recintos, deteccion: detAhora, esGestor, notificar } = useApp();
  // Si viene de la bandeja, la parcela es la de cuando se hizo la foto
  const deteccion = bandeja ? (bandeja.recinto_id ? { recinto: recintos.find((r) => r.id === bandeja.recinto_id) } : null) : detAhora;
  const cultivosUsados = cultivos.filter((c) => recintos.some((r) => r.cultivo_id === c.id));
  const inicialCultivo = item?.cultivo_id || deteccion?.recinto?.cultivo_id || cultivosUsados[0]?.id || null;
  const [f, setF] = useState(() => ({
    fecha: item?.fecha || (bandeja ? bandeja.creado.slice(0, 10) : hoyISO()),
    cultivo_id: inicialCultivo,
    destino_id: item?.destino_id || entregas[0]?.destino_id || null,
    destino_nombre: "",
    destino_tipo: "almazara",
    recinto_ids: item?.entregas_cosecha_recintos?.map((x) => x.recinto_id) || (deteccion?.recinto && deteccion.recinto.cultivo_id === inicialCultivo ? [deteccion.recinto.id] : []),
    kilos_netos: item?.kilos_netos ?? "",
    kilos_brutos: item?.kilos_brutos ?? "",
    calidad: item?.calidad || null,
    rendimiento_pct: item?.rendimiento_pct ?? "",
    rendimiento_lab_pct: item?.rendimiento_lab_pct ?? "",
    indice_corrector: item?.indice_corrector ?? "",
    mgms_pct: item?.mgms_pct ?? "",
    humedad_pct: item?.humedad_pct ?? "",
    impurezas_pct: item?.impurezas_pct ?? "",
    acidez: item?.acidez ?? "",
    numero_ticket: item?.numero_ticket || "",
    precio: item?.precio ?? "",
    precio_unidad: item?.precio_unidad || "kg",
    observaciones: item?.observaciones || "",
    documento_id: item?.documento_id || null,
  }));
  const [nuevoDestino, setNuevoDestino] = useState(!destinos.length);
  const [otraCalidad, setOtraCalidad] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const camara = useRef(null);
  const archivo = useRef(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const cultivo = cultivos.find((c) => c.id === f.cultivo_id);
  const olivar = esOlivar(cultivo?.nombre);
  const sugeridas = [...new Set([...(CALIDADES[(cultivo?.nombre || "").toLowerCase()] || ["Extra", "Primera", "Segunda"]), ...entregas.filter((e) => e.cultivo_id === f.cultivo_id && e.calidad).map((e) => e.calidad)])];
  const recintosCultivo = recintos.filter((r) => !f.cultivo_id || r.cultivo_id === f.cultivo_id || f.recinto_ids.includes(r.id));

  // Aviso si alguna parcela está dentro del plazo de seguridad de un tratamiento
  const [enPlazo, setEnPlazo] = useState([]);
  useEffect(() => {
    if (!f.recinto_ids.length || !f.fecha) return setEnPlazo([]);
    supabase
      .from("v_plazos_seguridad")
      .select("recinto_id, parcela, producto, fecha_segura")
      .in("recinto_id", f.recinto_ids)
      .gt("fecha_segura", f.fecha)
      .lte("fecha", f.fecha)
      .then(({ data }) => setEnPlazo(data || []));
  }, [f.recinto_ids.join(","), f.fecha]); // eslint-disable-line

  // Foto del ticket: se archiva y, si la IA está activa, rellena los datos
  async function fotoTicket(ev) {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    const esPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (esPdf && file.size > 3.5 * 1024 * 1024) return notificar("El PDF es demasiado grande (máx. 3,5 MB). Haz una foto o una captura del ticket.", "error");
    if (!esPdf && !file.type.startsWith("image/")) return notificar("Elige una foto o un PDF del ticket.", "error");
    const { blob, tipo } = esPdf ? { blob: file, tipo: "application/pdf" } : await comprimirImagen(file, 2000, 0.85);
    if (!navigator.onLine) return guardarSinCobertura(blob, tipo, file.name);
    leerTicket(blob, tipo, file.name, null);
  }

  async function guardarSinCobertura(blob, tipo, nombre) {
    await agregarABandeja({ tipo: "cosecha", empresa_id: empresaId, blob, mime: tipo, nombre, recinto_id: detAhora?.recinto?.id || null });
    onHecho("📥 Sin cobertura: la foto del ticket queda guardada en el móvil. Cuando vuelva la señal te aviso en Inicio para leerla y apuntar la entrega.");
  }

  async function leerTicket(blob, tipo, nombre, it) {
    setLeyendo(true);
    let docId = it?.documento_id || null;
    try {
      if (!docId) {
        docId = (await subirDocumento(empresaId, "cosechas", blob, tipo, nombre, "ticket")).documento_id;
        if (it) await actualizarBandeja(it.id, { documento_id: docId });
      }
      set("documento_id", docId);
      try {
        const r = it?.resultado || (await apiPost("/api/escanear", { empresa_id: empresaId, base64: await blobABase64(blob), media_type: tipo, tipo: "cosecha" }));
        if (it && !it.resultado) await actualizarBandeja(it.id, { resultado: r });
        setF((x) => ({
          ...x,
          fecha: r.fecha || x.fecha,
          numero_ticket: r.numero_ticket || x.numero_ticket,
          kilos_netos: r.kilos_netos ?? x.kilos_netos,
          kilos_brutos: r.kilos_brutos ?? x.kilos_brutos,
          calidad: r.calidad || x.calidad,
          rendimiento_pct: r.rendimiento_pct ?? x.rendimiento_pct,
          rendimiento_lab_pct: r.rendimiento_lab_pct ?? x.rendimiento_lab_pct,
          indice_corrector: r.indice_corrector ?? x.indice_corrector,
          mgms_pct: r.mgms_pct ?? x.mgms_pct,
          humedad_pct: r.humedad_pct ?? x.humedad_pct,
          impurezas_pct: r.impurezas_pct ?? x.impurezas_pct,
          acidez: r.acidez ?? x.acidez,
          destino_id: destinos.find((dd) => r.destino_nombre && dd.nombre.toLowerCase() === r.destino_nombre.toLowerCase())?.id || x.destino_id,
        }));
        if (r.destino_nombre && !destinos.some((dd) => dd.nombre.toLowerCase() === r.destino_nombre.toLowerCase())) {
          setNuevoDestino(true);
          set("destino_nombre", r.destino_nombre);
        }
        notificar("Ticket leído. Revisa los datos ✓");
      } catch (e) {
        notificar("Foto guardada. " + (esFalloDeRed(e) ? "Se ha cortado la conexión: rellena los datos a mano." : e.message.includes("ANTHROPIC") || e.message.includes("IA") ? "La lectura automática estará disponible al activar la IA." : e.message));
      }
    } catch (e) {
      if (!it && !docId && esFalloDeRed(e)) return guardarSinCobertura(blob, tipo, nombre);
      notificar(e.message, "error");
    } finally {
      setLeyendo(false);
    }
  }

  const leida = useRef(false);
  useEffect(() => {
    if (!bandeja || leida.current) return;
    leida.current = true;
    if (!navigator.onLine) return notificar("Sigues sin cobertura: el ticket se leerá cuando vuelva la señal.", "error");
    leerTicket(bandeja.blob, bandeja.mime, bandeja.nombre, bandeja);
  }, []); // eslint-disable-line

  async function guardar() {
    setGuardando(true);
    try {
      const payload = {
        empresa_id: empresaId,
        id: item?.id,
        ...f,
        destino_id: nuevoDestino ? null : f.destino_id,
        destino_nombre: nuevoDestino ? f.destino_nombre : null,
        calidad: otraCalidad.trim() || f.calidad,
        kilos_netos: n(f.kilos_netos),
        kilos_brutos: n(f.kilos_brutos),
        rendimiento_pct: n(f.rendimiento_pct),
        rendimiento_lab_pct: n(f.rendimiento_lab_pct),
        indice_corrector: n(f.indice_corrector),
        mgms_pct: n(f.mgms_pct),
        humedad_pct: n(f.humedad_pct),
        impurezas_pct: n(f.impurezas_pct),
        acidez: n(f.acidez),
        precio: esGestor ? n(f.precio) : null,
      };
      const { error } = await supabase.rpc("guardar_entrega", { payload });
      if (error) throw error;
      if (bandeja) await quitarDeBandeja(bandeja.id);
      onHecho(item ? "Entrega actualizada ✓" : "Entrega apuntada ✓");
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setGuardando(false);
    }
  }

  const kg = n(f.kilos_netos);
  return (
    <div className="space-y-4">
      <input ref={camara} type="file" accept="image/*" capture="environment" className="hidden" onChange={fotoTicket} />
      <input ref={archivo} type="file" accept="image/*,application/pdf" className="hidden" onChange={fotoTicket} />
      {leyendo ? (
        <p className="rounded-2xl bg-stone-100 py-3 text-center font-bold text-stone-600">Leyendo ticket…</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Boton variante="secundario" onClick={() => camara.current?.click()}>
            📷 {f.documento_id ? "Repetir foto" : "Foto del ticket"}
          </Boton>
          <Boton variante="secundario" onClick={() => archivo.current?.click()}>
            📎 {f.documento_id ? "Cambiar" : "Galería o PDF"}
          </Boton>
          {f.documento_id && <VerDocumento documentoId={f.documento_id} texto="👁️ Ver ticket" className="col-span-2" />}
        </div>
      )}
      {bandeja && (
        <p className="rounded-xl bg-amber-50 p-2 text-sm text-amber-900">
          📥 Ticket fotografiado sin cobertura el {new Date(bandeja.creado).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.{" "}
          <button
            type="button"
            className="font-bold underline"
            onClick={async () => {
              await quitarDeBandeja(bandeja.id);
              onHecho("Foto descartada");
            }}
          >
            Descartarla
          </button>
        </p>
      )}

      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Cultivo</p>
        <Fichas opciones={(cultivosUsados.length ? cultivosUsados : cultivos).map((c) => ({ value: c.id, label: c.nombre }))} valor={f.cultivo_id} onCambio={(v) => setF((x) => ({ ...x, cultivo_id: v, recinto_ids: [], calidad: null }))} />
      </div>

      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">¿Dónde la has llevado?</p>
        {!nuevoDestino ? (
          <>
            <Fichas opciones={destinos.map((d) => ({ value: d.id, label: d.nombre }))} valor={f.destino_id} onCambio={(v) => set("destino_id", v)} vacio="" />
            <button type="button" className="mt-2 text-sm font-bold text-olivo-700" onClick={() => setNuevoDestino(true)}>
              + Otro destino
            </button>
          </>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <Input className="col-span-2" placeholder="Almazara San Isidro" value={f.destino_nombre} onChange={(e) => set("destino_nombre", e.target.value)} />
            <Select vacio={null} opciones={TIPOS_DESTINO.map((t) => ({ value: t, label: t }))} value={f.destino_tipo} onChange={(e) => set("destino_tipo", e.target.value)} />
            {destinos.length > 0 && (
              <button type="button" className="col-span-3 text-left text-sm font-bold text-olivo-700" onClick={() => setNuevoDestino(false)}>
                ← Elegir uno de mis destinos
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Kilos netos">
          <Input inputMode="decimal" className="!text-2xl font-black" value={f.kilos_netos} onChange={(e) => set("kilos_netos", e.target.value)} placeholder="0" />
        </Campo>
        <Campo etiqueta="Fecha">
          <Input type="date" value={f.fecha} onChange={(e) => set("fecha", e.target.value)} />
        </Campo>
      </div>

      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Calidad</p>
        <Fichas opciones={sugeridas.map((q) => ({ value: q, label: q }))} valor={otraCalidad ? null : f.calidad} onCambio={(v) => { setOtraCalidad(""); set("calidad", v); }} />
        <Input className="mt-2" placeholder="Otra calidad…" value={otraCalidad} onChange={(e) => setOtraCalidad(e.target.value)} />
      </div>

      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">¿De qué parcelas? <span className="font-normal text-stone-500">(opcional, para la rentabilidad por parcela)</span></p>
        <Fichas multiple opciones={recintosCultivo.map((r) => ({ value: r.id, label: nombreRecinto(r, r.n_en_parcela) }))} valor={f.recinto_ids} onCambio={(v) => set("recinto_ids", v)} vacio="No hay parcelas con este cultivo." />
        {enPlazo.length > 0 && (
          <div className="mt-2 rounded-xl bg-red-100 p-2 text-sm font-semibold text-red-900">
            ⚠️ Plazo de seguridad sin cumplir:{" "}
            {enPlazo.map((x) => `${x.parcela} (${x.producto}, se puede cosechar desde el ${new Date(x.fecha_segura + "T12:00").toLocaleDateString("es-ES")})`).join("; ")}. Si la almazara o la cooperativa analiza residuos, podría rechazar la partida.
          </div>
        )}
      </div>

      {olivar && <RendimientosAceituna f={f} setF={setF} />}
      <div className="grid grid-cols-3 gap-2">
        {!olivar && (
          <Campo etiqueta="Humedad %">
            <Input inputMode="decimal" value={f.humedad_pct} onChange={(e) => set("humedad_pct", e.target.value)} />
          </Campo>
        )}
        <Campo etiqueta="Impurezas %">
          <Input inputMode="decimal" value={f.impurezas_pct} onChange={(e) => set("impurezas_pct", e.target.value)} />
        </Campo>
        {olivar && (
          <Campo etiqueta="Acidez">
            <Input inputMode="decimal" value={f.acidez} onChange={(e) => set("acidez", e.target.value)} />
          </Campo>
        )}
        <Campo etiqueta="Kilos brutos">
          <Input inputMode="decimal" value={f.kilos_brutos} onChange={(e) => set("kilos_brutos", e.target.value)} />
        </Campo>
        <Campo etiqueta="Nº ticket">
          <Input value={f.numero_ticket} onChange={(e) => set("numero_ticket", e.target.value)} />
        </Campo>
      </div>
      {olivar && kg && n(f.rendimiento_pct) ? <p className="text-sm text-olivo-800">≈ {num((kg * n(f.rendimiento_pct)) / 100, 0)} kg de aceite (con el rendimiento industrial)</p> : null}

      {esGestor && (
        <div className="rounded-2xl bg-white p-3">
          <p className="mb-2 text-sm font-bold text-stone-700">Precio <span className="font-normal text-stone-500">(si ya lo sabes; si no, se pone al liquidar)</span></p>
          <div className="grid grid-cols-2 gap-2">
            <Input inputMode="decimal" placeholder="€" value={f.precio} onChange={(e) => set("precio", e.target.value)} />
            <Select vacio={null} opciones={[{ value: "kg", label: "€ / kg" }, ...(olivar ? [{ value: "kg_aceite", label: "€ / kg aceite" }] : [])]} value={f.precio_unidad} onChange={(e) => set("precio_unidad", e.target.value)} />
          </div>
        </div>
      )}

      <Input placeholder="Notas (opcional)" value={f.observaciones} onChange={(e) => set("observaciones", e.target.value)} />

      <Boton grande className="w-full" disabled={!kg || !f.cultivo_id || guardando || (nuevoDestino && !f.destino_nombre.trim())} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar entrega"}
      </Boton>
      {item && (
        <BotonEliminar
          texto="🗑️ Eliminar entrega"
          pregunta={item.liquidacion_id ? "Esta entrega ya está en una liquidación. ¿Eliminarla de todas formas? No se puede deshacer." : "¿Eliminar esta entrega? No se puede deshacer."}
          onEliminar={() => eliminarRegistro("entregas_cosecha", item.id)}
          textoHecho="Entrega eliminada"
          onHecho={onHecho}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
function FormLiquidacion({ destinos, entregas, onHecho }) {
  const { empresaId, notificar } = useApp();
  const destinosConPendientes = destinos.filter((d) => entregas.some((e) => e.destino_id === d.id));
  const [destino, setDestino] = useState(destinosConPendientes[0]?.id || null);
  const dEntregas = entregas.filter((e) => e.destino_id === destino);
  const [selIds, setSelIds] = useState(dEntregas.map((e) => e.id));
  const [unidad, setUnidad] = useState("kg");
  const [precios, setPrecios] = useState({});
  const [f, setF] = useState({ fecha: hoyISO(), numero: "", tipo: "definitiva", retenciones: "" });
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    setSelIds(entregas.filter((e) => e.destino_id === destino).map((e) => e.id));
  }, [destino]); // eslint-disable-line

  const elegidas = dEntregas.filter((e) => selIds.includes(e.id));
  const calidades = [...new Set(elegidas.map((e) => e.calidad || ""))];
  const olivar = elegidas.some((e) => esOlivar(e.cultivos?.nombre));

  const total = elegidas.reduce((s, e) => {
    const p = n(precios[e.calidad || ""]);
    if (p == null) return s;
    const base = unidad === "kg_aceite" ? ((+e.kilos_netos || 0) * (+e.rendimiento_pct || 0)) / 100 : +e.kilos_netos || 0;
    return s + base * p;
  }, 0);
  const faltan = calidades.filter((q) => n(precios[q]) == null);

  async function guardar() {
    setGuardando(true);
    try {
      const cultivosSel = [...new Set(elegidas.map((e) => e.cultivo_id))];
      const { error } = await supabase.rpc("liquidar_entregas", {
        payload: {
          empresa_id: empresaId,
          destino_id: destino,
          cultivo_id: cultivosSel.length === 1 ? cultivosSel[0] : null,
          fecha: f.fecha,
          numero: f.numero,
          tipo: f.tipo,
          retenciones: n(f.retenciones),
          precio_unidad: unidad,
          precios: calidades.map((q) => ({ calidad: q, precio: n(precios[q]) })),
          entrega_ids: selIds,
        },
      });
      if (error) throw error;
      onHecho("Liquidación registrada. Ingresos actualizados ✓");
    } catch (e) {
      notificar(e.message, "error");
    } finally {
      setGuardando(false);
    }
  }

  if (!destinosConPendientes.length) return <p>No hay entregas pendientes de precio.</p>;
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Destino</p>
        <Fichas opciones={destinosConPendientes.map((d) => ({ value: d.id, label: d.nombre }))} valor={destino} onCambio={(v) => v && setDestino(v)} />
      </div>
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Entregas que liquida ({elegidas.length})</p>
        <div className="max-h-56 space-y-1 overflow-y-auto rounded-2xl bg-white p-2">
          {dEntregas.map((e) => (
            <label key={e.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 text-[15px]">
              <input type="checkbox" className="h-5 w-5 accent-olivo-700" checked={selIds.includes(e.id)} onChange={(ev) => setSelIds(ev.target.checked ? [...selIds, e.id] : selIds.filter((x) => x !== e.id))} />
              <span className="flex-1">
                {fechaCorta(e.fecha)} · {e.calidad || "Sin calidad"} {e.numero_ticket ? `· ${e.numero_ticket}` : ""}
              </span>
              <b>{num(e.kilos_netos, 0)} kg</b>
            </label>
          ))}
        </div>
      </div>
      {olivar && (
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-stone-200/70 p-1 text-sm font-bold">
          {[["kg", "€ por kg aceituna"], ["kg_aceite", "€ por kg aceite"]].map(([k, t]) => (
            <button key={k} type="button" onClick={() => setUnidad(k)} className={`rounded-xl py-2.5 ${unidad === k ? "bg-white text-olivo-800 shadow" : "text-stone-600"}`}>
              {t}
            </button>
          ))}
        </div>
      )}
      <div>
        <p className="mb-2 text-sm font-bold text-stone-700">Precio por calidad</p>
        {calidades.map((q) => (
          <div key={q} className="mb-2 flex items-center gap-2">
            <span className="flex-1 font-semibold">{q || "Sin calidad"}</span>
            <Input className="!w-32 text-right" inputMode="decimal" placeholder="€" value={precios[q] ?? ""} onChange={(e) => setPrecios({ ...precios, [q]: e.target.value })} />
            <span className="w-16 text-sm text-stone-500">{unidad === "kg_aceite" ? "€/kg ac." : "€/kg"}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Nº liquidación">
          <Input value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} />
        </Campo>
        <Campo etiqueta="Fecha">
          <Input type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} />
        </Campo>
        <Campo etiqueta="Tipo">
          <Select vacio={null} opciones={["anticipo", "parcial", "definitiva"].map((t) => ({ value: t, label: t }))} value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} />
        </Campo>
        <Campo etiqueta="Retenciones (€)">
          <Input inputMode="decimal" value={f.retenciones} onChange={(e) => setF({ ...f, retenciones: e.target.value })} />
        </Campo>
      </div>
      <p className="rounded-xl bg-white px-3 py-2 text-[15px]">
        Importe bruto: <b>{euros(total)}</b>
        {n(f.retenciones) ? ` · Neto: ${euros(total - n(f.retenciones))}` : ""}
      </p>
      <Boton grande className="w-full" disabled={!elegidas.length || faltan.length > 0 || guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar liquidación"}
      </Boton>
    </div>
  );
}

// Rendimientos de la aceituna. Dos triángulos de datos: al rellenar dos, el tercero se calcula solo.
//   industrial = laboratorio − índice corrector
//   laboratorio = MGMS × (100 − humedad) / 100
const nn = (x) => (x === "" || x == null || isNaN(Number(String(x).replace(",", "."))) ? null : Number(String(x).replace(",", ".")));
const r2 = (x) => (x == null || !isFinite(x) ? "" : String(Math.round(x * 100) / 100));
const T_IND = ["rendimiento_lab_pct", "indice_corrector", "rendimiento_pct"];
const T_MG = ["mgms_pct", "humedad_pct", "rendimiento_lab_pct"];
function resolver(t, v, objetivo) {
  if (t === T_IND) {
    const [lab, idx, ind] = t.map((k) => nn(v[k]));
    if (objetivo === "rendimiento_pct" && lab != null && idx != null) return r2(lab - idx);
    if (objetivo === "indice_corrector" && lab != null && ind != null) return r2(lab - ind);
    if (objetivo === "rendimiento_lab_pct" && idx != null && ind != null) return r2(ind + idx);
  } else {
    const [mg, h, lab] = t.map((k) => nn(v[k]));
    if (objetivo === "rendimiento_lab_pct" && mg != null && h != null) return r2((mg * (100 - h)) / 100);
    if (objetivo === "mgms_pct" && lab != null && h != null && h < 100) return r2((lab * 100) / (100 - h));
    if (objetivo === "humedad_pct" && lab != null && mg) return r2(100 - (lab * 100) / mg);
  }
  return null;
}

function RendimientosAceituna({ f, setF }) {
  // Orden de lo último que ha tecleado el usuario en cada triángulo: se calcula el campo que no está entre los dos últimos
  const [orden, setOrden] = useState(() => ({
    ind: T_IND.filter((k) => f[k] !== "" && f[k] != null).slice(0, 2),
    mg: T_MG.filter((k) => f[k] !== "" && f[k] != null).slice(0, 2),
  }));
  const [auto, setAuto] = useState({});

  function cambiar(k, valor) {
    let v = { ...f, [k]: valor };
    const nuevoOrden = { ...orden };
    const nuevosAuto = { ...auto, [k]: false };
    const paso = (clave, t, editado) => {
      if (!t.includes(editado)) return;
      const o = [editado, ...nuevoOrden[clave].filter((x) => x !== editado)].slice(0, 2);
      nuevoOrden[clave] = o;
      if (o.length < 2) return;
      const objetivo = t.find((x) => !o.includes(x));
      const res = resolver(t, v, objetivo);
      if (res != null && res !== "") {
        v = { ...v, [objetivo]: res };
        nuevosAuto[objetivo] = true;
        return objetivo;
      }
    };
    // Primero MGMS/humedad/laboratorio; si eso calcula el laboratorio, se propaga al industrial
    const calc = paso("mg", T_MG, k);
    if (T_IND.includes(k)) paso("ind", T_IND, k);
    else if (calc === "rendimiento_lab_pct") {
      const o = nuevoOrden.ind.includes("rendimiento_lab_pct") ? nuevoOrden.ind : ["rendimiento_lab_pct", ...nuevoOrden.ind].slice(0, 2);
      nuevoOrden.ind = o;
      if (o.length === 2) {
        const objetivo = T_IND.find((x) => !o.includes(x));
        const res = resolver(T_IND, v, objetivo);
        if (res) {
          v = { ...v, [objetivo]: res };
          nuevosAuto[objetivo] = true;
        }
      }
    }
    setOrden(nuevoOrden);
    setAuto(nuevosAuto);
    setF(v);
  }

  const campo = (k, t, ayuda) => (
    <Campo etiqueta={t} ayuda={auto[k] ? "Calculado" : ayuda}>
      <Input inputMode="decimal" className={auto[k] ? "!border-olivo-300 !bg-olivo-50 font-bold text-olivo-900" : ""} value={f[k] ?? ""} onChange={(e) => cambiar(k, e.target.value)} />
    </Campo>
  );
  return (
    <div className="space-y-2 rounded-2xl bg-olivo-50/60 p-3">
      <p className="text-sm font-bold text-olivo-900">Rendimiento de la aceituna</p>
      <div className="grid grid-cols-3 gap-2">
        {campo("rendimiento_lab_pct", "Rend. laboratorio %")}
        {campo("indice_corrector", "Índice corrector")}
        {campo("rendimiento_pct", "Rend. industrial %", "El que se liquida")}
        {campo("mgms_pct", "MGMS %", "Grasa s/ materia seca")}
        {campo("humedad_pct", "Humedad %")}
      </div>
      <p className="text-xs text-stone-600">Rellena dos de cada grupo y el tercero se calcula solo: industrial = laboratorio − índice corrector · laboratorio = MGMS × (100 − humedad) / 100.</p>
    </div>
  );
}
