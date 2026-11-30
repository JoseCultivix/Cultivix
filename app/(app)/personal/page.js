"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useApp } from "@/components/AppProvider";
import { Hoja, Pagina } from "@/components/ui";
import PasarLista from "@/components/personal/PasarLista";
import { Cuadrillas, FichaTrabajador, ListaTrabajadores, nombreT } from "@/components/personal/Equipo";
import ResumenPersonal, { MisJornadas } from "@/components/personal/Resumen";

const PESTANAS = [
  ["lista", "✅ Lista"],
  ["trabajadores", "👤 Personas"],
  ["cuadrillas", "👥 Cuadrillas"],
  ["resumen", "📊 Resumen"],
];

export default function Personal() {
  const { empresaId, esGestor, notificar, recargar } = useApp();
  const [tab, setTab] = useState("lista");
  const [fechaLista, setFechaLista] = useState(null);
  const [trabajadores, setTrabajadores] = useState([]);
  const [cuadrillas, setCuadrillas] = useState([]);
  const [ficha, setFicha] = useState(null); // {item?}

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (PESTANAS.some(([v]) => v === q.get("tab"))) setTab(q.get("tab"));
    if (q.get("fecha")) setFechaLista(q.get("fecha"));
  }, []);

  async function cargar() {
    const [t, c] = await Promise.all([
      supabase.from("trabajadores").select("*, trabajador_periodos(*)").eq("empresa_id", empresaId).order("nombre"),
      supabase.from("cuadrillas").select("*, cuadrilla_miembros(trabajador_id)").eq("empresa_id", empresaId).order("nombre"),
    ]);
    setTrabajadores(t.data || []);
    setCuadrillas((c.data || []).map((x) => ({ ...x, miembros: (x.cuadrilla_miembros || []).map((m) => m.trabajador_id) })));
  }
  useEffect(() => {
    if (empresaId && esGestor) cargar();
  }, [empresaId, esGestor]); // eslint-disable-line

  async function hecho(m) {
    setFicha(null);
    await cargar();
    recargar?.();
    if (m) notificar(m);
  }

  if (!esGestor)
    return (
      <Pagina titulo="Mis jornadas" subtitulo="Tu registro de jornada" volver="/mas">
        <MisJornadas />
      </Pagina>
    );

  return (
    <Pagina titulo="Personal" subtitulo="Jornadas, trabajadores y cuadrillas" volver="/mas">
      <div className="mb-4 grid grid-cols-4 gap-1 rounded-2xl bg-stone-200/70 p-1 text-[13px] font-bold">
        {PESTANAS.map(([v, t]) => (
          <button key={v} type="button" onClick={() => setTab(v)} className={`rounded-xl px-1 py-2 ${tab === v ? "bg-white text-olivo-900 shadow-sm" : "text-stone-600"}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === "lista" && <PasarLista key={fechaLista || "hoy"} trabajadores={trabajadores} cuadrillas={cuadrillas} fechaInicial={fechaLista} />}
      {tab === "trabajadores" && <ListaTrabajadores trabajadores={trabajadores} onAbrir={(t) => setFicha({ item: t })} onNuevo={() => setFicha({})} />}
      {tab === "cuadrillas" && <Cuadrillas cuadrillas={cuadrillas} trabajadores={trabajadores} onCambio={hecho} />}
      {tab === "resumen" && (
        <ResumenPersonal
          onAbrirDia={(f) => {
            setFechaLista(f);
            setTab("lista");
          }}
        />
      )}

      <Hoja abierta={!!ficha} onCerrar={() => setFicha(null)} titulo={ficha?.item ? nombreT(ficha.item) : "Nuevo trabajador"}>
        {ficha && <FichaTrabajador key={ficha.item?.id || "nuevo"} item={ficha.item} onHecho={hecho} />}
      </Hoja>
    </Pagina>
  );
}
