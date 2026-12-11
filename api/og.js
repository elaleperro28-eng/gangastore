// Sirve una version de la home con el <title>, meta description, Open Graph
// y Twitter Card especificos de un perfume para la vista previa de los
// links (WhatsApp, Facebook, Twitter, etc). Sin esto, el <title> y el
// canonical dinamicos que ya actualiza el cliente (ver App.jsx) nunca se
// ven en esas vistas previas, porque esos bots no ejecutan JavaScript: solo
// leen el HTML tal cual llega del servidor. Resultado: compartir cualquier
// perfume por WhatsApp siempre mostraba la vista previa generica de la
// home (mismo titulo, misma foto), sin importar que producto se compartia.
//
// vercel.json redirige aca /producto/:id -> /api/og?id=:id. Se eligio una
// ruta nueva (en vez de intentar interceptar "/" segun el User-Agent) por
// una limitacion real de Vercel: los archivos estaticos (como index.html
// en la raiz) siempre tienen prioridad sobre los "rewrites", asi que un
// rewrite condicional sobre "/" nunca llega a ejecutarse. /producto/:id no
// tiene ningun archivo estatico con ese nombre, asi que el rewrite si
// funciona.
//
// Todo el mundo entra por /producto/:id (bots Y personas reales), no solo
// los bots: la funcion arma el HTML con las etiquetas correctas para
// cualquiera, y ademas inyecta un pequeno script que hace
// history.replaceState a "/?p=<id>" antes de que cargue el bundle de
// React, asi la app abre el producto exactamente igual que con los links
// "?p=" de toda la vida (deep-link ya soportado, sin tocar nada de eso).
//
// Lee el mismo catalogo publico de Firestore que ya usa el sitio (misma
// coleccion "productos", lectura publica ya permitida) asi que no necesita
// ninguna clave ni credencial nueva. Mismo patron que api/product-feed.js.

import { manejarLanding } from "../lib/landing-render.js";

const PROJECT_ID = "gangastore";
const SITE_URL = "https://www.esenciaperfumeria.com.ar";

function fsVal(v) {
if (!v || typeof v !== "object") return undefined;
if ("stringValue" in v) return v.stringValue;
if ("integerValue" in v) return Number(v.integerValue);
if ("doubleValue" in v) return v.doubleValue;
if ("booleanValue" in v) return v.booleanValue;
if ("nullValue" in v) return null;
if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsVal);
if ("mapValue" in v) return fsToObj(v.mapValue.fields || {});
return undefined;
}

function fsToObj(fields) {
const out = {};
for (const k in fields) out[k] = fsVal(fields[k]);
return out;
}

