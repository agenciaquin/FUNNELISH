import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase';
import { CACHE_UN_ANO, optimizarImagen } from '@/lib/optimizar-imagen-servidor';
import { r2Configurado, subirR2 } from '@/lib/r2';

const BUCKET = 'catalogo-imagenes';

/** POST /api/catalogos/upload-imagen — sube foto al Storage de Supabase */
export async function POST(req: NextRequest) {
  const supabase = createServerSupabaseClient();

  const formData = await req.formData();
  const file = formData.get('file') as File | null;

  if (!file) {
    return NextResponse.json({ error: 'No se proporcionó archivo' }, { status: 400 });
  }

  // Las fotos de catálogo acaban en WhatsApp: el optimizador nunca devuelve WebP.
  const img  = await optimizarImagen(Buffer.from(await file.arrayBuffer()), file.type);
  const name = `${Date.now()}-${Math.random().toString(36).slice(2)}.${img.ext}`;

  // Fotos NUEVAS de catálogo → Cloudflare R2 (prefijo catalogo/). Respaldo: Supabase.
  if (r2Configurado()) {
    const url = await subirR2(`catalogo/${name}`, img.buffer, img.contentType);
    return NextResponse.json({ url });
  }

  const opciones = { contentType: img.contentType, cacheControl: CACHE_UN_ANO, upsert: false };

  // Subir al bucket
  let { data, error } = await supabase.storage
    .from(BUCKET)
    .upload(name, img.buffer, opciones);

  // Si el bucket no existe, crearlo y reintentar
  if (error && (error.message.includes('not found') || error.message.includes('Bucket'))) {
    await supabase.storage.createBucket(BUCKET, { public: true });
    const retry = await supabase.storage
      .from(BUCKET)
      .upload(name, img.buffer, opciones);
    data  = retry.data;
    error = retry.error;
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: { publicUrl } } = supabase.storage
    .from(BUCKET)
    .getPublicUrl(data!.path);

  return NextResponse.json({ url: publicUrl });
}
