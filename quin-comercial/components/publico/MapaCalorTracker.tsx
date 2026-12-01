'use client';

import { useEffect } from 'react';
import type { EstadoMC } from '@/lib/mapa-calor-cliente';

/**
 * MAPA DE CALOR (27-nov-2026). Solo se pinta si el embudo tiene la medición encendida
 * (lo decide el servidor). No dibuja nada ni cambia la página: escucha en silencio
 * scroll, bloques vistos, toques y campos, y manda UN resumen por página
 * al ocultarse/salir (y cada minuto si hubo cambios). Anónimo: nunca manda lo que escribe el cliente.
 */

const URL_ENVIO = '/api/funnels/mapa-visita';

function idVisita(slug: string): string {
  const k = `mcv:${slug}`;
  try {
    const v = sessionStorage.getItem(k);
    if (v) return v;
    const n = (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)).slice(0, 24);
    sessionStorage.setItem(k, n);
    return n;
  } catch {
    return (Date.now().toString(36) + Math.random().toString(36).slice(2, 12)).slice(0, 24);
  }
}

function fuenteDe(slug: string): string {
  const k = `mcf:${slug}`;
  try { const v = sessionStorage.getItem(k); if (v) return v; } catch { /* */ }
  const q = new URLSearchParams(window.location.search);
  const src = (q.get('utm_source') || '').toLowerCase();
  const ref = (document.referrer || '').toLowerCase();
  let f = 'directo';
  if (q.get('fbclid') || /facebook|^fb|instagram|^ig|meta/.test(src) || /facebook|instagram/.test(ref)) f = 'meta';
  else if (q.get('ttclid') || /tiktok/.test(src) || /tiktok/.test(ref)) f = 'tiktok';
  else if (/quinshop|quinsgram|mi-pagina/.test(src)) f = 'tienda';
  else if (src || (ref && !ref.includes(window.location.host))) f = 'otro';
  try { sessionStorage.setItem(k, f); } catch { /* */ }
  return f;
}

function texto(el: Element): string {
  return String((el as HTMLElement).innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '')
    .replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 40);
}