function esc(s) {
return String(s == null ? "" : s)
.replace(/&/g, "&amp;")
.replace(/</g, "&lt;")
.replace(/>/g, "&gt;")
.replace(/"/g, "&quot;")
.replace(/'/g, "&apos;");
}

// Version segura para meter un valor arbitrario (el id de la URL) dentro de
// un <script> inline: evita que un id con comillas o "</script>" rompa el
// HTML o inyecte codigo.
function jsStringLiteral(s) {
return JSON.stringify(String(s)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

// Mismo slug legible que arma el cliente (ver productUrl/slugify en App.jsx)
// para que el canonical/og:url de esta funcion coincida siempre con el que
// arma la app y el que arma api/sitemap.js y api/product-feed.js, sea cual
// sea la URL exacta con la que entraron aca (con slug, sin slug, o con un
// slug viejo si el producto cambio de nombre: el id manda, el slug es
// puramente cosmetico).
function slugify(text) {
return String(text || "")
.toLowerCase()
.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
.replace(/[^a-z0-9]+/g, "-")
.replace(/^-+|-+$/g, "")
.slice(0, 60)
.replace(/-+$/g, "");
}

async function fetchProduct(id) {
const url = "https://firestore.googleapis.com/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/productos/" + encodeURIComponent(id);
const r = await fetch(url);
if (!r.ok) return null;
const j = await r.json();
if (!j.fields) return null;
return fsToObj(j.fields);
}

// Reemplaza el content/href de una etiqueta puntual sin tocar el resto del
// HTML. Si la etiqueta no aparece (por algun cambio futuro en index.html)
// simplemente no hace nada, para no romper nunca la pagina.
function replaceAttr(html, tagRegex, newValue) {
return html.replace(tagRegex, function (match, before, after) {
return before + esc(newValue) + after;
});
}

function removeTag(html, tagRegex) {
return html.replace(tagRegex, "");
}


// Texto del producto dentro del HTML (para Google y para quien no ejecuta
// JavaScript). La app de React lo reemplaza apenas carga, asi que a la
// persona le queda la tienda de siempre.
function bloqueProducto(p, nombre, precio, disp, canonicalUrl, conTransf) {
  const marca = String(p.marca || "").trim();
  const filas = [];
  if (marca) filas.push(["Marca", marca]);
  if (p.tipoPerfume) filas.push(["Tipo", p.tipoPerfume === "arabe" ? "Perfume árabe" : p.tipoPerfume === "disenador" ? "Perfume de diseñador" : p.tipoPerfume]);
  if (p.genero) filas.push(["Género", p.genero]);
  if (p.temporada) filas.push(["Temporada", String(p.temporada).replace("_", " ")]);
  if (p.duracion) filas.push(["Duración", p.duracion]);
  if (p.notasSalida) filas.push(["Notas de salida", p.notasSalida]);
  if (p.notasCorazon) filas.push(["Notas de corazón", p.notasCorazon]);
  if (p.notasFondo) filas.push(["Notas de fondo", p.notasFondo]);
  if (!p.notasSalida && !p.notasCorazon && !p.notasFondo && p.notas) filas.push(["Notas", p.notas]);
  if (p.inspiradoEn) filas.push(["Inspirado en", p.inspiradoEn]);
  const estado = disp === "agotado" ? "Agotado" : disp === "pedido" ? "Por encargo" : "Disponible";
  const desc = String(p.descripcion || "").trim();
  const img = p.imageUrl || p.imagen || p.foto || "";
  const esArabe = p.tipoPerfume === "arabe";
  const esDis = p.tipoPerfume === "disenador";
  return (
    '<div style="background:#0b0b0b;min-height:100vh">' +
    '<main style="max-width:820px;margin:0 auto;padding:24px 18px;background:#0b0b0b;color:#e8e8e8;font-family:Inter,system-ui,sans-serif;line-height:1.6">' +
    '<p style="margin:0 0 10px"><a href="/" style="color:#d4af37;text-decoration:none;font-weight:700">Esencia Perfumería</a></p>' +
    '<h1 style="font-family:\'Playfair Display\',serif;font-size:28px;color:#fff;margin:0 0 12px">' + esc(nombre) + "</h1>" +
    (img ? '<img src="' + esc(img) + '" alt="' + esc(nombre) + '" width="320" style="max-width:100%;height:auto;border-radius:10px;background:#1b1b1b">' : "") +
    (precio > 0 ? '<p style="font-size:22px;color:#d4af37;font-weight:700;margin:12px 0 4px">$' + Math.round(precio).toLocaleString("es-AR") + " · " + estado + "</p>" : "") +
    (conTransf ? '<p style="margin:0 0 8px;color:#9ddb9d;font-weight:700">💸 5% OFF con transferencia o efectivo: $' + Math.round(conTransf).toLocaleString("es-AR") + "</p>" : "") +
    (desc ? "<p>" + esc(desc) + "</p>" : "") +
    (filas.length ? "<ul>" + filas.map((f) => "<li><strong>" + esc(f[0]) + ":</strong> " + esc(f[1]) + "</li>").join("") + "</ul>" : "") +
    "<p>Perfume 100% original. Envío gratis en Bahía Blanca y a todo el país en compras desde $350.000. Pagá con tarjeta de débito o crédito, Mercado Pago, Nave, transferencia o efectivo.</p>" +
    '<p><a href="/" style="color:#d4af37">Ver toda la tienda</a>' +
    (esArabe ? ' · <a href="/perfumes-arabes-bahia-blanca" style="color:#d4af37">Más perfumes árabes</a>' : "") +
    (esDis ? ' · <a href="/perfumes-de-disenador-bahia-blanca" style="color:#d4af37">Más perfumes de diseñador</a>' : "") +
    ' · <a href="/perfumes-originales-envio-todo-el-pais" style="color:#d4af37">Envíos a todo el país</a></p>' +
    "</main></div>"
  );
}

function jsonLdProducto(p, nombre, precio, disp, canonicalUrl, image, description) {
  const imgs = [p.imageUrl, p.imagen, p.foto2, p.foto3].filter(Boolean);
  const ld = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: nombre,
    description: description || undefined,
    image: imgs.length ? imgs : image ? [image] : undefined,
    sku: String(p.id || ""),
    brand: p.marca ? { "@type": "Brand", name: String(p.marca).trim() } : undefined,
    offers: precio > 0 ? {
      "@type": "Offer",
      priceCurrency: "ARS",
      price: String(precio),
      availability: disp === "agotado" ? "https://schema.org/OutOfStock" : disp === "pedido" ? "https://schema.org/BackOrder" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      url: canonicalUrl,
    } : undefined,
  };
  return '<script type="application/ld+json" id="ld-product-detail">' + JSON.stringify(ld).replace(/</g, "\\u003c") + "</script>";
}

export default async function handler(req, res) {
// Paginas de aterrizaje SEO (ver lib/landing-render.js). Van por aca para no sumar una funcion mas (limite de 12 del plan de Vercel).
if (req.query && req.query.landing) {
  req.query.slug = req.query.landing;
  return manejarLanding(req, res);
}
const host = req.headers["x-forwarded-host"] || req.headers.host;
let baseHtml;
try {
baseHtml = await fetch("https://" + host + "/index.html").then((r) => r.text());
} catch (e) {
res.status(502).send("No se pudo obtener index.html");
return;
}

// /blog: titulo y descripcion propios (antes salia con los de la home).
if (req.query && req.query.blog) {
let h = baseHtml;
const t = "Blog de perfumes: guías y consejos | Esencia Perfumería";
const d = "Guías y consejos para elegir tu perfume árabe o de diseñador. Blog de Esencia Perfumería, Bahía Blanca.";
const u = SITE_URL + "/blog";
h = h.replace(/(<title>)[^<]*(<\/title>)/, "$1" + esc(t) + "$2");
h = replaceAttr(h, /(<meta\s+name="description"\s+content=")[^"]*(")/, d);
h = replaceAttr(h, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, u);
h = replaceAttr(h, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, t);
h = replaceAttr(h, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, d);
h = replaceAttr(h, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, u);
h = replaceAttr(h, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, t);
h = replaceAttr(h, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, d);
res.setHeader("Content-Type", "text/html; charset=utf-8");
res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900, stale-while-revalidate=86400");
res.status(200).send(h);
return;
}

const id = req.query.id;
if (!id) {
res.setHeader("Content-Type", "text/html; charset=utf-8");
res.status(200).send(baseHtml);
return;
}

try {
const p = await fetchProduct(String(id));
if (!p || !p.nombre) {
res.setHeader("Content-Type", "text/html; charset=utf-8");
res.status(200).send(baseHtml);
return;
}

const nombre = String(p.nombre);
const title = nombre + " | Esencia Perfumeria";
const descRaw = String(p.descripcion || "").trim();
const description = descRaw
? descRaw.slice(0, 160)
: "Compra " + nombre + " en Esencia Perfumeria. Envio gratis en Bahia Blanca y envios a todo el pais.";
const image = p.imageUrl || p.imagen || p.foto || p.image || p.img || "";
// El <link rel="canonical"> y el og:url apuntan los dos a /producto/:id (el
// sitemap, el JSON-LD y el canonical dinamico del cliente en App.jsx ya
// usan este mismo formato). Antes el canonical usaba "?p=" en vez de
// "/producto/:id": funcionaba porque Google ejecuta JavaScript y termina
// viendo el contenido correcto igual, pero cualquier otro rastreador o
// herramienta que lea el HTML crudo de "?p=" (sin pasar por esta funcion)
// se encontraba con el titulo/description genericos de la home. Usar
// /producto/:id como canonical evita ese problema: es la unica URL que,
// la pida quien la pida, siempre resuelve al HTML ya completo de este
// producto.
const slug = slugify(nombre);
const canonicalUrl = SITE_URL + "/producto/" + (slug ? encodeURIComponent(slug) + "/" : "") + encodeURIComponent(String(id));
const ogUrl = canonicalUrl;
const precio = Number(p.precio || p.price || 0);
const disp = p.disponibilidad || "stock";
// 5% de descuento por pagar con transferencia o efectivo. No aplica durante el Black Friday
// (25/11 al 7/12/2026, ver CYBER en App.jsx y lib/pricing.js) ni a las Gift Cards.
const ahoraMs = Date.now();
const enCyber = ahoraMs >= Date.parse("2026-11-25T00:00:00-03:00") && ahoraMs < Date.parse("2026-12-07T23:59:59-03:00");
const conTransf = precio > 0 && !enCyber && disp !== "agotado" && !/gift\s*card/i.test(nombre) ? Math.round(precio * 0.95) : 0;
const pesosAR = (n) => "$" + Math.round(n).toLocaleString("es-AR");
const ogTitle = conTransf ? nombre + " | " + pesosAR(conTransf) + " con transferencia o efectivo" : title;
const ogDescription = conTransf
  ? ("💸 5% OFF con transferencia o efectivo: " + pesosAR(conTransf) + " (precio de lista " + pesosAR(precio) + "). " + description).slice(0, 220)
  : description;

let html = baseHtml;
html = html.replace(/(<title>)[^<]*(<\/title>)/, "$1" + esc(title) + "$2");
html = replaceAttr(html, /(<meta\s+name="description"\s+content=")[^"]*(")/, description);
html = replaceAttr(html, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, canonicalUrl);
// og:type "product" (en vez del "website" generico de la home) y los meta
// product:* son los que WhatsApp/Facebook leen para mostrar el precio junto
// a la vista previa del link, no solo el titulo/imagen.
html = replaceAttr(html, /(<meta\s+property="og:type"\s+content=")[^"]*(")/, "product");
html = replaceAttr(html, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, ogTitle);
html = replaceAttr(html, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, ogDescription);
html = replaceAttr(html, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, ogUrl);
html = replaceAttr(html, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, ogTitle);
html = replaceAttr(html, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, ogDescription);
if (precio > 0) {
const productMeta =
'<meta property="product:price:amount" content="' + esc(precio.toFixed(2)) + '" />\n' +
'<meta property="product:price:currency" content="ARS" />\n' +
'<meta property="product:availability" content="' + (disp === "agotado" ? "out of stock" : disp === "pedido" ? "preorder" : "in stock") + '" />\n';
html = html.replace(/<\/head>/, productMeta + "</head>");
}
if (image) {
html = replaceAttr(html, /(<meta\s+property="og:image"\s+content=")[^"]*(")/, image);
html = replaceAttr(html, /(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, image);
html = replaceAttr(html, /(<meta\s+property="og:image:alt"\s+content=")[^"]*(")/, nombre);
// El ancho/alto declarado corresponde a la imagen cuadrada generica; con
// la foto real del producto (otra proporcion) mejor no declarar tamano.
html = removeTag(html, /\s*<meta\s+property="og:image:width"\s+content="[^"]*"\s*\/>\n?/);
html = removeTag(html, /\s*<meta\s+property="og:image:height"\s+content="[^"]*"\s*\/>\n?/);
}

// Para que una persona real que abre este link vea la app normal con el
// producto ya abierto: antes de que cargue el bundle de React, cambiamos
// la URL (sin recargar) a "/?p=<id>", que es el formato que la app ya
// sabe leer al iniciar.
// Texto y datos estructurados del producto en el HTML crudo.
html = html.replace(/<\/head>/, jsonLdProducto(Object.assign({ id: String(id) }, p), nombre, precio, disp, canonicalUrl, image, descRaw.slice(0, 500)) + "\n</head>");
html = html.replace(/<div id="root"><\/div>/, '<div id="root">' + bloqueProducto(p, nombre, precio, disp, canonicalUrl, conTransf) + "</div>");

const bootstrapScript = "<script>history.replaceState(null,\"\",\"/?p=\"+" + jsStringLiteral(id) + ");</script>\n";
html = html.replace(/<head>/, "<head>\n" + bootstrapScript);

res.setHeader("Content-Type", "text/html; charset=utf-8");
res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=86400");
res.status(200).send(html);
} catch (e) {
res.setHeader("Content-Type", "text/html; charset=utf-8");
res.status(200).send(baseHtml);
}
}
