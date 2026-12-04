// Paginas de aterrizaje para Google (SEO): "perfumes arabes en Bahia Blanca",
// "perfumes originales con envio a todo el pais", etc.
//
// El sitio es una app React: lo que Google lee en el HTML crudo es casi
// vacio. Estas paginas se arman en el servidor con texto real (H1, parrafos,
// lista de perfumes con links, preguntas frecuentes y datos estructurados),
// asi Google las entiende sin ejecutar JavaScript. Cada perfume linkea a su
// pagina normal (/producto/...), donde se compra.
//
// Lee el catalogo desde /api/catalog (la copia cacheada del propio sitio), asi
// que miles de visitas NO suman lecturas de Firestore.
// Las definiciones de cada pagina estan en lib/landing-pages.js.

import { paginaLanding, PAGINAS_LANDING } from "./landing-pages.js";

const SITE_URL = "https://www.esenciaperfumeria.com.ar";
const WA = "https://wa.me/5492914261941";
const MAX_PRODUCTOS = 60;

let ultimoCatalogo = null;
let ultimoCatalogoAt = 0;

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

function productPath(p) {
  const slug = slugify(p.nombre);
  return "/producto/" + (slug ? encodeURIComponent(slug) + "/" : "") + encodeURIComponent(p.id);
}

function jsonLd(obj) {
  return '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, "\\u003c") + "</script>";
}

function pesos(n) {
  return "$" + Math.round(Number(n) || 0).toLocaleString("es-AR");
}

// Imagen mas liviana: Cloudinary permite pedirla ya achicada y en formato moderno.
function imgChica(url) {
  const u = String(url || "");
  if (u.includes("res.cloudinary.com") && u.includes("/upload/") && !u.includes("/upload/f_auto")) {
    return u.replace("/upload/", "/upload/f_auto,q_auto,w_420,c_limit/");
  }
  return u;
}

async function leerCatalogo(host) {
  try {
    const r = await fetch("https://" + host + "/api/catalog?col=productos");
    if (!r.ok) throw new Error("catalog " + r.status);
    const data = await r.json();
    if (Array.isArray(data) && data.length) {
      ultimoCatalogo = data;
      ultimoCatalogoAt = Date.now();
      return data;
    }
  } catch (e) {
    console.error("LANDING_CATALOG_ERROR", e && e.message);
  }
  return ultimoCatalogo || [];
}

function esPerfume(p) {
  return p && p.id && !String(p.id).startsWith("_site_") && p.nombre && Number(p.precio || 0) > 0 && (p.categoria || "perfume") === "perfume";
}

function coincide(p, f) {
  if (f.tipo && p.tipoPerfume !== f.tipo) return false;
  if (f.generos && !f.generos.includes(p.genero)) return false;
  if (f.marca) {
    const m = (String(p.marca || "") + " " + String(p.nombre || "")).toLowerCase();
    if (!m.includes(f.marca)) return false;
  }
  if (f.decants && !(Number(p.precioDecant5) > 0 || Number(p.precioDecant10) > 0)) return false;
  if (f.etiqueta && !(Array.isArray(p.etiquetas) && p.etiquetas.includes(f.etiqueta))) return false;
  return true;
}

function puntaje(p) {
  let s = 0;
  if (Array.isArray(p.etiquetas) && p.etiquetas.includes("mas_vendidos")) s += 100;
  if (p.disponibilidad === "stock") s += 50;
  const t = Date.parse(p.createdAt || "") || 0;
  return s * 1e13 + t;
}

