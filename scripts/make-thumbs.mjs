// Genera las miniaturas que usan las tarjetas (galería, precios, configurador).
//
// Las tarjetas muestran las fotos recortadas con object-cover en cajas de unos
// 400×320 px, pero las fotos llegan a 1600×2841 y pesan hasta 700 KB. Como se
// cargan con loading="lazy", cada una se descarga recién al hacer scroll, y por
// eso la página se sentía lenta al bajar.
//
// Por cada imagen de src/assets/images escribe en src/assets/images/thumbs/
//   <nombre>.<ancho>w.webp
// con el ancho real en el nombre, para que src/lib/miniaturas.js arme el srcset.
// La foto original no se toca: el lightbox de la galería la sigue usando.
//
// Uso:  node scripts/make-thumbs.mjs
// Hay que volver a correrlo al agregar o cambiar una foto, y commitear thumbs/.

import sharp from 'sharp';
import { readdir, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '..', 'src/assets/images');
const OUT = join(SRC, 'thumbs');

// Lado corto mínimo de cada variante. 480 cubre una tarjeta en pantalla normal;
// 960 cubre pantallas retina y celulares (tarjeta de ~360 px a densidad 3).
const LADOS = [480, 960];
const CALIDAD = 72;
// Ninguna tarjeta es más alta que ancha × 1,25, así que de una foto vertical
// solo se ve la franja central. Se recorta a 4:5 desde el centro, igual que
// object-cover, para no bajar píxeles que nunca se muestran.
const ASPECTO_MINIMO = 0.8;
const OMITIR = new Set(['logo.png']);

const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

let antes = 0;
let despues = 0;

for (const archivo of (await readdir(SRC)).sort()) {
  if (!/\.(jpe?g|webp|png)$/i.test(archivo) || OMITIR.has(archivo)) continue;

  const nombre = archivo.replace(/\.[^.]+$/, '');
  const entrada = await readFile(join(SRC, archivo));
  const meta = await sharp(entrada).metadata();

  // Orientación EXIF 5–8 = foto girada 90°: ancho y alto vienen invertidos.
  const girada = (meta.orientation ?? 1) >= 5;
  const ancho = girada ? meta.height : meta.width;
  const alto = Math.min(girada ? meta.width : meta.height, Math.round(ancho / ASPECTO_MINIMO));
  const aspecto = ancho / alto;
  const ladoCorto = Math.min(ancho, alto);

  // Sin agrandar: si la foto es más chica que una variante, va a su tamaño.
  const lados = [...new Set(LADOS.map((lado) => Math.min(lado, ladoCorto)))];

  const generadas = [];
  for (const lado of lados) {
    const w = aspecto >= 1 ? Math.round(lado * aspecto) : lado;
    const h = aspecto >= 1 ? lado : Math.round(lado / aspecto);
    const salida = await sharp(entrada)
      .rotate()
      .resize({ width: w, height: h, fit: 'cover', position: 'centre' })
      .webp({ quality: CALIDAD, effort: 6 })
      .toBuffer();
    await writeFile(join(OUT, `${nombre}.${w}w.webp`), salida);
    generadas.push(`${w}×${h} ${kb(salida.length)}`);
    if (lado === lados[lados.length - 1]) despues += salida.length;
  }

  antes += entrada.length;
  console.log(`  ${archivo.padEnd(20)} ${kb(entrada.length).padStart(7)} → ${generadas.join(', ')}`);
}

console.log(`\nVariante grande en total: ${kb(antes)} → ${kb(despues)}`);
