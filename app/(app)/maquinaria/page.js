"use client";
import { eliminarRegistro } from "@/lib/eliminar";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Boton, Campo, Etiqueta, Hoja, Input, Pagina, Select, Seccion, Tarjeta, Vacio, BotonEliminar } from "@/components/ui";
import { euros, fechaCorta } from "@/lib/formato";
import { HistorialEquipo } from "@/components/Mantenimiento";
import VerDocumento from "@/components/VerDocumento";

const TIPOS_DOC = [
  ["itv", "ITV"],
  ["seguro", "Seguro"],
  ["roma", "ROMA"],
  ["permiso_circulacion", "Permiso de circulación"],
  ["ficha_tecnica", "Ficha técnica"],
  ["otro", "Otro"],
];

function estadoDoc(f) {
  if (!f) return null;
  const d = Math.round((new Date(f) - new Date()) / 86400000);
  if (d < 0) return ["Caducado", "rojo"];
  if (d <= 30) return [`Vence en ${d} días`, "ambar"];
  return [`Hasta ${fechaCorta(f)}`, "olivo"];
}

export default function Maquinaria() {
  const { empresaId, maquinaria, aperos, esGestor, recargar, notificar } = useApp();
  const [docs, setDocs] = useState([]);
  const [averias, setAverias] = useState([]);
  const [hoja, setHoja] = useState(null); // {tipo:'maquina'|'apero'|'doc'|'historial'|'iteaf', item?}
  const [iteaf, setIteaf] = useState([]);

  async function cargar() {
    const [d, it, a] = await Promise.all([
      supabase.from("maquinaria_documentos").select("*").eq("empresa_id", empresaId).order("fecha_caducidad"),
      supabase.from("v_iteaf_equipos").select("*").eq("empresa_id", empresaId),
      supabase.from("mantenimientos").select("id, maquinaria_id, apero_id, descripcion, fecha").eq("empresa_id", empresaId).eq("estado", "pendiente").order("fecha", { ascending: false }),
    ]);
    setDocs(d.data || []);
    setAverias(a.data || []);
    setIteaf(it.data || []);
  }
  useEffect(() => {
    cargar();
  }, [empresaId]); // eslint-disable-line

  // Desde un aviso de Inicio: /maquinaria?iteaf=<id> abre la ITEAF de ese equipo
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("iteaf");
    if (!id) return;
    const m = maquinaria.find((x) => x.id === id);
    const a = aperos.find((x) => x.id === id);
    if (m || a) {
      setHoja({ tipo: "iteaf", item: m || a, de: m ? "maquina" : "apero" });
      window.history.replaceState(window.history.state, "", "/maquinaria");
    }
  }, [maquinaria.length, aperos.length]); // eslint-disable-line

  async function hecho(m) {
    setHoja(null);
    await Promise.all([cargar(), recargar()]);
    notificar(m);
  }

  const Equipo = ({ item, tipo }) => {
    const mis = docs.filter((d) => (tipo === "maquina" ? d.maquinaria_id : d.apero_id) === item.id && d.tipo_documento !== "inspeccion_equipo_fito");
    const it = iteaf.find((x) => (tipo === "maquina" ? x.maquinaria_id : x.apero_id) === item.id);
    const av = averias.filter((a) => (tipo === "maquina" ? a.maquinaria_id : a.apero_id) === item.id);
    return (
      <Tarjeta className="!p-3">
        <button type="button" className="w-full text-left" onClick={() => esGestor && setHoja({ tipo, item })}>
          <div className="flex items-start justify-between">
            <p className="text-lg font-extrabold text-olivo-900">{item.nombre}</p>
            {esGestor && (item.coste_hora > 0 || item.tarifa_terceros_hora > 0) && (
              <span className="text-right text-xs text-stone-500">
                {item.coste_hora > 0 && <span className="block">Amort. {euros(item.coste_hora)}/h</span>}
                {item.tarifa_terceros_hora > 0 && <span className="block">Tarifa {euros(item.tarifa_terceros_hora)}/h</span>}
              </span>
            )}
          </div>
          <p className="text-sm text-stone-500">{[item.marca, item.modelo, item.matricula].filter(Boolean).join(" · ") || item.tipo}</p>
        </button>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {it && (
            <button type="button" onClick={() => setHoja({ tipo: "iteaf", item, de: tipo })}>
              <Etiqueta color={ESTADO_ITEAF[it.estado][1]}>🔍 ITEAF · {ESTADO_ITEAF[it.estado][0](it)}</Etiqueta>
            </button>
          )}
          {mis.map((d) => {
            const e = estadoDoc(d.fecha_caducidad);
            return (
              <button key={d.id} type="button" disabled={!esGestor} onClick={() => setHoja({ tipo: "doc", item, de: tipo, registro: d })}>
                <Etiqueta color={e?.[1] || "gris"}>
                  {TIPOS_DOC.find((t) => t[0] === d.tipo_documento)?.[1]} {e ? `· ${e[0]}` : ""} {esGestor ? "✏️" : ""}
                </Etiqueta>
              </button>
            );
          })}
          {av.map((a) => (
            <button key={a.id} type="button" onClick={() => setHoja({ tipo: "historial", item, de: tipo })}>
              <Etiqueta color="rojo">🔴 {a.descripcion}</Etiqueta>
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-3 text-sm font-bold text-olivo-700">
          {esGestor && (
            <button type="button" onClick={() => setHoja({ tipo: "doc", item, de: tipo })}>
              + Documento
            </button>
          )}
          <button type="button" onClick={() => setHoja({ tipo: "historial", item, de: tipo })}>
            🛠️ {esGestor ? "Mantenimiento e historial" : "Avisar de una avería"}
          </button>
        </div>
      </Tarjeta>
    );
  };

  return (
    <Pagina titulo="Maquinaria y aperos" volver="/mas" accion={esGestor && <Boton onClick={() => setHoja({ tipo: "maquina" })}>+ Máquina</Boton>}>
      {maquinaria.length + aperos.length === 0 && <Vacio icono="🚜" titulo="Sin maquinaria" texto="Añade tu tractor y aperos para que Cultivix los proponga y calcule costes." />}
      {maquinaria.length > 0 && (
        <div className="space-y-2">
          {maquinaria.map((m) => (
            <Equipo key={m.id} item={m} tipo="maquina" />
          ))}
        </div>
      )}
      <Seccion titulo="Aperos" accion={esGestor && <button type="button" className="text-sm font-bold text-olivo-700" onClick={() => setHoja({ tipo: "apero" })}>+ Apero</button>}>
        <div className="space-y-2">
          {aperos.map((a) => (
            <Equipo key={a.id} item={a} tipo="apero" />
          ))}
        </div>
      </Seccion>

      <Hoja abierta={!!hoja} onCerrar={() => setHoja(null)} titulo={hoja?.tipo === "historial" ? `🛠️ ${hoja.item.nombre}` : hoja?.tipo === "iteaf" ? `🔍 ITEAF · ${hoja.item.nombre}` : { maquina: "Máquina", apero: "Apero", doc: "Documento" }[hoja?.tipo]}>
        {hoja?.tipo === "maquina" || hoja?.tipo === "apero" ? (
          <FormEquipo tipo={hoja.tipo} item={hoja.item} empresaId={empresaId} onHecho={hecho} />
        ) : hoja?.tipo === "doc" ? (
          <FormDoc hoja={hoja} empresaId={empresaId} onHecho={hecho} />
        ) : hoja?.tipo === "iteaf" ? (
          <InspeccionesIteaf key={hoja.item.id} equipo={hoja.item} de={hoja.de} docs={docs} estado={iteaf.find((x) => (hoja.de === "maquina" ? x.maquinaria_id : x.apero_id) === hoja.item.id)} empresaId={empresaId} onCambio={async (m) => { await cargar(); notificar(m); }} />
        ) : hoja?.tipo === "historial" ? (
          <HistorialEquipo key={hoja.item.id} equipo={hoja.item} de={hoja.de} onCambio={cargar} />
        ) : null}
      </Hoja>
    </Pagina>
  );
}

function FormEquipo({ tipo, item, empresaId, onHecho }) {
  const [f, setF] = useState(item || { nombre: "", tipo: "", marca: "", modelo: "", matricula: "", numero_roma: "", coste_hora: "", requiere_iteaf: false, tarifa_terceros_hora: "", valor_compra: "", valor_residual: "", vida_util_anios: "", horas_anio: "" });
  const num0 = (x) => (x === "" || x == null ? null : Number(String(x).replace(",", ".")));
  // Amortización por hora = (valor de compra − valor residual) / (años de vida útil × horas de uso al año)
  const amortCalc = num0(f.valor_compra) && num0(f.vida_util_anios) && num0(f.horas_anio) ? Math.max(0, (num0(f.valor_compra) - (num0(f.valor_residual) || 0)) / (num0(f.vida_util_anios) * num0(f.horas_anio))) : null;
  const tabla = tipo === "maquina" ? "maquinaria" : "aperos";
  async function guardar() {
    const datos = { empresa_id: empresaId, nombre: f.nombre, tipo: f.tipo || null, marca: f.marca || null, modelo: f.modelo || null, coste_hora: amortCalc != null ? Math.round(amortCalc * 100) / 100 : num0(f.coste_hora) || 0, numero_roma: f.numero_roma || null, requiere_iteaf: !!f.requiere_iteaf,
      tarifa_terceros_hora: num0(f.tarifa_terceros_hora), valor_compra: num0(f.valor_compra), valor_residual: num0(f.valor_residual), vida_util_anios: num0(f.vida_util_anios), horas_anio: num0(f.horas_anio) };
    if (tipo === "maquina") Object.assign(datos, { matricula: f.matricula || null });
    const { error } = item ? await supabase.from(tabla).update(datos).eq("id", item.id) : await supabase.from(tabla).insert(datos);
    if (error) return alert(error.message);
    onHecho("Guardado ✓");
  }
  async function baja() {
    if (!confirm("¿Dar de baja? El histórico se conserva.")) return;
    await supabase.from(tabla).update(tipo === "maquina" ? { activa: false } : { activo: false }).eq("id", item.id);
    onHecho("Dado de baja");
  }
  const c = (k) => ({ value: f[k] ?? "", onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  return (
    <div className="space-y-3">
      <Campo etiqueta="Nombre">
        <Input {...c("nombre")} placeholder={tipo === "maquina" ? "Tractor principal" : "Cultivador"} />
      </Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Marca">
          <Input {...c("marca")} />
        </Campo>
        <Campo etiqueta="Modelo">
          <Input {...c("modelo")} />
        </Campo>
        {tipo === "maquina" && (
          <Campo etiqueta="Matrícula">
            <Input {...c("matricula")} />
          </Campo>
        )}
        <Campo etiqueta="Nº ROMA" className={tipo === "maquina" ? "" : "col-span-2"}>
          <Input {...c("numero_roma")} />
        </Campo>
        <label className="col-span-2 flex items-start gap-3 rounded-2xl border-2 border-stone-200 bg-white p-3">
          <input type="checkbox" className="mt-1 h-5 w-5 accent-olivo-700" checked={!!f.requiere_iteaf} onChange={(e) => setF({ ...f, requiere_iteaf: e.target.checked })} />
          <span>
            <b>Equipo de tratamientos fitosanitarios</b>
            <span className="block text-sm text-stone-600">Atomizador, pulverizador, cuba… Está obligado a pasar la inspección ITEAF y la app te avisará de cuándo toca.</span>
          </span>
        </label>
        <div className="col-span-2 space-y-2 rounded-2xl bg-olivo-50 p-3">
          <p className="text-sm font-bold text-olivo-900">Amortización (lo que cuenta en tus costes)</p>
          <p className="text-xs text-olivo-900">Solo el desgaste de la máquina. El gasoil, las reparaciones y el seguro se suman desde Compras, y el tractorista desde Personal: si los pusieras aquí, se contarían dos veces.</p>
          <div className="grid grid-cols-2 gap-2">
            <Campo etiqueta="Valor de compra (€)">
              <Input inputMode="decimal" {...c("valor_compra")} />
            </Campo>
            <Campo etiqueta="Valor al venderla (€)" ayuda="Opcional">
              <Input inputMode="decimal" {...c("valor_residual")} />
            </Campo>
            <Campo etiqueta="Años de vida útil">
              <Input inputMode="decimal" {...c("vida_util_anios")} placeholder="10–15" />
            </Campo>
            <Campo etiqueta="Horas de uso al año">
              <Input inputMode="decimal" {...c("horas_anio")} />
            </Campo>
          </div>
          {amortCalc != null ? (
            <p className="text-[15px] font-bold text-olivo-900">Amortización: {euros(amortCalc)}/hora</p>
          ) : (
            <Campo etiqueta="…o pon directamente la amortización por hora (€)" ayuda="Si ya está amortizada, déjalo en 0">
              <Input inputMode="decimal" {...c("coste_hora")} />
            </Campo>
          )}
        </div>
        <div className="col-span-2 space-y-2 rounded-2xl bg-stone-100 p-3">
          <Campo etiqueta="Tarifa a terceros (€/hora)" ayuda="Lo que cobrarías por este trabajo, o te cobraría una empresa. No se suma a tus costes: sirve para comparar en Economía.">
            <Input inputMode="decimal" {...c("tarifa_terceros_hora")} />
          </Campo>
        </div>
      </div>
      <Boton grande className="w-full" disabled={!f.nombre} onClick={guardar}>
        Guardar
      </Boton>
      {item && (
        <>
          <Boton variante="secundario" className="w-full" onClick={baja}>
            Dar de baja (conserva su histórico)
          </Boton>
          <BotonEliminar
            texto={tipo === "maquina" ? "🗑️ Eliminar máquina" : "🗑️ Eliminar apero"}
            pregunta="¿Eliminar este equipo? Se borran también sus documentos y su historial de mantenimiento. No se puede deshacer."
            onEliminar={() => eliminarRegistro(tabla, item.id)}
            onBaja={() => supabase.from(tabla).update(tipo === "maquina" ? { activa: false } : { activo: false }).eq("id", item.id)}
            textoHecho="Equipo eliminado"
            onHecho={onHecho}
          />
        </>
      )}
    </div>
  );
}

function FormDoc({ hoja, empresaId, onHecho }) {
  const r = hoja.registro;
  const [tipo, setTipo] = useState(r?.tipo_documento || "itv");
  const [cad, setCad] = useState(r?.fecha_caducidad || "");
  const [archivo, setArchivo] = useState(null);
  async function guardar() {
    let ruta = r?.archivo_path || null;
    if (archivo) {
      ruta = `${empresaId}/maquinaria/${crypto.randomUUID()}-${archivo.name.replace(/[^\w.-]/g, "_")}`;
      const up = await supabase.storage.from("documentos").upload(ruta, archivo);
      if (up.error) return alert(up.error.message);
    }
    const datos = { tipo_documento: tipo, fecha_caducidad: cad || null, archivo_path: ruta };
    const { error } = r
      ? await supabase.from("maquinaria_documentos").update(datos).eq("id", r.id)
      : await supabase.from("maquinaria_documentos").insert({ ...datos, empresa_id: empresaId, [hoja.de === "maquina" ? "maquinaria_id" : "apero_id"]: hoja.item.id });
    if (error) return alert(error.message);
    onHecho(r ? "Documento actualizado ✓" : "Documento guardado. Te avisaré antes de que venza ✓");
  }
  return (
    <div className="space-y-3">
      <p className="font-bold">{hoja.item.nombre}</p>
      <Campo etiqueta="Tipo">
        <Select vacio={null} opciones={TIPOS_DOC.map(([v, l]) => ({ value: v, label: l }))} value={tipo} onChange={(e) => setTipo(e.target.value)} />
      </Campo>
      <Campo etiqueta="Fecha de caducidad" ayuda="Aparecerá un aviso en Inicio 30 días antes.">
        <Input type="date" value={cad} onChange={(e) => setCad(e.target.value)} />
      </Campo>
      <Campo etiqueta={r?.archivo_path ? "Cambiar la foto o el PDF (opcional)" : "Foto o PDF (opcional)"}>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setArchivo(e.target.files?.[0])} />
      </Campo>
      <Boton grande className="w-full" onClick={guardar}>
        Guardar
      </Boton>
      {r && (
        <BotonEliminar
          texto="🗑️ Eliminar documento"
          onEliminar={async () => {
            await eliminarRegistro("maquinaria_documentos", r.id);
            if (r.archivo_path) await supabase.storage.from("documentos").remove([r.archivo_path]);
          }}
          textoHecho="Documento eliminado"
          onHecho={onHecho}
        />
      )}
    </div>
  );
}


const fechaLargaIteaf = (f) => (f ? new Date(f + "T12:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) : "");
const ESTADO_ITEAF = {
  vigente: [(i) => `Hasta ${fechaLargaIteaf(i.valida_hasta)}`, "olivo"],
  por_caducar: [(i) => `Vence el ${fechaLargaIteaf(i.valida_hasta)}`, "ambar"],
  caducada: [() => "Caducada", "rojo"],
  desfavorable: [() => "Desfavorable", "rojo"],
  sin_registrar: [() => "Sin registrar", "ambar"],
};

const masAnios = (f, n) => {
  if (!f) return "";
  const d = new Date(f + "T12:00:00");
  d.setFullYear(d.getFullYear() + n);
  return d.toISOString().slice(0, 10);
};

function InspeccionesIteaf({ equipo, de, docs, estado, empresaId, onCambio }) {
  const { esGestor } = useApp();
  const col = de === "maquina" ? "maquinaria_id" : "apero_id";
  const lista = docs.filter((d) => d[col] === equipo.id && d.tipo_documento === "inspeccion_equipo_fito").sort((a, b) => (b.fecha_emision || "").localeCompare(a.fecha_emision || ""));
  const [form, setForm] = useState(null); // registro o {}
  if (form) return <FormIteaf registro={form.id ? form : null} equipo={equipo} col={col} empresaId={empresaId} onCancelar={() => setForm(null)} onHecho={async (m) => { setForm(null); await onCambio(m); }} />;
  const e = estado && ESTADO_ITEAF[estado.estado];
  return (
    <div className="space-y-4">
      {estado && (
        <div className={`rounded-2xl p-4 ${e[1] === "olivo" ? "bg-olivo-50 text-olivo-900" : e[1] === "rojo" ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`}>
          <p className="text-lg font-extrabold">{estado.estado === "vigente" ? "✅ Inspección en vigor" : estado.estado === "por_caducar" ? "🟠 Vence pronto" : estado.estado === "sin_registrar" ? "📝 Sin inspección registrada" : estado.estado === "desfavorable" ? "🔴 Última inspección desfavorable" : "🔴 Inspección caducada"}</p>
          {estado.valida_hasta && <p className="text-[15px]">{estado.estado === "caducada" ? "Caducó el" : "Válida hasta el"} {fechaLargaIteaf(estado.valida_hasta)}</p>}
        </div>
      )}
      <p className="text-sm text-stone-600">Los equipos de aplicación de fitosanitarios tienen que pasar la inspección (ITEAF) en una estación autorizada; en general, cada 3 años. Guarda aquí cada inspección con su certificado.</p>
      {esGestor && (
        <Boton className="w-full" onClick={() => setForm({})}>
          ➕ Registrar una inspección
        </Boton>
      )}
      <Seccion titulo="Historial de inspecciones">
        {!lista.length && <p className="text-stone-500">Todavía no hay inspecciones registradas.</p>}
        <div className="space-y-2">
          {lista.map((d) => (
            <Tarjeta key={d.id} className="!p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="font-extrabold text-olivo-900">
                  {d.resultado === "desfavorable" ? "🔴 Desfavorable" : "✅ Favorable"} <span className="text-sm font-normal text-stone-500">{fechaLargaIteaf(d.fecha_emision)}</span>
                </p>
                {esGestor && (
                  <button type="button" className="text-sm font-bold text-olivo-700" onClick={() => setForm(d)}>
                    ✏️ Editar
                  </button>
                )}
              </div>
              <p className="text-sm text-stone-600">
                {[d.fecha_caducidad && `Válida hasta ${fechaLargaIteaf(d.fecha_caducidad)}`, d.entidad, d.numero && `Cert. ${d.numero}`].filter(Boolean).join(" · ")}
              </p>
              {d.observaciones && <p className="text-sm text-stone-600">{d.observaciones}</p>}
              {d.archivo_path && <VerDocumento ruta={d.archivo_path} texto="👁️ Ver certificado" className="mt-2 !min-h-9 text-sm" />}
            </Tarjeta>
          ))}
        </div>
      </Seccion>
    </div>
  );
}

function FormIteaf({ registro, equipo, col, empresaId, onHecho, onCancelar }) {
  const r = registro || {};
  const [f, setF] = useState({
    fecha_emision: r.fecha_emision || "",
    resultado: r.resultado || "favorable",
    fecha_caducidad: r.fecha_caducidad || "",
    entidad: r.entidad || "",
    numero: r.numero || "",
    observaciones: r.observaciones || "",
  });
  const [tocadaCad, setTocadaCad] = useState(!!r.fecha_caducidad);
  const [archivo, setArchivo] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  function cambiarFecha(v) {
    setF((x) => ({ ...x, fecha_emision: v, fecha_caducidad: tocadaCad ? x.fecha_caducidad : x.resultado === "favorable" ? masAnios(v, 3) : "" }));
  }
  async function guardar() {
    setGuardando(true);
    try {
      let ruta = r.archivo_path || null;
      if (archivo) {
        ruta = `${empresaId}/maquinaria/${crypto.randomUUID()}-${archivo.name.replace(/[^\w.-]/g, "_")}`;
        const up = await supabase.storage.from("documentos").upload(ruta, archivo);
        if (up.error) throw up.error;
      }
      const datos = {
        tipo_documento: "inspeccion_equipo_fito",
        nombre_documento: "ITEAF",
        fecha_emision: f.fecha_emision,
        fecha_caducidad: f.resultado === "favorable" ? f.fecha_caducidad || null : null,
        resultado: f.resultado,
        entidad: f.entidad.trim() || null,
        numero: f.numero.trim() || null,
        observaciones: f.observaciones.trim() || null,
        archivo_path: ruta,
        dias_aviso: 60,
      };
      const { error } = registro ? await supabase.from("maquinaria_documentos").update(datos).eq("id", r.id) : await supabase.from("maquinaria_documentos").insert({ ...datos, empresa_id: empresaId, [col]: equipo.id });
      if (error) throw error;
      onHecho(registro ? "Inspección actualizada ✓" : "Inspección registrada ✓");
    } catch (e) {
      alert(e.message);
    } finally {
      setGuardando(false);
    }
  }
  return (
    <div className="space-y-3">
      <p className="font-bold">{registro ? "Editar inspección" : "Nueva inspección"} · {equipo.nombre}</p>
      <Campo etiqueta="Fecha de la inspección">
        <Input type="date" value={f.fecha_emision} onChange={(e) => cambiarFecha(e.target.value)} />
      </Campo>
      <Campo etiqueta="Resultado">
        <div className="grid grid-cols-2 gap-2">
          {[
            ["favorable", "✅ Favorable"],
            ["desfavorable", "🔴 Desfavorable"],
          ].map(([v, t]) => (
            <button key={v} type="button" onClick={() => setF((x) => ({ ...x, resultado: v, fecha_caducidad: v === "favorable" && !tocadaCad ? masAnios(x.fecha_emision, 3) : x.fecha_caducidad }))} className={`rounded-2xl border-2 py-3 font-bold ${f.resultado === v ? "border-olivo-700 bg-olivo-50" : "border-stone-200 bg-white"}`}>
              {t}
            </button>
          ))}
        </div>
      </Campo>
      {f.resultado === "favorable" ? (
        <Campo etiqueta="Válida hasta (próxima inspección)" ayuda="Se rellena sola a 3 años; cámbiala si el certificado dice otra fecha. Te avisaré 2 meses antes.">
          <Input
            type="date"
            value={f.fecha_caducidad}
            onChange={(e) => {
              setTocadaCad(true);
              set("fecha_caducidad", e.target.value);
            }}
          />
        </Campo>
      ) : (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-900">Con resultado desfavorable el equipo no debe usarse para tratar hasta reparar los defectos y pasar la reinspección. Cuando la pases, registra una inspección nueva.</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Estación ITEAF">
          <Input value={f.entidad} onChange={(e) => set("entidad", e.target.value)} />
        </Campo>
        <Campo etiqueta="Nº de certificado">
          <Input value={f.numero} onChange={(e) => set("numero", e.target.value)} />
        </Campo>
      </div>
      <Campo etiqueta="Observaciones (defectos, reparaciones…)">
        <Input value={f.observaciones} onChange={(e) => set("observaciones", e.target.value)} />
      </Campo>
      <Campo etiqueta={r.archivo_path ? "Cambiar la foto o el PDF del certificado" : "Foto o PDF del certificado"}>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setArchivo(e.target.files?.[0])} />
      </Campo>
      <Boton grande className="w-full" disabled={!f.fecha_emision || guardando} onClick={guardar}>
        {guardando ? "Guardando…" : "Guardar inspección"}
      </Boton>
      <Boton variante="secundario" className="w-full" onClick={onCancelar}>
        Volver
      </Boton>
      {registro && (
        <BotonEliminar
          texto="🗑️ Eliminar esta inspección"
          onEliminar={async () => {
            await eliminarRegistro("maquinaria_documentos", r.id);
            if (r.archivo_path) await supabase.storage.from("documentos").remove([r.archivo_path]);
          }}
          textoHecho="Inspección eliminada"
          onHecho={onHecho}
        />
      )}
    </div>
  );
}