function elegirProductos(catalogo, pag) {
  const base = catalogo.filter(esPerfume);
  let lista = base.filter((p) => coincide(p, pag.filtro || {}));
  if (pag.filtro && pag.filtro.generos) {
    // Primero los del genero exacto y despues los unisex.
    const exacto = pag.filtro.generos[0];
    lista.sort((a, b) => (b.genero === exacto ? 1 : 0) - (a.genero === exacto ? 1 : 0) || puntaje(b) - puntaje(a));
  } else {
    lista.sort((a, b) => puntaje(b) - puntaje(a));
  }
  const minimo = pag.minimo || 0;
  if (lista.length < minimo) {
    const ya = new Set(lista.map((p) => p.id));
    const resto = base.filter((p) => !ya.has(p.id)).sort((a, b) => puntaje(b) - puntaje(a));
    lista = lista.concat(resto.slice(0, minimo - lista.length));
  }
  return { lista: lista.slice(0, MAX_PRODUCTOS), total: lista.length };
}

function cardProducto(p, esDecants) {
  const nombre = String(p.nombre);
  const img = imgChica(p.imageUrl || p.imagen || p.foto || "");
  const pedido = p.disponibilidad === "pedido";
  let precioHtml;
  if (esDecants) {
    const partes = [];
    if (Number(p.precioDecant5) > 0) partes.push("5 ml " + pesos(p.precioDecant5));
    if (Number(p.precioDecant10) > 0) partes.push("10 ml " + pesos(p.precioDecant10));
    precioHtml = '<span class="pr">' + esc(partes.join(" · ")) + "</span>";
  } else {
    precioHtml = '<span class="pr">' + esc(pesos(p.precio)) + "</span>";
  }
  const sb = Number(p.stockBajo);
  const bajo = sb > 0 && sb <= 5 ? (sb === 1 ? "¡Última unidad!" : "Quedan " + sb + " unidades") : "";
  const estado = pedido ? '<span class="tag">Por encargo</span>' : bajo ? '<span class="tag low">' + bajo + "</span>" : "";
  return (
    '<a class="card" href="' + esc(productPath(p)) + '">' +
    (img ? '<img src="' + esc(img) + '" alt="' + esc(nombre) + '" width="420" height="420" loading="lazy" decoding="async">' : '<div class="noimg"></div>') +
    '<span class="nm">' + esc(nombre) + "</span>" +
    precioHtml + estado +
    "</a>"
  );
}

const CSS = `
body{margin:0;background:#0b0b0b;color:#e8e8e8;font-family:Inter,system-ui,sans-serif;line-height:1.6}
.lp a{color:inherit}
.lp-top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #222;flex-wrap:wrap}
.lp a.lp-brand{font-family:'Playfair Display',serif;font-size:24px;font-weight:700;color:#d4af37;text-decoration:none}
.lp-nav{display:flex;gap:16px;flex-wrap:wrap;font-size:14px}
.lp-nav a{color:#bdbdbd;text-decoration:none}
.lp-nav a:hover{color:#d4af37}
.lp-wrap{max-width:1100px;margin:0 auto;padding:28px 20px 40px}
.lp-crumbs{font-size:13px;color:#8a8a8a;margin-bottom:14px}
.lp-crumbs a{color:#8a8a8a}
.lp h1{font-family:'Playfair Display',serif;font-size:clamp(28px,5vw,44px);line-height:1.15;margin:0 0 16px;color:#fff}
.lp h2{font-family:'Playfair Display',serif;font-size:clamp(22px,3.4vw,30px);margin:42px 0 14px;color:#fff}
.lp p{color:#c9c9c9;max-width:760px;margin:0 0 12px}
.lp-cta{display:flex;gap:10px;flex-wrap:wrap;margin:20px 0 6px}
.btn{display:inline-block;padding:12px 20px;border-radius:10px;font-weight:700;font-size:15px;text-decoration:none}
.btn.gold{background:#d4af37;color:#0b0b0b}
.btn.wa{background:#25D366;color:#fff}
.lp-trust{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 0}
.lp-trust span{border:1px solid #2c2c2c;border-radius:999px;padding:5px 12px;font-size:13px;color:#cfcfcf}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}
.card{display:flex;flex-direction:column;gap:6px;background:#141414;border:1px solid #232323;border-radius:12px;padding:10px;text-decoration:none}
.card:hover{border-color:#d4af37}
.card img,.noimg{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:8px;background:#1b1b1b}
.nm{font-size:14px;font-weight:600;color:#fff;line-height:1.3}
.pr{font-size:15px;color:#d4af37;font-weight:700}
.tag{font-size:12px;color:#bdbdbd}
.tag.low{color:#f0b24a}
details{border-bottom:1px solid #232323;padding:12px 0;max-width:760px}
summary{cursor:pointer;font-weight:600;color:#fff}
details p{margin:8px 0 0}
.lp-links{display:flex;gap:10px;flex-wrap:wrap}
.lp-links a{border:1px solid #2c2c2c;border-radius:10px;padding:8px 14px;font-size:14px;text-decoration:none;color:#d6d6d6}
.lp-links a:hover{border-color:#d4af37;color:#d4af37}
.lp-foot{border-top:1px solid #222;padding:22px 20px;text-align:center;font-size:13px;color:#7d7d7d}
.note{font-size:13px;color:#8a8a8a}
`;

