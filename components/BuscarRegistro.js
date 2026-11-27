"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Boton, Input } from "./ui";

/** Buscador en el Registro de Productos Fitosanitarios del MAPA. */
export default function BuscarRegistro({ onElegir, codigos }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);
  const [buscando, setBuscando] = useState(false);
  async function buscar() {
    if (q.trim().length < 2) return;
    setBuscando(true);
    const { data } = await supabase.rpc("fito_buscar", { p_texto: q.trim(), p_codigo_cultivo: codigos[0] || null });
    setRes(data || []);
    setBuscando(false);
  }
  return (
    <div className="rounded-2xl border-2 border-olivo-100 bg-white p-3">
      <p className="mb-2 text-sm font-bold text-olivo-800">Buscar en el Registro de Fitosanitarios del MAPA</p>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && buscar()} placeholder="Nombre, nº de registro o materia activa" />
        <Boton onClick={buscar} disabled={buscando}>
          {buscando ? "…" : "Buscar"}
        </Boton>
      </div>
      {res && res.length === 0 && <p className="mt-2 text-sm text-stone-500">Nada encontrado.</p>}
      {res?.length > 0 && (
        <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
          {res.map((r) => (
            <button key={r.registro + r.producto} type="button" onClick={() => onElegir(r)} className="block w-full rounded-xl bg-stone-50 p-2 text-left text-sm active:bg-olivo-50">
              <b>{r.producto}</b> <span className="text-stone-500">· nº {r.registro}</span>
              <span className="block text-xs text-stone-600">{r.formulado}</span>
              <span className={`text-xs font-semibold ${r.estado === "Vigente" ? "text-olivo-700" : "text-red-700"}`}>{r.estado}</span>
              {r.en_cultivo === true && <span className="ml-2 text-xs font-semibold text-olivo-700">· autorizado en tu cultivo</span>}
              {r.en_cultivo === false && <span className="ml-2 text-xs text-stone-500">· no autorizado en tu cultivo principal</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

