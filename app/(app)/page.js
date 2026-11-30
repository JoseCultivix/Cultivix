"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Etiqueta, Seccion, Tarjeta } from "@/components/ui";
import { leerTrabajoEnCurso } from "@/lib/offline";
import { ETIQUETA, enlaceDe, listarBandeja } from "@/lib/bandeja";
import { duracion, fechaLarga, nombreRecinto, num, saludo } from "@/lib/formato";

const TIEMPO = { 0: "☀️", 1: "🌤️", 2: "⛅", 3: "☁️", 45: "🌫️", 48: "🌫️", 51: "🌦️", 53: "🌦️", 55: "🌧️", 61: "🌧️", 63: "🌧️", 65: "🌧️", 80: "🌦️", 81: "🌧️", 82: "⛈️", 95: "⛈️" };

export default function Inicio() {
  const { perfil, empresa, empresaId, esGestor, deteccion, gps, recintos, labores, productos, trabajadores, actualizarGps, online, pendientes } = useApp();
  const [bandeja, setBandeja] = useState([]);
  useEffect(() => {
    const f = () => listarBandeja(empresaId).then(setBandeja);
    f();
    window.addEventListener("cultivix-bandeja", f);
    return () => window.removeEventListener("cultivix-bandeja", f);
  }, [empresaId]);
  const [tareasHoy, setTareasHoy] = useState([]);
  const [alertas, setAlertas] = useState([]);
  const [tiempo, setTiempo] = useState(null);
  const [anioPasado, setAnioPasado] = useState([]);
  const [enCurso, setEnCurso] = useState(null);

  useEffect(() => {
    setEnCurso(leerTrabajoEnCurso());
    const f = () => setEnCurso(leerTrabajoEnCurso());
    window.addEventListener("cultivix-trabajo", f);
    return () => window.removeEventListener("cultivix-trabajo", f);
  }, []);

  useEffect(() => {
    if (!empresaId) return;
    supabase
      .from("v_alertas")
      .select("*")
      .eq("empresa_id", empresaId)
      .then(({ data }) => setAlertas(data || []));
    // Tareas planificadas para hoy y las atrasadas
    const hoyStr = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    supabase
      .from("tareas_planificadas")
      .select("id, fecha, hora, labor_id, recinto_ids, trabajador_ids, creado_por")
      .eq("empresa_id", empresaId)
      .eq("estado", "pendiente")
      .lte("fecha", new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10))
      .order("fecha")
      .order("hora", { nullsFirst: false })
      .limit(100)
      .then(async ({ data }) => {
        const filas = data || [];
        const autores = [...new Set(filas.map((t) => t.creado_por).filter(Boolean))];
        const { data: eu } = autores.length ? await supabase.from("empresa_usuarios").select("usuario_id, rol").eq("empresa_id", empresaId).in("usuario_id", autores) : { data: [] };
        const tecnicos = new Set((eu || []).filter((x) => x.rol === "tecnico").map((x) => x.usuario_id));
        setTareasHoy(filas.map((t) => ({ ...t, hoy: t.fecha === hoyStr, futura: t.fecha > hoyStr, deTecnico: tecnicos.has(t.creado_por) })));
      });
    // "El año pasado por estas fechas…" (FLUJO 1, paso 8)
    const d = new Date();
    const desde = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate() - 7).toISOString().slice(0, 10);
    const hasta = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate() + 10).toISOString().slice(0, 10);
    supabase
      .from("partes_trabajo")
      .select("fecha, labor_id, partes_trabajo_recintos(recinto_id)")
      .eq("empresa_id", empresaId)
      .gte("fecha", desde)
      .lte("fecha", hasta)
      .neq("estado", "descartado")
      .limit(20)
      .then(({ data }) => setAnioPasado(data || []));
  }, [empresaId]);

  // Meteorología (Open-Meteo, gratuita y sin clave). AEMET se puede añadir después.
  useEffect(() => {
    const ref = gps || (recintos.find((r) => r.centro_lat) && { lat: recintos.find((r) => r.centro_lat).centro_lat, lon: recintos.find((r) => r.centro_lat).centro_lon });
    if (!ref) return;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${ref.lat.toFixed(3)}&longitude=${ref.lon.toFixed(3)}&current=temperature_2m,wind_speed_10m,weather_code&hourly=precipitation_probability,precipitation&forecast_days=3&timezone=auto`;
    fetch(url)
      .then((r) => r.json())
      .then((j) => {
        const ahora = Date.now();
        let lluvia = null;
        j.hourly?.time?.forEach((t, i) => {
          const ms = new Date(t).getTime();
          if (ms > ahora && ms < ahora + 48 * 3600000 && j.hourly.precipitation_probability[i] >= 60 && !lluvia)
            lluvia = { horas: Math.round((ms - ahora) / 3600000), prob: j.hourly.precipitation_probability[i] };
        });
        setTiempo({ temp: Math.round(j.current?.temperature_2m), viento: Math.round(j.current?.wind_speed_10m), codigo: j.current?.weather_code, lluvia });
      })
      .catch(() => {});
  }, [gps?.lat, recintos.length]); // eslint-disable-line

  const nombre = perfil?.nombre?.split(" ")[0] || "";
  const r = deteccion?.recinto;

  // Sugerencias discretas (UX-009): nunca bloquean
  const sugerencias = [];
  if (tiempo?.lluvia) sugerencias.push(`🌧️ Lluvia probable (${tiempo.lluvia.prob}%) en unas ${tiempo.lluvia.horas} h. Si tenías previsto tratar, tenlo en cuenta.`);
  if (tiempo?.viento >= 20) sugerencias.push(`💨 Viento de ${tiempo.viento} km/h: mala hora para tratamientos.`);
  if (esGestor) {
    const reciente = productos.find((p) => p.ultima_compra && Number(p.stock) > 0 && (Date.now() - new Date(p.ultima_compra)) / 86400000 < 30);
    if (reciente) sugerencias.push(`🧴 Compraste ${reciente.nombre} hace ${Math.round((Date.now() - new Date(reciente.ultima_compra)) / 86400000)} días (quedan ${num(reciente.stock, 1)} ${reciente.unidad}).`);
  }
  if (anioPasado.length) {
    const nombres = [...new Set(anioPasado.map((p) => labores.find((l) => l.id === p.labor_id)?.nombre).filter(Boolean))].slice(0, 3);
    if (nombres.length) sugerencias.push(`📅 El año pasado por estas fechas: ${nombres.join(", ")}.`);
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-5 pb-nav">
      <header className="flex items-start justify-between">
        <div>
          <p className="text-[15px] text-stone-500">{fechaLarga(new Date().toISOString())}</p>
          <h1 className="text-3xl font-black tracking-tight text-olivo-900">
            {saludo()}
            {nombre && `, ${nombre}`}
          </h1>
          <p className="text-[15px] font-semibold text-olivo-700">{empresa?.nombre}</p>
        </div>
        {tiempo && (
          <div className="rounded-2xl bg-white px-3 py-2 text-right shadow-sm">
            <p className="text-2xl font-black">
              {TIEMPO[tiempo.codigo] || "🌡️"} {tiempo.temp}°
            </p>
            <p className="text-xs text-stone-500">💨 {tiempo.viento} km/h</p>
          </div>
        )}
      </header>

      {enCurso && (
        <Link href="/trabajo" className="mt-4 block rounded-2xl bg-olivo-800 p-4 text-white shadow">
          <p className="text-sm font-bold uppercase text-olivo-200">● Trabajo en curso · {duracion(enCurso.inicio)}</p>
          <p className="text-xl font-extrabold">{labores.find((l) => l.id === enCurso.labor_id)?.nombre || "Trabajo"} — toca para terminar</p>
        </Link>
      )}

      <Tarjeta className="mt-4 flex items-center gap-3">
        <span className="text-3xl">📍</span>
        <div className="min-w-0 flex-1">
          {r ? (
            <>
              <p className="text-lg font-extrabold text-olivo-900">
                {deteccion.seguro ? "Estás en " : "Cerca de "}
                {nombreRecinto(r, r.n_en_parcela)}
              </p>
              <p className="text-[15px] text-stone-600">
                {[r.cultivo, r.superficie_sigpac_ha && `${num(r.superficie_sigpac_ha)} ha`, r.referencia_sigpac?.includes("?") ? null : `SIGPAC ${r.referencia_sigpac}`].filter(Boolean).join(" · ")}
              </p>
            </>
          ) : (
            <>
              <p className="text-lg font-bold text-stone-800">{gps ? "No estás en ninguna de tus parcelas" : "Ubicación no disponible"}</p>
              <p className="text-sm text-stone-500">
                {recintos.length === 0 ? (
                  <Link href="/parcelas" className="font-semibold text-olivo-700">
                    Añade tus parcelas desde SIGPAC →
                  </Link>
                ) : (
                  "Elegirás la parcela al registrar"
                )}
              </p>
            </>
          )}
        </div>
        <button type="button" onClick={actualizarGps} className="h-11 w-11 rounded-full bg-olivo-50 text-xl" aria-label="Actualizar ubicación">
          ↻
        </button>
      </Tarjeta>

      {/* Acciones principales (UX-007) */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Accion href="/asistente?voz=1" icono="🎤" texto="Hablar con Cultivix" principal />
        <Accion href="/trabajo" icono="🚜" texto="Registrar trabajo" principal />
        <Accion href="/foto" icono="📷" texto="Hacer foto" />
        {esGestor ? <Accion href="/escanear" icono="📄" texto="Escanear documento" /> : <Accion href="/partes" icono="📋" texto="Mis partes" />}
      </div>
      {(bandeja.length > 0 || pendientes > 0) && (
        <div className="mt-3 rounded-2xl border-2 border-amber-300 bg-amber-50 px-4 py-3">
          <p className="font-extrabold text-amber-900">📥 Guardado sin cobertura</p>
          {!online && <p className="text-sm text-amber-800">Se enviará y podrás revisarlo cuando vuelva la señal.</p>}
          {pendientes > 0 && <p className="mt-1 text-[15px] text-stone-700">🚜 {pendientes} trabajo(s) esperando a enviarse</p>}
          {bandeja.map((it) => {
            const e = ETIQUETA[it.tipo] || { icono: "•", texto: it.tipo };
            const cuando = new Date(it.creado).toLocaleString("es-ES", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
            const enlace = enlaceDe(it);
            const cuerpo = (
              <>
                <span className="text-xl">{e.icono}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold text-stone-800">{it.tipo === "nota" ? `«${it.texto.length > 70 ? it.texto.slice(0, 70) + "…" : it.texto}»` : e.texto}</span>
                  <span className="block text-xs text-stone-500">
                    {cuando}
                    {it.tipo === "foto" ? " · se sube sola" : online ? " · toca para revisarlo" : ""}
                    {it.error ? ` · ⚠️ ${it.error}` : ""}
                  </span>
                </span>
                {enlace && online && <span className="text-stone-400">›</span>}
              </>
            );
            return enlace && online ? (
              <Link key={it.id} href={enlace} className="mt-2 flex items-center gap-3 rounded-xl bg-white p-2 shadow-sm">
                {cuerpo}
              </Link>
            ) : (
              <div key={it.id} className="mt-2 flex items-center gap-3 rounded-xl bg-white/60 p-2">
                {cuerpo}
              </div>
            );
          })}
        </div>
      )}
      {esGestor && trabajadores.some((t) => t.tipo_trabajador !== "propietario") && (
        <Link href="/personal" className="mt-3 flex items-center gap-3 rounded-2xl border-2 border-olivo-100 bg-olivo-50 px-4 py-3 font-extrabold text-olivo-800">
          <span className="text-2xl">✅</span> Pasar lista del personal
        </Link>
      )}
      <Link href="/cosechas?nueva=1" className="mt-3 flex items-center gap-3 rounded-2xl border-2 border-tierra-100 bg-tierra-50 px-4 py-3 font-extrabold text-tierra-700">
        <span className="text-2xl">🧺</span> Apuntar entrega de cosecha
      </Link>
      {(() => {
        const yo = trabajadores.find((t) => t.usuario_id === perfil?.id);
        const mias = tareasHoy.filter((t) => esGestor || !t.trabajador_ids?.length || (yo && t.trabajador_ids.includes(yo.id)));
        const deHoy = mias.filter((t) => t.hoy);
        const futuras = mias.filter((t) => t.futura);
        const atrasadas = mias.length - deHoy.length - futuras.length;
        const delTecnico = futuras.filter((t) => t.deTecnico).length + deHoy.filter((t) => t.deTecnico).length;
        if (!mias.length) return null;
        return (
          <Link href="/calendario" className="mt-3 block rounded-2xl border-2 border-dashed border-olivo-300 bg-white px-4 py-3">
            <p className="font-extrabold text-olivo-900">📌 Para hoy {deHoy.length ? `(${deHoy.length})` : ""}</p>
            {deHoy.slice(0, 4).map((t) => (
              <p key={t.id} className="text-[15px] text-stone-700">
                {t.hora ? `${t.hora.slice(0, 5)} · ` : ""}
                {t.deTecnico ? "🧑‍🌾 " : ""}
                <b>{labores.find((l) => l.id === t.labor_id)?.nombre || "Tarea"}</b>
                {t.recinto_ids?.length ? ` · ${recintos.filter((r) => t.recinto_ids.includes(r.id)).map((r) => nombreRecinto(r, r.n_en_parcela)).join(", ")}` : ""}
                {esGestor && t.trabajador_ids?.length ? ` · ${t.trabajador_ids.map((id) => trabajadores.find((x) => x.id === id)?.nombre).filter(Boolean).join(", ")}` : ""}
              </p>
            ))}
            {deHoy.length > 4 && <p className="text-sm text-stone-500">y {deHoy.length - 4} más…</p>}
            {!deHoy.length && <p className="text-[15px] text-stone-600">Nada planificado para hoy.</p>}
            {futuras.length > 0 && (
              <p className="mt-1 text-sm text-stone-600">
                📅 {futuras.length} planificada(s) para los próximos días{delTecnico ? ` · 🧑‍🌾 ${delTecnico} de tu técnico` : ""}
              </p>
            )}
            {atrasadas > 0 && <p className="mt-1 text-sm font-bold text-red-700">⚠️ {atrasadas} de días pasados sin hacer</p>}
          </Link>
        );
      })()}
      <Link href="/calendario" className="mt-3 flex items-center gap-3 rounded-2xl border-2 border-stone-200 bg-white px-4 py-3 font-extrabold text-olivo-800">
        <span className="text-2xl">📅</span> Calendario de trabajos
        <span className="ml-auto text-sm font-semibold text-stone-500">por día y trabajador</span>
      </Link>
      <Link href="/agronomia" className="mt-3 flex items-center gap-3 rounded-2xl border-2 border-olivo-100 bg-olivo-50 px-4 py-3 font-extrabold text-olivo-800">
        <span className="text-2xl">🌿</span> Preguntar a AgronomIA
        <span className="ml-auto text-sm font-semibold text-olivo-600">plagas, abonado, riego…</span>
      </Link>

      {(() => {
        // "Por hacer": datos que faltan para el cuaderno de campo
        const sinVar = esGestor ? recintos.filter((r) => r.cultivo_id && !r.variedad).length : 0;
        const tareasCuaderno = [
          ...(sinVar ? [{ enlace: "/parcelas?variedades=1", texto: `Indica la variedad de ${sinVar} ${sinVar === 1 ? "recinto" : "recintos"}` }] : []),
          ...(esGestor ? alertas.filter((a) => a.tipo === "iteaf" && a.prioridad === "baja").map((a) => ({ enlace: a.enlace, texto: a.texto.replace(/^Por hacer: r/, "R") })) : []),
        ];
        if (!tareasCuaderno.length) return null;
        return (
          <Seccion titulo="Por hacer">
            <div className="space-y-2">
              {tareasCuaderno.map((a, i) => (
                <Link key={i} href={a.enlace} className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-stone-300 bg-white p-3">
                  <span className="text-xl">📝</span>
                  <span className="flex-1 text-[15px] font-semibold text-stone-800">{a.texto}</span>
                  <span className="text-stone-400">›</span>
                </Link>
              ))}
            </div>
          </Seccion>
        );
      })()}

      {alertas.filter((a) => !(a.tipo === "iteaf" && a.prioridad === "baja")).length > 0 && (
        <Seccion titulo="Avisos">
          <div className="space-y-2">
            {alertas.filter((a) => !(a.tipo === "iteaf" && a.prioridad === "baja")).map((a, i) => (
              <Link key={i} href={a.enlace || "/"} className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm">
                <span className="text-xl">{a.prioridad === "alta" ? "🔴" : a.prioridad === "media" ? "🟠" : "🟡"}</span>
                <span className="flex-1 text-[15px] font-semibold text-stone-800">{a.texto}</span>
                <span className="text-stone-400">›</span>
              </Link>
            ))}
          </div>
        </Seccion>
      )}

      {sugerencias.length > 0 && (
        <Seccion titulo="Para hoy">
          <div className="space-y-2">
            {sugerencias.map((s, i) => (
              <p key={i} className="rounded-2xl bg-olivo-50 px-4 py-3 text-[15px] text-olivo-900">
                {s}
              </p>
            ))}
          </div>
        </Seccion>
      )}

      {!esGestor && (
        <p className="mt-6 text-center text-sm text-stone-500">
          <Etiqueta color="gris">Modo trabajador</Etiqueta> Tus partes los revisa el encargado.
        </p>
      )}
    </div>
  );
}

function Accion({ href, icono, texto, principal }) {
  return (
    <Link
      href={href}
      className={`flex min-h-32 flex-col items-center justify-center gap-2 rounded-3xl p-3 text-center text-lg font-extrabold leading-tight shadow-sm active:scale-[.98] ${
        principal ? "bg-olivo-700 text-white" : "border-2 border-olivo-200 bg-white text-olivo-900"
      }`}
    >
      <span className="text-4xl">{icono}</span>
      {texto}
    </Link>
  );
}
