/**
 * MAPA DE CALOR — lado del navegador (27-nov-2026).
 * `mcEvento` NO hace nada si la página no tiene el rastreador encendido (window.__mc vacío):
 * así los formularios pueden llamarlo siempre sin cambiar su comportamiento.
 */

export type EstadoMC = {
  slug: string;
  pagina: string;
  visita: string;
  fuente: string;
  dispositivo: string;
  scroll_max: number;
  ms: number;                 // tiempo visible acumulado
  bloques: Record<string, { t: string; v: number; k: number }>;
  toques: Record<string, number>;
  campos: Record<string, { f: number; l: number; s: number }>;
  elecciones: Record<string, string[]>;
  hitos: string[];
  errores: string[];
  ultimo_campo: string | null;
  enviar?: (urgente?: boolean) => void;
};

declare global { interface Window { __mc?: EstadoMC } }

function hito(mc: EstadoMC, h: string) { if (!mc.hitos.includes(h)) mc.hitos.push(h); }
function elegir(mc: EstadoMC, cat: string, valor: string) {
  const v = String(valor || '').trim().toUpperCase().slice(0, 60);
  if (!v) return;
  const l = (mc.elecciones[cat] ||= []);
  if (l[l.length - 1] !== v) l.push(v);
  if (l.length > 15) l.splice(0, l.length - 15);
}

/** Categoría de un selector del formulario por su etiqueta («Color», «Talla», «Género»…). */
export function categoriaSelector(etiqueta: string): string {
  const e = String(etiqueta || '').toLowerCase();
  if (/color/.test(e)) return 'color';
  if (/talla/.test(e) || !e.trim()) return 'talla';
  if (/g[eé]nero|dama|caballero|hombre|mujer/.test(e)) return 'genero';
  if (/modelo|dise[nñ]o|escuder|equipo|marca/.test(e)) return 'modelo';
  return 'otro';
}

export function mcEvento(tipo: string, valor?: string | string[]) {
  if (typeof window === 'undefined') return;
  const mc = window.__mc;
  if (!mc) return;
  try {
    switch (tipo) {
      case 'opcion': elegir(mc, 'opcion', String(valor ?? '')); hito(mc, 'eligio_opcion'); break;
      case 'color': case 'talla': case 'genero': case 'modelo': case 'otro':
        elegir(mc, tipo, String(valor ?? '')); hito(mc, `eligio_${tipo}`); break;
      case 'pack': elegir(mc, 'pack', String(valor ?? '')); hito(mc, 'armo_pack'); break;
      case 'lleno': {
        const c = String(valor ?? '');
        if (!c) break;
        const r = (mc.campos[c] ||= { f: 0, l: 0, s: 0 });
        r.l = 1;
        hito(mc, `lleno_${c}`);
        break;
      }
      case 'error': for (const e of (Array.isArray(valor) ? valor : [String(valor ?? '')])) if (e && !mc.errores.includes(e)) mc.errores.push(e); break;
      case 'completar': hito(mc, 'toco_completar'); break;
      case 'pedido_creado': hito(mc, 'pedido_creado'); mc.enviar?.(true); break;
      default: hito(mc, tipo);
    }
  } catch { /* nunca romper el formulario */ }
}
