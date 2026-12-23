// Miniaturas generadas por scripts/make-thumbs.mjs. Las tarjetas muestran las
// fotos recortadas en cajas chicas; con el srcset el navegador baja la variante
// justa para su pantalla en vez de la foto completa.
const archivos = import.meta.glob('../assets/images/thumbs/*.webp', {
  eager: true,
  import: 'default',
});

const variantesPorNombre = {};
for (const [ruta, url] of Object.entries(archivos)) {
  const m = ruta.match(/\/([^/]+)\.(\d+)w\.webp$/);
  if (!m) continue;
  const [, nombre, ancho] = m;
  if (!variantesPorNombre[nombre]) variantesPorNombre[nombre] = [];
  variantesPorNombre[nombre].push({ ancho: Number(ancho), url });
}
for (const variantes of Object.values(variantesPorNombre)) {
  variantes.sort((a, b) => a.ancho - b.ancho);
}

function buscar(nombre) {
  const variantes = variantesPorNombre[nombre];
  if (!variantes) {
    // Falla el build (el prerender renderiza todo) en vez de publicar una imagen rota.
    throw new Error(`Falta la miniatura "${nombre}": corre npm run thumbs`);
  }
  return variantes;
}

// URL de la variante más chica, para cuando la resolución no se nota
// (por ejemplo, un fondo atenuado).
export function miniaturaChica(nombre) {
  return buscar(nombre)[0].url;
}

// Devuelve { src, srcSet } para esparcir en un <img>. El componente pone sizes,
// que depende del ancho de su caja.
export function miniatura(nombre) {
  const variantes = buscar(nombre);
  return {
    src: variantes[variantes.length - 1].url,
    srcSet: variantes.map((v) => `${v.url} ${v.ancho}w`).join(', '),
  };
}