export default function MapaCalorTracker({ slug, pagina }: { slug: string; pagina: 'landing' | 'pedido' | 'gracias' }) {
  useEffect(() => {
    if (!slug) return;
    const mc: EstadoMC = {
      slug: slug.toLowerCase(), pagina, visita: idVisita(slug.toLowerCase()), fuente: fuenteDe(slug.toLowerCase()),
      dispositivo: (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768) ? 'celular' : 'pc',
      scroll_max: 0, ms: 0, bloques: {}, toques: {}, campos: {}, elecciones: {}, hitos: [], errores: [], ultimo_campo: null,
    };
    if (pagina === 'pedido') mc.hitos.push('abrio_checkout');
    if (pagina === 'gracias') mc.hitos.push('pedido_creado');
    window.__mc = mc;

    // ── tiempo visible ──
    let desde = document.visibilityState === 'visible' ? Date.now() : 0;
    const cortarTiempo = () => { if (desde) { mc.ms += Date.now() - desde; desde = 0; } };

    // ── envío (un resumen; solo si cambió) ──
    let ultimo = '';
    const enviar = (urgente = false) => {
      try {
        cortarTiempo();
        if (document.visibilityState === 'visible') desde = Date.now();
        const cuerpo = JSON.stringify({
          slug: mc.slug, pagina: mc.pagina, visita: mc.visita, fuente: mc.fuente, dispositivo: mc.dispositivo,
          scroll_max: Math.round(mc.scroll_max), segundos: Math.round(mc.ms / 1000),
          bloques: mc.bloques, toques: mc.toques, campos: mc.campos, elecciones: mc.elecciones,
          hitos: mc.hitos, errores: mc.errores, ultimo_campo: mc.ultimo_campo,
        });
        const firma = cuerpo.replace(/"segundos":\d+,/, '');
        if (firma === ultimo && !urgente) return;
        ultimo = firma;
        const ok = typeof navigator.sendBeacon === 'function'
          && navigator.sendBeacon(URL_ENVIO, new Blob([cuerpo], { type: 'text/plain' }));
        if (!ok) fetch(URL_ENVIO, { method: 'POST', body: cuerpo, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
      } catch { /* silencioso */ }
    };
    mc.enviar = enviar;

    // ── scroll ──
    let pendienteScroll = false;
    const medirScroll = () => {
      pendienteScroll = false;
      const alto = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
      const pct = alto > 0 ? Math.min(100, ((window.scrollY + window.innerHeight) / alto) * 100) : 100;
      if (pct > mc.scroll_max) mc.scroll_max = pct;
    };
    const alScroll = () => { if (!pendienteScroll) { pendienteScroll = true; requestAnimationFrame(medirScroll); } };
    window.addEventListener('scroll', alScroll, { passive: true });
    setTimeout(medirScroll, 800);

    // ── bloques vistos (landing) ──
    let io: IntersectionObserver | null = null;
    const observar = () => {
      const els = Array.from(document.querySelectorAll('[data-mc-bloque]'));
      els.forEach(el => {
        const id = el.getAttribute('data-mc-id') || '';
        if (id && !mc.bloques[id]) mc.bloques[id] = { t: el.getAttribute('data-mc-bloque') || '', v: 0, k: 0 };
      });
      if (!('IntersectionObserver' in window)) return;
      io = new IntersectionObserver(ents => {
        for (const e of ents) {
          if (!e.isIntersecting) continue;
          const visto = e.intersectionRatio >= 0.35 || e.intersectionRect.height >= window.innerHeight * 0.4;
          if (!visto) continue;
          const el = e.target;
          const id = el.getAttribute('data-mc-id') || '';
          const b = mc.bloques[id];
          if (b) b.v = 1;
          if (el.getAttribute('data-mc-bloque') === 'checkout' || el.getAttribute('data-mc-bloque') === 'checkout_pro') {
            if (!mc.hitos.includes('vio_checkout')) mc.hitos.push('vio_checkout');
          }
          io?.unobserve(el);
        }
      }, { threshold: [0, 0.1, 0.2, 0.35] });
      els.forEach(el => io!.observe(el));
    };
    setTimeout(observar, 300);

    // ── toques ──
    const sumar = (k: string) => {
      if (!(k in mc.toques) && Object.keys(mc.toques).length >= 60) return;
      mc.toques[k] = (mc.toques[k] || 0) + 1;
    };
    const alTocar = (ev: Event) => {
      try {
        const t = ev.target as Element | null;
        if (!t || !(t instanceof Element)) return;
        const bloqueEl = t.closest('[data-mc-bloque]');
        const bTipo = bloqueEl?.getAttribute('data-mc-bloque') || (pagina === 'pedido' ? 'formulario' : 'pagina');
        const bId = bloqueEl?.getAttribute('data-mc-id') || '';
        if (bId && mc.bloques[bId]) mc.bloques[bId].k += 1;
        const accion = t.closest('a,button,[role="button"],select,label');
        const media = t.closest('img,video,picture');
        if (accion) {
          const etiqueta = texto(accion) || (media ? 'FOTO' : 'BOTÓN');
          sumar(`Botón · ${etiqueta}`);
          const href = (accion as HTMLAnchorElement).getAttribute?.('href') || '';
          if (/\/pedido|#checkout/.test(href) || /COMPRAR|PEDIR|LO QUIERO/.test(etiqueta)) {
            if (!mc.hitos.includes('toco_comprar')) mc.hitos.push('toco_comprar');
          }
        } else if (media) {
          let n = 0;
          if (bloqueEl) n = Array.from(bloqueEl.querySelectorAll('img,video')).indexOf(media) + 1;
          sumar(`Foto · ${bTipo}${n > 0 ? ` #${n}` : ''}`);
          if (!mc.hitos.includes('toco_foto')) mc.hitos.push('toco_foto');
        } else if (!t.closest('input,textarea')) {
          sumar(`Toque sin botón · ${bTipo}`);
        }
      } catch { /* */ }
    };
    document.addEventListener('click', alTocar, true);

    // ── campos del formulario ──
    let campoActual: string | null = null;
    let campoDesde = 0;
    const alEnfocar = (ev: Event) => {
      const t = ev.target as Element | null;
      if (!t || !(t instanceof Element) || !t.matches('input,select,textarea')) return;
      const c = t.closest('[data-campo]')?.getAttribute('data-campo');
      if (!c) return;
      const r = (mc.campos[c] ||= { f: 0, l: 0, s: 0 });
      r.f = 1;
      mc.ultimo_campo = c;
      campoActual = c; campoDesde = Date.now();
      if (!mc.hitos.includes('empezo_datos') && !['modelo', 'genero', 'talla'].includes(c)) mc.hitos.push('empezo_datos');
    };
    const alSalirCampo = () => {
      if (campoActual && campoDesde) {
        const r = mc.campos[campoActual];
        if (r) r.s += Math.round((Date.now() - campoDesde) / 1000);
      }
      campoActual = null; campoDesde = 0;
    };
    document.addEventListener('focusin', alEnfocar, true);
    document.addEventListener('focusout', alSalirCampo, true);

    // ── salir / ocultar ──
    const alCambiarVisibilidad = () => {
      if (document.visibilityState === 'hidden') { alSalirCampo(); enviar(); }
      else desde = Date.now();
    };
    const alSalir = () => { alSalirCampo(); enviar(); };
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
    window.addEventListener('pagehide', alSalir);
    const cadaMinuto = setInterval(() => enviar(), 60_000);
    const primero = setTimeout(() => enviar(), 8_000);

    return () => {
      alSalir();
      clearInterval(cadaMinuto); clearTimeout(primero);
      window.removeEventListener('scroll', alScroll);
      document.removeEventListener('click', alTocar, true);
      document.removeEventListener('focusin', alEnfocar, true);
      document.removeEventListener('focusout', alSalirCampo, true);
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      window.removeEventListener('pagehide', alSalir);
      io?.disconnect();
      if (window.__mc === mc) delete window.__mc;
    };
  }, [slug, pagina]);

  return null;
}