function armarPagina(baseHtml, pag, productos, total) {
  const url = SITE_URL + "/" + pag.slug;
  const esDecants = !!(pag.filtro && pag.filtro.decants);
  const primera = productos.find((p) => p.imageUrl) || null;

  const cards = productos.map((p) => cardProducto(p, esDecants)).join("");

  const links = PAGINAS_LANDING.filter((p) => p.slug !== pag.slug)
    .map((p) => '<a href="/' + esc(p.slug) + '">' + esc(p.corto) + "</a>")
    .join("");

  const faqHtml = pag.faq
    .map((f) => "<details><summary>" + esc(f[0]) + "</summary><p>" + esc(f[1]) + "</p></details>")
    .join("");

  const body =
    '<div class="lp">' +
    '<header class="lp-top"><a class="lp-brand" href="/">Esencia Perfumería</a>' +
    '<nav class="lp-nav"><a href="/">Tienda</a><a href="/perfumes-arabes-bahia-blanca">Árabes</a><a href="/perfumes-de-disenador-bahia-blanca">Diseñador</a><a href="/decants-de-perfumes-bahia-blanca">Decants</a><a href="/blog">Blog</a></nav></header>' +
    '<main class="lp-wrap">' +
    '<div class="lp-crumbs"><a href="/">Inicio</a> › ' + esc(pag.corto) + "</div>" +
    "<h1>" + esc(pag.h1) + "</h1>" +
    pag.intro.map((t) => "<p>" + esc(t) + "</p>").join("") +
    '<div class="lp-cta"><a class="btn gold" href="/">Ver toda la tienda</a>' +
    '<a class="btn wa" href="' + WA + '" rel="noopener">Consultar por WhatsApp</a></div>' +
    '<div class="lp-trust"><span>✔ 100% originales</span><span>🚚 Envío gratis en Bahía Blanca</span><span>📦 Envío gratis al país desde $350.000</span><span>💳 Cuotas con tarjeta</span></div>' +
    "<h2>" + (esDecants ? "Decants disponibles" : "Perfumes disponibles") + (total ? " (" + total + ")" : "") + "</h2>" +
    (cards ? '<div class="grid">' + cards + "</div>" : "<p>Estamos actualizando el catálogo. Mirá toda la tienda o escribinos por WhatsApp.</p>") +
    (total > productos.length ? '<p class="note" style="margin-top:16px">Mostramos ' + productos.length + " de " + total + ' perfumes. <a href="/" style="color:#d4af37">Ver el catálogo completo</a>.</p>' : "") +
    '<p class="note" style="margin-top:12px">Precios de lista en pesos argentinos. Las promociones vigentes se aplican en la tienda. Stock sujeto a disponibilidad.</p>' +
    "<h2>Preguntas frecuentes</h2>" + faqHtml +
    "<h2>Más para explorar</h2>" +
    '<div class="lp-links">' + links + "</div>" +
    "</main>" +
    '<footer class="lp-foot">© ' + new Date().getFullYear() + " Esencia Perfumería · Bahía Blanca, Argentina · WhatsApp +54 9 291 426-1941</footer>" +
    "</div>";

  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: pag.h1,
    numberOfItems: productos.length,
    itemListElement: productos.map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: SITE_URL + productPath(p),
      name: String(p.nombre),
    })),
  };
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: pag.faq.map((f) => ({ "@type": "Question", name: f[0], acceptedAnswer: { "@type": "Answer", text: f[1] } })),
  };
  const crumbsLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Inicio", item: SITE_URL + "/" },
      { "@type": "ListItem", position: 2, name: pag.corto, item: url },
    ],
  };

  let html = baseHtml;
  const rep = (re, val) => { html = html.replace(re, (m, a, b) => a + esc(val) + b); };
  html = html.replace(/(<title>)[^<]*(<\/title>)/, (m, a, b) => a + esc(pag.title) + b);
  rep(/(<meta\s+name="description"\s+content=")[^"]*(")/, pag.desc);
  rep(/(<link\s+rel="canonical"\s+href=")[^"]*(")/, url);
  rep(/(<meta\s+property="og:title"\s+content=")[^"]*(")/, pag.title);
  rep(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, pag.desc);
  rep(/(<meta\s+property="og:url"\s+content=")[^"]*(")/, url);
  rep(/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, pag.title);
  rep(/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, pag.desc);
  if (primera && primera.imageUrl) {
    rep(/(<meta\s+property="og:image"\s+content=")[^"]*(")/, primera.imageUrl);
    rep(/(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, primera.imageUrl);
    rep(/(<meta\s+property="og:image:alt"\s+content=")[^"]*(")/, pag.h1);
    html = html.replace(/\s*<meta\s+property="og:image:width"\s+content="[^"]*"\s*\/>\n?/, "");
    html = html.replace(/\s*<meta\s+property="og:image:height"\s+content="[^"]*"\s*\/>\n?/, "");
  }
  // Esta pagina no carga la app de React: sin el precargado del hero ni el script principal.
  html = html.replace(/\s*<link\s+rel="preload"\s+as="image"[^>]*>\n?/, "\n");
  html = html.replace(/\s*<script\s+type="module"\s+src="\/src\/main\.jsx"><\/script>\n?/, "\n");
  html = html.replace(/<\/head>/, "<style>" + CSS + "</style>\n" + jsonLd(itemList) + "\n" + jsonLd(faqLd) + "\n" + jsonLd(crumbsLd) + "\n</head>");
  html = html.replace(/<div id="root"><\/div>/, body);
  return html;
}

export async function manejarLanding(req, res) {
  const slug = String((req.query && req.query.slug) || "");
  const pag = paginaLanding(slug);
  const host = req.headers["x-forwarded-host"] || req.headers.host;

  let baseHtml;
  try {
    baseHtml = await fetch("https://" + host + "/index.html").then((r) => r.text());
  } catch (e) {
    res.status(502).send("No se pudo obtener index.html");
    return;
  }
  if (!pag) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(baseHtml);
    return;
  }

  try {
    const catalogo = await leerCatalogo(host);
    const { lista, total } = elegirProductos(catalogo, pag);
    const html = armarPagina(baseHtml, pag, lista, total);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    // Si el catalogo no cargo, que no quede cacheado mucho tiempo.
    res.setHeader(
      "Cache-Control",
      lista.length ? "public, max-age=300, s-maxage=900, stale-while-revalidate=86400" : "public, max-age=0, s-maxage=60"
    );
    res.status(200).send(html);
  } catch (e) {
    console.error("LANDING_ERROR", e);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(baseHtml);
  }
}
