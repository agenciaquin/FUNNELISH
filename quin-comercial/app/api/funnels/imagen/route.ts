import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { CACHE_UN_ANO, optimizarImagen } from '@/lib/optimizar-imagen-servidor';
import { r2Configurado, subirR2 } from '@/lib/r2';

export const maxDuration = 60;

/** Sube una foto del embudo y devuelve su enlace público. */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get('file') as File | null;
    const slug = String(form.get('slug') ?? 'general');

    if (!file) return NextResponse.json({ error: 'No llegó ninguna imagen.' }, { status: 400 });
    if (file.size > 8 * 1024 * 1024) {
      return NextResponse.json({ error: 'La imagen no puede pesar más de 8 MB.' }, { status: 400 });
    }

    // Se comprime en el servidor: cubre cualquier subida, venga de donde venga.
    const img = await optimizarImagen(Buffer.from(await file.arrayBuffer()), file.type);
    const ruta = `embudos/${slug}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${img.ext}`;

    // Fotos NUEVAS van a Cloudflare R2 (egress gratis). Si R2 no está configurado,
    // se cae a Supabase Storage (respaldo), para no romper nada.
    if (r2Configurado()) {
      const url = await subirR2(ruta, img.buffer, img.contentType);
      return NextResponse.json({ ok: true, url });
    }

    const supabase = createServerSupabaseClient();
    const { error } = await supabase.storage
      .from('chat-media').upload(ruta, img.buffer, { contentType: img.contentType, cacheControl: CACHE_UN_ANO, upsert: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const { data: pub } = supabase.storage.from('chat-media').getPublicUrl(ruta);
    return NextResponse.json({ ok: true, url: pub?.publicUrl });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Error inesperado.' }, { status: 500 });
  }
}
