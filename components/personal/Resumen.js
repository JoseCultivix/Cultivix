"use client";
// Consultas de personal: por trabajador, por finca/parcela y por día; Excel para la gestoría y registro de jornada
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Boton, Campo, Input, Tarjeta } from "@/components/ui";
import { euros, hoyISO, num } from "@/lib/formato";
import { MODALIDADES, TIPOS_TRABAJADOR } from "./Equipo";

const mesActual = () => hoyISO().slice(0, 7);
const finDeMes = (m) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
const diaSemana = (f) => new Date(f + "T12:00:00").toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" });
const nombreMes = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("es-ES", { month: "long", year: "numeric" });
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");

export default function ResumenPersonal({ onAbrirDia }) {
  const { empresaId, empresa, notificar } = useApp();
  const [mes, setMes] = useState(mesActual());
  const [filas, setFilas] = useState(null);
  const [peonadas, setPeonadas] = useState({});
  const [ver, setVer] = useState("trabajador");
  const [abierto, setAbierto] = useState(null);
  const desde = mes + "-01";
  const hasta = finDeMes(mes);

  useEffect(() => {
    if (!empresaId) return;
    setFilas(null);
    const anio = mes.slice(0, 4);
    Promise.all([
      supabase.from("v_jornadas_detalle").select("*").eq("empresa_id", empresaId).gte("fecha", desde).lte("fecha", hasta).order("fecha"),
      supabase.from("jornadas").select("trabajador_id, horas").eq("empresa_id", empresaId).gte("fecha", `${anio}-01-01`).lte("fecha", `${anio}-12-31`),
    ]).then(([a, b]) => {
      setFilas(a.data || []);
      const p = {};
      for (const j of b.data || []) if (+j.horas > 0) p[j.trabajador_id] = (p[j.trabajador_id] || 0) + 1;
      setPeonadas(p);
    });
  }, [empresaId, mes]); // eslint-disable-line

  const porTrabajador = useMemo(() => {
    const m = new Map();
    for (const f of filas || []) {
      const x = m.get(f.trabajador_id) || { id: f.trabajador_id, nombre: f.trabajador, dni: f.dni, nss: f.nss, tipo: f.tipo_trabajador, pago: f.modalidad_pago, dias: 0, horas: 0, coste: 0, filas: [] };
      x.dias += +f.horas > 0 ? 1 : 0;
      x.horas += +f.horas || 0;
      x.coste += +f.coste || 0;
      x.filas.push(f);
      m.set(f.trabajador_id, x);
    }
    return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [filas]);

  const porLugar = useMemo(() => {
    const m = new Map();
    for (const f of filas || []) {
      const k = f.parcelas || "Sin parcela indicada";
      const x = m.get(k) || { lugar: k, finca: f.fincas, jornales: 0, horas: 0, coste: 0, labores: new Map() };
      x.jornales += 1;
      x.horas += +f.horas || 0;
      x.coste += +f.coste || 0;
      const l = f.labor || "Sin labor";
      x.labores.set(l, (x.labores.get(l) || 0) + (+f.horas || 0));
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.coste - a.coste);
  }, [filas]);

  const porDia = useMemo(() => {
    const m = new Map();
    for (const f of filas || []) {
      const x = m.get(f.fecha) || { fecha: f.fecha, personas: 0, horas: 0, coste: 0, sitios: new Set() };
      x.personas += 1;
      x.horas += +f.horas || 0;
      x.coste += +f.coste || 0;
      if (f.parcelas) x.sitios.add(`${f.labor || ""} · ${f.parcelas}`);
      m.set(f.fecha, x);
    }
    return [...m.values()].sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [filas]);

  const tot = porTrabajador.reduce((s, t) => ({ dias: s.dias + t.dias, horas: s.horas + t.horas, coste: s.coste + t.coste }), { dias: 0, horas: 0, coste: 0 });

  async function excelGestoria() {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = "Cultivix";
    const cab = (ws, titulo, cols) => {
      ws.addRow([titulo]).font = { bold: true, size: 13 };
      ws.addRow([`${empresa?.nombre || ""} · NIF ${empresa?.nif || "—"} · ${nombreMes(mes)}`]).font = { size: 10, color: { argb: "FF555555" } };
      ws.addRow([]);
      const h = ws.addRow(cols.map((c) => c[0]));
      h.eachCell((c) => {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF374624" } };
        c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      });
      cols.forEach((c, i) => (ws.getColumn(i + 1).width = c[1]));
      ws.views = [{ state: "frozen", ySplit: 4 }];
    };
    const r = wb.addWorksheet("Resumen");
    cab(r, "Resumen de personal para la gestoría", [["Trabajador", 28], ["DNI/NIE", 13], ["Nº Seg. Social", 16], ["Contrato", 20], ["Forma de pago", 16], ["Días trabajados", 10], ["Horas", 10], ["Importe (€)", 12], [`Peonadas ${mes.slice(0, 4)}`, 12]]);
    for (const t of porTrabajador)
      r.addRow([t.nombre, t.dni || "", t.nss || "", TIPOS_TRABAJADOR[t.tipo] || t.tipo, MODALIDADES[t.pago] || "", t.dias, Math.round(t.horas * 100) / 100, t.pago === "nomina" ? "Nómina" : Math.round(t.coste * 100) / 100, peonadas[t.id] || 0]);
    r.addRow(["TOTAL", "", "", "", "", tot.dias, Math.round(tot.horas * 100) / 100, Math.round(tot.coste * 100) / 100]).font = { bold: true };
    const d = wb.addWorksheet("Detalle por día");
    cab(d, "Detalle de jornadas", [["Fecha", 12], ["Trabajador", 26], ["DNI/NIE", 13], ["Entrada", 9], ["Salida", 9], ["Descanso (min)", 10], ["Horas", 8], ["Labor", 22], ["Finca", 16], ["Parcelas", 26], ["Cuadrilla", 16], ["Coste (€)", 11]]);
    for (const f of filas || []) d.addRow([new Date(f.fecha + "T12:00:00"), f.trabajador, f.dni || "", hhmm(f.entrada), hhmm(f.salida), f.pausa_min || 0, +f.horas, f.labor || "", f.fincas || "", f.parcelas || "", f.cuadrilla || "", +f.coste || 0]);
    d.getColumn(1).numFmt = "dd/mm/yyyy";
    descargar(wb, `personal-${mes}.xlsx`);
  }

  async function excelRegistro() {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = "Cultivix";
    const { data: cambios } = await supabase.from("jornadas_historial").select("*").eq("empresa_id", empresaId).gte("momento", desde).order("momento");
    for (const t of porTrabajador) {
      const ws = wb.addWorksheet(t.nombre.slice(0, 28).replace(/[\\/*?:[\]]/g, " "));
      ws.addRow(["REGISTRO DIARIO DE JORNADA"]).font = { bold: true, size: 13 };
      ws.addRow([`Empresa: ${empresa?.nombre || ""} · NIF ${empresa?.nif || "—"}`]);
      ws.addRow([`Trabajador/a: ${t.nombre} · DNI/NIE ${t.dni || "—"} · Nº SS ${t.nss || "—"}`]);
      ws.addRow([`Periodo: ${nombreMes(mes)}`]);
      ws.addRow([]);
      const h = ws.addRow(["Fecha", "Hora de entrada", "Hora de salida", "Descanso (min)", "Horas trabajadas", "Lugar de trabajo"]);
      h.font = { bold: true };
      for (const f of t.filas) ws.addRow([new Date(f.fecha + "T12:00:00"), hhmm(f.entrada), hhmm(f.salida), f.pausa_min || 0, +f.horas, f.parcelas || f.fincas || ""]);
      ws.addRow(["Total", "", "", "", Math.round(t.horas * 100) / 100]).font = { bold: true };
      ws.addRow([]);
      ws.addRow(["Firma de la empresa", "", "", "Firma del trabajador/a"]);
      [12, 15, 15, 14, 15, 34].forEach((w, i) => (ws.getColumn(i + 1).width = w));
      ws.getColumn(1).numFmt = "dd/mm/yyyy";
    }
    const hc = wb.addWorksheet("Cambios");
    hc.addRow(["Correcciones del registro en el periodo (fecha y hora del cambio, qué cambió)"]).font = { bold: true };
    hc.addRow(["Momento", "Acción", "Trabajador", "Día", "Antes", "Después"]).font = { bold: true };
    const nom = Object.fromEntries(porTrabajador.map((t) => [t.id, t.nombre]));
    const fmt = (x) => (x ? `${hhmm(x.entrada)}–${hhmm(x.salida)} · ${x.horas} h` : "");
    for (const c of (cambios || []).filter((c) => c.accion !== "alta")) {
      const antes = c.accion === "cambio" ? c.datos.antes : c.datos;
      const despues = c.accion === "cambio" ? c.datos.despues : null;
      hc.addRow([new Date(c.momento).toLocaleString("es-ES"), c.accion, nom[antes?.trabajador_id] || "", antes?.fecha || "", fmt(antes), fmt(despues)]);
    }
    [20, 10, 26, 12, 22, 22].forEach((w, i) => (hc.getColumn(i + 1).width = w));
    descargar(wb, `registro-jornada-${mes}.xlsx`);
  }

  async function descargar(wb, nombre) {
    try {
      const buf = await wb.xlsx.writeBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: nombre });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      notificar(e.message, "error");
    }
  }

  return (
    <div className="space-y-4">
      <Campo etiqueta="Mes">
        <Input type="month" value={mes} max={mesActual()} onChange={(e) => e.target.value && setMes(e.target.value)} />
      </Campo>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          ["Jornales", num(tot.dias, 0)],
          ["Horas", num(tot.horas, 1)],
          ["Coste", euros(tot.coste)],
        ].map(([t, v]) => (
          <div key={t} className="rounded-2xl bg-white p-3 shadow-sm">
            <p className="text-xs font-bold uppercase text-stone-500">{t}</p>
            <p className="text-lg font-extrabold text-olivo-900">{v}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-stone-200/70 p-1 text-sm font-bold">
        {[
          ["trabajador", "Por persona"],
          ["lugar", "Por parcela"],
          ["dia", "Por día"],
        ].map(([v, t]) => (
          <button key={v} type="button" onClick={() => setVer(v)} className={`rounded-xl py-2 ${ver === v ? "bg-white text-olivo-900 shadow-sm" : "text-stone-600"}`}>
            {t}
          </button>
        ))}
      </div>

      {!filas ? (
        <p className="text-stone-500">Cargando…</p>
      ) : !filas.length ? (
        <p className="rounded-2xl bg-white p-4 text-stone-600">No hay jornadas registradas en {nombreMes(mes)}. Se registran al pasar lista.</p>
      ) : ver === "trabajador" ? (
        porTrabajador.map((t) => (
          <Tarjeta key={t.id} className="!p-3">
            <button type="button" className="block w-full text-left" onClick={() => setAbierto(abierto === t.id ? null : t.id)}>
              <div className="flex items-start justify-between gap-2">
                <span>
                  <span className="block text-[17px] font-extrabold text-olivo-900">{t.nombre}</span>
                  <span className="block text-sm text-stone-600">
                    {t.dias} {t.dias === 1 ? "día" : "días"} · {num(t.horas, 1)} h{peonadas[t.id] ? ` · ${peonadas[t.id]} ${peonadas[t.id] === 1 ? "peonada" : "peonadas"} en ${mes.slice(0, 4)}` : ""}
                  </span>
                </span>
                <span className="text-right">
                  <b className="block text-olivo-900">{euros(t.coste)}</b>
                  {t.pago === "nomina" && <span className="block text-xs text-stone-500">coste repartido · nómina</span>}
                </span>
              </div>
            </button>
            {abierto === t.id && (
              <div className="mt-2 divide-y divide-stone-100 border-t border-stone-100">
                {t.filas.map((f) => (
                  <div key={f.jornada_id} className="py-1.5 text-sm">
                    <span className="font-semibold">{diaSemana(f.fecha)}</span> · {hhmm(f.entrada)}–{hhmm(f.salida)} · {num(f.horas, 2)} h
                    {f.labor || f.parcelas ? <span className="block text-stone-500">{[f.labor, f.parcelas].filter(Boolean).join(" · ")}</span> : null}
                  </div>
                ))}
              </div>
            )}
          </Tarjeta>
        ))
      ) : ver === "lugar" ? (
        porLugar.map((x) => (
          <Tarjeta key={x.lugar} className="!p-3">
            <div className="flex items-start justify-between gap-2">
              <span>
                <span className="block text-[17px] font-extrabold text-olivo-900">{x.lugar}</span>
                {x.finca && <span className="block text-xs text-stone-500">{x.finca}</span>}
                <span className="block text-sm text-stone-600">
                  {x.jornales} jornales · {num(x.horas, 1)} h
                </span>
                <span className="block text-xs text-stone-500">{[...x.labores.entries()].map(([l, h]) => `${l} ${num(h, 1)} h`).join(" · ")}</span>
              </span>
              <b className="text-olivo-900">{euros(x.coste)}</b>
            </div>
          </Tarjeta>
        ))
      ) : (
        porDia.map((x) => (
          <button key={x.fecha} type="button" className="block w-full text-left" onClick={() => onAbrirDia(x.fecha)}>
            <Tarjeta className="!p-3">
              <div className="flex items-start justify-between gap-2">
                <span>
                  <span className="block text-[17px] font-extrabold capitalize text-olivo-900">{diaSemana(x.fecha)}</span>
                  <span className="block text-sm text-stone-600">
                    {x.personas} {x.personas === 1 ? "persona" : "personas"} · {num(x.horas, 1)} h
                  </span>
                  <span className="block text-xs text-stone-500">{[...x.sitios].join(" | ")}</span>
                </span>
                <b className="text-olivo-900">{euros(x.coste)}</b>
              </div>
            </Tarjeta>
          </button>
        ))
      )}

      {filas?.length > 0 && (
        <div className="space-y-2 pt-2">
          <Boton variante="secundario" className="w-full" onClick={excelGestoria}>
            📊 Excel para la gestoría
          </Boton>
          <Boton variante="secundario" className="w-full" onClick={excelRegistro}>
            🕒 Registro de jornada del mes (para firmar)
          </Boton>
          <p className="text-xs text-stone-500">El registro de jornada incluye una hoja por trabajador con entradas, salidas y descansos, y otra con todas las correcciones hechas, con fecha y hora.</p>
        </div>
      )}
    </div>
  );
}

// Lo que ve un trabajador con la app: sus propias jornadas
export function MisJornadas() {
  const { empresaId } = useApp();
  const [mes, setMes] = useState(mesActual());
  const [filas, setFilas] = useState(null);
  useEffect(() => {
    if (!empresaId) return;
    supabase
      .from("v_jornadas_detalle")
      .select("fecha, entrada, salida, pausa_min, horas, labor, parcelas")
      .eq("empresa_id", empresaId)
      .gte("fecha", mes + "-01")
      .lte("fecha", finDeMes(mes))
      .order("fecha", { ascending: false })
      .then(({ data }) => setFilas(data || []));
  }, [empresaId, mes]);
  const total = (filas || []).reduce((s, f) => s + (+f.horas || 0), 0);
  return (
    <div className="space-y-3">
      <Campo etiqueta="Mes">
        <Input type="month" value={mes} max={mesActual()} onChange={(e) => e.target.value && setMes(e.target.value)} />
      </Campo>
      <p className="rounded-2xl bg-olivo-50 p-3 font-bold text-olivo-900">
        {filas?.length || 0} días · {num(total, 1)} horas en {nombreMes(mes)}
      </p>
      {(filas || []).map((f) => (
        <Tarjeta key={f.fecha} className="!p-3">
          <p className="font-extrabold capitalize text-olivo-900">{diaSemana(f.fecha)}</p>
          <p className="text-sm text-stone-600">
            {hhmm(f.entrada)}–{hhmm(f.salida)}
            {f.pausa_min ? ` · descanso ${f.pausa_min} min` : ""} · <b>{num(f.horas, 2)} h</b>
          </p>
          {(f.labor || f.parcelas) && <p className="text-sm text-stone-500">{[f.labor, f.parcelas].filter(Boolean).join(" · ")}</p>}
        </Tarjeta>
      ))}
      <p className="text-xs text-stone-500">Este es tu registro de jornada. Si ves algún error, díselo al encargado para que lo corrija.</p>
    </div>
  );
}
