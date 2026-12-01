import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

/**
 * MAPA DE CALOR — beacon PÚBLICO (27-nov-2026). Un resumen por visita y página (upsert).
 * Anónimo: no recibe datos del cliente.
 * Siempre responde 200 para no ensuciar la consola del cliente.
 */

const PAGINAS = new Set(['landing', 'pedido', 'gracias']);
const golpes = new Map<string, { n: number; desde: number }>();

function limitar(ip: string): boolean {
  const ahora = Date.now();
  const g = golpes.get(ip);
  if (!g || ahora - g.desde > 60_000) { golpes.set(ip, { n: 1, desde: ahora }); return true; }
  g.n += 1;
  if (golpes.size > 5000) golpes.clear();
  return g.n <= 30;
}

const txt = (v: unknown, max: number) => (v == null ? null : String(v).slice(0, max));
function json(v: unknown, max: number, vacio: unknown) {
  if (v == null || typeof v !== 'object') return vacio;
  try { return JSON.stringify(v).length <= max ? v : vacio; } catch { return vacio; }
}
function lista(v: unknown, maxItems: number) {
  return Array.isArray(v) ? v.slice(0, maxItems).map(x => String(x).slice(0, 60)) : [];
}

export async function POST(req: NextRequest) {
  const ok = NextResponse.json({ ok: true }, { status: 200 });
  let b: any;
  try { b = JSON.parse(await req.text()); } catch { return ok; }

  const slug = String(b?.slug ?? '').trim().toLowerCase().slice(0, 120);
  const pagina = String(b?.pagina ?? '');
  const visita = String(b?.visita ?? '');
  if (!slug || !PAGINAS.has(pagina) || !/^[a-z0-9]{8,40}$/.test(visita)) return ok;

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'x';
  if (!limitar(ip)) return ok;

  try {
    const sb = createServerSupabaseClient();
    // Deriva el tenant dueno del embudo desde el slug (nunca se confia en el cliente).
    let tenant_id: string | null = null;
    try { const { data: f } = await sb.from('funnels').select('tenant_id').eq('slug', slug).maybeSingle(); tenant_id = (f as any)?.tenant_id ?? null; } catch { /* */ }
    await sb.from('funnel_mapa_visitas').upsert({
      visita, pagina, slug, tenant_id,
      fuente: txt(b.fuente, 20),
      dispositivo: txt(b.dispositivo, 20),
      scroll_max: Math.max(0, Math.min(100, Math.round(Number(b.scroll_max) || 0))),
      segundos: Math.max(0, Math.min(86_400, Math.round(Number(b.segundos) || 0))),
      bloques: json(b.bloques, 12_000, {}),
      toques: json(b.toques, 8_000, {}),
      campos: json(b.campos, 4_000, {}),
      elecciones: json(b.elecciones, 6_000, {}),
      hitos: lista(b.hitos, 60),
      errores: lista(b.errores, 30),
      ultimo_campo: txt(b.ultimo_campo, 40),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'visita,pagina' });
  } catch { /* nunca romper la página del cliente */ }
  return ok;
}
