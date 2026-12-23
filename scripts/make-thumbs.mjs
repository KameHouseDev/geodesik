// Genera las versiones livianas de las imágenes del sitio.
//
// Las fotos originales llegan a 1600×2841 y pesan hasta 700 KB, pero en la
// página se muestran en cajas mucho más chicas: tarjetas de ~400×320, el hero
// y el logo a 64 px. Bajarlas completas hacía lenta la carga en celular.
//
// Por cada imagen de src/assets/images escribe en src/assets/images/thumbs/
//   <nombre>[sufijo].<ancho>w.webp
// con el ancho real en el nombre, para que src/lib/miniaturas.js arme el srcset.
// Las originales no se tocan: el lightbox de la galería las sigue usando.
//
// Uso:  npm run thumbs
// Hay que volver a correrlo al agregar o cambiar una foto, y commitear thumbs/.

import sharp from 'sharp';
import { readdir, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '..', 'src/assets/images');
const OUT = join(SRC, 'thumbs');

// Tarjetas (galería, precios, configurador). 480 de lado corto cubre una
// tarjeta en pantalla normal; 960, pantallas retina y celulares. Ninguna
// tarjeta es más alta que ancha × 1,25, así que de una foto vertical solo se
// ve la franja central: se recorta a 4:5 desde el centro, igual que object-cover.
const TARJETA = { lados: [480, 960], aspectoMinimo: 0.8 };

// Imágenes que se muestran de otra forma. Si una imagen no está acá, va con TARJETA.
const ESPECIALES = {
  // Hero: fondo a pantalla completa en celular y foto lateral en escritorio.
  // Esas cajas son más altas que una tarjeta, así que va sin recorte (.hero).
  // (tina_matanza también sale en el hero, pero es casi cuadrada: el recorte
  // 4:5 no la toca y le sirven las variantes de tarjeta.)
  'proyecto_14.WebP': [TARJETA, { sufijo: '.hero', lados: [480, 960] }],
  // Logo: 64 px en el navbar (192 cubre densidad 3) y 300 px en Nosotros.
  // Lleva texto, así que con más calidad. Sin variante menor: bajo 4 KB Vite
  // la incrusta en el HTML como base64.
  'logo.png': [{ lados: [192, 640], calidad: 90 }],
};

const CALIDAD = 72;
const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const archivo of (await readdir(SRC)).sort()) {
  if (!/\.(jpe?g|webp|png)$/i.test(archivo)) continue;

  const nombre = archivo.replace(/\.[^.]+$/, '');
  const entrada = await readFile(join(SRC, archivo));
  const meta = await sharp(entrada).metadata();
  // Orientación EXIF 5–8 = foto girada 90°: ancho y alto vienen invertidos.
  const girada = (meta.orientation ?? 1) >= 5;
  const anchoOriginal = girada ? meta.height : meta.width;
  const altoOriginal = girada ? meta.width : meta.height;

  const generadas = [];
  for (const { sufijo = '', lados: LADOS, aspectoMinimo = 0, calidad = CALIDAD } of ESPECIALES[archivo] ?? [TARJETA]) {
    const ancho = anchoOriginal;
    const alto = aspectoMinimo ? Math.min(altoOriginal, Math.round(ancho / aspectoMinimo)) : altoOriginal;
    const aspecto = ancho / alto;
    const ladoCorto = Math.min(ancho, alto);
    // Sin agrandar: si la foto es más chica que una variante, va a su tamaño.
    const lados = [...new Set(LADOS.map((lado) => Math.min(lado, ladoCorto)))];

    for (const lado of lados) {
      const w = aspecto >= 1 ? Math.round(lado * aspecto) : lado;
      const h = aspecto >= 1 ? lado : Math.round(lado / aspecto);
      const salida = await sharp(entrada)
        .rotate()
        .resize({ width: w, height: h, fit: 'cover', position: 'centre' })
        .webp({ quality: calidad, effort: 6 })
        .toBuffer();
      await writeFile(join(OUT, `${nombre}${sufijo}.${w}w.webp`), salida);
      generadas.push(`${sufijo}${w}×${h} ${kb(salida.length)}`);
    }
  }

  console.log(`  ${archivo.padEnd(20)} ${kb(entrada.length).padStart(7)} → ${generadas.join(', ')}`);
}
