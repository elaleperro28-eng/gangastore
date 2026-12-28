import { useState, useEffect, useRef, useMemo } from "react";
import { initializeApp } from "firebase/app";
import { initializeFirestore, persistentLocalCache, persistentSingleTabManager, collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, query, orderBy, getDoc, setDoc, where, getDocs, limit, runTransaction } from "firebase/firestore";

const firebaseConfig = {
apiKey: "AIzaSyAQlmsNO4bF9SVfwrcK6_-HJ_KFrcjTINg",
authDomain: "gangastore.firebaseapp.com",
projectId: "gangastore",
storageBucket: "gangastore.firebasestorage.app",
messagingSenderId: "167884959340",
appId: "1:167884959340:web:0cd7f22b3506eff1c3b249"
};

const app = initializeApp(firebaseConfig);
// Cache local (IndexedDB): en visitas repetidas el catalogo se pinta al instante
// desde el cache mientras Firestore sincroniza los cambios en segundo plano.
// Los listeners en tiempo real (onSnapshot) siguen funcionando igual que antes,
// asi que el stock/precio se sigue actualizando en vivo.
const db = initializeFirestore(app, {
localCache: persistentLocalCache({ tabManager: persistentSingleTabManager() })
});
// firebase/auth (~53kb gzip) se carga bajo demanda para achicar el bundle inicial:
// la primera pantalla (grilla de productos) no depende de auth, solo el login/cuenta/admin.
let authModPromise = null;
const loadAuthMod = () => {
if (!authModPromise) authModPromise = import("firebase/auth");
return authModPromise;
};

// Lecturas baratas para los visitantes: el catalogo, las resenas, las notas, los
// cupones y los combos se piden a /api/catalog (copia cacheada en la red de
// Vercel). Asi miles de visitas no gastan el cupo diario de lecturas de Firebase.
// Solo el admin usa los listeners en vivo (onSnapshot). Si el pedido falla, la
// pagina cae al listener en vivo como siempre.
const hidratarFila = (row) => {
const out = { ...row };
["createdAt", "updatedAt"].forEach((k) => {
const v = out[k];
if (typeof v === "string") { const d = new Date(v); out[k] = { seconds: Math.floor(d.getTime() / 1000), toDate: () => d, toMillis: () => d.getTime() }; }
});
return out;
};
const pedirColeccionPublica = async (col) => {
const r = await fetch("/api/catalog?col=" + col);
if (!r.ok) throw new Error("catalog " + r.status);
const rows = await r.json();
if (!Array.isArray(rows)) throw new Error("catalog formato");
return rows.map(hidratarFila);
};
// Efecto reutilizable: publico = fetch cacheado (se refresca cada 10 min), admin = en vivo.
const suscribirColeccion = (col, isAdmin, onRows, onDone) => {
let cancelado = false;
let unsub = null;
let timer = null;
const vivo = () => {
if (unsub) return;
unsub = onSnapshot(query(collection(db, col), orderBy("createdAt", "desc")), (snap) => {
if (cancelado) return;
onRows(snap.docs.map(d => ({ id: d.id, ...d.data() })));
if (onDone) onDone();
}, (e) => console.error("LISTENER_ERROR", col, e));
};
if (isAdmin) { vivo(); return () => { cancelado = true; if (unsub) unsub(); }; }
const cargar = async () => {
try {
const rows = await pedirColeccionPublica(col);
if (cancelado) return;
onRows(rows);
if (onDone) onDone();
} catch (e) {
if (!cancelado) { console.error("CATALOG_FETCH_ERROR", col, e); if (timer) { clearInterval(timer); timer = null; } vivo(); }
}
};
cargar();
timer = setInterval(cargar, 600000);
return () => { cancelado = true; if (timer) clearInterval(timer); if (unsub) unsub(); };
};

// SEGURIDAD: el panel de administracion ahora se protege con Firebase Authentication
// (el mismo sistema de cuentas que ya usan los clientes para sumar puntos), en vez de
// una contrasena fija escrita en el codigo. Eso evita que cualquiera que abra el codigo
// fuente del sitio (por ejemplo en GitHub, o con "Ver codigo fuente" del navegador)
// pueda copiar la clave de administrador y entrar.
//
// Para que esto funcione hay que crear una cuenta con este correo desde la propia tienda:
// 1) Entra a la tienda y toca "Ingresar" (arriba a la derecha).
// 2) Elegi "Crear cuenta", usa el correo de abajo y una contrasena segura tuya.
// 3) Esa contrasena es la que vas a usar para entrar a /admin-login de ahora en mas.
// 4) Ademas, actualiza las Reglas de Seguridad de Firestore (ver README/INSTRUCCIONES)
//    para que solo ese correo pueda escribir en la base de datos. Sin ese paso, el
//    panel se ve mas seguro pero la base de datos todavia queda abierta por detras.
const ADMIN_EMAIL = "elaleperro28@gmail.com";
const BANK_TRANSFER_INFO = { banco: "Banco Galicia", titular: "Alejo Francisco Ciulo", cuil: "20-46743275-4", cbu: "0070082530004087084624", alias: "esencia.bahia" };
// BLACK FRIDAY Esencia 2026: del miercoles 25/11 al lunes 7/12 (hora de Argentina).
// (El nombre interno de las variables sigue siendo "cyber" porque reutiliza el sistema del Cyber.)
// Desde el 20/11 la web muestra el anuncio con cuenta regresiva. Durante la campania:
//   - 10% OFF automatico (sin codigo) en todos los precios
//   - 15% OFF en total si el carrito lleva 3 perfumes o mas (reemplaza al 10%, no se suma)
// DEBE coincidir con lib/pricing.js (el servidor que valida el pago con Nave).
const CYBER = {
  code: "BLACKFRIDAY", pct: 10, pct3: 15, min3: 3,
  anuncio: Date.parse("2026-11-20T00:00:00-03:00"),
  inicio: Date.parse("2026-11-25T00:00:00-03:00"),
  fin: Date.parse("2026-12-07T23:59:59-03:00"),
  inicioISO: "2026-11-25T00:00:00-03:00", finISO: "2026-12-07T23:59:59-03:00",
};
// ---- Modo Navidad: solo comunicacion y navegacion por regalos (NO toca precios ni descuentos) ----
// Activo desde el 4/12 (conviviendo con el Black Friday, que sigue hasta el 7/12 23:59) y hasta el 24/12 inclusive.
// ultimoPedido = ultimo dia para pedir con envio a todo el pais y llegar antes de Navidad.
const NAVIDAD = {
  inicio: Date.parse("2026-12-01T00:00:00-03:00"),
  ultimoPedido: Date.parse("2026-12-21T23:59:59-03:00"),
  pasada: Date.parse("2026-12-25T00:00:00-03:00"),
  fin: Date.parse("2026-12-25T00:00:00-03:00"),
  ultimoPedidoISO: "2026-12-21T23:59:59-03:00",
};
const REGALO_RANGOS = [
  { key: "regalos_100", label: "Hasta $100.000", min: 0, max: 100000 },
  { key: "regalos_150", label: "$100.000 a $150.000", min: 100000, max: 150000 },
  { key: "regalos_200", label: "$150.000 a $200.000", min: 150000, max: 200000, nota: "con neceser de regalo" },
  { key: "regalos_300", label: "$200.000 a $300.000", min: 200000, max: 300000, nota: "con neceser de regalo" },
  { key: "regalos_mas", label: "Más de $300.000", min: 300000, max: Infinity, nota: "con neceser de regalo" },
];
// Descuento Black Friday: se aplica solo en los precios (sin codigo) del 25/11 al 7/12.
// No incluye Gift Cards ni combos armados (ya tienen precio especial).
const cyberEligible = (p) => !!p && !esGiftCard(p) && !p.isCombo;
// Durante el Cyber el 10% es el UNICO descuento: no se suman cupones, combos, puntos ni referidos.
const cyberSolo = () => Date.now() >= CYBER.inicio && Date.now() < CYBER.fin;
// Cantidad de PERFUMES del carrito para el escalon del 15% (no cuentan decants, combos, cosmeticos,
// Victoria's Secret ni Gift Cards).
const cyberPerfumeQty = (lines) => (lines || []).filter(i => !i.isDecant && !i.isCombo && !ajusteExcluido(i)).reduce((a, i) => a + (Number(i.qty) || 0), 0);
const cyberPctDe = (lines) => (cyberPerfumeQty(lines) >= CYBER.min3 ? CYBER.pct3 : CYBER.pct);
const cyberDescuentoDe = (lines) => {
  const t = Date.now();
  if (t < CYBER.inicio || t >= CYBER.fin) return 0;
  return Math.round((lines || []).filter(cyberEligible).reduce((a, i) => a + (Number(i.precio) || 0) * (Number(i.qty) || 0), 0) * cyberPctDe(lines) / 100);
};
// Las Gift Cards se cargan como productos comunes; se detectan por el nombre y se muestran solo en su filtro.
const esGiftCard = (p) => /gift\s*card/i.test(String((p && (p.nombre || p.name)) || ""));
// ---- Ajuste masivo de precios (panel > Productos > Ajuste de precios) ----
// Solo sube PERFUMES y sus DECANTS. Quedan afuera: cosmeticos (etiqueta "cosmeticos"),
// Victoria's Secret y Gift Cards. Los combos armados tienen precio propio y no se tocan.
const ajusteExcluido = (p) => {
  if (esGiftCard(p)) return "Gift Card";
  if ((p.etiquetas || []).includes("cosmeticos")) return "Cosmético";
  if (/victoria/i.test(String(p.nombre || "") + " " + String(p.marca || ""))) return "Victoria's Secret";
  return "";
};
const ajusteSubir = (v, pct, paso) => {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return null;
  const nuevo = Math.round((n * (1 + pct / 100)) / paso) * paso;
  return nuevo;
};
const ajustePlan = (lista, pct, paso) => {
  const filas = []; const excluidos = []; const avisos = [];
  (lista || []).filter(p => p && p.nombre && !String(p.id).startsWith("_")).forEach(p => {
    const motivo = ajusteExcluido(p);
    if (motivo) { excluidos.push({ nombre: p.nombre, motivo }); return; }
    const precio = Number(p.precio) || 0;
    const nuevo = ajusteSubir(precio, pct, paso);
    if (nuevo === null) { avisos.push(p.nombre + ": sin precio, no se toca"); return; }
    const f = { id: p.id, nombre: p.nombre, precio, nuevo, patch: { precio: nuevo } };
    const orig = Number(p.precioOriginal) || 0;
    if (orig > 0) {
      if (orig > precio) { f.orig = orig; f.origNuevo = ajusteSubir(orig, pct, paso); f.patch.precioOriginal = f.origNuevo; }
      else avisos.push(p.nombre + ": el precio original ($" + orig + ") es menor o igual al de venta; revisalo, no lo toqué");
    }
    const d5 = ajusteSubir(p.precioDecant5, pct, paso); if (d5 !== null) { f.d5 = Number(p.precioDecant5); f.d5n = d5; f.patch.precioDecant5 = d5; }
    const d10 = ajusteSubir(p.precioDecant10, pct, paso); if (d10 !== null) { f.d10 = Number(p.precioDecant10); f.d10n = d10; f.patch.precioDecant10 = d10; }
    f.anterior = { precio, precioOriginal: p.precioOriginal ?? "", precioDecant5: p.precioDecant5 ?? "", precioDecant10: p.precioDecant10 ?? "" };
    filas.push(f);
  });
  return { filas, excluidos, avisos };
};
// Compras desde este monto en productos: neceser de regalo (el envio gratis queda solo para Bahia Blanca).
const NECESER_THRESHOLD = 150000;
// Envio gratis a TODO el pais desde este total (ya con descuentos). En Bahia Blanca es gratis siempre.
const ENVIO_GRATIS_PAIS = 350000;
// Descuento por pagar con transferencia o efectivo (pedidos por WhatsApp). No se suma a Black Friday.
const TRANSFERENCIA_PCT = 5;
const DECANT_COMBO_MIN = 3;
const DECANT_COMBO_DISCOUNT_PCT = 0.05;
// Integracion con Nave (Banco Galicia) probada en Sandbox y en Produccion:
// autenticacion, creacion de pago y consulta de estado funcionando en los
// dos ambientes. Activada para que los clientes reales vean la opcion.
const NAVE_ENABLED = true;
// Cuando probemos en Sandbox antes de salir en vivo, se pone en "true" para
// que la pagina use las credenciales y URLs de prueba de Nave en vez de las
// de produccion.
const NAVE_SANDBOX_MODE = false;
// Fotos viejas de productos, subidas antes de migrar a Cloudinary: pueden estar
// guardadas en cualquiera de estos campos (imageUrl es el principal; foto/image/img
// son nombres viejos de la misma foto principal; foto2/foto3/fotoMano/fotoCaja son
// fotos secundarias). La migracion busca URLs de i.imgur.com en todos ellos.
const IMGUR_MIGRATION_FIELDS = ["imageUrl", "foto", "image", "img", "foto2", "foto3", "fotoMano", "fotoCaja"];
const isImgurUrl = (url) => typeof url === "string" && /^https?:\/\/i\.imgur\.com\//i.test(url);
// URLs de producto con slug legible para SEO, ej "/producto/carolina-herrera-
// la-bomba-edp-80-ml/AbC123xyz" en vez de solo "/producto/AbC123xyz". El id
// sigue siendo lo unico que se usa para buscar el producto (va en su propio
// segmento de la URL, separado por "/"), asi que el slug es puramente
// cosmetico/para SEO: cualquiera sea el nombre del producto o los caracteres
// que tenga el id, el id nunca hay que "extraerlo" de vuelta del slug.
// vercel.json tiene un rewrite para ese formato de 2 segmentos ademas del
// viejo de 1 solo segmento, asi que los links viejos ("/producto/<id>" sin
// slug, ya compartidos o indexados) siguen funcionando igual.
// Misma logica duplicada en api/og.js, api/sitemap.js y api/product-feed.js
// (funciones serverless separadas, no pueden importar nada de este archivo).
const slugify = (text) => String(text || "")
.toLowerCase()
.normalize("NFD").replace(/[̀-ͯ]/g, "")
.replace(/[^a-z0-9]+/g, "-")
.replace(/^-+|-+$/g, "")
.slice(0, 60)
.replace(/-+$/g, "");
const productUrl = (p) => {
if (!p || !p.id) return "/producto/";
const slug = slugify(p.nombre);
return "/producto/" + (slug ? slug + "/" : "") + encodeURIComponent(p.id);
};
// El JSON-LD de cada producto (mas abajo) usaba solo InStock/OutOfStock, asi
// que un perfume "Por Pedido" (se consigue en unos dias pero no esta ya en
// el local) quedaba declarado como InStock: no es incorrecto para el
// cliente (esta pagina siempre muestra todo como disponible, ver decision
// de negocio ya tomada sobre alertas de stock), pero para Google es mas
// preciso usar BackOrder, que ya es lo que hace api/product-feed.js para el
// feed de Google Shopping. Mantenerlos consistentes.
// Link de opiniones de la ficha de Google Business (el que da "Solicita opiniones").
const GOOGLE_REVIEW_URL = "https://g.page/r/CScG6muOuscUEBM/review";
// Ids "del catalogo" de un item del carrito, para que Meta pueda asociar los eventos
// con los productos del catalogo: un decant (id_decant5) cuenta como su perfume y un
// combo como los perfumes que trae.
const metaIds = (i) => {
  if (!i) return [];
  if (i.isCombo && Array.isArray(i.comboItems) && i.comboItems.length) return i.comboItems.map(x => x.id).filter(Boolean);
  return [String(i.id || "").replace(/_decant\d+$/, "")].filter(Boolean);
};
// Disponibilidad de cada linea para los mensajes, los pedidos guardados y el panel:
// "EN STOCK" o "POR ENCARGO (N dias habiles)". Las Gift Cards no llevan.
const diasEncargo = (i) => { const n = parseInt(i && i.diasHabiles, 10); return Number.isFinite(n) && n > 0 ? n : 3; };
const dispTextoItem = (i) => {
  if (!i || esGiftCard(i)) return "";
  if (i.isCombo) return Number(i.comboPedidoDias) > 0 ? "POR ENCARGO (el combo trae perfumes por encargo: " + Number(i.comboPedidoDias) + " dias habiles)" : "EN STOCK";
  return i.disponibilidad === "pedido" ? "POR ENCARGO (" + diasEncargo(i) + " dias habiles)" : "EN STOCK";
};
const lineaConDisp = (i) => { const t = dispTextoItem(i); return t ? " [" + t + "]" : ""; };
const resumenEncargoTxt = (lineas) => {
  const dias = (lineas || []).filter(i => dispTextoItem(i).startsWith("POR ENCARGO")).map(i => i.isCombo ? Number(i.comboPedidoDias) : diasEncargo(i));
  return dias.length ? " - ⏳ ATENCION: este pedido tiene productos POR ENCARGO (demoran hasta " + Math.max(...dias) + " dias habiles); los que dicen EN STOCK estan disponibles ya" : "";
};
const schemaAvailability = (disp) => disp === "agotado" ? "https://schema.org/OutOfStock" : disp === "pedido" ? "https://schema.org/BackOrder" : "https://schema.org/InStock";
const QUIZ_QUESTIONS = [
{ key: "genero", pregunta: "¿Para quién es el perfume?", opciones: [
{ value: "femenino", label: "Para ella" },
{ value: "masculino", label: "Para él" },
{ value: "unisex", label: "Unisex / no importa" },
]},
{ key: "ocasion", pregunta: "¿Para qué ocasión lo vas a usar más?", opciones: [
{ value: "top_oficina", label: "Día a día / oficina" },
{ value: "top_citas", label: "Salidas de noche" },
{ value: "para_regalar", label: "Es para regalar" },
{ value: "", label: "Un poco de todo" },
]},
{ key: "aroma", pregunta: "¿Qué tipo de aroma te gusta más?", opciones: [
{ value: "dulce", label: "Dulce y goloso (vainilla, caramelo, frutal)" },
{ value: "amaderado", label: "Amaderado e intenso (oud, cuero, especias)" },
{ value: "fresco", label: "Fresco y cítrico (verde, marino, cítricos)" },
{ value: "floral", label: "Floral suave (rosas, jazmín, flores blancas)" },
]},
{ key: "tipo", pregunta: "¿Preferís perfumes de diseñador o árabes?", opciones: [
{ value: "disenador", label: "Diseñador (marcas clásicas)" },
{ value: "arabe", label: "Árabes (más intensos y duraderos)" },
{ value: "", label: "Me da igual, quiero el mejor match" },
]},
];
const AROMA_KEYWORDS = {
dulce: ["vainilla", "dulce", "caramelo", "gourmand", "frutal", "chocolate", "miel", "praline", "azucar"],
amaderado: ["amaderado", "madera", "oud", "cuero", "especia", "especiado", "ambar", "sandalo", "tabaco"],
fresco: ["fresco", "citrico", "citricos", "marino", "acuatico", "verde", "menta", "bergamota"],
floral: ["floral", "flores", "rosa", "jazmin", "azahar", "peonia", "lavanda"],
};
const MAX_CART_QTY = 20;
// Para cantidades cargadas (localStorage/Firestore) o sumadas: nunca menos de 1 ni mas del maximo.
const clampQty = (q) => { const n = Number(q); if (!Number.isFinite(n) || n < 1) return 1; return Math.min(Math.floor(n), MAX_CART_QTY); };
// Para +/- en el carrito: solo topea el maximo, deja pasar 0 o negativos para poder quitar el producto.
const capQtyDelta = (q) => { const n = Number(q); if (!Number.isFinite(n)) return 0; return Math.min(Math.floor(n), MAX_CART_QTY); };
const CLOUDINARY_CLOUD_NAME = "z16tezzd"; const CLOUDINARY_UPLOAD_PRESET = "g8dzs4pn"; const TAG_OPTIONS = [{ key: "cosmeticos", label: "Cosmeticos" }, { key: "mas_vendidos", label: "Mas vendidos" }, { key: "novedades", label: "Novedades" }, { key: "larga_duracion", label: "Larga duracion" }, { key: "para_regalar", label: "Para regalar" }, { key: "top_invierno", label: "Top invierno" }, { key: "top_verano", label: "Top verano" }, { key: "top_oficina", label: "Top oficina" }, { key: "top_citas", label: "Top citas" }, { key: "tendencia_floral_frutal", label: "Tendencia: Floral frutal" }, { key: "tendencia_gourmand_tostado", label: "Tendencia: Gourmand tostado" }, { key: "tendencia_verde_te", label: "Tendencia: Verde / Te" }, { key: "tendencia_almizclado_piel", label: "Tendencia: Almizclado piel" }, { key: "tendencia_gourmand_oscuro", label: "Tendencia: Gourmand oscuro" }];
const shuffleArray = (arr) => {
const a = [...arr];
for (let i = a.length - 1; i > 0; i--) {
const j = Math.floor(Math.random() * (i + 1));
[a[i], a[j]] = [a[j], a[i]];
}
return a;
};
// Categorias que el admin puede elegir para mostrar primero en el catalogo
// (panel "Orden del catalogo"). El value combina el campo del producto y el
// valor a priorizar, separados por ":".
const CATALOG_ORDER_CATEGORIES = [
{ value: "temporada:verano", label: "Verano" },
{ value: "temporada:invierno", label: "Invierno" },
{ value: "temporada:todo_anio", label: "Todo el ano" },
{ value: "genero:masculino", label: "Hombre" },
{ value: "genero:femenino", label: "Mujer" },
{ value: "genero:unisex", label: "Unisex" },
{ value: "tipoPerfume:arabe", label: "Arabes" },
{ value: "tipoPerfume:disenador", label: "Disenador" },
{ value: "etiqueta:mas_vendidos", label: "Mas vendidos" },
];

// Portada de Navidad: visor de perfumes estilo "reels". Se desliza vertical para cambiar de perfume
// y horizontal para ver todas las fotos (frente, costado, caja, en mano) de cada uno.
function HeroFeedSlide({ it, near }) {
  const rowRef = useRef(null);
  const [k, setK] = useState(0);
  const onRow = () => { const el = rowRef.current; if (el && el.clientWidth) setK(Math.round(el.scrollLeft / el.clientWidth)); };
  const goPhoto = (d) => { const el = rowRef.current; if (!el) return; const n = Math.max(0, Math.min(it.imgs.length - 1, k + d)); el.scrollTo({ left: n * el.clientWidth, behavior: "smooth" }); };
  const tilt = (e) => { const r = e.currentTarget.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5; e.currentTarget.style.setProperty("--ry", (x * 16) + "deg"); e.currentTarget.style.setProperty("--rx", (-y * 12) + "deg"); };
  const untilt = (e) => { e.currentTarget.style.setProperty("--ry", "0deg"); e.currentTarget.style.setProperty("--rx", "0deg"); };
  return (
    <div className="gs-hf-slide">
      <div className="gs-hf-photos" ref={rowRef} onScroll={onRow}>
        {it.imgs.map((src, j) => (
          <div className="gs-hf-ph" key={j} onMouseMove={tilt} onMouseLeave={untilt}>
            <img src={src} alt={it.name + " - foto " + (j + 1)} loading={near ? "eager" : "lazy"} draggable="false" onError={e => { e.target.style.visibility = "hidden"; }} />
          </div>
        ))}
      </div>
      {it.imgs.length > 1 && (
        <>
          <div className="gs-hf-dots">{it.imgs.map((_, j) => <span key={j} className={j === k ? "on" : ""} />)}</div>
          {k > 0 && <button type="button" className="gs-hf-arr l" aria-label="Foto anterior" onClick={() => goPhoto(-1)}>‹</button>}
          {k < it.imgs.length - 1 && <button type="button" className="gs-hf-arr r" aria-label="Foto siguiente" onClick={() => goPhoto(1)}>›</button>}
        </>
      )}
      <div className="gs-hf-info">
        <div className="gs-hf-name">{it.name}</div>
        <div className="gs-hf-price">{it.price}</div>
        <button type="button" className="gs-hf-cta" onClick={it.onOpen}>Ver perfume</button>
      </div>
    </div>
  );
}
function HeroFeed({ items }) {
  const feedRef = useRef(null);
  const [cur, setCur] = useState(0);
  if (!items || items.length === 0) return <div className="gs-hf" aria-hidden="true"><div className="gs-hf-feed" /></div>;
  const onScroll = () => { const el = feedRef.current; if (el && el.clientHeight) setCur(Math.round(el.scrollTop / el.clientHeight)); };
  const go = (d) => { const el = feedRef.current; if (!el) return; const n = Math.max(0, Math.min(items.length - 1, cur + d)); el.scrollTo({ top: n * el.clientHeight, behavior: "smooth" }); };
  return (
    <div className="gs-hf">
      <div className="gs-hf-feed" ref={feedRef} onScroll={onScroll}>
        {items.map((it, i) => <HeroFeedSlide key={it.id} it={it} near={Math.abs(i - cur) <= 1} />)}
      </div>
      <div className="gs-hf-tag">✅ En stock</div>
      <div className="gs-hf-count">{cur + 1} / {items.length}</div>
      <div className="gs-hf-vnav">
        <button type="button" aria-label="Perfume anterior" disabled={cur === 0} onClick={() => go(-1)}>▲</button>
        <button type="button" aria-label="Perfume siguiente" disabled={cur === items.length - 1} onClick={() => go(1)}>▼</button>
      </div>
      <div className="gs-hf-hint">↕ Deslizá para ver más perfumes · ↔ más fotos de cada uno</div>
    </div>
  );
}

// Cuenta regresiva grande de la portada (solo compu). Tiene su propio reloj de 1 segundo.
function HeroCountdown({ target, label }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const diff = (Number(target) || 0) - now;
  if (!(diff > 0)) return null;
  const d = Math.floor(diff / 86400000), h = Math.floor((diff % 86400000) / 3600000), m = Math.floor((diff % 3600000) / 60000), sec = Math.floor((diff % 60000) / 1000);
  const p2 = (n) => String(n).padStart(2, "0");
  return (
    <div className="gs-hn-cd" role="timer" aria-label={label}>
      <div className="gs-hn-cd-l">{label}</div>
      <div className="gs-hn-cd-b">
        <div><b>{d}</b><small>Días</small></div>
        <div><b>{p2(h)}</b><small>Horas</small></div>
        <div><b>{p2(m)}</b><small>Min</small></div>
        <div><b>{p2(sec)}</b><small>Seg</small></div>
      </div>
    </div>
  );
}

// ---- Combos (packs con precio especial, cargados desde el admin) ----
const COMBO_VACIO = { nombre: "", tipo: "perfumes", descripcion: "", items: [], precioCombo: "", precioLista: "", fotos: [], incluye: "", etiqueta: "", orden: "", envioGratis: false, agotado: false };
const COMBO_TIPOS = [["perfumes", "Perfumes"], ["decants", "Decants"], ["regalo", "Regalos"]];

function ComboCard({ c, fotos, lineas, lista, ahorro, pct, fmt, opt, onAdd }) {
  const ref = useRef(null);
  const [idx, setIdx] = useState(0);
  const total = fotos.length;
  const onScroll = () => { const el = ref.current; if (el && el.clientWidth) { const n = Math.round(el.scrollLeft / el.clientWidth); if (n !== idx) setIdx(n); } };
  const go = (d) => { const el = ref.current; if (!el) return; const n = Math.max(0, Math.min(total - 1, idx + d)); el.scrollTo({ left: n * el.clientWidth, behavior: "smooth" }); setIdx(n); };
  const nombres = lineas.map(l => l.nombre);
  const verTodos = nombres.slice(0, 4);
  return (
    <div className="gs-cb-card">
      <div className="gs-cb-ph">
        <div className="gs-cb-photos" ref={ref} onScroll={onScroll}>
          {total === 0 ? <div className="gs-cb-noimg">🎁</div> : fotos.map((u, i) => (
            <img key={u + i} src={opt(u, "m")} alt={c.nombre + (total > 1 ? " - foto " + (i + 1) : "")} loading={i === 0 ? "eager" : "lazy"} decoding="async" onError={e => { e.currentTarget.style.visibility = "hidden"; }} />
          ))}
        </div>
        {c.etiqueta ? <span className="gs-cb-tag">{c.etiqueta}</span> : null}
        {pct > 0 ? <span className="gs-cb-pct">-{pct}%</span> : null}
        {total > 1 && <>
          <button type="button" className="gs-cb-arr l" aria-label="Foto anterior" onClick={() => go(-1)} disabled={idx === 0}>‹</button>
          <button type="button" className="gs-cb-arr r" aria-label="Foto siguiente" onClick={() => go(1)} disabled={idx === total - 1}>›</button>
          <div className="gs-cb-dots">{fotos.map((_, i) => <i key={i} className={i === idx ? "on" : ""} />)}</div>
        </>}
        {c.agotado ? <div className="gs-cb-sold">AGOTADO</div> : null}
      </div>
      <div className="gs-cb-body">
        <div className="gs-cb-name">{c.nombre}</div>
        {c.descripcion ? <div className="gs-cb-desc">{c.descripcion}</div> : null}
        {!c.descripcion && (verTodos.length > 0 || c.incluye) && (
          <ul className="gs-cb-list">
            {verTodos.slice(0, 3).map((n, i) => <li key={i}>{n}</li>)}
            {nombres.length > 3 && <li>+ {nombres.length - 3} más</li>}
          </ul>
        )}
        {c.incluye ? <div className="gs-cb-inc">🎁 {c.incluye}</div> : null}
        {c.envioGratis ? <div className="gs-cb-ship">🚚 Envío gratis a todo el país</div> : null}
        <div className="gs-cb-price">
          {lista > 0 && lista > (Number(c.precioCombo) || 0) && <div className="old">{fmt(lista)}</div>}
          <div className="now">{fmt(c.precioCombo)}</div>
          {ahorro > 0 && <div className="save">Ahorrás {fmt(ahorro)}</div>}
        </div>
        <button type="button" className="gs-cb-btn" disabled={!!c.agotado} onClick={onAdd}>{c.agotado ? "Agotado" : "Agregar al carrito"}</button>
      </div>
    </div>
  );
}

// Fila horizontal que avanza sola, muy despacio (unos 12 px por segundo). Se frena al pasar el mouse, tocar o
// arrastrar, y al llegar al final espera unos segundos y vuelve al principio. Respeta "reducir movimiento".
// Texto largo recortado con "Ver mas" (notas olfativas y descripcion de la ficha)
function TextoRecortable({ text, lines = 3, style }) {
  const [open, setOpen] = useState(false);
  const t = String(text || "");
  const largo = t.length > lines * 38;
  return (
    <div>
      <div style={{ ...style, ...(open || !largo ? {} : { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{t}</div>
      {largo && <button type="button" onClick={() => setOpen(o => !o)} style={{ background: "none", border: "none", color: "#d4af37", fontSize: "13px", fontWeight: 700, padding: "6px 0 0", cursor: "pointer" }}>{open ? "Ver menos ▲" : "Ver más ▾"}</button>}
    </div>
  );
}
function NotasChips({ text }) {
  const partes = String(text || "").split(/[,;·\n]+/).map(x => x.trim()).filter(Boolean);
  return <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "2px" }}>{partes.map((n, i) => <span key={i} style={{ background: "rgba(212,175,55,0.12)", border: "1px solid rgba(212,175,55,0.45)", color: "#f5e3a1", borderRadius: "999px", padding: "4px 11px", fontSize: "12.5px", fontWeight: 600 }}>{n}</span>)}</div>;
}
// Notas cortas para mostrar directo en la tarjeta y en la ficha (sin abrir "Descubri...").
const NOTAS_CONOCIDAS = ["bergamota","limón","naranja sanguina","naranja","mandarina","pomelo","lima","yuzu","manzana","pera","durazno","melocotón","maracuyá","frambuesa","frutilla","fresa","grosella negra","cassis","ananá","piña","coco","mango","lichi","cereza","ciruela","higo","dátil","melón","sandía","mora","arándano","frutas rojas","jengibre","cardamomo","canela","clavo de olor","pimienta rosa","pimienta negra","pimienta","azafrán","nuez moscada","anís","menta","albahaca","salvia","lavanda","geranio","romero","enebro","tomillo","flor de azahar","azahar","jazmín","rosa","lirio de los valles","lirio","iris","peonía","tuberosa","ylang ylang","magnolia","violeta","orquídea","fresia","gardenia","heliotropo","flores blancas","vainilla","haba tonka","caramelo","miel","chocolate","cacao","café","praliné","almendra","avellana","ámbar","almizcle","sándalo","pachulí","cedro","vetiver","oud","cuero","tabaco","incienso","mirra","benjuí","ládano","musgo de roble","musgo","maderas","madera","ambroxan","akigalawood","notas marinas","sal marina","algodón de azúcar","cítricos"];
const normNota = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const extraerNotas = (texto) => {
  const t = String(texto || "");
  if (!t.trim()) return [];
  // 1) Formato "Notas de salida: a, b. Notas de corazon: c..."
  if (/notas?\s+de\s+(salida|cabeza|coraz|fondo|base)/i.test(t)) {
    const trozos = t.split(/notas?\s+de\s+(?:salida|cabeza|coraz[oó]n|fondo|base)\s*:?/i).slice(1);
    const l = [];
    trozos.forEach(tr => tr.split(/,|;|\.|\s+y\s+|\s-\s|\n/).map(x => x.replace(/^[\s\-•]+/, "").trim()).filter(x => x && x.length <= 28).slice(0, 3).forEach(x => l.push(cap1(x))));
    if (l.length) return [...new Set(l)].slice(0, 8);
  }
  // 2) Lista corta separada por comas
  if (t.length <= 140 && !/[.:]/.test(t)) return [...new Set(t.split(/[,;·\n]+/).map(x => x.trim()).filter(x => x && x.length <= 28).map(cap1))].slice(0, 8);
  // 3) Texto corrido: se buscan las notas conocidas en el orden en que aparecen
  const n = normNota(t); const usados = []; const hallados = [];
  [...NOTAS_CONOCIDAS].sort((a, b) => b.length - a.length).forEach(nota => {
    const k = normNota(nota);
    const re = new RegExp("(^|[^a-z])" + k.replace(/ /g, "\\s+") + "(?![a-z])", "g");
    let m;
    while ((m = re.exec(n))) {
      const ini = m.index + m[1].length; const fin = ini + k.length;
      if (usados.some(([a, b]) => ini < b && fin > a)) continue;
      usados.push([ini, fin]); hallados.push({ ini, nota });
      break;
    }
  });
  return hallados.sort((a, b) => a.ini - b.ini).map(h => cap1(h.nota)).slice(0, 8);
};
const notasChipsDe = (p) => {
  const split = (t) => String(t || "").split(/[,;·\n]+/).map(x => x.trim()).filter(x => x && x.length <= 28);
  let l = [...split(p.notasSalida), ...split(p.notasCorazon), ...split(p.notasFondo)].map(cap1);
  if (l.length === 0) l = extraerNotas(p.notas);
  return [...new Set(l)].slice(0, 8);
};
const notasEsCorto = (t) => { const x = String(t || ""); return x.length <= 90 && !/[.:]/.test(x); };

function CarruselLento({ className, children, velocidad = 12 }) {
  const ref = useRef(null);
  const pausa = useRef(false);
  const timer = useRef(null);
  const frenar = (ms) => { pausa.current = true; clearTimeout(timer.current); timer.current = setTimeout(() => { pausa.current = false; }, ms); };
  useEffect(() => {
    let reducir = false;
    try { reducir = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
    if (reducir) return;
    let raf = 0, last = 0, pos = 0, dir = 1, espera = 2500;
    const paso = (t) => {
      const el = ref.current;
      const dt = last ? Math.min(t - last, 100) : 0;
      last = t;
      if (el && dt && !pausa.current && !document.hidden) {
        const max = el.scrollWidth - el.clientWidth;
        if (max > 4) {
          if (Math.abs(el.scrollLeft - pos) > 2) pos = el.scrollLeft;
          if (espera > 0) { espera -= dt; }
          else {
            pos += (velocidad * dt / 1000) * dir;
            if (pos >= max) { pos = max; dir = -1; espera = 3500; }
            else if (pos <= 0) { pos = 0; dir = 1; espera = 3500; }
            el.scrollLeft = pos;
          }
        }
      }
      raf = requestAnimationFrame(paso);
    };
    raf = requestAnimationFrame(paso);
    return () => { cancelAnimationFrame(raf); clearTimeout(timer.current); };
  }, [velocidad]);
  return <div className={className} ref={ref} onMouseEnter={() => frenar(1000000)} onMouseLeave={() => frenar(1500)} onTouchStart={() => frenar(12000)} onWheel={() => frenar(6000)}>{children}</div>;
}

// Guirnalda de luces navidenas (solo decoracion, CSS puro).
const GS_XM_COLORS = ["#ff4b4b", "#ffd24a", "#4bd36a", "#4aa8ff", "#ff7ad9"];
function XmasLights({ extra }) {
  return (
    <div className={"gs-xm-lights" + (extra ? " " + extra : "")} aria-hidden="true">
      {Array.from({ length: 36 }).map((_, i) => <i key={i} style={{ "--c": GS_XM_COLORS[i % 5], animationDelay: ((i * 7) % 11) * 0.23 + "s" }} />)}
    </div>
  );
}

export default function App() {
const [page, setPage] = useState(() => {
const path = window.location.pathname;
if (path === "/admin-login" || path === "/admin-login/") return "adminLogin";
if (path === "/devoluciones" || path === "/devoluciones/") return "devoluciones";
if (path === "/confianza" || path === "/confianza/") return "confianza";
if (path === "/opinar" || path === "/opinar/") return "opinar";
if (path === "/blog" || path === "/blog/") return "blog";
if (path.startsWith("/blog/")) return "blogPost";
return "home";
});
// Si la URL inicial es "/blog/<slug>", guardamos el slug UNA sola vez para
// abrir esa nota apenas se terminen de cargar las notas del blog (mismo
// truco que initialDeepLinkPidRef con los productos).
const initialBlogSlugRef = useRef((() => {
const m = window.location.pathname.match(/^\/blog\/([^/]+)\/?$/);
return m ? decodeURIComponent(m[1]) : null;
})());
const [isMobileHero, setIsMobileHero] = useState(() => typeof window !== "undefined" && window.innerWidth <= 700);
const [products, setProducts] = useState([]);  const [productsLoading, setProductsLoading] = useState(true);
const [resenas, setResenas] = useState([]);
const [resenaForm, setResenaForm] = useState({ nombre: "", ciudad: "", estrellas: "5", texto: "", foto: "" });
const [resenaSaving, setResenaSaving] = useState(false);
const [resenaUploading, setResenaUploading] = useState(false);
// Reseñas que dejan los clientes ellos mismos desde el link publico "/opinar"
// (a diferencia de resenaForm, que es el formulario que usa el ADMIN para
// cargar una resena manualmente). Estas quedan en estado "pendiente" hasta
// que el admin las aprueba desde el panel.
const [opinionForm, setOpinionForm] = useState({ nombre: "", ciudad: "", estrellas: "5", texto: "", foto: "" });
const [opinionUploading, setOpinionUploading] = useState(false);
const [opinionSaving, setOpinionSaving] = useState(false);
const [opinionSent, setOpinionSent] = useState(false);
const [opinionError, setOpinionError] = useState("");
// --- Blog (notas de contenido para SEO: guias de compra, notas olfativas, etc) ---
const [blogPosts, setBlogPosts] = useState([]);
const [blogForm, setBlogForm] = useState({ titulo: "", slug: "", resumen: "", contenido: "", imagen: "", categoria: "guia-compra", publicado: false });
const [editingBlogSlug, setEditingBlogSlug] = useState(null);
const [blogSaving, setBlogSaving] = useState(false);
const [blogUploading, setBlogUploading] = useState(false);
const [selectedBlogPost, setSelectedBlogPost] = useState(null);
// Panel admin: generar/enviar el link de "dejanos tu opinion" a un cliente puntual.
const [reviewRequestName, setReviewRequestName] = useState("");
const [reviewRequestPhone, setReviewRequestPhone] = useState("");
// Panel admin: clientes con puntos/credito de fidelizacion sin canjear, para
// mandarles un recordatorio por WhatsApp (se carga solo si isAdmin, ver mas abajo).
const [customersWithPoints, setCustomersWithPoints] = useState([]);
// Panel admin: carritos abandonados (clientes logueados con productos en el
// carrito hace rato sin comprar), para poder escribirles por WhatsApp igual
// que con los puntos sin usar. customersByUid junta nombre/telefono de
// puntosClientes (unico lugar donde ya se guardan esos datos) para cualquier
// cliente, no solo los que tienen 300+ puntos.
const [customersByUid, setCustomersByUid] = useState({});
const [abandonedCartsRaw, setAbandonedCartsRaw] = useState([]); const [visitorCartsRaw, setVisitorCartsRaw] = useState([]);
const [tickerProducts, setTickerProducts] = useState([]);
const [cart, setCart] = useState(() => {
  try {
    const parsed = JSON.parse(localStorage.getItem("carritoEsencia") || "[]");
    return Array.isArray(parsed) ? parsed.map(i => ({ ...i, qty: clampQty(i.qty) })) : [];
  } catch { return []; }
});
const [showCart, setShowCart] = useState(false);
const [addedKey, setAddedKey] = useState(null);
const flashAdded = (k) => { setAddedKey(k); setTimeout(() => setAddedKey(cur => cur === k ? null : cur), 1400); };
const [adminTab, setAdminTabRaw] = useState(() => { try { return localStorage.getItem("adminTabEsencia") || "inicio"; } catch { return "inicio"; } });
const setAdminTab = (t) => { setAdminTabRaw(t); try { localStorage.setItem("adminTabEsencia", t); } catch {} try { window.scrollTo({ top: 0 }); } catch {} };
const [adminSub, setAdminSub] = useState({ productos: "lista", marketing: "banner", clientes: "resenas" });
const [cyberIdsForm, setCyberIdsForm] = useState(null);
const [cyberSearch, setCyberSearch] = useState("");
const [cyberSaving, setCyberSaving] = useState(false);
const [ajustePct, setAjustePct] = useState("4");
const [ajustePaso, setAjustePaso] = useState("100");
const [ajusteConfirm, setAjusteConfirm] = useState("");
const [ajusteBusy, setAjusteBusy] = useState(false);
const [ajusteProg, setAjusteProg] = useState({ done: 0, total: 0 });
const [ajusteResultado, setAjusteResultado] = useState(null);
const [consultaModal, setConsultaModal] = useState(null);
const [consultaNombre, setConsultaNombre] = useState("");
const [consultaTelefono, setConsultaTelefono] = useState("");
const [consultaError, setConsultaError] = useState("");
const [consultaEnviando, setConsultaEnviando] = useState(false);
const [adminPass, setAdminPass] = useState("");
const [adminError, setAdminError] = useState("");
const [isAdmin, setIsAdmin] = useState(false);
const [filter, setFilter] = useState("todos");
const [searchQuery, setSearchQuery] = useState("");
const [searchOpen, setSearchOpen] = useState(false);
const PAGE_SIZE = 24;
const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
const [sortBy, setSortBy] = useState("relevancia");
const [advFilterOpen, setAdvFilterOpen] = useState(false);
  const [tagFiltersOpen, setTagFiltersOpen] = useState(false);
const [recentlyViewedOpen, setRecentlyViewedOpen] = useState(false);
const [filterMarca, setFilterMarca] = useState("");
const [filterPrecioMin, setFilterPrecioMin] = useState("");
const [filterPrecioMax, setFilterPrecioMax] = useState("");
const [filterDuracion, setFilterDuracion] = useState("");
const [filterNotas, setFilterNotas] = useState("");
const [filterAroma, setFilterAroma] = useState("");
const [filterTemporada, setFilterTemporada] = useState("");
const [filterGenero, setFilterGenero] = useState("");
const [filterTipo, setFilterTipo] = useState("");
const [assistantOpen, setAssistantOpen] = useState(false);
const [assistantChat, setAssistantChat] = useState([{ from: "bot", text: "Hola! Soy el asistente virtual de Esencia Perfumeria. Elegi una opcion para que te ayude:" }]);
const [promoCode, setPromoCode] = useState(""); const [customerPhone, setCustomerPhone] = useState(() => { try { return localStorage.getItem("telefonoEsencia") || ""; } catch { return ""; } }); const [customerName, setCustomerName] = useState(() => { try { return localStorage.getItem("nombreEsencia") || ""; } catch { return ""; } }); const [customerStreet, setCustomerStreet] = useState(() => { try { return localStorage.getItem("calleEsencia") || localStorage.getItem("direccionEsencia") || ""; } catch { return ""; } }); const [customerLocality, setCustomerLocality] = useState(() => { try { return localStorage.getItem("localidadEsencia") || ""; } catch { return ""; } }); const [customerReference, setCustomerReference] = useState(() => { try { return localStorage.getItem("referenciaEsencia") || ""; } catch { return ""; } }); const [checkoutError, setCheckoutError] = useState(""); const [customerPoints, setCustomerPoints] = useState(null); const [pointsLoading, setPointsLoading] = useState(false); const [redeemPoints, setRedeemPoints] = useState(false);
// Arma el string final de direccion a partir de los campos separados (calle,
// localidad, referencia) para los mensajes de WhatsApp y el registro en
// Firestore, sin tener que tocar todos los lugares que ya esperan un solo
// string de "direccion" (CSV del admin, panel de pedidos, etc).
const composeAddress = () => {
  const parts = [customerStreet.trim(), customerLocality.trim()].filter(Boolean);
  let addr = parts.join(", ");
  if (customerReference.trim()) addr += " (Ref: " + customerReference.trim() + ")";
  return addr;
};
const [isGift, setIsGift] = useState(false); const [giftMessage, setGiftMessage] = useState(""); const [hideGiftPrice, setHideGiftPrice] = useState(false); const [giftWrap, setGiftWrap] = useState(false);
const [paymentMethod, setPaymentMethod] = useState(() => { try { const g = localStorage.getItem("pagoEsencia"); return (g === "transferencia" || g === "efectivo" || (g === "nave" && NAVE_ENABLED)) ? g : "transferencia"; } catch { return "transferencia"; } }); const [paymentTouched, setPaymentTouched] = useState(() => { try { return !!localStorage.getItem("pagoEsencia"); } catch { return false; } }); const [showBenefits, setShowBenefits] = useState(false); const formStartedRef = useRef(false); const [quickSheet, setQuickSheet] = useState(null); const [quickSheetError, setQuickSheetError] = useState(""); // "transferencia" | "efectivo" - obligatorio elegir antes de pedir por WhatsApp
const [showQuiz, setShowQuiz] = useState(false);
const [quizStep, setQuizStep] = useState(0);
const [quizAnswers, setQuizAnswers] = useState({ genero: "", ocasion: "", aroma: "", tipo: "" });
const [user, setUser] = useState(null);
const [referralCode, setReferralCode] = useState("");
const [referralCredit, setReferralCredit] = useState(0);
const [referralPendingIds, setReferralPendingIds] = useState([]);
const [referralInput, setReferralInput] = useState("");
const [redeemReferralCredit, setRedeemReferralCredit] = useState(false);
const [showAccountModal, setShowAccountModal] = useState(false);
const [accountMode, setAccountMode] = useState("login");
const [accountEmail, setAccountEmail] = useState("");
const [accountPassword, setAccountPassword] = useState("");
const [accountError, setAccountError] = useState("");
const [accountBusy, setAccountBusy] = useState(false);
const [editingId, setEditingId] = useState(null);
const [form, setForm] = useState({
nombre: "",
precio: "",
precioOriginal: "",
descripcion: "",
imageUrl: "",
foto2: "",
foto3: "",
fotoMano: "",
fotoCaja: "",
videoUrl: "",
disponibilidad: "stock",
diasHabiles: "3",
categoria: "perfume",
marca: "",
genero: "",
temporada: "",
tipoPerfume: "",
duracion: "",
notas: "",
notasSalida: "", notasCorazon: "", notasFondo: "",
inspiradoEn: "",
similitud: "", stockBajo: "", etiquetas: [], precioDecant5: "", precioDecant10: ""
});
const [uploading, setUploading] = useState(false);
const [uploadMsg, setUploadMsg] = useState("");
const [uploadingField, setUploadingField] = useState(null);
const [showBulkUpload, setShowBulkUpload] = useState(false);
const [adminProductSearch, setAdminProductSearch] = useState("");
const [showAdminProductsList, setShowAdminProductsList] = useState(false);
const [adminLF, setAdminLF] = useState("disponibles");
const [adminCat, setAdminCat] = useState("todas");
const [adminMarca, setAdminMarca] = useState("");
const [adminSort, setAdminSort] = useState("nuevos");
const [adminSel, setAdminSel] = useState({});
const [adminEdit, setAdminEdit] = useState({});
const [adminLimit, setAdminLimit] = useState(50);
const [adminBusy, setAdminBusy] = useState(false);
const [adminMsg, setAdminMsg] = useState("");
const [adminPct, setAdminPct] = useState("");
const stockProcesandoRef = useRef(false);
const [bannerForm, setBannerForm] = useState(null);
const [bannerSaving, setBannerSaving] = useState(false);
const [catalogOrderForm, setCatalogOrderForm] = useState(null);
const [catalogOrderSaving, setCatalogOrderSaving] = useState(false);
const [catalogManualSearch, setCatalogManualSearch] = useState("");
const [cupones, setCupones] = useState([]);
const [cuponForm, setCuponForm] = useState({ codigo: "", tipo: "porcentaje", valor: "", minCompra: "", fechaExpiracion: "" });
const [cuponSaving, setCuponSaving] = useState(false);
const [newsletterEmail, setNewsletterEmail] = useState("");
const [newsletterSaving, setNewsletterSaving] = useState(false);
const [newsletterSubs, setNewsletterSubs] = useState([]);
// Popup de bienvenida con descuento a cambio del email: se muestra una sola
// vez por navegador (localStorage), a los pocos segundos de entrar, para que
// sumarse a la lista se sienta como parte de la visita y no como una molestia
// apenas se carga la pagina.
const [welcomePopupOpen, setWelcomePopupOpen] = useState(false);
const [welcomePopupPhone, setWelcomePopupPhone] = useState("");
const [welcomePopupSaving, setWelcomePopupSaving] = useState(false);
const [welcomePopupDone, setWelcomePopupDone] = useState(false);
const WELCOME_COUPON_CODE = "BIENVENIDO05";
const [reviewNoticeIdx, setReviewNoticeIdx] = useState(null);
const [showCartReminder, setShowCartReminder] = useState(false);
const [pedidos, setPedidos] = useState([]);
const [hoverVentaDia, setHoverVentaDia] = useState(null);
const [hoverVentaMes, setHoverVentaMes] = useState(null);
// El banner y el orden del catalogo son documentos especiales guardados en la
// coleccion "productos" (mismas reglas de Firestore que ya existen: lectura
// publica, escritura solo admin), pero se leen con su propio listener en vez
// de buscarlos dentro de "products": esa lista viene de una consulta con
// orderBy("createdAt"), y Firestore excluye de un orderBy cualquier documento
// que no tenga ese campo (estos documentos de configuracion no lo tienen), asi
// que nunca aparecian ahi aunque se hubieran guardado bien.
const [bannerLoaded, setBannerLoaded] = useState(false);
const [bannerConfig, setBannerConfig] = useState(() => {
try { const c = localStorage.getItem("esencia_banner_cache"); return c ? JSON.parse(c) : null; } catch (e) { return null; }
});
const [catalogOrderConfig, setCatalogOrderConfig] = useState(null);
// Combos y ofertas: dos mecanismos independientes.
// 1) Descuento automatico por cantidad de perfumes (config en "_site_perfume_combo",
//    mismo documento-configuracion que el banner/orden del catalogo): el admin
//    prende/apaga y ajusta el minimo y el porcentaje sin tocar codigo.
// 2) Combos armados a mano (coleccion "combos"): packs de 2+ productos existentes
//    con un precio especial fijo, que se muestran como una oferta armada.
const [perfumeComboConfig, setPerfumeComboConfig] = useState(null);
const [perfumeComboForm, setPerfumeComboForm] = useState(null);
const [perfumeComboSaving, setPerfumeComboSaving] = useState(false);
const [combos, setCombos] = useState([]);
const [comboForm, setComboForm] = useState(COMBO_VACIO);
const [comboTab, setComboTab] = useState("todos");
const [editingComboId, setEditingComboId] = useState(null);
const [comboSaving, setComboSaving] = useState(false);
const [comboSearch, setComboSearch] = useState("");
const [comboUploading, setComboUploading] = useState(false);
const [imgurMigrating, setImgurMigrating] = useState(false);
const [imgurMigrationProgress, setImgurMigrationProgress] = useState({ done: 0, total: 0 });
const [imgurMigrationLog, setImgurMigrationLog] = useState([]);
const [bannerDismissed, setBannerDismissed] = useState(() => {
  try { return sessionStorage.getItem("esenciaBannerDismissed") === "1"; } catch { return false; }
});
const [nowTick, setNowTick] = useState(() => Date.now());
const cyberOn = nowTick >= CYBER.inicio && nowTick < CYBER.fin;
// La portada con el diseno nuevo (visor de perfumes, medios de pago, etc.) queda fija todo el ano.
const navidadOn = true;
// Adornos y textos de Navidad (luces, bolitas, banner rojo, cuenta regresiva): solo entre NAVIDAD.inicio y NAVIDAD.fin.
const festivoOn = nowTick >= NAVIDAD.inicio && nowTick < NAVIDAD.fin;
const navidadEnvioOk = nowTick < NAVIDAD.ultimoPedido;
const navidadPasada = nowTick >= NAVIDAD.pasada;
useEffect(() => {
  const t = setInterval(() => setNowTick(Date.now()), 60000);
  return () => clearInterval(t);
}, []);
const [bulkRows, setBulkRows] = useState([]);
const [bulkImagesCount, setBulkImagesCount] = useState(0);
const [bulkPublishing, setBulkPublishing] = useState(false);
const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
const [bulkResults, setBulkResults] = useState([]);
const bulkFilesRef = useRef({});
const bulkCsvInputRef = useRef(null);
const bulkImagesInputRef = useRef(null);
const fileInputRef = useRef(null);
const foto2Ref = useRef(null);
const foto3Ref = useRef(null);
const fotoManoRef = useRef(null);
const fotoCajaRef = useRef(null);
const videoRef = useRef(null);
const [selectedProduct, setSelectedProduct] = useState(null);
const [modalActiveImg, setModalActiveImg] = useState(null);
const [showAllPhotos, setShowAllPhotos] = useState(false);
const [showFullInfo, setShowFullInfo] = useState(false);
const [showSimilarInfo, setShowSimilarInfo] = useState(false);
const [toast, setToast] = useState("");
const toastTimerRef = useRef(null);
const showToast = (msg) => {
setToast(msg);
if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
toastTimerRef.current = setTimeout(() => setToast(""), 2200);
};
// Popup de bienvenida: aparece una sola vez por navegador (se marca en
// localStorage apenas se muestra, sea que el visitante despues se suscriba o
// lo cierre) a los 4 segundos de entrar, asi no tapa lo primero que carga.
useEffect(() => {
try {
if (localStorage.getItem("welcomePopupShown")) return;
} catch {}
const t = setTimeout(() => {
setWelcomePopupOpen(true);
try { localStorage.setItem("welcomePopupShown", "1"); } catch {}
}, 4000);
return () => clearTimeout(t);
}, []);
// Recordatorio de carrito pendiente: si la persona vuelve al sitio (o
// recarga la pagina) y todavia tiene productos guardados en el carrito
// (localStorage, ver "cart" arriba), se lo recordamos con un cartelito
// discreto y un boton para retomarlo. Antes era una sola vez por visita
// (sessionStorage, se perdia al cerrar la pestana): ahora es una vez por
// dia (localStorage con la fecha), asi alguien que se va y vuelve otro dia
// con el mismo carrito sin comprar tambien recibe el recordatorio, en vez
// de perderlo silenciosamente para siempre despues de la primera visita.
useEffect(() => {
if (cart.length === 0) return;
try {
const today = new Date().toISOString().slice(0, 10);
if (localStorage.getItem("cartReminderShownDate") === today) return;
} catch {}
const showT = setTimeout(() => {
setShowCartReminder(true);
try { localStorage.setItem("cartReminderShownDate", new Date().toISOString().slice(0, 10)); } catch {}
}, 2500);
const hideT = setTimeout(() => setShowCartReminder(false), 10500);
return () => { clearTimeout(showT); clearTimeout(hideT); };
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
// Aviso de reseña real: prueba social honesta (nunca inventamos compras ni
// contadores falsos). Muestra UNA reseña ya publicada por vez, sin repetir
// dentro de la misma visita (se guarda el indice en sessionStorage), asi
// quien esta mirando el catalogo ve que hay gente real conforme con su pedido.
useEffect(() => {
const publicadas = resenas.filter(r => r.estado !== "pendiente" && r.texto);
if (publicadas.length === 0) return;
let seen = 0;
try { seen = Number(sessionStorage.getItem("reviewNoticeSeen") || "0"); } catch {}
if (seen >= publicadas.length) return;
let hideT;
const showT = setTimeout(() => {
setReviewNoticeIdx(seen);
try { sessionStorage.setItem("reviewNoticeSeen", String(seen + 1)); } catch {}
hideT = setTimeout(() => setReviewNoticeIdx(null), 7000);
}, 9000);
return () => { clearTimeout(showT); clearTimeout(hideT); };
}, [resenas.length]);
const [favorites, setFavorites] = useState(() => {
try { return JSON.parse(localStorage.getItem("favoritosEsencia") || "[]"); } catch { return []; }
});
// Semilla del orden aleatorio del catalogo: una nueva por visita (sessionStorage),
// asi el mezclado cambia cada vez que alguien entra al sitio, pero se mantiene
// estable mientras esa persona navega (no salta la grilla en cada render).
const [catalogRandomSeed] = useState(() => {
try {
let s = sessionStorage.getItem("catalogRandomSeed");
if (!s) { s = Math.random().toString(36).slice(2) + Date.now(); sessionStorage.setItem("catalogRandomSeed", s); }
return s;
} catch { return Math.random().toString(36).slice(2) + Date.now(); }
});
const toggleFavorite = (id) => {
setFavorites(f => {
const next = f.includes(id) ? f.filter(x => x !== id) : [...f, id];
try { localStorage.setItem("favoritosEsencia", JSON.stringify(next)); } catch {}
return next;
});
};
// Sincronizacion de carrito/favoritos con la cuenta: cartRef/favoritesRef siempre
// reflejan el estado mas reciente (evita usar valores viejos dentro del closure
// del listener de login, que se crea una sola vez al montar el componente).
const cartRef = useRef(cart);
useEffect(() => { cartRef.current = cart; }, [cart]);
const favoritesRef = useRef(favorites);
useEffect(() => { favoritesRef.current = favorites; }, [favorites]);
const mergeCartArrays = (local, remote) => {
const merged = (local || []).map(li => ({ ...li, qty: clampQty(li.qty) }));
(remote || []).forEach(ri => {
const idx = merged.findIndex(li => li.id === ri.id);
// Usamos el maximo (no la suma) para que combinar el mismo carrito varias veces
// (por ejemplo, en cada inicio de sesion) no vaya duplicando la cantidad.
if (idx >= 0) merged[idx] = { ...merged[idx], qty: clampQty(Math.max(merged[idx].qty || 0, ri.qty || 0)) };
else merged.push({ ...ri, qty: clampQty(ri.qty) });
});
return merged;
};
const syncCartFavoritesOnLogin = async (uid) => {
try {
const ref = doc(db, "carritosClientes", uid);
const snap = await getDoc(ref);
if (snap.exists()) {
const data = snap.data();
const mergedFavorites = Array.from(new Set([...(favoritesRef.current || []), ...(data.favoritos || [])]));
const mergedCart = mergeCartArrays(cartRef.current || [], data.carrito || []);
setFavorites(mergedFavorites);
try { localStorage.setItem("favoritosEsencia", JSON.stringify(mergedFavorites)); } catch {}
setCart(mergedCart);
await setDoc(ref, { carrito: mergedCart, favoritos: mergedFavorites, updatedAt: serverTimestamp() }, { merge: true });
} else {
await setDoc(ref, { carrito: cartRef.current || [], favoritos: favoritesRef.current || [], updatedAt: serverTimestamp() }, { merge: true });
}
} catch (e) {
console.error("CART_SYNC_ERROR", e);
}
};
const [recentlyViewed, setRecentlyViewed] = useState(() => {
try { return JSON.parse(localStorage.getItem("vistosEsencia") || "[]"); } catch { return []; }
});
const [notifyPhone, setNotifyPhone] = useState("");
const [notifySubmitting, setNotifySubmitting] = useState(false);
const [notifyDone, setNotifyDone] = useState(false);
const [avisosStock, setAvisosStock] = useState([]);
const handleNotifyStock = async (product) => {
if (!notifyPhone.trim()) { alert("Ingresa tu WhatsApp para avisarte"); return; }
setNotifySubmitting(true);
try {
await addDoc(collection(db, "avisosStock"), {
productId: product.id,
productName: getProductName(product),
telefono: notifyPhone.trim(),
uid: user ? user.uid : null,
email: user ? user.email : null,
estado: "pendiente",
createdAt: serverTimestamp(),
});
setNotifyDone(true);
} catch (e) {
console.error("STOCK_ALERT_ERROR", e);
alert("No pudimos guardar tu aviso. Intenta de nuevo en unos minutos.");
}
setNotifySubmitting(false);
};

useEffect(() => {
  try { localStorage.setItem("carritoEsencia", JSON.stringify(cart)); } catch {}
}, [cart]);

useEffect(() => {
  try { localStorage.setItem("nombreEsencia", customerName); } catch {}
}, [customerName]);

// Medicion del embudo de compra (Google Analytics): ayuda a ver en que paso se
// traba la gente. No cambia nada de lo que ve el cliente.
const trackEv = (name, params) => { try { if (window.gtag) window.gtag("event", name, params || {}); } catch (e) {} };
const trackFormStart = () => { if (formStartedRef.current) return; formStartedRef.current = true; trackEv("checkout_form_start", {}); };
const choosePayment = (m) => {
  setPaymentMethod(m); setPaymentTouched(true);
  try { localStorage.setItem("pagoEsencia", m); } catch (e) {}
  trackEv("add_payment_info", { payment_type: m });
};
const irAlErrorDelCarrito = () => {
  setTimeout(() => { try { const el = document.getElementById("gs-envio-datos"); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {} }, 80);
};
useEffect(() => { if (promoCode.trim() || referralInput.trim() || isGift || (user && customerPoints > 0)) setShowBenefits(true); }, [promoCode, referralInput, isGift, user, customerPoints]);
useEffect(() => { if (showCart) trackEv("cart_open", { items: cart.reduce((a, i) => a + i.qty, 0) }); }, [showCart]);

// Actualizacion automatica: una pestana abierta hace horas sigue con el codigo viejo. Al volver a la
// pestana se compara el archivo principal publicado con el que esta corriendo; si hay uno nuevo se
// recarga sola (el carrito y los datos quedan guardados en el celular). Si el cliente esta en pleno
// carrito, consulta o pedido, no se lo interrumpe: aparece un aviso con boton "Actualizar".
const [hayVersionNueva, setHayVersionNueva] = useState(false);
const ocupadoRef = useRef(false);
ocupadoRef.current = !!(showCart || quickSheet || consultaModal);
useEffect(() => {
let actual = null;
try { const src = Array.from(document.scripts).map(x => x.src || "").find(u => /\/assets\/index-[^/]+\.js/.test(u)); const m = src && src.match(/index-[^/]+\.js/); actual = m ? m[0] : null; } catch (e) {}
if (!actual) return;
let revisando = false;
const revisar = async (puedeRecargar) => {
if (revisando) return;
revisando = true;
try {
const h = await fetch("/?v=" + Date.now(), { cache: "no-store" }).then(r => r.text());
const m = h.match(/\/assets\/(index-[^"']+\.js)/);
if (m && m[1] !== actual) {
let yaIntentado = false;
try { yaIntentado = sessionStorage.getItem("recargaVersion") === m[1]; } catch (e) {}
if (puedeRecargar && !ocupadoRef.current && !yaIntentado) {
try { sessionStorage.setItem("recargaVersion", m[1]); } catch (e) {}
window.location.reload();
} else {
setHayVersionNueva(true);
}
}
} catch (e) {}
revisando = false;
};
const onVis = () => { if (document.visibilityState === "visible") revisar(true); };
document.addEventListener("visibilitychange", onVis);
const t1 = setTimeout(() => revisar(false), 15000);
const t2 = setInterval(() => revisar(false), 30 * 60 * 1000);
return () => { document.removeEventListener("visibilitychange", onVis); clearTimeout(t1); clearInterval(t2); };
}, []);

useEffect(() => {
  try { localStorage.setItem("calleEsencia", customerStreet); } catch {}
}, [customerStreet]);

useEffect(() => {
  try { localStorage.setItem("localidadEsencia", customerLocality); } catch {}
}, [customerLocality]);

useEffect(() => {
  try { localStorage.setItem("referenciaEsencia", customerReference); } catch {}
}, [customerReference]);

useEffect(() => {
  try { localStorage.setItem("telefonoEsencia", customerPhone); } catch {}
}, [customerPhone]);

useEffect(() => {
try {
const saved = JSON.parse(localStorage.getItem("carritoEsencia") || "[]");
const qty = saved.reduce((acc, i) => acc + (i.qty || 0), 0);
if (qty > 0) showToast("Tenes " + qty + (qty === 1 ? " producto guardado en tu carrito" : " productos guardados en tu carrito"));
} catch {}
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

// Catalogo de productos. Visitantes: copia cacheada de /api/catalog + un aviso en vivo
// (documento "_site_catalog_version") que se actualiza cada vez que el admin crea o
// edita un producto, asi los cambios se ven en segundos sin gastar lecturas de Firebase.
// Admin: listener en vivo; y cuando detecta un cambio, actualiza esa version.
useEffect(() => {
let cancelado = false;
let unsubVer = null;
let unsubLive = null;
let timer = null;
let timerVer = null;
let tAdmin = null;
const qProd = query(collection(db, "productos"), orderBy("createdAt", "desc"));
const filas = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));
// Los productos sin precio (borradores cargados desde fotos) no se muestran en la tienda hasta que se les pone precio.
const sinBorradores = (rows) => rows.filter(p => String(p.id).indexOf("_site_") === 0 || Number(p.precio ?? p.price ?? 0) > 0);
if (isAdmin) {
let primera = true;
unsubLive = onSnapshot(qProd, (snap) => {
if (cancelado) return;
setProducts(filas(snap)); setProductsLoading(false);
if (snap.metadata.fromCache) return;
if (primera) { primera = false; return; }
if (snap.docChanges().length === 0) return;
clearTimeout(tAdmin);
tAdmin = setTimeout(() => { setDoc(doc(db, "productos", "_site_catalog_version"), { v: Date.now() }).catch(e => console.error("CATALOG_VERSION_ERROR", e)); }, 3000);
}, (e) => console.error("PRODUCTOS_LISTENER_ERROR", e));
return () => { cancelado = true; clearTimeout(tAdmin); if (unsubLive) unsubLive(); };
}
const estado = { mostrada: null, ultima: null, intentos: 0 };
const vivo = () => {
if (unsubLive || cancelado) return;
unsubLive = onSnapshot(qProd, (snap) => { if (cancelado) return; setProducts(sinBorradores(filas(snap))); setProductsLoading(false); }, (e) => console.error("PRODUCTOS_LISTENER_ERROR", e));
};
const cargar = async (v) => {
if (unsubLive) return;
try {
const r = await fetch("/api/catalog?col=productos" + (v ? "&v=" + encodeURIComponent(v) : ""));
if (!r.ok) throw new Error("catalog " + r.status);
const rows = await r.json();
if (!Array.isArray(rows)) throw new Error("catalog formato");
if (cancelado) return;
estado.mostrada = r.headers.get("x-catalog-version") || (v || "0");
setProducts(sinBorradores(rows.map(hidratarFila))); setProductsLoading(false);
if (estado.ultima !== null && estado.ultima !== estado.mostrada && estado.intentos < 3) { estado.intentos++; cargar(estado.ultima); }
else estado.intentos = 0;
} catch (e) {
if (!cancelado) { console.error("CATALOG_FETCH_ERROR", e); if (timer) { clearInterval(timer); timer = null; } vivo(); }
}
};
cargar(null);
// El aviso de version sale de /api/catalog?col=version (cacheado ~1 minuto): no cuesta lecturas por visitante.
const revisarVersion = async () => {
try {
const r = await fetch("/api/catalog?col=version");
if (!r.ok) return;
const d = await r.json();
if (cancelado) return;
const v = d && d.v != null ? String(d.v) : "0";
estado.ultima = v;
if (estado.mostrada !== null && v !== estado.mostrada && estado.intentos < 3) { estado.intentos++; cargar(v); }
} catch (e) {}
};
revisarVersion();
timerVer = setInterval(revisarVersion, 90000);
timer = setInterval(() => cargar(estado.ultima), 900000);
return () => { cancelado = true; if (timer) clearInterval(timer); if (timerVer) clearInterval(timerVer); if (unsubVer) unsubVer(); if (unsubLive) unsubLive(); };
}, [isAdmin]);

useEffect(() => {
return suscribirColeccion("resenas", isAdmin, setResenas);
}, [isAdmin]);

// Se cargan todas las notas (publicadas y borradores): el panel admin
// necesita ver los borradores, y las vistas publicas filtran por
// "publicado" al mostrarlas (mismo criterio que resenas con su "estado").
useEffect(() => {
return suscribirColeccion("blogPosts", isAdmin, setBlogPosts);
}, [isAdmin]);

// Cupones de descuento: se cargan para todos (no solo el admin) porque el
// carrito del cliente los necesita para validar el codigo que ingresa.
useEffect(() => {
return suscribirColeccion("cupones", isAdmin, setCupones);
}, [isAdmin]);

// Los avisos de stock incluyen el WhatsApp del cliente, asi que solo se cargan
// cuando el admin esta logueado (evita exponer telefonos ajenos al resto de las visitas).
useEffect(() => {
if (!isAdmin) { setAvisosStock([]); return; }
const q3 = query(collection(db, "avisosStock"), orderBy("createdAt", "desc"));
const unsub3 = onSnapshot(q3, (snap) => {
setAvisosStock(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}, (e) => console.error("AVISOS_STOCK_LOAD_ERROR", e));
return () => unsub3();
}, [isAdmin]);

// Los emails de newsletter tambien se cargan solo para el admin (misma logica
// de privacidad que los avisos de stock).
useEffect(() => {
if (!isAdmin) { setNewsletterSubs([]); return; }
const qNews = query(collection(db, "newsletterSuscriptores"), orderBy("createdAt", "desc"));
const unsubNews = onSnapshot(qNews, (snap) => {
setNewsletterSubs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}, (e) => console.error("NEWSLETTER_LOAD_ERROR", e));
return () => unsubNews();
}, [isAdmin]);

// Los contactos que dejan el WhatsApp en el popup de bienvenida viven en la
// misma coleccion que el newsletter (mismas reglas de seguridad: cualquiera
// puede crear/actualizar, solo el admin puede leer/borrar), asi que alcanza
// con separar por tipo de dato en vez de sumar una coleccion nueva.
const emailSubs = newsletterSubs.filter(s => s.email);
const popupContacts = newsletterSubs.filter(s => s.telefono);

// Registro de pedidos: tambien solo para el admin, y limitado a los ultimos
// 500 para no traer toda la coleccion completa a medida que crece (esto tambien
// limita cuanto historial real tienen los filtros de "Todo" y el grafico mensual
// del Dashboard: si el negocio crece mucho, en algun momento va a convenir mover
// estas estadisticas a un calculo agregado en el servidor en vez de en el cliente).
useEffect(() => {
if (!isAdmin) { setPedidos([]); return; }
const qPedidos = query(collection(db, "pedidos"), orderBy("createdAt", "desc"), limit(500));
let primeraCarga = true;
const estadoPrev = new Map();
const avisados = new Set();
const unsubPedidos = onSnapshot(qPedidos, (snap) => {
setPedidos(snap.docs.map(d => ({ id: d.id, ...d.data() })));
// Aviso en vivo: cuando entra un pedido pagado (o una consulta por WhatsApp), o cuando un
// pedido ya existente pasa a "pagado" (ej: Nave lo acredita despues), suena un aviso y
// aparece un cartel que queda hasta que lo cerras. (La primera carga no avisa: son los de antes.)
if (primeraCarga) { primeraCarga = false; snap.docs.forEach(d => estadoPrev.set(d.id, d.data().estado || "")); return; }
const recien = [];
snap.docChanges().forEach(ch => {
const d = ch.doc; const data = d.data(); const antes = estadoPrev.get(d.id);
estadoPrev.set(d.id, data.estado || "");
if (ch.type === "removed" || d.metadata.hasPendingWrites || avisados.has(d.id)) return;
const ms = data.createdAt && data.createdAt.toMillis ? data.createdAt.toMillis() : Date.now();
const esNuevo = antes === undefined && Date.now() - ms < 15 * 60 * 1000;
const pagoAhora = antes !== undefined && antes !== "pagado" && data.estado === "pagado";
if ((esNuevo && (data.estado === "pagado" || data.origen === "consulta_whatsapp")) || pagoAhora) { avisados.add(d.id); recien.push({ id: d.id, ...data }); }
});
if (recien.length === 0) return;
avisoSonoro();
const textoDe = (p) => p.origen === "consulta_whatsapp" ? "💬 Nueva consulta por WhatsApp: " + (p.nombre || "sin nombre") : (p.nombre ? "🔔 Nuevo pedido pagado: " + p.nombre : "🔔 Nuevo pedido pagado");
recien.forEach(p => notificarNavegador("Esencia Perfumería", textoDe(p)));
setAvisosVivos(prev => [...recien.map(p => ({ id: p.id, texto: textoDe(p) })), ...prev].slice(0, 5));
}, (e) => console.error("PEDIDOS_LOAD_ERROR", e));
return () => unsubPedidos();
}, [isAdmin]);
const [avisosVivos, setAvisosVivos] = useState([]);
const [notifPerm, setNotifPerm] = useState(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
// --- Stock automatico ---
// Con el panel abierto, cada pedido pagado / enviado (o consulta marcada como vendida)
// que sea posterior a la fecha de activacion descuenta las unidades de los productos que
// tengan "unidades" cargadas. Al llegar a 0 el producto pasa solo a "Por pedido".
// Se hace en una transaccion y se marca el pedido (stockDescontado) para no descontar dos veces.
useEffect(() => {
if (!isAdmin || productsLoading) return;
const desde = Number(bannerConfig && bannerConfig.stockAutoDesde) || 0;
if (!desde || stockProcesandoRef.current) return;
const pendientes = pedidos.filter(p => {
if (p.stockDescontado || !p.createdAt || !p.createdAt.toMillis) return false;
if (p.createdAt.toMillis() < desde) return false;
if (!(p.estado === "pagado" || p.estado === "enviado" || p.estado === "vendido")) return false;
return Array.isArray(p.items) && p.items.length > 0;
});
if (pendientes.length === 0) return;
stockProcesandoRef.current = true;
(async () => {
for (const ped of pendientes) {
try {
let movsOk = null;
await runTransaction(db, async (tx) => {
const pref = doc(db, "pedidos", ped.id);
const ps = await tx.get(pref);
if (!ps.exists() || ps.data().stockDescontado) return;
const need = {};
for (const it of (ps.data().items || [])) {
const id = String(it.id || ""); const q = Number(it.qty) || 0;
if (!id || q <= 0 || id.indexOf("_decant") !== -1) continue;
if (id.indexOf("combo_") === 0) {
const c = combos.find(x => "combo_" + x.id === id);
((c && c.items) || []).forEach(ci => { if (ci && ci.id && !ci.d) need[ci.id] = (need[ci.id] || 0) + q; });
continue;
}
need[id] = (need[id] || 0) + q;
}
const ids = Object.keys(need);
const snaps = [];
for (const id of ids) snaps.push(await tx.get(doc(db, "productos", id)));
const movs = [];
snaps.forEach((sn, i) => {
if (!sn.exists()) return;
const d = sn.data();
if (d.unidades === null || d.unidades === undefined || d.unidades === "" || !isFinite(Number(d.unidades))) return;
const antes = Number(d.unidades);
const despues = Math.max(antes - need[ids[i]], 0);
const patch = { unidades: despues };
if (despues === 0 && d.disponibilidad !== "agotado") { patch.disponibilidad = "pedido"; patch.diasHabiles = d.diasHabiles || "3"; }
tx.update(sn.ref, patch);
movs.push({ id: ids[i], nombre: d.nombre || ids[i], antes, despues, qty: need[ids[i]] });
});
movsOk = movs;
tx.update(pref, { stockDescontado: true, stockMovs: movs, stockDescontadoAt: serverTimestamp() });
});
const agot = (movsOk || []).filter(m => m.despues === 0);
if (agot.length > 0) { avisoSonoro(); notificarNavegador("Producto pasó a Por pedido", agot.map(m => m.nombre).join(", ")); }
} catch (e) { console.error("STOCK_AUTO_ERROR", ped.id, e); }
}
stockProcesandoRef.current = false;
})();
}, [isAdmin, pedidos, productsLoading, bannerConfig, combos]);

// Mientras el panel esta abierto, revisa con Nave cada 5 minutos si hay pagos
// acreditados que todavia no se registraron (red de seguridad por si Nave no
// llega a avisar). Es seguro repetirlo: nunca duplica pedidos.
useEffect(() => {
if (!(isAdmin && page === "admin")) return;
const correr = () => { fetch("/api/nave-reconciliar").catch(() => {}); };
correr();
const t = setInterval(correr, 300000);
return () => clearInterval(t);
}, [isAdmin, page]);

// Rango de fechas elegido para el Dashboard de ventas (botones Hoy/7 dias/30
// dias/Todo). Afecta las tarjetas de totales, el % de variacion contra el
// periodo anterior, el grafico diario y el top de productos; el grafico
// mensual de tendencia y la lista de "Pedidos recientes" no dependen de esto.
const DASHBOARD_RANGES = [
{ key: "today", label: "Hoy" },
{ key: "7d", label: "7 dias" },
{ key: "30d", label: "30 dias" },
{ key: "all", label: "Todo" },
];
const [dashboardRange, setDashboardRange] = useState("30d");

// Estadisticas para el Dashboard de ventas: se calculan en el cliente a partir
// de los ultimos 500 pedidos ya cargados arriba (no se hacen consultas nuevas
// a Firestore). Alcanza para un negocio de este tamano; si en el futuro hace
// falta mas historial, conviene guardar agregados aparte en vez de traer mas
// pedidos al cliente.
// Las consultas por WhatsApp no son ventas hasta que las marcas como "Vendido".
const cuentaComoVenta = (p) => p.origen !== "consulta_whatsapp" || p.estado === "vendido";
const pedidosVenta = useMemo(() => pedidos.filter(cuentaComoVenta), [pedidos]);
const ventasStats = useMemo(() => {
if (!pedidosVenta.length) return null;
const getFecha = (p) => (p.createdAt && p.createdAt.toDate) ? p.createdAt.toDate() : null;
const sumTotal = (arr) => arr.reduce((a, p) => a + (Number(p.total) || 0), 0);

const ahora = new Date();
const inicioHoy = new Date(ahora);
inicioHoy.setHours(0, 0, 0, 0);
const diasDelRango = { today: 1, "7d": 7, "30d": 30, all: null };
const cantDias = diasDelRango[dashboardRange];
// "all" no tiene inicio de rango (usa todos los pedidosVenta cargados) ni periodo
// anterior con el que compararse.
const inicioRango = cantDias ? (() => { const d = new Date(inicioHoy); d.setDate(d.getDate() - (cantDias - 1)); return d; })() : null;

const pedidosEnRango = inicioRango ? pedidosVenta.filter(p => { const f = getFecha(p); return f && f >= inicioRango; }) : pedidosVenta;
const totalFacturado = sumTotal(pedidosEnRango);
const cantidadPedidos = pedidosEnRango.length;
const ticketPromedio = cantidadPedidos ? totalFacturado / cantidadPedidos : 0;

// Comparacion contra el periodo inmediatamente anterior, de la misma duracion
// (ej: si el rango es "7 dias", se compara contra los 7 dias previos a esos).
let comparativa = null;
if (inicioRango) {
const finRangoAnterior = new Date(inicioRango.getTime() - 1);
const inicioRangoAnterior = new Date(inicioRango);
inicioRangoAnterior.setDate(inicioRangoAnterior.getDate() - cantDias);
const pedidosPeriodoAnterior = pedidosVenta.filter(p => { const f = getFecha(p); return f && f >= inicioRangoAnterior && f <= finRangoAnterior; });
const totalAnterior = sumTotal(pedidosPeriodoAnterior);
const cantidadAnterior = pedidosPeriodoAnterior.length;
const ticketAnterior = cantidadAnterior ? totalAnterior / cantidadAnterior : 0;
const pctVariacion = (actual, previo) => { if (previo > 0) return ((actual - previo) / previo) * 100; return actual > 0 ? 100 : 0; };
comparativa = {
totalFacturado: pctVariacion(totalFacturado, totalAnterior),
cantidadPedidos: pctVariacion(cantidadPedidos, cantidadAnterior),
ticketPromedio: pctVariacion(ticketPromedio, ticketAnterior),
tieneDatosPrevios: cantidadAnterior > 0,
};
}

const porOrigen = { mercadopago: 0, whatsapp: 0 };
pedidosEnRango.forEach(p => {
const key = p.origen === "mercadopago" ? "mercadopago" : "whatsapp";
porOrigen[key] += Number(p.total) || 0;
});

// Grafico diario: para "Todo" no tendria sentido un grafico de un dia por
// cada dia de toda la historia, asi que se muestra igual que "30 dias".
const diasParaGrafico = cantDias || 30;
const dias = [];
for (let i = diasParaGrafico - 1; i >= 0; i--) {
const d = new Date(inicioHoy);
d.setDate(d.getDate() - i);
dias.push(d);
}
const ventasPorDia = dias.map(d => {
const siguienteDia = new Date(d);
siguienteDia.setDate(siguienteDia.getDate() + 1);
const total = pedidosVenta.reduce((a, p) => {
const fecha = getFecha(p);
if (fecha && fecha >= d && fecha < siguienteDia) return a + (Number(p.total) || 0);
return a;
}, 0);
return { fecha: d, total };
});

// Tendencia mensual (ultimos 6 meses): siempre sobre todos los pedidosVenta
// cargados, sin importar el rango elegido arriba, para ver la evolucion de
// mas largo plazo de un vistazo.
const meses = [];
for (let i = 5; i >= 0; i--) {
meses.push(new Date(ahora.getFullYear(), ahora.getMonth() - i, 1));
}
const ventasPorMes = meses.map(m => {
const siguienteMes = new Date(m.getFullYear(), m.getMonth() + 1, 1);
const total = pedidosVenta.reduce((a, p) => {
const fecha = getFecha(p);
if (fecha && fecha >= m && fecha < siguienteMes) return a + (Number(p.total) || 0);
return a;
}, 0);
return { mes: m, total };
});

const productosMap = {};
pedidosEnRango.forEach(p => {
(p.items || []).forEach(it => {
const key = it.nombre || it.id || "Producto";
if (!productosMap[key]) productosMap[key] = { nombre: key, cantidad: 0 };
productosMap[key].cantidad += Number(it.qty) || 0;
});
});
const topProductos = Object.values(productosMap).sort((a, b) => b.cantidad - a.cantidad).slice(0, 5);

return { totalFacturado, cantidadPedidos, ticketPromedio, porOrigen, ventasPorDia, ventasPorMes, topProductos, comparativa, cantidadEnRango: pedidosEnRango.length };
}, [pedidosVenta, dashboardRange]);

// Busqueda y filtro por medio de pago para la lista de "Pedidos recientes"
// (y para lo que se descarga con "Exportar a Excel/CSV", que respeta estos
// mismos filtros). getPedidoMedioKey/Label reproducen la misma logica que ya
// se usaba para mostrar la etiqueta de cada pedido, asi quedan unificadas.
const getPedidoMedioKey = (p) => p.origen === "consulta_whatsapp" ? "consulta" : p.origen === "nave" ? "nave" : (p.origen === "mercadopago" ? "mercadopago" : (p.medioPago === "transferencia" ? "transferencia" : "efectivo"));
const getPedidoMedioLabel = (p) => p.origen === "consulta_whatsapp" ? "Consulta por WhatsApp" : p.origen === "nave" ? "Nave (tarjeta/QR/cuotas)" : (p.origen === "mercadopago" ? "Mercado Pago" : (p.medioPago === "transferencia" ? "Transferencia" : "Efectivo"));
// Pedidos pagados que todavia no marcaste como gestionados (contactado /
// preparado). Alimenta el aviso de arriba del panel y el filtro de la lista.
const pedidoSinGestionar = (p) => p.estado === "pagado" && !p.gestionado;
// Consultas por WhatsApp que todavia no marcaste como vendidas / no concretadas.
const consultaPendiente = (p) => p.origen === "consulta_whatsapp" && p.estado === "pendiente";
// Seguimiento post-compra: ventas confirmadas (pagado / vendido) a las que todavia no se les aviso el envio,
// y clientes a quienes ya les toca pedir la reseña (3 dias despues de entregado, o 6 despues de avisar el envio).
const msDe = (t) => (t && t.toMillis ? t.toMillis() : 0);
const esVentaConfirmada = (p) => p.origen !== "consulta_whatsapp" && (p.estado === "pagado" || p.estado === "vendido");
const pedidoSinAvisoEnvio = (p) => esVentaConfirmada(p) && !p.envioAvisado && msDe(p.createdAt) > Date.now() - 21 * DIA_MS;
const pedidoParaResena = (p) => esVentaConfirmada(p) && !p.resenaPedida && ((p.entregadoAt && Date.now() - msDe(p.entregadoAt) >= 3 * DIA_MS) || (!p.entregadoAt && p.envioAvisado && Date.now() - msDe(p.envioAvisado) >= 6 * DIA_MS));
const waNumero = (tel) => {
let d = String(tel || "").replace(/\D/g, "");
if (!d) return null;
if (d.startsWith("00")) d = d.slice(2);
if (d.startsWith("54")) { if (!d.startsWith("549") && d.length === 12) d = "549" + d.slice(2); }
else { d = d.replace(/^0/, ""); if (d.length === 10) d = "549" + d; else return null; }
return d;
};
const setPedidoEstado = async (id, estado) => {
try { await updateDoc(doc(db, "pedidos", id), { estado, estadoAt: serverTimestamp() }); }
catch (e) { console.error("PEDIDO_ESTADO_ERROR", e); alert("No se pudo actualizar la consulta. Proba de nuevo."); }
};
const [pedidoAbierto, setPedidoAbierto] = useState({});
const togglePedidoAbierto = (id, abiertoPorDefecto) => setPedidoAbierto(m => ({ ...m, [id]: !(id in m ? m[id] : abiertoPorDefecto) }));
const setPedidoGestionado = async (id, valor) => {
try { await updateDoc(doc(db, "pedidos", id), { gestionado: !!valor, gestionadoAt: valor ? serverTimestamp() : null }); }
catch (e) { console.error("PEDIDO_GESTION_ERROR", e); alert("No se pudo actualizar el pedido. Proba de nuevo."); }
};
const marcarTodosGestionados = async () => {
const lista = pedidos.filter(pedidoSinGestionar);
if (lista.length === 0) return;
if (!window.confirm("Marcar " + lista.length + " pedido(s) pagado(s) como gestionados?")) return;
await Promise.all(lista.map(p => updateDoc(doc(db, "pedidos", p.id), { gestionado: true, gestionadoAt: serverTimestamp() }).catch(e => console.error("PEDIDO_GESTION_ERROR", e))));
};
const waLinkCliente = (p) => {
let d = String(p.telefono || "").replace(/\D/g, "");
if (!d) return null;
if (d.startsWith("00")) d = d.slice(2);
if (d.startsWith("54")) { if (!d.startsWith("549") && d.length === 12) d = "549" + d.slice(2); }
else { d = d.replace(/^0/, ""); if (d.length === 10) d = "549" + d; else return null; }
const msg = p.origen === "consulta_whatsapp" ? "Hola" + (p.nombre ? " " + p.nombre : "") + "! 💛 Te escribimos de Esencia Perfumeria. Vimos tu consulta y queremos ayudarte a concretar tu compra." : "Hola" + (p.nombre ? " " + p.nombre : "") + "! 💛 Te escribimos de Esencia Perfumeria por tu pedido" + (p.orderId ? " " + p.orderId : "") + ". Ya lo tenemos y queremos coordinar el envio. Gracias por tu compra!";
return "https://api.whatsapp.com/send?phone=" + d + "&text=" + encodeURIComponent(msg);
};
// Pedido de reseña en 1 clic: WhatsApp con el mensaje ya armado y el link /opinar con el nombre precargado.
const waLinkResena = (p) => {
let d = String(p.telefono || "").replace(/\D/g, "");
if (!d) return null;
if (d.startsWith("00")) d = d.slice(2);
if (d.startsWith("54")) { if (!d.startsWith("549") && d.length === 12) d = "549" + d.slice(2); }
else { d = d.replace(/^0/, ""); if (d.length === 10) d = "549" + d; else return null; }
const primerNombre = String(p.nombre || "").trim().split(/\s+/)[0] || "";
const link = window.location.origin + "/opinar" + (p.nombre ? "?nombre=" + encodeURIComponent(String(p.nombre).trim()) : "");
const msg = "Hola" + (primerNombre ? " " + primerNombre : "") + "! Gracias por tu compra en Esencia Perfumeria 💛 Nos encantaria conocer tu opinion sobre la atencion y la entrega de tu pedido. Nos ayudarias muchisimo si nos dejas tu reseña (con una foto de tu perfume) aca: " + link + " Y si tenes un minuto, tambien nos ayudas dejando tu opinion en Google: " + GOOGLE_REVIEW_URL;
return "https://api.whatsapp.com/send?phone=" + d + "&text=" + encodeURIComponent(msg);
};
const waLinkEnvio = (p, seguimiento) => {
const d = waNumero(p.telefono);
if (!d) return null;
const primerNombre = String(p.nombre || "").trim().split(/\s+/)[0] || "";
const msg = "Hola" + (primerNombre ? " " + primerNombre : "") + "! 💛 Tu pedido de Esencia Perfumeria" + (p.orderId ? " " + p.orderId : "") + " ya salió" + (seguimiento ? ". Código de seguimiento: " + seguimiento : "") + ". Cualquier duda, escribinos por acá. ¡Gracias por tu compra!";
return "https://api.whatsapp.com/send?phone=" + d + "&text=" + encodeURIComponent(msg);
};
const [pedidosSearch, setPedidosSearch] = useState("");
const [pedidosFilterMedio, setPedidosFilterMedio] = useState("todos");
const pedidosFiltrados = useMemo(() => {
const normalizar = (s) => (s || "").toString().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const q = normalizar(pedidosSearch.trim());
return pedidos.filter(p => {
if (pedidosFilterMedio === "sin_gestionar") { if (!pedidoSinGestionar(p)) return false; }
else if (pedidosFilterMedio === "sin_envio") { if (!pedidoSinAvisoEnvio(p)) return false; }
else if (pedidosFilterMedio === "pedir_resena") { if (!pedidoParaResena(p)) return false; }
else if (pedidosFilterMedio === "consulta_pendiente") { if (!consultaPendiente(p)) return false; }
else if (pedidosFilterMedio !== "todos" && getPedidoMedioKey(p) !== pedidosFilterMedio) return false;
if (q && !normalizar(p.nombre || "").includes(q)) return false;
return true;
});
}, [pedidos, pedidosSearch, pedidosFilterMedio]);

// Descarga los pedidos que se ven en pantalla (respeta busqueda/filtro) como
// un CSV que Excel abre directo con los acentos bien (con punto y coma como
// separador, que es lo que usa Excel en configuracion regional Argentina).
const handleExportPedidosCSV = () => {
const escapeCsv = (v) => {
const s = String(v ?? "");
return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const headers = ["Fecha", "Cliente", "Telefono", "Direccion", "Productos", "Subtotal", "Descuento", "Total", "Medio de pago", "Estado", "Cupon", "Es regalo"];
const filas = pedidosFiltrados.map(p => [
p.createdAt && p.createdAt.toDate ? p.createdAt.toDate().toLocaleString("es-AR") : "",
p.nombre || "",
p.telefono || "",
p.direccion || "",
(p.items || []).map(it => `${it.qty}x ${it.nombre}${it.disp ? " [" + it.disp + "]" : ""}`).join(" | "),
p.subtotal ?? "",
p.descuento ?? "",
p.total ?? "",
getPedidoMedioLabel(p),
p.estado || "",
p.cuponCodigo || "",
p.esRegalo ? "Si" : "No",
]);
const csv = "﻿" + [headers, ...filas].map(fila => fila.map(escapeCsv).join(";")).join("\r\n");
const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
a.href = url;
a.download = `pedidos_${new Date().toISOString().slice(0, 10)}.csv`;
document.body.appendChild(a);
a.click();
document.body.removeChild(a);
URL.revokeObjectURL(url);
};

// Banner del sitio y orden del catalogo: documentos sueltos (no una lista
// ordenada), asi que se escuchan directo por su id en vez de salir de
// "products" (ver comentario junto a bannerConfig/catalogOrderConfig).
useEffect(() => {
const escucharEnVivo = () => {
const unsubBanner = onSnapshot(doc(db, "productos", "_site_banner"), (snap) => {
const bc = snap.exists() ? { id: snap.id, ...snap.data() } : null;
setBannerConfig(bc);
setBannerLoaded(true);
try { if (bc) localStorage.setItem("esencia_banner_cache", JSON.stringify(bc)); else localStorage.removeItem("esencia_banner_cache"); } catch (e) {}
}, (e) => console.error("BANNER_LOAD_ERROR", e));
const unsubCatalogOrder = onSnapshot(doc(db, "productos", "_site_catalog_order"), (snap) => {
setCatalogOrderConfig(snap.exists() ? { id: snap.id, ...snap.data() } : null);
}, (e) => console.error("CATALOG_ORDER_LOAD_ERROR", e));
const unsubPerfumeCombo = onSnapshot(doc(db, "productos", "_site_perfume_combo"), (snap) => {
setPerfumeComboConfig(snap.exists() ? { id: snap.id, ...snap.data() } : null);
}, (e) => console.error("PERFUME_COMBO_LOAD_ERROR", e));
return () => { unsubBanner(); unsubCatalogOrder(); unsubPerfumeCombo(); };
};
// Admin: en vivo (ve sus cambios al instante). Visitantes: copia cacheada de /api/catalog?col=config
// (no cuesta lecturas de Firebase por visita); si falla, vuelve a escuchar en vivo.
if (isAdmin) return escucharEnVivo();
let cancelado = false;
let timer = null;
let desuscribir = null;
const cargar = async () => {
try {
const r = await fetch("/api/catalog?col=config");
if (!r.ok) throw new Error("config " + r.status);
const j = await r.json();
if (cancelado) return;
const bc = j && j.banner ? hidratarFila(j.banner) : null;
setBannerConfig(bc);
setBannerLoaded(true);
try { if (bc) localStorage.setItem("esencia_banner_cache", JSON.stringify(bc)); else localStorage.removeItem("esencia_banner_cache"); } catch (e) {}
setCatalogOrderConfig(j && j.catalogOrder ? hidratarFila(j.catalogOrder) : null);
setPerfumeComboConfig(j && j.perfumeCombo ? hidratarFila(j.perfumeCombo) : null);
} catch (e) {
if (cancelado) return;
console.error("CONFIG_FETCH_ERROR", e);
if (timer) { clearInterval(timer); timer = null; }
if (!desuscribir) desuscribir = escucharEnVivo();
}
};
cargar();
timer = setInterval(cargar, 300000);
return () => { cancelado = true; if (timer) clearInterval(timer); if (desuscribir) desuscribir(); };
}, [isAdmin]);

// Combos armados a mano (packs de productos con precio especial): publicos,
// cualquiera los puede ver en el catalogo, solo el admin los crea/edita.
useEffect(() => {
return suscribirColeccion("combos", isAdmin, setCombos);
}, [isAdmin]);

useEffect(() => {
if (products.length > 0) {
const seenKeys = new Set();
const onlyPerfumes = products.filter(p => {
if (!isPerfume(p)) return false;
const key = normalizeTxt(getProductName(p)) + "|" + getProductPrice(p);
if (seenKeys.has(key)) return false;
seenKeys.add(key);
return true;
});
setTickerProducts(shuffleArray(onlyPerfumes).slice(0, 18));
}
}, [products.length]);

useEffect(() => {
setVisibleCount(PAGE_SIZE);
}, [filter, searchQuery, sortBy, filterMarca, filterPrecioMin, filterPrecioMax, filterDuracion, filterNotas, filterAroma, filterTemporada, filterGenero, filterTipo]);

useEffect(() => {
const handlePop = () => {
const p = window.location.pathname;
if (p === "/admin-login" || p === "/admin-login/") {
setPage("adminLogin");
} else if (p === "/blog" || p === "/blog/") {
setPage("blog");
setSelectedBlogPost(null);
} else if (p === "/confianza" || p === "/confianza/") {
setPage("confianza");
} else if (p === "/devoluciones" || p === "/devoluciones/") {
setPage("devoluciones");
} else if (p === "/opinar" || p === "/opinar/") {
setPage("opinar");
} else if (p.startsWith("/blog/")) {
const m = p.match(/^\/blog\/([^/]+)\/?$/);
const slug = m ? decodeURIComponent(m[1]) : null;
setSelectedBlogPost(slug ? (blogPosts.find(b => b.id === slug) || null) : null);
setPage("blogPost");
} else {
setPage("home");
}
};
window.addEventListener("popstate", handlePop);
return () => window.removeEventListener("popstate", handlePop);
}, [blogPosts]);

useEffect(() => {
setModalActiveImg(null);
setShowAllPhotos(false);
setShowFullInfo(false);
setShowSimilarInfo(false);
setNotifyPhone("");
setNotifySubmitting(false);
setNotifyDone(false);
if (selectedProduct && selectedProduct.id) {
setRecentlyViewed(rv => {
const next = [selectedProduct.id, ...rv.filter(id => id !== selectedProduct.id)].slice(0, 10);
try { localStorage.setItem("vistosEsencia", JSON.stringify(next)); } catch {}
return next;
});
}
}, [selectedProduct]);

// Evento "ViewContent" del Pixel de Meta (+ "view_item" de GA4) cada vez que
// se abre una ficha de producto: sin esto, Meta solo sabe que alguien entro
// al sitio (PageView) pero no que perfume miro, y no puede armar publicos de
// remarketing dinamico ("le mostramos el mismo perfume que ya vio") ni
// anuncios de catalogo. Los otros eventos (AddToCart, InitiateCheckout,
// Purchase) ya estaban, este era el que faltaba en el embudo.
useEffect(() => {
if (!selectedProduct || !selectedProduct.id) return;
try {
const price = Number(selectedProduct.precio || selectedProduct.price || 0);
if (window.fbq) window.fbq("track", "ViewContent", { content_ids: [selectedProduct.id], content_type: "product", content_name: getProductName(selectedProduct), value: price, currency: "ARS" });
if (window.gtag) window.gtag("event", "view_item", { currency: "ARS", value: price, items: [{ item_id: selectedProduct.id, item_name: getProductName(selectedProduct), price }] });
} catch {}
}, [selectedProduct]);

// Al abrir la ficha de producto a pantalla completa, bloqueamos el scroll del fondo
// para que se sienta como una pagina propia y no como un modal chico.
useEffect(() => {
if (selectedProduct) {
const prevOverflow = document.body.style.overflow;
document.body.style.overflow = "hidden";
return () => { document.body.style.overflow = prevOverflow; };
}
}, [selectedProduct]);

// Actualiza el link de la pagina (?p=<id>) para que el boton "Compartir" y los
// links directos a un producto funcionen (deep-linking), sin recargar la pagina.
useEffect(() => {
try {
const url = new URL(window.location.href);
if (selectedProduct && selectedProduct.id) url.searchParams.set("p", selectedProduct.id);
else url.searchParams.delete("p");
window.history.replaceState({}, "", url.pathname + url.search);
} catch {}
}, [selectedProduct]);

// Si el link de "dejanos tu opinion" que le mandamos al cliente incluye su
// nombre (?nombre=...), se lo precargamos en el formulario para que sea mas
// rapido de completar.
useEffect(() => {
if (page !== "opinar") return;
try {
const nombreQP = new URLSearchParams(window.location.search).get("nombre");
if (nombreQP) setOpinionForm(f => (f.nombre ? f : { ...f, nombre: nombreQP }));
} catch {}
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [page]);

// Los puntos de fidelizacion de los clientes incluyen su nombre y WhatsApp (ver
// handleCheckout), asi que igual que avisosStock solo se cargan con el admin
// logueado, para no exponer datos de otros clientes al resto de las visitas.
// (La lista de clientes con 300+ puntos sale del mismo listener de abajo: asi no se lee dos veces la coleccion.)

// Todos los clientes con nombre/telefono guardado (sin filtrar por puntos),
// para poder mostrar esos datos junto a cualquier carrito abandonado.
useEffect(() => {
if (!isAdmin) { setCustomersByUid({}); setCustomersWithPoints([]); return; }
const unsub5 = onSnapshot(collection(db, "puntosClientes"), (snap) => {
const map = {};
snap.docs.forEach(d => { map[d.id] = { id: d.id, ...d.data() }; });
setCustomersByUid(map);
setCustomersWithPoints(Object.values(map).filter(c => (Number(c.puntos) || 0) >= 300).sort((a, b) => (b.puntos || 0) - (a.puntos || 0)));
}, (e) => console.error("CUSTOMERS_MAP_ERROR", e));
return () => unsub5();
}, [isAdmin]);

// Carritos guardados de clientes logueados (ver sincronizacion en el useEffect
// de "cart" mas arriba). Se filtran/ordenan mas abajo (abandonedCartsList).
useEffect(() => {
if (!isAdmin) { setAbandonedCartsRaw([]); return; }
const unsub6 = onSnapshot(collection(db, "carritosClientes"), (snap) => {
setAbandonedCartsRaw(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}, (e) => console.error("CARRITOS_LIST_ERROR", e));
return () => unsub6();
}, [isAdmin]);

// Carritos de visitantes sin cuenta que dejaron su WhatsApp (ver sincronizacion de visitantes mas arriba).
useEffect(() => {
if (!isAdmin) { setVisitorCartsRaw([]); return; }
const unsubV = onSnapshot(collection(db, "carritosVisitantes"), (snap) => {
setVisitorCartsRaw(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}, (e) => console.error("CARRITOS_VISITANTES_LIST_ERROR", e));
return () => unsubV();
}, [isAdmin]);

// Si alguien entra directo con un link tipo "?p=<id>" (compartido por WhatsApp,
// redes, Google Shopping, etc.), abrimos automaticamente el producto
// correspondiente. El "?p=" se lee UNA sola vez con el valor que tenia la URL
// en el primerisimo render (antes de que el efecto de arriba, que sincroniza
// selectedProduct -> "?p=", lo borre al ver selectedProduct en null al montar).
const deepLinkTriedRef = useRef(false);
const initialDeepLinkPidRef = useRef(new URLSearchParams(window.location.search).get("p"));
// Links tipo "/?filtro=tendenciasverano2027" (por ejemplo desde el banner):
// abren la tienda con ese filtro aplicado y bajan hasta los productos.
const irAFiltroTienda = (f) => {
if (!/^[a-z0-9_]{1,40}$/.test(String(f || ""))) return false;
setPage("home");
setSelectedProduct(null);
setFilter(f);
setTimeout(() => document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }), 500);
return true;
};
useEffect(() => {
try {
const url = new URL(window.location.href);
const f = url.searchParams.get("filtro");
const cup = url.searchParams.get("cupon");
if (cup && /^[A-Za-z0-9_-]{3,20}$/.test(cup)) { setPromoCode(cup.toUpperCase()); url.searchParams.delete("cupon"); window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash); showToast("Codigo " + cup.toUpperCase() + " cargado: se aplica en tu carrito"); }
if (!f) return;
url.searchParams.delete("filtro");
window.history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
irAFiltroTienda(f);
} catch {}
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
useEffect(() => {
if (deepLinkTriedRef.current || products.length === 0) return;
deepLinkTriedRef.current = true;
try {
const pid = initialDeepLinkPidRef.current;
if (pid) {
const found = products.find(pr => pr.id === pid);
if (found && isPerfume(found)) setSelectedProduct(found);
}
} catch {}
}, [products]);

// Mismo mecanismo que arriba pero para abrir una nota del blog cuando se
// entra directo a "/blog/<slug>".
const blogDeepLinkTriedRef = useRef(false);
useEffect(() => {
if (page !== "blogPost" || blogDeepLinkTriedRef.current || blogPosts.length === 0) return;
blogDeepLinkTriedRef.current = true;
try {
const slug = initialBlogSlugRef.current;
if (slug) {
const found = blogPosts.find(b => b.id === slug);
if (found) setSelectedBlogPost(found);
}
} catch {}
}, [blogPosts, page]);
// Cuando el cliente vuelve de pagar con Mercado Pago (Checkout Pro) retomamos
// el pedido que habiamos guardado en localStorage antes de mandarlo a pagar y
// recien ahi mandamos el mensaje de WhatsApp con el pedido ya pago, para que
// nunca se le avise al negocio de un pedido que en realidad no se termino de
// pagar. Si el pago fallo o quedo pendiente, no se manda nada por WhatsApp.
useEffect(() => {
const mpReturn = new URLSearchParams(window.location.search).get("mp_return");
if (!mpReturn) return;
try {
const url = new URL(window.location.href);
url.searchParams.delete("mp_return");
window.history.replaceState({}, "", url.pathname + url.search + url.hash);
} catch {}
if (mpReturn === "success") {
try {
const pending = JSON.parse(localStorage.getItem("mpPedidoPendiente") || "null");
if (pending) {
let msg = "";
msg = waPedido({
  encabezado: "✅ *PEDIDO PAGADO* con Mercado Pago",
  items: pending.cartUsed || [], precioDe: (i) => Number(i.precio) || 0,
  datos: ["🙋 Nombre: " + pending.customerName, "📍 Dirección de envío: " + pending.customerAddress, pending.customerPhone ? "📱 Teléfono: " + pending.customerPhone : ""],
  pago: ["💳 Mercado Pago (pago acreditado ✅)"],
  regalo: waRegalo(pending),
  descuentos: [pending.promoCode ? "🎟️ Código promocional: " + pending.promoCode : ""],
  totalEtiqueta: "TOTAL PAGADO", total: formatPrice(pending.totalAEnviar),
  aviso: waAvisoEncargo(pending.cartUsed),
});
// Registro del pedido: a esta pantalla solo se llega cuando Mercado Pago
// aprobo el pago (auto_return: "approved" en la preferencia), asi que el
// pedido se guarda como pagado.
setDoc(doc(db, "pedidos", pending.orderId), {
items: (pending.cartUsed || []).map(i => ({ id: i.id, nombre: getProductName(i), qty: i.qty, precio: Number(i.precio) || 0, disp: dispTextoItem(i) })),
total: pending.totalAEnviar,
medioPago: "mercadopago",
origen: "mercadopago",
estado: "pagado",
nombre: pending.customerName,
direccion: pending.customerAddress,
telefono: pending.customerPhone || null,
esRegalo: !!pending.isGift,
neceserRegalo: !!pending.neceserRegalo,
cyberDescuento: Number(pending.cyberDescuento) || 0,
cuponCodigo: pending.promoCode || null,
orderId: pending.orderId || null,
createdAt: serverTimestamp(),
}).catch(e => console.error("PEDIDO_LOG_MP_ERROR", e));
// Evento de Compra para Meta Pixel / Google Ads: recien aca sabemos que el
// pago con Mercado Pago se acredito de verdad (ver comentario arriba), asi
// que es el mejor momento para avisarle a las campanas que esto fue una
// venta real y no solo un click o un mensaje.
try {
if (window.fbq) window.fbq("track", "Purchase", { value: pending.totalAEnviar, currency: "ARS", content_type: "product", contents: (pending.cartUsed || []).flatMap(i => metaIds(i).map(id => ({ id, quantity: i.qty }))) });
if (window.gtag) window.gtag("event", "purchase", { transaction_id: pending.orderId || ("mp_" + Date.now()), value: pending.totalAEnviar, currency: "ARS", items: (pending.cartUsed || []).map(i => ({ item_id: i.id, item_name: getProductName(i), quantity: i.qty, price: Number(i.precio) || 0 })) });
} catch (e) {}
const waUrl = "https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent(msg);
window.open(waUrl, "_blank");
localStorage.removeItem("mpPedidoPendiente");
showToast("Pago acreditado! Te abrimos WhatsApp para coordinar el envio 💛");
}
} catch (e) { console.error("MP_RETURN_ERROR", e); }
} else if (mpReturn === "pending") {
showToast("Tu pago con Mercado Pago quedo pendiente de acreditacion. Te contactamos por WhatsApp apenas se confirme.");
} else if (mpReturn === "failure") {
showToast("El pago no se pudo procesar. Proba de nuevo o elegi otro medio de pago.");
}
}, []);
// Mismo mecanismo que con Mercado Pago (arriba) pero para Nave (Banco
// Galicia): retomamos el pedido guardado en localStorage y recien mandamos
// el pedido por WhatsApp despues de confirmar el estado del pago consultando
// directamente a la API de Nave (nunca confiamos solo en que el navegador
// haya vuelto de pagar, para no avisar de un pedido que en realidad no se
// termino de pagar).
useEffect(() => {
const naveParams = new URLSearchParams(window.location.search);
const naveOrderId = naveParams.get("nave_return");
if (!naveOrderId) return;
const naveEnv = naveParams.get("nave_env") === "sandbox" ? "sandbox" : "production";
try {
const url = new URL(window.location.href);
url.searchParams.delete("nave_return");
url.searchParams.delete("nave_env");
window.history.replaceState({}, "", url.pathname + url.search + url.hash);
} catch {}
(async () => {
try {
const pending = JSON.parse(localStorage.getItem("navePedidoPendiente") || "null");
if (!pending || pending.orderId !== naveOrderId || !pending.paymentRequestId) return;
showToast("Confirmando tu pago con Nave...");
// El pago puede demorar unos segundos en acreditarse del lado de Nave,
// asi que reintentamos la consulta unas pocas veces antes de avisar
// que quedo pendiente.
let statusName = "PENDING";
for (let attempt = 0; attempt < 6; attempt++) {
try {
const resp = await fetch("/api/nave-payment-status?paymentRequestId=" + encodeURIComponent(pending.paymentRequestId) + "&env=" + naveEnv);
const data = await resp.json().catch(() => ({}));
statusName = data.status || statusName;
} catch (e) {}
if (statusName === "SUCCESS_PROCESSED" || statusName === "FAILURE_PROCESSED" || statusName === "EXPIRED" || statusName === "BLOCKED") break;
await new Promise(r => setTimeout(r, 2500));
}
if (statusName === "SUCCESS_PROCESSED") {
// Aviso al servidor (registra el pedido y manda el Telegram al dueno).
// Es un respaldo del webhook de Nave y es seguro repetirlo.
try {
fetch("/api/nave-confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: pending.orderId, paymentRequestId: pending.paymentRequestId, env: naveEnv }) }).catch(() => {});
} catch (e) {}
let msg = "";
msg = waPedido({
  encabezado: "✅ *PEDIDO PAGADO* con Nave",
  items: pending.cartUsed || [], precioDe: (i) => Number(i.precio) || 0,
  datos: ["🙋 Nombre: " + pending.customerName, "📍 Dirección de envío: " + pending.customerAddress, pending.customerPhone ? "📱 Teléfono: " + pending.customerPhone : ""],
  pago: ["💳 Nave (pago acreditado ✅)"],
  regalo: waRegalo(pending),
  descuentos: [pending.promoCode ? "🎟️ Código promocional: " + pending.promoCode : ""],
  totalEtiqueta: "TOTAL PAGADO", total: formatPrice(pending.totalAEnviar),
  aviso: waAvisoEncargo(pending.cartUsed),
});
// Registro del pedido: a esta pantalla solo se llega cuando confirmamos
// contra la API de Nave que el pago esta aprobado (SUCCESS_PROCESSED).
addDoc(collection(db, "pedidos"), {
items: (pending.cartUsed || []).map(i => ({ id: i.id, nombre: getProductName(i), qty: i.qty, precio: Number(i.precio) || 0, disp: dispTextoItem(i) })),
total: pending.totalAEnviar,
medioPago: "nave",
origen: "nave",
estado: "pagado",
nombre: pending.customerName,
direccion: pending.customerAddress,
telefono: pending.customerPhone || null,
esRegalo: !!pending.isGift,
neceserRegalo: !!pending.neceserRegalo,
cyberDescuento: Number(pending.cyberDescuento) || 0,
giftMensaje: pending.isGift ? (pending.giftMessage || "") : "",
ocultarPrecioRegalo: !!(pending.isGift && pending.hideGiftPrice),
envoltorio: !!(pending.isGift && pending.giftWrap),
cuponCodigo: pending.promoCode || null,
orderId: pending.orderId || null,
createdAt: serverTimestamp(),
}).catch(e => console.error("PEDIDO_LOG_NAVE_ERROR", e));
try {
if (window.fbq) window.fbq("track", "Purchase", { value: pending.totalAEnviar, currency: "ARS", content_type: "product", contents: (pending.cartUsed || []).flatMap(i => metaIds(i).map(id => ({ id, quantity: i.qty }))) });
if (window.gtag) window.gtag("event", "purchase", { transaction_id: pending.orderId || ("nave_" + Date.now()), value: pending.totalAEnviar, currency: "ARS", items: (pending.cartUsed || []).map(i => ({ item_id: i.id, item_name: getProductName(i), quantity: i.qty, price: Number(i.precio) || 0 })) });
} catch (e) {}
const waUrl = "https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent(msg);
window.open(waUrl, "_blank");
localStorage.removeItem("navePedidoPendiente");
showToast("Pago acreditado! Te abrimos WhatsApp para coordinar el envio 💛");
} else if (statusName === "FAILURE_PROCESSED") {
showToast("El pago con Nave no se pudo procesar. Proba de nuevo o elegi otro medio de pago.");
} else if (statusName === "EXPIRED" || statusName === "BLOCKED") {
showToast("El link de pago con Nave vencio o se bloqueo. Proba de nuevo.");
} else {
showToast("Tu pago con Nave quedo pendiente de confirmacion. Te contactamos por WhatsApp apenas se acredite.");
}
} catch (e) { console.error("NAVE_RETURN_ERROR", e); }
})();
}, []);
// Datos estructurados (JSON-LD) para que Google pueda mostrar precio y
// disponibilidad de los perfumes en los resultados de busqueda. Se arma
// dinamicamente a partir del catalogo cargado, sin tocar el index.html.
useEffect(() => {
try {
const list = products.filter(p => isPerfume(p) && getProductPrice(p) > 0).slice(0, 60);
const itemListLd = {
"@context": "https://schema.org",
"@type": "ItemList",
"itemListElement": list.map((p, i) => ({
"@type": "ListItem",
"position": i + 1,
"item": {
"@type": "Product",
"name": getProductName(p),
"image": getProductImage(p) || undefined,
"sku": p.id,
"brand": p.marca ? { "@type": "Brand", "name": p.marca } : undefined,
"offers": {
"@type": "Offer",
"priceCurrency": "ARS",
"price": String(getProductPrice(p)),
"availability": schemaAvailability(getProductDisp(p)),
"itemCondition": "https://schema.org/NewCondition",
"url": "https://www.esenciaperfumeria.com.ar" + productUrl(p)
}
}
}))
};
let script = document.getElementById("ld-product-list");
if (!script) {
script = document.createElement("script");
script.type = "application/ld+json";
script.id = "ld-product-list";
document.head.appendChild(script);
}
script.textContent = JSON.stringify(itemListLd);
} catch {}
}, [products]);

// Cuando se abre la ficha de un producto, sumamos ademas su propio Product
// JSON-LD (mas completo) para esa URL con "?p=<id>".
useEffect(() => {
try {
let script = document.getElementById("ld-product-detail");
if (!selectedProduct || !isPerfume(selectedProduct)) {
if (script) script.remove();
return;
}
const p = selectedProduct;
const productLd = {
"@context": "https://schema.org",
"@type": "Product",
"name": getProductName(p),
"description": (p.descripcion || "").slice(0, 500) || undefined,
"image": [p.imagen, p.imageUrl, p.foto2, p.foto3].filter(Boolean),
"sku": p.id,
"brand": p.marca ? { "@type": "Brand", "name": p.marca } : undefined,
"offers": {
"@type": "Offer",
"priceCurrency": "ARS",
"price": String(getProductPrice(p)),
"availability": schemaAvailability(getProductDisp(p)),
"itemCondition": "https://schema.org/NewCondition",
"url": "https://www.esenciaperfumeria.com.ar" + productUrl(p)
}
};
if (!script) {
script = document.createElement("script");
script.type = "application/ld+json";
script.id = "ld-product-detail";
document.head.appendChild(script);
}
script.textContent = JSON.stringify(productLd);
} catch {}
}, [selectedProduct]);

// El <title> de la pestana y la meta description tambien cambian al abrir un
// producto, para que cada perfume tenga su propio titulo al indexarse en
// Google o al compartir el link (antes quedaba siempre el titulo generico
// de la home, tanto en busquedas como al pegar el link en WhatsApp).
// El <link rel="canonical"> tambien se actualiza: antes quedaba fijo en la
// home en todas las fichas de producto, lo que le decia a Google que NO
// indexe esas 100+ URLs del sitemap como paginas propias (le pisaba el
// trabajo al title/description/JSON-LD de cada producto). Usa el formato
// "/producto/<id>" (no "?p=<id>") para que coincida con el sitemap, el
// JSON-LD y el canonical dinamico que arma api/og.js para bots.
useEffect(() => {
let canonical = document.querySelector('link[rel="canonical"]');
if (selectedProduct && isPerfume(selectedProduct)) {
const nombre = getProductName(selectedProduct);
document.title = nombre + " | Esencia Perfumeria";
const metaDesc = document.querySelector('meta[name="description"]');
if (metaDesc) {
const desc = (selectedProduct.descripcion || "").trim();
metaDesc.setAttribute("content", desc ? desc.slice(0, 160) : ("Compra " + nombre + " en Esencia Perfumeria. Envio gratis en Bahia Blanca y envios a todo el pais."));
}
if (canonical) canonical.setAttribute("href", "https://www.esenciaperfumeria.com.ar" + productUrl(selectedProduct));
} else if (selectedBlogPost) {
// Mismo mecanismo que arriba pero para una nota del blog abierta.
document.title = (selectedBlogPost.titulo || "Blog") + " | Blog Esencia Perfumeria";
const metaDesc = document.querySelector('meta[name="description"]');
if (metaDesc) metaDesc.setAttribute("content", (selectedBlogPost.resumen || "").trim().slice(0, 160) || ("Notas y guias de Esencia Perfumeria: " + (selectedBlogPost.titulo || "")));
if (canonical) canonical.setAttribute("href", "https://www.esenciaperfumeria.com.ar/blog/" + selectedBlogPost.id);
} else if (page === "confianza") {
document.title = "Comprá con confianza | Esencia Perfumería";
const metaDesc = document.querySelector('meta[name="description"]');
if (metaDesc) metaDesc.setAttribute("content", "Perfumes 100% originales, pago seguro con Nave y Mercado Pago, envíos a todo el país, retiro en Bahía Blanca y cambios. Todo lo que tenés que saber antes de comprar en Esencia Perfumería.");
if (canonical) canonical.setAttribute("href", "https://www.esenciaperfumeria.com.ar/confianza");
} else if (page === "blog") {
document.title = "Blog de perfumes: guías y consejos | Esencia Perfumería";
const metaDesc = document.querySelector('meta[name="description"]');
if (metaDesc) metaDesc.setAttribute("content", "Guías y consejos para elegir tu perfume árabe o de diseñador. Blog de Esencia Perfumería, Bahía Blanca.");
if (canonical) canonical.setAttribute("href", "https://www.esenciaperfumeria.com.ar/blog");
} else {
document.title = "Perfumes en Bahía Blanca | Esencia Perfumeria - Envío Gratis";
const metaDesc = document.querySelector('meta[name="description"]');
if (metaDesc) metaDesc.setAttribute("content", "Perfumes arabes y de disenador 100% originales en Bahia Blanca, con envio gratis en la ciudad y envios a todo el pais. Mas de 300 fragancias.");
if (canonical) canonical.setAttribute("href", "https://www.esenciaperfumeria.com.ar/");
}
}, [selectedProduct, selectedBlogPost, page]);

// JSON-LD "BlogPosting" para cada nota del blog abierta, asi Google puede
// mostrarla como articulo (con fecha, autor y editor) en vez de solo como
// pagina generica. Se arma/borra dinamicamente igual que el Product de
// arriba (id="ld-blog-posting"), sin tocar el index.html.
useEffect(() => {
try {
let script = document.getElementById("ld-blog-posting");
if (!selectedBlogPost) {
if (script) script.remove();
return;
}
const b = selectedBlogPost;
const fechaPublicacion = b.createdAt && b.createdAt.toDate ? b.createdAt.toDate().toISOString() : undefined;
const blogLd = {
"@context": "https://schema.org",
"@type": "BlogPosting",
"headline": b.titulo,
"description": (b.resumen || "").slice(0, 160) || undefined,
"image": b.imagen || undefined,
"datePublished": fechaPublicacion,
"author": { "@type": "Organization", "name": "Esencia Perfumeria" },
"publisher": {
"@type": "Organization",
"name": "Esencia Perfumeria",
"logo": { "@type": "ImageObject", "url": "https://res.cloudinary.com/z16tezzd/image/upload/v1789694146/z9xjl5ij9bnskje3cuss.jpg" }
},
"mainEntityOfPage": "https://www.esenciaperfumeria.com.ar/blog/" + b.id
};
if (!script) {
script = document.createElement("script");
script.type = "application/ld+json";
script.id = "ld-blog-posting";
document.head.appendChild(script);
}
script.textContent = JSON.stringify(blogLd);
} catch {}
}, [selectedBlogPost]);

// JSON-LD "BreadcrumbList" (Inicio > Catalogo/Blog > pagina actual). Google
// puede mostrar esta ruta en vez de la URL pelada en el resultado de
// busqueda. Se arma/borra igual que los otros bloques dinamicos de arriba
// (id="ld-breadcrumb"), sin tocar el index.html.
useEffect(() => {
try {
let script = document.getElementById("ld-breadcrumb");
let items = null;
if (selectedProduct && isPerfume(selectedProduct)) {
items = [
{ name: "Inicio", url: "https://www.esenciaperfumeria.com.ar/" },
{ name: "Catalogo", url: "https://www.esenciaperfumeria.com.ar/#productsSection" },
{ name: getProductName(selectedProduct), url: "https://www.esenciaperfumeria.com.ar" + productUrl(selectedProduct) },
];
} else if (selectedBlogPost) {
items = [
{ name: "Inicio", url: "https://www.esenciaperfumeria.com.ar/" },
{ name: "Blog", url: "https://www.esenciaperfumeria.com.ar/blog" },
{ name: selectedBlogPost.titulo || "Nota", url: "https://www.esenciaperfumeria.com.ar/blog/" + selectedBlogPost.id },
];
}
if (!items) {
if (script) script.remove();
return;
}
const breadcrumbLd = {
"@context": "https://schema.org",
"@type": "BreadcrumbList",
"itemListElement": items.map((it, i) => ({
"@type": "ListItem",
"position": i + 1,
"name": it.name,
"item": it.url,
})),
};
if (!script) {
script = document.createElement("script");
script.type = "application/ld+json";
script.id = "ld-breadcrumb";
document.head.appendChild(script);
}
script.textContent = JSON.stringify(breadcrumbLd);
} catch {}
}, [selectedProduct, selectedBlogPost]);

useEffect(() => {
let unsub = () => {};
let cancelled = false;
loadAuthMod().then((mod) => {
if (cancelled) return;
const authInstance = mod.getAuth(app);
unsub = mod.onAuthStateChanged(authInstance, (u) => {
setUser(u);
if (u) {
loadMyPoints(u.uid);
loadMyReferral(u.uid);
syncCartFavoritesOnLogin(u.uid);
} else {
setCustomerPoints(null);
setRedeemPoints(false);
}
});
});
return () => { cancelled = true; unsub(); };
}, []);

const cartSyncTimerRef = useRef(null);
useEffect(() => {
if (!user) return;
if (cartSyncTimerRef.current) clearTimeout(cartSyncTimerRef.current);
cartSyncTimerRef.current = setTimeout(() => {
setDoc(doc(db, "carritosClientes", user.uid), { carrito: cart, favoritos: favorites, updatedAt: serverTimestamp() }, { merge: true }).catch(e => console.error("CART_SYNC_WRITE_ERROR", e));
}, 1500);
return () => { if (cartSyncTimerRef.current) clearTimeout(cartSyncTimerRef.current); };
}, [cart, favorites, user]);

// Visitantes sin cuenta: si dejaron su WhatsApp y un carrito sin terminar, se guarda una copia
// chica (nombre, WhatsApp y productos) para poder escribirles desde el panel de administracion.
// Cuando el carrito queda vacio (por ejemplo al terminar el pedido) se guarda vacio y deja de aparecer.
const guestCartTimerRef = useRef(null);
useEffect(() => {
if (user) return;
const tel = (customerPhone || "").replace(/\D/g, "");
if (tel.length < 8 || tel.length > 15) return;
let hadSaved = false;
try { hadSaved = localStorage.getItem("carritoVisitanteEsencia") === tel; } catch (e) {}
if (cart.length === 0 && !hadSaved) return;
if (guestCartTimerRef.current) clearTimeout(guestCartTimerRef.current);
guestCartTimerRef.current = setTimeout(() => {
const compact = cart.slice(0, 30).map(i => ({ id: String(i.id).slice(0, 80), nombre: String(getProductName(i)).slice(0, 120), precio: Number(i.precio) || 0, qty: Number(i.qty) || 1 }));
const total = compact.reduce((a, i) => a + i.precio * i.qty, 0);
setDoc(doc(db, "carritosVisitantes", tel), { nombre: (customerName || "").trim().slice(0, 80), telefono: tel, carrito: compact, total, updatedAt: serverTimestamp() })
.then(() => { try { if (compact.length) localStorage.setItem("carritoVisitanteEsencia", tel); else localStorage.removeItem("carritoVisitanteEsencia"); } catch (e) {} })
.catch(e => console.error("CARRITO_VISITANTE_WRITE_ERROR", e));
}, 4000);
return () => { if (guestCartTimerRef.current) clearTimeout(guestCartTimerRef.current); };
}, [cart, customerPhone, customerName, user]);

const [adminLoginBusy, setAdminLoginBusy] = useState(false);
const handleAdminLogin = async () => {
if (!adminPass) { setAdminError("Ingresa tu contrasena"); return; }
setAdminLoginBusy(true);
setAdminError("");
try {
const mod = await loadAuthMod();
const authInstance = mod.getAuth(app);
const cred = await mod.signInWithEmailAndPassword(authInstance, ADMIN_EMAIL, adminPass);
if (cred.user.email !== ADMIN_EMAIL) {
setAdminError("Esta cuenta no tiene permisos de administrador");
await mod.signOut(authInstance);
} else {
setIsAdmin(true);
setAdminPass("");
setPage("admin");
}
} catch (e) {
const map = { "auth/invalid-credential": "Correo o contrasena incorrectos.", "auth/wrong-password": "Correo o contrasena incorrectos.", "auth/user-not-found": "Todavia no creaste la cuenta de administrador. Mira las instrucciones en el codigo (ADMIN_EMAIL)." };
setAdminError(map[e.code] || "No pudimos iniciar sesion. Intenta de nuevo.");
}
setAdminLoginBusy(false);
};

const handleImageUpload = async (file, field = "imageUrl") => {
if (!file) return;
setUploading(true);
setUploadingField(field);
setUploadMsg("Subiendo archivo...");
const formData = new FormData();
formData.append("file", file);
formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
try {
const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
method: "POST",
body: formData,
});
const data = await res.json();
if (data.secure_url) {
setForm(f => ({ ...f, [field]: data.secure_url }));
setUploadMsg("Archivo subido correctamente");
} else {
setUploadMsg("Error al subir archivo");
}
} catch {
setUploadMsg("Error de conexion");
}
setUploading(false);
setUploadingField(null);
};

// ---- Carga masiva de productos (CSV) ----
const uploadFileToCloudinary = async (file) => {
const formData = new FormData();
formData.append("file", file);
formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
method: "POST",
body: formData,
});
const data = await res.json();
if (data.secure_url) return data.secure_url;
throw new Error("Error al subir la imagen");
};

const normalizeTagInput = (input) => {
const norm = (input || "").trim().toLowerCase();
if (!norm) return null;
const byKey = TAG_OPTIONS.find(t => t.key.toLowerCase() === norm);
if (byKey) return byKey.key;
const byLabel = TAG_OPTIONS.find(t => t.label.toLowerCase() === norm);
if (byLabel) return byLabel.key;
return null;
};

const PLACEHOLDER_IMAGE_URL = "https://placehold.co/300x300?text=Sin+Imagen";
// Filtro por aroma: familias de notas que el cliente reconoce, armadas con las notas cargadas en cada producto.
const normAroma = (t) => (t || "").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const AROMAS = [
{ k: "vainilla", e: "🍦", l: "Vainilla", kw: ["vainilla", "vanilla"] },
{ k: "ambar", e: "🧡", l: "Ámbar", kw: ["ambar", "ambarino", "ambroxan"] },
{ k: "citrico", e: "🍋", l: "Cítricos", kw: ["citrico", "citricos", "bergamota", "limon", "mandarina", "naranja", "pomelo", "lima", "yuzu"] },
{ k: "frutal", e: "🍑", l: "Frutal", kw: ["frutal", "frutales", "fruta", "frutas", "frutos", "manzana", "durazno", "pera", "frambuesa", "grosella", "cassis", "ciruela", "anana", "pina", "mango", "maracuya", "sandia", "cereza", "frutilla", "melon", "damasco", "lichi"] },
{ k: "floral", e: "🌸", l: "Floral", kw: ["floral", "florales", "flor", "flores", "rosa", "rosas", "jazmin", "azahar", "peonia", "lirio", "violeta", "iris", "tuberosa", "gardenia", "magnolia", "freesia", "mimosa", "orquidea", "heliotropo"] },
{ k: "dulce", e: "🍯", l: "Dulce / Gourmand", kw: ["caramelo", "chocolate", "cacao", "miel", "praline", "azucar", "gourmand", "toffee", "malvavisco", "galleta", "almendra", "avellana"] },
{ k: "cafe", e: "☕", l: "Café", kw: ["cafe", "espresso"] },
{ k: "coco", e: "🥥", l: "Coco", kw: ["coco"] },
{ k: "amaderado", e: "🪵", l: "Amaderado", kw: ["sandalo", "cedro", "vetiver", "pachuli", "patchouli", "guayaco", "roble"] },
{ k: "oud", e: "🕌", l: "Oud", kw: ["oud", "aoud", "agar"] },
{ k: "almizcle", e: "☁️", l: "Almizcle", kw: ["almizcle", "musk", "musc"] },
{ k: "especiado", e: "🌶️", l: "Especiado", kw: ["canela", "pimienta", "cardamomo", "jengibre", "clavo", "azafran", "especias", "especiado", "especiada", "nuez", "anis"] },
{ k: "fresco", e: "🌊", l: "Fresco / Acuático", kw: ["marino", "marina", "acuatico", "acuatica", "menta", "pepino", "ozonico", "brisa", "sal"] },
{ k: "tabaco", e: "🍂", l: "Tabaco / Cuero", kw: ["tabaco", "cuero", "ahumado", "humo", "incienso"] },
{ k: "lavanda", e: "💜", l: "Lavanda", kw: ["lavanda", "lavandin"] },
];
const AROMA_TOK = new WeakMap();
const aromaTextoDe = (p) => [p.notas, p.notasSalida, p.notasCorazon, p.notasFondo].filter(Boolean).join(" ");
const aromaTokens = (p) => {
let t = AROMA_TOK.get(p);
if (!t) { t = normAroma(aromaTextoDe(p)).replace(/pimienta rosa/g, "pimienta").split(/[^a-z0-9]+/).filter(Boolean); AROMA_TOK.set(p, t); }
return t;
};
const aromaCoincide = (p, a) => { const t = aromaTokens(p); return a.kw.some(k => t.some(w => w === k || (k.length >= 6 && w.startsWith(k)))); };
let AROMA_CUENTAS = { ref: null, res: [] };
const aromasConCuenta = (todos, base) => {
if (AROMA_CUENTAS.ref === todos) return AROMA_CUENTAS.res;
const disp = base.filter(p => (p.disponibilidad || "stock") !== "agotado");
const res = AROMAS.map(a => ({ ...a, n: disp.filter(p => aromaCoincide(p, a)).length })).filter(a => a.n >= 3 && a.n <= disp.length * 0.65);
AROMA_CUENTAS = { ref: todos, res };
return res;
};
const DIA_MS = 86400000;
const fechaLanzamiento = (p) => { const l = Number(p.lanzadoAt); if (l > 0) return l; return p.createdAt && p.createdAt.toMillis ? p.createdAt.toMillis() : 0; };

// Avisos del panel admin: sonido corto y notificacion del navegador (si el admin la activo).
const avisoSonoro = () => {
try {
const Ctx = window.AudioContext || window.webkitAudioContext;
if (Ctx) { const ac = new Ctx(); [0, 0.22].forEach((t, i) => { const o = ac.createOscillator(); const g = ac.createGain(); o.frequency.value = i ? 1175 : 880; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.18); }); }
} catch (e) {}
};
const notificarNavegador = (titulo, cuerpo) => {
try { if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(titulo, { body: cuerpo || "" }); } catch (e) {}
};
const BULK_CSV_HEADERS = ["id", "nombre", "precio", "precioOriginal", "descripcion", "marca", "genero", "tipoPerfume", "temporada", "duracion", "notas", "disponibilidad", "diasHabiles", "imagen", "imageUrl", "foto2", "foto3", "inspiradoEn", "similitud", "stockBajo", "precioDecant5", "precioDecant10", "etiquetas", "notasSalida", "notasCorazon", "notasFondo"];
const BULK_NUMERIC_FIELDS = ["precio", "precioOriginal", "similitud", "stockBajo", "precioDecant5", "precioDecant10"];
const BULK_TEXT_FIELDS = ["descripcion", "marca", "genero", "tipoPerfume", "temporada", "duracion", "notas", "foto2", "foto3", "inspiradoEn", "notasSalida", "notasCorazon", "notasFondo"];

const parseCSVText = (text) => {
const rows = [];
let row = [], field = "", inQuotes = false;
const clean = text.replace(/^﻿/, "");
for (let i = 0; i < clean.length; i++) {
const c = clean[i], next = clean[i + 1];
if (inQuotes) {
if (c === '"' && next === '"') { field += '"'; i++; }
else if (c === '"') { inQuotes = false; }
else field += c;
} else if (c === '"') {
inQuotes = true;
} else if (c === ",") {
row.push(field); field = "";
} else if (c === "\n" || c === "\r") {
if (c === "\r" && next === "\n") i++;
row.push(field); field = "";
if (row.some(v => v.trim() !== "")) rows.push(row);
row = [];
} else {
field += c;
}
}
if (field !== "" || row.length) { row.push(field); if (row.some(v => v.trim() !== "")) rows.push(row); }
return rows;
};

const downloadCSVFile = (rows, filename) => {
const csv = rows.map(row => row.map(v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";
const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
a.href = url;
a.download = filename;
document.body.appendChild(a);
a.click();
document.body.removeChild(a);
URL.revokeObjectURL(url);
};

const downloadBulkTemplate = () => {
const example = ["", "Dior Sauvage EDP 100 ml", "120000", "180000", "Fragancia amaderada y fresca, ideal para uso diario.", "Dior", "masculino", "disenador", "todo_anio", "8 a 10 horas", "Amaderado Aromatico. Citrico, especiado, elegante.", "stock", "", "", "https://i.imgur.com/ejemplo.jpg", "", "", "", "", "", "", "", "mas_vendidos|novedades"];
downloadCSVFile([BULK_CSV_HEADERS, example], "plantilla_productos_esencia.csv");
};

// Exporta el catalogo actual (con su "id" de cada producto) para poder editarlo en Excel/Sheets
// y volver a subirlo: si una fila trae "id", el importador actualiza ese producto en vez de duplicarlo.
// Asi se puede reponer stock, cambiar precios o marcar "agotado" de muchos perfumes a la vez.
const exportCatalogToCSV = () => {
const perfumes = products.filter(p => (p.categoria || "perfume") === "perfume" && !!p.nombre);
if (!perfumes.length) { alert("Todavia no hay productos para exportar."); return; }
const rows = perfumes.map(p => [
p.id,
p.nombre || "",
p.precio ?? "",
p.precioOriginal ?? "",
p.descripcion || "",
p.marca || "",
p.genero || "",
p.tipoPerfume || "",
p.temporada || "",
p.duracion || "",
p.notas || "",
p.disponibilidad || "stock",
p.diasHabiles || "",
"",
p.imageUrl || "",
p.foto2 || "",
p.foto3 || "",
p.inspiradoEn || "",
p.similitud ?? "",
p.stockBajo ?? "",
p.precioDecant5 ?? "",
p.precioDecant10 ?? "",
(p.etiquetas || []).join("|"),
p.notasSalida || "",
p.notasCorazon || "",
p.notasFondo || "",
]);
downloadCSVFile([BULK_CSV_HEADERS, ...rows], "catalogo_esencia_" + new Date().toISOString().slice(0, 10) + ".csv");
};

const handleBulkCsvSelect = async (file) => {
if (!file) return;
setBulkResults([]);
try {
const text = await file.text();
const rows = parseCSVText(text);
if (rows.length < 2) { alert("El CSV no tiene filas de datos debajo del encabezado."); return; }
const headers = rows[0].map(h => h.trim());
const objs = rows.slice(1).map(r => {
const obj = {};
headers.forEach((h, i) => { obj[h] = (r[i] || "").trim(); });
return obj;
});
setBulkRows(objs);
} catch (e) {
alert("No pudimos leer ese archivo. Asegurate de que sea un CSV.");
}
};

const handleBulkImagesSelect = (fileList) => {
const map = {};
Array.from(fileList || []).forEach(f => { map[f.name.trim().toLowerCase()] = f; });
bulkFilesRef.current = map;
setBulkImagesCount(Object.keys(map).length);
};

const bulkRowIsUpdate = (r) => !!(r.id && r.id.trim());
const bulkRowExistingProduct = (r) => bulkRowIsUpdate(r) ? products.find(p => p.id === r.id.trim()) : null;
const bulkRowHasImage = (r) => bulkRowIsUpdate(r) || !!(r.imageUrl && r.imageUrl.trim()) || !!(r.imagen && bulkFilesRef.current[r.imagen.trim().toLowerCase()]);
// La imagen ya no es obligatoria para publicar: las filas sin imagen se publican
// con un placeholder y se pueden completar despues a mano.
const bulkRowAction = (r) => {
if (!bulkRowIsUpdate(r)) return { type: "new" };
const existing = bulkRowExistingProduct(r);
if (!existing) return { type: "error", msg: "ID no encontrado" };
return { type: "update", existing };
};

const handleBulkPublish = async () => {
if (!bulkRows.length || bulkPublishing) return;
setBulkPublishing(true);
setBulkResults([]);
const results = [];
for (let i = 0; i < bulkRows.length; i++) {
const r = bulkRows[i];
setBulkProgress({ done: i, total: bulkRows.length });
const isUpdate = bulkRowIsUpdate(r);
const label = r.nombre || (isUpdate ? "Actualizacion sin nombre" : `Fila ${i + 2}`);
try {
if (isUpdate) {
const existing = products.find(p => p.id === r.id.trim());
if (!existing) throw new Error(`No encontramos ningun producto con el id "${r.id.trim()}" (¿lo modificaste al editar el CSV?)`);
const patch = {};
if (r.nombre && r.nombre.trim()) patch.nombre = r.nombre.trim();
BULK_NUMERIC_FIELDS.forEach(f => { if (r[f] && r[f].trim() !== "") { const n = Number(r[f]); if (!isNaN(n)) patch[f] = n; } });
BULK_TEXT_FIELDS.forEach(f => { if (r[f] && r[f].trim() !== "") patch[f] = r[f].trim(); });
if (r.disponibilidad && ["stock", "pedido", "agotado"].includes(r.disponibilidad.trim())) {
patch.disponibilidad = r.disponibilidad.trim();
patch.diasHabiles = patch.disponibilidad === "pedido" ? (r.diasHabiles || existing.diasHabiles || "3") : null;
if (patch.disponibilidad === "stock" && (existing.disponibilidad || "stock") !== "stock" && Number(existing.precio || 0) > 0) patch.stockVolvioAt = Date.now();
}
if (patch.precio > 0 && !(Number(existing.precio || 0) > 0)) patch.lanzadoAt = Date.now();
if (r.etiquetas && r.etiquetas.trim() !== "") {
patch.etiquetas = r.etiquetas.split("|").map(t => normalizeTagInput(t)).filter(Boolean);
}
let imageUrl = (r.imageUrl || "").trim();
if (!imageUrl && r.imagen && r.imagen.trim()) {
const file = bulkFilesRef.current[r.imagen.trim().toLowerCase()];
if (file) imageUrl = await uploadFileToCloudinary(file);
}
if (imageUrl) patch.imageUrl = imageUrl;
if (Object.keys(patch).length === 0) throw new Error("La fila no tiene ningun campo para actualizar (todo vacio salvo el id)");
await updateDoc(doc(db, "productos", r.id.trim()), patch);
results.push({ nombre: label, ok: true, action: "Actualizado" });
} else {
if (!r.nombre || !r.nombre.trim()) throw new Error("Falta el nombre");
if (r.precio && isNaN(Number(r.precio))) throw new Error("El precio no es un numero");
let imageUrl = (r.imageUrl || "").trim();
if (!imageUrl && r.imagen && r.imagen.trim()) {
const file = bulkFilesRef.current[r.imagen.trim().toLowerCase()];
if (file) imageUrl = await uploadFileToCloudinary(file);
}
// La imagen es opcional: si no se encontro o no se cargo ninguna, el producto
// se publica igual con una imagen placeholder que despues se puede reemplazar
// a mano desde "Editar producto".
if (!imageUrl) imageUrl = PLACEHOLDER_IMAGE_URL;
const disp = ["stock", "pedido", "agotado"].includes((r.disponibilidad || "").trim()) ? r.disponibilidad.trim() : "stock";
const etiquetas = (r.etiquetas || "").split("|").map(t => normalizeTagInput(t)).filter(Boolean);
const productData = {
nombre: r.nombre.trim(),
precio: r.precio ? Number(r.precio) : 0,
borrador: !r.precio,
precioOriginal: r.precioOriginal ? Number(r.precioOriginal) : null,
descripcion: r.descripcion || "",
imageUrl,
foto2: r.foto2 || null,
foto3: r.foto3 || null,
fotoMano: null,
fotoCaja: null,
videoUrl: null,
disponibilidad: disp,
diasHabiles: disp === "pedido" ? (r.diasHabiles || "3") : null,
categoria: "perfume",
marca: r.marca || null,
genero: r.genero || null,
temporada: r.temporada || null,
tipoPerfume: r.tipoPerfume || null,
duracion: r.duracion || null,
notas: r.notas || null,
notasSalida: r.notasSalida || null, notasCorazon: r.notasCorazon || null, notasFondo: r.notasFondo || null,
inspiradoEn: r.inspiradoEn || null,
similitud: r.similitud ? Number(r.similitud) : null,
stockBajo: r.stockBajo ? Number(r.stockBajo) : null,
etiquetas,
precioDecant5: r.precioDecant5 ? Number(r.precioDecant5) : null,
precioDecant10: r.precioDecant10 ? Number(r.precioDecant10) : null,
};
await addDoc(collection(db, "productos"), { ...productData, createdAt: serverTimestamp() });
results.push({ nombre: label, ok: true, action: r.precio ? "Publicado" : "Cargado como borrador (falta el precio para lanzarlo)" });
}
} catch (e) {
results.push({ nombre: label, ok: false, error: e.message });
}
}
setBulkProgress({ done: bulkRows.length, total: bulkRows.length });
setBulkResults(results);
setBulkPublishing(false);
if (results.every(r => r.ok)) {
setBulkRows([]);
bulkFilesRef.current = {};
setBulkImagesCount(0);
if (bulkCsvInputRef.current) bulkCsvInputRef.current.value = "";
if (bulkImagesInputRef.current) bulkImagesInputRef.current.value = "";
}
};

const handleAplicarAjuste = async () => {
if (ajusteBusy) return;
const pct = Number(ajustePct); const paso = Number(ajustePaso) || 100;
if (!isFinite(pct) || pct <= 0 || pct > 30) { alert("Ingresá un porcentaje entre 0,1 y 30."); return; }
const plan = ajustePlan(products, pct, paso);
if (plan.filas.length === 0) { alert("No hay productos para actualizar."); return; }
setAjusteBusy(true); setAjusteResultado(null); setAjusteProg({ done: 0, total: plan.filas.length });
// 1) Respaldo con los precios ANTERIORES (se puede volver atras subiendolo en "Carga masiva").
try {
downloadCSVFile([["id", "nombre", "precio", "precioOriginal", "precioDecant5", "precioDecant10"], ...plan.filas.map(f => [f.id, f.nombre, f.anterior.precio, f.anterior.precioOriginal, f.anterior.precioDecant5, f.anterior.precioDecant10])], "respaldo_precios_antes_del_ajuste_" + new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-") + ".csv");
} catch (e) { console.error("AJUSTE_BACKUP_ERROR", e); }
let ok = 0; const errores = [];
for (let i = 0; i < plan.filas.length; i += 10) {
const lote = plan.filas.slice(i, i + 10);
await Promise.all(lote.map(async f => {
try { await updateDoc(doc(db, "productos", f.id), f.patch); ok++; }
catch (e) { console.error("AJUSTE_ERROR", f.id, e); errores.push(f.nombre); }
}));
setAjusteProg({ done: Math.min(i + 10, plan.filas.length), total: plan.filas.length });
}
try { await setDoc(doc(db, "productos", "_site_catalog_version"), { v: Date.now() }); } catch (e) { console.error("CATALOG_VERSION_ERROR", e); }
try { localStorage.setItem("ajustePreciosUltimo", JSON.stringify({ pct, ok, at: Date.now() })); } catch (e) {}
setAjusteResultado({ ok, errores, pct });
setAjusteConfirm("");
setAjusteBusy(false);
};

const handleSaveCyberIds = async () => {
if (!cyberIdsForm) return;
setCyberSaving(true);
try {
await setDoc(doc(db, "productos", "_site_banner"), { cyberIds: cyberIdsForm, cyberUpdatedAt: serverTimestamp() }, { merge: true });
setCyberIdsForm(null);
showToast("Ofertas Black Friday guardadas");
} catch (e) {
console.error("CYBER_SAVE_ERROR", e);
showToast("No se pudieron guardar las ofertas Black Friday");
}
setCyberSaving(false);
};

const handleSaveBanner = async () => {
if (!bannerForm) return;
setBannerSaving(true);
try {
await setDoc(doc(db, "productos", "_site_banner"), {
bannerEnabled: !!bannerForm.bannerEnabled,
bannerTexto: (bannerForm.bannerTexto || "").trim(),
bannerLink: (bannerForm.bannerLink || "").trim(),
bannerCtaLabel: (bannerForm.bannerCtaLabel || "").trim(),
bannerFechaObjetivo: bannerForm.bannerFechaObjetivo || "",
updatedAt: serverTimestamp(),
}, { merge: true });
showToast("Banner guardado");
} catch (e) {
console.error("BANNER_SAVE_ERROR", e);
showToast("No se pudo guardar el banner");
}
setBannerSaving(false);
};

const handleSaveCatalogOrder = async () => {
if (!catalogOrderForm) return;
setCatalogOrderSaving(true);
try {
await setDoc(doc(db, "productos", "_site_catalog_order"), {
modo: catalogOrderForm.modo || "recomendado",
categoriaClave: catalogOrderForm.categoriaClave || "",
manualIds: catalogOrderForm.manualIds || [],
updatedAt: serverTimestamp(),
}, { merge: true });
showToast("Orden del catalogo guardado");
} catch (e) {
console.error("CATALOG_ORDER_SAVE_ERROR", e);
showToast("No se pudo guardar el orden del catalogo");
}
setCatalogOrderSaving(false);
};

const handleAddCupon = async () => {
const codigo = (cuponForm.codigo || "").trim().toUpperCase();
if (!codigo) return alert("Ingresa el codigo del cupon");
if (!cuponForm.valor || Number(cuponForm.valor) <= 0) return alert("Ingresa un valor de descuento mayor a 0");
setCuponSaving(true);
try {
await setDoc(doc(db, "cupones", codigo), {
tipo: cuponForm.tipo || "porcentaje",
valor: Number(cuponForm.valor) || 0,
minCompra: cuponForm.minCompra ? Number(cuponForm.minCompra) : null,
fechaExpiracion: cuponForm.fechaExpiracion || "",
activo: true,
createdAt: serverTimestamp(),
}, { merge: true });
setCuponForm({ codigo: "", tipo: "porcentaje", valor: "", minCompra: "", fechaExpiracion: "" });
showToast("Cupon " + codigo + " guardado");
} catch (e) {
console.error("CUPON_SAVE_ERROR", e);
showToast("No se pudo guardar el cupon");
}
setCuponSaving(false);
};

const handleToggleCupon = async (c) => {
try { await updateDoc(doc(db, "cupones", c.id), { activo: !c.activo }); } catch (e) { console.error("CUPON_TOGGLE_ERROR", e); }
};

const handleDeleteCupon = async (id) => {
if (!confirm("Eliminar el cupon " + id + "?")) return;
try { await deleteDoc(doc(db, "cupones", id)); } catch (e) { console.error("CUPON_DELETE_ERROR", e); }
};

// Descuento automatico por cantidad de perfumes (config, ver comentario junto
// a bannerConfig/catalogOrderConfig mas arriba).
const handleSavePerfumeCombo = async () => {
if (!perfumeComboForm) return;
setPerfumeComboSaving(true);
try {
await setDoc(doc(db, "productos", "_site_perfume_combo"), {
activo: !!perfumeComboForm.activo,
minCantidad: Math.max(2, Number(perfumeComboForm.minCantidad) || 2),
descuentoPct: Math.max(0, Math.min(90, Number(perfumeComboForm.descuentoPct) || 0)),
updatedAt: serverTimestamp(),
}, { merge: true });
showToast("Combo automatico guardado");
} catch (e) {
console.error("PERFUME_COMBO_SAVE_ERROR", e);
showToast("No se pudo guardar");
}
setPerfumeComboSaving(false);
};

// Combos armados a mano: CRUD sobre la coleccion "combos". Cada combo tiene varias
// fotos reales (la primera es la principal), contenido (perfumes y/o decants de 5/10 ml),
// precio especial y opciones (etiqueta, envio gratis, agotado, orden).
const handleComboImagesUpload = async (fileList) => {
const files = Array.from(fileList || []);
if (files.length === 0) return;
setComboUploading(true);
let fallo = false;
for (const file of files) {
try {
const link = await uploadFileToCloudinary(file);
setComboForm(f => ({ ...f, fotos: [...(f.fotos || []), link].slice(0, 8) }));
} catch (e) { fallo = true; }
}
if (fallo) showToast("Alguna foto no se pudo subir, probá de nuevo");
setComboUploading(false);
};
const handleComboFotoQuitar = (i) => setComboForm(f => ({ ...f, fotos: (f.fotos || []).filter((_, k) => k !== i) }));
const handleComboFotoPrincipal = (i) => setComboForm(f => { const arr = [...(f.fotos || [])]; const [x] = arr.splice(i, 1); return { ...f, fotos: [x, ...arr] }; });
const handleAddComboItem = (id, d) => setComboForm(f => ({ ...f, items: [...(f.items || []), { id, d }] }));
const handleRemoveComboItem = (idx) => setComboForm(f => ({ ...f, items: (f.items || []).filter((_, k) => k !== idx) }));
const comboItemsDe = (c) => (Array.isArray(c.items) && c.items.length ? c.items.map(it => ({ id: it.id, d: Number(it.d) || 0 })) : (c.productIds || []).map(id => ({ id, d: 0 })));
// Lineas del combo (producto + tamano) con nombre y precio de lista.
const comboLineasDe = (c, lista) => comboItemsDe(c).map(it => {
const p = lista.find(x => x.id === it.id);
if (!p) return null;
const precio = it.d === 5 ? (Number(p.precioDecant5) || 0) : it.d === 10 ? (Number(p.precioDecant10) || 0) : (Number(getProductPrice(p)) || 0);
return { p, d: it.d, precio, nombre: (it.d ? "Decant " + it.d + "ml · " : "") + getProductName(p), img: getProductImage(p) };
}).filter(Boolean);
const comboFotosDe = (c, lineas) => {
const f = (Array.isArray(c.fotos) ? c.fotos : []).filter(Boolean);
if (f.length) return f;
if (c.imagen) return [c.imagen];
return lineas.map(l => l.img).filter(Boolean).slice(0, 3);
};
const handleSaveCombo = async () => {
if (!comboForm.nombre.trim()) return alert("Ponele un nombre al combo");
const items = comboForm.items || [];
if (items.length === 0 && !String(comboForm.incluye || "").trim()) return alert("Agregá al menos un producto al combo (o escribí qué incluye)");
if (!comboForm.precioCombo || Number(comboForm.precioCombo) <= 0) return alert("Ingresa el precio especial del combo");
setComboSaving(true);
try {
const fotos = (comboForm.fotos || []).filter(Boolean);
const data = {
nombre: comboForm.nombre.trim(),
tipo: comboForm.tipo || "perfumes",
descripcion: String(comboForm.descripcion || "").trim(),
items,
productIds: Array.from(new Set(items.map(it => it.id))),
precioCombo: Number(comboForm.precioCombo),
precioLista: Number(comboForm.precioLista) > 0 ? Number(comboForm.precioLista) : 0,
fotos,
imagen: fotos[0] || "",
incluye: String(comboForm.incluye || "").trim(),
etiqueta: String(comboForm.etiqueta || "").trim(),
orden: comboForm.orden === "" || comboForm.orden === null || isNaN(Number(comboForm.orden)) ? 999 : Number(comboForm.orden),
envioGratis: !!comboForm.envioGratis,
agotado: !!comboForm.agotado,
};
if (editingComboId) {
await updateDoc(doc(db, "combos", editingComboId), data);
} else {
await addDoc(collection(db, "combos"), { ...data, activo: true, createdAt: serverTimestamp() });
}
setComboForm(COMBO_VACIO);
setEditingComboId(null);
showToast("Combo guardado");
} catch (e) {
console.error("COMBO_SAVE_ERROR", e);
showToast("No se pudo guardar el combo");
}
setComboSaving(false);
};
const comboAForm = (c) => ({
nombre: c.nombre || "",
tipo: c.tipo || "perfumes",
descripcion: c.descripcion || "",
items: comboItemsDe(c),
precioCombo: c.precioCombo || "",
precioLista: c.precioLista || "",
fotos: Array.isArray(c.fotos) && c.fotos.length ? c.fotos : (c.imagen ? [c.imagen] : []),
incluye: c.incluye || "",
etiqueta: c.etiqueta || "",
orden: c.orden && c.orden !== 999 ? c.orden : "",
envioGratis: !!c.envioGratis,
agotado: !!c.agotado,
});
const handleEditCombo = (c) => {
setEditingComboId(c.id);
setComboForm(comboAForm(c));
};
const handleDuplicarCombo = (c) => {
setEditingComboId(null);
setComboForm({ ...comboAForm(c), nombre: (c.nombre || "Combo") + " (copia)" });
showToast("Copia lista: cambiá lo que quieras y tocá Crear combo");
};
const handleCancelComboEdit = () => {
setEditingComboId(null);
setComboForm(COMBO_VACIO);
};
const handleToggleCombo = async (c) => {
try { await updateDoc(doc(db, "combos", c.id), { activo: !c.activo }); } catch (e) { console.error("COMBO_TOGGLE_ERROR", e); }
};
const handleToggleComboAgotado = async (c) => {
try { await updateDoc(doc(db, "combos", c.id), { agotado: !c.agotado }); } catch (e) { console.error("COMBO_AGOTADO_ERROR", e); }
};
const handleDeleteCombo = async (id) => {
if (!confirm("Eliminar este combo?")) return;
try { await deleteDoc(doc(db, "combos", id)); } catch (e) { console.error("COMBO_DELETE_ERROR", e); }
};

// Captura de email para newsletter (ademas de la Lista VIP de WhatsApp). El id
// del documento es el email en minuscula para no duplicar si alguien se
// vuelve a suscribir.
const handleSubscribeNewsletter = async () => {
const email = (newsletterEmail || "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast("Ingresa un email valido"); return; }
setNewsletterSaving(true);
try {
await setDoc(doc(db, "newsletterSuscriptores", email), {
email,
createdAt: serverTimestamp(),
}, { merge: true });
setNewsletterEmail("");
showToast("Listo! Te vamos a avisar de las novedades por email");
} catch (e) {
console.error("NEWSLETTER_SUBSCRIBE_ERROR", e);
showToast("No pudimos guardar tu email, intenta de nuevo");
}
setNewsletterSaving(false);
};

// Pide el WhatsApp en vez del email: es un contacto mas directo (casi nadie
// revisa el mail, pero el celular lo mira todo el mundo) y sirve como base
// mas solida para avisar ofertas o eventos de la marca. Usa la misma
// coleccion que el newsletter (newsletterSuscriptores) porque las reglas de
// seguridad ya permiten crear ahi sin loguearse; el id es el numero (solo
// digitos) para no duplicar si alguien completa el popup mas de una vez.
const handleWelcomePopupSubscribe = async () => {
const digits = (welcomePopupPhone || "").replace(/\D/g, "");
if (digits.length < 8 || digits.length > 15) { showToast("Ingresa un numero de telefono valido"); return; }
setWelcomePopupSaving(true);
try {
await setDoc(doc(db, "newsletterSuscriptores", digits), {
telefono: welcomePopupPhone.trim(),
origen: "popup_bienvenida",
cuponEntregado: WELCOME_COUPON_CODE,
createdAt: serverTimestamp(),
}, { merge: true });
setWelcomePopupDone(true);
} catch (e) {
console.error("WELCOME_POPUP_SUBSCRIBE_ERROR", e);
showToast("No pudimos guardar tu numero, intenta de nuevo");
}
setWelcomePopupSaving(false);
};

const exportNewsletterToCSV = () => {
if (!emailSubs.length) { alert("Todavia no hay suscriptores para exportar."); return; }
const rows = [["email", "fecha"], ...emailSubs.map(s => [s.email || s.id, s.createdAt && s.createdAt.toDate ? s.createdAt.toDate().toLocaleDateString("es-AR") : ""])];
downloadCSVFile(rows, "suscriptores_newsletter_esencia.csv");
};

const handleDeleteNewsletterSub = async (id) => {
if (!confirm("Eliminar este suscriptor?")) return;
try { await deleteDoc(doc(db, "newsletterSuscriptores", id)); } catch (e) { console.error("NEWSLETTER_DELETE_ERROR", e); }
};

const exportPopupContactsToCSV = () => {
if (!popupContacts.length) { alert("Todavia no hay contactos para exportar."); return; }
const rows = [["telefono", "fecha"], ...popupContacts.map(c => [c.telefono || c.id, c.createdAt && c.createdAt.toDate ? c.createdAt.toDate().toLocaleDateString("es-AR") : ""])];
downloadCSVFile(rows, "contactos_whatsapp_popup_esencia.csv");
};

const handleDeletePopupContact = async (id) => {
if (!confirm("Eliminar este contacto?")) return;
try { await deleteDoc(doc(db, "newsletterSuscriptores", id)); } catch (e) { console.error("POPUP_CONTACT_DELETE_ERROR", e); }
};

const handleAddProduct = async () => {
if (!form.nombre.trim()) return alert("Ingresa el nombre del producto");
if (!form.precio) return alert("Ingresa el precio");
const productData = {
nombre: form.nombre,
precio: Number(form.precio),
precioOriginal: form.precioOriginal ? Number(form.precioOriginal) : null,
descripcion: form.descripcion,
imageUrl: form.imageUrl || PLACEHOLDER_IMAGE_URL,
foto2: form.foto2 || null,
foto3: form.foto3 || null,
fotoMano: form.fotoMano || null,
fotoCaja: form.fotoCaja || null,
videoUrl: form.videoUrl || null,
disponibilidad: form.disponibilidad,
diasHabiles: form.disponibilidad === "pedido" ? form.diasHabiles : null,
categoria: "perfume",
marca: form.marca || null,
genero: form.genero || null,
temporada: form.temporada || null,
tipoPerfume: form.tipoPerfume || null,
duracion: form.duracion || null,
notas: form.notas || null,
notasSalida: form.notasSalida || null, notasCorazon: form.notasCorazon || null, notasFondo: form.notasFondo || null,
inspiradoEn: form.inspiradoEn || null,
similitud: form.similitud ? Number(form.similitud) : null, stockBajo: form.stockBajo ? Number(form.stockBajo) : null, etiquetas: form.etiquetas || [], precioDecant5: form.precioDecant5 ? Number(form.precioDecant5) : null, precioDecant10: form.precioDecant10 ? Number(form.precioDecant10) : null
};
if (editingId) {
const previo = products.find(x => x.id === editingId);
if (previo) {
if (productData.disponibilidad === "stock" && (previo.disponibilidad || "stock") !== "stock" && Number(previo.precio || 0) > 0) productData.stockVolvioAt = Date.now();
if (Number(productData.precio) > 0 && !(Number(previo.precio || 0) > 0)) productData.lanzadoAt = Date.now();
}
await updateDoc(doc(db, "productos", editingId), productData);
setEditingId(null);
} else {
await addDoc(collection(db, "productos"), { ...productData, createdAt: serverTimestamp() });
}
setForm({ nombre: "", precio: "", precioOriginal: "", descripcion: "", imageUrl: "", foto2: "", foto3: "", fotoMano: "", fotoCaja: "", videoUrl: "", disponibilidad: "stock", diasHabiles: "3", categoria: "perfume", marca: "", genero: "", temporada: "", tipoPerfume: "", duracion: "", notas: "", notasSalida: "", notasCorazon: "", notasFondo: "", inspiradoEn: "", similitud: "", stockBajo: "", etiquetas: [], precioDecant5: "", precioDecant10: "" });
setUploadMsg("");
if (fileInputRef.current) fileInputRef.current.value = "";
if (foto2Ref.current) foto2Ref.current.value = "";
if (foto3Ref.current) foto3Ref.current.value = "";
if (fotoManoRef.current) fotoManoRef.current.value = "";
if (fotoCajaRef.current) fotoCajaRef.current.value = "";
if (videoRef.current) videoRef.current.value = "";
alert("Producto agregado exitosamente");
};

const handleEditProduct = (p) => {
setAdminTab("productos"); setAdminSub(s => ({ ...s, productos: "cargar" }));
setEditingId(p.id);
setForm({
nombre: p.nombre || "",
precio: p.precio || "",
precioOriginal: p.precioOriginal || "",
descripcion: p.descripcion || "",
imageUrl: p.imageUrl || p.foto || p.image || p.img || "",
foto2: p.foto2 || "",
foto3: p.foto3 || "",
fotoMano: p.fotoMano || "",
fotoCaja: p.fotoCaja || "",
videoUrl: p.videoUrl || "",
disponibilidad: p.disponibilidad || "stock",
diasHabiles: p.diasHabiles || "3",
categoria: p.categoria || "perfume",
marca: p.marca || "",
genero: p.genero || "",
temporada: p.temporada || "",
tipoPerfume: p.tipoPerfume || "",
duracion: p.duracion || "",
notas: p.notas || "",
notasSalida: p.notasSalida || "", notasCorazon: p.notasCorazon || "", notasFondo: p.notasFondo || "",
inspiradoEn: p.inspiradoEn || "",
similitud: p.similitud || "", stockBajo: p.stockBajo || "", etiquetas: p.etiquetas || [], precioDecant5: p.precioDecant5 || "", precioDecant10: p.precioDecant10 || ""
});
window.scrollTo({ top: 0, behavior: "smooth" });
};

const handleCancelEdit = () => {
setEditingId(null);
setForm({ nombre: "", precio: "", precioOriginal: "", descripcion: "", imageUrl: "", foto2: "", foto3: "", fotoMano: "", fotoCaja: "", videoUrl: "", disponibilidad: "stock", diasHabiles: "3", categoria: "perfume", marca: "", genero: "", temporada: "", tipoPerfume: "", duracion: "", notas: "", notasSalida: "", notasCorazon: "", notasFondo: "", inspiradoEn: "", similitud: "", stockBajo: "", etiquetas: [], precioDecant5: "", precioDecant10: "" });
setUploadMsg("");
};

const handleDeleteProduct = async (id) => {
if (!confirm("Eliminar este producto?")) return;
await deleteDoc(doc(db, "productos", id));
};

// --- Blog: CRUD del panel admin ---
// Genera una URL amigable a partir del titulo (o de lo que el admin haya
// escrito a mano en el campo "slug"), sacando acentos y caracteres raros.
const slugify = (s) => String(s || "").toLowerCase()
.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

const handleBlogImageUpload = async (file) => {
if (!file) return;
setBlogUploading(true);
try {
const link = await uploadFileToCloudinary(file);
setBlogForm(f => ({ ...f, imagen: link }));
} catch (e) {
alert("No pudimos subir la imagen. Intenta de nuevo.");
}
setBlogUploading(false);
};

// El slug se usa como ID del documento (como ya se hace con referralCodes):
// asi "/blog/<slug>" mapea directo a un documento, sin necesidad de una
// consulta aparte. Una vez creada la nota, el slug queda fijo (no se puede
// editar) para que un link ya compartido nunca se rompa.
const handleSaveBlogPost = async () => {
if (!blogForm.titulo.trim()) return alert("Ingresa el titulo de la nota");
if (!blogForm.contenido.trim()) return alert("Ingresa el contenido de la nota");
const slug = editingBlogSlug || slugify(blogForm.slug || blogForm.titulo);
if (!slug) return alert("No se pudo generar la URL de la nota, proba con otro titulo.");
setBlogSaving(true);
try {
const payload = {
titulo: blogForm.titulo.trim(),
slug,
resumen: blogForm.resumen.trim(),
contenido: blogForm.contenido,
imagen: blogForm.imagen || "",
categoria: blogForm.categoria,
publicado: !!blogForm.publicado,
updatedAt: serverTimestamp(),
};
if (!editingBlogSlug) payload.createdAt = serverTimestamp();
await setDoc(doc(db, "blogPosts", slug), payload, { merge: true });
setBlogForm({ titulo: "", slug: "", resumen: "", contenido: "", imagen: "", categoria: "guia-compra", publicado: false });
setEditingBlogSlug(null);
alert("Nota guardada");
} catch (e) {
console.error("BLOG_SAVE_ERROR", e);
alert("No pudimos guardar la nota. Intenta de nuevo.");
}
setBlogSaving(false);
};

const handleEditBlogPost = (b) => {
setEditingBlogSlug(b.id);
setBlogForm({ titulo: b.titulo || "", slug: b.slug || b.id || "", resumen: b.resumen || "", contenido: b.contenido || "", imagen: b.imagen || "", categoria: b.categoria || "guia-compra", publicado: !!b.publicado });
window.scrollTo({ top: 0, behavior: "smooth" });
};

const handleCancelBlogEdit = () => {
setEditingBlogSlug(null);
setBlogForm({ titulo: "", slug: "", resumen: "", contenido: "", imagen: "", categoria: "guia-compra", publicado: false });
};

const handleDeleteBlogPost = async (id) => {
if (!confirm("Eliminar esta nota del blog?")) return;
await deleteDoc(doc(db, "blogPosts", id));
};

const handleTogglePublishBlogPost = async (b) => {
try { await updateDoc(doc(db, "blogPosts", b.id), { publicado: !b.publicado, updatedAt: serverTimestamp() }); }
catch (e) { console.error("BLOG_PUBLISH_TOGGLE_ERROR", e); }
};

const handleAddResena = async () => {
if (!resenaForm.nombre.trim() || !resenaForm.texto.trim()) { alert("Completa al menos el nombre y el comentario del cliente."); return; }
setResenaSaving(true);
try {
await addDoc(collection(db, "resenas"), {
nombre: resenaForm.nombre.trim(),
ciudad: resenaForm.ciudad.trim(),
estrellas: Number(resenaForm.estrellas) || 5,
texto: resenaForm.texto.trim(),
foto: resenaForm.foto.trim(),
estado: "publicada", // el admin la esta tipeando el mismo, ya esta vista/aprobada
createdAt: serverTimestamp(),
});
setResenaForm({ nombre: "", ciudad: "", estrellas: "5", texto: "", foto: "" });
} catch (err) {
alert("Error al guardar la resena: " + err.message);
}
setResenaSaving(false);
};

const handleDeleteResena = async (id) => {
if (!confirm("Eliminar esta resena?")) return;
await deleteDoc(doc(db, "resenas", id));
};

// Aprobar/rechazar una resena que dejo un cliente por si mismo desde "/opinar".
const handlePublishResena = async (id) => {
try { await updateDoc(doc(db, "resenas", id), { estado: "publicada" }); } catch (e) { console.error("RESENA_PUBLISH_ERROR", e); alert("No pudimos publicar la resena, intenta de nuevo."); }
};
const handleRejectResena = async (id) => {
if (!confirm("Rechazar y eliminar esta resena? No se va a poder recuperar.")) return;
try { await deleteDoc(doc(db, "resenas", id)); } catch (e) { console.error("RESENA_REJECT_ERROR", e); }
};

// Subida de la foto que el CLIENTE adjunta en el formulario publico "/opinar"
// (misma logica que handleResenaImageUpload, pero apuntando a opinionForm).
const handleOpinionPhotoUpload = async (file) => {
if (!file) return;
setOpinionUploading(true);
const formData = new FormData();
formData.append("file", file);
formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
try {
const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
method: "POST",
body: formData,
});
const data = await res.json();
if (data.secure_url) {
setOpinionForm(f => ({ ...f, foto: data.secure_url }));
} else {
setOpinionError("No pudimos subir la foto. Intenta con otra imagen.");
}
} catch {
setOpinionError("Error de conexion al subir la foto.");
}
setOpinionUploading(false);
};

const handleSubmitOpinion = async () => {
if (!opinionForm.nombre.trim() || !opinionForm.texto.trim()) {
setOpinionError("Completa tu nombre y contanos tu experiencia.");
return;
}
if (!opinionForm.foto) {
setOpinionError("Subi una foto de tu perfume para completar tu opinion.");
return;
}
setOpinionError("");
setOpinionSaving(true);
try {
await addDoc(collection(db, "resenas"), {
nombre: opinionForm.nombre.trim(),
ciudad: opinionForm.ciudad.trim(),
estrellas: Number(opinionForm.estrellas) || 5,
texto: opinionForm.texto.trim(),
foto: opinionForm.foto,
estado: "pendiente",
createdAt: serverTimestamp(),
});
setOpinionSent(true);
} catch (err) {
console.error("OPINION_SUBMIT_ERROR", err);
setOpinionError("No pudimos enviar tu opinion. Intenta de nuevo en unos minutos.");
}
setOpinionSaving(false);
};

const handleShareProduct = async (product) => {
// Se comparte con /producto/<id> (no ?p=<id>) para que WhatsApp/Facebook/etc
// muestren la foto y el nombre de ESTE perfume en la vista previa del link:
// esa ruta pasa por api/og.js, que le arma el title/imagen correctos al bot
// que arma la vista previa (ver vercel.json). Al abrirla en un navegador
// normal, esa misma funcion redirige a ?p=<id> y la app sigue igual que
// siempre.
let shareUrl = window.location.origin + productUrl(product);
const _precioShare = Number(getProductPrice(product)) || 0;
const _transfShare = (!cyberOn && !esGiftCard(product) && _precioShare > 0) ? ` (${formatPrice(Math.round(_precioShare * (100 - TRANSFERENCIA_PCT) / 100))} con ${TRANSFERENCIA_PCT}% OFF por transferencia o efectivo)` : "";
const shareText = `Mira este perfume en Esencia Perfumeria: ${getProductName(product)} - ${formatPrice(_precioShare)}${_transfShare}`;
if (navigator.share) {
try {
await navigator.share({ title: getProductName(product), text: shareText, url: shareUrl });
} catch (e) { /* el cliente cancelo el dialogo nativo de compartir */ }
return;
}
try {
await navigator.clipboard.writeText(shareUrl);
showToast("Enlace copiado, listo para compartir");
} catch {
window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(shareText + " " + shareUrl)}`, "_blank");
}
};

const handleMarkAvisoContacted = async (id) => {
try { await updateDoc(doc(db, "avisosStock", id), { estado: "contactado" }); } catch (e) { console.error("AVISO_UPDATE_ERROR", e); }
};
const handleAvisarEnvio = async (p) => {
const seg = window.prompt("Código de seguimiento del envío (opcional). Dejalo vacío si no tiene:", p.seguimiento || "");
if (seg === null) return;
const link = waLinkEnvio(p, seg.trim());
if (!link) { alert("Revisá el formato del teléfono del cliente."); return; }
window.open(link, "_blank");
try { await updateDoc(doc(db, "pedidos", p.id), { envioAvisado: serverTimestamp(), seguimiento: seg.trim() || null }); } catch (e) { console.error("ENVIO_AVISADO_ERROR", e); alert("Se abrió WhatsApp, pero no se pudo guardar la marca de aviso."); }
};
const handleMarcarEntregado = async (p) => {
try { await updateDoc(doc(db, "pedidos", p.id), { entregadoAt: serverTimestamp() }); } catch (e) { console.error("ENTREGADO_ERROR", e); alert("No se pudo marcar como entregado. Probá de nuevo."); }
};
const handleDeleteAviso = async (id) => {
try { await deleteDoc(doc(db, "avisosStock", id)); } catch (e) { console.error("AVISO_DELETE_ERROR", e); }
};

const handleResenaImageUpload = async (file) => {
if (!file) return;
setResenaUploading(true);
const formData = new FormData();
formData.append("file", file);
formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
try {
const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
method: "POST",
body: formData,
});
const data = await res.json();
if (data.secure_url) {
setResenaForm(f => ({ ...f, foto: data.secure_url }));
} else {
alert("Error al subir la foto");
}
} catch {
alert("Error de conexion al subir la foto");
}
setResenaUploading(false);
};

const addToCart = (product, opts) => {
setCart(c => {
const exists = c.find(i => i.id === product.id);
if (exists) return c.map(i => i.id === product.id ? { ...i, qty: clampQty(i.qty + 1) } : i);
return [...c, { ...product, qty: 1 }];
});
if (!opts || !opts.silent) {
showToast((product.nombre || product.name || product.title || "Producto") + " agregado al carrito");
}
try {
const name = product.nombre || product.name || product.title || "Producto";
const price = Number(product.precio) || 0;
if (window.fbq) window.fbq("track", "AddToCart", { content_ids: metaIds(product), content_name: name, content_type: "product", value: price, currency: "ARS" });
if (window.gtag) window.gtag("event", "add_to_cart", { currency: "ARS", value: price, items: [{ item_id: product.id, item_name: name, price }] });
} catch (e) {}
};

const addDecantToCart = (product, size) => {
const price = size === 5 ? product.precioDecant5 : product.precioDecant10;
if (!price) return;
addToCart({
id: product.id + "_decant" + size,
nombre: (product.nombre || product.name || product.title || "Producto") + " - Decant " + size + "ml",
precio: Number(price),
imageUrl: product.imageUrl || product.foto || product.image || product.img || "",
disponibilidad: product.disponibilidad || "stock",
isDecant: true,
decantSize: size,
});
};

// Agrega un combo armado como UNA sola linea del carrito, con el precio
// especial ya fijo (no se reparte entre los productos): mas simple y evita
// pisar el precio individual de cada producto en otros lados del carrito.
// comboItems queda guardado solo para mostrar/informar que trae el combo.
const addComboToCart = (combo) => {
if (combo.agotado) return;
const lineas = comboLineasDe(combo, products);
const fotos = comboFotosDe(combo, lineas);
if (!(Number(combo.precioCombo) > 0)) return;
addToCart({
id: "combo_" + combo.id,
nombre: "🎁 Combo: " + combo.nombre,
precio: Number(combo.precioCombo) || 0,
imageUrl: fotos[0] || "",
isCombo: true,
envioGratis: !!combo.envioGratis,
comboItems: lineas.map(l => ({ id: l.p.id, nombre: l.nombre })),
comboPedidoDias: lineas.reduce((m, l) => (l.p && l.p.disponibilidad === "pedido") ? Math.max(m, diasEncargo(l.p)) : m, 0),
});
};

const removeFromCart = (id) => setCart(c => c.filter(i => i.id !== id));
const updateCartQty = (id, delta) => {
setCart(c => c.map(i => i.id === id ? { ...i, qty: capQtyDelta(i.qty + delta) } : i).filter(i => i.qty > 0));
};
const totalCart = cart.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
// El promedio y el conteo que se muestran en las cards, en el home y en cada
// producto salen SOLO de resenas ya publicadas (moderadas), nunca de las que
// todavia estan pendientes de aprobacion: asi el numero que ve el cliente es
// siempre uno que un humano ya reviso.
const resenasPublicadas = resenas.filter(r => r.estado !== "pendiente");
const reviewCount = resenasPublicadas.length;
const avgRating = reviewCount > 0 ? (resenasPublicadas.reduce((acc, r) => acc + (Number(r.estrellas) || 5), 0) / reviewCount).toFixed(1) : null;
// Le sumamos al JSON-LD "OnlineStore" de index.html (id="ld-organization")
// el campo aggregateRating apenas haya opiniones publicadas, para que
// Google pueda mostrar las estrellas de la tienda en los resultados de
// busqueda. Si todavia no hay opiniones, no se agrega el campo (Google
// penaliza el aggregateRating sin reviews reales detras).
useEffect(() => {
try {
const script = document.getElementById("ld-organization");
if (!script) return;
const data = JSON.parse(script.textContent);
if (reviewCount > 0 && avgRating) {
data.aggregateRating = {
"@type": "AggregateRating",
"ratingValue": String(avgRating),
"reviewCount": String(reviewCount),
"bestRating": "5"
};
} else {
delete data.aggregateRating;
}
script.textContent = JSON.stringify(data);
} catch {}
}, [avgRating, reviewCount]);
const pointsToDiscount = (pts) => Math.floor((pts || 0) / 300) * 10000;
const loadMyPoints = async (uid) => {
setPointsLoading(true);
try {
const snap = await getDoc(doc(db, "puntosClientes", uid));
setCustomerPoints(snap.exists() ? (snap.data().puntos || 0) : 0);
} catch (e) {
console.error("PUNTOS_ERROR", e);
setCustomerPoints(null);
alert("No pudimos consultar tus puntos. Intenta de nuevo en unos minutos.");
}
setPointsLoading(false);
};
const loadMyReferral = async (uid) => {
try {
const ref = doc(db, "puntosClientes", uid);
const snap = await getDoc(ref);
const data = snap.exists() ? snap.data() : {};
let code = data.codigoReferido;
if (!code) {
code = uid.slice(0, 6).toUpperCase();
await setDoc(ref, { codigoReferido: code }, { merge: true });
await setDoc(doc(db, "referralCodes", code), { uid }, { merge: true });
}
setReferralCode(code);
const q = query(collection(db, "referidosUsados"), where("referrerUid", "==", uid), where("estado", "==", "pendiente"));
const qs = await getDocs(q);
setReferralCredit(qs.size * 1000);
setReferralPendingIds(qs.docs.map((d) => d.id));
} catch (e) {
console.error("REFERRAL_LOAD_ERROR", e);
}
};
const redeemableNow = redeemPoints && customerPoints && !cyberOn ? Math.floor(customerPoints / 300) * 300 : 0;
const discountFromPoints = pointsToDiscount(redeemableNow);
const decantCartLines = cart.filter(i => i.isDecant);
const decantComboCount = new Set(decantCartLines.map(i => i.id.split("_decant")[0])).size;
const decantComboSubtotal = decantCartLines.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const decantComboActive = decantComboCount >= DECANT_COMBO_MIN && !cyberOn;
const decantComboDiscount = decantComboActive ? Math.round(decantComboSubtotal * DECANT_COMBO_DISCOUNT_PCT) : 0;
// Descuento automatico por cantidad de perfumes (configurable por el admin, ver
// "_site_perfume_combo"): cuenta TODAS las unidades que no son decants ni
// combos armados (esos ya tienen su propio precio/descuento) y si llega al
// minimo, aplica el % configurado sobre esas lineas.
const perfumeCartLines = cart.filter(i => !i.isDecant && !i.isCombo);
const perfumeComboQty = perfumeCartLines.reduce((acc, i) => acc + i.qty, 0);
const perfumeComboSubtotal = perfumeCartLines.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const perfumeComboMin = (perfumeComboConfig && Number(perfumeComboConfig.minCantidad)) || 2;
const perfumeComboPct = (perfumeComboConfig && Number(perfumeComboConfig.descuentoPct)) || 0;
const perfumeComboActive = !cyberOn && !!(perfumeComboConfig && perfumeComboConfig.activo) && perfumeComboQty >= perfumeComboMin && perfumeComboPct > 0;
const perfumeComboDiscount = perfumeComboActive ? Math.round(perfumeComboSubtotal * perfumeComboPct / 100) : 0;
// Cupones de descuento reales: se buscan por codigo (coleccion "cupones", id = el
// codigo en mayusculas) y se valida que esten activos, no vencidos y que la compra
// llegue al minimo exigido. motivo describe por que NO se aplico (o null si se aplico).
const normalizeCuponCodigo = (s) => (s || "").trim().toUpperCase();
const evalCupon = (codigoIngresado, total) => {
const codigo = normalizeCuponCodigo(codigoIngresado);
if (!codigo) return { cupon: null, discount: 0, motivo: null };
if (codigo === CYBER.code) return { cupon: null, discount: 0, motivo: "cyber" };
if (cyberSolo()) return { cupon: null, discount: 0, motivo: "cyber_solo" };
const c = cupones.find(x => x.id === codigo);
if (!c) return { cupon: null, discount: 0, motivo: "no_encontrado" };
if (!c.activo) return { cupon: c, discount: 0, motivo: "inactivo" };
if (c.fechaExpiracion) {
const exp = new Date(c.fechaExpiracion + "T23:59:59");
if (!isNaN(exp.getTime()) && exp < new Date()) return { cupon: c, discount: 0, motivo: "vencido" };
}
if (c.minCompra && total < Number(c.minCompra)) return { cupon: c, discount: 0, motivo: "minimo" };
const discount = c.tipo === "monto" ? Math.min(Number(c.valor) || 0, total) : Math.round(total * Math.max(0, Math.min(100, Number(c.valor) || 0)) / 100);
return { cupon: c, discount, motivo: null };
};
const cuponEval = evalCupon(promoCode, totalCart);
const cuponDiscount = cuponEval.discount;
const cyberDiscount = cyberDescuentoDe(cart);
const cyberPerf = cyberPerfumeQty(cart);
const finalTotal = Math.max(totalCart - discountFromPoints - decantComboDiscount - perfumeComboDiscount - cuponDiscount - cyberDiscount, 0);
// 5% por pagar con transferencia o efectivo: sobre el total final, sin Gift Cards; no se suma a Black Friday ni a cupones (si hay cupon aplicado, el 5% se anula y vale el cupon).
const transfGiftSub = cart.filter(esGiftCard).reduce((a, i) => a + (Number(i.precio) || 0) * i.qty, 0);
const transfBase = Math.max(finalTotal - transfGiftSub, 0);
const transfDisponible = !cyberOn && transfBase > 0 && cuponDiscount <= 0;
const transfPotencial = transfDisponible ? Math.round(transfBase * TRANSFERENCIA_PCT / 100) : 0;
const transfDiscount = (paymentMethod === "transferencia" || paymentMethod === "efectivo") ? transfPotencial : 0;
const totalAPagar = Math.max(finalTotal - transfDiscount, 0);
// El neceser de regalo se mide sobre el total FINAL que ve el cliente (ya con descuentos).
const neceserRemaining = Math.max(NECESER_THRESHOLD - finalTotal, 0);
const neceserReached = neceserRemaining <= 0 && finalTotal > 0;
// Envio gratis a todo el pais: por total final o porque el carrito lleva un combo con envio gratis.
const envioGratisCombo = cart.some(i => i.isCombo && i.envioGratis);
const envioRemaining = Math.max(ENVIO_GRATIS_PAIS - finalTotal, 0);
const envioReached = (envioRemaining <= 0 && finalTotal > 0) || envioGratisCombo;

const handleAccountAuth = async () => {
setAccountError("");
if (!accountEmail.trim() || !accountPassword) { setAccountError("Completa tu correo y contrasena"); return; }
if (accountPassword.length < 6) { setAccountError("La contrasena debe tener al menos 6 caracteres"); return; }
setAccountBusy(true);
try {
const mod = await loadAuthMod();
const authInstance = mod.getAuth(app);
if (accountMode === "signup") {
await mod.createUserWithEmailAndPassword(authInstance, accountEmail.trim(), accountPassword);
} else {
await mod.signInWithEmailAndPassword(authInstance, accountEmail.trim(), accountPassword);
}
setShowAccountModal(false);
setAccountEmail("");
setAccountPassword("");
} catch (e) {
const map = { "auth/email-already-in-use": "Ese correo ya tiene una cuenta. Proba iniciar sesion.", "auth/invalid-email": "El correo no es valido.", "auth/weak-password": "La contrasena es muy debil.", "auth/invalid-credential": "Correo o contrasena incorrectos.", "auth/wrong-password": "Correo o contrasena incorrectos.", "auth/user-not-found": "No existe una cuenta con ese correo." };
setAccountError(map[e.code] || "No pudimos procesar tu solicitud. Intenta de nuevo.");
}
setAccountBusy(false);
};
const handleLogout = async () => {
const mod = await loadAuthMod();
await mod.signOut(mod.getAuth(app));
setCustomerPoints(null);
setRedeemPoints(false);
};
const handleQuickBuy = (product) => {
trackEv("quick_buy_click", { item_id: product.id });
const newCart = (() => {
const exists = cart.find(i => i.id === product.id);
if (exists) return cart.map(i => i.id === product.id ? { ...i, qty: i.qty + 1 } : i);
return [...cart, { ...product, qty: 1 }];
})();
setCart(newCart);
setSelectedProduct(null);
if (!customerName.trim() || !customerStreet.trim() || !customerLocality.trim() || customerPhone.replace(/\D/g, "").length < 8 || !paymentTouched) {
trackEv("quick_sheet_open", { item_id: product.id });
setQuickSheetError("");
setQuickSheet({ at: Date.now() });
return;
}
trackEv("quick_buy_checkout", { value: newCart.reduce((a, i) => a + (Number(i.precio) || 0) * i.qty, 0) });
handleCheckout(newCart);
};

// Hoja corta "Termina tu pedido" (Comprar Ahora cuando faltan datos): pide solo
// lo imprescindible y manda el pedido sin pasar por el carrito completo.
const confirmarQuickSheet = () => {
const falta = !customerName.trim() ? "nombre" : !customerStreet.trim() ? "calle" : !customerLocality.trim() ? "localidad" : customerPhone.replace(/\D/g, "").length < 8 ? "telefono" : null;
if (falta) {
setQuickSheetError(falta === "telefono" ? "Ingresa un telefono de contacto valido (minimo 8 numeros)." : "Completa tu nombre, direccion y localidad para coordinar la entrega.");
trackEv("checkout_validation_error", { campo: falta, origen: "quick_sheet" });
return;
}
setQuickSheetError("");
choosePayment(paymentMethod);
setQuickSheet(null);
trackEv("quick_buy_checkout", { value: cart.reduce((a, i) => a + (Number(i.precio) || 0) * i.qty, 0), origen: "quick_sheet" });
handleCheckout(cart);
};

// Arma el pedido y lo manda a pagar de verdad a Mercado Pago (Checkout Pro):
// tarjeta, debito, dinero en cuenta y cuotas, todo eso lo resuelve Mercado
// Pago solo en su propio checkout. Por ahora el descuento por puntos y por
// codigo de referido no se aplican en este medio de pago (si el cliente
// quiere usarlos, elige transferencia o efectivo).
const handleMercadoPagoCheckout = async (cartUsed, totalCartUsed) => {
let usedDiscount = 0;
const decantLinesUsed = cartUsed.filter(i => i.isDecant);
const decantComboCountUsed = new Set(decantLinesUsed.map(i => i.id.split("_decant")[0])).size;
if (decantComboCountUsed >= DECANT_COMBO_MIN && !cyberSolo()) {
const decantComboSubtotalUsed = decantLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const decantComboDiscountUsed = Math.round(decantComboSubtotalUsed * DECANT_COMBO_DISCOUNT_PCT);
if (decantComboDiscountUsed > 0) usedDiscount += decantComboDiscountUsed;
}
const perfumeLinesUsed = cartUsed.filter(i => !i.isDecant && !i.isCombo);
const perfumeQtyUsed = perfumeLinesUsed.reduce((acc, i) => acc + i.qty, 0);
const perfumeMinUsed = (perfumeComboConfig && Number(perfumeComboConfig.minCantidad)) || 2;
const perfumePctUsed = (perfumeComboConfig && Number(perfumeComboConfig.descuentoPct)) || 0;
if (perfumeComboConfig && perfumeComboConfig.activo && perfumeQtyUsed >= perfumeMinUsed && perfumePctUsed > 0 && !cyberSolo()) {
const perfumeSubtotalUsed = perfumeLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const perfumeComboDiscountUsed = Math.round(perfumeSubtotalUsed * perfumePctUsed / 100);
if (perfumeComboDiscountUsed > 0) usedDiscount += perfumeComboDiscountUsed;
}
const cyberUsadoMp = cyberDescuentoDe(cartUsed);
if (cyberUsadoMp > 0) usedDiscount += cyberUsadoMp;
const cuponUsadoMp = evalCupon(promoCode, totalCartUsed);
if (cuponUsadoMp.discount > 0) usedDiscount += cuponUsadoMp.discount;
const totalAEnviar = Math.max(totalCartUsed - usedDiscount, 0);
const orderId = "EP" + Date.now().toString(36).toUpperCase();
try {
localStorage.setItem("mpPedidoPendiente", JSON.stringify({
orderId, cartUsed, customerName: customerName.trim(), customerAddress: composeAddress(),
promoCode, customerPhone: customerPhone.trim(), isGift, giftMessage, hideGiftPrice, giftWrap, totalAEnviar, neceserRegalo: totalAEnviar >= NECESER_THRESHOLD, cyberDescuento: cyberUsadoMp || 0,
}));
} catch (e) {}
const resp = await fetch("/api/create-preference", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({
total: totalAEnviar,
title: "Pedido Esencia Perfumeria (" + cartUsed.reduce((a, i) => a + i.qty, 0) + " productos)",
orderId,
}),
});
const data = await resp.json().catch(() => ({}));
if (!resp.ok || !data.init_point) throw new Error((data && data.error) || "No pudimos iniciar el pago con Mercado Pago.");
return data.init_point;
};

// Arma el pedido y lo manda a pagar de verdad a Nave (Banco Galicia): tarjeta,
// QR o en CUOTAS, todo eso lo resuelve el checkout de Nave solo. Por ahora el
// descuento por puntos y por codigo de referido no se aplican en este medio
// de pago (si el cliente quiere usarlos, elige transferencia o efectivo) -
// igual que con Mercado Pago.
const handleNaveCheckout = async (cartUsed, totalCartUsed) => {
let usedDiscount = 0;
const decantLinesUsed = cartUsed.filter(i => i.isDecant);
const decantComboCountUsed = new Set(decantLinesUsed.map(i => i.id.split("_decant")[0])).size;
if (decantComboCountUsed >= DECANT_COMBO_MIN && !cyberSolo()) {
const decantComboSubtotalUsed = decantLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const decantComboDiscountUsed = Math.round(decantComboSubtotalUsed * DECANT_COMBO_DISCOUNT_PCT);
if (decantComboDiscountUsed > 0) usedDiscount += decantComboDiscountUsed;
}
const perfumeLinesUsed = cartUsed.filter(i => !i.isDecant && !i.isCombo);
const perfumeQtyUsed = perfumeLinesUsed.reduce((acc, i) => acc + i.qty, 0);
const perfumeMinUsed = (perfumeComboConfig && Number(perfumeComboConfig.minCantidad)) || 2;
const perfumePctUsed = (perfumeComboConfig && Number(perfumeComboConfig.descuentoPct)) || 0;
if (perfumeComboConfig && perfumeComboConfig.activo && perfumeQtyUsed >= perfumeMinUsed && perfumePctUsed > 0 && !cyberSolo()) {
const perfumeSubtotalUsed = perfumeLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const perfumeComboDiscountUsed = Math.round(perfumeSubtotalUsed * perfumePctUsed / 100);
if (perfumeComboDiscountUsed > 0) usedDiscount += perfumeComboDiscountUsed;
}
const cyberUsadoNave = cyberDescuentoDe(cartUsed);
if (cyberUsadoNave > 0) usedDiscount += cyberUsadoNave;
const cuponUsadoNave = evalCupon(promoCode, totalCartUsed);
if (cuponUsadoNave.discount > 0) usedDiscount += cuponUsadoNave.discount;
const totalAEnviar = Math.max(totalCartUsed - usedDiscount, 0);
const orderId = "EP" + Date.now().toString(36).toUpperCase();
const resp = await fetch("/api/create-nave-payment", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({
total: totalAEnviar,
orderId,
env: NAVE_SANDBOX_MODE ? "sandbox" : "production",
items: cartUsed.map(i => ({ id: i.id, name: getProductName(i), quantity: i.qty, unit_price: Number(i.precio) || 0 })),
promoCode: promoCode || "",
extra: { isGift: !!isGift, giftMessage: giftMessage || "", hideGiftPrice: !!hideGiftPrice, giftWrap: !!giftWrap },
buyer: { name: customerName.trim(), phone: customerPhone.trim(), address: composeAddress() },
}),
});
const data = await resp.json().catch(() => ({}));
if (!resp.ok || !data.checkout_url) throw new Error((data && data.error) || "No pudimos iniciar el pago con Nave.");
try {
localStorage.setItem("navePedidoPendiente", JSON.stringify({
orderId, paymentRequestId: data.payment_request_id, cartUsed, customerName: customerName.trim(), customerAddress: composeAddress(),
promoCode, customerPhone: customerPhone.trim(), isGift, giftMessage, hideGiftPrice, giftWrap, totalAEnviar, neceserRegalo: totalAEnviar >= NECESER_THRESHOLD, cyberDescuento: cyberUsadoNave || 0,
}));
} catch (e) {}
return data.checkout_url;
};

const handleCheckout = async (cartOverride) => {
if (!customerName.trim() || !customerStreet.trim() || !customerLocality.trim() || !paymentMethod) {
setCheckoutError("Completa tu nombre, direccion (calle y localidad) y forma de pago (transferencia, efectivo o tarjeta con Nave) para poder enviar el pedido.");
trackEv("checkout_validation_error", { campo: !customerName.trim() ? "nombre" : !customerStreet.trim() ? "calle" : !customerLocality.trim() ? "localidad" : "pago" });
setShowCart(true);
irAlErrorDelCarrito();
return;
}
if (customerPhone.replace(/\D/g, "").length < 8) {
setCheckoutError("Ingresa un telefono de contacto valido (minimo 8 numeros) para poder coordinar la entrega.");
trackEv("checkout_validation_error", { campo: "telefono" });
setShowCart(true);
irAlErrorDelCarrito();
return;
}
setCheckoutError("");
const waWindow = window.open("", "_blank");
// Mientras se calculan puntos/descuentos/referidos (varios pasos que hablan con la
// base de datos, uno atras del otro) esta pestana quedaria en blanco unos segundos.
// Le ponemos un mensaje de carga para que no parezca que el pedido no funciono.
if (waWindow) {
try {
waWindow.document.write(
'<!DOCTYPE html><html><head><meta charset="utf-8"><title>Preparando tu pedido...</title>' +
'<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
'background:#0b0b0b;font-family:system-ui,-apple-system,sans-serif;color:#fff;text-align:center;}' +
'.spinner{width:36px;height:36px;border:3px solid #2b2b2b;border-top-color:#d4af37;border-radius:50%;' +
'margin:0 auto 18px;animation:spin .8s linear infinite;}@keyframes spin{to{transform:rotate(360deg);}}' +
'p{color:#d4af37;font-size:15px;font-weight:600;margin:0;}</style></head><body>' +
'<div><div class="spinner"></div><p>Preparando tu pedido...</p></div></body></html>'
);
waWindow.document.close();
} catch (e) {}
}
const cartUsed = cartOverride || cart;
const totalCartUsed = cartUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
try {
if (window.fbq) window.fbq("track", "InitiateCheckout", { value: totalCartUsed, currency: "ARS", num_items: cartUsed.reduce((a, i) => a + i.qty, 0), content_type: "product", contents: cartUsed.flatMap(i => metaIds(i).map(id => ({ id, quantity: i.qty }))) });
if (window.gtag) window.gtag("event", "begin_checkout", { currency: "ARS", value: totalCartUsed, items: cartUsed.map(i => ({ item_id: i.id, item_name: getProductName(i), quantity: i.qty, price: Number(i.precio) || 0 })) });
} catch (e) {}
if (paymentMethod === "nave") {
try {
const checkoutUrl = await handleNaveCheckout(cartUsed, totalCartUsed);
if (waWindow) { waWindow.location.href = checkoutUrl; } else { window.location.href = checkoutUrl; }
} catch (e) {
console.error("NAVE_CHECKOUT_ERROR", e);
if (waWindow) { try { waWindow.close(); } catch (er) {} }
setCheckoutError("No pudimos iniciar el pago con Nave. Proba de nuevo en un momento o elegi otro medio de pago.");
setShowCart(true);
}
return;
}
const orderId = "EP" + Date.now().toString(36).toUpperCase();
let msg = "";
const wxDesc = [];
const wxPuntos = [];
const wxNotas = [];
const wxBenef = [];
const wxPago = paymentMethod === "transferencia" ? ["🏦 Transferencia bancaria", "📎 Te envío el comprobante por este chat", "📍 Lo retiro en persona o me lo envían ya pago (lo coordinamos por acá)"] : paymentMethod === "efectivo" ? ["💵 Efectivo: lo retiro en persona en Bahía Blanca", "📍 Coordinamos por acá el día y la dirección de retiro"] : [];
if (promoCode) wxDesc.push("🎟️ Código promocional: " + promoCode);
if (cartUsed.some(esGiftCard)) wxNotas.push("🎁 Incluye Gift Card (coordinar la entrega de la tarjeta)");
let usedDiscount = 0;
const decantLinesUsed = cartUsed.filter(i => i.isDecant);
const decantComboCountUsed = new Set(decantLinesUsed.map(i => i.id.split("_decant")[0])).size;
if (decantComboCountUsed >= DECANT_COMBO_MIN && !cyberSolo()) {
const decantComboSubtotalUsed = decantLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const decantComboDiscountUsed = Math.round(decantComboSubtotalUsed * DECANT_COMBO_DISCOUNT_PCT);
if (decantComboDiscountUsed > 0) {
usedDiscount += decantComboDiscountUsed;
wxDesc.push("• Set de " + decantComboCountUsed + " decants distintos: " + Math.round(DECANT_COMBO_DISCOUNT_PCT * 100) + "% OFF (" + formatPrice(decantComboDiscountUsed) + ")");
}
}
const perfumeLinesUsed = cartUsed.filter(i => !i.isDecant && !i.isCombo);
const perfumeQtyUsed = perfumeLinesUsed.reduce((acc, i) => acc + i.qty, 0);
const perfumeMinUsed = (perfumeComboConfig && Number(perfumeComboConfig.minCantidad)) || 2;
const perfumePctUsed = (perfumeComboConfig && Number(perfumeComboConfig.descuentoPct)) || 0;
if (perfumeComboConfig && perfumeComboConfig.activo && perfumeQtyUsed >= perfumeMinUsed && perfumePctUsed > 0 && !cyberSolo()) {
const perfumeSubtotalUsed = perfumeLinesUsed.reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const perfumeComboDiscountUsed = Math.round(perfumeSubtotalUsed * perfumePctUsed / 100);
if (perfumeComboDiscountUsed > 0) {
usedDiscount += perfumeComboDiscountUsed;
wxDesc.push("• Combo de " + perfumeQtyUsed + " perfumes: " + Math.round(perfumePctUsed) + "% OFF (" + formatPrice(perfumeComboDiscountUsed) + ")");
}
}
const cyberUsadoWa = cyberDescuentoDe(cartUsed);
if (cyberUsadoWa > 0) { usedDiscount += cyberUsadoWa; wxDesc.push("🔥 Black Friday " + cyberPctDe(cartUsed) + "%: " + formatPrice(cyberUsadoWa) + " (ya incluido en el total)"); }
const cuponUsado = evalCupon(promoCode, totalCartUsed);
if (cuponUsado.discount > 0) {
usedDiscount += cuponUsado.discount;
wxDesc.push("• Cupón " + cuponUsado.cupon.id + ": " + formatPrice(cuponUsado.discount) + " de descuento");
}
const referralCodeEntered = referralInput.trim().toUpperCase();
let referralUsedThisOrder = false;
let referrerUidFound = null;
if (referralCodeEntered && referralCodeEntered !== referralCode && !cyberSolo()) {
try {
const refSnap = await getDoc(doc(db, "referralCodes", referralCodeEntered));
if (refSnap.exists()) {
referralUsedThisOrder = true;
referrerUidFound = refSnap.data().uid;
usedDiscount += 1000;
wxDesc.push("• Código de referido " + referralCodeEntered + ": $1.000 de descuento");
}
} catch (e) { console.error("REFERRAL_CHECK_ERROR", e); }
}
let usedReferralCredit = 0;
if (!referralUsedThisOrder && redeemReferralCredit && referralCredit > 0 && !cyberSolo()) {
usedReferralCredit = Math.min(1000, referralCredit);
usedDiscount += usedReferralCredit;
wxDesc.push("• Crédito de referidos: " + formatPrice(usedReferralCredit) + " de descuento");
}
if (user) {
try {
const ref = doc(db, "puntosClientes", user.uid);
const snap = await getDoc(ref);
const current = snap.exists() ? (snap.data().puntos || 0) : 0;
let updated = current;
if (redeemPoints && !cyberSolo()) {
const usedRedeem = Math.min(Math.floor(current / 300) * 300, redeemableNow);
if (usedRedeem > 0) {
updated -= usedRedeem;
usedDiscount += pointsToDiscount(usedRedeem);
wxPuntos.push("• Canjeo " + usedRedeem + " puntos (" + formatPrice(pointsToDiscount(usedRedeem)) + " de descuento)");
}
}
const totalConDescuento = Math.max(totalCartUsed - usedDiscount, 0);
const earned = Math.floor(totalConDescuento / 1000);
updated += earned;
// Guardamos nombre y WhatsApp junto a los puntos (ademas del email) para
// poder mandar despues un recordatorio de "te queda credito sin usar" desde
// el panel de administracion, sin pedirle nada extra al cliente.
await setDoc(ref, { email: user.email, puntos: updated, nombre: customerName.trim(), telefono: customerPhone.trim() || null }, { merge: true });
wxPuntos.push("• Suma " + earned + " puntos nuevos (total: " + updated + " puntos)");
setCustomerPoints(updated);
} catch (e) {
console.error("PUNTOS_CHECKOUT_ERROR", e);
alert("No pudimos actualizar tus puntos de fidelizacion por un problema de conexion, pero tu pedido se va a enviar igual. Si el problema persiste contactanos por WhatsApp.");
}
}
if (referralUsedThisOrder && referrerUidFound) {
try {
await addDoc(collection(db, "referidosUsados"), { codigo: referralCodeEntered, referrerUid: referrerUidFound, usadoPorUid: user ? user.uid : null, fecha: serverTimestamp(), estado: "pendiente" });
} catch (e) { console.error("REFERRAL_REGISTER_ERROR", e); }
}
if (usedReferralCredit > 0 && referralPendingIds.length > 0) {
try {
const idToRedeem = referralPendingIds[0];
await updateDoc(doc(db, "referidosUsados", idToRedeem), { estado: "canjeado" });
setReferralCredit(Math.max(referralCredit - 1000, 0));
setReferralPendingIds(referralPendingIds.slice(1));
} catch (e) { console.error("REFERRAL_REDEEM_ERROR", e); }
}
let transferUsado = 0;
if ((paymentMethod === "transferencia" || paymentMethod === "efectivo") && !cyberSolo() && !(evalCupon(promoCode, totalCartUsed).discount > 0)) {
const giftSubUsed = cartUsed.filter(esGiftCard).reduce((acc, i) => acc + (Number(i.precio) || 0) * i.qty, 0);
const baseTransf = Math.max(totalCartUsed - usedDiscount - giftSubUsed, 0);
transferUsado = Math.round(baseTransf * TRANSFERENCIA_PCT / 100);
if (transferUsado > 0) {
usedDiscount += transferUsado;
wxDesc.push("💸 " + TRANSFERENCIA_PCT + "% por pagar con " + (paymentMethod === "transferencia" ? "transferencia" : "efectivo") + ": " + formatPrice(transferUsado) + " (ya incluido en el total)");
}
}
const totalAEnviar = Math.max(totalCartUsed - usedDiscount, 0);
// Neceser y envio gratis se miden antes del descuento por transferencia/efectivo, para no penalizar ese medio de pago.
const totalBeneficios = totalAEnviar + transferUsado;
if (totalBeneficios >= NECESER_THRESHOLD) wxBenef.push("🎁 Corresponde neceser de regalo (el total llega a " + formatPrice(NECESER_THRESHOLD) + ")");
if (totalBeneficios >= ENVIO_GRATIS_PAIS || cartUsed.some(i => i.isCombo && i.envioGratis)) wxBenef.push("🚚 Corresponde envío gratis a todo el país");
msg = waPedido({
  encabezado: "🛍️ *NUEVO PEDIDO* · #" + orderId,
  items: cartUsed, precioDe: (i) => Number(i.precio) || 0,
  datos: ["🙋 Nombre: " + customerName.trim(), "📍 Dirección de envío: " + composeAddress(), "📱 Teléfono: " + customerPhone.trim()],
  pago: wxPago,
  regalo: waRegalo({ isGift, giftMessage: giftMessage.trim(), hideGiftPrice, giftWrap }),
  descuentos: wxDesc, puntos: wxPuntos, notas: wxNotas,
  total: formatPrice(totalAEnviar), beneficios: wxBenef,
  aviso: waAvisoEncargo(cartUsed),
});
// Registro del pedido para el panel de administracion. No confirma que la
// transferencia o el efectivo se hayan cobrado de verdad (eso lo coordina el
// negocio por WhatsApp); solo deja constancia de que el pedido se mando.
try {
await addDoc(collection(db, "pedidos"), {
items: cartUsed.map(i => ({ id: i.id, nombre: getProductName(i), qty: i.qty, precio: Number(i.precio) || 0, disp: dispTextoItem(i) })),
subtotal: totalCartUsed,
descuento: usedDiscount,
total: totalAEnviar,
descuentoTransferencia: transferUsado,
cuponCodigo: cuponUsado.cupon ? cuponUsado.cupon.id : null,
medioPago: paymentMethod,
origen: "whatsapp",
estado: "enviado",
nombre: customerName.trim(),
direccion: composeAddress(),
calle: customerStreet.trim(),
localidad: customerLocality.trim(),
referencia: customerReference.trim() || null,
telefono: customerPhone.trim(),
esRegalo: !!isGift,
neceserRegalo: totalBeneficios >= NECESER_THRESHOLD,
cyberDescuento: cyberUsadoWa || 0,
uid: user ? user.uid : null,
orderId,
createdAt: serverTimestamp(),
});
} catch (e) { console.error("PEDIDO_LOG_ERROR", e); }
// Evento de Compra para Meta Pixel / Google Ads: en transferencia/efectivo
// no hay forma de confirmar el cobro desde acá (eso lo hace el negocio por
// WhatsApp), pero este es el momento en que el pedido queda armado y listo
// para pagar, asi que igual sirve para que las campanas aprendan a buscar
// gente que de verdad termina el pedido, no solo gente que escribe.
try {
if (window.fbq) window.fbq("track", "Purchase", { value: totalAEnviar, currency: "ARS", content_type: "product", contents: cartUsed.flatMap(i => metaIds(i).map(id => ({ id, quantity: i.qty }))) });
if (window.gtag) window.gtag("event", "purchase", { transaction_id: "wa_" + Date.now(), value: totalAEnviar, currency: "ARS", items: cartUsed.map(i => ({ item_id: i.id, item_name: getProductName(i), quantity: i.qty, price: Number(i.precio) || 0 })) });
} catch (e) {}
const waUrl = "https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent(msg);
if (waWindow) {
try {
waWindow.document.body.innerHTML =
'<div style="text-align:center;padding:0 24px;">' +
'<div style="font-size:40px;margin-bottom:12px;">✅</div>' +
'<p style="color:#d4af37;font-size:17px;font-weight:700;margin:0 0 6px;">¡Pedido #' + orderId + ' confirmado!</p>' +
'<p style="color:#bdbdbd;font-size:13px;margin:0;">Te llevamos a WhatsApp para coordinar la entrega y el pago...</p>' +
'</div>';
} catch (e) {}
setTimeout(() => { try { waWindow.location.href = waUrl; } catch (e) { window.location.href = waUrl; } }, 1100);
} else {
window.location.href = waUrl;
}
setTimeout(() => {
if (referralCode) {
showToast("¡Pedido #" + orderId + " confirmado! Comparti tu codigo " + referralCode + " y gana $1.000");
} else {
showToast("¡Pedido #" + orderId + " confirmado! Sumate a la Lista VIP de WhatsApp para enterarte de las proximas promos");
}
}, 1200);
};

const formatPrice = (p) => {
if (p === "" || p === null || p === undefined) return "Consultar";
const n = Number(p);
if (isNaN(n)) return "Consultar";
return "$" + n.toLocaleString("es-CL");
};

const getProductName = (p) => p.nombre || p.name || p.title || "Producto";
// ---------- Mensajes de WhatsApp ordenados: secciones, negritas (*...*) y emojis ----------
const WA_LINEA = "━━━━━━━━━━━━━━━";
const waDias = (t) => String(t || "").replace(/dias habiles/g, "días hábiles");
const waDisp = (i) => { const t = dispTextoItem(i); if (!t) return ""; return (t.startsWith("POR ENCARGO") ? "⏳ " : "✅ ") + waDias(t); };
const waLineasProductos = (items, precioDe) => (items || []).map(i => "• " + i.qty + " x " + getProductName(i) + (precioDe ? " — " + formatPrice(precioDe(i) * i.qty) : "") + (waDisp(i) ? "\n   " + waDisp(i) : "")).join("\n");
const waAvisoEncargo = (items) => {
  const dias = (items || []).filter(i => dispTextoItem(i).startsWith("POR ENCARGO")).map(i => i.isCombo ? Number(i.comboPedidoDias) : diasEncargo(i));
  return dias.length ? "⏳ *Atención:* este pedido tiene productos *POR ENCARGO* (demoran hasta " + Math.max(...dias) + " días hábiles). Los que dicen ✅ EN STOCK están disponibles ya." : "";
};
const waBloque = (titulo, lineas) => { const l = (lineas || []).filter(Boolean); return l.length ? titulo + "\n" + l.join("\n") : ""; };
const waUnir = (bloques) => bloques.filter(Boolean).join("\n\n");
const waRegalo = (g) => (g && g.isGift) ? ["💝 Es un regalo", g.giftMessage ? "💌 Mensaje: \"" + g.giftMessage + "\"" : "", g.hideGiftPrice ? "🙈 *No mostrar el precio en el paquete*" : "", g.giftWrap ? "🎀 Con envoltorio de regalo (sin costo)" : ""] : [];
const waPedido = ({ encabezado, items, precioDe, datos, pago, regalo, descuentos, puntos, notas, totalEtiqueta, total, beneficios, aviso }) => waUnir([
  encabezado + "\n" + WA_LINEA,
  waBloque("📦 *PRODUCTOS*", [waLineasProductos(items, precioDe)]),
  waBloque("👤 *MIS DATOS*", datos),
  waBloque("💳 *FORMA DE PAGO*", pago),
  waBloque("🎁 *REGALO*", regalo),
  waBloque("🏷️ *DESCUENTOS*", descuentos),
  waBloque("⭐ *PUNTOS*", puntos),
  waBloque("📝 *NOTAS*", notas),
  total ? ["💰 *" + (totalEtiqueta || "TOTAL A PAGAR") + ": " + total + "*", ...(beneficios || []).filter(Boolean)].join("\n") : "",
  aviso,
  WA_LINEA + "\n¡Gracias por elegir Esencia Perfumería! 💛",
]);
const waConsulta = ({ titulo, nombre, bloques, cierre }) => waUnir([
  titulo + "\n" + WA_LINEA,
  "🙋 Soy *" + nombre + "*",
  ...(bloques || []),
  cierre,
]);
const getProductPrice = (p) => p.precio || p.price || 0;
// Link de WhatsApp con el carrito actual ya redactado: para quien prefiere
// consultar antes de completar nombre/direccion, o directamente prefiere
// cerrar el pedido charlando por WhatsApp en vez de por el formulario. No
// reemplaza el "Pedir por WhatsApp" del checkout (ese ya manda el pedido
// armado con todos los datos); este es un atajo mas informal, disponible
// apenas hay productos en el carrito.
const buildCartWhatsAppUrl = (nombre) => {
  const msg = waConsulta({
    titulo: "💬 *CONSULTA DE MI CARRITO*", nombre: nombre || "un cliente",
    bloques: [waBloque("🛒 *PRODUCTOS*", [waLineasProductos(cart, (i) => Number(priceCyber(i, getProductPrice(i))) || 0)]), "💰 *Total: " + formatPrice(totalCart - cyberDescuentoDe(cart)) + "*"],
    cierre: "¿Me ayudan a cerrar el pedido? 🙏",
  });
  return "https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent(msg);
};
// Consultas por WhatsApp: antes de abrir el chat pedimos al menos el nombre y dejamos
// el registro en "Pedidos recientes" del panel (estado "pendiente") para que no se pierda
// ningun interesado. Despues el admin la marca como vendida o no concretada.
const abrirConsulta = (tipo, producto) => {
  setConsultaError("");
  setConsultaNombre(customerName || "");
  setConsultaTelefono(customerPhone || "");
  setConsultaModal({ tipo, producto: producto || null });
};
const enviarConsulta = async () => {
  if (!consultaModal || consultaEnviando) return;
  const nombre = consultaNombre.trim();
  if (nombre.length < 2) { setConsultaError("Escribi tu nombre para que sepamos con quien hablamos."); return; }
  setConsultaError("");
  setConsultaEnviando(true);
  const esCarrito = consultaModal.tipo === "carrito";
  const esGeneral = consultaModal.tipo === "general";
  const prod = consultaModal.producto;
  const waWindow = window.open("", "_blank");
  let items, total, msg;
  if (esGeneral) {
    items = [];
    total = 0;
    msg = waConsulta({
      titulo: "💬 *CONSULTA*", nombre,
      bloques: [cyberOn ? "🔥 Vi el Black Friday (" + CYBER.pct + "% OFF en toda la tienda y " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes)." : ""],
      cierre: "Quiero que me ayuden a elegir un perfume 🙏",
    });
  } else if (esCarrito) {
    items = cart.map(i => ({ id: i.id, nombre: getProductName(i), qty: i.qty, precio: Number(priceCyber(i, getProductPrice(i))) || 0, disp: dispTextoItem(i) }));
    total = totalCart - cyberDescuentoDe(cart);
    msg = waConsulta({
      titulo: "💬 *CONSULTA DE MI CARRITO*", nombre,
      bloques: [waBloque("🛒 *PRODUCTOS*", [waLineasProductos(cart, (i) => Number(priceCyber(i, getProductPrice(i))) || 0)]), "💰 *Total: " + formatPrice(total) + "*"],
      cierre: "¿Me ayudan a cerrar el pedido? 🙏",
    });
  } else {
    items = [{ id: prod.id, nombre: getProductName(prod), qty: 1, precio: Number(priceCyber(prod, getProductPrice(prod))) || 0, disp: dispTextoItem(prod) }];
    total = Number(priceCyber(prod, getProductPrice(prod))) || 0;
    msg = waConsulta({
      titulo: "💬 *CONSULTA POR UN PERFUME*", nombre,
      bloques: [waBloque("🧴 *PRODUCTO*", [waLineasProductos([{ ...prod, qty: 1 }], (i) => Number(priceCyber(i, getProductPrice(i))) || 0)])],
      cierre: "¿Me pueden dar más información? 🙏",
    });
  }
  const tel = consultaTelefono.trim();
  try { localStorage.setItem("nombreEsencia", nombre); if (tel) localStorage.setItem("telefonoEsencia", tel); } catch {}
  if (!customerName) setCustomerName(nombre);
  if (!customerPhone && tel) setCustomerPhone(tel);
  const orderId = "EP" + Date.now().toString(36).toUpperCase();
  try {
    await Promise.race([
      addDoc(collection(db, "pedidos"), {
        items, subtotal: total, descuento: 0, total,
        medioPago: "consulta", origen: "consulta_whatsapp", tipoConsulta: esGeneral ? "general" : (esCarrito ? "carrito" : "producto"),
        estado: "pendiente", nombre, telefono: tel || null, uid: user ? user.uid : null, orderId, createdAt: serverTimestamp(),
      }),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  } catch (e) { console.error("CONSULTA_LOG_ERROR", e); }
  try { if (window.fbq) window.fbq("track", "Lead", { value: total, currency: "ARS" }); } catch (e) {}
  const waUrl = "https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent(msg);
  if (waWindow) { try { waWindow.location.href = waUrl; } catch (e) { window.location.href = waUrl; } } else { window.location.href = waUrl; }
  setConsultaEnviando(false);
  setConsultaModal(null);
};
const cyberAplica = (p) => cyberOn && cyberEligible(p);
const cyberPrecio = (price) => Math.round((Number(price) || 0) * (100 - CYBER.pct) / 100);
const priceCyber = (p, price) => (cyberAplica(p) ? cyberPrecio(price) : price);
// Precio en modo Cyber: se muestra el precio final (con el 10% ya aplicado). Si el producto
// ya tenia un precio original real cargado (precioOriginal), se tacha ese precio y el % total
// es el real contra ese original; si no, solo se muestra el sello del 10% Cyber.
const precioCyberJSX = (p, price, tam) => {
  const orig = Number(p && p.precioOriginal) || 0;
  const tieneOrig = orig > Number(price);
  const final = cyberPrecio(price);
  const pctTotal = tieneOrig ? Math.round((1 - final / orig) * 100) : CYBER.pct;
  return (
<>
{tieneOrig && <span style={{ textDecoration: "line-through", color: "#8a8a8a", fontSize: tam || "13px", fontWeight: 500 }}>{formatPrice(orig)}</span>}
<span style={{ color: "#f5d36b", fontWeight: 900 }}>{formatPrice(final)}</span>
<span style={{ display: "inline-block", background: "#d4af37", color: "#0b0b0b", padding: "2px 8px", borderRadius: "6px", fontSize: "11px", fontWeight: 800 }}>{tieneOrig ? "🔥 -" + pctTotal + "% OFF" : "🔥 -" + CYBER.pct + "% BLACK FRIDAY"}</span>
{tieneOrig && <span style={{ color: "#bdbdbd", fontSize: "11px", fontWeight: 600 }}>incluye {CYBER.pct}% BLACK FRIDAY</span>}
</>
  );
};
const getProductOriginalPrice = (p) => p.precioOriginal || null;
const getDiscountPercent = (p) => {
const orig = getProductOriginalPrice(p);
const price = getProductPrice(p);
if (!orig || orig <= price) return null;
return Math.round((1 - price / orig) * 100);
};
const getProductImage = (p) => p.imageUrl || p.foto || p.image || p.img || "";
// size: "t" ~160px, "m" ~320px, "l" ~640px, "h" ~1024px.
// Usar el tamano mas chico que alcance segun donde se muestra la imagen ahorra
// datos moviles: no tiene sentido bajar una imagen de 640px para un thumbnail de 60px.
// Las imagenes viejas siguen en Imgur (usan el sufijo de tamano de Imgur) y las
// nuevas se suben a Cloudinary (se les agrega una transformacion de ancho en la URL).
const CLOUDINARY_SIZE_WIDTH = { t: 160, m: 320, l: 640, h: 1024 };
const optimizeImg = (url, size = "l") => {
  if (!url) return url;
  const imgur = url.match(/^(https?:\/\/i\.imgur\.com\/[a-zA-Z0-9]+)(\.(?:jpe?g|png|gif))$/i);
  if (imgur) return `${imgur[1]}${size}${imgur[2]}`;
  const cloudinary = url.match(/^(https?:\/\/res\.cloudinary\.com\/[^/]+\/(?:image|video)\/upload\/)(.*)$/i);
  if (cloudinary) {
    const width = CLOUDINARY_SIZE_WIDTH[size] || CLOUDINARY_SIZE_WIDTH.l;
    return `${cloudinary[1]}w_${width},c_limit,q_auto,f_auto/${cloudinary[2]}`;
  }
  return url;
};
const getProductDisp = (p) => p.disponibilidad || "stock";
const getProductDias = (p) => p.diasHabiles || "3-5";
const Q4_OCCASIONS = [
{ name: "el Dia de la Madre", date: "2026-10-18" },
{ name: "el Black Friday", date: "2026-11-27" },
{ name: "Navidad", date: "2026-12-25" },
{ name: "el Dia de Reyes", date: "2027-01-06" },
];
const SHIPPING_TRANSIT_DAYS = 3;
const formatShortDateEs = (d) => d.toLocaleDateString("es-AR", { day: "numeric", month: "long" });
const getOrderCutoffMessage = (cart) => {
if (!cart || cart.length === 0) return null;
const now = new Date();
const pedidoItems = cart.filter(i => getProductDisp(i) === "pedido");
let prepDays = 1;
if (pedidoItems.length > 0) {
prepDays = Math.max(...pedidoItems.map(i => {
const n = parseInt(i.diasHabiles, 10);
return Number.isFinite(n) ? n : 3;
}));
}
const leadDays = prepDays + SHIPPING_TRANSIT_DAYS;
for (const occ of Q4_OCCASIONS) {
const occDate = new Date(occ.date + "T00:00:00");
if (occDate <= now) continue;
const daysUntil = Math.ceil((occDate - now) / 86400000);
if (daysUntil > 42) continue;
const cutoff = new Date(occDate.getTime() - leadDays * 86400000);
if (cutoff > now) {
return "🎁 Pedi antes del " + formatShortDateEs(cutoff) + " para que llegue a tiempo para " + occ.name + ".";
}
return "⏰ Estamos cerca de " + occ.name + " — coordina tu pedido cuanto antes para llegar a tiempo.";
}
return null;
};
const getDecantPrice5 = (p) => (p.precioDecant5 !== undefined && p.precioDecant5 !== null && p.precioDecant5 !== "" ? Number(p.precioDecant5) : null);
const getDecantPrice10 = (p) => (p.precioDecant10 !== undefined && p.precioDecant10 !== null && p.precioDecant10 !== "" ? Number(p.precioDecant10) : null);
const hasDecant = (p) => !!(getDecantPrice5(p) || getDecantPrice10(p));
// La insignia "Mas vendido" se muestra solo en los 12 primeros con esa etiqueta (en stock), para que
// siga destacando: si la tienen casi todos, deja de significar algo.
const MAS_VENDIDO_MAX = 12;
const getUrgencyMsg = (p) => {
const uTrack = (p.unidades !== undefined && p.unidades !== null && p.unidades !== "" && isFinite(Number(p.unidades))) ? Number(p.unidades) : null;
const sb = (uTrack !== null && getProductDisp(p) === "stock") ? uTrack : ((p.stockBajo !== undefined && p.stockBajo !== null && p.stockBajo !== "") ? Number(p.stockBajo) : null);
if (sb !== null && !isNaN(sb) && sb > 0 && sb <= 5) return sb === 1 ? "¡Última unidad!" : `Quedan ${sb} unidades`;
if (masVendidoTopIds.has(p.id)) return "Mas vendido";
if (getProductDisp(p) === "pedido") return "Alta demanda";
return null;
};
const getProductCategoria = (p) => p.categoria || "otro";
const isPerfume = (p) => {
if (getProductCategoria(p) === "perfume") return true;
const name = getProductName(p).toLowerCase();
return name.includes("perfum") || name.includes("edp") || name.includes("elixir") || name.includes("victoria secret") || name.includes("lattafa") || name.includes("bharara") || name.includes("phantom") || name.includes("givenchy") || name.includes("paco rabane") || name.includes("yara") || name.includes("club de nuit");
};
// Los "mas vendidos" que se destacan: los primeros MAS_VENDIDO_MAX perfumes en stock (sin cosmeticos, Gift Cards ni los que
// ya muestran "ultima unidad"). Si el admin armo un orden manual, se toman de esa lista (en ese orden); si no, los que tienen la etiqueta.
const masVendidoCandidatos = (catalogOrderConfig && catalogOrderConfig.modo === "manual" && Array.isArray(catalogOrderConfig.manualIds) && catalogOrderConfig.manualIds.length)
? (() => { const porId = new Map(products.map(p => [p.id, p])); return catalogOrderConfig.manualIds.map(id => porId.get(id)).filter(Boolean); })()
: products.filter(p => (p.etiquetas || []).includes("mas_vendidos"));
const masVendidoTopIds = new Set(masVendidoCandidatos.filter(p => !(p.etiquetas || []).includes("cosmeticos") && !esGiftCard(p) && !/victoria/i.test(getProductName(p)) && getProductDisp(p) === "stock" && !(Number(p.stockBajo) > 0 && Number(p.stockBajo) <= 5)).slice(0, MAS_VENDIDO_MAX).map(p => p.id));
const cartSuggestions = products.filter(p => isPerfume(p) && !esGiftCard(p) && !cart.some(c => c.id === p.id) && (recentlyViewed.includes(p.id) || (p.etiquetas || []).includes("mas_vendidos"))).sort((a, b) => (recentlyViewed.includes(b.id) ? 1 : 0) - (recentlyViewed.includes(a.id) ? 1 : 0)).slice(0, 3);
// Productos parecidos para mostrar debajo de la ficha de un producto: primero
// misma marca, despues mismo tipo/genero, despues misma categoria, sin repetir
// y sin mostrar el mismo producto ni productos agotados.
const getSimilarProducts = (product) => {
if (!product) return [];
const pool = products.filter(p => p.id !== product.id && getProductDisp(p) !== "agotado");
const sameMarca = product.marca ? pool.filter(p => p.marca && p.marca === product.marca) : [];
const sameTipoGenero = pool.filter(p => (product.tipoPerfume && p.tipoPerfume === product.tipoPerfume) || (product.genero && p.genero === product.genero));
const sameCategoria = pool.filter(p => getProductCategoria(p) === getProductCategoria(product));
const seen = new Set();
const combined = [];
[...sameMarca, ...sameTipoGenero, ...sameCategoria].forEach(p => { if (!seen.has(p.id)) { seen.add(p.id); combined.push(p); } });
return combined.slice(0, 10);
};
const pdpSimilarProducts = selectedProduct ? getSimilarProducts(selectedProduct) : [];
const DURACION_CATEGORIAS = ["Corta (hasta 6 horas)", "Media (6 a 8 horas)", "Larga (8 a 12 horas)", "Muy larga (12 horas o mas)"];
const parseDuracionHoras = (str) => {
if (!str) return null;
const nums = (String(str).match(/\d+/g) || []).map(Number);
if (nums.length === 0) return null;
if (nums.length === 1) return nums[0];
return (nums[0] + nums[1]) / 2;
};
const getDuracionCategoria = (p) => {
const h = parseDuracionHoras(p.duracion);
if (h === null) return null;
if (h < 6) return DURACION_CATEGORIAS[0];
if (h < 8) return DURACION_CATEGORIAS[1];
if (h < 12) return DURACION_CATEGORIAS[2];
return DURACION_CATEGORIAS[3];
};
const generoLabel = (g) => ({ masculino: "Masculino", femenino: "Femenino", unisex: "Unisex" }[g] || g);
const temporadaLabel = (t) => ({ invierno: "Invierno", verano: "Verano", todo_anio: "Todo el ano" }[t] || t);
const tipoLabel = (t) => ({ arabe: "Arabe", disenador: "Disenador" }[t] || t);
const specIconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "#d4af37", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" };
const SpecIcon = ({ name }) => {
if (name === "marca") return (<svg {...specIconProps}><path d="M12 2l2.9 6.3L21 9.3l-4.5 4.4 1 6.3L12 17l-5.5 3 1-6.3L3 9.3l6.1-1z"></path></svg>);
if (name === "genero") return (<svg {...specIconProps}><circle cx="12" cy="8" r="5"></circle><path d="M12 13v8M9 18h6"></path></svg>);
if (name === "tipo") return (<svg {...specIconProps}><path d="M20.6 12.6L12 21.2 2.8 12l8.6-8.6H20.6z"></path><circle cx="16" cy="8" r="1.4" fill="#d4af37" stroke="none"></circle></svg>);
if (name === "temporada") return (<svg {...specIconProps}><circle cx="12" cy="12" r="4.5"></circle><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"></path></svg>);
if (name === "duracion") return (<svg {...specIconProps}><circle cx="12" cy="13" r="8"></circle><path d="M12 9v4l3 2M9 2h6"></path></svg>);
if (name === "notas") return (<svg {...specIconProps}><path d="M12 21c-4.5-3-8-6.5-8-11a8 8 0 0116 0c0 4.5-3.5 8-8 11z"></path><path d="M12 12c2-2 2-5 0-7-2 2-2 5 0 7z" fill="#d4af37" stroke="none"></path></svg>);
return null;
};
const SkeletonCard = () => (
<div style={{ background: "#1a1a1a", borderRadius: "14px", overflow: "hidden", border: "1px solid #2b2b2b" }}>
<div className="skel" style={{ width: "100%", aspectRatio: "4/5" }}></div>
<div style={{ padding: "16px" }}>
<div className="skel" style={{ height: "14px", borderRadius: "4px", marginBottom: "8px", width: "90%" }}></div>
<div className="skel" style={{ height: "14px", borderRadius: "4px", marginBottom: "14px", width: "60%" }}></div>
<div className="skel" style={{ height: "18px", borderRadius: "4px", marginBottom: "14px", width: "45%" }}></div>
<div className="skel" style={{ height: "38px", borderRadius: "6px", width: "100%" }}></div>
</div>
</div>
);

const assistantFaqs = [
{ q: "Como comprar", a: "Elegi el producto que te guste, toca 'Agregar al Carrito' y despues 'Pedir por WhatsApp' para confirmar el pedido. Asi de facil!" },
{ q: "Envios", a: "Hacemos envio gratis dentro de Bahia Blanca. Enviamos a todo el pais: el envio es gratis en compras desde $350.000 (con el descuento ya aplicado); por debajo de ese monto coordinamos el costo por WhatsApp. En compras desde $150.000 en productos te llevas un neceser de regalo." },
{ q: "Formas de pago", a: "Aceptamos tarjeta de debito y de credito (con tarjeta de credito podes pagar en cuotas; el interes lo calcula tu banco), Mercado Pago y Nave. Tambien podes pagar por transferencia (retiras en persona o, en Bahia Blanca, te lo enviamos ya pago) o en efectivo (solo con retiro en persona en Bahia Blanca; la direccion de retiro te la pasamos por WhatsApp). Con transferencia o efectivo tenes 5% de descuento extra (no se suma a campañas como Black Friday ni a cupones de descuento: si usás un cupón, se aplica el cupón)." },
{ q: "Stock y por pedido", a: "Los productos 'En Stock' se entregan de inmediato. Los que dicen 'Por Pedido' muestran en su tarjeta cuantos dias habiles tardan en llegar." },
{ q: "No encuentro lo que busco", a: "No hay problema! Si no encontras la fragancia que buscas, escribinos por WhatsApp contandonos que necesitas y te ayudamos a conseguirla o pedirla especialmente para vos." },
{ q: "Programa de Referidos", a: "Invita a un amigo: compartile tu codigo desde Mi Cuenta y cuando lo use en su pedido, ambos reciben $1.000 de descuento." },
];
const askAssistant = (faq) => {
setAssistantChat(prev => [...prev, { from: "user", text: faq.q }, { from: "bot", text: faq.a }]);
};
// JSON-LD "FAQPage" con las mismas preguntas de assistantFaqs (arriba): a
// Google le sirve el mismo contenido que ya escribieron para el asistente,
// sin duplicar texto en ningun lado. assistantFaqs es una lista fija, asi
// que este bloque se arma una sola vez al montar.
useEffect(() => {
try {
let script = document.getElementById("ld-faq");
if (!script) {
script = document.createElement("script");
script.type = "application/ld+json";
script.id = "ld-faq";
document.head.appendChild(script);
}
script.textContent = JSON.stringify({
"@context": "https://schema.org",
"@type": "FAQPage",
"mainEntity": assistantFaqs.map((f) => ({
"@type": "Question",
"name": f.q,
"acceptedAnswer": { "@type": "Answer", "text": f.a },
})),
});
} catch {}
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
const normalizeTxt = (s) => (s || "").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const SEARCH_SYNONYMS = { dulce: ["dulce","vainilla","gourmand","caramelo","azucar","goloso"], dulces: ["dulce","vainilla","gourmand","caramelo","azucar"], fresco: ["fresco","citrico","acuatico","marino","liviano"], frescos: ["fresco","citrico","acuatico","marino"], frescura: ["fresco","citrico"], citrico: ["citrico","fresco"], citricos: ["citrico","fresco"], amaderado: ["amaderado","madera"], amaderados: ["amaderado","madera"], madera: ["amaderado","madera"], maderoso: ["amaderado","madera"], floral: ["floral","flores"], florales: ["floral","flores"], flores: ["floral"], frutal: ["frutal","fruta"], frutales: ["frutal","fruta"], afrutado: ["frutal","fruta"], oriental: ["oriental","especiado","ambar"], orientales: ["oriental","especiado","ambar"], especiado: ["especiado","oriental"], intenso: ["intenso","fuerte"], fuerte: ["intenso","fuerte"], suave: ["suave","delicado"], delicado: ["suave","delicado"], elegante: ["elegante","sofisticado"], sofisticado: ["elegante","sofisticado"], verano: ["verano"], veraniego: ["verano"], invierno: ["invierno"], invernal: ["invierno"], oficina: ["oficina","trabajo"], trabajo: ["oficina"], diario: ["todo el ano","versatil"], noche: ["noche","citas"], cita: ["citas"], citas: ["citas"], romantico: ["citas"], romantica: ["citas"], regalo: ["regalar"], regalar: ["regalar"], economico: ["economico"], barato: ["economico"], baratos: ["economico"], hombre: ["masculino"], hombres: ["masculino"], masculino: ["masculino"], mujer: ["femenino"], mujeres: ["femenino"], femenino: ["femenino"], unisex: ["unisex"], nicho: ["arabe","nicho"], arabe: ["arabe"], arabes: ["arabe"], disenador: ["disenador"] };
const SEARCH_STOPWORDS = new Set(["quiero","quisiera","busco","buscando","necesito","algo","un","una","unos","unas","el","la","los","las","de","del","para","por","que","sea","seas","con","como","me","gustaria","tipo","estilo","perfume","perfumes","fragancia","fragancias","huele","huela","parecido","parecidos","parecida","parecidas","similar","similares","a","al","o","y","es","esta","este","mas","onda","parfum","parfums","parfume","perfum","eau","edp","edt","ml","pour","for","le","by","the","of","en","se","mi","tu","lo","ver"]);
const SEARCH_SYN = { ...SEARCH_SYNONYMS, homme: ["masculino","hombre"], femme: ["femenino","mujer"], men: ["masculino"], man: ["masculino"], him: ["masculino"], women: ["femenino"], woman: ["femenino"], her: ["femenino"] };
const SEARCH_BRAND_ALIASES = { jpg: "jean paul gaultier", ck: "calvin klein", ch: "carolina herrera", ysl: "yves saint laurent", dg: "dolce gabbana", paco: "paco rabanne", lancome: "lancome", mb: "montblanc" };

const buildProductHaystack = (p) => {
const generoTxt = { masculino: "masculino hombre", femenino: "femenino mujer", unisex: "unisex" }[p.genero] || "";
const tempTxt = { invierno: "invierno frio calido amaderado especiado", verano: "verano fresco citrico liviano", todo_anio: "todo el ano versatil diario" }[p.temporada] || "";
const tipoTxt = { arabe: "arabe arabes nicho", disenador: "disenador designer" }[p.tipoPerfume] || "";
const etiquetasTxt = (p.etiquetas || []).map((e) => e.replace(/_/g, " ")).join(" ");
return normalizeTxt([getProductName(p), p.marca, p.descripcion, p.notas, p.notasSalida, p.notasCorazon, p.notasFondo, p.inspiradoEn, generoTxt, tempTxt, tipoTxt, etiquetasTxt, p.duracion].filter(Boolean).join(" "));
};

// Distancia de edicion (tolera errores de tipeo: "scanda", "escandal", "sauvge"...).
const editDist = (a, b, max) => {
const la = a.length, lb = b.length;
if (Math.abs(la - lb) > max) return max + 1;
let pp = null;
let pr = Array.from({ length: lb + 1 }, (_, j) => j);
for (let i = 1; i <= la; i++) {
const cu = [i];
for (let j = 1; j <= lb; j++) {
let v = Math.min(pr[j] + 1, cu[j - 1] + 1, pr[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
if (pp && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
cu[j] = v;
}
pp = pr; pr = cu;
}
return pr[lb];
};

// Interpreta lo que escribio el cliente: ignora palabras de relleno (perfume, parfum,
// eau de, le, la...), traduce siglas de marcas (JPG, CK, YSL...) y agrega sinonimos.
const parseSearchQuery = (raw) => {
const norm = normalizeTxt(raw).replace(/&/g, " ");
let words = norm.split(/[^a-z0-9]+/).filter(Boolean);
words = words.flatMap((w) => (SEARCH_BRAND_ALIASES[w] ? SEARCH_BRAND_ALIASES[w].split(" ") : [w]));
const must = [];
const ignored = [];
const extra = new Set();
words.forEach((w) => {
if (SEARCH_STOPWORDS.has(w) || w.length < 2) { if (w.length >= 2) ignored.push(w); return; }
if (!must.includes(w)) must.push(w);
(SEARCH_SYN[w] || []).forEach((x) => { if (x !== w) extra.add(x); });
});
return { norm: words.join(" "), compact: words.join(""), must, ignored, extra: Array.from(extra) };
};

const searchIndexCache = new WeakMap();
const getSearchIndex = (p) => {
let idx = searchIndexCache.get(p);
if (idx) return idx;
const nameNorm = normalizeTxt(getProductName(p) + " " + (p.marca || ""));
const insp = normalizeTxt(p.inspiradoEn);
const hay = buildProductHaystack(p);
idx = {
nameNorm,
nameCompact: nameNorm.replace(/[^a-z0-9]/g, ""),
nameTokens: nameNorm.split(/[^a-z0-9]+/).filter(Boolean),
inspTokens: insp.split(/[^a-z0-9]+/).filter(Boolean),
inspNorm: insp,
hay,
hayWords: new Set(hay.split(/[^a-z0-9]+/).filter(Boolean)),
};
searchIndexCache.set(p, idx);
return idx;
};

const scoreSearchTerm = (t, idx, nameOnly) => {
let best = 0;
for (const tok of idx.nameTokens) {
if (tok === t) { best = 12; break; }
if (t.length >= 3 && tok.startsWith(t)) best = Math.max(best, 9);
else if (t.length >= 4 && tok.includes(t)) best = Math.max(best, 6);
else if (t.length >= 5 && best < 7) {
const max = t.length >= 8 ? 2 : 1;
if (editDist(t, tok, max) <= max) best = Math.max(best, 7);
else if (tok.length > t.length && editDist(t, tok.slice(0, t.length), 1) <= 1) best = Math.max(best, 6);
}
}
if (best >= 9 || nameOnly) return best;
for (const tok of idx.inspTokens) {
if (tok === t) best = Math.max(best, 8);
else if (t.length >= 3 && tok.startsWith(t)) best = Math.max(best, 6);
}
if (best >= 6) return best;
if (idx.hayWords.has(t)) best = Math.max(best, 2);
else if (t.length >= 4 && idx.hay.includes(t)) best = Math.max(best, 1);
return best;
};

// Devuelve { score, coverage }: coverage = 1 cuando el producto cumple TODAS las palabras.
const searchProduct = (p, parsed) => {
if (!parsed || (parsed.must.length === 0 && !parsed.compact)) return { score: 0, coverage: 0 };
const idx = getSearchIndex(p);
let score = 0;
let matched = 0;
let minTerm = 99;
if (parsed.must.length === 0) {
// Solo escribio palabras genericas ("perfume", "eau de parfum"): se muestra todo,
// primero lo que contenga esas palabras en el nombre.
const idx0 = getSearchIndex(p);
return { score: 1 + (parsed.norm && idx0.nameNorm.includes(parsed.norm) ? 25 : 0), coverage: 1 };
}
let nameAll = true;
parsed.must.forEach((t) => {
const ts = scoreSearchTerm(t, idx);
if (ts > 0) { matched++; score += ts; if (ts < minTerm) minTerm = ts; }
if (scoreSearchTerm(t, idx, true) < 6) nameAll = false;
});
const coverage = parsed.must.length ? matched / parsed.must.length : 0;
const phraseHit = (parsed.norm && idx.nameNorm.includes(parsed.norm)) || (parsed.compact.length >= 4 && idx.nameCompact.includes(parsed.compact));
if (matched === 0 && !phraseHit) return { score: 0, coverage: 0 };
// Bonus fuerte solo si TODAS las palabras estan en el nombre/marca/inspirado en;
// si solo coinciden en notas o descripcion es una coincidencia "semantica" (bonus chico).
if (coverage === 1) score += minTerm >= 6 ? 20 : 4;
// Si TODAS las palabras estan en el nombre del producto, va por delante de los que
// solo lo mencionan como "inspirado en".
if (nameAll) score += 30;
if (parsed.norm && idx.nameNorm.includes(parsed.norm)) score += 25;
else if (parsed.compact.length >= 4 && idx.nameCompact.includes(parsed.compact)) score += 25;
if (parsed.norm && idx.inspNorm && idx.inspNorm.includes(parsed.norm)) score += 10;
parsed.ignored.forEach((w) => { if (idx.nameTokens.includes(w)) score += 1; });
if (score > 0) parsed.extra.forEach((t) => { if (idx.hayWords.has(t)) score += 1; });
else if (matched === 0 && parsed.must.length === 0) return { score: 0, coverage: 0 };
return { score, coverage };
};
const smartProductScore = (p, rawQuery) => searchProduct(p, parseSearchQuery(rawQuery)).score;

const seenProductKeys = new Set();
const dedupedProducts = products.filter(p => {
if (!isPerfume(p)) return false;
const key = normalizeTxt(getProductName(p)) + "|" + getProductPrice(p);
if (seenProductKeys.has(key)) return false;
seenProductKeys.add(key);
return true;
});

const esNovedadAuto = (p) => { const f = fechaLanzamiento(p); return f > 0 && Date.now() - f <= 30 * DIA_MS && getProductDisp(p) !== "agotado" && Number(getProductPrice(p)) > 0 && !esGiftCard(p); };
const volvioAStock = (p) => { const v = Number(p.stockVolvioAt); return v > 0 && Date.now() - v <= 14 * DIA_MS && getProductDisp(p) === "stock" && Number(getProductPrice(p)) > 0; };
const listaNuevos = dedupedProducts.filter(esNovedadAuto).sort((a, b) => fechaLanzamiento(b) - fechaLanzamiento(a));
const listaVolvio = dedupedProducts.filter(volvioAStock).sort((a, b) => Number(b.stockVolvioAt) - Number(a.stockVolvioAt));
const aromasVisibles = aromasConCuenta(products, dedupedProducts);
const recentlyViewedProducts = recentlyViewed.map(id => dedupedProducts.find(p => p.id === id)).filter(Boolean).slice(0, 8);
const trendProducts = dedupedProducts.filter(p => !esGiftCard(p) && (p.temporada || "") === "verano" && getProductDisp(p) !== "agotado");
const adminProductsList = products.filter(p => !String(p.id).startsWith("_site_"));
const productsWithImgur = adminProductsList.filter(p => IMGUR_MIGRATION_FIELDS.some(f => isImgurUrl(p[f])));
// Carritos que llevan mas de ABANDONED_CART_HOURS sin actualizarse (ni un
// agregado ni una compra) todavia con productos adentro: se consideran
// "abandonados". Se ordenan por valor, de mayor a menor, para que el admin
// priorice a quien mas vale la pena escribirle primero.
const ABANDONED_CART_HOURS = 3;
const formatHoursAgo = (h) => {
if (h == null) return "";
if (h < 24) { const n = Math.max(1, Math.round(h)); return "hace " + n + (n === 1 ? " hora" : " horas"); }
const n = Math.round(h / 24);
return "hace " + n + (n === 1 ? " dia" : " dias");
};
const abandonedCartsList = abandonedCartsRaw
.filter(c => Array.isArray(c.carrito) && c.carrito.length > 0 && c.updatedAt && c.updatedAt.toDate)
.map(c => {
const total = c.carrito.reduce((acc, i) => acc + (Number(i.precio) || 0) * (Number(i.qty) || 1), 0);
const hoursAgo = (Date.now() - c.updatedAt.toDate().getTime()) / 3600000;
const cliente = customersByUid[c.id] || {};
return { ...c, total, hoursAgo, nombre: cliente.nombre, telefono: cliente.telefono, email: cliente.email, coleccion: "carritosClientes", docId: c.id };
})
.concat(visitorCartsRaw
.filter(c => Array.isArray(c.carrito) && c.carrito.length > 0 && c.updatedAt && c.updatedAt.toDate)
.map(c => {
const total = c.carrito.reduce((acc, i) => acc + (Number(i.precio) || 0) * (Number(i.qty) || 1), 0);
const hoursAgo = (Date.now() - c.updatedAt.toDate().getTime()) / 3600000;
return { ...c, id: "v_" + c.id, total, hoursAgo, nombre: c.nombre, telefono: c.telefono, coleccion: "carritosVisitantes", docId: c.id, esVisitante: true };
}))
.filter(c => c.hoursAgo >= ABANDONED_CART_HOURS)
.sort((a, b) => b.total - a.total);
const handleMigrateImgurImages = async () => {
if (imgurMigrating) return;
const targets = productsWithImgur;
if (targets.length === 0) { alert("No encontre fotos de Imgur pendientes: todo el catalogo ya esta en Cloudinary."); return; }
if (!window.confirm(`Se van a migrar las fotos de ${targets.length} producto(s) desde Imgur a Cloudinary. Puede tardar varios minutos y no hace falta quedarse en esta pantalla mirando, pero no cierres la pestana. Continuar?`)) return;
setImgurMigrating(true);
setImgurMigrationLog([]);
setImgurMigrationProgress({ done: 0, total: targets.length });
let migradas = 0, conErrores = 0;
for (let i = 0; i < targets.length; i++) {
const p = targets[i];
const patch = {};
let productError = null;
for (const field of IMGUR_MIGRATION_FIELDS) {
const url = p[field];
if (!isImgurUrl(url)) continue;
try {
const res = await fetch(url, { mode: "cors" });
if (!res.ok) throw new Error("HTTP " + res.status);
const blob = await res.blob();
const formData = new FormData();
formData.append("file", blob);
formData.append("upload_preset", CLOUDINARY_UPLOAD_PRESET);
const up = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, { method: "POST", body: formData });
const json = await up.json();
if (!json.secure_url) throw new Error((json.error && json.error.message) || "Cloudinary no devolvio una URL");
patch[field] = json.secure_url;
} catch (e) {
productError = (productError ? productError + "; " : "") + field + ": " + (e && e.message ? e.message : String(e));
}
}
if (Object.keys(patch).length > 0) {
try {
await updateDoc(doc(db, "productos", p.id), patch);
migradas++;
setImgurMigrationLog(log => [...log, { id: p.id, nombre: p.nombre || p.id, ok: true, campos: Object.keys(patch).length, error: productError }]);
} catch (e) {
conErrores++;
setImgurMigrationLog(log => [...log, { id: p.id, nombre: p.nombre || p.id, ok: false, error: "No se pudo guardar en la base de datos: " + (e && e.message ? e.message : String(e)) }]);
}
} else {
conErrores++;
setImgurMigrationLog(log => [...log, { id: p.id, nombre: p.nombre || p.id, ok: false, error: productError || "No se pudo descargar ninguna foto desde Imgur" }]);
}
setImgurMigrationProgress({ done: i + 1, total: targets.length });
await new Promise(r => setTimeout(r, 250));
}
setImgurMigrating(false);
alert(`Migracion terminada: ${migradas} producto(s) migrados a Cloudinary, ${conErrores} con problemas. Revisa el detalle en el panel.`);
};
// Aplica el orden elegido por el admin (panel "Orden del catalogo") a una
// lista ya filtrada de productos. Se usa solo cuando el cliente tiene el
// sort en "Novedades" (relevancia); si el cliente elige otro orden, ese manda.
// Orden "recomendado" (por defecto): primero lo que hay en stock, despues por pedido, al final agotados;
// dentro de cada grupo, primero los "mas vendidos". El resto conserva el orden de novedades.
const ordenRecomendado = (list) => {
const rank = (p) => { const d = getProductDisp(p); return d === "stock" ? 2 : d === "agotado" ? 0 : 1; };
const mv = (p) => (masVendidoTopIds.has(p.id) ? 1 : 0);
return [...list].sort((a, b) => (rank(b) - rank(a)) || (mv(b) - mv(a)));
};
const applyCatalogOrder = (list, config) => {
if (!config || !config.modo || config.modo === "recomendado") return ordenRecomendado(list);
if (config.modo === "novedades") return list;
if (config.modo === "categoria" && config.categoriaClave) {
const [campo, valor] = config.categoriaClave.split(":");
const matches = [];
const rest = [];
list.forEach(p => {
const esMatch = campo === "etiqueta" ? (p.etiquetas || []).includes(valor) : (p[campo] || "") === valor;
(esMatch ? matches : rest).push(p);
});
return [...matches, ...rest];
}
if (config.modo === "manual" && Array.isArray(config.manualIds) && config.manualIds.length) {
const idIndex = new Map(config.manualIds.map((id, i) => [id, i]));
const featured = [];
const rest = [];
list.forEach(p => { (idIndex.has(p.id) ? featured : rest).push(p); });
featured.sort((a, b) => idIndex.get(a.id) - idIndex.get(b.id));
return [...featured, ...rest];
}
if (config.modo === "aleatorio") {
// Orden aleatorio pero estable dentro de la visita: usa una semilla nueva
// por sesion (catalogRandomSeed) en vez de una semilla fija por dia, asi
// el mezclado cambia cada vez que alguien entra al sitio en vez de
// repetir siempre el mismo orden.
const rankFor = (id) => {
let h = 2166136261;
const s = catalogRandomSeed + "|" + id;
for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
return (h >>> 0) / 4294967295;
};
return [...list].sort((a, b) => rankFor(a.id) - rankFor(b.id));
}
return list;
};

const getQuizRecommendations = () => {
const { genero, ocasion, aroma, tipo } = quizAnswers;
let pool = dedupedProducts.filter(p => isPerfume(p) && !esGiftCard(p));
if (genero) pool = pool.filter(p => !p.genero || p.genero === genero || p.genero === "unisex");
if (tipo) pool = pool.filter(p => !p.tipoPerfume || p.tipoPerfume === tipo);
const keywords = aroma ? (AROMA_KEYWORDS[aroma] || []) : [];
const scored = pool.map(p => {
const haystack = buildProductHaystack(p);
let score = 0;
keywords.forEach(k => { if (haystack.includes(normalizeTxt(k))) score += 3; });
if (ocasion && (p.etiquetas || []).includes(ocasion)) score += 4;
if (genero && p.genero === genero) score += 2;
if (tipo && p.tipoPerfume === tipo) score += 1;
if ((p.etiquetas || []).includes("mas_vendidos")) score += 1;
if (getProductDisp(p) === "stock") score += 1;
return { p, score };
});
scored.sort((a, b) => b.score - a.score);
return scored.slice(0, 6).map(s => s.p);
};

const searchParsed = searchQuery.trim() ? parseSearchQuery(searchQuery) : null;
const searchScores = searchParsed ? new Map(dedupedProducts.map((pp) => [pp, searchProduct(pp, searchParsed)])) : null;
let searchTop = 0, searchExact = 0;
if (searchScores) searchScores.forEach((v) => { if (v.score > searchTop) searchTop = v.score; if (v.coverage === 1 && v.score > 0) searchExact++; });
const searchMin = searchTop >= 12 ? Math.max(5, searchTop * 0.25) : 1;
let filteredProducts = dedupedProducts.filter(p => {

const q = searchQuery.trim();
if (q) { const sc = searchScores.get(p); if (!sc || sc.score < searchMin) return false; }
const filtroCat = q ? "todos" : filter;
if (esGiftCard(p)) { if (filtroCat === "giftcards") return true; if (!q || !/gift|tarjeta|regalo|card/i.test(q)) return false; } else if (filtroCat === "giftcards") return false;
const catOk = (() => {
if (filtroCat === "combos") return false;
if (filtroCat === "nuevos") return esNovedadAuto(p);
if (filtroCat === "volvio") return volvioAStock(p);
if (filtroCat === "stock") return getProductDisp(p) === "stock";
if (filtroCat === "pedido") return getProductDisp(p) === "pedido";
if (filtroCat === "perfumes") return isPerfume(p);
{ const rg = REGALO_RANGOS.find(r => r.key === filtroCat); if (rg) return isPerfume(p) && !(p.etiquetas || []).includes("cosmeticos") && getProductDisp(p) !== "agotado" && getProductPrice(p) >= rg.min && getProductPrice(p) < rg.max; }
if (filtroCat === "decants") return hasDecant(p); if (filtroCat === "menos100k") return getProductPrice(p) < 100000; if (filtroCat === "arabes") return (p.tipoPerfume || "") === "arabe"; if (filtroCat === "disenador") return (p.tipoPerfume || "") === "disenador"; if (filtroCat === "favoritos") return favorites.includes(p.id); if (filtroCat === "tendenciasverano2027") return (p.temporada || "") === "verano" && getProductDisp(p) !== "agotado"; if (TAG_OPTIONS.map(t => t.key).includes(filter)) return (p.etiquetas || []).includes(filter);
return true;
})();
if (!catOk) return false;
if (esGiftCard(p)) return true;
if (filterMarca && (p.marca || "") !== filterMarca) return false;
if (filterDuracion && getDuracionCategoria(p) !== filterDuracion) return false;
if (filterNotas.trim() && !normAroma(aromaTextoDe(p)).includes(normAroma(filterNotas.trim()))) return false;
if (filterAroma) { const ar = AROMAS.find(x => x.k === filterAroma); if (ar && !aromaCoincide(p, ar)) return false; }
if (filterTemporada && (p.temporada || "") !== filterTemporada) return false;
if (filterGenero && (p.genero || "") !== filterGenero) return false;
if (filterTipo && (p.tipoPerfume || "") !== filterTipo) return false;
if (filterPrecioMin && getProductPrice(p) < Number(filterPrecioMin)) return false;
if (filterPrecioMax && getProductPrice(p) > Number(filterPrecioMax)) return false;
return true;
});

if (searchQuery.trim()) {
filteredProducts = [...filteredProducts].sort((a, b) => (searchScores.get(b).score - searchScores.get(a).score) || ((getProductDisp(b) === "stock" ? 1 : 0) - (getProductDisp(a) === "stock" ? 1 : 0)));
} else if (sortBy === "precio_asc") {
filteredProducts = [...filteredProducts].sort((a, b) => getProductPrice(a) - getProductPrice(b));
} else if (sortBy === "precio_desc") {
filteredProducts = [...filteredProducts].sort((a, b) => getProductPrice(b) - getProductPrice(a));
} else if (sortBy === "vendidos") {
filteredProducts = [...filteredProducts].sort((a, b) => ((b.etiquetas || []).includes("mas_vendidos") ? 1 : 0) - ((a.etiquetas || []).includes("mas_vendidos") ? 1 : 0));
} else if (sortBy === "relevancia") {
filteredProducts = applyCatalogOrder(filteredProducts, catalogOrderConfig);
} else if (sortBy === "novedades") {
// sin reordenar: viene de mas nuevo a mas viejo
}

let searchSuggest = "";
if (searchParsed && searchParsed.must.length > 0 && (filteredProducts.length === 0 || searchExact === 0)) {
const vocab = new Set();
dedupedProducts.forEach((pp) => getSearchIndex(pp).nameTokens.forEach((tk) => { if (tk.length >= 4) vocab.add(tk); }));
let changed = false;
const fixed = searchParsed.norm.split(" ").map((w) => {
if (w.length < 4 || SEARCH_STOPWORDS.has(w) || vocab.has(w)) return w;
let hasPrefix = false;
vocab.forEach((v) => { if (v.startsWith(w)) hasPrefix = true; });
if (hasPrefix) return w;
const max = w.length >= 7 ? 2 : 1;
let best = null, bestD = max + 1;
vocab.forEach((v) => { const d = editDist(w, v, max); if (d < bestD) { bestD = d; best = v; } });
if (best) { changed = true; return best; }
return w;
});
if (changed) searchSuggest = fixed.join(" ");
}

const S = {
body: { margin: 0, fontFamily: "'Inter', 'Segoe UI', sans-serif", background: "#0f0f0f", color: "#ffffff", minHeight: "100vh" },
nav: { position: "relative", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 28px", background: "#0f0f0f", borderBottom: "1px solid #2b2b2b", color: "#ffffff" },
logo: { fontSize: "clamp(28px,5vw,52px)", fontWeight: "700", fontFamily: "'Playfair Display', serif", color: "#d4af37", cursor: "pointer" },
btn: { background: "linear-gradient(135deg, #d4af37, #a8842c)", color: "#000000", border: "none", padding: "10px 18px", borderRadius: "6px", cursor: "pointer", fontWeight: "700" },
btnOutline: { background: "transparent", color: "#d4af37", border: "1px solid #d4af37", padding: "10px 18px", borderRadius: "6px", cursor: "pointer", fontWeight: "600" },
btnGray: { background: "#2b2b2b", color: "#fff", border: "none", padding: "10px 18px", borderRadius: "6px", cursor: "pointer" },
navCartBtn: { position: "fixed", top: "16px", right: "24px", background: "linear-gradient(135deg, #d4af37, #a8842c)", color: "#000000", border: "none", padding: "10px 18px", borderRadius: "6px", cursor: "pointer", fontWeight: "700", zIndex: 95, boxShadow: "0 4px 14px rgba(0,0,0,0.4)" },
navAccountBtn: { position: "fixed", top: "16px", right: "150px", background: "transparent", color: "#d4af37", border: "1px solid #d4af37", padding: "10px 18px", borderRadius: "6px", cursor: "pointer", fontWeight: "700", zIndex: 55 },
navInstagramBtn: { position: "fixed", top: "16px", right: "270px", width: "40px", height: "40px", display: "flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "1px solid #d4af37", borderRadius: "50%", cursor: "pointer", zIndex: 55 },
navBlogBtn: { position: "fixed", top: "16px", right: "390px", background: "transparent", color: "#d4af37", border: "1px solid #d4af37", padding: "10px 18px", borderRadius: "6px", cursor: "pointer", fontWeight: "700", zIndex: 55, textDecoration: "none", display: "flex", alignItems: "center" },
  navPromo: { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", fontFamily: "'Playfair Display', serif", fontWeight: "700", fontSize: "13px", letterSpacing: "1px", textAlign: "center", maxWidth: "55%" },
hero: { textAlign: "center", padding: "130px 20px 100px", backgroundImage: "linear-gradient(rgba(10,10,10,0.6), rgba(10,10,10,0.72)), url('https://images.unsplash.com/photo-1622618991746-fe6004db3a47?q=80&w=1920&auto=format&fit=crop')", backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat" },
heroWrap: { position: "relative", minHeight: "64vh", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", padding: "100px 20px 70px", boxSizing: "border-box" },
heroOverlay: { position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(10,10,10,0.45) 0%, rgba(10,10,10,0.65) 55%, rgba(8,8,8,0.9) 100%)", zIndex: 1 },
heroContent: { position: "relative", zIndex: 2, textAlign: "center", maxWidth: "920px", margin: "0 auto", padding: "0 12px" },
heroDivider: { width: "64px", height: "3px", background: "#d4af37", margin: "0 auto 20px", borderRadius: "2px" },
heroScrollCue: { position: "absolute", bottom: 22, left: "50%", transform: "translateX(-50%)", zIndex: 2, color: "#d4af37", fontSize: 24, opacity: 0.85 },
heroTag: { fontSize: "clamp(13px,1.6vw,16px)", color: "#d4af37", letterSpacing: "5px", textTransform: "uppercase", marginBottom: "18px", fontWeight: "700" },
heroMainTitle: { fontFamily: "'Playfair Display', serif", fontSize: "clamp(38px,7vw,76px)", fontWeight: 800, color: "#fff", textTransform: "uppercase", margin: "6px 0 20px", lineHeight: 1.12, letterSpacing: "1px", textShadow: "0 4px 24px rgba(0,0,0,0.55)" }, heroBtnRow: { display: "flex", gap: 18, flexWrap: "wrap", marginTop: 32, justifyContent: "center" }, heroBtnPrimary: { background: "linear-gradient(135deg, #d4af37, #b8912c)", color: "#1a1a1a", border: "none", padding: "18px 42px", fontSize: "clamp(15px,1.6vw,18px)", fontWeight: 800, borderRadius: 10, cursor: "pointer", textTransform: "uppercase", letterSpacing: 1.2, boxShadow: "0 8px 24px rgba(212,175,55,0.35)" }, heroBtnSecondary: { background: "rgba(255,255,255,0.06)", color: "#fff", border: "2px solid rgba(255,255,255,0.85)", padding: "18px 40px", fontSize: "clamp(14px,1.5vw,16px)", fontWeight: 700, borderRadius: 10, cursor: "pointer", textTransform: "uppercase", letterSpacing: 1 }, heroTitle: { fontSize: "clamp(28px,5vw,52px)", fontWeight: "700", margin: "0 16px 14px", fontFamily: "'Playfair Display', serif", color: "#d4af37" },
heroSub: { fontSize: "clamp(15px,2.2vw,19px)", color: "rgba(255,255,255,0.92)", textTransform: "uppercase", letterSpacing: "1.5px", margin: "0 0 10px", maxWidth: "680px", marginLeft: "auto", marginRight: "auto", lineHeight: "1.7", fontWeight: 500, textShadow: "0 2px 12px rgba(0,0,0,0.6)" },
heroTrustRow: { display: "flex", flexWrap: "wrap", gap: "10px", justifyContent: "center", margin: "18px 0 4px" },
heroTrustBadge: { display: "flex", alignItems: "center", gap: "7px", background: "rgba(0,0,0,0.4)", border: "1px solid rgba(212,175,55,0.5)", borderRadius: "24px", padding: "8px 16px", fontSize: "13px", color: "#fff", fontWeight: 600, letterSpacing: "0.3px", backdropFilter: "blur(2px)" },
section: { padding: "70px 20px", maxWidth: "1200px", margin: "0 auto", background: "#f5efe0", borderRadius: "20px" },
sectionCompact: { padding: "16px 20px 12px", maxWidth: "1200px", margin: "0 auto", background: "#f5efe0", borderRadius: "20px" },
sectionTitle: { fontSize: "24px", fontWeight: "700", marginBottom: "24px", borderBottom: "2px solid #d4af37", paddingBottom: "8px", fontFamily: "'Playfair Display', serif", color: "#1a1a1a" },
sectionTitleCompact: { fontSize: "14px", fontWeight: "700", marginBottom: "8px", borderBottom: "2px solid #d4af37", paddingBottom: "5px", fontFamily: "'Playfair Display', serif", color: "#1a1a1a" },
filterBar: { display: "flex", gap: "10px", marginBottom: "10px", flexWrap: "wrap", justifyContent: "center" },
advFilterWrap: { maxWidth: "900px", margin: "0 auto 28px", textAlign: "center" },
advFilterToggle: { background: "transparent", border: "1px solid #d4af37", color: "#d4af37", padding: "7px 14px", borderRadius: "24px", cursor: "pointer", fontSize: "12.5px", fontWeight: "600" },
advFilterBox: { marginTop: "16px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "12px", padding: "20px", textAlign: "left" },
advFilterGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "14px" },
advFilterLabel: { display: "block", color: "#d4af37", fontSize: "12px", marginBottom: "4px" },
compareBox: { background: "#0f0f0f", border: "1px solid #d4af37", borderRadius: "12px", padding: "16px", textAlign: "center", marginTop: "14px", color: "#ffffff" },
searchWrap: { position: "relative", maxWidth: "420px", margin: "0 auto 20px" },
searchIconSvg: { position: "absolute", left: "16px", top: "50%", transform: "translateY(-50%)", opacity: 0.6, pointerEvents: "none" },
searchInput: { width: "100%", padding: "12px 16px 12px 42px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "24px", color: "#ffffff", fontSize: "14px", boxSizing: "border-box", outline: "none" },
assistantBtn: { position: "fixed", right: "24px", bottom: "24px", width: "60px", height: "60px", borderRadius: "50%", background: "#d4af37", color: "#0f0f0f", border: "none", cursor: "pointer", boxShadow: "0 4px 14px rgba(0,0,0,0.4)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center" },
assistantPanel: { position: "fixed", right: "24px", bottom: "96px", width: "320px", maxWidth: "88vw", maxHeight: "70vh", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "14px", boxShadow: "0 8px 30px rgba(0,0,0,0.5)", zIndex: 60, display: "flex", flexDirection: "column", overflow: "hidden" },
assistantHeader: { background: "#0f0f0f", padding: "14px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #2b2b2b" },
assistantBody: { padding: "14px 16px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: "10px" },
assistantBubbleBot: { background: "#2b2b2b", color: "#ffffff", padding: "10px 12px", borderRadius: "12px", fontSize: "13px", lineHeight: "1.5", alignSelf: "flex-start", maxWidth: "85%" },
assistantBubbleUser: { background: "#d4af37", color: "#0f0f0f", padding: "10px 12px", borderRadius: "12px", fontSize: "13px", lineHeight: "1.5", alignSelf: "flex-end", maxWidth: "85%", fontWeight: "600" },
assistantOptions: { padding: "12px 16px", borderTop: "1px solid #2b2b2b", display: "flex", flexDirection: "column", gap: "8px" },
assistantOptionBtn: { background: "#0f0f0f", color: "#ffffff", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "9px 12px", fontSize: "13px", textAlign: "left", cursor: "pointer" },
tickerSection: { padding: "40px 0", background: "#f5efe0", borderTop: "1px solid #2b2b2b", borderBottom: "1px solid #2b2b2b", overflow: "hidden" },
tickerTrack: { display: "flex", gap: "30px", width: "max-content", animation: "gangaTicker 90s linear infinite" },
tickerItem: { background: "#1a1a1a", borderRadius: "12px", overflow: "hidden", border: "1px solid #2b2b2b", width: "220px", flexShrink: 0, cursor: "pointer" },
filterBtnPrimary: (a) => ({ background: a ? "linear-gradient(135deg, #d4af37, #a8842c)" : "#2b2210", color: a ? "#000000" : "#d4af37", border: a ? "none" : "2px solid #d4af37", padding: "8px 16px", borderRadius: "20px", cursor: "pointer", fontWeight: "800", fontSize: "13px" }),
// Version mas grande de filterBtnPrimary para los filtros de categoria de
// producto (Perfumes / Decant / Cosmeticos): son la decision mas importante
// que toma alguien al entrar (que tipo de producto busca), asi que tienen
// que verse mas grandes y notorios que los filtros de stock (que son un
// refinamiento secundario, no la categoria en si).
filterBtnCategory: (a) => ({ background: a ? "linear-gradient(135deg, #d4af37, #a8842c)" : "#2b2210", color: a ? "#000000" : "#d4af37", border: a ? "none" : "2px solid #d4af37", padding: "13px 26px", borderRadius: "26px", cursor: "pointer", fontWeight: "800", fontSize: "16.5px", textTransform: "uppercase", letterSpacing: "0.5px", boxShadow: a ? "0 4px 16px rgba(212,175,55,0.4)" : "none" }),
filterBtn: (a) => ({ background: a ? "linear-gradient(135deg, #d4af37, #a8842c)" : "#1a1a1a", color: a ? "#000000" : "#9a9a9a", border: a ? "none" : "1px solid #2b2b2b", padding: "6px 14px", borderRadius: "16px", cursor: "pointer", fontWeight: "500", fontSize: "12px" }),
grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "26px" },
card: { background: "#1a1a1a", borderRadius: "14px", overflow: "hidden", border: "1px solid #2b2b2b", cursor: "pointer", display: "flex", flexDirection: "column" },
cardImg: { width: "100%", aspectRatio: "4/5", objectFit: "contain", background: "#fff", display: "block", padding: "14px", boxSizing: "border-box" },
cardBody: { padding: "16px", display: "flex", flexDirection: "column", flex: 1 },
cardName: { fontSize: "14.5px", fontWeight: "700", marginBottom: "8px", color: "#ffffff", lineHeight: "1.35", minHeight: "38px" },
cardPrice: { fontSize: "17px", fontWeight: "900", color: "#d4af37", marginBottom: "10px", display: "flex", alignItems: "baseline", gap: "8px", flexWrap: "wrap" },
originalPrice: { fontSize: "12.5px", color: "#7a7a7a", textDecoration: "line-through", fontWeight: "500" },
discountBadge: { display: "inline-block", background: "rgba(139,26,42,0.9)", color: "#fff", padding: "2px 8px", borderRadius: "6px", fontSize: "11px", fontWeight: "700", letterSpacing: "0.3px" },
badgeRow: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginBottom: "10px" },
ratingBadge: { display: "inline-flex", alignItems: "center", gap: "4px", color: "#d4af37", fontSize: "12px", fontWeight: "700" },
badgeStock: { display: "inline-flex", alignItems: "center", gap: "5px", color: "#9ddb9d", fontSize: "12px", fontWeight: "600" },
badgeStockDot: { width: "6px", height: "6px", borderRadius: "50%", background: "#4caf50", flexShrink: 0 },
urgencyBadge: { display: "inline-block", background: "rgba(212,175,55,0.14)", color: "#e0b84a", border: "1px solid rgba(212,175,55,0.4)", padding: "3px 10px", borderRadius: "20px", fontSize: "11px", fontWeight: "700" },
resenaCard: { background: "#ffffff", borderRadius: "12px", padding: "18px", boxShadow: "0 2px 10px rgba(0,0,0,0.08)", border: "1px solid #e8ddc0" },
resenaFoto: { width: "48px", height: "48px", borderRadius: "50%", objectFit: "cover", border: "2px solid #d4af37" },
resenaAvatar: { width: "48px", height: "48px", borderRadius: "50%", background: "#d4af37", color: "#000000", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: "700", fontSize: "18px" },
badgePedido: { display: "inline-flex", alignItems: "center", gap: "5px", color: "#bdbdbd", fontSize: "12px", fontWeight: "600" },
badgeAgotado: { display: "inline-flex", alignItems: "center", gap: "5px", color: "#e08a8a", fontSize: "12px", fontWeight: "600" },
loadMoreBtn: { display: "block", margin: "40px auto 0", background: "#0b0b0b", color: "#ffffff", border: "2px solid #0b0b0b", padding: "18px 50px", borderRadius: "10px", cursor: "pointer", fontWeight: "800", fontSize: "17px", letterSpacing: "0.3px" },
modal: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px", zIndex: 100 },
modalBox: { background: "#1a1a1a", borderRadius: "16px", maxWidth: "500px", width: "100%", padding: "24px", position: "relative", maxHeight: "90vh", overflowY: "auto", border: "1px solid #2b2b2b" },
modalImg: { width: "100%", maxHeight: "360px", objectFit: "contain", background: "#fff", borderRadius: "10px", marginBottom: "16px", display: "block" },
specsGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px", margin: "18px 0", padding: "18px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "12px" },
specItem: { display: "flex", alignItems: "flex-start", gap: "10px" },
specIcon: { display: "flex", alignItems: "center", justifyContent: "center", width: "18px", height: "18px", marginTop: "2px", flexShrink: 0 },
specLabel: { fontSize: "11px", color: "#9a9a9a", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "3px" },
specValue: { fontSize: "14px", color: "#ffffff", fontWeight: "700" },
input: { width: "100%", padding: "10px 14px", background: "#1a1a1a", border: "1px solid #2b2b2b", color: "#ffffff", borderRadius: "8px", fontSize: "14px", boxSizing: "border-box" },
checkoutSectionTitle: { color: "#d4af37", fontWeight: 700, fontSize: "13px", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "10px", marginTop: "6px" },
select: { width: "100%", padding: "10px 14px", background: "#1a1a1a", border: "1px solid #2b2b2b", color: "#ffffff", borderRadius: "8px", fontSize: "14px", boxSizing: "border-box" },
label: { display: "block", marginBottom: "6px", color: "#bdbdbd", fontSize: "14px" },
cartOverlay: { position: "fixed", right: 0, top: 0, bottom: 0, width: "min(500px, 100vw)", background: "#0f0f0f", borderLeft: "2px solid #d4af37", padding: "70px 24px 20px 24px", overflowY: "auto", zIndex: 101, boxSizing: "border-box" },
cartBackdrop: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 100 },
adminWrap: { maxWidth: "640px", margin: "40px auto", padding: "20px" },
adminCard: { background: "#1a1a1a", borderRadius: "12px", padding: "28px", border: "1px solid #2b2b2b" },
loginWrap: { display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#0f0f0f" },
loginBox: { background: "#1a1a1a", borderRadius: "16px", padding: "40px", width: "100%", maxWidth: "400px", border: "1px solid #2b2b2b", textAlign: "center" }, loyaltySection: { padding: "50px 20px", maxWidth: "1200px", margin: "0 auto" }, loyaltyCard: { background: "linear-gradient(135deg, #1a1a1a, #2b2b2b)", border: "1px solid #d4af37", borderRadius: "16px", padding: "36px 24px", textAlign: "center" }, loyaltyTitle: { fontFamily: "'Playfair Display', serif", color: "#d4af37", fontSize: "clamp(22px,4vw,32px)", fontWeight: "700", marginBottom: "10px" }, loyaltyGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "18px", marginTop: "24px" }, loyaltyStep: { background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "12px", padding: "18px" }, cartPointsBox: { background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "12px", marginBottom: "12px" },
footer: { background: "#0a0a0a", borderTop: "1px solid #2b2b2b", padding: "56px 20px 28px", marginTop: "10px" },
footerInner: { maxWidth: "1200px", margin: "0 auto", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "36px" },
footerBrand: { fontFamily: "'Playfair Display', serif", color: "#d4af37", fontSize: "24px", fontWeight: "700", marginBottom: "10px" },
footerText: { color: "#9a9a9a", fontSize: "13px", lineHeight: "1.7", margin: 0 },
footerHeading: { color: "#ffffff", fontSize: "14px", fontWeight: "700", marginBottom: "14px", textTransform: "uppercase", letterSpacing: "0.5px" },
footerLink: { display: "block", color: "#9a9a9a", fontSize: "13px", lineHeight: "2.1", textDecoration: "none" },
footerTrustRow: { display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "4px" },
footerTrustBadge: { display: "flex", alignItems: "center", gap: "6px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "20px", padding: "6px 12px", fontSize: "12px", color: "#bdbdbd" },
footerBottom: { maxWidth: "1200px", margin: "40px auto 0", paddingTop: "20px", borderTop: "1px solid #2b2b2b", display: "flex", flexWrap: "wrap", gap: "10px", justifyContent: "space-between", color: "#6b6b6b", fontSize: "12px" },
toast: { position: "fixed", left: "50%", bottom: "100px", transform: "translateX(-50%)", background: "#1a1a1a", color: "#fff", border: "1px solid #d4af37", padding: "12px 22px", borderRadius: "30px", fontSize: "14px", fontWeight: 600, zIndex: 200, boxShadow: "0 6px 20px rgba(0,0,0,0.4)", maxWidth: "88vw", textAlign: "center", animation: "toastPop 0.25s ease" },
reviewNotice: { position: "fixed", left: "18px", bottom: "90px", zIndex: 150, background: "#1a1a1a", border: "1px solid #2b2b2b", borderLeft: "3px solid #d4af37", borderRadius: "10px", padding: "14px 34px 14px 16px", maxWidth: "290px", boxShadow: "0 10px 28px rgba(0,0,0,0.45)", animation: "toastPop 0.3s ease" },
reviewNoticeClose: { position: "absolute", top: "8px", right: "10px", background: "none", border: "none", color: "#7a7a7a", fontSize: "16px", cursor: "pointer", lineHeight: 1, padding: "4px" },
cartReminder: { position: "fixed", right: "18px", bottom: "90px", zIndex: 150, background: "#1a1a1a", border: "1px solid #2b2b2b", borderLeft: "3px solid #d4af37", borderRadius: "10px", padding: "14px 34px 14px 16px", maxWidth: "290px", boxShadow: "0 10px 28px rgba(0,0,0,0.45)", animation: "toastPop 0.3s ease" },
cartReminderClose: { position: "absolute", top: "8px", right: "10px", background: "none", border: "none", color: "#7a7a7a", fontSize: "16px", cursor: "pointer", lineHeight: 1, padding: "4px" },
favBtn: (active) => ({ position: "absolute", top: "10px", right: "10px", width: "34px", height: "34px", borderRadius: "50%", border: "none", background: active ? "rgba(212,175,55,0.95)" : "rgba(0,0,0,0.55)", color: active ? "#000" : "#fff", fontSize: "18px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 5, lineHeight: 1 }),
mobileCartBar: { position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 90, background: "linear-gradient(135deg, #d4af37, #a8842c)", color: "#000", display: "none", alignItems: "center", justifyContent: "space-between", padding: "14px 18px", cursor: "pointer", boxShadow: "0 -4px 16px rgba(0,0,0,0.35)", fontWeight: 700, boxSizing: "border-box" },
mobileCartBarText: { fontSize: "13px" },
mobileCartBarBtn: { background: "#000", color: "#d4af37", padding: "8px 16px", borderRadius: "20px", fontSize: "13px", fontWeight: 800 },
qtyStepperRow: { display: "flex", alignItems: "center", gap: "8px", marginTop: "6px" },
qtyBtn: { width: "26px", height: "26px", borderRadius: "6px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", cursor: "pointer", fontWeight: 700, fontSize: "14px", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 },
qtyValue: { minWidth: "18px", textAlign: "center", fontWeight: 700, fontSize: "14px" },
quickBuyBtn: { display: "block", width: "100%", padding: "13px", marginTop: "10px", fontSize: "15px", fontWeight: 800, borderRadius: "10px", border: "2px solid #d4af37", background: "transparent", color: "#d4af37", cursor: "pointer" },
recentlyViewedWrap: { maxWidth: "1200px", margin: "0 auto", padding: "8px 20px 4px", textAlign: "center" },
recentlyViewedToggle: { background: "transparent", border: "1px solid #d4af37", color: "#a8842c", padding: "6px 14px", borderRadius: "16px", cursor: "pointer", fontSize: "12px", fontWeight: "700" },
recentlyViewedRow: { display: "flex", gap: "10px", overflowX: "auto", paddingBottom: "4px" },
recentlyViewedCard: { flexShrink: 0, width: "88px", cursor: "pointer" },
recentlyViewedImg: { width: "88px", height: "88px", objectFit: "contain", background: "#fff", borderRadius: "10px", border: "1px solid #e8ddc0" },
recentlyViewedName: { fontSize: "10.5px", color: "#1a1a1a", marginTop: "4px", lineHeight: "1.25", minHeight: "22px" },
recentlyViewedPrice: { fontSize: "11.5px", fontWeight: 800, color: "#8a6d1f" },
};

if (page === "adminLogin") {
return (
<div style={S.loginWrap}>
<div style={S.loginBox}>
<div style={{ fontSize: "42px", marginBottom: "16px" }}>&#128274;</div>
<h2 style={{ color: "#d4af37", marginBottom: "8px", fontFamily: "'Playfair Display', serif" }}>Panel Administrador</h2>
<p style={{ color: "#bdbdbd", marginBottom: "8px" }}>Ingresa con la contrasena de la cuenta {ADMIN_EMAIL}</p>
<input type="password" placeholder="Contrasena" value={adminPass} onChange={e => setAdminPass(e.target.value)} onKeyDown={e => e.key === "Enter" && handleAdminLogin()} style={{ ...S.input, marginBottom: "16px", textAlign: "center" }} />
{adminError && <p style={{ color: "#ff4444", marginBottom: "12px" }}>{adminError}</p>}
<button onClick={handleAdminLogin} disabled={adminLoginBusy} style={{ ...S.btn, width: "100%", padding: "12px", opacity: adminLoginBusy ? 0.6 : 1 }}>{adminLoginBusy ? "Ingresando..." : "Ingresar"}</button>
<button onClick={() => { setPage("home"); window.history.pushState({}, "", "/"); }} style={{ ...S.btnOutline, width: "100%", padding: "12px", marginTop: "10px" }}>Volver a la tienda</button>
</div>
</div>
);
}

const ADMIN_TABS = [["inicio", "🏠 Inicio"], ["pedidos", "📋 Pedidos"], ["productos", "🛍️ Productos"], ["marketing", "📣 Marketing"], ["clientes", "👥 Clientes"], ["contenido", "📝 Contenido"], ["herramientas", "🧰 Herramientas"]];
const PEDIDOS_FILTROS = [["todos", "Todos"], ["consulta_pendiente", "⏳ Consultas pendientes"], ["consulta", "💬 Consultas WhatsApp"], ["sin_gestionar", "🔔 Sin gestionar"], ["sin_envio", "🚚 Sin avisar envío"], ["pedir_resena", "⭐ Pedir reseña"], ["nave", "💳 Nave"], ["mercadopago", "Mercado Pago"], ["transferencia", "Transferencia"], ["efectivo", "Efectivo"]];
const contarFiltroPedidos = (key) => pedidos.filter(p => key === "todos" ? true : key === "sin_gestionar" ? pedidoSinGestionar(p) : key === "sin_envio" ? pedidoSinAvisoEnvio(p) : key === "pedir_resena" ? pedidoParaResena(p) : key === "consulta_pendiente" ? consultaPendiente(p) : getPedidoMedioKey(p) === key).length;
const adminBadge = (key) => key === "pedidos" ? pedidos.filter(p => consultaPendiente(p) || pedidoSinGestionar(p)).length : key === "clientes" ? (resenas.filter(r => r.estado === "pendiente").length + avisosStock.filter(a => a.estado !== "contactado").length) : 0;
if (page === "admin" && isAdmin) {
return (
<div style={S.body}>
<div style={S.nav}>
<div style={{ display: "flex", gap: "10px", marginLeft: "auto" }}>
<button onClick={() => { setPage("home"); window.history.pushState({}, "", "/"); }} style={S.btnOutline}>Ver Tienda</button>
<button onClick={async () => { const mod = await loadAuthMod(); await mod.signOut(mod.getAuth(app)); setIsAdmin(false); setPage("adminLogin"); }} style={S.btnGray}>Cerrar Sesion</button>
</div>
</div>
<div style={{ maxWidth: "1040px", margin: "0 auto", padding: "20px 20px 60px", boxSizing: "border-box" }}>
<h2 style={{ color: "#d4af37", margin: "0 0 14px", fontFamily: "'Playfair Display', serif" }}>Panel de Administracion</h2>
{typeof Notification !== "undefined" && notifPerm === "default" && (
<button onClick={async () => { try { const r = await Notification.requestPermission(); setNotifPerm(r); } catch (e) {} }} style={{ ...S.btnOutline, padding: "7px 12px", marginBottom: "14px", fontSize: "13px" }}>🔔 Activar avisos del navegador (pedidos y stock)</button>
)}
{(() => { const g = {}; avisosStock.filter(a => a.estado !== "contactado").forEach(a => { const pr = products.find(x => x.id === a.productId); if (pr && getProductDisp(pr) === "stock" && Number(getProductPrice(pr)) > 0) { (g[pr.id] = g[pr.id] || { pr, n: 0 }).n++; } }); return Object.values(g).slice(0, 4).map(({ pr, n }) => (
<div key={"av" + pr.id} style={{ background: "#10241a", border: "2px solid #25D366", color: "#e6ffe9", borderRadius: "10px", padding: "12px 16px", marginBottom: "12px", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
<span style={{ fontSize: "14px", lineHeight: 1.5 }}>🔔 <strong>{getProductName(pr)}</strong> ya volvió a stock y hay <strong>{n}</strong> cliente{n === 1 ? "" : "s"} esperando el aviso.</span>
<button onClick={() => { setAdminTab("clientes"); setAdminSub(x => ({ ...x, clientes: "stock" })); }} style={{ background: "#25D366", color: "#0b0b0b", border: "none", borderRadius: "6px", padding: "7px 14px", cursor: "pointer", fontWeight: 800 }}>Avisarles</button>
</div>
)); })()}
{avisosVivos.map(a => (
<div key={a.id} style={{ background: "#d4af37", color: "#0b0b0b", fontWeight: 800, borderRadius: "10px", padding: "14px 18px", marginBottom: "12px", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center" }}>
<span>{a.texto}</span>
<button onClick={() => setAvisosVivos(l => l.filter(x => x.id !== a.id))} style={{ background: "#0b0b0b", color: "#d4af37", border: "none", borderRadius: "6px", padding: "6px 12px", cursor: "pointer", fontWeight: 700 }}>Cerrar</button>
</div>
))}
{pedidos.filter(p => !p.stockAvisoOk && Array.isArray(p.stockMovs) && p.stockMovs.some(m => Number(m.despues) <= 3)).slice(0, 6).map(p => (
<div key={"sa" + p.id} style={{ background: "#2a1510", border: "2px solid #ff9a7a", color: "#ffe9e2", borderRadius: "10px", padding: "12px 16px", marginBottom: "12px", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
<div style={{ lineHeight: 1.5, fontSize: "14px" }}>
{p.stockMovs.filter(m => Number(m.despues) <= 3).map((m, i) => Number(m.despues) === 0
? <div key={i}>📦 <strong>{m.nombre}</strong>: se vendió la última unidad y pasó a <strong>POR PEDIDO</strong>{p.nombre ? <span style={{ color: "#bdbdbd" }}> (compra de {p.nombre})</span> : null}</div>
: <div key={i}>⚠️ <strong>{m.nombre}</strong>: quedan solo <strong>{m.despues}</strong> unidad{Number(m.despues) === 1 ? "" : "es"}</div>)}
</div>
<button onClick={async () => { try { await updateDoc(doc(db, "pedidos", p.id), { stockAvisoOk: true }); } catch (e) { alert("No se pudo marcar como visto. Probá de nuevo."); } }} style={{ background: "#ff9a7a", color: "#0b0b0b", border: "none", borderRadius: "6px", padding: "7px 14px", cursor: "pointer", fontWeight: 800 }}>Entendido</button>
</div>
))}
<div style={{ display: "flex", gap: "6px", overflowX: "auto", borderBottom: "1px solid #2b2b2b", marginBottom: "20px", paddingBottom: "0", position: "sticky", top: 0, background: "#0f0f0f", zIndex: 20 }}>
{ADMIN_TABS.map(([key, label]) => { const n = adminBadge(key); const on = adminTab === key; return (
<button key={key} onClick={() => setAdminTab(key)} style={{ background: "transparent", color: on ? "#d4af37" : "#bdbdbd", border: "none", borderBottom: on ? "3px solid #d4af37" : "3px solid transparent", padding: "12px 16px", fontSize: "14px", fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>{label}{n > 0 ? <span style={{ marginLeft: "7px", background: "#d4af37", color: "#0b0b0b", borderRadius: "10px", padding: "1px 7px", fontSize: "11px" }}>{n}</span> : null}</button>
); })}
</div>
{adminTab === "productos" && (
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "20px" }}>
<button onClick={() => setAdminSub(s => ({ ...s, productos: "cargar" }))} style={{ background: adminSub.productos === "cargar" ? "#d4af37" : "#1a1a1a", color: adminSub.productos === "cargar" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.productos === "cargar" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>➕ Cargar / editar</button>
<button onClick={() => setAdminSub(s => ({ ...s, productos: "lista" }))} style={{ background: adminSub.productos === "lista" ? "#d4af37" : "#1a1a1a", color: adminSub.productos === "lista" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.productos === "lista" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>📋 Lista de productos</button>
<button onClick={() => setAdminSub(s => ({ ...s, productos: "orden" }))} style={{ background: adminSub.productos === "orden" ? "#d4af37" : "#1a1a1a", color: adminSub.productos === "orden" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.productos === "orden" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🔀 Orden del catálogo</button>
<button onClick={() => setAdminSub(s => ({ ...s, productos: "masiva" }))} style={{ background: adminSub.productos === "masiva" ? "#d4af37" : "#1a1a1a", color: adminSub.productos === "masiva" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.productos === "masiva" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>📦 Carga masiva</button>
<button onClick={() => setAdminSub(s => ({ ...s, productos: "ajuste" }))} style={{ background: adminSub.productos === "ajuste" ? "#d4af37" : "#1a1a1a", color: adminSub.productos === "ajuste" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.productos === "ajuste" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>💲 Ajuste de precios</button>
</div>
)}
{adminTab === "marketing" && (
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "20px" }}>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "banner" }))} style={{ background: adminSub.marketing === "banner" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "banner" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "banner" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>📣 Banner</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "cyber" }))} style={{ background: adminSub.marketing === "cyber" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "cyber" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "cyber" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🔥 Ofertas Black Friday</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "cupones" }))} style={{ background: adminSub.marketing === "cupones" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "cupones" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "cupones" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🏷️ Cupones</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "descuentos" }))} style={{ background: adminSub.marketing === "descuentos" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "descuentos" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "descuentos" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🎁 Descuentos y combos</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "contactos" }))} style={{ background: adminSub.marketing === "contactos" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "contactos" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "contactos" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>📧 Newsletter y contactos</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "puntos" }))} style={{ background: adminSub.marketing === "puntos" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "puntos" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "puntos" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>⭐ Puntos</button>
<button onClick={() => setAdminSub(s => ({ ...s, marketing: "carritos" }))} style={{ background: adminSub.marketing === "carritos" ? "#d4af37" : "#1a1a1a", color: adminSub.marketing === "carritos" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.marketing === "carritos" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🛒 Carritos abandonados</button>
</div>
)}
{adminTab === "clientes" && (
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "20px" }}>
<button onClick={() => setAdminSub(s => ({ ...s, clientes: "resenas" }))} style={{ background: adminSub.clientes === "resenas" ? "#d4af37" : "#1a1a1a", color: adminSub.clientes === "resenas" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.clientes === "resenas" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>📝 Reseñas</button>
<button onClick={() => setAdminSub(s => ({ ...s, clientes: "stock" }))} style={{ background: adminSub.clientes === "stock" ? "#d4af37" : "#1a1a1a", color: adminSub.clientes === "stock" ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (adminSub.clientes === "stock" ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>🔔 Avisos de stock</button>
</div>
)}
{adminTab === "inicio" && (
<>
{(() => {
const lista = adminProductsList;
const uni = (p) => (p.unidades === null || p.unidades === undefined || p.unidades === "" || !isFinite(Number(p.unidades))) ? null : Number(p.unidades);
const nSinGest = pedidos.filter(pedidoSinGestionar).length;
const nConsultas = pedidos.filter(consultaPendiente).length;
const nResenas = resenas.filter(r => r.estado === "pendiente").length;
const nAvisos = avisosStock.filter(a => a.estado !== "contactado").length;
const nSinEnvio = pedidos.filter(pedidoSinAvisoEnvio).length;
const nParaResena = pedidos.filter(pedidoParaResena).length;
const nAgotados = lista.filter(p => getProductDisp(p) === "agotado").length;
const nPedido = lista.filter(p => getProductDisp(p) === "pedido").length;
const nStock = lista.filter(p => getProductDisp(p) === "stock").length;
const nBajo = lista.filter(p => { const u = uni(p); return u !== null && u > 0 && u <= 3; }).length;
const nBorr = lista.filter(p => !(Number(getProductPrice(p)) > 0)).length;
const nSinFoto = lista.filter(p => { const im = getProductImage(p); return !im || im === PLACEHOLDER_IMAGE_URL; }).length;
const nSinDesc = lista.filter(p => !esGiftCard(p) && !String(p.descripcion || "").trim()).length;
const nSinNotas = lista.filter(p => isPerfume(p) && !esGiftCard(p) && !String(p.notas || "").trim() && !p.notasSalida && !p.notasCorazon && !p.notasFondo).length;
const nIncompletas = lista.filter(p => { const im = getProductImage(p); if (!im || im === PLACEHOLDER_IMAGE_URL) return true; if (!(Number(getProductPrice(p)) > 0)) return true; if (esGiftCard(p)) return false; if (!String(p.descripcion || "").trim()) return true; return isPerfume(p) && ((!String(p.notas || "").trim() && !p.notasSalida && !p.notasCorazon && !p.notasFondo) || !String(p.marca || "").trim() || !p.genero); }).length;
const stockOn = !!(bannerConfig && Number(bannerConfig.stockAutoDesde));
const irLista = (f) => { setAdminLF(f); setAdminLimit(50); setAdminTab("productos"); setAdminSub(x => ({ ...x, productos: "lista" })); };
const tile = (n, label, color, onClick, ok) => (
<button type="button" onClick={onClick} style={{ flex: "1 1 170px", textAlign: "left", background: "#141414", border: "1px solid " + (n > 0 && !ok ? color : "#2b2b2b"), borderRadius: "12px", padding: "14px 16px", cursor: "pointer", color: "#e8ddc0" }}>
<div style={{ fontSize: "26px", fontWeight: 800, color: n > 0 && !ok ? color : (ok ? "#9ddb9d" : "#9a9a9a"), lineHeight: 1.1 }}>{n}</div>
<div style={{ fontSize: "12.5px", marginTop: "4px", color: "#bdbdbd" }}>{label}</div>
</button>
);
return (
<div style={{ marginBottom: "28px" }}>
<h2 style={{ color: "#d4af37", margin: "0 0 4px", fontFamily: "'Playfair Display', serif" }}>📌 Qué atender hoy</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", margin: "0 0 12px" }}>Tocá cada recuadro para ir directo a resolverlo.</p>
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "10px" }}>
{tile(nSinGest, "Pedidos pagados sin gestionar", "#d4af37", () => { setAdminTab("pedidos"); setPedidosFilterMedio("sin_gestionar"); })}
{tile(nConsultas, "Consultas de WhatsApp pendientes", "#25D366", () => { setAdminTab("pedidos"); setPedidosFilterMedio("consulta_pendiente"); })}
{tile(nResenas, "Reseñas por aprobar", "#d4af37", () => { setAdminTab("clientes"); setAdminSub(x => ({ ...x, clientes: "resenas" })); })}
{tile(nAvisos, "Clientes esperando aviso de stock", "#d4af37", () => { setAdminTab("clientes"); setAdminSub(x => ({ ...x, clientes: "stock" })); })}
{tile(nSinEnvio, "Pedidos pagados sin avisar el envío", "#d4af37", () => { setAdminTab("pedidos"); setPedidosFilterMedio("sin_envio"); })}
{tile(nParaResena, "Clientes a quienes pedir reseña", "#25D366", () => { setAdminTab("pedidos"); setPedidosFilterMedio("pedir_resena"); })}
</div>
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "10px" }}>
{tile(nStock, "Productos en stock", "#9ddb9d", () => irLista("stock"), true)}
{tile(nPedido, "Productos por pedido", "#f5d36b", () => irLista("pedido"), true)}
{tile(nAgotados, "Productos agotados", "#ff9a7a", () => irLista("agotado"))}
{tile(nBajo, "Stock bajo (1 a 3 unidades)", "#ff9a7a", () => irLista("bajo"))}
</div>
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
{tile(nBorr, "Productos por lanzar (falta ponerles precio)", "#d4af37", () => irLista("borradores"))}
{tile(nIncompletas, "Fichas incompletas (" + nSinFoto + " sin foto · " + nSinDesc + " sin descripción · " + nSinNotas + " sin notas)", "#ff9a7a", () => irLista("incompletos"))}
<button type="button" onClick={() => irLista("disponibles")} style={{ flex: "1 1 170px", textAlign: "left", background: stockOn ? "#10261a" : "#2a2210", border: "1px solid " + (stockOn ? "#4caf50" : "#d4af37"), borderRadius: "12px", padding: "14px 16px", cursor: "pointer", color: "#e8ddc0" }}>
<div style={{ fontSize: "16px", fontWeight: 800, color: stockOn ? "#9ddb9d" : "#f5d36b" }}>📦 Stock automático: {stockOn ? "activo" : "apagado"}</div>
<div style={{ fontSize: "12.5px", marginTop: "4px", color: "#bdbdbd" }}>{stockOn ? "Cada venta descuenta unidades y pasa a por pedido al llegar a 0." : "Tocá para activarlo y cargar las unidades."}</div>
</button>
</div>
</div>
);
})()}
{(() => {
const consultasPend = pedidos.filter(consultaPendiente);
if (consultasPend.length === 0) return null;
return (
<div style={{ background: "#10241a", border: "1px solid #25D366", borderRadius: "10px", padding: "14px 18px", marginBottom: "16px", display: "flex", gap: "14px", alignItems: "center", flexWrap: "wrap" }}>
<div style={{ flex: 1, minWidth: "220px", color: "#fff" }}>
<strong style={{ color: "#25D366" }}>💬 {consultasPend.length} consulta{consultasPend.length > 1 ? "s" : ""} por WhatsApp pendiente{consultasPend.length > 1 ? "s" : ""}</strong>
<div style={{ fontSize: "13px", color: "#bdbdbd" }}>Última: {consultasPend[0].nombre || "Sin nombre"} · {formatPrice(consultasPend[0].total)}. Marcala como Vendido o No concretó cuando se resuelva.</div>
</div>
<button onClick={() => { setAdminTab("pedidos"); setPedidosFilterMedio("consulta_pendiente"); const el = document.getElementById("pedidos-recientes"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }} style={{ ...S.btn, padding: "10px 16px" }}>Ver consultas</button>
</div>
);
})()}
{(() => {
const sinGestionar = pedidos.filter(pedidoSinGestionar);
if (sinGestionar.length === 0) return null;
return (
<div style={{ background: "#2a2210", border: "1px solid #d4af37", borderRadius: "10px", padding: "14px 18px", marginBottom: "24px", display: "flex", gap: "14px", alignItems: "center", flexWrap: "wrap" }}>
<div style={{ flex: 1, minWidth: "220px", color: "#fff" }}>
<strong style={{ color: "#d4af37" }}>🔔 {sinGestionar.length} pedido{sinGestionar.length > 1 ? "s" : ""} pagado{sinGestionar.length > 1 ? "s" : ""} sin gestionar</strong>
<div style={{ fontSize: "13px", color: "#bdbdbd" }}>Última compra: {sinGestionar[0].nombre || "Sin nombre"} · {formatPrice(sinGestionar[0].total)}</div>
</div>
<button onClick={() => { setAdminTab("pedidos"); setPedidosFilterMedio("sin_gestionar"); const el = document.getElementById("pedidos-recientes"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }} style={{ ...S.btn, padding: "10px 16px" }}>Ver pedidos</button>
<button onClick={marcarTodosGestionados} style={{ ...S.btnOutline, padding: "10px 16px" }}>Marcar todos como gestionados</button>
</div>
);
})()}
{!pedidos.some(consultaPendiente) && !pedidos.some(pedidoSinGestionar) && (
<div style={{ ...S.adminCard, marginBottom: "24px", color: "#9ddb9d", fontWeight: 700 }}>✅ Estás al día: no hay consultas ni pedidos pendientes.</div>
)}
<div style={{ marginTop: "40px" }}>
<h2 style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>📊 Dashboard de ventas</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "14px" }}>Calculado sobre los ultimos 500 pedidos registrados (Mercado Pago aprobados + enviados por WhatsApp).</p>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "20px" }}>
{DASHBOARD_RANGES.map(r => (
<button key={r.key} onClick={() => setDashboardRange(r.key)} style={{ background: dashboardRange === r.key ? "#d4af37" : "transparent", color: dashboardRange === r.key ? "#0f0f0f" : "#d4af37", border: "1px solid #d4af37", borderRadius: "20px", padding: "6px 16px", fontSize: "13px", fontWeight: "700", cursor: "pointer" }}>{r.label}</button>
))}
</div>
{!ventasStats ? (
<p style={{ color: "#9a9a9a" }}>Todavia no hay pedidos registrados para mostrar estadisticas.</p>
) : (
<>
<div style={{ display: "flex", gap: "16px", flexWrap: "wrap", marginBottom: "20px" }}>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Facturado</div>
<div style={{ color: "#d4af37", fontSize: "22px", fontWeight: "700" }}>{formatPrice(ventasStats.totalFacturado)}</div>
{ventasStats.comparativa && ventasStats.comparativa.tieneDatosPrevios && (
<div style={{ fontSize: "12px", fontWeight: "700", color: ventasStats.comparativa.totalFacturado >= 0 ? "#9ddb9d" : "#e07a7a", marginTop: "4px" }}>{ventasStats.comparativa.totalFacturado >= 0 ? "▲" : "▼"} {Math.abs(Math.round(ventasStats.comparativa.totalFacturado))}% vs. periodo anterior</div>
)}
</div>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Pedidos</div>
<div style={{ color: "#d4af37", fontSize: "22px", fontWeight: "700" }}>{ventasStats.cantidadPedidos}</div>
{ventasStats.comparativa && ventasStats.comparativa.tieneDatosPrevios && (
<div style={{ fontSize: "12px", fontWeight: "700", color: ventasStats.comparativa.cantidadPedidos >= 0 ? "#9ddb9d" : "#e07a7a", marginTop: "4px" }}>{ventasStats.comparativa.cantidadPedidos >= 0 ? "▲" : "▼"} {Math.abs(Math.round(ventasStats.comparativa.cantidadPedidos))}% vs. periodo anterior</div>
)}
</div>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Ticket promedio</div>
<div style={{ color: "#d4af37", fontSize: "22px", fontWeight: "700" }}>{formatPrice(ventasStats.ticketPromedio)}</div>
{ventasStats.comparativa && ventasStats.comparativa.tieneDatosPrevios && (
<div style={{ fontSize: "12px", fontWeight: "700", color: ventasStats.comparativa.ticketPromedio >= 0 ? "#9ddb9d" : "#e07a7a", marginTop: "4px" }}>{ventasStats.comparativa.ticketPromedio >= 0 ? "▲" : "▼"} {Math.abs(Math.round(ventasStats.comparativa.ticketPromedio))}% vs. periodo anterior</div>
)}
</div>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Via Mercado Pago</div>
<div style={{ color: "#9ddb9d", fontSize: "22px", fontWeight: "700" }}>{ventasStats.totalFacturado > 0 ? Math.round((ventasStats.porOrigen.mercadopago / ventasStats.totalFacturado) * 100) : 0}%</div>
</div>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Via WhatsApp</div>
<div style={{ color: "#e0b84a", fontSize: "22px", fontWeight: "700" }}>{ventasStats.totalFacturado > 0 ? Math.round((ventasStats.porOrigen.whatsapp / ventasStats.totalFacturado) * 100) : 0}%</div>
</div>
</div>
{dashboardRange === "all" && <p style={{ color: "#7a7a7a", fontSize: "12px", marginTop: "-12px", marginBottom: "20px" }}>"Todo" no tiene un periodo anterior con el que compararse, por eso no muestra variacion %.</p>}

<div style={{ ...S.adminCard, marginBottom: "20px" }}>
<div style={{ color: "#bdbdbd", fontSize: "13px", marginBottom: "14px" }}>Ventas por dia {dashboardRange === "all" ? "(ultimos 30 dias)" : `(${DASHBOARD_RANGES.find(r => r.key === dashboardRange).label.toLowerCase()})`}</div>
<div style={{ overflowX: "auto" }}>
<div style={{ display: "flex", alignItems: "flex-end", gap: "6px", height: "120px", minWidth: "380px", borderBottom: "1px solid #2b2b2b", paddingBottom: "4px" }}>
{(() => {
const max = Math.max(...ventasStats.ventasPorDia.map(d => d.total), 1);
return ventasStats.ventasPorDia.map((d, i) => (
<div key={i} onMouseEnter={() => setHoverVentaDia(i)} onMouseLeave={() => setHoverVentaDia(h => h === i ? null : h)} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", position: "relative", cursor: "default" }}>
{hoverVentaDia === i && (
<div style={{ position: "absolute", bottom: "100%", marginBottom: "6px", background: "#0f0f0f", border: "1px solid #d4af37", borderRadius: "6px", padding: "4px 8px", fontSize: "11px", color: "#fff", whiteSpace: "nowrap", zIndex: 5 }}>
{d.fecha.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })} · {formatPrice(d.total)}
</div>
)}
<div style={{ width: "100%", maxWidth: "22px", height: `${Math.max((d.total / max) * 100, d.total > 0 ? 3 : 0)}%`, background: d.total > 0 ? "linear-gradient(180deg, #e0c158, #d4af37)" : "transparent", borderRadius: "4px 4px 0 0" }} />
</div>
));
})()}
</div>
<div style={{ display: "flex", gap: "6px", minWidth: "380px", marginTop: "4px" }}>
{ventasStats.ventasPorDia.map((d, i) => (
<div key={i} style={{ flex: 1, textAlign: "center", fontSize: "10px", color: "#898781" }}>{String(d.fecha.getDate()).padStart(2, "0")}</div>
))}
</div>
</div>
</div>

<div style={S.adminCard}>
<div style={{ color: "#bdbdbd", fontSize: "13px", marginBottom: "14px" }}>Productos mas vendidos (por unidades)</div>
{ventasStats.topProductos.length === 0 ? (
<p style={{ color: "#9a9a9a", margin: 0 }}>Sin datos todavia.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
{(() => {
const maxCantidad = Math.max(...ventasStats.topProductos.map(p => p.cantidad), 1);
return ventasStats.topProductos.map((p, i) => (
<div key={i} style={{ display: "flex", alignItems: "center", gap: "10px" }}>
<div style={{ width: "140px", fontSize: "13px", color: "#fff", flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.nombre}</div>
<div style={{ flex: 1, background: "#0f0f0f", borderRadius: "4px", height: "18px", overflow: "hidden" }}>
<div style={{ width: `${(p.cantidad / maxCantidad) * 100}%`, height: "100%", background: "linear-gradient(90deg, #d4af37, #e0c158)", borderRadius: "4px" }} />
</div>
<div style={{ width: "60px", textAlign: "right", fontSize: "13px", color: "#d4af37", fontWeight: "700", flexShrink: 0 }}>{p.cantidad} u.</div>
</div>
));
})()}
</div>
)}
</div>

<div style={{ ...S.adminCard, marginTop: "20px" }}>
<div style={{ color: "#bdbdbd", fontSize: "13px", marginBottom: "14px" }}>Tendencia mensual (ultimos 6 meses)</div>
<div style={{ display: "flex", alignItems: "flex-end", gap: "10px", height: "110px", borderBottom: "1px solid #2b2b2b", paddingBottom: "4px" }}>
{(() => {
const max = Math.max(...ventasStats.ventasPorMes.map(m => m.total), 1);
return ventasStats.ventasPorMes.map((m, i) => (
<div key={i} onMouseEnter={() => setHoverVentaMes(i)} onMouseLeave={() => setHoverVentaMes(h => h === i ? null : h)} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", position: "relative", cursor: "default" }}>
{hoverVentaMes === i && (
<div style={{ position: "absolute", bottom: "100%", marginBottom: "6px", background: "#0f0f0f", border: "1px solid #d4af37", borderRadius: "6px", padding: "4px 8px", fontSize: "11px", color: "#fff", whiteSpace: "nowrap", zIndex: 5 }}>
{formatPrice(m.total)}
</div>
)}
<div style={{ width: "100%", maxWidth: "40px", height: `${Math.max((m.total / max) * 100, m.total > 0 ? 3 : 0)}%`, background: m.total > 0 ? "linear-gradient(180deg, #e0c158, #d4af37)" : "transparent", borderRadius: "4px 4px 0 0" }} />
</div>
));
})()}
</div>
<div style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
{ventasStats.ventasPorMes.map((m, i) => (
<div key={i} style={{ flex: 1, textAlign: "center", fontSize: "10px", color: "#898781", textTransform: "capitalize" }}>{m.mes.toLocaleDateString("es-AR", { month: "short" })}</div>
))}
</div>
</div>
</>
)}
</div>
</>
)}
{adminTab === "pedidos" && (
<>
<div style={{ marginTop: "40px" }}>
<h2 id="pedidos-recientes" style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>📋 Pedidos recientes</h2>
<p style={{ color: "#25D366", fontSize: "13px", marginTop: 0, marginBottom: "8px" }}>💬 Cuando un cliente consulta por WhatsApp (desde el carrito o un producto) deja su nombre y queda anotado acá como "Pendiente". Marcalo como "Vendido" o "No concretó": solo las vendidas suman a las estadísticas de ventas.</p>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Se registran los pedidos pagados y confirmados con Nave o Mercado Pago, y los que se mandaron por WhatsApp para pagar con transferencia o efectivo (estos ultimos quedan como "enviado": todavia no confirman que el pago se haya recibido de verdad, eso lo coordinas vos por WhatsApp).</p>
{pedidos.length > 0 && (
<div style={{ display: "flex", gap: "16px", flexWrap: "wrap", marginBottom: "16px" }}>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Pedidos (ultimos 500)</div>
<div style={{ color: "#d4af37", fontSize: "22px", fontWeight: "700" }}>{pedidos.length}</div>
</div>
<div style={{ ...S.adminCard, flex: "1 1 160px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>Total vendido (ultimos 500)</div>
<div style={{ color: "#d4af37", fontSize: "22px", fontWeight: "700" }}>{formatPrice(pedidosVenta.reduce((a, p) => a + (Number(p.total) || 0), 0))}</div>
</div>
</div>
)}
{pedidos.length > 0 && (
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "14px" }}>
{PEDIDOS_FILTROS.map(([key, label]) => { const n = contarFiltroPedidos(key); const on = pedidosFilterMedio === key; return (
<button key={key} onClick={() => setPedidosFilterMedio(key)} style={{ background: on ? "#d4af37" : "#1a1a1a", color: on ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (on ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "7px 14px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>{label}{key !== "todos" && n > 0 ? <span style={{ marginLeft: "8px", background: on ? "#0b0b0b" : "#d4af37", color: on ? "#d4af37" : "#0b0b0b", borderRadius: "10px", padding: "1px 7px", fontSize: "11px" }}>{n}</span> : null}</button>
); })}
</div>
)}
{pedidos.length > 0 && (
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "16px", alignItems: "center" }}>
<input type="text" value={pedidosSearch} onChange={e => setPedidosSearch(e.target.value)} placeholder="Buscar por nombre de cliente..." style={{ ...S.input, flex: "1 1 220px" }} />
<button onClick={handleExportPedidosCSV} style={{ ...S.btnOutline, padding: "10px 16px", whiteSpace: "nowrap" }}>⬇️ Exportar a Excel/CSV</button>
</div>
)}
{pedidos.length === 0 ? (
<p style={{ color: "#9a9a9a" }}>Todavia no hay pedidos registrados.</p>
) : pedidosFiltrados.length === 0 ? (
<p style={{ color: "#9a9a9a" }}>Ningun pedido coincide con la busqueda/filtro.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
{pedidosFiltrados.map(p => {
const esConsulta = p.origen === "consulta_whatsapp";
const nuevo = pedidoSinGestionar(p) || consultaPendiente(p);
const abierto = p.id in pedidoAbierto ? pedidoAbierto[p.id] : nuevo;
const wa = waLinkCliente(p);
const items = p.items || [];
const subtotalItems = items.reduce((a, it) => a + (Number(it.precio) || 0) * (Number(it.qty) || 0), 0);
const fecha = p.createdAt && p.createdAt.toDate ? p.createdAt.toDate().toLocaleString("es-AR") : "";
const fila = (label, valor) => valor ? (<div style={{ display: "flex", gap: "8px", fontSize: "13.5px", marginBottom: "4px", flexWrap: "wrap" }}><span style={{ color: "#9a9a9a", minWidth: "92px" }}>{label}</span><span style={{ color: "#fff", flex: 1, wordBreak: "break-word" }}>{valor}</span></div>) : null;
return (
<div key={p.id} style={{ ...S.adminCard, padding: "14px 18px", border: nuevo ? (esConsulta ? "1px solid #25D366" : "1px solid #d4af37") : S.adminCard.border }}>
<div onClick={() => togglePedidoAbierto(p.id, nuevo)} style={{ display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap", cursor: "pointer" }}>
<div style={{ flex: 1, minWidth: "180px" }}>
<strong>{nuevo && <span style={{ background: "#d4af37", color: "#0b0b0b", fontSize: "11px", fontWeight: 800, borderRadius: "10px", padding: "2px 8px", marginRight: "8px" }}>NUEVO</span>}{p.nombre || "Sin nombre"}</strong>
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>{items.length} producto(s) · {fecha}{esConsulta ? (p.tipoConsulta === "producto" ? " · consultó un producto" : p.tipoConsulta === "general" ? " · consulta general (Black Friday)" : " · consultó su carrito") : ""}</div>
</div>
<span style={{ fontSize: "12px", fontWeight: "700", color: p.estado === "pagado" || p.estado === "vendido" ? "#9ddb9d" : (p.estado === "no_concreto" ? "#ff9a9a" : "#e0b84a"), background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "20px", padding: "4px 10px" }}>{p.estado === "pagado" ? "✅ Pagado" : p.estado === "vendido" ? "✅ Vendido" : p.estado === "no_concreto" ? "✖ No concretó" : p.estado === "pendiente" ? "⏳ Pendiente" : "📨 Enviado"}</span>
<span style={{ fontSize: "12px", fontWeight: "700", color: p.origen === "mercadopago" || p.origen === "nave" ? "#9ddb9d" : (esConsulta ? "#25D366" : "#e0b84a"), background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "20px", padding: "4px 10px" }}>{getPedidoMedioLabel(p)}</span>
<strong style={{ color: "#d4af37" }}>{formatPrice(p.total)}</strong>
<span style={{ color: "#9a9a9a", fontSize: "13px" }}>{abierto ? "▲" : "▼ Ver detalle"}</span>
</div>
{abierto && (
<div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid #2b2b2b", display: "flex", gap: "24px", flexWrap: "wrap" }}>
<div style={{ flex: "1 1 260px" }}>
<div style={{ color: "#d4af37", fontWeight: 700, fontSize: "13px", marginBottom: "8px" }}>👤 DATOS DEL CLIENTE</div>
{fila("Nombre", p.nombre)}
{fila("Teléfono", p.telefono)}
{fila("Dirección", p.direccion)}
{fila("Referencia", p.referencia)}
{fila("Pedido N°", p.orderId || p.id)}
{wa && <a href={wa} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: "8px", background: "#25D366", color: "#fff", padding: "9px 14px", borderRadius: "6px", textDecoration: "none", fontSize: "13px", fontWeight: 700 }}>💬 Escribirle por WhatsApp</a>}
{!esConsulta && p.estado !== "no_concreto" && waLinkResena(p) && <div style={{ marginTop: "8px" }}><a href={waLinkResena(p)} target="_blank" rel="noreferrer" onClick={() => { updateDoc(doc(db, "pedidos", p.id), { resenaPedida: serverTimestamp() }).catch(e => console.error("RESENA_PEDIDA_ERROR", e)); }} style={{ display: "inline-block", background: "transparent", color: "#d4af37", border: "1px solid #d4af37", padding: "8px 14px", borderRadius: "6px", textDecoration: "none", fontSize: "13px", fontWeight: 700 }}>⭐ Pedirle una reseña por WhatsApp</a>{p.resenaPedida && <span style={{ color: "#9ddb9d", fontSize: "12px", marginLeft: "10px" }}>Ya se le pidió</span>}</div>}
{esVentaConfirmada(p) && (
<div style={{ marginTop: "8px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
{waLinkEnvio(p) && <button onClick={() => handleAvisarEnvio(p)} style={{ background: "transparent", color: "#d4af37", border: "1px solid #d4af37", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontSize: "13px", fontWeight: 700 }}>{p.envioAvisado ? "🚚 Volver a avisar el envío" : "🚚 Avisar que salió el envío"}</button>}
{!p.entregadoAt && <button onClick={() => handleMarcarEntregado(p)} style={{ background: "transparent", color: "#e8ddc0", border: "1px solid #3a3a3a", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontSize: "13px", fontWeight: 700 }}>📦 Marcar entregado</button>}
</div>
)}
{p.envioAvisado && <div style={{ color: "#9ddb9d", fontSize: "12.5px", marginTop: "6px" }}>🚚 Envío avisado{p.envioAvisado.toDate ? " el " + p.envioAvisado.toDate().toLocaleDateString("es-AR") : ""}{p.seguimiento ? " · seguimiento: " + p.seguimiento : ""}</div>}
{p.entregadoAt && <div style={{ color: "#9ddb9d", fontSize: "12.5px", marginTop: "4px" }}>📦 Entregado{p.entregadoAt.toDate ? " el " + p.entregadoAt.toDate().toLocaleDateString("es-AR") : ""}</div>}
{!wa && p.telefono && <div style={{ color: "#bdbdbd", fontSize: "12px", marginTop: "6px" }}>Revisá el formato del teléfono para abrir WhatsApp.</div>}
{items.some(it => esGiftCard(it)) && (
<div style={{ marginTop: "10px", background: "#10241a", border: "1px solid #25D366", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", color: "#25D366", fontWeight: 700 }}>🎁 Este pedido incluye una Gift Card: enviarle la tarjeta al cliente.</div>
)}
{p.neceserRegalo && (
<div style={{ marginTop: "10px", background: "#2a2210", border: "1px solid #d4af37", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", color: "#d4af37", fontWeight: 700 }}>🎁 Incluir neceser de regalo (compra desde {formatPrice(NECESER_THRESHOLD)})</div>
)}
{((Number(p.total) || 0) + (Number(p.descuentoTransferencia) || 0)) >= ENVIO_GRATIS_PAIS && (
<div style={{ marginTop: "10px", background: "#10241a", border: "1px solid #7ea87a", borderRadius: "8px", padding: "10px 12px", fontSize: "13px", color: "#9ddb9d", fontWeight: 700 }}>🚚 Envío gratis a todo el país (compra desde {formatPrice(ENVIO_GRATIS_PAIS)})</div>
)}
{p.esRegalo && (
<div style={{ marginTop: "10px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "10px 12px", fontSize: "13px" }}>
<div style={{ color: "#d4af37", fontWeight: 700, marginBottom: "4px" }}>🎁 Es un regalo</div>
{p.giftMensaje && <div style={{ color: "#fff" }}>Mensaje: "{p.giftMensaje}"</div>}
{p.ocultarPrecioRegalo && <div style={{ color: "#e0b84a" }}>No mostrar el precio en el paquete</div>}
{p.envoltorio && <div style={{ color: "#fff" }}>Con envoltorio de regalo</div>}
</div>
)}
</div>
<div style={{ flex: "1 1 300px" }}>
<div style={{ color: "#d4af37", fontWeight: 700, fontSize: "13px", marginBottom: "8px" }}>🛍️ PEDIDO</div>
{items.map((it, i) => (
<div key={i} style={{ display: "flex", justifyContent: "space-between", gap: "12px", fontSize: "13.5px", padding: "5px 0", borderBottom: "1px dashed #2b2b2b" }}>
<span style={{ color: "#fff" }}>{it.qty} × {it.nombre}{it.disp && <span style={{ marginLeft: "8px", fontSize: "11px", fontWeight: 800, borderRadius: "10px", padding: "2px 8px", background: String(it.disp).startsWith("POR ENCARGO") ? "#3a2a10" : "#10241a", color: String(it.disp).startsWith("POR ENCARGO") ? "#f0b24a" : "#9ddb9d", border: "1px solid " + (String(it.disp).startsWith("POR ENCARGO") ? "#f0b24a" : "#7ea87a") }}>{it.disp}</span>}</span>
<span style={{ color: "#bdbdbd", whiteSpace: "nowrap" }}>{formatPrice((Number(it.precio) || 0) * (Number(it.qty) || 0))}</span>
</div>
))}
<div style={{ marginTop: "10px", fontSize: "13.5px" }}>
{subtotalItems > 0 && Math.round(subtotalItems) !== Math.round(Number(p.total) || 0) && (<div style={{ display: "flex", justifyContent: "space-between", color: "#bdbdbd" }}><span>Subtotal</span><span>{formatPrice(subtotalItems)}</span></div>)}
{p.cuponCodigo && (<div style={{ display: "flex", justifyContent: "space-between", color: "#bdbdbd" }}><span>Cupón</span><span>{p.cuponCodigo}</span></div>)}
{subtotalItems > 0 && Math.round(subtotalItems) > Math.round(Number(p.total) || 0) && (<div style={{ display: "flex", justifyContent: "space-between", color: "#9ddb9d" }}><span>Descuentos</span><span>-{formatPrice(subtotalItems - (Number(p.total) || 0))}</span></div>)}
<div style={{ display: "flex", justifyContent: "space-between", color: "#d4af37", fontWeight: 800, fontSize: "16px", marginTop: "6px" }}><span>Total</span><span>{formatPrice(p.total)}</span></div>
</div>
{esConsulta && (
<div style={{ marginTop: "14px" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px", marginBottom: "6px" }}>¿Cómo terminó esta consulta?</div>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
<button onClick={() => setPedidoEstado(p.id, "vendido")} style={{ ...(p.estado === "vendido" ? S.btn : S.btnOutline), flex: "1 1 120px", padding: "10px" }}>✅ Vendido</button>
<button onClick={() => setPedidoEstado(p.id, "no_concreto")} style={{ ...(p.estado === "no_concreto" ? S.btn : S.btnOutline), flex: "1 1 120px", padding: "10px" }}>✖ No concretó</button>
<button onClick={() => setPedidoEstado(p.id, "pendiente")} style={{ ...(p.estado === "pendiente" ? S.btn : S.btnOutline), flex: "1 1 120px", padding: "10px" }}>⏳ Pendiente</button>
</div>
</div>
)}
{p.estado === "pagado" && (
<button onClick={() => setPedidoGestionado(p.id, !p.gestionado)} style={{ ...(p.gestionado ? S.btnOutline : S.btn), marginTop: "14px", width: "100%", padding: "10px" }}>{p.gestionado ? "↩️ Volver a marcar como sin gestionar" : "✓ Marcar como gestionado (ya lo contacté)"}</button>
)}
</div>
</div>
)}
</div>
);
})}
</div>
)}
</div>
</>
)}
{adminTab === "productos" && adminSub.productos === "cargar" && (
<>
<div style={S.adminCard}>
<h3 style={{ marginTop: 0, marginBottom: "20px" }}>{editingId ? "Editar Producto" : "Agregar Nuevo Producto"}</h3>
<label style={S.label}>Nombre del Producto *</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Perfume Lattafa Khamrah" value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} />
<label style={S.label}>Precio (CLP) *</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" placeholder="Ej: 45000" value={form.precio} onChange={e => setForm(f => ({ ...f, precio: e.target.value }))} />
<label style={S.label}>Precio Original (opcional, para mostrar tachado con descuento)</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" placeholder="Ej: 60000" value={form.precioOriginal} onChange={e => setForm(f => ({ ...f, precioOriginal: e.target.value }))} />
<label style={S.label}>Decant 5ml (CLP, opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" placeholder="Ej: 8000" value={form.precioDecant5} onChange={e => setForm(f => ({ ...f, precioDecant5: e.target.value }))} />
<label style={S.label}>Decant 10ml (CLP, opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" placeholder="Ej: 14000" value={form.precioDecant10} onChange={e => setForm(f => ({ ...f, precioDecant10: e.target.value }))} />
<label style={S.label}>Marca</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Lattafa, Armaf, Dior..." value={form.marca} onChange={e => setForm(f => ({ ...f, marca: e.target.value }))} />
<label style={S.label}>Genero</label>
<select style={{ ...S.select, marginBottom: "16px" }} value={form.genero} onChange={e => setForm(f => ({ ...f, genero: e.target.value }))}>
<option value="">Sin especificar</option>
<option value="masculino">Masculino</option>
<option value="femenino">Femenino</option>
<option value="unisex">Unisex</option>
</select>
<label style={S.label}>Temporada ideal</label>
<select style={{ ...S.select, marginBottom: "16px" }} value={form.temporada} onChange={e => setForm(f => ({ ...f, temporada: e.target.value }))}>
<option value="">Sin especificar</option>
<option value="invierno">Invierno</option>
<option value="verano">Verano</option>
<option value="todo_anio">Todo el ano</option>
</select>
<label style={S.label}>Tipo</label>
<select style={{ ...S.select, marginBottom: "16px" }} value={form.tipoPerfume} onChange={e => setForm(f => ({ ...f, tipoPerfume: e.target.value }))}>
<option value="">Sin especificar</option>
<option value="arabe">Arabe</option>
<option value="disenador">Disenador</option>
</select>
<label style={S.label}>Duracion</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: 8-10 horas" value={form.duracion} onChange={e => setForm(f => ({ ...f, duracion: e.target.value }))} />
<label style={S.label}>Notas olfativas (resumen general)</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Vainilla, Ambar, Cuero" value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} />
<label style={S.label}>Piramide olfativa (opcional, se muestra en la ficha si la cargas)</label>
<input style={{ ...S.input, marginBottom: "10px" }} placeholder="Notas de salida - Ej: Bergamota, Mandarina" value={form.notasSalida} onChange={e => setForm(f => ({ ...f, notasSalida: e.target.value }))} />
<input style={{ ...S.input, marginBottom: "10px" }} placeholder="Notas de corazon - Ej: Jazmin, Canela" value={form.notasCorazon} onChange={e => setForm(f => ({ ...f, notasCorazon: e.target.value }))} />
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Notas de fondo - Ej: Ambar, Sandalo, Almizcle" value={form.notasFondo} onChange={e => setForm(f => ({ ...f, notasFondo: e.target.value }))} />
<label style={S.label}>Se parece a / Inspirado en (opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Creed Aventus" value={form.inspiradoEn} onChange={e => setForm(f => ({ ...f, inspiradoEn: e.target.value }))} />
<label style={S.label}>Porcentaje de similitud (opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" min="0" max="100" placeholder="Ej: 95" value={form.similitud} onChange={e => setForm(f => ({ ...f, similitud: e.target.value }))} /><label style={S.label}>Stock bajo real (opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} type="number" min="0" placeholder="Ej: 4 (dejar vacio si no aplica)" value={form.stockBajo} onChange={e => setForm(f => ({ ...f, stockBajo: e.target.value }))} />
<label style={S.label}>Etiquetas / Categorias especiales</label><div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "16px" }}>{TAG_OPTIONS.map(t => (<label key={t.key} style={{ display: "flex", alignItems: "center", gap: "6px", background: (form.etiquetas || []).includes(t.key) ? "#d4af37" : "#2b2b2b", color: (form.etiquetas || []).includes(t.key) ? "#000" : "#fff", padding: "6px 12px", borderRadius: "16px", fontSize: "13px", cursor: "pointer" }}><input type="checkbox" checked={(form.etiquetas || []).includes(t.key)} onChange={() => setForm(f => ({ ...f, etiquetas: (f.etiquetas || []).includes(t.key) ? f.etiquetas.filter(x => x !== t.key) : [...(f.etiquetas || []), t.key] }))} style={{ display: "none" }} />{t.label}</label>))}</div>
<label style={S.label}>Descripcion</label>
<textarea style={{ ...S.input, marginBottom: "16px", minHeight: "80px", resize: "vertical" }} placeholder="Descripcion del producto..." value={form.descripcion} onChange={e => setForm(f => ({ ...f, descripcion: e.target.value }))} />
<label style={S.label}>Disponibilidad *</label>
<select style={{ ...S.select, marginBottom: "16px" }} value={form.disponibilidad} onChange={e => setForm(f => ({ ...f, disponibilidad: e.target.value }))}>
<option value="stock">En Stock (disponible ahora)</option>
<option value="pedido">Por Pedido</option>
<option value="agotado">Agotado (sin stock)</option>
</select>
{form.disponibilidad === "pedido" && (
<>
<label style={S.label}>Dias Habiles de Entrega</label>
<select style={{ ...S.select, marginBottom: "16px" }} value={form.diasHabiles} onChange={e => setForm(f => ({ ...f, diasHabiles: e.target.value }))}>
<option value="3">3 dias habiles</option>
<option value="4">4 dias habiles</option>
<option value="5">5 dias habiles</option>
</select>
</>
)}
<label style={S.label}>Foto 1 (principal) *</label>
<input ref={fileInputRef} type="file" accept="image/*" onChange={e => handleImageUpload(e.target.files[0], "imageUrl")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "imageUrl" && <p style={{ color: "#d4af37" }}>Subiendo...</p>}
{form.imageUrl && (
<div style={{ marginBottom: "16px" }}>
<img src={form.imageUrl} alt="preview" style={{ width: "100%", maxHeight: "160px", objectFit: "contain", background: "#fff", borderRadius: "8px" }} />
</div>
)}
<label style={S.label}>Foto 2</label>
<input ref={foto2Ref} type="file" accept="image/*" onChange={e => handleImageUpload(e.target.files[0], "foto2")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "foto2" && <p style={{ color: "#d4af37" }}>Subiendo...</p>}
{form.foto2 && (
<div style={{ marginBottom: "16px" }}>
<img src={form.foto2} alt="preview" style={{ width: "100%", maxHeight: "160px", objectFit: "contain", background: "#fff", borderRadius: "8px" }} />
</div>
)}
<label style={S.label}>Foto 3</label>
<input ref={foto3Ref} type="file" accept="image/*" onChange={e => handleImageUpload(e.target.files[0], "foto3")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "foto3" && <p style={{ color: "#d4af37" }}>Subiendo...</p>}
{form.foto3 && (
<div style={{ marginBottom: "16px" }}>
<img src={form.foto3} alt="preview" style={{ width: "100%", maxHeight: "160px", objectFit: "contain", background: "#fff", borderRadius: "8px" }} />
</div>
)}
<label style={S.label}>Foto en la mano</label>
<input ref={fotoManoRef} type="file" accept="image/*" onChange={e => handleImageUpload(e.target.files[0], "fotoMano")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "fotoMano" && <p style={{ color: "#d4af37" }}>Subiendo...</p>}
{form.fotoMano && (
<div style={{ marginBottom: "16px" }}>
<img src={form.fotoMano} alt="preview" style={{ width: "100%", maxHeight: "160px", objectFit: "contain", background: "#fff", borderRadius: "8px" }} />
</div>
)}
<label style={S.label}>Foto con caja</label>
<input ref={fotoCajaRef} type="file" accept="image/*" onChange={e => handleImageUpload(e.target.files[0], "fotoCaja")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "fotoCaja" && <p style={{ color: "#d4af37" }}>Subiendo...</p>}
{form.fotoCaja && (
<div style={{ marginBottom: "16px" }}>
<img src={form.fotoCaja} alt="preview" style={{ width: "100%", maxHeight: "160px", objectFit: "contain", background: "#fff", borderRadius: "8px" }} />
</div>
)}
<label style={S.label}>Video (15 segundos aprox.)</label>
<input ref={videoRef} type="file" accept="video/*" onChange={e => handleImageUpload(e.target.files[0], "videoUrl")} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{uploadingField === "videoUrl" && <p style={{ color: "#d4af37" }}>Subiendo video...</p>}
{form.videoUrl && (
<div style={{ marginBottom: "16px" }}>
<video src={form.videoUrl} controls style={{ width: "100%", maxHeight: "200px", borderRadius: "8px", background: "#000" }} />
</div>
)}
{uploadMsg && !uploadingField && <p style={{ color: uploadMsg.includes("Error") ? "#ff4444" : "#d4af37" }}>{uploadMsg}</p>}
<button onClick={handleAddProduct} disabled={uploading} style={{ ...S.btn, width: "100%", padding: "12px", opacity: uploading ? 0.6 : 1 }}>{editingId ? "Guardar Cambios" : "Agregar Producto"}</button>
{editingId && (
<button onClick={handleCancelEdit} style={{ ...S.btn, width: "100%", padding: "10px", marginTop: "8px", background: "transparent", border: "1px solid #d4af37", color: "#d4af37" }}>Cancelar Edicion</button>
)}
</div>
</>
)}
{adminTab === "productos" && adminSub.productos === "lista" && (() => {
const normalizarTxt = (s) => (s || "").toString().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const q = normalizarTxt(adminProductSearch.trim());
const faltantesDe = (p) => {
const f = [];
const img = getProductImage(p);
if (!img || img === PLACEHOLDER_IMAGE_URL) f.push("Sin foto");
if (!(Number(getProductPrice(p)) > 0)) f.push("Sin precio");
if (p.__combo || esGiftCard(p)) return f;
if (!String(p.descripcion || "").trim()) f.push("Sin descripción");
if (isPerfume(p)) {
if (!String(p.notas || "").trim() && !p.notasSalida && !p.notasCorazon && !p.notasFondo) f.push("Sin notas");
if (!String(p.marca || "").trim()) f.push("Sin marca");
if (!p.genero) f.push("Sin género");
}
return f;
};
const unidadesDe = (p) => (p.unidades === null || p.unidades === undefined || p.unidades === "" || !isFinite(Number(p.unidades))) ? null : Number(p.unidades);
const catDe = (p) => p.__combo ? "combos" : esGiftCard(p) ? "giftcards" : isPerfume(p) ? "perfumes" : "otros";
const comboFilas = combos.map(c => { const ls = comboLineasDe(c, adminProductsList); const fotos = comboFotosDe(c, ls); return { id: "combo_" + c.id, __combo: c, __lineas: ls, nombre: "📦 " + (c.nombre || "Combo"), precio: Number(c.precioCombo) || 0, imageUrl: fotos[0] || "", disponibilidad: c.agotado ? "agotado" : "stock", marca: "Combo" }; });
const base = [...adminProductsList, ...comboFilas];
const esComboId = (id) => { const x = base.find(b => b.id === id); return !!(x && x.__combo); };
const cuenta = {
combos: comboFilas.length,
todos: base.length,
disponibles: base.filter(p => getProductDisp(p) !== "agotado").length,
stock: base.filter(p => getProductDisp(p) === "stock").length,
pedido: base.filter(p => getProductDisp(p) === "pedido").length,
agotado: base.filter(p => getProductDisp(p) === "agotado").length,
incompletos: base.filter(p => faltantesDe(p).length > 0).length,
bajo: base.filter(p => { const u = unidadesDe(p); return u !== null && u > 0 && u <= 3; }).length,
borradores: base.filter(p => !p.__combo && !(Number(getProductPrice(p)) > 0)).length,
};
const FILTROS = [["disponibles", "✅ En stock + Por pedido"], ["borradores", "📝 Por lanzar (sin precio)"], ["combos", "📦 Combos"], ["stock", "En stock"], ["pedido", "Por pedido"], ["agotado", "Agotados"], ["bajo", "📉 Stock bajo (1 a 3)"], ["incompletos", "⚠️ Fichas incompletas"], ["todos", "Todos"]];
const marcas = [...new Set(base.map(p => (p.marca || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
let lista = base.filter(p => {
const d = getProductDisp(p);
if (adminLF === "disponibles" && d === "agotado") return false;
if (adminLF === "stock" && d !== "stock") return false;
if (adminLF === "pedido" && d !== "pedido") return false;
if (adminLF === "agotado" && d !== "agotado") return false;
if (adminLF === "combos" && !p.__combo) return false;
if (adminLF === "borradores" && (p.__combo || Number(getProductPrice(p)) > 0)) return false;
if (adminLF === "incompletos" && faltantesDe(p).length === 0) return false;
if (adminLF === "bajo") { const u = unidadesDe(p); if (!(u !== null && u > 0 && u <= 3)) return false; }
if (adminCat !== "todas" && catDe(p) !== adminCat) return false;
if (adminMarca && (p.marca || "").trim() !== adminMarca) return false;
if (q && !normalizarTxt(getProductName(p) + " " + (p.marca || "")).includes(q)) return false;
return true;
});
if (adminSort === "nombre") lista = [...lista].sort((a, b) => getProductName(a).localeCompare(getProductName(b)));
else if (adminSort === "precio_asc") lista = [...lista].sort((a, b) => Number(getProductPrice(a)) - Number(getProductPrice(b)));
else if (adminSort === "precio_desc") lista = [...lista].sort((a, b) => Number(getProductPrice(b)) - Number(getProductPrice(a)));
else if (adminSort === "estado") { const ord = { stock: 0, pedido: 1, agotado: 2 }; lista = [...lista].sort((a, b) => (ord[getProductDisp(a)] ?? 3) - (ord[getProductDisp(b)] ?? 3)); }
const visibles = lista.slice(0, adminLimit);
const selIds = Object.keys(adminSel).filter(id => adminSel[id] && base.some(p => p.id === id));
const editIds = Object.keys(adminEdit).filter(id => base.some(p => p.id === id));
const valEdit = (p) => adminEdit[p.id] || null;
const setEd = (p, patch) => setAdminEdit(m => {
const cur = m[p.id] || { precio: String(getProductPrice(p) || ""), disp: getProductDisp(p), dias: String(p.diasHabiles || "3"), uni: unidadesDe(p) === null ? "" : String(unidadesDe(p)) };
const nuevo = { ...cur, ...patch };
if (patch.uni !== undefined && String(nuevo.uni).trim() !== "" && nuevo.disp !== "agotado") nuevo.disp = Number(nuevo.uni) > 0 ? "stock" : "pedido";
const uniOrig = unidadesDe(p) === null ? "" : String(unidadesDe(p));
const igual = Number(nuevo.precio) === Number(getProductPrice(p)) && nuevo.disp === getProductDisp(p) && String(nuevo.uni).trim() === uniOrig && (nuevo.disp !== "pedido" || String(nuevo.dias) === String(p.diasHabiles || "3"));
const out = { ...m };
if (igual) delete out[p.id]; else out[p.id] = nuevo;
return out;
});
const parchesDe = (id) => {
const p = base.find(x => x.id === id); const e = adminEdit[id];
if (!p || !e) return null;
const precio = Number(e.precio);
if (!(precio > 0)) return { error: getProductName(p) + ": el precio tiene que ser mayor a 0" };
if (p.__combo) return { id, nombre: getProductName(p), patch: { precioCombo: precio, agotado: e.disp === "agotado" } };
const uniTxt = String(e.uni === undefined ? "" : e.uni).trim();
if (uniTxt !== "" && !(Number(uniTxt) >= 0)) return { error: getProductName(p) + ": las unidades tienen que ser 0 o más" };
const eraBorrador = !(Number(getProductPrice(p)) > 0);
const extra = {};
if (eraBorrador) extra.lanzadoAt = Date.now();
else if (e.disp === "stock" && getProductDisp(p) !== "stock") extra.stockVolvioAt = Date.now();
return { id, nombre: getProductName(p), patch: { precio, borrador: false, disponibilidad: e.disp, diasHabiles: e.disp === "pedido" ? (String(e.dias || "").trim() || "3") : null, unidades: uniTxt === "" ? null : Math.floor(Number(uniTxt)), ...extra } };
};
const aplicarLote = async (items, okMsg) => {
setAdminBusy(true);
let ok = 0; const errores = [];
for (let i = 0; i < items.length; i += 10) {
await Promise.all(items.slice(i, i + 10).map(async it => {
try { await updateDoc(esComboId(it.id) ? doc(db, "combos", it.id.slice(6)) : doc(db, "productos", it.id), it.patch); ok++; }
catch (e) { console.error("ADMIN_LISTA_ERROR", it.id, e); errores.push(it.nombre); }
}));
}
setAdminBusy(false);
return { ok, errores };
};
const guardarEdiciones = async (ids) => {
const items = []; 
for (const id of ids) { const r = parchesDe(id); if (!r) continue; if (r.error) { alert(r.error); return; } items.push(r); }
if (items.length === 0) return;
const { ok, errores } = await aplicarLote(items);
setAdminEdit(m => { const out = { ...m }; items.forEach(it => { if (!errores.includes(it.nombre)) delete out[it.id]; }); return out; });
setAdminMsg(errores.length ? "⚠️ Se guardaron " + ok + " y fallaron: " + errores.join(", ") : "✅ Se guardaron " + ok + " cambio" + (ok === 1 ? "" : "s") + ". La tienda se actualiza sola en unos minutos.");
};
const cambiarEstadoSel = async (disp) => {
if (selIds.length === 0) return;
const etiqueta = disp === "stock" ? "EN STOCK" : disp === "pedido" ? "POR PEDIDO" : "AGOTADO";
let dias = null;
if (disp === "pedido") { dias = prompt("¿Cuántos días hábiles de demora? (ej: 3 o 5-7)", "3"); if (dias === null) return; dias = String(dias).trim() || "3"; }
if (!confirm("Vas a pasar " + selIds.length + " producto(s) a " + etiqueta + ". ¿Confirmás?")) return;
const items = selIds.map(id => ({ id, nombre: getProductName(base.find(p => p.id === id)), patch: esComboId(id) ? { agotado: disp === "agotado" } : { disponibilidad: disp, diasHabiles: disp === "pedido" ? dias : null, ...((disp === "stock" && getProductDisp(base.find(p => p.id === id)) !== "stock" && Number(getProductPrice(base.find(p => p.id === id))) > 0) ? { stockVolvioAt: Date.now() } : {}) } }));
const { ok, errores } = await aplicarLote(items);
setAdminSel({}); setAdminEdit(m => { const out = { ...m }; items.forEach(it => delete out[it.id]); return out; });
setAdminMsg(errores.length ? "⚠️ Se actualizaron " + ok + " y fallaron: " + errores.join(", ") : "✅ " + ok + " producto(s) pasaron a " + etiqueta.toLowerCase() + ".");
};
const cargarUnidadesSel = async () => {
if (selIds.length === 0) return;
const r = prompt("¿Cuántas unidades tiene cada uno de los " + selIds.length + " productos seleccionados? (0 = ninguna, queda por pedido)", "1");
if (r === null) return;
const n = Math.floor(Number(String(r).trim()));
if (!(n >= 0)) { alert("Escribí un número de 0 en adelante."); return; }
const idsP = selIds.filter(id => !esComboId(id));
if (idsP.length === 0) { alert("Los combos no llevan unidades: se arman con productos."); return; }
const items = idsP.map(id => { const p = base.find(x => x.id === id); const patch = { unidades: n }; if (getProductDisp(p) !== "agotado") { patch.disponibilidad = n > 0 ? "stock" : "pedido"; patch.diasHabiles = n > 0 ? null : (p.diasHabiles || "3"); if (n > 0 && getProductDisp(p) !== "stock" && Number(getProductPrice(p)) > 0) patch.stockVolvioAt = Date.now(); } return { id, nombre: getProductName(p), patch }; });
const { ok, errores } = await aplicarLote(items);
setAdminSel({}); setAdminEdit(m => { const out = { ...m }; items.forEach(it => delete out[it.id]); return out; });
setAdminMsg(errores.length ? "⚠️ Se actualizaron " + ok + " y fallaron: " + errores.join(", ") : "✅ " + ok + " producto(s) con " + n + " unidad(es) cargada(s).");
};
const quitarControlSel = async () => {
if (selIds.length === 0) return;
if (!confirm("Los " + selIds.length + " producto(s) seleccionados dejan de descontar stock solos (vuelven a manejarse a mano). ¿Confirmás?")) return;
const idsP = selIds.filter(id => !esComboId(id));
if (idsP.length === 0) { alert("Los combos no llevan unidades: se arman con productos."); return; }
const items = idsP.map(id => ({ id, nombre: getProductName(base.find(p => p.id === id)), patch: { unidades: null } }));
const { ok, errores } = await aplicarLote(items);
setAdminSel({}); setAdminEdit(m => { const out = { ...m }; items.forEach(it => delete out[it.id]); return out; });
setAdminMsg(errores.length ? "⚠️ Se actualizaron " + ok + " y fallaron: " + errores.join(", ") : "✅ " + ok + " producto(s) sin control automático de unidades.");
};
const stockAutoDesde = Number(bannerConfig && bannerConfig.stockAutoDesde) || 0;
const activarStockAuto = async () => {
if (!confirm("Desde ahora, cada pedido pagado o enviado va a descontar las unidades de los productos que tengan 'Unidades' cargadas. Los pedidos anteriores NO se descuentan. ¿Activar?")) return;
try { await setDoc(doc(db, "productos", "_site_banner"), { stockAutoDesde: Date.now() }, { merge: true }); setAdminMsg("✅ Stock automático activado. Cargá las unidades de tus productos para que empiece a funcionar."); } catch (e) { console.error("STOCK_AUTO_ERROR", e); alert("No se pudo activar. Probá de nuevo."); }
};
const pausarStockAuto = async () => {
if (!confirm("Se pausa el descuento automático. Los productos conservan sus unidades. ¿Pausar?")) return;
try { await setDoc(doc(db, "productos", "_site_banner"), { stockAutoDesde: null }, { merge: true }); setAdminMsg("Stock automático en pausa."); } catch (e) { console.error("STOCK_AUTO_ERROR", e); alert("No se pudo pausar. Probá de nuevo."); }
};
const movimientos = pedidos.filter(p => Array.isArray(p.stockMovs) && p.stockMovs.length > 0).slice(0, 8);
const conUnidades = base.filter(p => unidadesDe(p) !== null).length;
const ajustarPrecioSel = async () => {
const pct = Number(String(adminPct).replace(",", "."));
if (selIds.length === 0) return;
if (!isFinite(pct) || pct === 0 || Math.abs(pct) > 50) { alert("Escribí un porcentaje entre -50 y 50 (ej: 8 para subir 8%, -10 para bajar 10%)."); return; }
const redondear = (n) => Math.round(n / 100) * 100;
const items = selIds.map(id => {
const p = base.find(x => x.id === id);
if (p.__combo) { const pc = { precioCombo: redondear(Number(p.__combo.precioCombo) * (1 + pct / 100)) }; if (Number(p.__combo.precioLista) > 0) pc.precioLista = redondear(Number(p.__combo.precioLista) * (1 + pct / 100)); return { id, nombre: getProductName(p), patch: pc, antes: p }; }
const patch = { precio: redondear(Number(getProductPrice(p)) * (1 + pct / 100)) };
if (Number(p.precioOriginal) > 0) patch.precioOriginal = redondear(Number(p.precioOriginal) * (1 + pct / 100));
if (Number(p.precioDecant5) > 0) patch.precioDecant5 = redondear(Number(p.precioDecant5) * (1 + pct / 100));
if (Number(p.precioDecant10) > 0) patch.precioDecant10 = redondear(Number(p.precioDecant10) * (1 + pct / 100));
return { id, nombre: getProductName(p), patch, antes: p };
});
if (!confirm("Vas a " + (pct > 0 ? "subir " : "bajar ") + Math.abs(pct) + "% el precio de " + items.length + " producto(s) (y su precio tachado y decants, redondeado a $100). Se descarga un respaldo con los precios anteriores. ¿Confirmás?")) return;
try { downloadCSVFile([["id", "nombre", "precio", "precioOriginal", "precioDecant5", "precioDecant10"], ...items.filter(it => !it.antes.__combo).map(it => [it.id, it.nombre, it.antes.precio ?? "", it.antes.precioOriginal ?? "", it.antes.precioDecant5 ?? "", it.antes.precioDecant10 ?? ""])], "respaldo_precios_seleccion_" + new Date().toISOString().slice(0, 10) + ".csv"); } catch (e) { console.error("RESPALDO_ERROR", e); }
const { ok, errores } = await aplicarLote(items);
setAdminSel({}); setAdminPct("");
setAdminMsg(errores.length ? "⚠️ Se actualizaron " + ok + " y fallaron: " + errores.join(", ") : "✅ Precios actualizados en " + ok + " producto(s). Para volver atrás: Carga masiva → subir el respaldo que se descargó (los combos no entran en ese respaldo).");
};
const chip = (on) => ({ background: on ? "#d4af37" : "#1a1a1a", color: on ? "#0b0b0b" : "#e8ddc0", border: "1px solid " + (on ? "#d4af37" : "#2b2b2b"), borderRadius: "20px", padding: "8px 14px", fontSize: "13px", fontWeight: 700, cursor: "pointer" });
const th = { textAlign: "left", padding: "8px 8px", borderBottom: "1px solid #2b2b2b", color: "#d4af37", fontSize: "12px", background: "#141414", whiteSpace: "nowrap" };
const td = { padding: "8px 8px", borderBottom: "1px solid #1f1f1f", fontSize: "13px", verticalAlign: "middle" };
const todosSel = visibles.length > 0 && visibles.every(p => adminSel[p.id]);
const miniInput = { ...S.input, margin: 0, padding: "7px 8px", fontSize: "13px" };
return (
<>
<h3 style={{ marginTop: 0, marginBottom: "6px" }}>Productos y combos ({base.length})</h3>
<div style={{ color: "#9a9a9a", fontSize: "13px", marginBottom: "14px" }}>
En stock: <strong style={{ color: "#9ddb9d" }}>{cuenta.stock}</strong> · Por pedido: <strong style={{ color: "#f5d36b" }}>{cuenta.pedido}</strong> · Agotados: <strong style={{ color: "#ff9a7a" }}>{cuenta.agotado}</strong>{cuenta.incompletos > 0 && <> · Fichas incompletas: <strong style={{ color: "#ff9a7a" }}>{cuenta.incompletos}</strong></>}
</div>
{adminMsg && <div style={{ background: "#10261a", border: "1px solid #4caf50", borderRadius: "8px", padding: "10px 14px", marginBottom: "12px", color: "#e8ddc0", fontSize: "13.5px", display: "flex", justifyContent: "space-between", gap: "10px" }}><span>{adminMsg}</span><button onClick={() => setAdminMsg("")} style={{ background: "none", border: "none", color: "#bdbdbd", cursor: "pointer" }}>✕</button></div>}
<div style={{ background: stockAutoDesde ? "#10261a" : "#2a2210", border: "1px solid " + (stockAutoDesde ? "#4caf50" : "#d4af37"), borderRadius: "10px", padding: "12px 14px", marginBottom: "14px", fontSize: "13.5px", color: "#e8ddc0", lineHeight: 1.5 }}>
<div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
<div><strong style={{ color: stockAutoDesde ? "#9ddb9d" : "#f5d36b" }}>📦 Stock automático: {stockAutoDesde ? "ACTIVO" : "apagado"}</strong>{stockAutoDesde ? <span> · desde el {new Date(stockAutoDesde).toLocaleDateString("es-AR")} · {conUnidades} producto{conUnidades === 1 ? "" : "s"} con unidades cargadas</span> : null}</div>
{stockAutoDesde ? <button onClick={pausarStockAuto} style={{ ...S.btnOutline, padding: "6px 12px" }}>Pausar</button> : <button onClick={activarStockAuto} style={{ ...S.btn, padding: "8px 14px" }}>Activar</button>}
</div>
<div style={{ color: "#bdbdbd", fontSize: "12.5px", marginTop: "6px" }}>Cargá las <strong>Unidades</strong> de cada producto. Cada pedido pagado o enviado las descuenta solo, y al llegar a 0 el producto pasa a <strong>Por pedido</strong>. Si cargás unidades (más de 0) en un producto que estaba por pedido, vuelve a <strong>En stock</strong>. Si dejás el casillero vacío, ese producto se sigue manejando a mano. Los decants no descuentan. Se descuenta mientras tengas el panel abierto en algún dispositivo; lo que entre con el panel cerrado se descuenta apenas lo abrís.</div>
</div>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
{FILTROS.map(([k, l]) => <button key={k} onClick={() => { setAdminLF(k); setAdminLimit(50); }} style={chip(adminLF === k)}>{l} ({cuenta[k]})</button>)}
</div>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px", alignItems: "center" }}>
<input type="text" placeholder="🔍 Buscar por nombre o marca..." value={adminProductSearch} onChange={e => { setAdminProductSearch(e.target.value); setAdminLimit(50); }} style={{ ...S.input, margin: 0, flex: "1 1 240px" }} />
<select value={adminCat} onChange={e => { setAdminCat(e.target.value); setAdminLimit(50); }} style={{ ...S.select, margin: 0, flex: "0 1 170px" }}><option value="todas">Todas las categorías</option><option value="perfumes">Perfumes</option><option value="otros">Cosméticos y otros</option><option value="giftcards">Gift Cards</option><option value="combos">Combos</option></select>
<select value={adminMarca} onChange={e => { setAdminMarca(e.target.value); setAdminLimit(50); }} style={{ ...S.select, margin: 0, flex: "0 1 170px" }}><option value="">Todas las marcas</option>{marcas.map(m => <option key={m} value={m}>{m}</option>)}</select>
<select value={adminSort} onChange={e => setAdminSort(e.target.value)} style={{ ...S.select, margin: 0, flex: "0 1 190px" }}><option value="nuevos">Más nuevos primero</option><option value="nombre">Nombre A-Z</option><option value="precio_asc">Precio menor a mayor</option><option value="precio_desc">Precio mayor a menor</option><option value="estado">Por estado</option></select>
</div>
{(selIds.length > 0 || editIds.length > 0) && (
<div style={{ position: "sticky", top: 52, zIndex: 8, background: "#2a2210", border: "1px solid #d4af37", borderRadius: "10px", padding: "10px 12px", marginBottom: "12px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
{editIds.length > 0 && <><span style={{ color: "#f5d36b", fontWeight: 700, fontSize: "13px" }}>{editIds.length} cambio{editIds.length === 1 ? "" : "s"} sin guardar</span><button disabled={adminBusy} onClick={() => guardarEdiciones(editIds)} style={{ ...S.btn, padding: "8px 14px" }}>💾 Guardar todos</button><button disabled={adminBusy} onClick={() => setAdminEdit({})} style={{ ...S.btnOutline, padding: "8px 14px" }}>Descartar</button></>}
{selIds.length > 0 && <>
<span style={{ color: "#fff", fontWeight: 700, fontSize: "13px", marginLeft: editIds.length > 0 ? "12px" : 0 }}>{selIds.length} seleccionado{selIds.length === 1 ? "" : "s"}:</span>
<button disabled={adminBusy} onClick={() => cambiarEstadoSel("stock")} style={{ ...S.btnOutline, padding: "7px 12px" }}>→ En stock</button>
<button disabled={adminBusy} onClick={() => cambiarEstadoSel("pedido")} style={{ ...S.btnOutline, padding: "7px 12px" }}>→ Por pedido</button>
<button disabled={adminBusy} onClick={() => cambiarEstadoSel("agotado")} style={{ ...S.btnOutline, padding: "7px 12px" }}>→ Agotado</button>
<button disabled={adminBusy} onClick={cargarUnidadesSel} style={{ ...S.btnOutline, padding: "7px 12px" }}>📦 Cargar unidades</button>
<button disabled={adminBusy} onClick={quitarControlSel} style={{ ...S.btnOutline, padding: "7px 12px" }}>Sin control de unidades</button>
<input type="text" placeholder="% precio" value={adminPct} onChange={e => setAdminPct(e.target.value)} style={{ ...miniInput, width: "90px" }} />
<button disabled={adminBusy || !adminPct.trim()} onClick={ajustarPrecioSel} style={{ ...S.btnOutline, padding: "7px 12px" }}>Aplicar % a precio</button>
<button disabled={adminBusy} onClick={() => setAdminSel({})} style={{ background: "none", border: "none", color: "#bdbdbd", cursor: "pointer", fontSize: "13px" }}>Quitar selección</button>
</>}
{adminBusy && <span style={{ color: "#f5d36b", fontSize: "13px" }}>Guardando…</span>}
</div>
)}
{lista.length === 0 ? <p style={{ color: "#9a9a9a" }}>No hay productos con esos filtros.</p> : (
<div style={{ border: "1px solid #2b2b2b", borderRadius: "10px", overflowX: "auto" }}>
<table style={{ width: "100%", borderCollapse: "collapse", color: "#e8ddc0", minWidth: "840px" }}>
<thead><tr>
<th style={th}><input type="checkbox" checked={todosSel} onChange={e => { const v = e.target.checked; setAdminSel(m => { const out = { ...m }; visibles.forEach(p => { out[p.id] = v; }); return out; }); }} /></th>
<th style={th}>Producto</th><th style={th}>Precio</th><th style={th}>Unidades</th><th style={th}>Estado</th><th style={th}>Días</th><th style={th}></th>
</tr></thead>
<tbody>
{visibles.map(p => {
const e = valEdit(p);
const disp = e ? e.disp : getProductDisp(p);
const falt = faltantesDe(p);
const colorEstado = disp === "stock" ? "#9ddb9d" : disp === "pedido" ? "#f5d36b" : "#ff9a7a";
return (
<tr key={p.id} style={{ background: e ? "rgba(212,175,55,0.07)" : "transparent" }}>
<td style={td}><input type="checkbox" checked={!!adminSel[p.id]} onChange={ev => setAdminSel(m => ({ ...m, [p.id]: ev.target.checked }))} /></td>
<td style={td}>
<div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
<img src={optimizeImg(getProductImage(p), "t")} alt="" loading="lazy" decoding="async" style={{ width: "46px", height: "46px", objectFit: "contain", background: "#fff", borderRadius: "6px", flexShrink: 0 }} />
<div>
<div style={{ fontWeight: 700, color: "#fff", lineHeight: 1.3 }}>{getProductName(p)}</div>
<div style={{ fontSize: "11.5px", color: "#9a9a9a" }}>{p.__combo ? "Combo · " + (p.__lineas || []).length + " producto(s)" + (p.__combo.activo === false ? " · OCULTO en la tienda" : "") : ((p.marca || "—") + (Number(p.precioDecant5) > 0 || Number(p.precioDecant10) > 0 ? " · con decant" : ""))}</div>
{p.__combo && (p.__lineas || []).some(l => getProductDisp(l.p) === "agotado") && <div style={{ fontSize: "11px", color: "#ff9a7a", fontWeight: 700 }}>⚠ Incluye un producto agotado</div>}
{p.__combo && !(p.__lineas || []).some(l => getProductDisp(l.p) === "agotado") && (p.__lineas || []).some(l => getProductDisp(l.p) === "pedido") && <div style={{ fontSize: "11px", color: "#f5d36b", fontWeight: 700 }}>Incluye un producto por pedido</div>}
{falt.length > 0 && <div style={{ marginTop: "3px", display: "flex", gap: "4px", flexWrap: "wrap" }}>{falt.map(x => <span key={x} style={{ background: "#3a1a14", color: "#ff9a7a", border: "1px solid #6a2a1c", borderRadius: "10px", padding: "1px 7px", fontSize: "10.5px", fontWeight: 700 }}>{x}</span>)}</div>}
</div>
</div>
</td>
<td style={td}><input type="number" min="0" value={e ? e.precio : String(getProductPrice(p) || "")} onChange={ev => setEd(p, { precio: ev.target.value })} style={{ ...miniInput, width: "110px" }} /></td>
<td style={td}>{p.__combo ? <span style={{ color: "#555", fontSize: "12px" }}>según productos</span> : <input type="number" min="0" placeholder="sin control" value={e ? e.uni : (unidadesDe(p) === null ? "" : String(unidadesDe(p)))} onChange={ev => setEd(p, { uni: ev.target.value })} style={{ ...miniInput, width: "92px", color: (unidadesDe(p) !== null && unidadesDe(p) <= 3 && !e) ? "#ff9a7a" : undefined, fontWeight: 700 }} />}</td>
<td style={td}><select value={disp} onChange={ev => setEd(p, { disp: ev.target.value })} style={{ ...S.select, margin: 0, padding: "7px 8px", fontSize: "13px", color: colorEstado, fontWeight: 700, width: "130px" }}><option value="stock">{p.__combo ? "Disponible" : "En stock"}</option>{!p.__combo && <option value="pedido">Por pedido</option>}<option value="agotado">Agotado</option></select></td>
<td style={td}>{p.__combo ? <span style={{ color: "#555" }}>—</span> : disp === "pedido" ? <input type="text" value={e ? e.dias : String(p.diasHabiles || "3")} onChange={ev => setEd(p, { dias: ev.target.value })} style={{ ...miniInput, width: "64px" }} /> : <span style={{ color: "#555" }}>—</span>}</td>
<td style={{ ...td, whiteSpace: "nowrap" }}>
{e && <button disabled={adminBusy} onClick={() => guardarEdiciones([p.id])} style={{ background: "#4caf50", color: "#000", border: "none", padding: "7px 11px", borderRadius: "6px", cursor: "pointer", fontWeight: "bold", marginRight: "6px" }}>💾</button>}
{p.__combo && <button onClick={() => handleToggleCombo(p.__combo)} title={p.__combo.activo === false ? "Mostrar en la tienda" : "Ocultar de la tienda"} style={{ background: "#1a1a1a", color: "#e8ddc0", border: "1px solid #3a3a3a", padding: "7px 10px", borderRadius: "6px", cursor: "pointer", marginRight: "6px" }}>{p.__combo.activo === false ? "👁 Mostrar" : "🙈 Ocultar"}</button>}
<button onClick={() => { if (p.__combo) { handleEditCombo(p.__combo); setAdminTab("marketing"); setAdminSub(x => ({ ...x, marketing: "descuentos" })); } else handleEditProduct(p); }} style={{ background: "#d4af37", color: "#000", border: "none", padding: "7px 11px", borderRadius: "6px", cursor: "pointer", fontWeight: "bold", marginRight: "6px" }}>Editar</button>
<button onClick={() => { if (p.__combo) handleDeleteCombo(p.__combo.id); else handleDeleteProduct(p.id); }} title="Eliminar" style={{ background: "#3a1414", color: "#ff9a7a", border: "1px solid #6a2a1c", padding: "7px 10px", borderRadius: "6px", cursor: "pointer" }}>🗑</button>
</td>
</tr>
);
})}
</tbody>
</table>
</div>
)}
{movimientos.length > 0 && (
<div style={{ marginTop: "22px", background: "#141414", border: "1px solid #2b2b2b", borderRadius: "10px", padding: "12px 14px" }}>
<div style={{ color: "#d4af37", fontWeight: 700, fontSize: "14px", marginBottom: "8px" }}>🧾 Últimos movimientos de stock</div>
{movimientos.map(p => (
<div key={p.id} style={{ fontSize: "12.5px", color: "#bdbdbd", padding: "5px 0", borderTop: "1px solid #1f1f1f" }}>
<span style={{ color: "#fff" }}>{p.nombre || "Pedido"}</span> · {p.createdAt && p.createdAt.toDate ? p.createdAt.toDate().toLocaleDateString("es-AR") : ""} — {p.stockMovs.map((m, i) => <span key={i} style={{ marginLeft: "6px" }}>{m.nombre}: {m.antes} → <strong style={{ color: m.despues === 0 ? "#ff9a7a" : "#9ddb9d" }}>{m.despues}</strong>{m.despues === 0 ? " (pasó a por pedido)" : ""}</span>)}
</div>
))}
</div>
)}
<div style={{ marginTop: "12px", color: "#9a9a9a", fontSize: "13px", display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
<span>Mostrando {visibles.length} de {lista.length}</span>
{visibles.length < lista.length && <button onClick={() => setAdminLimit(n => n + 50)} style={{ ...S.btnOutline, padding: "8px 16px" }}>Mostrar 50 más</button>}
</div>
</>
);
})()}
{adminTab === "productos" && adminSub.productos === "orden" && (
<>
{(() => {
const co = catalogOrderForm || { modo: (catalogOrderConfig && catalogOrderConfig.modo) || "recomendado", categoriaClave: (catalogOrderConfig && catalogOrderConfig.categoriaClave) || "", manualIds: (catalogOrderConfig && catalogOrderConfig.manualIds) || [] };
const manualProducts = co.manualIds.map(id => dedupedProducts.find(p => p.id === id)).filter(Boolean);
const manualSearchResults = catalogManualSearch.trim() ? dedupedProducts.filter(p => !co.manualIds.includes(p.id) && normalizeTxt(getProductName(p)).includes(normalizeTxt(catalogManualSearch))).slice(0, 8) : [];
const moveManual = (idx, dir) => {
const ids = [...co.manualIds];
const newIdx = idx + dir;
if (newIdx < 0 || newIdx >= ids.length) return;
[ids[idx], ids[newIdx]] = [ids[newIdx], ids[idx]];
setCatalogOrderForm({ ...co, manualIds: ids });
};
const removeManual = (id) => setCatalogOrderForm({ ...co, manualIds: co.manualIds.filter(x => x !== id) });
const addManual = (id) => { setCatalogOrderForm({ ...co, manualIds: [...co.manualIds, id] }); setCatalogManualSearch(""); };
return (
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>🔀 Orden del catálogo</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Elegi en que orden ven los clientes los productos al entrar a la tienda, en vez de mostrar siempre los cargados mas recientemente primero. Esto aplica cuando el cliente tiene el orden en "Recomendados"; si elige "Mas vendidos" o un orden por precio, ese manda.</p>
<div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "16px" }}>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}>
<input type="radio" name="catalogOrderModo" checked={co.modo === "recomendado"} onChange={() => setCatalogOrderForm({ ...co, modo: "recomendado" })} />
Recomendado: lo que hay en stock primero y los mas vendidos arriba (por defecto)
</label>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}>
<input type="radio" name="catalogOrderModo" checked={co.modo === "novedades"} onChange={() => setCatalogOrderForm({ ...co, modo: "novedades" })} />
Mas nuevo primero
</label>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}>
<input type="radio" name="catalogOrderModo" checked={co.modo === "categoria"} onChange={() => setCatalogOrderForm({ ...co, modo: "categoria" })} />
Por categoria (mostrar primero una categoria elegida)
</label>
{co.modo === "categoria" && (
<div style={{ marginLeft: "26px" }}>
<select style={S.select} value={co.categoriaClave} onChange={e => setCatalogOrderForm({ ...co, categoriaClave: e.target.value })}>
<option value="">Elegi una categoria...</option>
{CATALOG_ORDER_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
</select>
</div>
)}
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}>
<input type="radio" name="catalogOrderModo" checked={co.modo === "manual"} onChange={() => setCatalogOrderForm({ ...co, modo: "manual" })} />
Manual (elijo yo cuales aparecen primero)
</label>
{co.modo === "manual" && (
<div style={{ marginLeft: "26px" }}>
<input type="text" placeholder="Buscar perfume para agregar..." value={catalogManualSearch} onChange={e => setCatalogManualSearch(e.target.value)} style={{ ...S.input, marginBottom: "8px" }} />
{manualSearchResults.length > 0 && (
<div style={{ background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", marginBottom: "10px", overflow: "hidden" }}>
{manualSearchResults.map(p => (
<div key={p.id} onClick={() => addManual(p.id)} style={{ padding: "8px 12px", cursor: "pointer", fontSize: "13px", borderBottom: "1px solid #2b2b2b" }}>+ {getProductName(p)}</div>
))}
</div>
)}
{manualProducts.length === 0 ? (
<p style={{ color: "#8a8a8a", fontSize: "13px" }}>Todavia no elegiste productos. Los que agregues van a aparecer primero, en el orden de esta lista.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
{manualProducts.map((p, idx) => (
<div key={p.id} style={{ display: "flex", alignItems: "center", gap: "8px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "6px 10px" }}>
<span style={{ color: "#d4af37", fontWeight: "700", fontSize: "13px", minWidth: "20px" }}>{idx + 1}</span>
<span style={{ flex: 1, fontSize: "13px" }}>{getProductName(p)}</span>
<button onClick={() => moveManual(idx, -1)} disabled={idx === 0} style={{ ...S.btnGray, padding: "4px 8px", opacity: idx === 0 ? 0.4 : 1 }}>↑</button>
<button onClick={() => moveManual(idx, 1)} disabled={idx === manualProducts.length - 1} style={{ ...S.btnGray, padding: "4px 8px", opacity: idx === manualProducts.length - 1 ? 0.4 : 1 }}>↓</button>
<button onClick={() => removeManual(p.id)} style={{ ...S.btnGray, padding: "4px 8px" }}>✕</button>
</div>
))}
</div>
)}
</div>
)}
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}>
<input type="radio" name="catalogOrderModo" checked={co.modo === "aleatorio"} onChange={() => setCatalogOrderForm({ ...co, modo: "aleatorio" })} />
Aleatorio (mezclado entre todos, cambia solo)
</label>
</div>
<div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
<button onClick={handleSaveCatalogOrder} disabled={catalogOrderSaving} style={{ ...S.btn, padding: "10px 20px", opacity: catalogOrderSaving ? 0.6 : 1 }}>{catalogOrderSaving ? "Guardando..." : "Guardar orden"}</button>
{catalogOrderForm && <button onClick={() => setCatalogOrderForm(null)} style={{ ...S.btnOutline, padding: "10px 20px" }}>Descartar cambios</button>}
</div>
</div>
); })()}
</>
)}
{adminTab === "productos" && adminSub.productos === "ajuste" && (() => {
const pct = Number(ajustePct); const paso = Number(ajustePaso) || 100;
const valido = isFinite(pct) && pct > 0 && pct <= 30;
const plan = valido ? ajustePlan(products, pct, paso) : { filas: [], excluidos: [], avisos: [] };
let ultimo = null; try { ultimo = JSON.parse(localStorage.getItem("ajustePreciosUltimo") || "null"); } catch (e) {}
const th = { textAlign: "left", padding: "6px 8px", borderBottom: "1px solid #2b2b2b", color: "#d4af37", fontSize: "12px", position: "sticky", top: 0, background: "#141414" };
const td = { padding: "6px 8px", borderBottom: "1px solid #1f1f1f", fontSize: "12.5px", verticalAlign: "top" };
const par = (a, b) => (a != null ? <span>{formatPrice(a)} → <strong style={{ color: "#f5d36b" }}>{formatPrice(b)}</strong></span> : <span style={{ color: "#666" }}>—</span>);
return (
<div style={S.adminCard}>
<h3 style={{ margin: "0 0 6px" }}>💲 Ajuste masivo de precios</h3>
<p style={{ margin: "0 0 14px", color: "#bdbdbd", fontSize: "13px" }}>Sube el precio de los <strong>perfumes y sus decants</strong> (y el precio tachado, para que el % de descuento que se ve no cambie). No toca cosméticos, Victoria's Secret, Gift Cards ni combos armados. Antes de guardar se descarga un respaldo con los precios actuales.</p>
{ultimo && <div style={{ background: "#2a2210", border: "1px solid #d4af37", borderRadius: "8px", padding: "10px 12px", marginBottom: "14px", color: "#f5d36b", fontSize: "13px" }}>⚠️ Ya se aplicó un ajuste de {String(ultimo.pct).replace(".", ",")}% desde este navegador el {new Date(ultimo.at).toLocaleString("es-AR")} ({ultimo.ok} productos). Si lo aplicás de nuevo, los precios suben otra vez.</div>}
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end", marginBottom: "14px" }}>
<label style={{ fontSize: "13px", color: "#e8ddc0" }}>Aumento (%)<br /><input type="number" step="0.5" min="0.5" max="30" value={ajustePct} onChange={e => { setAjustePct(e.target.value); setAjusteConfirm(""); }} style={{ ...S.input, width: "110px", marginTop: "4px" }} /></label>
<label style={{ fontSize: "13px", color: "#e8ddc0" }}>Redondeo<br /><select value={ajustePaso} onChange={e => { setAjustePaso(e.target.value); setAjusteConfirm(""); }} style={{ ...S.input, width: "200px", marginTop: "4px" }}><option value="100">A los $100 más cercanos</option><option value="500">A los $500 más cercanos</option><option value="1">Exacto (sin redondear)</option></select></label>
</div>
{!valido && <p style={{ color: "#ff9a7a", fontSize: "13px" }}>Ingresá un porcentaje entre 0,5 y 30.</p>}
{valido && (
<>
<div style={{ fontSize: "14px", color: "#e8ddc0", marginBottom: "8px" }}><strong>{plan.filas.length}</strong> perfumes van a subir {String(pct).replace(".", ",")}% ({plan.filas.filter(f => f.d5n != null || f.d10n != null).length} de ellos también en decants). Quedan sin cambios: <strong>{plan.excluidos.length}</strong> ({plan.excluidos.filter(x => x.motivo === "Victoria's Secret").length} Victoria's Secret, {plan.excluidos.filter(x => x.motivo === "Cosmético").length} cosméticos, {plan.excluidos.filter(x => x.motivo === "Gift Card").length} Gift Cards).</div>
{plan.avisos.length > 0 && <div style={{ fontSize: "12.5px", color: "#ff9a7a", marginBottom: "10px" }}>{plan.avisos.map((a, i) => <div key={i}>⚠️ {a}</div>)}</div>}
<div style={{ maxHeight: "420px", overflow: "auto", border: "1px solid #2b2b2b", borderRadius: "8px", marginBottom: "16px" }}>
<table style={{ width: "100%", borderCollapse: "collapse", color: "#e8ddc0" }}>
<thead><tr><th style={th}>Producto</th><th style={th}>Precio</th><th style={th}>Tachado</th><th style={th}>Decant 5 ml</th><th style={th}>Decant 10 ml</th></tr></thead>
<tbody>{plan.filas.map(f => (<tr key={f.id}><td style={td}>{f.nombre}</td><td style={td}>{par(f.precio, f.nuevo)}</td><td style={td}>{par(f.orig, f.origNuevo)}</td><td style={td}>{par(f.d5, f.d5n)}</td><td style={td}>{par(f.d10, f.d10n)}</td></tr>))}</tbody>
</table>
</div>
{ajusteResultado && (
<div style={{ background: ajusteResultado.errores.length ? "#2a1a10" : "#10261a", border: "1px solid " + (ajusteResultado.errores.length ? "#ff9a7a" : "#4caf50"), borderRadius: "8px", padding: "12px 14px", marginBottom: "14px", fontSize: "13.5px", color: "#e8ddc0" }}>
✅ Se actualizaron {ajusteResultado.ok} productos (+{String(ajusteResultado.pct).replace(".", ",")}%). La tienda ya muestra los precios nuevos. El respaldo con los precios anteriores se descargó en tu computadora.
{ajusteResultado.errores.length > 0 && <div style={{ color: "#ff9a7a", marginTop: "6px" }}>No se pudieron actualizar: {ajusteResultado.errores.join(", ")}</div>}
<div style={{ color: "#bdbdbd", marginTop: "6px" }}>Para volver atrás: Carga masiva → subir ese archivo de respaldo.</div>
</div>
)}
{ajusteBusy && <div style={{ marginBottom: "12px", color: "#f5d36b", fontSize: "13.5px" }}>Actualizando… {ajusteProg.done} de {ajusteProg.total}</div>}
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
<input type="text" placeholder='Escribí AUMENTAR para confirmar' value={ajusteConfirm} onChange={e => setAjusteConfirm(e.target.value)} style={{ ...S.input, width: "250px", margin: 0 }} />
<button onClick={handleAplicarAjuste} disabled={ajusteBusy || ajusteConfirm.trim().toUpperCase() !== "AUMENTAR" || plan.filas.length === 0} style={{ ...S.btn, padding: "10px 20px", opacity: (ajusteBusy || ajusteConfirm.trim().toUpperCase() !== "AUMENTAR" || plan.filas.length === 0) ? 0.45 : 1 }}>{ajusteBusy ? "Actualizando..." : "Aplicar aumento de " + String(pct).replace(".", ",") + "%"}</button>
</div>
</>
)}
</div>
);
})()}
{adminTab === "productos" && adminSub.productos === "masiva" && (
<>
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
<h3 style={{ margin: 0 }}>📦 Carga Masiva de Productos</h3>
<button onClick={() => setShowBulkUpload(s => !s)} style={S.btnOutline}>{showBulkUpload ? "Ocultar" : "Cargar varios a la vez"}</button>
</div>
{showBulkUpload && (
<div style={{ marginTop: "18px" }}>
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "16px" }}>
<div style={{ flex: 1, minWidth: "260px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "10px", padding: "14px" }}>
<p style={{ margin: "0 0 8px", color: "#d4af37", fontWeight: "700", fontSize: "14px" }}>➕ Para cargar perfumes nuevos</p>
<p style={{ margin: 0, color: "#bdbdbd", fontSize: "13px", lineHeight: "1.6" }}>Descargá la plantilla vacía, completá una fila por perfume nuevo (dejando la columna "id" vacía) y subila.</p>
<button onClick={downloadBulkTemplate} style={{ ...S.btnOutline, marginTop: "10px", width: "100%" }}>⬇ Descargar plantilla vacía</button>
</div>
<div style={{ flex: 1, minWidth: "260px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "10px", padding: "14px" }}>
<p style={{ margin: "0 0 8px", color: "#d4af37", fontWeight: "700", fontSize: "14px" }}>🔄 Para reponer stock / editar en masa</p>
<p style={{ margin: 0, color: "#bdbdbd", fontSize: "13px", lineHeight: "1.6" }}>Exportá tu catálogo actual (ya trae el "id" de cada perfume), cambiá lo que necesites (precio, disponibilidad, etc.) y volvé a subir el mismo archivo: actualiza cada producto en vez de duplicarlo.</p>
<button onClick={exportCatalogToCSV} style={{ ...S.btnOutline, marginTop: "10px", width: "100%" }}>⬇ Exportar mi catálogo actual</button>
</div>
</div>
<ol style={{ color: "#bdbdbd", fontSize: "14px", lineHeight: "1.9", paddingLeft: "20px" }}>
<li>Abrí el CSV en Excel o Google Sheets y editalo (para reponer stock, por ejemplo, cambiá la columna <strong>disponibilidad</strong> a "stock" y/o el <strong>precio</strong> en las filas que corresponda; dejá vacías las columnas que no querés tocar).</li>
<li>La imagen es <strong>opcional</strong>: si ya la tenés subida a algún lado, pegá el link en la columna <strong>imageUrl</strong>; para fotos nuevas del celular/compu, dejá esa columna vacía y en <strong>imagen</strong> escribí el nombre exacto del archivo (ej: perfume1.jpg) y más abajo seleccioná esas fotos. Si dejás ambas columnas vacías, el perfume se publica igual con una imagen de "Sin Imagen" y después la editás a mano desde el catálogo.</li>
<li>En <strong>etiquetas</strong> podés escribir varias separadas por "|", por ejemplo: mas_vendidos|top_verano|tendencia_gourmand_oscuro</li>
<li>El <strong>precio puede quedar vacío</strong>: ese perfume se carga como <strong>borrador</strong> (no se ve en la tienda). Para lanzarlo, entrá a <strong>Productos → lista</strong>, filtrá "📝 Por lanzar", escribí el precio y guardá: aparece solo en la tienda.</li>
<li>Guardá como CSV, subilo abajo, revisá la vista previa (te va a decir qué fila es nueva y cuál actualiza un producto existente) y tocá "Publicar todos".</li>
</ol>
<label style={S.label}>1. Subir planilla CSV completa</label>
<input ref={bulkCsvInputRef} type="file" accept=".csv,text/csv" onChange={e => handleBulkCsvSelect(e.target.files[0])} style={{ ...S.input, padding: "8px", marginBottom: "16px" }} />
<label style={S.label}>2. (Opcional) Seleccionar las fotos, si usaste la columna "imagen" en vez de "imageUrl"</label>
<input ref={bulkImagesInputRef} type="file" accept="image/*" multiple onChange={e => handleBulkImagesSelect(e.target.files)} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{bulkImagesCount > 0 && <p style={{ color: "#9ddb9d", fontSize: "13px" }}>{bulkImagesCount} foto(s) seleccionada(s)</p>}
{bulkRows.length > 0 && (
<div style={{ marginTop: "16px" }}>
<p style={{ color: "#d4af37", fontWeight: "700" }}>{bulkRows.length} filas listas para revisar ({bulkRows.filter(r => !bulkRowIsUpdate(r)).length} nuevas, {bulkRows.filter(bulkRowIsUpdate).length} actualizaciones)</p>
<div style={{ overflowX: "auto", marginBottom: "16px" }}>
<table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
<thead>
<tr style={{ color: "#d4af37", textAlign: "left" }}>
<th style={{ padding: "6px" }}>Nombre</th>
<th style={{ padding: "6px" }}>Precio</th>
<th style={{ padding: "6px" }}>Marca</th>
<th style={{ padding: "6px" }}>Accion</th>
<th style={{ padding: "6px" }}>Imagen</th>
</tr>
</thead>
<tbody>
{bulkRows.map((r, i) => {
const action = bulkRowAction(r);
return (
<tr key={i} style={{ borderTop: "1px solid #2b2b2b" }}>
<td style={{ padding: "6px" }}>{r.nombre || (action.type === "update" ? action.existing.nombre : <span style={{ color: "#cc6666" }}>Sin nombre</span>)}</td>
<td style={{ padding: "6px" }}>{r.precio ? formatPrice(Number(r.precio)) : (action.type === "update" ? "(sin cambios)" : <span style={{ color: "#cc6666" }}>Sin precio</span>)}</td>
<td style={{ padding: "6px" }}>{r.marca || "-"}</td>
<td style={{ padding: "6px" }}>
{action.type === "new" && <span style={{ color: "#9ddb9d" }}>➕ Nuevo</span>}
{action.type === "update" && <span style={{ color: "#e0b84a" }}>🔄 Actualiza</span>}
{action.type === "error" && <span style={{ color: "#cc6666" }}>✗ {action.msg}</span>}
</td>
<td style={{ padding: "6px" }}>{bulkRowHasImage(r) ? <span style={{ color: "#9ddb9d" }}>✓ OK</span> : <span style={{ color: "#e0b84a" }}>Sin imagen (se publica igual)</span>}</td>
</tr>
);
})}
</tbody>
</table>
</div>
<button onClick={handleBulkPublish} disabled={bulkPublishing} style={{ ...S.btn, width: "100%", padding: "12px", opacity: bulkPublishing ? 0.6 : 1 }}>{bulkPublishing ? `Publicando ${bulkProgress.done}/${bulkProgress.total}...` : `Publicar los ${bulkRows.length} productos`}</button>
</div>
)}
{bulkResults.length > 0 && (
<div style={{ marginTop: "16px" }}>
<p style={{ fontWeight: "700", color: bulkResults.every(r => r.ok) ? "#9ddb9d" : "#e0b84a" }}>{bulkResults.filter(r => r.ok).length} de {bulkResults.length} procesados correctamente</p>
{bulkResults.filter(r => !r.ok).map((r, i) => (
<p key={i} style={{ color: "#cc6666", fontSize: "13px", margin: "4px 0" }}>✗ {r.nombre}: {r.error}</p>
))}
</div>
)}
</div>
)}
</div>
</>
)}
{adminTab === "marketing" && adminSub.marketing === "cyber" && (
<>
{(() => {
const ids = cyberIdsForm || (bannerConfig && bannerConfig.cyberIds) || [];
const elegidos = ids.map(id => dedupedProducts.find(pp => pp.id === id)).filter(Boolean);
const resultados = cyberSearch.trim() ? dedupedProducts.filter(pp => !esGiftCard(pp) && !ids.includes(pp.id) && normalizeTxt(getProductName(pp)).includes(normalizeTxt(cyberSearch))).slice(0, 8) : [];
const mover = (idx, dir) => { const a = [...ids]; const n = idx + dir; if (n < 0 || n >= a.length) return; [a[idx], a[n]] = [a[n], a[idx]]; setCyberIdsForm(a); };
return (
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>🔥 Ofertas Black Friday (sección del inicio)</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Elegí hasta 8 perfumes para mostrar en la sección "Ofertas Black Friday" del inicio, hasta el 7 de diciembre. Si no elegís ninguno, se muestran los que tienen precio en oferta.</p>
<input type="text" placeholder="Buscar perfume para agregar..." value={cyberSearch} onChange={e => setCyberSearch(e.target.value)} style={{ ...S.input, marginBottom: "8px" }} />
{resultados.length > 0 && (
<div style={{ background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", marginBottom: "10px", overflow: "hidden" }}>
{resultados.map(pp => (<div key={pp.id} onClick={() => { if (ids.length >= 8) { alert("Máximo 8 perfumes."); return; } setCyberIdsForm([...ids, pp.id]); setCyberSearch(""); }} style={{ padding: "8px 12px", cursor: "pointer", fontSize: "13px", borderBottom: "1px solid #2b2b2b" }}>+ {getProductName(pp)}</div>))}
</div>
)}
{elegidos.length === 0 ? (<p style={{ color: "#9a9a9a", fontSize: "13px" }}>Todavía no elegiste ninguno.</p>) : elegidos.map((pp, i) => (
<div key={pp.id} style={{ display: "flex", gap: "8px", alignItems: "center", padding: "8px 0", borderBottom: "1px dashed #2b2b2b" }}>
<span style={{ flex: 1, fontSize: "13.5px" }}>{i + 1}. {getProductName(pp)} · {formatPrice(getProductPrice(pp))}</span>
<button onClick={() => mover(i, -1)} style={{ ...S.btnOutline, padding: "4px 10px" }}>↑</button>
<button onClick={() => mover(i, 1)} style={{ ...S.btnOutline, padding: "4px 10px" }}>↓</button>
<button onClick={() => setCyberIdsForm(ids.filter(x => x !== pp.id))} style={{ background: "#cc0000", color: "#fff", border: "none", borderRadius: "6px", padding: "4px 10px", cursor: "pointer" }}>✕</button>
</div>
))}
<div style={{ display: "flex", gap: "10px", marginTop: "14px", flexWrap: "wrap" }}>
<button onClick={handleSaveCyberIds} disabled={!cyberIdsForm || cyberSaving} style={{ ...S.btn, padding: "10px 20px", opacity: !cyberIdsForm || cyberSaving ? 0.5 : 1 }}>{cyberSaving ? "Guardando..." : "Guardar ofertas Black Friday"}</button>
{cyberIdsForm && <button onClick={() => setCyberIdsForm(null)} style={{ ...S.btnOutline, padding: "10px 20px" }}>Descartar cambios</button>}
</div>
</div>
);
})()}
</>
)}
{adminTab === "marketing" && adminSub.marketing === "banner" && (
<>
{(() => {
const bf = bannerForm || { bannerEnabled: (bannerConfig && bannerConfig.bannerEnabled) || false, bannerTexto: (bannerConfig && bannerConfig.bannerTexto) || "", bannerLink: (bannerConfig && bannerConfig.bannerLink) || "", bannerCtaLabel: (bannerConfig && bannerConfig.bannerCtaLabel) || "", bannerFechaObjetivo: (bannerConfig && bannerConfig.bannerFechaObjetivo) || "" };
return (
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>📣 Banner del sitio (Dia de la Madre, Black Friday, Navidad...)</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Se muestra arriba de todo el sitio. Se puede activar y desactivar cuando quieras, sin pedirme un cambio de codigo.</p>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer", marginBottom: "12px" }}>
<input type="checkbox" checked={!!bf.bannerEnabled} onChange={e => setBannerForm({ ...bf, bannerEnabled: e.target.checked })} />
Mostrar el banner en el sitio
</label>
<label style={S.label}>Texto del banner</label>
<input type="text" value={bf.bannerTexto} onChange={e => setBannerForm({ ...bf, bannerTexto: e.target.value })} style={{ ...S.input, marginBottom: "12px" }} placeholder="Ej: Regalos para el Dia de la Madre - envios asegurados antes del 18/10" />
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
<div style={{ flex: "1 1 220px" }}>
<label style={S.label}>Link del boton (opcional)</label>
<input type="text" value={bf.bannerLink} onChange={e => setBannerForm({ ...bf, bannerLink: e.target.value })} style={{ ...S.input, marginBottom: "12px" }} placeholder="https://wa.me/... o una seccion del sitio" />
</div>
<div style={{ flex: "1 1 160px" }}>
<label style={S.label}>Texto del boton (opcional)</label>
<input type="text" value={bf.bannerCtaLabel} onChange={e => setBannerForm({ ...bf, bannerCtaLabel: e.target.value })} style={{ ...S.input, marginBottom: "12px" }} placeholder="Ver mas" />
</div>
</div>
<label style={S.label}>Cuenta regresiva hasta (opcional, ej: Black Friday)</label>
<input type="datetime-local" value={bf.bannerFechaObjetivo} onChange={e => setBannerForm({ ...bf, bannerFechaObjetivo: e.target.value })} style={{ ...S.input, marginBottom: "14px" }} />
<div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
<button onClick={handleSaveBanner} disabled={bannerSaving} style={{ ...S.btn, padding: "10px 20px", opacity: bannerSaving ? 0.6 : 1 }}>{bannerSaving ? "Guardando..." : "Guardar banner"}</button>
{bannerForm && <button onClick={() => setBannerForm(null)} style={{ ...S.btnOutline, padding: "10px 20px" }}>Descartar cambios</button>}
</div>
</div>
); })()}
</>
)}
{adminTab === "marketing" && adminSub.marketing === "cupones" && (
<>
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>🏷️ Cupones de descuento</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Crea codigos que el cliente ingresa en el carrito para recibir un descuento automatico, igual que el de los sets de decants.</p>
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "12px" }}>
<div style={{ flex: "1 1 140px" }}>
<label style={S.label}>Codigo</label>
<input type="text" value={cuponForm.codigo} onChange={e => setCuponForm(f => ({ ...f, codigo: e.target.value.toUpperCase() }))} style={S.input} placeholder="Ej: VERANO10" />
</div>
<div style={{ flex: "1 1 140px" }}>
<label style={S.label}>Tipo</label>
<select style={S.select} value={cuponForm.tipo} onChange={e => setCuponForm(f => ({ ...f, tipo: e.target.value }))}>
<option value="porcentaje">Porcentaje (%)</option>
<option value="monto">Monto fijo ($)</option>
</select>
</div>
<div style={{ flex: "1 1 140px" }}>
<label style={S.label}>{cuponForm.tipo === "monto" ? "Monto a descontar" : "Porcentaje a descontar"}</label>
<input type="number" value={cuponForm.valor} onChange={e => setCuponForm(f => ({ ...f, valor: e.target.value }))} style={S.input} placeholder={cuponForm.tipo === "monto" ? "Ej: 5000" : "Ej: 10"} />
</div>
</div>
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "16px" }}>
<div style={{ flex: "1 1 180px" }}>
<label style={S.label}>Compra minima (opcional)</label>
<input type="number" value={cuponForm.minCompra} onChange={e => setCuponForm(f => ({ ...f, minCompra: e.target.value }))} style={S.input} placeholder="Ej: 20000" />
</div>
<div style={{ flex: "1 1 180px" }}>
<label style={S.label}>Vence el (opcional)</label>
<input type="date" value={cuponForm.fechaExpiracion} onChange={e => setCuponForm(f => ({ ...f, fechaExpiracion: e.target.value }))} style={S.input} />
</div>
</div>
<button onClick={handleAddCupon} disabled={cuponSaving} style={{ ...S.btn, padding: "10px 20px", opacity: cuponSaving ? 0.6 : 1 }}>{cuponSaving ? "Guardando..." : "Guardar cupon"}</button>
{cupones.length > 0 && (
<div style={{ marginTop: "20px", display: "flex", flexDirection: "column", gap: "8px" }}>
{cupones.map(c => (
<div key={c.id} style={{ display: "flex", alignItems: "center", gap: "10px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "8px 12px", opacity: c.activo ? 1 : 0.5, flexWrap: "wrap" }}>
<strong style={{ color: "#d4af37" }}>{c.id}</strong>
<span style={{ fontSize: "13px", color: "#bdbdbd" }}>{c.tipo === "monto" ? formatPrice(c.valor) : (c.valor + "%")} OFF{c.minCompra ? (" · minimo " + formatPrice(c.minCompra)) : ""}{c.fechaExpiracion ? (" · vence " + c.fechaExpiracion) : ""}</span>
<span style={{ fontSize: "11px", fontWeight: "700", color: c.activo ? "#9ddb9d" : "#e0b84a" }}>{c.activo ? "ACTIVO" : "PAUSADO"}</span>
<div style={{ marginLeft: "auto", display: "flex", gap: "8px" }}>
<button onClick={() => handleToggleCupon(c)} style={{ ...S.btnOutline, padding: "6px 12px", fontSize: "12px" }}>{c.activo ? "Pausar" : "Activar"}</button>
<button onClick={() => handleDeleteCupon(c.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", fontSize: "12px" }}>Eliminar</button>
</div>
</div>
))}
</div>
)}
</div>
</>
)}
{adminTab === "marketing" && adminSub.marketing === "descuentos" && (
<>
{(() => {
const pf = perfumeComboForm || { activo: (perfumeComboConfig && perfumeComboConfig.activo) || false, minCantidad: (perfumeComboConfig && perfumeComboConfig.minCantidad) || 2, descuentoPct: (perfumeComboConfig && perfumeComboConfig.descuentoPct) || 10 };
return (
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>🎁 Descuento automático por cantidad de perfumes</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Igual que el de los sets de decants, pero para perfumes enteros: si el cliente lleva el minimo de unidades que elijas aca, se le aplica el % de descuento solo en el carrito, sin que tengas que armar nada mas.</p>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer", marginBottom: "12px" }}>
<input type="checkbox" checked={!!pf.activo} onChange={e => setPerfumeComboForm({ ...pf, activo: e.target.checked })} />
Activar el descuento automatico
</label>
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
<div style={{ flex: "1 1 180px" }}>
<label style={S.label}>Minimo de perfumes</label>
<input type="number" min="2" value={pf.minCantidad} onChange={e => setPerfumeComboForm({ ...pf, minCantidad: e.target.value })} style={S.input} placeholder="Ej: 2" />
</div>
<div style={{ flex: "1 1 180px" }}>
<label style={S.label}>Porcentaje de descuento</label>
<input type="number" min="0" max="90" value={pf.descuentoPct} onChange={e => setPerfumeComboForm({ ...pf, descuentoPct: e.target.value })} style={S.input} placeholder="Ej: 10" />
</div>
</div>
<div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
<button onClick={handleSavePerfumeCombo} disabled={perfumeComboSaving} style={{ ...S.btn, padding: "10px 20px", opacity: perfumeComboSaving ? 0.6 : 1 }}>{perfumeComboSaving ? "Guardando..." : "Guardar"}</button>
{perfumeComboForm && <button onClick={() => setPerfumeComboForm(null)} style={{ ...S.btnOutline, padding: "10px 20px" }}>Descartar cambios</button>}
</div>
</div>
); })()}
{(() => {
const comboSearchResults = comboSearch.trim() ? adminProductsList.filter(p => normalizeTxt(getProductName(p)).includes(normalizeTxt(comboSearch))).slice(0, 8) : [];
const comboLineasForm = comboLineasDe(comboForm, adminProductsList);
const sumaLista = comboLineasForm.reduce((a, l) => a + l.precio, 0);
const listaForm = Number(comboForm.precioLista) > 0 ? Number(comboForm.precioLista) : sumaLista;
const ahorroForm = Math.max(listaForm - (Number(comboForm.precioCombo) || 0), 0);
const fotosForm = comboForm.fotos || [];
const chipBtn = { background: "#1a1a1a", color: "#e8ddc0", border: "1px solid #3a3a3a", borderRadius: "14px", padding: "4px 10px", fontSize: "12px", cursor: "pointer" };
return (
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>📦 Combos (perfumes, decants y regalos)</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Armá un pack con productos de la tienda (perfumes completos o decants de 5/10 ml), ponele un precio especial y subí las fotos reales del combo armado. Se muestra en la portada, en la sección <strong>Combos</strong>, y se agrega al carrito de una.</p>
<label style={S.label}>Nombre del combo</label>
<input type="text" value={comboForm.nombre} onChange={e => setComboForm(f => ({ ...f, nombre: e.target.value }))} style={{ ...S.input, marginBottom: "12px" }} placeholder="Ej: Dúo Noche Árabe" />
<label style={S.label}>Tipo de combo</label>
<select value={comboForm.tipo} onChange={e => setComboForm(f => ({ ...f, tipo: e.target.value }))} style={{ ...S.input, marginBottom: "12px" }}>
{COMBO_TIPOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
</select>
<label style={S.label}>Descripción corta (opcional)</label>
<textarea value={comboForm.descripcion} onChange={e => setComboForm(f => ({ ...f, descripcion: e.target.value }))} rows={2} style={{ ...S.input, marginBottom: "12px", fontFamily: "inherit" }} placeholder="Ej: Dos árabes dulces para regalar, en caja de regalo" />
<label style={S.label}>Buscar y agregar productos</label>
<input type="text" value={comboSearch} onChange={e => setComboSearch(e.target.value)} style={{ ...S.input, marginBottom: "8px" }} placeholder="Buscar perfume por nombre..." />
{comboSearchResults.length > 0 && (
<div style={{ background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", marginBottom: "10px", overflow: "hidden" }}>
{comboSearchResults.map(p => (
<div key={p.id} style={{ padding: "8px 12px", fontSize: "13px", borderBottom: "1px solid #2b2b2b", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
<span style={{ flex: "1 1 180px" }}>{getProductName(p)}</span>
<button type="button" style={chipBtn} onClick={() => handleAddComboItem(p.id, 0)}>+ Perfume {formatPrice(getProductPrice(p))}</button>
{Number(p.precioDecant5) > 0 && <button type="button" style={chipBtn} onClick={() => handleAddComboItem(p.id, 5)}>+ Decant 5ml {formatPrice(p.precioDecant5)}</button>}
{Number(p.precioDecant10) > 0 && <button type="button" style={chipBtn} onClick={() => handleAddComboItem(p.id, 10)}>+ Decant 10ml {formatPrice(p.precioDecant10)}</button>}
</div>
))}
</div>
)}
{(comboForm.items || []).length === 0 ? (
<p style={{ color: "#8a8a8a", fontSize: "13px", marginBottom: "12px" }}>Todavía no elegiste productos para este combo.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "6px", marginBottom: "12px" }}>
{(comboForm.items || []).map((it, idx) => { const prod = adminProductsList.find(p => p.id === it.id); const l = prod ? { precio: it.d === 5 ? (Number(prod.precioDecant5) || 0) : it.d === 10 ? (Number(prod.precioDecant10) || 0) : (Number(getProductPrice(prod)) || 0) } : null; return (
<div key={idx} style={{ display: "flex", alignItems: "center", gap: "8px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "6px 10px" }}>
<span style={{ flex: 1, fontSize: "13px" }}>{prod ? ((it.d ? "Decant " + it.d + "ml · " : "") + getProductName(prod)) : "(producto eliminado)"}</span>
<span style={{ fontSize: "12px", color: "#9a9a9a" }}>{l ? formatPrice(l.precio) : ""}</span>
<button type="button" onClick={() => handleRemoveComboItem(idx)} style={{ ...S.btnGray, padding: "4px 8px" }}>✕</button>
</div>
); })}
<div style={{ fontSize: "13px", color: "#bdbdbd", marginTop: "4px" }}>Precio de lista sumado: {formatPrice(sumaLista)}</div>
</div>
)}
<label style={S.label}>Qué más incluye (opcional, texto libre)</label>
<input type="text" value={comboForm.incluye} onChange={e => setComboForm(f => ({ ...f, incluye: e.target.value }))} style={{ ...S.input, marginBottom: "12px" }} placeholder="Ej: Neceser de regalo + tarjeta con dedicatoria" />
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "6px" }}>
<div style={{ flex: "1 1 200px" }}>
<label style={S.label}>Precio especial del combo</label>
<input type="number" value={comboForm.precioCombo} onChange={e => setComboForm(f => ({ ...f, precioCombo: e.target.value }))} style={{ ...S.input }} placeholder="Ej: 95000" />
</div>
<div style={{ flex: "1 1 200px" }}>
<label style={S.label}>Precio de lista tachado (opcional)</label>
<input type="number" value={comboForm.precioLista} onChange={e => setComboForm(f => ({ ...f, precioLista: e.target.value }))} style={{ ...S.input }} placeholder={sumaLista > 0 ? "Si lo dejás vacío: " + sumaLista : "Ej: 120000"} />
</div>
</div>
<div style={{ fontSize: "12.5px", color: ahorroForm > 0 ? "#9ddb9d" : "#9a9a9a", marginBottom: "12px" }}>{!(Number(comboForm.precioCombo) > 0) ? "Poné el precio especial para ver el ahorro." : ahorroForm > 0 ? "Se mostrará: Ahorrás " + formatPrice(ahorroForm) + " (-" + Math.round((ahorroForm / listaForm) * 100) + "%)" : "Sin ahorro visible (el precio del combo no es menor que el de lista)."}</div>
<label style={S.label}>Fotos reales del combo (podés subir varias; la primera es la principal)</label>
<div style={{ display: "flex", gap: "10px", alignItems: "center", marginBottom: "10px", flexWrap: "wrap" }}>
<input type="file" accept="image/*" multiple onChange={e => { handleComboImagesUpload(e.target.files); e.target.value = ""; }} />
{comboUploading && <span style={{ color: "#9a9a9a", fontSize: "13px" }}>Subiendo...</span>}
</div>
{fotosForm.length > 0 && (
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "12px" }}>
{fotosForm.map((u, i) => (
<div key={u + i} style={{ width: "92px", textAlign: "center" }}>
<img src={u} alt={"foto " + (i + 1)} style={{ width: "92px", height: "92px", objectFit: "cover", borderRadius: "8px", border: i === 0 ? "2px solid #d4af37" : "1px solid #2b2b2b" }} />
<div style={{ display: "flex", gap: "4px", justifyContent: "center", marginTop: "4px" }}>
{i !== 0 && <button type="button" onClick={() => handleComboFotoPrincipal(i)} title="Hacer principal" style={{ ...chipBtn, padding: "2px 7px" }}>★</button>}
<button type="button" onClick={() => handleComboFotoQuitar(i)} title="Quitar foto" style={{ ...chipBtn, padding: "2px 7px" }}>✕</button>
</div>
{i === 0 && <div style={{ fontSize: "10px", color: "#d4af37", fontWeight: 700 }}>PRINCIPAL</div>}
</div>
))}
</div>
)}
<div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "12px" }}>
<div style={{ flex: "1 1 200px" }}>
<label style={S.label}>Etiqueta destacada (opcional)</label>
<input type="text" value={comboForm.etiqueta} onChange={e => setComboForm(f => ({ ...f, etiqueta: e.target.value }))} style={{ ...S.input }} placeholder="Ej: Más vendido, Edición Navidad" />
</div>
<div style={{ flex: "1 1 140px" }}>
<label style={S.label}>Orden (1 = primero)</label>
<input type="number" value={comboForm.orden} onChange={e => setComboForm(f => ({ ...f, orden: e.target.value }))} style={{ ...S.input }} placeholder="Opcional" />
</div>
</div>
<div style={{ display: "flex", gap: "20px", flexWrap: "wrap", marginBottom: "16px", fontSize: "14px" }}>
<label style={{ display: "flex", gap: "8px", alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={!!comboForm.envioGratis} onChange={e => setComboForm(f => ({ ...f, envioGratis: e.target.checked }))} /> 🚚 Envío gratis a todo el país</label>
<label style={{ display: "flex", gap: "8px", alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={!!comboForm.agotado} onChange={e => setComboForm(f => ({ ...f, agotado: e.target.checked }))} /> Agotado (se ve pero no se puede comprar)</label>
</div>
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
<button onClick={handleSaveCombo} disabled={comboSaving || comboUploading} style={{ ...S.btn, padding: "10px 20px", opacity: comboSaving || comboUploading ? 0.6 : 1 }}>{comboSaving ? "Guardando..." : (editingComboId ? "Guardar cambios" : "Crear combo")}</button>
{(editingComboId || comboForm.nombre || (comboForm.items || []).length > 0) && <button onClick={handleCancelComboEdit} style={{ ...S.btnOutline, padding: "10px 20px" }}>{editingComboId ? "Cancelar edición" : "Limpiar formulario"}</button>}
</div>
<h3 style={{ marginTop: "24px", marginBottom: "16px" }}>Combos existentes ({combos.length})</h3>
{combos.length === 0 ? (
<p style={{ color: "#7a7a7a" }}>Todavía no armaste ningún combo.</p>
) : (
[...combos].sort((x, y) => (Number(x.orden) || 999) - (Number(y.orden) || 999)).map(c => {
const lns = comboLineasDe(c, adminProductsList);
const fts = comboFotosDe(c, lns);
const tipoL = (COMBO_TIPOS.find(([k]) => k === (c.tipo || "perfumes")) || [0, "Perfumes"])[1];
return (
<div key={c.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap", opacity: c.activo ? 1 : 0.55 }}>
{fts[0] && <img src={fts[0]} alt={c.nombre} style={{ width: "60px", height: "60px", objectFit: "cover", borderRadius: "8px" }} />}
<div style={{ flex: 1, minWidth: "180px" }}>
<strong>{c.nombre}</strong>
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>{tipoL} · {comboItemsDe(c).length} productos · {fts.length} foto{fts.length === 1 ? "" : "s"} · {formatPrice(c.precioCombo)}</div>
<div style={{ fontSize: "11px", fontWeight: "700" }}><span style={{ color: c.activo ? "#9ddb9d" : "#e0b84a" }}>{c.activo ? "ACTIVO" : "PAUSADO"}</span>{c.agotado ? <span style={{ color: "#ff8a8a" }}> · AGOTADO</span> : null}{c.envioGratis ? <span style={{ color: "#9ddb9d" }}> · ENVÍO GRATIS</span> : null}</div>
</div>
<button onClick={() => handleEditCombo(c)} style={{ ...S.btnOutline, padding: "8px 14px", fontSize: "13px" }}>Editar</button>
<button onClick={() => handleDuplicarCombo(c)} style={{ ...S.btnOutline, padding: "8px 14px", fontSize: "13px" }}>Duplicar</button>
<button onClick={() => handleToggleComboAgotado(c)} style={{ ...S.btnOutline, padding: "8px 14px", fontSize: "13px" }}>{c.agotado ? "Hay stock" : "Marcar agotado"}</button>
<button onClick={() => handleToggleCombo(c)} style={{ ...S.btnOutline, padding: "8px 14px", fontSize: "13px" }}>{c.activo ? "Pausar" : "Activar"}</button>
<button onClick={() => handleDeleteCombo(c.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontSize: "13px" }}>Eliminar</button>
</div>
); })
)}
</div>
); })()}
</>
)}
{adminTab === "marketing" && adminSub.marketing === "contactos" && (
<>
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>📧 Suscriptores al newsletter ({emailSubs.length})</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Emails que dejaron en el pie del sitio, ademas de la Lista VIP de WhatsApp. Exportalos para mandarles novedades por email.</p>
<button onClick={exportNewsletterToCSV} style={{ ...S.btnOutline, marginBottom: "16px" }}>⬇ Exportar CSV</button>
{emailSubs.length === 0 ? (
<p style={{ color: "#9a9a9a", fontSize: "13px" }}>Todavia no hay suscriptores.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "260px", overflowY: "auto" }}>
{emailSubs.map(s => (
<div key={s.id} style={{ display: "flex", alignItems: "center", gap: "10px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "8px 12px" }}>
<span style={{ flex: 1, fontSize: "13px" }}>{s.email || s.id}</span>
<button onClick={() => handleDeleteNewsletterSub(s.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", fontSize: "12px" }}>Eliminar</button>
</div>
))}
</div>
)}
</div>
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>📱 Contactos de WhatsApp del popup ({popupContacts.length})</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Numeros que dejaron a cambio del cupon de bienvenida. Exportalos para avisarles ofertas y eventos por WhatsApp.</p>
<button onClick={exportPopupContactsToCSV} style={{ ...S.btnOutline, marginBottom: "16px" }}>⬇ Exportar CSV</button>
{popupContacts.length === 0 ? (
<p style={{ color: "#9a9a9a", fontSize: "13px" }}>Todavia no hay contactos.</p>
) : (
<div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "260px", overflowY: "auto" }}>
{popupContacts.map(c => (
<div key={c.id} style={{ display: "flex", alignItems: "center", gap: "10px", background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "8px 12px" }}>
<span style={{ flex: 1, fontSize: "13px" }}>{c.telefono || c.id}</span>
<button onClick={() => handleDeletePopupContact(c.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", fontSize: "12px" }}>Eliminar</button>
</div>
))}
</div>
)}
</div>
</>
)}
{adminTab === "marketing" && adminSub.marketing === "puntos" && (
<>
<div style={{ marginTop: "40px" }}>
<h2 style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>🎁 Clientes con crédito de puntos sin usar</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Clientes logueados con 300 puntos o más ($10.000+ de descuento) sin canjear. El nombre y WhatsApp se guardan solo si el cliente compró después de este cambio; los que compraron antes van a ir apareciendo con sus datos a medida que vuelvan a comprar.</p>
{customersWithPoints.length === 0 ? (
<p style={{ color: "#9a9a9a" }}>Por ahora no hay clientes con credito de puntos sin usar.</p>
) : (
customersWithPoints.map(c => (
<div key={c.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" }}>
<div style={{ flex: 1, minWidth: "180px" }}>
<strong>{c.nombre || "Cliente sin nombre guardado"}</strong>
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>{c.telefono ? `WhatsApp: ${c.telefono}` : "Sin WhatsApp guardado"}{c.email ? ` · ${c.email}` : ""}</div>
<div style={{ color: "#d4af37", fontSize: "13px", fontWeight: "700" }}>{c.puntos} puntos = {formatPrice(pointsToDiscount(c.puntos))} de descuento</div>
{c.recordatorioEnviado && <div style={{ color: "#9ddb9d", fontSize: "11px" }}>Ya se le mando un recordatorio</div>}
</div>
{c.telefono ? (
<button
onClick={() => {
const monto = pointsToDiscount(c.puntos);
const msg = "Hola" + (c.nombre ? " " + c.nombre : "") + "! 💛 Te escribimos de Esencia Perfumeria: tenes " + formatPrice(monto) + " de descuento acumulado por tus puntos, todavia sin usar. Lo podes canjear en tu proximo pedido junto con el resto del catalogo. Te esperamos!";
window.open("https://api.whatsapp.com/send?phone=" + c.telefono.replace(/\D/g, "") + "&text=" + encodeURIComponent(msg), "_blank");
updateDoc(doc(db, "puntosClientes", c.id), { recordatorioEnviado: serverTimestamp() }).catch(e => console.error("RECORDATORIO_MARK_ERROR", e));
}}
style={{ background: "#25D366", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontSize: "13px", fontWeight: "700" }}
>
💬 Recordar por WhatsApp
</button>
) : (
<span style={{ color: "#7a7a7a", fontSize: "12px" }}>Todavia no tiene WhatsApp guardado</span>
)}
</div>
))
)}
</div>
</>
)}
{adminTab === "marketing" && adminSub.marketing === "carritos" && (
<>
<div style={{ marginTop: "40px" }}>
<h2 style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>🛒 Carritos abandonados</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Clientes (con cuenta o visitantes que dejaron su WhatsApp en el carrito) que agregaron productos hace mas de {ABANDONED_CART_HOURS} horas y todavia no compraron. En los clientes con cuenta, el nombre y WhatsApp se guardan solo si ya compraron alguna vez.</p>
{abandonedCartsList.length === 0 ? (
<p style={{ color: "#9a9a9a" }}>Por ahora no hay carritos abandonados.</p>
) : (
<>
<p style={{ color: "#d4af37", fontWeight: "700", marginBottom: "12px" }}>{formatPrice(abandonedCartsList.reduce((a, c) => a + c.total, 0))} esperando en {abandonedCartsList.length} carrito{abandonedCartsList.length > 1 ? "s" : ""}</p>
{abandonedCartsList.map(c => (
<div key={c.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" }}>
<div style={{ flex: 1, minWidth: "220px" }}>
<strong>{c.nombre || "Cliente sin nombre guardado"}</strong>{c.esVisitante && <span style={{ marginLeft: 8, fontSize: 11, color: "#d4af37", border: "1px solid #d4af37", borderRadius: 10, padding: "1px 7px" }}>sin cuenta</span>}
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>{c.telefono ? `WhatsApp: ${c.telefono}` : "Sin WhatsApp guardado"}{c.email ? ` · ${c.email}` : ""}</div>
<div style={{ color: "#9a9a9a", fontSize: "12px", marginTop: "2px" }}>{c.carrito.length} producto{c.carrito.length > 1 ? "s" : ""} · {formatHoursAgo(c.hoursAgo)}</div>
<div style={{ color: "#d4af37", fontSize: "13px", fontWeight: "700" }}>{formatPrice(c.total)}</div>
{c.recordatorioEnviado && <div style={{ color: "#9ddb9d", fontSize: "11px" }}>Ya se le mando un recordatorio</div>}
</div>
{c.telefono ? (
<button
onClick={() => {
const itemsTxt = c.carrito.slice(0, 4).map(i => (i.nombre || "Producto") + (i.qty > 1 ? " x" + i.qty : "")).join(", ") + (c.carrito.length > 4 ? "..." : "");
const msg = "Hola" + (c.nombre ? " " + c.nombre : "") + "! 💛 Te escribimos de Esencia Perfumeria porque vimos que dejaste en tu carrito " + itemsTxt + " sin terminar la compra. Si tenes alguna duda te ayudamos a resolverla, o si queres avanzar te lo dejamos reservado. Te dejamos el link para retomarlo: https://www.esenciaperfumeria.com.ar";
window.open("https://api.whatsapp.com/send?phone=" + c.telefono.replace(/\D/g, "") + "&text=" + encodeURIComponent(msg), "_blank");
updateDoc(doc(db, c.coleccion || "carritosClientes", c.docId || c.id), { recordatorioEnviado: serverTimestamp() }).catch(e => console.error("CARRITO_RECORDATORIO_ERROR", e));
}}
style={{ background: "#25D366", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontSize: "13px", fontWeight: "700" }}
>
💬 Recordar por WhatsApp
</button>
) : (
<span style={{ color: "#7a7a7a", fontSize: "12px" }}>Todavia no tiene WhatsApp guardado</span>
)}
</div>
))}
</>
)}
</div>
</>
)}
{adminTab === "clientes" && adminSub.clientes === "resenas" && (
<>
{(() => {
const resenasPendientes = resenas.filter(r => r.estado === "pendiente");
return (
<div style={{ marginTop: "48px" }}>
<h3 style={{ marginBottom: "6px" }}>📝 Reseñas pendientes de aprobación ({resenasPendientes.length})</h3>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Las dejaron los clientes desde el link "/opinar". No se muestran en la web hasta que las publiques.</p>
{resenasPendientes.length === 0 ? (
<p style={{ color: "#7a7a7a" }}>No hay reseñas esperando aprobación.</p>
) : (
resenasPendientes.map(r => (
<div key={r.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "flex-start", flexWrap: "wrap" }}>
{r.foto && (<img src={r.foto} alt={r.nombre} style={{ width: "80px", height: "80px", borderRadius: "10px", objectFit: "cover" }} />)}
<div style={{ flex: 1, minWidth: "200px" }}>
<strong>{r.nombre}</strong> {r.ciudad && <span style={{ color: "#9a9a9a" }}> - {r.ciudad}</span>}
<div style={{ color: "#d4af37" }}>{"★".repeat(r.estrellas || 5)}{"☆".repeat(5 - (r.estrellas || 5))}</div>
<div style={{ color: "#bdbdbd", fontSize: "13px", marginTop: "4px" }}>{r.texto}</div>
</div>
<div style={{ display: "flex", gap: "8px" }}>
<button onClick={() => handlePublishResena(r.id)} style={{ background: "#1e7a3d", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontWeight: "700" }}>✅ Publicar</button>
<button onClick={() => handleRejectResena(r.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer" }}>❌ Rechazar</button>
</div>
</div>
))
)}
</div>
);
})()}
<div style={{ marginTop: "40px" }}>
<h3 style={{ marginBottom: "6px" }}>📮 Pedir opinión a un cliente</h3>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Genera un mensaje de WhatsApp con el link para que el cliente deje su opinión sobre la atención y la entrega (con foto de su perfume). La reseña no se publica sola: la revisas vos antes en "Reseñas pendientes de aprobación".</p>
<div style={S.adminCard}>
<label style={S.label}>Nombre del cliente (opcional, precarga el formulario)</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Maria Gomez" value={reviewRequestName} onChange={e => setReviewRequestName(e.target.value)} />
<label style={S.label}>WhatsApp del cliente (opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: 2914261941 (si lo dejas vacio, elegis el contacto en WhatsApp)" value={reviewRequestPhone} onChange={e => setReviewRequestPhone(e.target.value)} />
<button
onClick={() => {
const link = window.location.origin + "/opinar" + (reviewRequestName.trim() ? ("?nombre=" + encodeURIComponent(reviewRequestName.trim())) : "");
const msg = "Hola" + (reviewRequestName.trim() ? " " + reviewRequestName.trim() : "") + "! Gracias por tu compra en Esencia Perfumeria 💛 Nos encantaria conocer tu opinion sobre la atencion y la entrega de tu pedido. Nos ayudarias muchisimo si nos dejas tu reseña (con una foto de tu perfume) aca: " + link + " Y si tenes un minuto, tambien nos ayudas dejando tu opinion en Google: " + GOOGLE_REVIEW_URL;
const phone = reviewRequestPhone.replace(/\D/g, "");
window.open("https://api.whatsapp.com/send?phone=" + phone + "&text=" + encodeURIComponent(msg), "_blank");
}}
style={{ ...S.btn, width: "100%", padding: "10px", background: "#25D366", color: "#fff", border: "none" }}
>
💬 Enviar pedido de opinión por WhatsApp
</button>
</div>
</div>
<h3 style={{ marginTop: "48px", marginBottom: "16px" }}>Todas las reseñas ({resenas.length})</h3>
<div style={S.adminCard}>
<label style={S.label}>Nombre del cliente *</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Maria Gomez" value={resenaForm.nombre} onChange={e => setResenaForm(f => ({ ...f, nombre: e.target.value }))} />
<label style={S.label}>Ciudad</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Bahia Blanca" value={resenaForm.ciudad} onChange={e => setResenaForm(f => ({ ...f, ciudad: e.target.value }))} />
<label style={S.label}>Calificacion</label>
<select style={{ ...S.input, marginBottom: "16px" }} value={resenaForm.estrellas} onChange={e => setResenaForm(f => ({ ...f, estrellas: e.target.value }))}>
<option value="5">5 estrellas</option>
<option value="4">4 estrellas</option>
<option value="3">3 estrellas</option>
<option value="2">2 estrellas</option>
<option value="1">1 estrella</option>
</select>
<label style={S.label}>Comentario real del cliente *</label>
<textarea style={{ ...S.input, marginBottom: "16px", minHeight: "80px", fontFamily: "inherit" }} placeholder="Ej: Excelente atencion, llego en un dia y el perfume es original." value={resenaForm.texto} onChange={e => setResenaForm(f => ({ ...f, texto: e.target.value }))} />
<label style={S.label}>Foto real del cliente (opcional)</label>
<input type="file" accept="image/*" onChange={e => handleResenaImageUpload(e.target.files[0])} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{resenaUploading && <p style={{ color: "#d4af37" }}>Subiendo foto...</p>}
{resenaForm.foto && (
<div style={{ marginBottom: "8px" }}>
<img src={resenaForm.foto} alt="preview" style={{ width: "70px", height: "70px", borderRadius: "50%", objectFit: "cover" }} />
</div>
)}
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="O pega el link de la foto que te envio el cliente" value={resenaForm.foto} onChange={e => setResenaForm(f => ({ ...f, foto: e.target.value }))} />
<button onClick={handleAddResena} disabled={resenaSaving} style={{ ...S.btn, width: "100%", padding: "10px" }}>{resenaSaving ? "Guardando..." : "Agregar Resena"}</button>
</div>
{resenas.map(r => (
<div key={r.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "center", opacity: r.estado === "pendiente" ? 0.6 : 1 }}>
<div style={{ flex: 1 }}>
<strong>{r.nombre}</strong> {r.ciudad && <span style={{ color: "#9a9a9a" }}> - {r.ciudad}</span>}
<span style={{ marginLeft: "8px", fontSize: "11px", fontWeight: "700", color: r.estado === "pendiente" ? "#e0b84a" : "#9ddb9d" }}>{r.estado === "pendiente" ? "PENDIENTE" : "PUBLICADA"}</span>
<div style={{ color: "#d4af37" }}>{"★".repeat(r.estrellas || 5)}{"☆".repeat(5 - (r.estrellas || 5))}</div>
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>{r.texto}</div>
</div>
<button onClick={() => handleDeleteResena(r.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer" }}>Eliminar</button>
</div>
))}
</>
)}
{adminTab === "clientes" && adminSub.clientes === "stock" && (() => {
const prodDe = (a) => products.find(x => x.id === a.productId);
const listo = (a) => { const pr = prodDe(a); return a.estado !== "contactado" && !!pr && getProductDisp(pr) === "stock" && Number(getProductPrice(pr)) > 0; };
const listos = avisosStock.filter(listo);
const resto = avisosStock.filter(a => !listo(a)).sort((x, y) => (x.estado === "contactado" ? 1 : 0) - (y.estado === "contactado" ? 1 : 0));
const grupos = {};
listos.forEach(a => { (grupos[a.productId] = grupos[a.productId] || []).push(a); });
const linkAviso = (a) => {
const pr = prodDe(a);
const d = waNumero(a.telefono) || String(a.telefono || "").replace(/\D/g, "");
const url = window.location.origin + (pr ? productUrl(pr) : "");
return "https://api.whatsapp.com/send?phone=" + d + "&text=" + encodeURIComponent("Hola! Te escribo de Esencia Perfumeria porque volvió el stock de " + (a.productName || "tu perfume") + " que estabas esperando. Podés verlo acá: " + url);
};
const tarjeta = (a) => (
<div key={a.id} style={{ ...S.adminCard, marginBottom: "10px", display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap", opacity: a.estado === "contactado" ? 0.55 : 1 }}>
<div style={{ flex: 1, minWidth: "200px" }}>
<strong>{a.productName || "Producto"}</strong>
<div style={{ color: "#bdbdbd", fontSize: "13px" }}>WhatsApp: {a.telefono}{a.email ? " · " + a.email : ""}</div>
<div style={{ color: a.estado === "contactado" ? "#9ddb9d" : "#e0b84a", fontSize: "12px", fontWeight: "700" }}>{a.estado === "contactado" ? "Ya avisado" : "Pendiente de avisar"}</div>
</div>
<a href={linkAviso(a)} target="_blank" rel="noreferrer" onClick={() => { if (a.estado !== "contactado") handleMarkAvisoContacted(a.id); }} style={{ background: "#25D366", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", textDecoration: "none", fontSize: "13px", fontWeight: 700 }}>💬 Avisar por WhatsApp</a>
{a.estado !== "contactado" && <button onClick={() => handleMarkAvisoContacted(a.id)} style={{ ...S.btnOutline, padding: "8px 14px", fontSize: "13px" }}>Marcar avisado</button>}
<button onClick={() => handleDeleteAviso(a.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer" }}>Eliminar</button>
</div>
);
return (
<>
<div style={{ marginTop: "40px" }}>
<h2 style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>🔔 Avisos de "Volvió el Stock"</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Los clientes que dejaron su WhatsApp para que les avises cuando vuelva un producto. Apenas el producto pasa a "En stock", aparece abajo en verde con el mensaje listo para mandar.</p>
{avisosStock.length === 0 && <p style={{ color: "#9a9a9a" }}>Todavia no hay clientes esperando un aviso de stock.</p>}
{listos.length > 0 && (
<div style={{ marginBottom: "26px" }}>
<h3 style={{ color: "#25D366", margin: "0 0 10px" }}>✅ Ya volvieron: avisales ahora ({listos.length})</h3>
{Object.values(grupos).map(g => (
<div key={g[0].productId} style={{ marginBottom: "14px" }}>
<div style={{ color: "#fff", fontWeight: 700, marginBottom: "6px" }}>{g[0].productName || getProductName(prodDe(g[0]))} · {g.length} cliente{g.length === 1 ? "" : "s"}</div>
{g.map(tarjeta)}
</div>
))}
</div>
)}
{resto.length > 0 && (
<div>
<h3 style={{ color: "#bdbdbd", margin: "0 0 10px" }}>⏳ Esperando que vuelva el producto / ya avisados ({resto.length})</h3>
{resto.map(tarjeta)}
</div>
)}
</div>
</>
);
})()}
{adminTab === "contenido" && (
<>
<div style={{ marginTop: "40px" }}>
<h2 style={{ color: "#d4af37", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>📝 Blog</h2>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginTop: 0, marginBottom: "16px" }}>Notas para atraer busquedas en Google (guias de compra, notas olfativas, comparativas, etc). Una nota queda como borrador (no se ve en el sitio) hasta que la publiques.</p>
<div style={S.adminCard}>
<label style={S.label}>Titulo</label>
<input type="text" value={blogForm.titulo} onChange={e => setBlogForm({ ...blogForm, titulo: e.target.value })} style={{ ...S.input, marginBottom: "12px" }} placeholder="Ej: Como elegir tu perfume ideal" />
<label style={S.label}>URL de la nota{editingBlogSlug ? " (no se puede cambiar)" : " (se genera sola si la dejas vacia)"}</label>
<input type="text" value={editingBlogSlug || blogForm.slug} disabled={!!editingBlogSlug} onChange={e => setBlogForm({ ...blogForm, slug: e.target.value })} style={{ ...S.input, marginBottom: "4px", opacity: editingBlogSlug ? 0.6 : 1 }} placeholder="como-elegir-tu-perfume-ideal" />
<p style={{ color: "#7a7a7a", fontSize: "12px", marginTop: 0, marginBottom: "12px" }}>esenciaperfumeria.com.ar/blog/{editingBlogSlug || slugify(blogForm.slug || blogForm.titulo) || "..."}</p>
<label style={S.label}>Resumen (para Google y la vista previa al compartir)</label>
<textarea value={blogForm.resumen} onChange={e => setBlogForm({ ...blogForm, resumen: e.target.value })} style={{ ...S.input, marginBottom: "12px", minHeight: "60px" }} placeholder="1 o 2 frases resumiendo la nota (hasta 160 caracteres aprox)" maxLength={220} />
<label style={S.label}>Categoria</label>
<select value={blogForm.categoria} onChange={e => setBlogForm({ ...blogForm, categoria: e.target.value })} style={{ ...S.input, marginBottom: "12px" }}>
<option value="guia-compra">Guia de compra / regalo</option>
<option value="notas-olfativas">Notas olfativas / educativo</option>
<option value="arabes-vs-disenador">Arabes vs disenador</option>
<option value="cuidado-duracion">Cuidado y duracion</option>
</select>
<label style={S.label}>Imagen de portada</label>
<div style={{ display: "flex", gap: "10px", alignItems: "center", marginBottom: "12px", flexWrap: "wrap" }}>
<input type="file" accept="image/*" onChange={e => handleBlogImageUpload(e.target.files[0])} />
{blogUploading && <span style={{ color: "#9a9a9a", fontSize: "13px" }}>Subiendo...</span>}
{blogForm.imagen && <img src={blogForm.imagen} alt="preview" style={{ width: "70px", height: "70px", objectFit: "cover", borderRadius: "8px" }} />}
</div>
<label style={S.label}>Contenido</label>
<textarea value={blogForm.contenido} onChange={e => setBlogForm({ ...blogForm, contenido: e.target.value })} style={{ ...S.input, marginBottom: "12px", minHeight: "220px", fontFamily: "inherit" }} placeholder="Escribi la nota. Deja una linea en blanco entre parrafos." />
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer", marginBottom: "14px" }}>
<input type="checkbox" checked={!!blogForm.publicado} onChange={e => setBlogForm({ ...blogForm, publicado: e.target.checked })} />
Publicada (visible en el sitio)
</label>
<div style={{ display: "flex", gap: "10px" }}>
<button onClick={handleSaveBlogPost} disabled={blogSaving} style={{ ...S.btn, padding: "10px 20px", opacity: blogSaving ? 0.6 : 1 }}>{blogSaving ? "Guardando..." : (editingBlogSlug ? "Guardar cambios" : "Crear nota")}</button>
{editingBlogSlug && <button onClick={handleCancelBlogEdit} style={{ ...S.btnOutline, padding: "10px 20px" }}>Cancelar edicion</button>}
</div>
</div>
<h3 style={{ marginTop: "24px", marginBottom: "16px" }}>Notas existentes ({blogPosts.length})</h3>
{blogPosts.length === 0 ? (
<p style={{ color: "#7a7a7a" }}>Todavia no hay notas cargadas.</p>
) : (
blogPosts.map(b => (
<div key={b.id} style={{ ...S.adminCard, marginBottom: "12px", display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" }}>
{b.imagen && <img src={b.imagen} alt={b.titulo} style={{ width: "70px", height: "70px", objectFit: "cover", borderRadius: "8px" }} />}
<div style={{ flex: 1, minWidth: "180px" }}>
<div style={{ fontWeight: "bold" }}>{b.titulo}</div>
<div style={{ color: "#9a9a9a", fontSize: "12px" }}>/blog/{b.id}</div>
<span style={{ fontSize: "12px", fontWeight: "700", color: b.publicado ? "#9ddb9d" : "#e0b84a" }}>{b.publicado ? "Publicada" : "Borrador"}</span>
</div>
<button onClick={() => handleTogglePublishBlogPost(b)} style={{ background: b.publicado ? "#5a5a5a" : "#1e7a3d", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontWeight: "700" }}>{b.publicado ? "Pasar a borrador" : "Publicar"}</button>
<button onClick={() => handleEditBlogPost(b)} style={{ background: "#d4af37", color: "#000", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer", fontWeight: "bold" }}>Editar</button>
<button onClick={() => handleDeleteBlogPost(b.id)} style={{ background: "#cc0000", color: "#fff", border: "none", padding: "8px 14px", borderRadius: "6px", cursor: "pointer" }}>Eliminar</button>
</div>
))
)}
</div>
</>
)}
{adminTab === "herramientas" && (
<>
<div style={{ ...S.adminCard, marginBottom: "24px" }}>
<h3 style={{ margin: "0 0 6px" }}>🖼️ Migrar fotos antiguas de Imgur a Cloudinary</h3>
<p style={{ margin: "0 0 16px", color: "#bdbdbd", fontSize: "13px" }}>Las fotos nuevas ya se suben a Cloudinary automaticamente. Esto busca los productos que todavia tienen alguna foto vieja alojada en Imgur y las pasa a Cloudinary, actualizando el producto para que quede con el link nuevo (no rompe nada mientras tanto: las fotos de Imgur siguen funcionando igual hasta que se migran).</p>
{productsWithImgur.length === 0 ? (
<p style={{ color: "#9ddb9d", fontSize: "13px", fontWeight: "600" }}>✓ Ya no queda ninguna foto en Imgur, todo el catalogo esta en Cloudinary.</p>
) : (
<>
<p style={{ color: "#e0b84a", fontSize: "13px", fontWeight: "700", marginBottom: "12px" }}>{productsWithImgur.length} producto{productsWithImgur.length > 1 ? "s" : ""} con fotos todavia en Imgur.</p>
<button onClick={handleMigrateImgurImages} disabled={imgurMigrating} style={{ ...S.btn, padding: "10px 20px", opacity: imgurMigrating ? 0.6 : 1 }}>
{imgurMigrating ? `Migrando... ${imgurMigrationProgress.done}/${imgurMigrationProgress.total}` : `Migrar ${productsWithImgur.length} producto${productsWithImgur.length > 1 ? "s" : ""} ahora`}
</button>
</>
)}
{imgurMigrationLog.length > 0 && (
<div style={{ marginTop: "16px", maxHeight: "260px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "6px" }}>
{imgurMigrationLog.slice().reverse().map((r, i) => (
<div key={r.id + "-" + i} style={{ background: "#0f0f0f", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "8px 12px", fontSize: "12.5px" }}>
<span style={{ color: r.ok ? "#9ddb9d" : "#cc6666", fontWeight: "700" }}>{r.ok ? "✓" : "✗"} {r.nombre}</span>
{r.ok ? <span style={{ color: "#9a9a9a" }}> — {r.campos} foto{r.campos > 1 ? "s" : ""} migrada{r.campos > 1 ? "s" : ""}</span> : <span style={{ color: "#cc6666" }}> — {r.error}</span>}
</div>
))}
</div>
)}
</div>
</>
)}
</div>
</div>
);
}

const BLOG_CATEGORIA_LABELS = { "guia-compra": "Guía de compra", "notas-olfativas": "Notas olfativas", "arabes-vs-disenador": "Árabes vs. diseñador", "cuidado-duracion": "Cuidado y duración" };

if (page === "blog") {
const volverInicio = () => { setPage("home"); window.history.pushState({}, "", "/"); };
const abrirPost = (b) => { setSelectedBlogPost(b); setPage("blogPost"); window.history.pushState({}, "", "/blog/" + b.id); window.scrollTo(0, 0); };
const publicados = blogPosts.filter(b => b.publicado);
return (
<div style={{ ...S.body, minHeight: "100vh" }}>
<div style={{ ...S.nav, justifyContent: "space-between" }}>
<a href="/" onClick={(e) => { e.preventDefault(); volverInicio(); }} style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "22px", fontWeight: 800, textDecoration: "none" }}>Esencia Perfumeria</a>
<button onClick={volverInicio} style={S.btnOutline}>Volver a la tienda</button>
</div>
<div style={{ maxWidth: "1000px", margin: "0 auto", padding: "36px 20px 60px" }}>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(24px, 4vw, 34px)", marginBottom: "8px" }}>Blog de Esencia Perfumeria</h1>
<p style={{ color: "#9a9a9a", marginBottom: "32px" }}>Guías de compra, notas olfativas y consejos para elegir y cuidar tu perfume.</p>
{publicados.length === 0 ? (
<p style={{ color: "#9a9a9a" }}>Todavía no hay notas publicadas. Volvé pronto.</p>
) : (
<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "20px" }}>
{publicados.map(b => (
<a key={b.id} href={"/blog/" + b.id} onClick={(e) => { e.preventDefault(); abrirPost(b); }} style={{ textDecoration: "none", color: "inherit", background: "#161616", border: "1px solid #2b2b2b", borderRadius: "10px", overflow: "hidden", display: "flex", flexDirection: "column" }}>
{b.imagen && <img src={b.imagen} alt={b.titulo} loading="lazy" style={{ width: "100%", height: "160px", objectFit: "cover" }} />}
<div style={{ padding: "16px" }}>
<span style={{ color: "#d4af37", fontSize: "11px", fontWeight: "700", textTransform: "uppercase" }}>{BLOG_CATEGORIA_LABELS[b.categoria] || "Nota"}</span>
<h3 style={{ color: "#fff", fontSize: "17px", margin: "6px 0" }}>{b.titulo}</h3>
<p style={{ color: "#9a9a9a", fontSize: "13px", margin: 0 }}>{b.resumen}</p>
</div>
</a>
))}
</div>
)}
</div>
</div>
);
}

if (page === "blogPost") {
const volverBlog = () => { setPage("blog"); setSelectedBlogPost(null); window.history.pushState({}, "", "/blog"); };
const irHome = () => { setPage("home"); window.history.pushState({}, "", "/"); };
const b = selectedBlogPost;
const parrafos = b ? String(b.contenido || "").split(/\n\s*\n/).map(s => s.trim()).filter(Boolean) : [];
return (
<div style={{ ...S.body, minHeight: "100vh" }}>
<div style={{ ...S.nav, justifyContent: "space-between" }}>
<a href="/" onClick={(e) => { e.preventDefault(); irHome(); }} style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "22px", fontWeight: 800, textDecoration: "none" }}>Esencia Perfumeria</a>
<button onClick={volverBlog} style={S.btnOutline}>Volver al blog</button>
</div>
{!b ? (
<div style={{ maxWidth: "760px", margin: "0 auto", padding: "60px 20px", color: "#9a9a9a", textAlign: "center" }}>Cargando nota...</div>
) : (
<div style={{ maxWidth: "760px", margin: "0 auto", padding: "36px 20px 60px", color: "#e8ddc0", lineHeight: "1.7" }}>
<span style={{ color: "#d4af37", fontSize: "12px", fontWeight: "700", textTransform: "uppercase" }}>{BLOG_CATEGORIA_LABELS[b.categoria] || "Nota"}</span>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(24px, 4vw, 34px)", margin: "6px 0 18px" }}>{b.titulo}</h1>
{b.imagen && <img src={b.imagen} alt={b.titulo} style={{ width: "100%", maxHeight: "360px", objectFit: "cover", borderRadius: "10px", marginBottom: "24px" }} />}
{parrafos.map((p, i) => <p key={i}>{p}</p>)}
</div>
)}
</div>
);
}

if (page === "confianza") {
const volverInicio = () => { setPage("home"); window.history.pushState({}, "", "/"); window.scrollTo(0, 0); };
const irDevol = (e) => { e.preventDefault(); setPage("devoluciones"); window.history.pushState({}, "", "/devoluciones"); window.scrollTo(0, 0); };
const tarjetas = [
["✔", "Perfumes 100% originales", "Todo lo que vendemos es original. Si tenés dudas sobre un perfume en particular, escribinos por WhatsApp y te contamos lo que necesites saber antes de comprar."],
["🔒", "Pago seguro", "Con tarjeta de débito o crédito pagás en la plataforma segura de Nave o Mercado Pago (en cuotas con crédito; el interés lo calcula tu banco). También podés pagar por transferencia, o en efectivo retirando en persona en Bahía Blanca, coordinando por WhatsApp, con " + TRANSFERENCIA_PCT + "% de descuento."],
["🚚", "Envíos a todo el país", "Envío gratis dentro de Bahía Blanca. A todo el país el envío es gratis en compras desde " + formatPrice(ENVIO_GRATIS_PAIS) + " (con el descuento ya aplicado); por debajo de ese monto coordinamos el costo por WhatsApp."],
["📍", "Retiro en persona en Bahía Blanca", "Si estás en Bahía Blanca podés retirar tu pedido. Coordinamos el día y la dirección de retiro por WhatsApp. El pago en efectivo es solo con retiro en persona."],
["🔄", "Cambios y devoluciones", "Tenés 10 días corridos para arrepentirte de tu compra (Ley 24.240), con el perfume sin abrir, sin usar y con su envase original. Y si llega dañado, roto o distinto al que pediste, te lo cambiamos o te devolvemos el dinero sin cargo."],
["💬", "Atención real por WhatsApp", "Te respondemos antes y después de comprar: para ayudarte a elegir, seguir tu pedido o resolver cualquier problema."],
];
const preguntas = [
["¿Cuánto tarda en llegar mi pedido?", "Los productos que dicen \"En Stock\" se entregan de inmediato. Los que dicen \"Por Pedido\" muestran en su tarjeta cuántos días hábiles tardan en llegar."],
["¿Puedo pagar en cuotas?", "Sí: con tarjeta de crédito podés pagar en cuotas a través de Nave o Mercado Pago. El interés lo calcula tu banco."],
["¿Cómo sigo mi pedido?", "Escribinos por WhatsApp con tu número de pedido y te contamos en qué estado está."],
];
return (
<div style={{ ...S.body, minHeight: "100vh" }}>
<div style={{ ...S.nav, justifyContent: "space-between" }}>
<a href="/" onClick={(e) => { e.preventDefault(); volverInicio(); }} style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "22px", fontWeight: 800, textDecoration: "none" }}>Esencia Perfumeria</a>
<button onClick={volverInicio} style={S.btnOutline}>Volver a la tienda</button>
</div>
<div style={{ maxWidth: "900px", margin: "0 auto", padding: "36px 20px 60px", color: "#e8ddc0", lineHeight: "1.65" }}>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(26px, 4.5vw, 38px)", marginBottom: "8px", textAlign: "center" }}>Comprá con confianza</h1>
<p style={{ textAlign: "center", color: "#bdbdbd", margin: "0 auto 10px", maxWidth: "640px" }}>Todo lo que tenés que saber antes de comprar en Esencia Perfumería, de Bahía Blanca para todo el país.</p>
{avgRating && <p style={{ textAlign: "center", color: "#d4af37", fontWeight: 800, margin: "0 0 24px" }}>★ {avgRating} · {reviewCount} {reviewCount === 1 ? "opinión verificada" : "opiniones verificadas"} de clientes</p>}
<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "14px", marginTop: "10px" }}>
{tarjetas.map(([ico, tit, txt]) => (
<div key={tit} style={{ background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "14px", padding: "18px 18px 16px" }}>
<div style={{ fontSize: "26px", marginBottom: "6px" }}>{ico}</div>
<div style={{ color: "#fff", fontWeight: 800, fontSize: "17px", marginBottom: "6px" }}>{tit}</div>
<div style={{ fontSize: "14.5px", color: "#d8cfb4" }}>{txt}</div>
{tit === "Cambios y devoluciones" && <a href="/devoluciones" onClick={irDevol} style={{ display: "inline-block", marginTop: "8px", color: "#d4af37", fontWeight: 700, fontSize: "14px" }}>Ver la política completa ›</a>}
</div>
))}
</div>
<h2 style={{ color: "#fff", fontSize: "20px", marginTop: "36px", marginBottom: "10px" }}>Preguntas frecuentes</h2>
{preguntas.map(([q, a]) => (
<div key={q} style={{ borderTop: "1px solid #2b2b2b", padding: "12px 0" }}>
<div style={{ color: "#d4af37", fontWeight: 700, marginBottom: "4px" }}>{q}</div>
<div style={{ fontSize: "14.5px", color: "#d8cfb4" }}>{a}</div>
</div>
))}
<div style={{ display: "flex", gap: "10px", flexWrap: "wrap", justifyContent: "center", marginTop: "30px" }}>
<button onClick={volverInicio} style={{ ...S.btn, padding: "13px 22px" }}>Ver perfumes</button>
<a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", background: "#25D366", color: "#fff", fontWeight: 700, padding: "13px 22px", borderRadius: "10px", textDecoration: "none" }}>Escribinos por WhatsApp</a>
<a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", border: "1px solid #d4af37", color: "#d4af37", fontWeight: 700, padding: "13px 22px", borderRadius: "10px", textDecoration: "none" }}>Mirá las opiniones en Google</a>
</div>
</div>
<footer style={S.footer}>
<div style={{ ...S.footerInner, gridTemplateColumns: "1fr" }}>
<div style={S.footerBottom}>
<span>© {new Date().getFullYear()} Esencia Perfumeria. Todos los derechos reservados.</span>
</div>
</div>
</footer>
</div>
);
}

if (page === "devoluciones") {
const volverInicio = () => { setPage("home"); window.history.pushState({}, "", "/"); };
return (
<div style={{ ...S.body, minHeight: "100vh" }}>
<div style={{ ...S.nav, justifyContent: "space-between" }}>
<a href="/" onClick={(e) => { e.preventDefault(); volverInicio(); }} style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "22px", fontWeight: 800, textDecoration: "none" }}>Esencia Perfumeria</a>
<button onClick={volverInicio} style={S.btnOutline}>Volver a la tienda</button>
</div>
<div style={{ maxWidth: "760px", margin: "0 auto", padding: "36px 20px 60px", color: "#e8ddc0", lineHeight: "1.7" }}>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(24px, 4vw, 34px)", marginBottom: "6px" }}>Política de Cambios y Devoluciones</h1>
<p style={{ color: "#9a9a9a", fontSize: "13px", marginBottom: "28px" }}>Última actualización: agosto 2026</p>
<a id="arrepentimiento" href={"https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent("Hola! Quiero ejercer mi derecho de arrepentimiento (Botón de Arrepentimiento).\nNombre y apellido: \nN° de pedido / fecha de compra: \nProducto: ")} target="_blank" rel="noreferrer" style={{ display: "block", textAlign: "center", background: "#d4af37", color: "#0b0b0b", fontWeight: 800, padding: "14px 18px", borderRadius: "8px", textDecoration: "none", marginBottom: "28px", fontSize: "15px" }}>Botón de Arrepentimiento · Cancelar mi compra</a>

<h2 style={{ color: "#fff", fontSize: "19px", marginTop: "28px", marginBottom: "10px" }}>1. Derecho de arrepentimiento (compras a distancia)</h2>
<p>Como tu compra en Esencia Perfumeria se realiza a distancia (por WhatsApp, sin trato presencial previo), la Ley de Defensa del Consumidor (Ley 24.240) te reconoce el derecho de arrepentirte de tu compra dentro de los <strong style={{ color: "#d4af37" }}>10 días corridos</strong> desde que recibís el producto, sin necesidad de indicar ningún motivo.</p>
<p>Si ejercés este derecho dentro de ese plazo, el costo de envío de la devolución corre <strong style={{ color: "#d4af37" }}>por cuenta de Esencia Perfumeria</strong>, no tuyo.</p>

<h2 style={{ color: "#fff", fontSize: "19px", marginTop: "28px", marginBottom: "10px" }}>2. Cómo pedir un cambio o devolución</h2>
<p>Escribinos por WhatsApp al <a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={{ color: "#d4af37" }}>+54 9 291 426-1941</a> indicando tu nombre, el pedido y el motivo. Te confirmamos los pasos a seguir y coordinamos el retiro o el envío de devolución.</p>
<p>Para procesar el cambio o la devolución, te pedimos que el producto esté en las mismas condiciones en que lo recibiste: sin abrir, sin usar y con su envase original.</p>

<h2 style={{ color: "#fff", fontSize: "19px", marginTop: "28px", marginBottom: "10px" }}>3. Producto defectuoso, dañado o distinto al pedido</h2>
<p>Si tu perfume llega roto, dañado durante el envío, o no es el que compraste, te lo cambiamos o te devolvemos el dinero sin cargo para vos, más allá de los 10 días del punto 1.</p>

<h2 style={{ color: "#fff", fontSize: "19px", marginTop: "28px", marginBottom: "10px" }}>4. Reintegro</h2>
<p>Una vez que recibimos y verificamos el producto devuelto, coordinamos por WhatsApp el cambio por otro producto o el reintegro del dinero por el mismo medio de pago (o transferencia bancaria), dentro de un plazo razonable.</p>

<h2 style={{ color: "#fff", fontSize: "19px", marginTop: "28px", marginBottom: "10px" }}>5. Contacto</h2>
<p>Ante cualquier duda sobre un cambio, devolución o el estado de tu pedido, contactanos por WhatsApp al <a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={{ color: "#d4af37" }}>+54 9 291 426-1941</a>.</p>
</div>
<footer style={S.footer}>
<div style={{ ...S.footerInner, gridTemplateColumns: "1fr" }}>
<div style={S.footerBottom}>
<span>© {new Date().getFullYear()} Esencia Perfumeria. Todos los derechos reservados.</span>
</div>
</div>
</footer>
</div>
);
}

if (page === "opinar") {
const volverInicio = () => { setPage("home"); window.history.pushState({}, "", "/"); };
return (
<div style={{ ...S.body, minHeight: "100vh" }}>
<div style={{ ...S.nav, justifyContent: "space-between" }}>
<a href="/" onClick={(e) => { e.preventDefault(); volverInicio(); }} style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "22px", fontWeight: 800, textDecoration: "none" }}>Esencia Perfumeria</a>
<button onClick={volverInicio} style={S.btnOutline}>Volver a la tienda</button>
</div>
<div style={{ maxWidth: "560px", margin: "0 auto", padding: "36px 20px 60px", color: "#e8ddc0" }}>
{opinionSent ? (
<div style={{ textAlign: "center", padding: "40px 10px" }}>
<div style={{ fontSize: "44px", marginBottom: "12px" }}>💛</div>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(22px, 4vw, 28px)", marginBottom: "10px" }}>¡Gracias por tu opinión!</h1>
<p style={{ lineHeight: "1.6" }}>La recibimos y la vamos a revisar antes de publicarla en la página. ¡Gracias por tomarte el tiempo de contarnos cómo te fue!</p>
<a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: "14px", color: "#d4af37", border: "1px solid #d4af37", padding: "10px 18px", borderRadius: "8px", textDecoration: "none", fontWeight: 700, fontSize: "14px" }}>⭐ Dejar también mi opinión en Google</a>
<div><button onClick={volverInicio} style={{ ...S.btn, marginTop: "16px", padding: "12px 24px" }}>Volver a la tienda</button></div>
</div>
) : (
<>
<h1 style={{ color: "#d4af37", fontFamily: "'Playfair Display', serif", fontSize: "clamp(22px, 4vw, 28px)", marginBottom: "6px" }}>Contanos tu experiencia</h1>
<p style={{ color: "#bdbdbd", fontSize: "14px", lineHeight: "1.6", marginBottom: "24px" }}>Tu opinión nos ayuda un montón, y le sirve a otros clientes para elegirnos con confianza. Contanos cómo fue <strong style={{ color: "#d4af37" }}>la atención y la entrega de tu pedido</strong> (no hace falta que sea sobre el perfume en sí). La revisamos y la publicamos nosotros — no se muestra sola en la web.</p>

<label style={S.label}>Tu nombre *</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Maria Gomez" value={opinionForm.nombre} onChange={e => setOpinionForm(f => ({ ...f, nombre: e.target.value }))} />

<label style={S.label}>Tu ciudad (opcional)</label>
<input style={{ ...S.input, marginBottom: "16px" }} placeholder="Ej: Bahia Blanca" value={opinionForm.ciudad} onChange={e => setOpinionForm(f => ({ ...f, ciudad: e.target.value }))} />

<label style={S.label}>¿Cómo calificás la atención y la entrega de tu pedido? *</label>
<select style={{ ...S.input, marginBottom: "16px" }} value={opinionForm.estrellas} onChange={e => setOpinionForm(f => ({ ...f, estrellas: e.target.value }))}>
<option value="5">★★★★★ Excelente</option>
<option value="4">★★★★☆ Muy buena</option>
<option value="3">★★★☆☆ Buena</option>
<option value="2">★★☆☆☆ Regular</option>
<option value="1">★☆☆☆☆ Mala</option>
</select>

<label style={S.label}>Contanos tu experiencia *</label>
<textarea style={{ ...S.input, marginBottom: "16px", minHeight: "90px", fontFamily: "inherit" }} placeholder="Ej: Excelente atencion, me llego en un dia y todo perfecto." value={opinionForm.texto} onChange={e => setOpinionForm(f => ({ ...f, texto: e.target.value }))} />

<label style={S.label}>Una foto de tu perfume *</label>
<input type="file" accept="image/*" onChange={e => handleOpinionPhotoUpload(e.target.files[0])} style={{ ...S.input, padding: "8px", marginBottom: "8px" }} />
{opinionUploading && <p style={{ color: "#d4af37", fontSize: "13px" }}>Subiendo foto...</p>}
{opinionForm.foto && (
<div style={{ marginBottom: "16px" }}>
<img src={opinionForm.foto} alt="preview" style={{ width: "90px", height: "90px", borderRadius: "10px", objectFit: "cover" }} />
</div>
)}

{opinionError && <p style={{ color: "#ff6b6b", marginBottom: "16px" }}>{opinionError}</p>}

<button onClick={handleSubmitOpinion} disabled={opinionSaving || opinionUploading} style={{ ...S.btn, width: "100%", padding: "13px", opacity: (opinionSaving || opinionUploading) ? 0.6 : 1 }}>{opinionSaving ? "Enviando..." : "Enviar mi opinión"}</button>
</>
)}
</div>
<footer style={S.footer}>
<div style={{ ...S.footerInner, gridTemplateColumns: "1fr" }}>
<div style={S.footerBottom}>
<span>© {new Date().getFullYear()} Esencia Perfumeria. Todos los derechos reservados.</span>
</div>
</div>
</footer>
</div>
);
}

const searchBox = () => (
<div style={{ ...S.searchWrap, maxWidth: "none", margin: 0, width: "100%", color: "#444" }}>
<svg style={{ ...S.searchIconSvg, left: "17px", opacity: 0.75 }} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
<input type="text" placeholder="Buscá tu perfume: Sauvage, Lattafa, dulce, árabe..." value={searchQuery} onChange={e => { setSearchQuery(e.target.value); setSearchOpen(true); }} onFocus={() => setSearchOpen(true)} onBlur={() => setTimeout(() => setSearchOpen(false), 150)} onKeyDown={e => { if (e.key === "Enter") { setSearchOpen(false); e.target.blur(); document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }); } else if (e.key === "Escape") { setSearchOpen(false); } }} autoComplete="off" aria-label="Buscar perfumes" style={{ ...S.searchInput, padding: "14px 42px 14px 46px", fontSize: "16px", borderRadius: "30px", border: "2px solid #d4af37", background: "#ffffff", color: "#111111" }} />
{searchQuery && <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { setSearchQuery(""); setSearchOpen(false); }} aria-label="Borrar búsqueda" style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "transparent", border: "none", color: "#9a9a9a", fontSize: "16px", cursor: "pointer", padding: "4px", lineHeight: 1 }}>✕</button>}
{searchOpen && searchQuery.trim().length === 0 && (() => {
const cuenta = {};
products.forEach(pp => { if (isPerfume(pp) && getProductPrice(pp) > 0 && pp.marca) { const m = String(pp.marca).trim(); const k = m.toLowerCase(); if (m) { (cuenta[k] = cuenta[k] || { n: 0, nombres: {} }).n++; cuenta[k].nombres[m] = (cuenta[k].nombres[m] || 0) + 1; } } });
const marcasTop = Object.values(cuenta).sort((a, b) => b.n - a.n).slice(0, 5).map(x => Object.entries(x.nombres).sort((a, b) => b[1] - a[1])[0][0]);
const sugeridas = [...marcasTop, "vainilla", "dulce", "fresco", "hombre", "mujer", "árabe"];
return (
<div style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0, zIndex: 70, background: "#141414", border: "1px solid rgba(212,175,55,0.45)", borderRadius: "14px", boxShadow: "0 14px 34px rgba(0,0,0,0.55)", padding: "12px", textAlign: "left" }}>
<div style={{ color: "#9a9a9a", fontSize: "12px", marginBottom: "8px" }}>Búsquedas populares</div>
<div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
{sugeridas.map(t => (
<button key={t} type="button" onMouseDown={e => e.preventDefault()} onClick={() => { setSearchQuery(t); setSearchOpen(true); }} style={{ background: "rgba(212,175,55,0.12)", color: "#f0d98a", border: "1px solid rgba(212,175,55,0.4)", borderRadius: "999px", padding: "7px 13px", fontSize: "13px", cursor: "pointer", fontWeight: 600 }}>{t}</button>
))}
</div>
</div>
);
})()}
{searchOpen && searchQuery.trim().length >= 2 && filteredProducts.length > 0 && (
<div role="listbox" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0, zIndex: 70, background: "#141414", border: "1px solid rgba(212,175,55,0.45)", borderRadius: "14px", boxShadow: "0 14px 34px rgba(0,0,0,0.55)", overflow: "hidden", textAlign: "left" }}>
{filteredProducts.slice(0, 6).map(sp => (
<div key={sp.id} role="option" onMouseDown={e => e.preventDefault()} onClick={() => { setSearchOpen(false); setSelectedProduct(sp); }} style={{ display: "flex", alignItems: "center", gap: "10px", padding: "8px 12px", cursor: "pointer", borderBottom: "1px solid #232323" }}>
<img src={optimizeImg(getProductImage(sp), "m")} alt="" width="40" height="40" loading="lazy" decoding="async" style={{ width: "40px", height: "40px", objectFit: "contain", background: "#fff", borderRadius: "8px", flexShrink: 0 }} onError={e => { e.target.style.visibility = "hidden"; }} />
<div style={{ minWidth: 0, flex: 1 }}>
<div style={{ color: "#fff", fontSize: "13px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{getProductName(sp)}</div>
<div style={{ color: "#d4af37", fontSize: "12.5px", fontWeight: 700 }}>{formatPrice(priceCyber(sp, getProductPrice(sp)))}{getProductDisp(sp) === "agotado" ? " · Agotado" : ""}</div>
</div>
</div>
))}
<div onMouseDown={e => e.preventDefault()} onClick={() => { setSearchOpen(false); document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }); }} style={{ padding: "9px 12px", textAlign: "center", color: "#d4af37", fontSize: "12.5px", fontWeight: 700, cursor: "pointer" }}>Ver los {filteredProducts.length} resultados ↓</div>
</div>
)}
</div>
);
const cyberFase = nowTick >= CYBER.fin ? null : (nowTick >= CYBER.inicio ? "on" : (nowTick >= CYBER.anuncio ? "pre" : null));
const bannerView = (festivoOn && cyberFase === "on")
  ? { bannerEnabled: true, estilo: "navidad", bannerTexto: "🎄 NAVIDAD EN ESENCIA · 🖤 Black Friday: " + CYBER.pct + "% OFF ya aplicado · " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes · termina en", bannerFechaObjetivo: CYBER.finISO, bannerLink: "#regalosNavidad", bannerCtaLabel: "Ver regalos" }
  : cyberFase === "on"
  ? { bannerEnabled: true, bannerTexto: "🖤 BLACK FRIDAY · " + CYBER.pct + "% OFF ya aplicado en todos los precios · " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes · termina en", bannerFechaObjetivo: CYBER.finISO, bannerLink: "/?filtro=todos", bannerCtaLabel: "Ver ofertas" }
  : cyberFase === "pre"
  ? { bannerEnabled: true, bannerTexto: "🖤 BLACK FRIDAY en Esencia · del 25/11 al 7/12 · " + CYBER.pct + "% OFF en toda la tienda y " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes · empieza en", bannerFechaObjetivo: CYBER.inicioISO, bannerLink: "/?filtro=todos", bannerCtaLabel: "Ver perfumes" }
  : festivoOn
  ? (navidadEnvioOk
    ? { bannerEnabled: true, estilo: "navidad", bannerTexto: "🎄 NAVIDAD EN ESENCIA · Último día para pedir con envío a todo el país: lunes 21/12 · te quedan", bannerFechaObjetivo: NAVIDAD.ultimoPedidoISO, bannerLink: "#regalosNavidad", bannerCtaLabel: "Ver regalos" }
    : { bannerEnabled: true, estilo: "navidad", bannerTexto: (navidadPasada ? "🎄 FELICES FIESTAS · Envío gratis en Bahía Blanca · Regalá una Gift Card para Año Nuevo" : "🎄 NAVIDAD EN ESENCIA · Envío gratis en Bahía Blanca · Regalá una Gift Card de último momento"), bannerFechaObjetivo: null, bannerLink: "/?filtro=giftcards", bannerCtaLabel: "Ver Gift Cards" })
  : bannerConfig;
const bnNav = !!(bannerView && bannerView.estilo === "navidad");
const bnFg = bnNav ? "#fff3d6" : "#0b0b0b";
// Portada de Navidad: 5 perfumes (primero los mas vendidos) para la tira de productos del inicio.
// En celular la seccion de regalos y el visor estan ocultos: "Ver regalos" lleva directo a los productos.
const irARegalos = () => {
  const el = document.getElementById("regalosNavidad");
  const cb = document.getElementById("combosSection");
  const destino = el && el.offsetParent !== null ? el : (cb && cb.offsetParent !== null ? cb : document.getElementById("productsSection"));
  if (destino) destino.scrollIntoView({ behavior: "smooth" });
};
const combosActivos = combos.filter(c => c.activo).sort((x, y) => (Number(x.orden) || 999) - (Number(y.orden) || 999));
const irACombos = () => { const el = document.getElementById("combosSection"); if (el) el.scrollIntoView({ behavior: "smooth" }); };
const heroItems = navidadOn ? (() => {
  const base = dedupedProducts.filter(pp => !esGiftCard(pp) && !(pp.etiquetas || []).includes("cosmeticos") && getProductDisp(pp) === "stock" && getProductImage(pp));
  const top = base.filter(pp => (pp.etiquetas || []).includes("mas_vendidos"));
  return [...top, ...base.filter(pp => !top.includes(pp))].slice(0, 10).map(pp => ({
    id: pp.id,
    name: getProductName(pp),
    imgs: [...new Set([getProductImage(pp), pp.foto2, pp.foto3, pp.fotoMano, pp.fotoCaja].filter(Boolean))].map(u => optimizeImg(u, "m")),
    price: cyberAplica(pp) ? precioCyberJSX(pp, getProductPrice(pp)) : <span>{formatPrice(getProductPrice(pp))}</span>,
    onOpen: () => setSelectedProduct(pp),
  }));
})() : [];

return (
<div style={S.body}>
{!bannerLoaded && !bannerConfig && !bannerDismissed && (
<div aria-hidden="true" style={{ background: festivoOn ? "#6d1322" : "#d4af37", height: (typeof window !== "undefined" && window.innerWidth <= 700) ? "70px" : "43px" }} />
)}
{bannerView && bannerView.bannerEnabled && bannerView.bannerTexto && !bannerDismissed && (
<div className="gs-top-banner" style={{ position: "relative", background: bnNav ? "linear-gradient(90deg, #5a0f1b, #8a1a2b, #5a0f1b)" : "#d4af37", color: bnFg, padding: "10px 40px", display: "flex", alignItems: "center", justifyContent: "center", gap: "12px", flexWrap: "wrap", fontSize: "13.5px", fontWeight: 700, textAlign: "center" }}>
<span>{bannerView.bannerTexto}</span>
{bannerView.bannerFechaObjetivo && (() => {
const target = new Date(bannerView.bannerFechaObjetivo).getTime();
const diff = target - nowTick;
if (!Number.isFinite(target) || diff <= 0) return null;
const days = Math.floor(diff / 86400000);
const hours = Math.floor((diff % 86400000) / 3600000);
const mins = Math.floor((diff % 3600000) / 60000);
return <span style={{ background: "#0b0b0b", color: "#d4af37", padding: "3px 10px", borderRadius: "6px", fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{days > 0 ? days + "d " : ""}{hours}h {mins}m</span>;
})()}
{bannerView.bannerLink && (
<a href={bannerView.bannerLink} target={/^(https?:)?\/\//i.test(bannerView.bannerLink) && !/esenciaperfumeria\.com\.ar/i.test(bannerView.bannerLink) ? "_blank" : undefined} rel="noreferrer" onClick={(e) => { if (bannerView.bannerLink === "#regalosNavidad") { e.preventDefault(); irARegalos(); return; } try { const u = new URL(bannerView.bannerLink, window.location.origin); if (u.origin === window.location.origin || /(^|\.)esenciaperfumeria\.com\.ar$/i.test(u.hostname)) { const f = u.searchParams.get("filtro"); const cq = u.searchParams.get("cupon"); if (cq && /^[A-Za-z0-9_-]{3,20}$/.test(cq)) { setPromoCode(cq.toUpperCase()); showToast("Codigo " + cq.toUpperCase() + " cargado: se aplica en tu carrito"); } if (f && irAFiltroTienda(f)) e.preventDefault(); } } catch {} }} style={{ color: bnNav ? "#f5e3a1" : "#0b0b0b", textDecoration: "underline", fontWeight: 800 }}>{bannerView.bannerCtaLabel || "Ver mas"}</a>
)}
<button className="gs-banner-x" onClick={() => { setBannerDismissed(true); try { sessionStorage.setItem("esenciaBannerDismissed", "1"); } catch {} }} style={{ position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "transparent", border: "none", color: bnFg, fontSize: "17px", cursor: "pointer", padding: "4px", lineHeight: 1 }} aria-label="Cerrar banner">✕</button>
</div>
)}
<style>{`@media (min-width: 701px) { .gs-top-banner { padding-left: 20px !important; padding-right: 520px !important; } .gs-banner-x { right: 482px !important; } } @media (max-width: 700px) { .gs-nav-cart-total { display: none !important; } .gs-nav { position: sticky !important; top: 0 !important; z-index: 80 !important; flex-wrap: wrap !important; row-gap: 8px !important; padding: 10px 12px !important; } .gs-nav-promo { display: none !important; position: static !important; left: auto !important; top: auto !important; transform: none !important; order: 3 !important; width: 100% !important; max-width: 100% !important; text-align: center !important; font-size: 11px !important; } .gs-nav-cart-btn { position: static !important; top: auto !important; right: auto !important; padding: 8px 12px !important; font-size: 13px !important; } .gs-nav-account-btn { position: static !important; top: auto !important; right: auto !important; padding: 8px 12px !important; font-size: 13px !important; } .gs-nav-instagram-btn { position: static !important; top: auto !important; right: auto !important; width: 36px !important; height: 36px !important; } .gs-nav-blog-btn { position: static !important; top: auto !important; right: auto !important; padding: 8px 12px !important; font-size: 13px !important; } .gs-mobile-cart-bar { display: flex !important; } .gs-search-bar-mobile { display: block !important; } .gs-search-bar-desktop { display: none !important; } } .gs-quick-chips::-webkit-scrollbar { display: none; } @supports (overflow: clip) { html, body { overflow-x: clip !important; overflow-y: visible !important; } } .gs-reviews-scroll { overflow: hidden; } .gs-reviews-track { display: flex; gap: 14px; width: max-content; animation: gsReviewsScroll 42s linear infinite; } .gs-reviews-scroll:hover .gs-reviews-track { animation-play-state: paused; } @keyframes gsReviewsScroll { from { transform: translateX(0); } to { transform: translateX(-50%); } } .gs-review-card { flex-shrink: 0; width: 200px; background: #ffffff; border-radius: 10px; padding: 14px; box-shadow: 0 2px 10px rgba(0,0,0,0.08); border: 1px solid #e8ddc0; } .gs-review-card-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; } .gs-review-avatar { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; border: 2px solid #d4af37; flex-shrink: 0; } .gs-review-avatar-fallback { width: 36px; height: 36px; border-radius: 50%; background: #d4af37; color: #000; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; flex-shrink: 0; } .gs-review-name { font-weight: 700; color: #1a1a1a; font-size: 13px; line-height: 1.25; } .gs-review-city { font-size: 11px; color: #7a7a7a; } .gs-review-stars { color: #d4af37; font-size: 12px; margin-bottom: 6px; } .gs-review-text { color: #3a3a3a; font-size: 12.5px; font-style: italic; margin: 0; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }`}</style>
<div style={S.nav} className="gs-nav">
<div style={S.navPromo} className="gs-nav-promo"><span style={{ color: "#d4af37" }}>PERFUMES ORIGINALES</span> / <span style={{ color: "#ffffff" }}>{cyberOn ? (festivoOn ? "🎄 NAVIDAD + 🖤 BLACK FRIDAY: 10% OFF · 15% LLEVANDO 3 PERFUMES" : "🖤 BLACK FRIDAY: 10% OFF EN TODA LA TIENDA · 15% LLEVANDO 3 PERFUMES") : (festivoOn ? (navidadPasada ? "🎄 FELICES FIESTAS · ENVÍO GRATIS EN BAHÍA BLANCA" : "🎄 NAVIDAD EN ESENCIA · ENVÍO GRATIS EN BAHÍA BLANCA") : "APROVECHA CODIGO PROMOCIONAL")}</span></div>
<a href="https://www.instagram.com/esenciaperfumeria.bb/" target="_blank" rel="noopener noreferrer" style={S.navInstagramBtn} className="gs-nav-instagram-btn" aria-label="Instagram"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path><line x1="17.5" y1="6.5" x2="17.5" y2="6.5"></line></svg></a> <a href="/blog" style={S.navBlogBtn} className="gs-nav-blog-btn">Blog</a>
<button onClick={() => { setAccountError(""); setShowAccountModal(true); }} style={S.navAccountBtn} className="gs-nav-account-btn">{user ? "Mi Cuenta" : "Ingresar"}</button>
<button onClick={() => setShowCart(true)} style={S.navCartBtn} className="gs-nav-cart-btn">🛒 Carrito ({cart.reduce((a, i) => a + i.qty, 0)}){cart.length > 0 && <span className="gs-nav-cart-total"> · {formatPrice(finalTotal)}</span>}</button>
<div className="gs-search-bar-mobile" style={{ order: 5, width: "100%", display: "none" }}>{searchBox()}</div>
</div>
<div className="gs-search-bar-desktop" style={{ position: "sticky", top: 0, zIndex: 80, background: "#0f0f0f", padding: "12px 250px 12px 20px", borderBottom: "1px solid #2b2b2b" }}><div style={{ maxWidth: "720px", margin: "0 auto" }}>{searchBox()}</div></div>
<div className="gs-quick-chips" style={{ display: "flex", gap: "8px", overflowX: "auto", padding: "10px 14px", background: "#0f0f0f", borderBottom: "1px solid #2b2b2b", WebkitOverflowScrolling: "touch" }}>
{combosActivos.length > 0 && <button type="button" className="gs-solo-compu" onClick={irACombos} style={{ flexShrink: 0, background: "#d4af37", color: "#0b0b0b", border: "1px solid #d4af37", borderRadius: "20px", padding: "8px 14px", fontSize: "13px", fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>🎁 Combos</button>}
{festivoOn && <button type="button" onClick={irARegalos} style={{ flexShrink: 0, background: "#8a1a2b", color: "#fff3d6", border: "1px solid #d4af37", borderRadius: "20px", padding: "8px 14px", fontSize: "13px", fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap" }}>🎄 Regalos de Navidad</button>}
{[["perfumes", "Perfumes"], ["arabes", "Árabes"], ["disenador", "Diseñador"], ["decants", "Decants"], ["cosmeticos", "Cosméticos"], ["giftcards", "🎁 Gift Cards"], ["menos100k", "Menos de $100.000"], ["mas_vendidos", "Más vendidos"], ["todos", "Ver todo"]].map(([k, l]) => (
<button key={k} type="button" onClick={() => { setSearchQuery(""); irAFiltroTienda(k); }} style={{ flexShrink: 0, background: "transparent", color: "#e8ddc0", border: "1px solid #d4af37", borderRadius: "20px", padding: "8px 14px", fontSize: "13px", fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>{l}</button>
))}
</div>
<style>{`
.gs-hero-btn-primary,.gs-hero-btn-secondary{transition:transform .25s ease, box-shadow .25s ease, background .25s ease;}
.gs-hero-btn-primary:hover{transform:translateY(-3px) scale(1.03);box-shadow:0 14px 32px rgba(212,175,55,0.5);}
.gs-hero-btn-secondary:hover{transform:translateY(-3px) scale(1.03);background:rgba(255,255,255,0.16);}
.gs-c-transf{font-size:12.5px;font-weight:800;color:#9ddb9d;margin:-2px 0 6px;line-height:1.3;}
.gs-c-transf .s{display:none;}
.gs-c-pill{display:none;}
.gs-c-notes{font-size:12px;color:#a9a9a9;margin:-4px 0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.gs-x-short{display:none;}
.gs-dl,.gs-ds,.gs-dp{display:inline;}
@media (max-width:700px){
.gs-solo-compu{display:none !important;}
.gs-nav{position:static !important;padding:8px 12px !important;row-gap:0 !important;}
.gs-nav .gs-search-bar-mobile{display:none !important;}
div.gs-search-bar-desktop{display:block !important;position:sticky !important;top:0 !important;z-index:80 !important;padding:8px 12px !important;}
.gs-quick-chips{padding:8px 12px !important;}
.gs-hn-pay-title,.gs-hn-pay-note{display:none !important;}
.gs-hn-btns{order:2 !important;margin-top:4px !important;gap:10px !important;}
.gs-hn-pay{order:3 !important;}
.gs-hn-trust{order:4 !important;display:grid !important;grid-template-columns:1fr 1fr;gap:6px 10px !important;font-size:12px !important;}
.gs-hn-trust span:nth-child(4){display:none !important;}
.gs-c-pill{display:block !important;position:absolute;top:8px;left:8px;z-index:2;background:#8b1a2a;color:#fff;font-size:11px;font-weight:800;padding:3px 8px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.35);}
.product-grid .product-card{border:1px solid #2f2f2f !important;box-shadow:0 4px 14px rgba(0,0,0,.28) !important;}
.product-grid .gs-c-price{font-size:17px !important;align-items:baseline !important;}
.product-grid .gs-c-price > span:nth-child(3){display:none !important;}
.product-grid .gs-c-body .gs-c-name{font-size:13px !important;font-weight:600 !important;}
.product-grid .add-cart-btn{min-height:42px;border-radius:10px !important;font-size:13px !important;font-weight:800 !important;transition:background .2s;}
.product-grid .gs-c-dbtn{flex:1 1 calc(50% - 3px) !important;min-width:0 !important;min-height:44px;border-radius:9px !important;font-size:12px !important;line-height:1.2 !important;padding:5px 2px !important;white-space:normal !important;overflow:hidden;}
.gs-dl,.gs-dp{display:block !important;}.gs-ds{display:none !important;}
.gs-dl{font-size:11px;opacity:.85;font-weight:600;}.gs-dp{font-size:13px;font-weight:800;}
.gs-catbar button{min-height:40px;}
.gs-rate-line{display:none !important;}
.gs-x-long{display:none !important;}.gs-x-short{display:inline !important;}
.gs-fbar2{flex-wrap:nowrap !important;overflow-x:auto;justify-content:flex-start !important;gap:8px !important;padding-bottom:4px;scrollbar-width:none;}
.gs-fbar2::-webkit-scrollbar{display:none;}
.gs-fbar2 button{flex:0 0 auto;white-space:nowrap;}
.gs-sortrow{margin:0 0 6px !important;max-width:none !important;flex-wrap:nowrap !important;}
.gs-sortrow select{flex:1 1 auto !important;max-width:none !important;width:100% !important;}
#advFilterSection{flex-wrap:nowrap !important;margin:0 0 10px !important;}
#advFilterSection button{flex:1 1 0;font-size:12.5px !important;padding:9px 6px !important;white-space:nowrap;}
.gs-assistant-btn{width:48px !important;height:48px !important;right:14px !important;bottom:14px !important;font-size:16px !important;}
.product-grid{grid-template-columns:repeat(2,minmax(0,1fr)) !important;gap:10px 8px !important;}
.product-grid .product-card{border-radius:12px !important;}
.product-grid .card-img{padding:6px !important;aspect-ratio:1/1 !important;}
.product-grid .fav-btn{width:28px !important;height:28px !important;top:6px !important;right:6px !important;font-size:15px !important;}
.product-grid .gs-c-body{padding:9px 9px 11px !important;}
.product-grid .gs-c-name{font-size:12.5px !important;line-height:1.3 !important;min-height:0 !important;margin-bottom:5px !important;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.product-grid .gs-c-price{font-size:15px !important;margin-bottom:5px !important;gap:2px 6px !important;}
.product-grid .gs-c-price > span:nth-child(n+2){font-size:10.5px !important;}
.product-grid .gs-c-price > span:nth-child(4){display:none !important;}
.product-grid .gs-c-badges{gap:3px 8px !important;margin-bottom:7px !important;}
.product-grid .gs-c-badges > span{font-size:10.5px !important;padding:2px 7px !important;}
.product-grid .gs-c-rate{display:none !important;}
.product-grid .gs-c-transf{font-size:10.5px !important;margin:-2px 0 6px !important;white-space:nowrap;}
.product-grid .gs-c-transf .e{display:none !important;}
.product-grid .gs-c-transf .l{display:none !important;}
.product-grid .gs-c-transf .s{display:inline !important;}
.product-grid .add-cart-btn{font-size:12.5px !important;padding:9px 6px !important;}
.product-grid .gs-c-decant{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px !important;padding-top:8px !important;}
.product-grid .gs-c-decant-t{flex:1 1 100%;font-size:11px !important;margin:0 !important;}
.product-grid .gs-c-dbtn{flex:1 1 100%;min-width:0;margin-top:0 !important;font-size:11.5px !important;padding:6px 4px !important;white-space:nowrap;}
.gs-catbar{flex-wrap:nowrap !important;overflow-x:auto;justify-content:flex-start !important;gap:8px !important;padding-bottom:6px;scrollbar-width:none;}
.gs-catbar::-webkit-scrollbar{display:none;}
.gs-catbar button{flex:0 0 auto;font-size:13px !important;padding:9px 16px !important;letter-spacing:.2px !important;white-space:nowrap;}
.gs-rg-chips button{flex:1 1 calc(50% - 8px) !important;padding:9px 6px !important;font-size:13px !important;}
}
`}</style>
{navidadOn ? (
<div className="gs-hn" id="portadaNavidad">
<style>{`
.gs-hn{position:relative;overflow:hidden;background:radial-gradient(ellipse at 72% 38%, #7d1527 0%, #3d0b16 46%, #0b0b0b 100%);padding:40px 24px 40px;border-bottom:1px solid rgba(212,175,55,0.35);}
.gs-hn-snow{position:absolute;inset:0;pointer-events:none;opacity:.55;background-image:radial-gradient(2px 2px at 20px 30px,#fff,transparent),radial-gradient(1.5px 1.5px at 90px 80px,#fff,transparent),radial-gradient(2px 2px at 150px 20px,#fff,transparent),radial-gradient(1.5px 1.5px at 60px 150px,#fff,transparent),radial-gradient(2.5px 2.5px at 180px 120px,#f5e3a1,transparent);background-size:200px 200px;animation:gsHnSnow 14s linear infinite;}
@keyframes gsHnSnow{to{background-position:0 200px;}}
@media (prefers-reduced-motion:reduce){.gs-hn-snow{animation:none;}}
.gs-hn-in{position:relative;z-index:2;max-width:1200px;margin:0 auto;display:flex;align-items:center;gap:30px;flex-wrap:wrap;}
.gs-hn-text{flex:1 1 470px;text-align:left;}
.gs-hn-eyebrow{font-family:'Inter',sans-serif;font-size:13px;letter-spacing:4px;text-transform:uppercase;color:#d4af37;font-weight:700;margin:0 0 14px;}
.gs-hn-kicker{display:inline-block;background:rgba(212,175,55,0.14);border:1px solid #d4af37;color:#f5e3a1;border-radius:24px;padding:7px 16px;font-size:13px;font-weight:800;letter-spacing:1px;margin-bottom:16px;}
.gs-hn-title{font-family:'Playfair Display',serif;font-size:clamp(30px,3.6vw,48px);font-weight:800;line-height:1.1;color:#fff;text-transform:uppercase;margin:0 0 18px;text-shadow:0 4px 24px rgba(0,0,0,.5);}
.gs-hn-title span{color:#d4af37;}
.gs-hn-promo{display:inline-block;background:linear-gradient(135deg,#d4af37,#a8842c);color:#1a1205;border-radius:12px;padding:12px 20px;font-weight:900;font-size:clamp(15px,2vw,20px);letter-spacing:.5px;text-transform:uppercase;box-shadow:0 8px 26px rgba(0,0,0,.4);}
.gs-hn-sub{color:#f1e6c8;font-size:15px;margin:14px 0 0;line-height:1.55;}
.gs-hn-btns{display:flex;gap:14px;flex-wrap:wrap;margin-top:24px;}
.gs-hn-trust{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:20px;color:#e8ddc0;font-size:13px;font-weight:600;}
.gs-hn-pay-title{margin:20px 0 10px;color:#f5e3a1;font-weight:800;font-size:15px;letter-spacing:1.5px;text-transform:uppercase;}
.gs-hn-pay{display:flex;flex-wrap:wrap;gap:12px;}
.gs-hn-pay-note{margin-top:10px;color:#e8ddc0;font-size:13px;line-height:1.4;}
.gs-hn-cd{margin:0 0 18px;}
.gs-hn-cd-l{color:#f5e3a1;font-size:13px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;margin-bottom:8px;}
.gs-hn-cd-b{display:flex;gap:10px;}
.gs-hn-cd-b > div{min-width:76px;text-align:center;background:rgba(0,0,0,.45);border:1.5px solid #d4af37;border-radius:12px;padding:10px 8px 8px;box-shadow:0 8px 22px rgba(0,0,0,.28);}
.gs-hn-cd-b b{display:block;font-family:'Playfair Display',serif;font-size:34px;line-height:1;color:#fff;font-variant-numeric:tabular-nums;}
.gs-hn-cd-b small{display:block;margin-top:5px;font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#d4af37;font-weight:700;}
.gs-hn-pay-card{flex:1 1 170px;background:rgba(255,255,255,0.08);border:1.5px solid #d4af37;border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:4px;box-shadow:0 8px 22px rgba(0,0,0,.28);}
.gs-hn-pay-card b{font-size:18px;color:#fff;font-weight:800;line-height:1.2;}
.gs-hn-pay-card small{font-size:12.5px;color:#e8ddc0;line-height:1.35;}
.gs-hf{position:relative;flex:0 0 340px;width:340px;max-width:100%;}
.gs-hf-feed{height:560px;overflow-y:auto;scroll-snap-type:y mandatory;border-radius:24px;border:2px solid #d4af37;box-shadow:0 24px 64px rgba(0,0,0,.6);background:#111;scrollbar-width:none;overscroll-behavior-y:auto;}
.gs-hf-feed::-webkit-scrollbar{display:none;}
.gs-hf-slide{position:relative;height:560px;scroll-snap-align:start;scroll-snap-stop:always;overflow:hidden;}
.gs-hf-photos{position:absolute;inset:0;display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;}
.gs-hf-photos::-webkit-scrollbar{display:none;}
.gs-hf-ph{flex:0 0 100%;height:100%;scroll-snap-align:center;overflow:hidden;background:#1b1b1b;}
.gs-hf-ph img{width:100%;height:100%;object-fit:cover;user-select:none;-webkit-user-drag:none;transform:perspective(800px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg)) scale(1.07);transition:transform .18s ease-out;}
.gs-hf-dots{position:absolute;top:14px;left:0;right:0;display:flex;gap:6px;justify-content:center;pointer-events:none;}
.gs-hf-dots span{width:22px;height:4px;border-radius:2px;background:rgba(255,255,255,.4);}
.gs-hf-dots span.on{background:#d4af37;}
.gs-hf-arr{position:absolute;top:44%;width:38px;height:38px;border-radius:50%;border:1px solid #d4af37;background:rgba(0,0,0,.55);color:#f5e3a1;font-size:24px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0 0 3px;}
.gs-hf-arr.l{left:10px;} .gs-hf-arr.r{right:10px;}
.gs-hf-info{position:absolute;left:0;right:0;bottom:0;padding:70px 16px 16px;background:linear-gradient(180deg,rgba(0,0,0,0),rgba(0,0,0,.88) 60%);color:#fff;display:flex;flex-direction:column;gap:6px;}
.gs-hf-name{font-weight:800;font-size:16px;line-height:1.25;text-transform:uppercase;letter-spacing:.3px;}
.gs-hf-price{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:19px;font-weight:800;color:#f5d36b;}
.gs-hf-cta{align-self:flex-start;margin-top:4px;background:linear-gradient(135deg,#d4af37,#a8842c);color:#1a1205;border:none;border-radius:22px;padding:11px 22px;font-weight:900;font-size:14px;cursor:pointer;letter-spacing:.5px;}
.gs-hf-tag{position:absolute;top:30px;left:14px;background:rgba(0,0,0,.6);border:1px solid #d4af37;color:#f5e3a1;border-radius:14px;padding:4px 10px;font-size:11.5px;font-weight:800;pointer-events:none;}
.gs-hf-count{position:absolute;top:30px;right:14px;background:rgba(0,0,0,.6);color:#f5e3a1;border-radius:14px;padding:4px 10px;font-size:11.5px;font-weight:800;pointer-events:none;}
.gs-hf-vnav{position:absolute;right:12px;bottom:72px;display:flex;flex-direction:row;gap:10px;}
.gs-hf-vnav button{width:36px;height:36px;border-radius:50%;border:1px solid #d4af37;background:rgba(0,0,0,.6);color:#f5e3a1;font-size:13px;cursor:pointer;}
.gs-hf-vnav button:disabled{opacity:.3;cursor:default;}
.gs-hf-hint{text-align:center;color:#e8ddc0;font-size:12.5px;margin-top:10px;font-weight:600;}
.gs-xm-lights{position:relative;display:flex;justify-content:space-between;align-items:flex-start;height:34px;padding:0 10px;overflow:hidden;max-width:1200px;margin:0 auto;}
.gs-xm-lights::before{content:"";position:absolute;left:0;right:0;top:2px;height:2px;background:#2a2a2a;}
.gs-xm-lights i{position:relative;flex:0 0 auto;width:10px;height:15px;margin-top:4px;border-radius:50% 50% 50% 50%/62% 62% 38% 38%;background:var(--c);box-shadow:0 0 10px 2px var(--c);animation:gsXmTw 2.6s ease-in-out infinite;}
.gs-xm-lights i:nth-child(even){margin-top:11px;}
.gs-xm-lights i::before{content:"";position:absolute;left:2px;top:-4px;width:6px;height:5px;background:#3a3a3a;border-radius:1px;}
@keyframes gsXmTw{0%,100%{opacity:1;}50%{opacity:.4;box-shadow:0 0 3px 0 var(--c);}}
@media (prefers-reduced-motion:reduce){.gs-xm-lights i{animation:none;}.gs-xm-bauble{animation:none !important;}}
.gs-xm .product-card{position:relative;background:radial-gradient(circle at 9px 9px,rgba(255,255,255,.17) 1.5px,transparent 2.2px) 0 0/38px 38px,radial-gradient(circle at 28px 26px,rgba(245,227,161,.15) 1.2px,transparent 2px) 0 0/38px 38px,linear-gradient(180deg,#4d1322 0%,#2e0b15 100%) !important;border:1px solid rgba(212,175,55,.6) !important;box-shadow:0 6px 18px rgba(80,10,25,.25);}
.gs-xm .product-card::after{content:"";position:absolute;left:0;right:0;bottom:0;height:6px;z-index:0;pointer-events:none;background:repeating-linear-gradient(135deg,#c1121f 0 9px,#f7f0e0 9px 18px);}
.gs-xm .product-card:hover{box-shadow:0 10px 26px rgba(120,15,35,.4);}
.gs-xm .product-card::before{content:"";position:absolute;left:0;right:0;top:0;height:18px;z-index:0;pointer-events:none;background:linear-gradient(#fff,#fff) 0 0/100% 4px no-repeat,radial-gradient(circle at 12px 0,#fff 9px,transparent 10px) 0 0/26px 17px repeat-x,radial-gradient(circle at 5px 0,#fff 5px,transparent 6px) 9px 0/19px 12px repeat-x;filter:drop-shadow(0 1px 1px rgba(0,0,0,.28));}
.gs-xm-bauble{position:absolute;top:0;width:30px;height:60px;transform-origin:50% 0;animation:gsXmSway 3.4s ease-in-out infinite;pointer-events:none;z-index:1;}
.gs-xm-bauble::before{content:"";position:absolute;left:14px;top:0;width:2px;height:26px;background:#b9962e;}
.gs-xm-bauble::after{content:"";position:absolute;left:0;top:25px;width:30px;height:30px;border-radius:50%;background:radial-gradient(circle at 32% 30%,#ffd9d9 0,#e0334a 28%,#8a1a2b 100%);box-shadow:0 4px 8px rgba(0,0,0,.35);border-top:3px solid #d4af37;box-sizing:border-box;}
.gs-xm-bauble.b2::after{background:radial-gradient(circle at 32% 30%,#fff3c4 0,#d4af37 30%,#8a6a14 100%);}
@keyframes gsXmSway{0%,100%{transform:rotate(-5deg);}50%{transform:rotate(5deg);}}
@media (max-width:700px){.gs-xm-bauble{display:none;}.gs-xm-lights i:nth-child(n+25){display:none;}.gs-xm-lights{justify-content:space-around;}}
.gs-xm-band{background:linear-gradient(90deg,#5a0f1b,#8a1a2b,#5a0f1b);border-top:2px solid #d4af37;border-bottom:1px solid rgba(212,175,55,.4);color:#fff3d6;text-align:center;padding:18px 16px;font-family:'Playfair Display',serif;font-size:clamp(16px,2.4vw,22px);font-weight:700;letter-spacing:.5px;}
.gs-xm-band small{display:block;font-family:'Inter',sans-serif;font-size:12.5px;font-weight:600;color:#f5e3a1;margin-top:4px;letter-spacing:.3px;}
@media (max-width:700px){
.gs-hn{padding:22px 16px 26px;}
.gs-hn-in{flex-direction:column;align-items:stretch;gap:12px;flex-wrap:nowrap;}
.gs-hn-text{display:contents;}
.gs-hn-eyebrow,.gs-hn-title,.gs-hn-sub{order:1;text-align:center;margin:0;}
.gs-hn-eyebrow{font-size:11px;letter-spacing:3px;}
.gs-hn-kicker{order:1;align-self:center;margin:0;}
.gs-hn-sub{font-size:13.5px;margin:0;}
.gs-hf{order:2;flex:0 0 auto;width:100%;max-width:360px;margin:4px auto 0;}
.gs-hf-feed,.gs-hf-slide{height:410px;}
.gs-hn-pay-title{order:3;text-align:center;margin:10px 0 0;}
.gs-hn-pay{order:3;gap:6px;flex-wrap:nowrap;}
.gs-hn-pay-card{flex:1 1 0;min-width:0;align-items:center;text-align:center;gap:2px;padding:9px 4px;border-radius:12px;}
.gs-hn-pay-card b{font-size:13px;line-height:1.2;}
.gs-hn-pay-card small{display:none;}
.gs-hf{display:none !important;}
#regalosNavidad{display:none !important;}
.gs-xm-lights-a{display:none !important;}
.gs-hn-cd{display:none !important;}
.gs-hn-pay-note{order:3;text-align:center;font-size:11.5px;margin:0;}
.gs-hn-btns{order:4;flex-direction:column;align-items:stretch;margin-top:8px;}
.gs-hn-trust{order:5;justify-content:center;font-size:12px;margin-top:6px;}
}
`}</style>
<div className="gs-hn-snow" aria-hidden="true"></div>
<div className="gs-hn-in">
<div className="gs-hn-text">
<h1 className="gs-hn-eyebrow">Perfumería en Bahía Blanca</h1>
{festivoOn && <div className="gs-hn-kicker">{navidadPasada ? "🎄 FELICES FIESTAS EN ESENCIA" : "🎄 NAVIDAD EN ESENCIA"}</div>}
<div className="gs-hn-title">{cyberOn ? <>{CYBER.pct}% OFF en todo<br /><span>{CYBER.pct3}% llevando {CYBER.min3} perfumes</span></> : <>{TRANSFERENCIA_PCT}% OFF<br /><span>en efectivo y transferencia</span></>}</div>
<HeroCountdown target={cyberOn ? CYBER.fin : (festivoOn && navidadEnvioOk ? NAVIDAD.ultimoPedido : 0)} label={cyberOn ? "⚡ Black Friday termina en" : "🎄 Último pedido con envío al país en"} />
<p className="gs-hn-sub">{cyberOn ? "Descuento ya aplicado en los precios, hasta el lunes 7/12 a las 23:59. " : "🎁 Neceser de regalo desde $150.000 · Gift Cards para regalar."}{festivoOn ? (navidadEnvioOk ? " Último pedido con envío a todo el país: lunes 21/12." : " Regalá una Gift Card de último momento.") : ""}</p>
<div className="gs-hn-pay-title">Pagá como quieras</div>
<div className="gs-hn-pay">
<div className="gs-hn-pay-card"><b>💳 Tarjetas</b><small>Débito y crédito en cuotas</small></div>
<div className="gs-hn-pay-card"><b>🧾 Cuotas con Nave</b><small>Tarjeta de débito o crédito, QR o cuotas · Banco Galicia</small></div>
<div className="gs-hn-pay-card"><b>🟦 Mercado Pago</b><small>Tarjeta, dinero en cuenta y cuotas</small></div>
</div>
<div className="gs-hn-pay-note">💳 Con tarjeta de crédito podés pagar en cuotas · el interés lo calcula tu banco</div>
<div className="gs-hn-btns">
<button className="gs-hero-btn-primary" style={S.heroBtnPrimary} onClick={() => { setFilter("perfumes"); setTimeout(() => document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }), 60); }}>Ver perfumes</button>
<button className="gs-hero-btn-secondary" style={S.heroBtnSecondary} onClick={() => { setQuizStep(0); setQuizAnswers({ genero: "", ocasion: "", aroma: "", tipo: "" }); setShowQuiz(true); }}>🧭 Elegí según tu personalidad</button>
</div>
<div className="gs-hn-trust"><span>✔ 100% Originales</span><span>🚚 Envío gratis en Bahía Blanca</span><span>📦 Envío gratis al país desde $350.000</span>{!cyberOn && <span>💸 {TRANSFERENCIA_PCT}% OFF con transferencia o efectivo</span>}{avgRating && <span>★ {avgRating} · {reviewCount} {reviewCount === 1 ? "opinión verificada" : "opiniones verificadas"}</span>}</div>
</div>
<HeroFeed items={heroItems} />
</div>
</div>
) : (
<div style={S.heroWrap} className="gs-hero">
<style>{`
.gs-hero-video{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:cover;z-index:0;}
.gs-hero-btn-primary,.gs-hero-btn-secondary{transition:transform .25s ease, box-shadow .25s ease, background .25s ease;}
.gs-hero-btn-primary:hover{transform:translateY(-3px) scale(1.03);box-shadow:0 14px 32px rgba(212,175,55,0.5);}
.gs-hero-btn-secondary:hover{transform:translateY(-3px) scale(1.03);background:rgba(255,255,255,0.16);}
.gs-hero-scroll{animation:gsBounce 2s infinite;}
@keyframes gsBounce{0%,100%{transform:translateX(-50%) translateY(0);}50%{transform:translateX(-50%) translateY(8px);}}
@media (max-width:700px){
.gs-hero{min-height:auto !important;padding:26px 16px 30px !important;}
.gs-hero-title{font-size:30px !important;margin:2px 0 10px !important;}
.gs-hero-scroll{display:none !important;}
.gs-hero-trust-row{display:grid !important;grid-template-columns:1fr 1fr;gap:8px !important;margin:16px 0 4px !important;}
.gs-hero-trust-row span{font-size:11px !important;padding:7px 8px !important;justify-content:center;line-height:1.3;}
.gs-hero-btn-row{flex-direction:column !important;width:100%;align-items:stretch !important;margin-top:22px !important;gap:12px !important;}
.gs-hero-btn-primary,.gs-hero-btn-secondary{width:100% !important;text-align:center;padding:16px 30px !important;}
.gs-assistant-btn{width:48px !important;height:48px !important;right:14px !important;bottom:14px !important;font-size:16px !important;}
.product-grid{grid-template-columns:repeat(2,1fr) !important;gap:10px 8px !important;}
.product-grid .card-img{padding:8px !important;}
.product-grid .add-cart-btn{font-size:12.5px !important;padding:9px 8px !important;}
}
@media (min-width:1600px){
.gs-hero{min-height:88vh;}
}
`}</style>
<img className="gs-hero-video" src="/hero-video-poster.jpg" alt="" />
{!isMobileHero && (
<video className="gs-hero-video" autoPlay muted loop playsInline preload="auto" poster="/hero-video-poster.jpg">
<source src="/hero-video.mp4" type="video/mp4" />
</video>
)}
<div style={S.heroOverlay}></div>
<div style={S.heroContent}>
<div style={S.heroDivider}></div>
<div style={S.heroTag}>PERFUMES ORIGINALES</div>
<h1 className="gs-hero-title" style={S.heroMainTitle}>Perfumería en Bahía Blanca</h1>
<p style={S.heroSub}>Más de 300 fragancias · Diseñador · Árabes · Nicho</p>
<div style={S.heroTrustRow} className="gs-hero-trust-row">
{cyberFase && <span style={{ ...S.heroTrustBadge, background: "rgba(212,175,55,0.22)", border: "1px solid #d4af37", color: "#f5e3a1", fontWeight: 800 }}>{cyberFase === "on" ? "🖤 Black Friday: " + CYBER.pct + "% OFF en todo · " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes" : "🖤 Black Friday del 25/11 al 7/12"}</span>}
{festivoOn && <span style={{ ...S.heroTrustBadge, background: "rgba(138,26,43,0.45)", border: "1px solid #d4af37", color: "#fff3d6", fontWeight: 800 }}>{navidadEnvioOk ? "🎄 Navidad: último pedido con envío al país el lunes 21/12" : (navidadPasada ? "🎄 Felices fiestas: regalá una Gift Card" : "🎄 Navidad: regalá una Gift Card")}</span>}
<span style={S.heroTrustBadge}>✔ 100% Originales</span>
<span style={S.heroTrustBadge}>🚚 Envío gratis en Bahía Blanca</span>
<span style={S.heroTrustBadge}>📦 Envío gratis al país desde $350.000</span>
{!cyberOn && <span style={S.heroTrustBadge}>💸 {TRANSFERENCIA_PCT}% OFF con transferencia o efectivo</span>}
<span style={S.heroTrustBadge}>🎁 Neceser de regalo desde $150.000</span>
<span style={S.heroTrustBadge}>💳 Débito y crédito en cuotas (interés según tu banco)</span>
{avgRating && <span style={S.heroTrustBadge}>★ {avgRating} · {reviewCount} {reviewCount === 1 ? "opinión verificada" : "opiniones verificadas"}</span>}
</div>
<div style={S.heroBtnRow} className="gs-hero-btn-row">
<button className="gs-hero-btn-primary" style={S.heroBtnPrimary} onClick={() => { setFilter("perfumes"); setTimeout(() => document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }), 60); }}>Ver Perfumes</button>
<button className="gs-hero-btn-secondary" style={S.heroBtnSecondary} onClick={() => { setQuizStep(0); setQuizAnswers({ genero: "", ocasion: "", aroma: "", tipo: "" }); setShowQuiz(true); }}>🧭 Elegí según tu personalidad</button>
</div>
<a href="https://g.page/r/CScG6muOuscUEBM/review" target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: "18px", color: "#d4af37", fontSize: "13.5px", fontWeight: 700, textDecoration: "underline", textUnderlineOffset: "3px", letterSpacing: "0.2px" }}>⭐ ¿Ya compraste con nosotros? Dejá tu reseña en Google</a>
</div>
<div className="gs-hero-scroll" style={S.heroScrollCue}>↓</div>
</div>
)}
{festivoOn && <XmasLights />}
{combosActivos.length > 0 && !productsLoading && (() => {
const tiposPresentes = COMBO_TIPOS.filter(([k]) => combosActivos.some(c => (c.tipo || "perfumes") === k));
const tabActual = comboTab !== "todos" && !tiposPresentes.some(([k]) => k === comboTab) ? "todos" : comboTab;
const visibles = combosActivos.filter(c => tabActual === "todos" || (c.tipo || "perfumes") === tabActual);
return (
<div className="gs-cb gs-solo-compu" style={{ ...S.section, paddingTop: "18px", paddingBottom: "10px", scrollMarginTop: "130px" }} id="combosSection">
<style>{`
.gs-cb-row{display:flex;gap:14px;overflow-x:auto;padding:4px 2px 14px;scrollbar-width:thin;-webkit-overflow-scrolling:touch;}
.gs-cb-card{flex:0 0 220px;background:linear-gradient(180deg,#3a0d18,#240812);border:1px solid #d4af37;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 8px 22px rgba(60,10,20,.25);}
.gs-cb-ph{position:relative;background:#fff;}
.gs-cb-photos{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;aspect-ratio:4/5;}
.gs-cb-photos::-webkit-scrollbar{display:none;}
.gs-cb-photos img{flex:0 0 100%;width:100%;height:100%;object-fit:cover;scroll-snap-align:center;background:#fff;}
.gs-cb-noimg{flex:0 0 100%;display:flex;align-items:center;justify-content:center;font-size:64px;background:#f5efe0;}
.gs-cb-tag{position:absolute;left:10px;bottom:26px;background:#d4af37;color:#0b0b0b;font-weight:800;font-size:11.5px;padding:4px 10px;border-radius:12px;}
.gs-cb-pct{position:absolute;right:10px;bottom:26px;background:#8a1a2b;color:#fff3d6;font-weight:800;font-size:12px;padding:4px 9px;border-radius:12px;border:1px solid #d4af37;}
.gs-cb-arr{position:absolute;top:50%;transform:translateY(-50%);width:32px;height:32px;border-radius:50%;border:none;background:rgba(0,0,0,.55);color:#fff;font-size:20px;line-height:1;cursor:pointer;padding:0;}
.gs-cb-arr.l{left:8px;}.gs-cb-arr.r{right:8px;}.gs-cb-arr:disabled{opacity:.25;cursor:default;}
.gs-cb-dots{position:absolute;left:0;right:0;bottom:8px;display:flex;gap:5px;justify-content:center;pointer-events:none;}
.gs-cb-dots i{width:6px;height:6px;border-radius:50%;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.7);}
.gs-cb-dots i.on{background:#d4af37;border-color:#d4af37;}
.gs-cb-sold{position:absolute;inset:0;background:rgba(0,0,0,.55);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;letter-spacing:2px;font-size:20px;}
.gs-cb-body{padding:12px 14px 14px;display:flex;flex-direction:column;gap:8px;flex:1;color:#f5e3a1;}
.gs-cb-name{font-family:'Playfair Display',serif;font-weight:800;font-size:16px;line-height:1.25;color:#fff3d6;}
.gs-cb-desc{font-size:12.5px;color:#e8ddc0;line-height:1.4;}
.gs-cb-list{margin:0;padding:0;list-style:none;font-size:12.5px;color:#e8ddc0;line-height:1.45;}
.gs-cb-list li{padding-left:14px;position:relative;}
.gs-cb-list li:before{content:"•";position:absolute;left:2px;color:#d4af37;}
.gs-cb-list li.inc{color:#f5e3a1;font-weight:700;}.gs-cb-list li.inc:before{content:"";}
.gs-cb-inc{font-size:12.5px;font-weight:700;color:#f5e3a1;line-height:1.35;}
.gs-cb-ship{font-size:12px;font-weight:800;color:#9ddb9d;}
.gs-cb-price{margin-top:auto;}
.gs-cb-price .old{font-size:12.5px;color:#a89a86;text-decoration:line-through;}
.gs-cb-price .now{font-size:20px;font-weight:900;color:#d4af37;}
.gs-cb-price .save{font-size:12.5px;font-weight:800;color:#9ddb9d;}
.gs-cb-btn{background:linear-gradient(135deg,#d4af37,#b8912a);color:#0b0b0b;border:none;border-radius:10px;padding:11px 12px;font-weight:800;font-size:14px;cursor:pointer;}
.gs-cb-btn:disabled{background:#4a4a4a;color:#bbb;cursor:not-allowed;}
.gs-cb-tabs{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin:0 0 12px;}
@media(max-width:700px){.gs-cb-card{flex-basis:64vw;max-width:240px;}.gs-cb-arr{display:none;}.gs-cb-tabs{justify-content:flex-start;flex-wrap:nowrap;overflow-x:auto;}.gs-cb-tabs button{flex:0 0 auto;}}
`}</style>
<div style={{ ...S.sectionTitle, fontSize: "20px", marginBottom: "6px", paddingBottom: "4px" }}>{festivoOn ? (navidadPasada ? "🎁 Combos para regalar en las fiestas" : "🎁 Combos para regalar en Navidad") : "🎁 Combos y Ofertas"}</div>
<div style={{ textAlign: "center", color: "#5a4a3a", fontSize: "13.5px", marginBottom: "12px" }}>Packs armados por nosotros, con precio final de combo. Mirá las fotos reales de cada uno.</div>
{tiposPresentes.length > 1 && (
<div className="gs-cb-tabs">
{[["todos", "Todos"], ...tiposPresentes].map(([k, l]) => (
<button key={k} type="button" onClick={() => setComboTab(k)} style={{ ...S.filterBtnCategory(tabActual === k) }}>{l}</button>
))}
</div>
)}
<CarruselLento className="gs-cb-row">
{visibles.map(c => {
const lineas = comboLineasDe(c, products);
const fotos = comboFotosDe(c, lineas);
const suma = lineas.reduce((a, l) => a + l.precio, 0);
const lista = Number(c.precioLista) > 0 ? Number(c.precioLista) : suma;
const precio = Number(c.precioCombo) || 0;
const ahorro = Math.max(lista - precio, 0);
const pct = lista > 0 && ahorro > 0 ? Math.round((ahorro / lista) * 100) : 0;
return <ComboCard key={c.id} c={c} fotos={fotos} lineas={lineas} lista={lista} ahorro={ahorro} pct={pct} fmt={formatPrice} opt={optimizeImg} onAdd={() => addComboToCart(c)} />;
})}
</CarruselLento>
</div>
); })()}
{!productsLoading && !searchQuery.trim() && [["volvio", "🔁 Volvió a stock", "Estaban agotados o por pedido y ya los tenemos de nuevo", listaVolvio, "DE VUELTA"]].filter(r => r[3].length >= 2).map(([clave, titulo, sub, lista, etiqueta]) => (
<div key={clave} className="gs-rail" style={{ ...S.section, paddingTop: "14px", paddingBottom: "4px" }}>
<style>{`.gs-rail-row{display:flex;gap:12px;overflow-x:auto;padding:4px 2px 12px;scroll-snap-type:x proximity;scrollbar-width:thin;-webkit-overflow-scrolling:touch;}.gs-rail-card{flex:0 0 158px;scroll-snap-align:start;background:#1a1a1a;border:1px solid #2b2b2b;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;display:flex;flex-direction:column;position:relative;}.gs-rail-img{background:#fff;aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;position:relative;}.gs-rail-img img{width:100%;height:100%;object-fit:contain;}.gs-rail-tag{position:absolute;top:8px;left:8px;background:#d4af37;color:#0b0b0b;font-size:10.5px;font-weight:900;padding:3px 8px;border-radius:999px;letter-spacing:.3px;}.gs-rail-n{padding:8px 10px 2px;font-size:12.5px;font-weight:700;color:#fff;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:34px;}.gs-rail-p{padding:0 10px 10px;font-size:15px;font-weight:900;color:#d4af37;}.gs-rail-h{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:2px;}.gs-rail-more{background:none;border:none;color:#7a5c10;font-weight:800;font-size:13px;cursor:pointer;white-space:nowrap;}@media(max-width:700px){.gs-rail-card{flex-basis:138px;}}`}</style>
<div className="gs-rail-h">
<div style={{ ...S.sectionTitle, fontSize: "18px", marginBottom: "2px", paddingBottom: "4px", flex: 1 }}>{titulo}</div>
<button className="gs-rail-more" onClick={() => { setFilter(clave); const el = document.getElementById("productsSection"); if (el) el.scrollIntoView({ behavior: "smooth" }); }}>Ver todos ›</button>
</div>
<div style={{ color: "#5a4a3a", fontSize: "13px", marginBottom: "8px" }}>{sub}</div>
<div className="gs-rail-row">
{lista.slice(0, 12).map(p => (
<a key={p.id} className="gs-rail-card" href={productUrl(p)} onClick={(e) => { e.preventDefault(); setSelectedProduct(p); }}>
<div className="gs-rail-img"><img src={optimizeImg(getProductImage(p), "m")} alt={getProductName(p)} loading="lazy" decoding="async" onError={e => { e.target.src = "https://placehold.co/300x300?text=Sin+Imagen"; }} /><span className="gs-rail-tag">{etiqueta}</span></div>
<div className="gs-rail-n">{getProductName(p)}</div>
<div className="gs-rail-p">{formatPrice(priceCyber(p, getProductPrice(p)))}</div>
</a>
))}
</div>
</div>
))}
<div className={festivoOn ? "gs-xm" : undefined} style={{ ...S.section, paddingTop: "12px", scrollMarginTop: "130px", position: festivoOn ? "relative" : undefined }} id="productsSection">
{festivoOn && <><div className="gs-xm-bauble" style={{ right: "6%" }} aria-hidden="true" /><div className="gs-xm-bauble b2" style={{ right: "11%", height: "46px", animationDelay: "-1.4s" }} aria-hidden="true" /></>}
<div style={{ ...S.sectionTitle, fontSize: "18px", marginBottom: "8px", paddingBottom: "4px" }}>{festivoOn ? "🎄 Productos Disponibles ✨" : "Productos Disponibles"}</div>
{avgRating && <div className="gs-rate-line" style={{ textAlign: "center", color: "#6b5a3a", fontSize: "13px", fontWeight: 700, margin: "-2px 0 10px" }}>★ {avgRating} · {reviewCount} {reviewCount === 1 ? "opinión verificada" : "opiniones verificadas"} de clientes · 100% originales</div>}
<div className="gs-catbar" style={{ ...S.filterBar, gap: "14px" }}>
<button style={S.filterBtnCategory(filter === "todos")} onClick={() => setFilter("todos")}>Todos</button>
{combosActivos.length > 0 && <button style={S.filterBtnCategory(filter === "combos")} onClick={() => setFilter("combos")}>📦 Combos</button>}
<button style={S.filterBtnCategory(filter === "perfumes")} onClick={() => setFilter("perfumes")}>Perfumes</button>
<button style={S.filterBtnCategory(filter === "decants")} onClick={() => setFilter("decants")}>Decant</button>
<button style={S.filterBtnCategory(filter === "cosmeticos")} onClick={() => setFilter("cosmeticos")}>Cosméticos</button>
<button style={S.filterBtnCategory(filter === "giftcards")} onClick={() => setFilter("giftcards")}>🎁 Gift Cards</button>
</div>
<div className="gs-fbar2" style={S.filterBar}>
<button style={S.filterBtn(filter === "stock")} onClick={() => setFilter("stock")}>En Stock</button>
<button style={S.filterBtn(filter === "pedido")} onClick={() => setFilter("pedido")}>Por Pedido</button>
<button style={S.filterBtn(filter === "favoritos")} onClick={() => setFilter("favoritos")}>♥ Favoritos{favorites.length > 0 ? ` (${favorites.length})` : ""}</button>
{listaNuevos.length > 0 && <button style={S.filterBtn(filter === "nuevos")} onClick={() => setFilter("nuevos")}>🆕 Nuevos ({listaNuevos.length})</button>}
{listaVolvio.length > 0 && <button style={S.filterBtn(filter === "volvio")} onClick={() => setFilter("volvio")}>🔁 Volvió a stock ({listaVolvio.length})</button>}
</div>
{String(filter).startsWith("regalos_") && (() => { const r = REGALO_RANGOS.find(x => x.key === filter); return r ? (
<div style={{ textAlign: "center", margin: "0 auto 12px" }}><span style={{ display: "inline-flex", alignItems: "center", gap: "10px", background: "rgba(138,26,43,0.35)", border: "1px solid #d4af37", borderRadius: "20px", padding: "7px 14px", color: "#fff3d6", fontSize: "13.5px", fontWeight: 700 }}>🎄 Regalos: {r.label}<button type="button" onClick={() => setFilter("todos")} style={{ background: "transparent", border: "none", color: "#f5e3a1", fontWeight: 800, cursor: "pointer", textDecoration: "underline", fontSize: "13px" }}>Ver todo</button></span></div>
) : null; })()}
<div className="gs-sortrow" style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center", maxWidth: "620px", margin: "0 auto 8px" }}>

<select style={{ ...S.select, flex: "0 1 190px", maxWidth: "190px", padding: "8px 12px" }} value={sortBy} onChange={e => setSortBy(e.target.value)} disabled={!!searchQuery.trim()} title={searchQuery.trim() ? "Al buscar, se ordena por relevancia" : "Ordenar por"}>
<option value="relevancia">Ordenar: Recomendados</option>
<option value="novedades">Ordenar: Novedades</option>
<option value="vendidos">Ordenar: Más vendidos</option>
<option value="precio_asc">Ordenar: Precio menor a mayor</option>
<option value="precio_desc">Ordenar: Precio mayor a menor</option>
</select>
</div>
{aromasVisibles.length > 0 && (
<div className="gs-aroma" style={{ margin: "0 auto 10px", maxWidth: "980px" }}>
<style>{`.gs-aroma-l{display:block;text-align:center;font-size:13px;font-weight:800;color:#5a4a3a;margin:0 0 6px;}.gs-aroma-row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;}@media(max-width:700px){.gs-aroma-l{text-align:left;padding:0 2px;}.gs-aroma-row{flex-wrap:nowrap;overflow-x:auto;justify-content:flex-start;scrollbar-width:none;padding-bottom:4px;}.gs-aroma-row::-webkit-scrollbar{display:none;}.gs-aroma-row button{flex:0 0 auto;white-space:nowrap;}}`}</style>
<span className="gs-aroma-l">🌸 ¿Qué aroma buscás?</span>
<div className="gs-aroma-row">
{aromasVisibles.map(a => <button key={a.k} style={S.filterBtn(filterAroma === a.k)} onClick={() => setFilterAroma(filterAroma === a.k ? "" : a.k)}>{a.e} {a.l} <span style={{ opacity: 0.65, fontWeight: 600 }}>({a.n})</span></button>)}
{filterAroma && <button style={S.filterBtn(false)} onClick={() => setFilterAroma("")}>✕ Quitar</button>}
</div>
</div>
)}
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center", margin: "0 0 8px" }} id="advFilterSection">
<button style={S.advFilterToggle} onClick={() => setTagFiltersOpen(!tagFiltersOpen)}>{tagFiltersOpen ? "Ocultar mas filtros ▲" : <><span className="gs-x-long">Mas filtros (categorias, temporada, ocasion...) ▾</span><span className="gs-x-short">Más filtros ▾</span></>}</button>
<button style={S.advFilterToggle} onClick={() => setAdvFilterOpen(!advFilterOpen)}>{advFilterOpen ? "Ocultar filtros" : <><span className="gs-x-long">Encontra tu perfume ideal (filtros)</span><span className="gs-x-short">🔎 Perfume ideal</span></>}</button>
</div>
{tagFiltersOpen && (
<div style={S.filterBar}><button style={S.filterBtn(filter === "mas_vendidos")} onClick={() => setFilter("mas_vendidos")}>Mas Vendidos</button><button style={S.filterBtn(filter === "novedades")} onClick={() => setFilter("novedades")}>Novedades</button><button style={S.filterBtn(filter === "larga_duracion")} onClick={() => setFilter("larga_duracion")}>Larga Duracion</button><button style={S.filterBtn(filter === "menos100k")} onClick={() => setFilter("menos100k")}>Menos de $100.000</button><button style={S.filterBtn(filter === "arabes")} onClick={() => setFilter("arabes")}>Perfumes Arabes</button><button style={S.filterBtn(filter === "disenador")} onClick={() => setFilter("disenador")}>Perfumes de Disenador</button><button style={S.filterBtn(filter === "para_regalar")} onClick={() => setFilter("para_regalar")}>Para Regalar</button><button style={S.filterBtn(filter === "top_invierno")} onClick={() => setFilter("top_invierno")}>Top Invierno</button><button style={S.filterBtn(filter === "top_verano")} onClick={() => setFilter("top_verano")}>Top Verano</button><button style={S.filterBtn(filter === "top_oficina")} onClick={() => setFilter("top_oficina")}>Top Oficina</button><button style={S.filterBtn(filter === "top_citas")} onClick={() => setFilter("top_citas")}>Top Citas</button><button style={S.filterBtn(filter === "tendenciasverano2027")} onClick={() => setFilter("tendenciasverano2027")}>☀️ Tendencias Verano 2027</button><button style={S.filterBtn(filter === "tendencia_floral_frutal")} onClick={() => setFilter("tendencia_floral_frutal")}>Floral Frutal</button><button style={S.filterBtn(filter === "tendencia_gourmand_tostado")} onClick={() => setFilter("tendencia_gourmand_tostado")}>Gourmand Tostado</button><button style={S.filterBtn(filter === "tendencia_verde_te")} onClick={() => setFilter("tendencia_verde_te")}>Verde / Te</button><button style={S.filterBtn(filter === "tendencia_almizclado_piel")} onClick={() => setFilter("tendencia_almizclado_piel")}>Almizclado Piel</button><button style={S.filterBtn(filter === "tendencia_gourmand_oscuro")} onClick={() => setFilter("tendencia_gourmand_oscuro")}>Gourmand Oscuro</button>
</div>
)}
{advFilterOpen && (
<div style={{ ...S.advFilterBox, maxWidth: "900px", margin: "0 auto 20px" }}>
<div style={S.advFilterGrid}>
<div>
<label style={S.advFilterLabel}>Marca</label>
<select style={S.select} value={filterMarca} onChange={e => setFilterMarca(e.target.value)}>
<option value="">Todas</option>
{[...new Set(products.map(p => p.marca).filter(Boolean))].sort().map(m => (
<option key={m} value={m}>{m}</option>
))}
</select>
</div>
<div>
<label style={S.advFilterLabel}>Precio minimo</label>
<input style={S.input} type="number" placeholder="$0" value={filterPrecioMin} onChange={e => setFilterPrecioMin(e.target.value)} />
</div>
<div>
<label style={S.advFilterLabel}>Precio maximo</label>
<input style={S.input} type="number" placeholder="Sin limite" value={filterPrecioMax} onChange={e => setFilterPrecioMax(e.target.value)} />
</div>
<div>
<label style={S.advFilterLabel}>Duracion</label>
<select style={S.select} value={filterDuracion} onChange={e => setFilterDuracion(e.target.value)}>
<option value="">Todas</option>
{DURACION_CATEGORIAS.map(d => (
<option key={d} value={d}>{d}</option>
))}
</select>
</div>
<div>
<label style={S.advFilterLabel}>Notas</label>
<input style={S.input} type="text" placeholder="Ej: vainilla" value={filterNotas} onChange={e => setFilterNotas(e.target.value)} />
</div>
<div>
<label style={S.advFilterLabel}>Temporada</label>
<select style={S.select} value={filterTemporada} onChange={e => setFilterTemporada(e.target.value)}>
<option value="">Todas</option>
<option value="invierno">Invierno</option>
<option value="verano">Verano</option>
<option value="todo_anio">Todo el ano</option>
</select>
</div>
<div>
<label style={S.advFilterLabel}>Genero</label>
<select style={S.select} value={filterGenero} onChange={e => setFilterGenero(e.target.value)}>
<option value="">Todos</option>
<option value="masculino">Masculino</option>
<option value="femenino">Femenino</option>
<option value="unisex">Unisex</option>
</select>
</div>
<div>
<label style={S.advFilterLabel}>Tipo</label>
<select style={S.select} value={filterTipo} onChange={e => setFilterTipo(e.target.value)}>
<option value="">Todos</option>
<option value="arabe">Arabes</option>
<option value="disenador">Disenador</option>
</select>
</div>
</div>
<button style={{ ...S.btnOutline, marginTop: "14px" }} onClick={() => { setFilterMarca(""); setFilterPrecioMin(""); setFilterPrecioMax(""); setFilterDuracion(""); setFilterNotas(""); setFilterAroma(""); setFilterTemporada(""); setFilterGenero(""); setFilterTipo(""); }}>Limpiar filtros</button>
</div>
)}
{filter === "decants" && !cyberOn && (
<div style={{ textAlign: "center", background: "linear-gradient(135deg, #ffe28a, #d4af37)", border: "2px solid #a8842c", borderRadius: "10px", padding: "14px 18px", marginBottom: "16px", fontSize: "16px", color: "#1a1200", fontWeight: "900", textTransform: "uppercase", letterSpacing: "0.4px", lineHeight: "1.4", boxShadow: "0 4px 18px rgba(212,175,55,0.5)" }}>
🎁 Armá tu set: llevate {DECANT_COMBO_MIN} decants distintos y obtené {Math.round(DECANT_COMBO_DISCOUNT_PCT * 100)}% OFF automático en el carrito
</div>
)}
{filter === "perfumes" && !cyberOn && perfumeComboConfig && perfumeComboConfig.activo && perfumeComboPct > 0 && (
<div style={{ textAlign: "center", background: "linear-gradient(135deg, #ffe28a, #d4af37)", border: "2px solid #a8842c", borderRadius: "10px", padding: "14px 18px", marginBottom: "16px", fontSize: "16px", color: "#1a1200", fontWeight: "900", textTransform: "uppercase", letterSpacing: "0.4px", lineHeight: "1.4", boxShadow: "0 4px 18px rgba(212,175,55,0.5)" }}>
🎁 Llevate {perfumeComboMin} perfumes y obtené {Math.round(perfumeComboPct)}% OFF automático en el carrito
</div>
)}
{searchQuery.trim() && !productsLoading && (
<div style={{ maxWidth: "720px", margin: "0 auto 16px", textAlign: "center" }}>
{filteredProducts.length > 0 && searchExact > 0 && <div style={{ color: "#bdbdbd", fontSize: "13px" }}>{filteredProducts.length} {filteredProducts.length === 1 ? "resultado" : "resultados"} para “{searchQuery.trim()}” en todo el catálogo</div>}
{filteredProducts.length > 0 && searchExact === 0 && <div style={{ color: "#bdbdbd", fontSize: "13px" }}>No encontramos “{searchQuery.trim()}” exacto. Te mostramos los más parecidos:</div>}
{searchSuggest && <div style={{ marginTop: "8px" }}><button onClick={() => setSearchQuery(searchSuggest)} style={{ background: "rgba(212,175,55,0.12)", border: "1px solid rgba(212,175,55,0.5)", color: "#d4af37", borderRadius: "20px", padding: "7px 16px", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}>¿Quisiste decir “{searchSuggest}”?</button></div>}
{filteredProducts.length === 0 && (
<div style={{ background: "#171717", border: "1px solid #2b2b2b", borderRadius: "14px", padding: "20px 18px", marginTop: "6px" }}>
<div style={{ color: "#fff", fontWeight: 700, fontSize: "15px", marginBottom: "6px" }}>No encontramos “{searchQuery.trim()}” en el catálogo</div>
<div style={{ color: "#bdbdbd", fontSize: "13.5px", marginBottom: "14px" }}>Probá con otra palabra (la marca o parte del nombre) o escribinos: si no lo tenemos, lo conseguimos.</div>
<div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
<a href={"https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent("🔎 *BÚSQUEDA DE PERFUME*\n" + WA_LINEA + "\nEstoy buscando: *" + searchQuery.trim() + "*\n\n¿Lo pueden conseguir? 🙏")} target="_blank" rel="noopener noreferrer" style={{ ...S.btn, textDecoration: "none", display: "inline-block", padding: "10px 18px" }}>Pedirlo por WhatsApp</a>
<button onClick={() => setSearchQuery("")} style={{ ...S.btnOutline, padding: "10px 18px" }}>Ver todo el catálogo</button>
</div>
</div>
)}
</div>
)}
<div style={{ textAlign: "center", color: "#8a8a8a", fontSize: "12px", marginBottom: "8px" }}>
{!productsLoading && filteredProducts.length > 0 && `Mostrando ${Math.min(visibleCount, filteredProducts.length)} de ${filteredProducts.length} perfumes`}
</div>
<div style={S.grid} className="product-grid">
{productsLoading && Array.from({ length: 8 }).map((_, i) => <SkeletonCard key={"skel" + i} />)}
{!productsLoading && !searchQuery.trim() && filter === "combos" && (
<div style={{ gridColumn: "1/-1", minWidth: 0 }}>
<CarruselLento className="gs-cb-row">
{combosActivos.map(c => {
const lineas = comboLineasDe(c, products);
const fotos = comboFotosDe(c, lineas);
const suma = lineas.reduce((a, l) => a + l.precio, 0);
const lista = Number(c.precioLista) > 0 ? Number(c.precioLista) : suma;
const precio = Number(c.precioCombo) || 0;
const ahorro = Math.max(lista - precio, 0);
const pct = lista > 0 && ahorro > 0 ? Math.round((ahorro / lista) * 100) : 0;
return <ComboCard key={"g_" + c.id} c={c} fotos={fotos} lineas={lineas} lista={lista} ahorro={ahorro} pct={pct} fmt={formatPrice} opt={optimizeImg} onAdd={() => addComboToCart(c)} />;
})}
</CarruselLento>
</div>
)}
{!productsLoading && filteredProducts.slice(0, visibleCount).flatMap((product, productIdx) => { const card = (
<a key={product.id} className="product-card" href={productUrl(product)} style={{ ...S.card, position: "relative", textDecoration: "none", color: "inherit", ...(cyberAplica(product) ? { border: "1px solid #d4af37", boxShadow: "0 0 0 1px rgba(212,175,55,0.25), 0 6px 18px rgba(212,175,55,0.12)" } : {}) }} onClick={(e) => { e.preventDefault(); setSelectedProduct(product); }}>
<button className={"fav-btn" + (favorites.includes(product.id) ? " active" : "")} onClick={e => { e.preventDefault(); e.stopPropagation(); toggleFavorite(product.id); }} style={S.favBtn(favorites.includes(product.id))} aria-label="Favorito">{favorites.includes(product.id) ? "♥" : "♡"}</button>
{!cyberAplica(product) && getDiscountPercent(product) && <span className="gs-c-pill">-{getDiscountPercent(product)}%</span>}
<img className="card-img" src={optimizeImg(getProductImage(product), "m")} alt={getProductName(product)} style={S.cardImg} loading="lazy" decoding="async" onError={e => { e.target.src = "https://placehold.co/300x300?text=Sin+Imagen"; }} />
<div className="gs-c-body" style={S.cardBody}>
<div className="gs-c-name" style={S.cardName}>{getProductName(product)}</div>
{filter !== "decants" && notasChipsDe(product).length > 0 && <div className="gs-c-notes">{notasChipsDe(product).slice(0, 4).join(" · ")}</div>}
{filter !== "decants" && (
<>
<div className="gs-c-price" style={S.cardPrice}>
{cyberAplica(product) ? precioCyberJSX(product, getProductPrice(product)) : (<>
<span>{formatPrice(getProductPrice(product))}</span>
{getDiscountPercent(product) && <span style={S.originalPrice}>{formatPrice(getProductOriginalPrice(product))}</span>}
{getDiscountPercent(product) && <span style={S.discountBadge}>-{getDiscountPercent(product)}%</span>}
</>)}
</div>
{!cyberOn && !esGiftCard(product) && Number(getProductPrice(product)) > 0 && getProductDisp(product) !== "agotado" && <div className="gs-c-transf"><span className="e">💸 </span>{formatPrice(Math.round(getProductPrice(product) * (100 - TRANSFERENCIA_PCT) / 100))} <span className="l">con transferencia o efectivo</span><span className="s">transf./efectivo</span></div>}
<div className="gs-c-badges" style={S.badgeRow}>
{getProductDisp(product) === "stock"
? <span style={S.badgeStock}><span style={S.badgeStockDot}></span>En Stock</span>
: getProductDisp(product) === "agotado"
? <span style={S.badgeAgotado}>● Agotado</span>
: <span style={S.badgePedido}>Por Pedido · {getProductDias(product)} dias hab.</span>
}
{getUrgencyMsg(product) && <span style={S.urgencyBadge}>{getUrgencyMsg(product)}</span>}
</div>
{getProductDisp(product) === "agotado"
? <button className="add-cart-btn" style={{ ...S.btnOutline, width: "100%", marginTop: "auto", padding: "10px" }} onClick={e => { e.preventDefault(); e.stopPropagation(); setSelectedProduct(product); }}>🔔 Avisarme</button>
: <button className="add-cart-btn" style={{ ...S.btn, width: "100%", marginTop: "auto" }} onClick={e => { e.preventDefault(); e.stopPropagation(); addToCart(product); flashAdded("p" + product.id); }}>{addedKey === "p" + product.id ? "✓ Agregado" : "Agregar al Carrito"}</button>}
</>
)}
{hasDecant(product) && (
<div className="gs-c-decant" style={{ marginTop: filter === "decants" ? "0" : "12px", borderTop: filter === "decants" ? "none" : "1px solid #2b2b2b", paddingTop: filter === "decants" ? "0" : "10px" }}>
<div className="gs-c-decant-t" style={{ color: "#d4af37", fontSize: "13px", fontWeight: "bold", marginBottom: "6px" }}>Decant</div>
{getDecantPrice5(product) && (
<button className="gs-c-dbtn" style={{ ...S.btn, width: "100%", marginTop: "6px", background: "transparent", border: "1px solid #d4af37", color: "#d4af37" }} onClick={e => { e.preventDefault(); e.stopPropagation(); addDecantToCart(product, 5); flashAdded('d5' + product.id); }}>{addedKey === 'd5' + product.id ? '✓ Agregado' : <><span className="gs-dl">5ml</span><span className="gs-ds"> · </span><span className="gs-dp">{formatPrice(priceCyber(product, getDecantPrice5(product)))}</span></>}</button>
)}
{getDecantPrice10(product) && (
<button className="gs-c-dbtn" style={{ ...S.btn, width: "100%", marginTop: "6px", background: "transparent", border: "1px solid #d4af37", color: "#d4af37" }} onClick={e => { e.preventDefault(); e.stopPropagation(); addDecantToCart(product, 10); flashAdded('d10' + product.id); }}>{addedKey === 'd10' + product.id ? '✓ Agregado' : <><span className="gs-dl">10ml</span><span className="gs-ds"> · </span><span className="gs-dp">{formatPrice(priceCyber(product, getDecantPrice10(product)))}</span></>}</button>
)}
</div>
)}
</div>
</a>
); return [card]; })}
{!productsLoading && filteredProducts.length === 0 && !searchQuery.trim() && !(filter === "combos" && combosActivos.length > 0) && <p style={{ color: "#bdbdbd", gridColumn: "1/-1" }}>No hay productos en esta categoria.</p>}
</div>
{visibleCount < filteredProducts.length && (
<button style={S.loadMoreBtn} onClick={() => setVisibleCount(v => v + PAGE_SIZE)}>Ver más perfumes ({filteredProducts.length - visibleCount} más)</button>
)}
</div>
{!cyberOn && (
<div style={{ background: "linear-gradient(90deg, #141414, #1f1f1f, #141414)", borderTop: "1px solid rgba(212,175,55,0.25)", borderBottom: "1px solid rgba(212,175,55,0.25)", padding: "12px 16px" }}>
<div style={{ maxWidth: "900px", margin: "0 auto", display: "flex", flexWrap: "wrap", gap: "10px", justifyContent: "center", alignItems: "center" }}>
{perfumeComboConfig && perfumeComboConfig.activo && perfumeComboPct > 0 && (
<button onClick={() => { setFilter("perfumes"); setTimeout(() => document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }), 60); }} style={{ display: "flex", alignItems: "center", gap: "7px", background: "rgba(212,175,55,0.08)", border: "1px solid rgba(212,175,55,0.4)", borderRadius: "24px", padding: "8px 16px", fontSize: "12.5px", color: "#d4af37", fontWeight: 700, letterSpacing: "0.2px", cursor: "pointer" }}>
🎁 Llevate {perfumeComboMin} perfumes y obtené {Math.round(perfumeComboPct)}% OFF
</button>
)}
<button onClick={() => { setFilter("decants"); setTimeout(() => document.getElementById("productsSection")?.scrollIntoView({ behavior: "smooth" }), 60); }} style={{ display: "flex", alignItems: "center", gap: "7px", background: "rgba(212,175,55,0.08)", border: "1px solid rgba(212,175,55,0.4)", borderRadius: "24px", padding: "8px 16px", fontSize: "12.5px", color: "#d4af37", fontWeight: 700, letterSpacing: "0.2px", cursor: "pointer" }}>
🎁 Llevate {DECANT_COMBO_MIN} decants distintos y obtené {Math.round(DECANT_COMBO_DISCOUNT_PCT * 100)}% OFF
</button>
</div>
</div>
)}
{(() => { const showCreditNow = user && referralCredit > 0; return (
<div style={{ margin: "0 auto 8px", maxWidth: 900, padding: "0 16px" }}>
<div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "14px", background: "#1a1a1a", border: "1px solid #d4af37", borderRadius: "12px", padding: "18px 22px" }}>
<div style={{ flex: "1 1 260px" }}>
<div style={{ color: "#d4af37", fontWeight: 700, fontSize: "15px", fontFamily: "'Playfair Display', serif" }}>{showCreditNow ? "🎁 Tenes credito por referidos sin usar" : "🎁 Invita a un amigo y ganen $1.000 cada uno"}</div>
<div style={{ color: "#bdbdbd", fontSize: "13px", marginTop: "4px" }}>
{showCreditNow
? "Tenes " + formatPrice(referralCredit) + " de credito disponible (se descuenta $1.000 por compra). Usálo en tu proximo pedido."
: (user ? "Compartí tu código y cuando lo usen, ambos reciben $1.000 de descuento." : "Si ya nos compraste, iniciá sesión para conseguir tu código y empezar a ganar descuentos.")}
</div>
</div>
{user ? (
<a href={"https://api.whatsapp.com/send?text=" + encodeURIComponent("Te invito a comprar en Esencia Perfumeria! Usa mi codigo " + referralCode + " y ambos recibimos $1.000 de descuento en tu primera compra. https://www.esenciaperfumeria.com.ar")} target="_blank" rel="noreferrer" style={{ ...S.btnOutline, textDecoration: "none", textAlign: "center", whiteSpace: "nowrap" }}>Compartir mi código</a>
) : (
<button style={{ ...S.btnOutline, whiteSpace: "nowrap" }} onClick={() => { setAccountMode("login"); setAccountError(""); setShowAccountModal(true); }}>Conseguir mi código</button>
)}
</div>
</div>
); })()}
{recentlyViewedProducts.length > 0 && (
<div style={S.recentlyViewedWrap}>
<button style={S.recentlyViewedToggle} onClick={() => setRecentlyViewedOpen(!recentlyViewedOpen)}>
{recentlyViewedOpen ? "▲ Ocultar vistos recientemente" : `🕐 Vistos recientemente (${recentlyViewedProducts.length}) ▾`}
</button>
{recentlyViewedOpen && (
<div style={{ ...S.recentlyViewedRow, marginTop: "10px" }}>
{recentlyViewedProducts.map(p => (
<a key={p.id} className="product-card" href={productUrl(p)} style={{ ...S.recentlyViewedCard, display: "block", textDecoration: "none", color: "inherit" }} onClick={(e) => { e.preventDefault(); setSelectedProduct(p); }}>
<img className="card-img" src={optimizeImg(getProductImage(p), "m")} alt={getProductName(p)} style={S.recentlyViewedImg} loading="lazy" decoding="async" onError={e => { e.target.src = "https://placehold.co/300x300?text=Sin+Imagen"; }} />
<div style={S.recentlyViewedName}>{getProductName(p)}</div>
<div style={S.recentlyViewedPrice}>{formatPrice(priceCyber(p, getProductPrice(p)))}</div>
</a>
))}
</div>
)}
</div>
)}
<div style={S.tickerSection}>
<style>{`@keyframes gangaTicker { from { transform: translateX(0); } to { transform: translateX(-50%); } } @keyframes fadeInUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } } .product-card { transition: transform 0.3s ease, box-shadow 0.3s ease; animation: fadeInUp 0.6s ease both; } .product-card:hover, .product-card:active { transform: translateY(-6px); box-shadow: 0 14px 28px rgba(212,175,55,0.18); } .card-img { transition: transform 0.35s ease; } .product-card:hover .card-img { transform: scale(1.06); } .fav-btn { transition: transform 0.2s ease, background 0.2s ease; } .fav-btn:hover { transform: scale(1.12); } .fav-btn.active { animation: favPop 0.3s ease; } @keyframes favPop { 0% { transform: scale(1); } 45% { transform: scale(1.3); } 100% { transform: scale(1); } } .add-cart-btn { transition: transform 0.2s ease, box-shadow 0.2s ease; } .add-cart-btn:hover { transform: translateY(-2px); box-shadow: 0 6px 18px rgba(212,175,55,0.4); } .add-cart-btn:active { transform: scale(0.96); } @keyframes skeletonPulse { 0%, 100% { opacity: 0.5; } 50% { opacity: 1; } } .skel { animation: skeletonPulse 1.4s ease-in-out infinite; background: #23231f; } @keyframes toastPop { from { opacity: 0; transform: translateX(-50%) translateY(10px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }`}</style>
<div style={S.tickerTrack}>
{[...tickerProducts, ...tickerProducts].map((p, i) => (
<a key={i} className="product-card" href={productUrl(p)} style={{ ...S.tickerItem, display: "block", position: "relative", textDecoration: "none", color: "inherit" }} onClick={(e) => { e.preventDefault(); setSelectedProduct(p); }}>
<button className={"fav-btn" + (favorites.includes(p.id) ? " active" : "")} onClick={e => { e.preventDefault(); e.stopPropagation(); toggleFavorite(p.id); }} style={S.favBtn(favorites.includes(p.id))} aria-label="Favorito">{favorites.includes(p.id) ? "♥" : "♡"}</button>
<img className="card-img" src={optimizeImg(getProductImage(p), "m")} alt={getProductName(p)} style={S.cardImg} loading="lazy" decoding="async" onError={(e) => { e.target.src = "https://placehold.co/300x300?text=Sin+Imagen"; }} />
<div style={S.cardBody}>
<div style={S.cardName}>{getProductName(p)}</div>
<div style={S.cardPrice}>
{cyberAplica(p) ? precioCyberJSX(p, getProductPrice(p)) : (<>
<span>{formatPrice(getProductPrice(p))}</span>
{getDiscountPercent(p) && <span style={S.originalPrice}>{formatPrice(getProductOriginalPrice(p))}</span>}
{getDiscountPercent(p) && <span style={S.discountBadge}>-{getDiscountPercent(p)}%</span>}
</>)}
</div>
<div style={S.badgeRow}>
{getProductDisp(p) === "stock"
? <span style={S.badgeStock}><span style={S.badgeStockDot}></span>En Stock</span>
: getProductDisp(p) === "agotado"
? <span style={S.badgeAgotado}>● Agotado</span>
: <span style={S.badgePedido}>Por Pedido · {getProductDias(p)} dias hab.</span>
}
{getUrgencyMsg(p) && <span style={S.urgencyBadge}>{getUrgencyMsg(p)}</span>}
</div>
{getProductDisp(p) === "agotado"
? <button className="add-cart-btn" style={{ ...S.btnOutline, width: "100%", marginTop: "auto", padding: "10px" }} onClick={e => { e.preventDefault(); e.stopPropagation(); setSelectedProduct(p); }}>🔔 Avisarme</button>
: <button className="add-cart-btn" style={{ ...S.btn, width: "100%", marginTop: "auto" }} onClick={e => { e.preventDefault(); e.stopPropagation(); addToCart(p); }}>Agregar al Carrito</button>}
</div>
</a>
))}
</div>
</div>
{(() => {
const resenasPublicadas = resenas.filter(r => r.estado !== "pendiente");
return (
<div style={{ ...S.section, padding: "40px 20px" }}>
<div style={{ ...S.sectionTitle, fontSize: "20px", marginBottom: "10px" }}>Opiniones de Clientes</div>
<p style={{ color: "#7a7a7a", fontSize: "13px", textAlign: "center", marginTop: "-4px", marginBottom: "16px" }}>Sobre nuestra atención y la entrega de sus pedidos, verificadas antes de publicarse.</p>
{avgRating && <div style={{ textAlign: "center", marginBottom: "16px" }}><span style={{ ...S.ratingBadge, fontSize: "16px" }}>★ {avgRating} de 5 · {reviewCount} {reviewCount === 1 ? "opinion verificada" : "opiniones verificadas"}</span></div>}
{resenasPublicadas.length === 0 ? (
<p style={{ color: "#7a7a7a", textAlign: "center" }}>Todavia no hay opiniones cargadas.</p>
) : (
<div className="gs-reviews-scroll">
<div className="gs-reviews-track">
{[...resenasPublicadas, ...resenasPublicadas].map((r, i) => (
<div key={r.id + "-" + i} className="gs-review-card">
<div className="gs-review-card-head">
{r.foto ? (
<img src={optimizeImg(r.foto, "t")} alt={r.nombre} loading="lazy" decoding="async" className="gs-review-avatar" />
) : (
<div className="gs-review-avatar-fallback">{(r.nombre || "?").trim().charAt(0).toUpperCase()}</div>
)}
<div>
<div className="gs-review-name">{r.nombre}</div>
{r.ciudad && <div className="gs-review-city">{r.ciudad}</div>}
</div>
</div>
<div className="gs-review-stars">{"★".repeat(r.estrellas || 5)}{"☆".repeat(5 - (r.estrellas || 5))}</div>
<p className="gs-review-text">"{r.texto}"</p>
</div>
))}
</div>
</div>
)}
<div style={{ textAlign: "center", marginTop: "18px" }}>
<a href="/opinar" onClick={(e) => { e.preventDefault(); setPage("opinar"); window.history.pushState({}, "", "/opinar"); window.scrollTo(0, 0); }} style={{ color: "#8a6d1f", fontSize: "13px", textDecoration: "underline", cursor: "pointer" }}>¿Ya nos compraste? Contanos tu experiencia</a>
</div>
</div>
);
})()}
  
<div style={S.loyaltySection} id="loyaltySection"><div style={S.loyaltyCard}><div style={S.loyaltyTitle}>Programa de Fidelizacion Esencia Perfumeria</div><p style={{ color: "#fff", maxWidth: 560, margin: "0 auto" }}>Cada compra suma puntos! Por cada $100.000 de compra sumas 100 puntos, y con 300 puntos obtenes $10.000 de descuento en tu proximo pedido.</p><div style={S.loyaltyGrid}><div style={S.loyaltyStep}><div style={{ color: "#d4af37", fontWeight: 700, marginBottom: 4 }}>1. Compra</div><div style={{ color: "#bdbdbd", fontSize: 13 }}>Crea tu cuenta con tu correo y compra tus perfumes favoritos.</div></div><div style={S.loyaltyStep}><div style={{ color: "#d4af37", fontWeight: 700, marginBottom: 4 }}>2. Suma puntos</div><div style={{ color: "#bdbdbd", fontSize: 13 }}>$100.000 de compra = 100 puntos acumulados a tu cuenta.</div></div><div style={S.loyaltyStep}><div style={{ color: "#d4af37", fontWeight: 700, marginBottom: 4 }}>3. Canjea</div><div style={{ color: "#bdbdbd", fontSize: 13 }}>300 puntos = $10.000 de descuento en tu proximo pedido.</div></div></div><div style={{ marginTop: 22, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, maxWidth: 380, marginLeft: "auto", marginRight: "auto" }}>{user ? (<><p style={{ color: "#bdbdbd", fontSize: 13, margin: 0 }}>Conectado como {user.email}</p>{customerPoints !== null && (<p style={{ color: "#d4af37", fontWeight: 700, margin: 0 }}>Tenes {customerPoints} puntos = {formatPrice(pointsToDiscount(customerPoints))} de descuento disponible</p>)}<button style={S.btnOutline} onClick={() => loadMyPoints(user.uid)} disabled={pointsLoading}>{pointsLoading ? "Consultando..." : "Actualizar mis puntos"}</button></>) : (<><p style={{ color: "#bdbdbd", fontSize: 14, margin: 0 }}>Inicia sesion con tu correo para ver y usar tus puntos.</p><button style={S.btn} onClick={() => { setAccountMode("login"); setAccountError(""); setShowAccountModal(true); }}>Ingresar / Crear cuenta</button></>)}</div></div></div>
<div style={{ padding: "10px 20px 40px", maxWidth: "1200px", margin: "0 auto" }}>
<div style={{ background: "linear-gradient(135deg, #14311f, #0f0f0f)", border: "1px solid #25D366", borderRadius: "16px", padding: "30px 24px", textAlign: "center" }}>
<div style={{ fontFamily: "'Playfair Display', serif", color: "#fff", fontSize: "clamp(20px,3.5vw,26px)", fontWeight: "700", marginBottom: "8px" }}>Sumate a la Lista VIP de WhatsApp</div>
<p style={{ color: "#bdbdbd", maxWidth: 520, margin: "0 auto 18px" }}>Enterate primero de lanzamientos, stock nuevo y promos exclusivas, directo por WhatsApp. Sin spam, te escribimos solo cuando vale la pena.</p>
<a href={`https://api.whatsapp.com/send?phone=5492914261941&text=${encodeURIComponent("⭐ *LISTA VIP*\n" + WA_LINEA + "\nQuiero sumarme a la Lista VIP para enterarme de promos y novedades 💛")}`} target="_blank" rel="noreferrer" onClick={() => { try { if (window.fbq) window.fbq("track", "Lead"); if (window.gtag) window.gtag("event", "generate_lead"); } catch (e) {} }} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "13px 24px", fontSize: "15px", fontWeight: "700", borderRadius: "10px", background: "#25D366", color: "#fff", textDecoration: "none" }}>💬 Sumarme a la Lista VIP</a>
</div>
</div>
{selectedProduct && (
<div className="gs-pdp-overlay" onClick={() => setSelectedProduct(null)}>
<style>{`
.gs-pdp-overlay { position: fixed; inset: 0; z-index: 200; background: #0b0b0b; overflow-y: auto; -webkit-overflow-scrolling: touch; animation: gsPdpFadeIn .22s ease; }
@keyframes gsPdpFadeIn { from { opacity: 0; } to { opacity: 1; } }
.gs-pdp-grid { max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; min-height: 100%; }
.gs-pdp-top { display: flex; flex-direction: column; width: 100%; }
.gs-pdp-media { background: #050505; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 70px 20px 24px; }
.gs-pdp-info { padding: 24px 18px 130px; }
.gs-pdp-topbtn { position: fixed; top: 18px; width: 42px; height: 42px; border-radius: 50%; border: 1px solid rgba(212,175,55,0.35); background: rgba(15,15,15,0.75); backdrop-filter: blur(6px); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 18px; z-index: 220; transition: transform .15s ease, background .15s ease; }
.gs-pdp-topbtn:hover { transform: scale(1.08); background: rgba(212,175,55,0.18); }
.gs-pdp-mainimg-wrap { width: 100%; max-width: 460px; background: #fdfaf3; border-radius: 20px; padding: 30px; box-shadow: 0 24px 70px rgba(0,0,0,0.5); }
.gs-pdp-mainimg { width: 100%; max-height: 46vh; object-fit: contain; display: block; }
.gs-pdp-thumbs { display: flex; gap: 10px; margin-top: 18px; overflow-x: auto; max-width: 460px; width: 100%; justify-content: center; }
.gs-pdp-name { margin: 0 0 10px; font-family: 'Playfair Display', serif; font-size: clamp(24px, 4vw, 34px); line-height: 1.15; }
.gs-pdp-price { font-size: clamp(26px, 3.4vw, 34px); font-weight: 900; color: #d4af37; margin-bottom: 14px; }
.gs-pdp-sticky-cta { position: fixed; bottom: 0; left: 0; right: 0; background: rgba(12,12,12,0.97); backdrop-filter: blur(8px); border-top: 1px solid #2b2b2b; padding: 12px 16px; display: flex; gap: 12px; align-items: center; z-index: 210; }
.gs-pdp-sticky-cta .gs-pdp-sticky-price { color: #d4af37; font-weight: 800; font-size: 16px; white-space: nowrap; }
.gs-pdp-photos-toggle, .gs-pdp-info-toggle { display: none; }
@media (max-width: 899px) {
.gs-mobile-collapsed { display: none !important; }
.gs-pdp-photos-toggle, .gs-pdp-info-toggle { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 16px; padding: 13px 16px; background: transparent; border: 1px solid #d4af37; color: #d4af37; border-radius: 10px; font-size: 14px; font-weight: 700; cursor: pointer; text-align: center; }
}
@media (min-width: 900px) {
.gs-pdp-top { flex-direction: row; align-items: flex-start; }
.gs-pdp-media { position: sticky; top: 0; width: 50%; height: 100vh; padding: 48px; overflow-y: auto; }
.gs-pdp-mainimg { max-height: 60vh; }
.gs-pdp-info { width: 50%; padding: 90px 64px 64px 40px; }
.gs-pdp-sticky-cta { display: none; }
}
.gs-pdp-below { width: 100%; padding: 10px 20px 60px; box-sizing: border-box; }
.gs-pdp-section-title { font-size: 22px; font-weight: 700; margin-bottom: 18px; padding-bottom: 8px; border-bottom: 2px solid #d4af37; font-family: 'Playfair Display', serif; color: #fff; }
.gs-pdp-reviews-block { margin-bottom: 44px; }
.gs-pdp-reviews-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; }
.gs-pdp-similar-scroll { display: flex; gap: 14px; overflow-x: auto; padding-bottom: 8px; -webkit-overflow-scrolling: touch; }
.gs-pdp-similar-card { display: block; flex-shrink: 0; width: 175px; background: #1a1a1a; border: 1px solid #2b2b2b; border-radius: 10px; padding: 10px; cursor: pointer; transition: border-color .15s ease; text-decoration: none; color: inherit; }
.gs-pdp-similar-card:hover { border-color: #d4af37; }
.gs-pdp-section-title-sm { font-size: 17px; font-weight: 700; margin-bottom: 14px; padding-bottom: 6px; border-bottom: 1px solid #3a3a3a; font-family: 'Playfair Display', serif; color: #cfcfcf; }
`}</style>
<div className="gs-pdp-grid" onClick={e => e.stopPropagation()}>
<button onClick={() => setSelectedProduct(null)} className="gs-pdp-topbtn" style={{ right: "20px" }} aria-label="Cerrar">✕</button>
<button onClick={() => handleShareProduct(selectedProduct)} className="gs-pdp-topbtn" style={{ right: "72px" }} aria-label="Compartir">📤</button>
<button onClick={() => toggleFavorite(selectedProduct.id)} className="gs-pdp-topbtn" style={{ right: "124px", color: favorites.includes(selectedProduct.id) ? "#d4af37" : "#fff" }} aria-label="Favorito">{favorites.includes(selectedProduct.id) ? "♥" : "♡"}</button>
<div className="gs-pdp-top">
<div className="gs-pdp-media">
<div className="gs-pdp-mainimg-wrap">
<img className="gs-pdp-mainimg" src={optimizeImg(modalActiveImg || getProductImage(selectedProduct))} alt={getProductName(selectedProduct)} />
</div>
{(() => {
const pdpPhotos = [selectedProduct.imageUrl, selectedProduct.foto2, selectedProduct.foto3, selectedProduct.fotoMano, selectedProduct.fotoCaja].filter(Boolean);
return pdpPhotos.length > 1 && (
<>
{!showAllPhotos && (
<button type="button" className="gs-pdp-photos-toggle" onClick={() => setShowAllPhotos(true)}>📷 Ver más fotos ({pdpPhotos.length})</button>
)}
<div className={"gs-pdp-thumbs" + (showAllPhotos ? "" : " gs-mobile-collapsed")}>
{pdpPhotos.map((src, i) => (
<img key={i} src={optimizeImg(src, "t")} loading="lazy" decoding="async" onClick={() => setModalActiveImg(src)} style={{ width: "56px", height: "56px", objectFit: "cover", borderRadius: "6px", cursor: "pointer", border: (modalActiveImg || getProductImage(selectedProduct)) === src ? "2px solid #d4af37" : "2px solid transparent", flexShrink: 0, background: "#fff" }} />
))}
</div>
</>
);
})()}
{selectedProduct.videoUrl && (
<video src={selectedProduct.videoUrl} controls style={{ width: "100%", maxWidth: "460px", borderRadius: "10px", marginTop: "16px", background: "#000" }} />
)}
</div>
<div className="gs-pdp-info">
<h2 className="gs-pdp-name">{getProductName(selectedProduct)}</h2>
{avgRating && <div style={{ ...S.ratingBadge, marginBottom: "10px" }}>★ {avgRating} de 5 · {reviewCount} {reviewCount === 1 ? "opinión verificada" : "opiniones verificadas"} de clientes de Esencia</div>}
<div className="gs-pdp-price">
{cyberAplica(selectedProduct) ? (<span style={{ display: "inline-flex", alignItems: "baseline", gap: "10px", flexWrap: "wrap" }}>{precioCyberJSX(selectedProduct, getProductPrice(selectedProduct), "18px")}</span>) : (<>
{getDiscountPercent(selectedProduct) && <span style={{ ...S.originalPrice, fontSize: "18px" }}>{formatPrice(getProductOriginalPrice(selectedProduct))}</span>}
{formatPrice(getProductPrice(selectedProduct))}
{getDiscountPercent(selectedProduct) && <span style={S.discountBadge}>-{getDiscountPercent(selectedProduct)}%</span>}
</>)}
</div>
<div style={{ fontSize: "13px", color: "#bdbdbd", lineHeight: 1.5, margin: "4px 0 10px" }}>{!cyberOn && !esGiftCard(selectedProduct) && Number(getProductPrice(selectedProduct)) > 0 && <><span style={{ color: "#9ddb9d", fontWeight: 700 }}>💸 {formatPrice(Math.round(getProductPrice(selectedProduct) * (100 - TRANSFERENCIA_PCT) / 100))} con transferencia o efectivo ({TRANSFERENCIA_PCT}% OFF)</span><br /></>}💳 Débito o crédito en cuotas (el interés lo calcula tu banco)<br />📦 Envío gratis a todo el país desde {formatPrice(ENVIO_GRATIS_PAIS)}</div>
{getProductDisp(selectedProduct) === "stock"
? <span style={S.badgeStock}><span style={S.badgeStockDot}></span>En Stock - Disponible ahora</span>
: getProductDisp(selectedProduct) === "agotado"
? <span style={S.badgeAgotado}>● Agotado por el momento</span>
: <span style={S.badgePedido}>Por Pedido · {getProductDias(selectedProduct)} dias habiles</span>
}
{getUrgencyMsg(selectedProduct) && <div style={{ ...S.urgencyBadge, display: "inline-block", marginTop: "8px" }}>{getUrgencyMsg(selectedProduct)}</div>}
{hasDecant(selectedProduct) && (
<div className="gs-pdp-decant" style={{ margin: "12px 0 4px", padding: "12px 14px", background: "rgba(212,175,55,0.08)", border: "1px solid rgba(212,175,55,0.45)", borderRadius: "12px" }}>
<div style={{ color: "#d4af37", fontSize: "13px", fontWeight: 800, marginBottom: "8px" }}>💧 También en decant · probalo sin comprar el frasco entero</div>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
{getDecantPrice5(selectedProduct) && (
<button style={{ ...S.btn, flex: "1 1 140px", padding: "11px 8px", background: "transparent", border: "1px solid #d4af37", color: "#f5e3a1", fontSize: "14px", fontWeight: 800 }} onClick={() => { addDecantToCart(selectedProduct, 5); setSelectedProduct(null); }}>5 ml · {formatPrice(priceCyber(selectedProduct, getDecantPrice5(selectedProduct)))}</button>
)}
{getDecantPrice10(selectedProduct) && (
<button style={{ ...S.btn, flex: "1 1 140px", padding: "11px 8px", background: "transparent", border: "1px solid #d4af37", color: "#f5e3a1", fontSize: "14px", fontWeight: 800 }} onClick={() => { addDecantToCart(selectedProduct, 10); setSelectedProduct(null); }}>10 ml · {formatPrice(priceCyber(selectedProduct, getDecantPrice10(selectedProduct)))}</button>
)}
</div>
</div>
)}
{(() => { const ch = notasChipsDe(selectedProduct); if (ch.length === 0) return null; return (
<div className="gs-pdp-notes" style={{ margin: "12px 0 4px" }}>
<style>{"@media (min-width:701px){.gs-pdp-notes{display:none;}}"}</style>
<div style={{ fontSize: "11px", color: "#9a9a9a", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: "6px" }}>🌸 Notas principales</div>
<div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>{ch.map((n, i) => <span key={i} style={{ background: "rgba(212,175,55,0.12)", border: "1px solid rgba(212,175,55,0.45)", color: "#f5e3a1", borderRadius: "999px", padding: "4px 11px", fontSize: "12.5px", fontWeight: 600 }}>{n}</span>)}</div>
</div>
); })()}
{(selectedProduct.marca || selectedProduct.genero || selectedProduct.tipoPerfume || selectedProduct.temporada || selectedProduct.duracion || selectedProduct.notas || selectedProduct.notasSalida || selectedProduct.notasCorazon || selectedProduct.notasFondo || selectedProduct.descripcion) && !showFullInfo && (
<button type="button" className="gs-pdp-info-toggle" onClick={() => setShowFullInfo(true)}>Descubrí {getProductName(selectedProduct)} acá ❤️</button>
)}
<div className={"gs-pdp-fullinfo" + (showFullInfo ? "" : " gs-mobile-collapsed")}>
{(selectedProduct.marca || selectedProduct.genero || selectedProduct.tipoPerfume || selectedProduct.temporada || selectedProduct.duracion) && (
<div style={S.specsGrid}>
{selectedProduct.marca && (
<div style={S.specItem}><span style={S.specIcon}><SpecIcon name="marca" /></span><div><div style={S.specLabel}>Marca</div><div style={S.specValue}>{selectedProduct.marca}</div></div></div>
)}
{selectedProduct.genero && (
<div style={S.specItem}><span style={S.specIcon}><SpecIcon name="genero" /></span><div><div style={S.specLabel}>Genero</div><div style={S.specValue}>{generoLabel(selectedProduct.genero)}</div></div></div>
)}
{selectedProduct.tipoPerfume && (
<div style={S.specItem}><span style={S.specIcon}><SpecIcon name="tipo" /></span><div><div style={S.specLabel}>Tipo</div><div style={S.specValue}>{tipoLabel(selectedProduct.tipoPerfume)}</div></div></div>
)}
{selectedProduct.temporada && (
<div style={S.specItem}><span style={S.specIcon}><SpecIcon name="temporada" /></span><div><div style={S.specLabel}>Temporada ideal</div><div style={S.specValue}>{temporadaLabel(selectedProduct.temporada)}</div></div></div>
)}
{selectedProduct.duracion && (
<div style={S.specItem}><span style={S.specIcon}><SpecIcon name="duracion" /></span><div><div style={S.specLabel}>Duracion</div><div style={S.specValue}>{selectedProduct.duracion}</div></div></div>
)}
</div>
)}
{selectedProduct.notas && (
<div style={{ margin: "0 0 14px", padding: "14px 16px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "12px" }}>
<div style={{ ...S.specLabel, display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}><span style={S.specIcon}><SpecIcon name="notas" /></span>Notas olfativas</div>
{notasEsCorto(selectedProduct.notas) ? <NotasChips text={selectedProduct.notas} /> : <TextoRecortable key={"n" + selectedProduct.id} text={selectedProduct.notas} lines={3} style={{ fontSize: "14px", color: "#e8e8e8", lineHeight: 1.55, fontWeight: 400 }} />}
</div>
)}
{(selectedProduct.notasSalida || selectedProduct.notasCorazon || selectedProduct.notasFondo) && (
<div style={{ marginTop: "16px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "10px", padding: "14px 16px" }}>
<div style={{ color: "#d4af37", fontWeight: "bold", fontSize: "14px", marginBottom: "10px" }}>Piramide Olfativa</div>
{selectedProduct.notasSalida && (
<div style={{ marginBottom: "12px" }}>
<div style={{ fontSize: "11px", color: "#9a9a9a", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "4px" }}>Notas de salida</div>
{/[.:]/.test(selectedProduct.notasSalida) ? <TextoRecortable key={"notasSalida" + selectedProduct.id} text={selectedProduct.notasSalida} lines={2} style={{ fontSize: "14px", color: "#e8e8e8", lineHeight: 1.5 }} /> : <NotasChips text={selectedProduct.notasSalida} />}
</div>
)}
{selectedProduct.notasCorazon && (
<div style={{ marginBottom: "12px" }}>
<div style={{ fontSize: "11px", color: "#9a9a9a", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "4px" }}>Notas de corazon</div>
{/[.:]/.test(selectedProduct.notasCorazon) ? <TextoRecortable key={"notasCorazon" + selectedProduct.id} text={selectedProduct.notasCorazon} lines={2} style={{ fontSize: "14px", color: "#e8e8e8", lineHeight: 1.5 }} /> : <NotasChips text={selectedProduct.notasCorazon} />}
</div>
)}
{selectedProduct.notasFondo && (
<div>
<div style={{ fontSize: "11px", color: "#8a8a8a", textTransform: "uppercase", letterSpacing: "0.05em" }}>Notas de fondo</div>
{/[.:]/.test(selectedProduct.notasFondo) ? <TextoRecortable key={"notasFondo" + selectedProduct.id} text={selectedProduct.notasFondo} lines={2} style={{ fontSize: "14px", color: "#e8e8e8", lineHeight: 1.5 }} /> : <NotasChips text={selectedProduct.notasFondo} />}
</div>
)}
</div>
)}
{selectedProduct.descripcion && <div style={{ marginTop: "14px" }}><TextoRecortable key={"d" + selectedProduct.id} text={selectedProduct.descripcion} lines={4} style={{ color: "#bdbdbd", lineHeight: "1.6", fontSize: "14.5px" }} /></div>}
</div>
{selectedProduct.inspiradoEn && !showSimilarInfo && (
<button type="button" className="gs-pdp-info-toggle" onClick={() => setShowSimilarInfo(true)}>Descubrí a qué se parece ❤️</button>
)}
{selectedProduct.inspiradoEn && (
<div className={showSimilarInfo ? "" : "gs-mobile-collapsed"}>
<div style={S.compareBox}>
<div style={{ fontWeight: "bold", marginBottom: "6px" }}>{getProductName(selectedProduct)}</div>
<div style={{ color: "#d4af37", fontSize: "20px", lineHeight: "1" }}>&#8595;</div>
<div style={{ fontSize: "13px", color: "#bdbdbd", margin: "4px 0" }}>Se parece a / Inspirado en</div>
<div style={{ fontWeight: "bold", fontSize: "17px" }}>{selectedProduct.inspiradoEn}</div>
{Number(selectedProduct.similitud) > 0 && (
<div style={{ color: "#d4af37", fontWeight: "900", fontSize: "22px", marginTop: "6px" }}>{Number(selectedProduct.similitud)}%</div>
)}
</div>
</div>
)}
{getProductDisp(selectedProduct) === "agotado" ? (
<div style={{ marginTop: "20px", background: "#1a1a1a", border: "1px solid #3a2a2a", borderRadius: "10px", padding: "16px" }}>
{notifyDone ? (
<p style={{ color: "#9ddb9d", margin: 0, textAlign: "center", fontWeight: "600" }}>✓ Listo, te avisamos por WhatsApp apenas vuelva el stock.</p>
) : (
<>
<p style={{ color: "#e8ddc0", margin: "0 0 10px", fontSize: "14px" }}>🔔 Este perfume esta agotado por el momento. Dejanos tu WhatsApp y te avisamos apenas vuelva.</p>
<input id="gs-pdp-notify-input" style={{ ...S.input, marginBottom: "10px" }} type="tel" placeholder="Tu WhatsApp (ej: 291 4261941)" value={notifyPhone} onChange={e => setNotifyPhone(e.target.value)} />
<button style={{ ...S.btn, width: "100%", padding: "12px" }} disabled={notifySubmitting} onClick={() => handleNotifyStock(selectedProduct)}>{notifySubmitting ? "Guardando..." : "Avisarme cuando vuelva"}</button>
</>
)}
</div>
) : (
<>
<button style={{ ...S.btn, width: "100%", padding: "13px", marginTop: "20px", fontSize: "16px" }} onClick={() => { addToCart(selectedProduct); setSelectedProduct(null); }}>Agregar al Carrito</button>
<button style={S.quickBuyBtn} onClick={() => handleQuickBuy(selectedProduct)}>⚡ Comprar Ahora</button>
</>
)}
<button type="button" onClick={() => abrirConsulta("producto", selectedProduct)} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", width: "100%", padding: "13px", marginTop: "10px", fontSize: "15px", fontWeight: "700", borderRadius: "10px", background: "#25D366", color: "#fff", textDecoration: "none" , border: "none", cursor: "pointer" }}>💬 Consultar por WhatsApp</button>
<a href="/confianza" onClick={(e) => { e.preventDefault(); setSelectedProduct(null); setPage("confianza"); window.history.pushState({}, "", "/confianza"); window.scrollTo(0, 0); }} style={{ display: "block", textAlign: "center", marginTop: "12px", fontSize: "13px", color: "#bdbdbd", textDecoration: "none" }}>✔ Originales · 🔒 Pago seguro · 🔄 Cambios — <span style={{ color: "#d4af37", fontWeight: 700 }}>Comprá con confianza ›</span></a>
</div>
</div>
<div className="gs-pdp-below">
{pdpSimilarProducts.length > 0 && (
<div className="gs-pdp-similar-block">
<div className="gs-pdp-section-title">Productos Similares</div>
<div className="gs-pdp-similar-scroll">
{pdpSimilarProducts.map(p => (
<a key={p.id} className="gs-pdp-similar-card" href={productUrl(p)} onClick={(e) => { e.preventDefault(); setSelectedProduct(p); const ov = document.querySelector(".gs-pdp-overlay"); if (ov) ov.scrollTop = 0; }}>
<img src={optimizeImg(getProductImage(p), "t")} alt={getProductName(p)} loading="lazy" decoding="async" style={{ width: "100%", height: "120px", objectFit: "contain", background: "#fff", borderRadius: "6px", marginBottom: "8px" }} />
<div style={{ fontSize: "12px", color: "#fff", marginBottom: "6px", minHeight: "32px", lineHeight: "1.3" }}>{getProductName(p)}</div>
<div style={{ fontSize: "13px", color: "#d4af37", fontWeight: "700" }}>{formatPrice(priceCyber(p, getProductPrice(p)))}</div>
{getDiscountPercent(p) && <div style={{ fontSize: "11px", color: "#8a8a8a", textDecoration: "line-through" }}>{formatPrice(getProductOriginalPrice(p))}</div>}
</a>
))}
</div>
</div>
)}
<div className="gs-pdp-reviews-block">
<div className="gs-pdp-section-title-sm">Opiniones de Clientes</div>
{avgRating && <div style={{ ...S.ratingBadge, marginBottom: "12px" }}>★ {avgRating} de 5 · {reviewCount} {reviewCount === 1 ? "opinion" : "opiniones"}</div>}
{resenasPublicadas.length === 0 ? (
<p style={{ color: "#8a8a8a" }}>Todavia no hay opiniones cargadas.</p>
) : (
<div className="gs-reviews-scroll">
<div className="gs-reviews-track">
{[...resenasPublicadas.slice(0, 6), ...resenasPublicadas.slice(0, 6)].map((r, i) => (
<div key={r.id + "-" + i} className="gs-review-card">
<div className="gs-review-card-head">
{r.foto ? (
<img src={optimizeImg(r.foto, "t")} alt={r.nombre} loading="lazy" decoding="async" className="gs-review-avatar" />
) : (
<div className="gs-review-avatar-fallback">{(r.nombre || "?").trim().charAt(0).toUpperCase()}</div>
)}
<div>
<div className="gs-review-name">{r.nombre}</div>
{r.ciudad && <div className="gs-review-city">{r.ciudad}</div>}
</div>
</div>
<div className="gs-review-stars">{"★".repeat(r.estrellas || 5)}{"☆".repeat(5 - (r.estrellas || 5))}</div>
<p className="gs-review-text">"{r.texto}"</p>
</div>
))}
</div>
</div>
)}
<div style={{ textAlign: "center", marginTop: "16px" }}>
<a href="/opinar" onClick={(e) => { e.preventDefault(); setSelectedProduct(null); setPage("opinar"); window.history.pushState({}, "", "/opinar"); window.scrollTo(0, 0); }} style={{ color: "#d4af37", fontSize: "13px", textDecoration: "underline", cursor: "pointer" }}>¿Ya nos compraste? Contanos tu experiencia</a>
</div>
</div>
</div>
<div className="gs-pdp-sticky-cta">
<span className="gs-pdp-sticky-price">{formatPrice(priceCyber(selectedProduct, getProductPrice(selectedProduct)))}</span>
{getProductDisp(selectedProduct) === "agotado" ? (
<button style={{ ...S.btn, flex: 1, padding: "12px" }} disabled={notifySubmitting || notifyDone} onClick={() => notifyPhone.trim() ? handleNotifyStock(selectedProduct) : document.getElementById("gs-pdp-notify-input")?.focus()}>{notifyDone ? "✓ Listo" : "🔔 Avisarme"}</button>
) : (
<button style={{ ...S.btn, flex: 1, padding: "12px" }} onClick={() => { addToCart(selectedProduct); setSelectedProduct(null); }}>Agregar al Carrito</button>
)}
</div>
</div>
</div>
)}
{showAccountModal && (
<div style={S.modal} onClick={() => setShowAccountModal(false)}>
<div style={S.modalBox} onClick={e => e.stopPropagation()}>
<button onClick={() => setShowAccountModal(false)} style={{ position: "fixed", top: "16px", right: "16px", background: "rgba(0,0,0,0.65)", border: "none", color: "#fff", fontSize: "20px", cursor: "pointer", width: "40px", height: "40px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60 }}>x</button>
{user ? (
<div>
<h2 style={{ marginTop: 0, fontFamily: "'Playfair Display', serif", color: "#d4af37" }}>Mi Cuenta</h2>
<p style={{ color: "#bdbdbd" }}>Sesion iniciada como <strong style={{ color: "#fff" }}>{user.email}</strong></p>
<div style={{ ...S.cartPointsBox, marginTop: 16 }}>
{pointsLoading ? <p style={{ color: "#bdbdbd", margin: 0 }}>Consultando tus puntos...</p> : (
<p style={{ color: "#d4af37", fontWeight: 700, margin: 0 }}>Tenes {customerPoints || 0} puntos = {formatPrice(pointsToDiscount(customerPoints))} de descuento disponible</p>
)}
<button style={{ ...S.btnOutline, marginTop: 10, width: "100%" }} onClick={() => loadMyPoints(user.uid)} disabled={pointsLoading}>Actualizar puntos</button>
</div>
<div style={{ ...S.cartPointsBox, marginTop: 16 }}><p style={{ color: "#d4af37", fontWeight: 700, margin: 0 }}>Programa de Referidos</p><p style={{ color: "#bdbdbd", margin: "6px 0" }}>Invita a un amigo y ambos reciben $1.000 de descuento.</p><p style={{ color: "#bdbdbd", margin: "6px 0" }}>Tu codigo: <strong style={{ color: "#fff", letterSpacing: "1px" }}>{referralCode || "..."}</strong></p>{referralCredit > 0 && (<p style={{ color: "#d4af37", fontWeight: 700, margin: "6px 0" }}>Tenes {formatPrice(referralCredit)} de credito por referidos (se descuentan $1.000 por compra)</p>)}<a href={"https://api.whatsapp.com/send?text=" + encodeURIComponent("Te invito a comprar en Esencia Perfumeria! Usa mi codigo " + referralCode + " y ambos recibimos $1.000 de descuento en tu primera compra. https://www.esenciaperfumeria.com.ar")} target="_blank" rel="noreferrer" style={{ ...S.btnOutline, display: "block", textAlign: "center", textDecoration: "none", marginTop: 8 }}>Compartir mi codigo por WhatsApp</a></div>
<button onClick={() => { handleLogout(); setShowAccountModal(false); }} style={{ ...S.btnGray, width: "100%", marginTop: 16 }}>Cerrar Sesion</button>
</div>
) : (
<div>
<h2 style={{ marginTop: 0, fontFamily: "'Playfair Display', serif", color: "#d4af37" }}>{accountMode === "login" ? "Iniciar Sesion" : "Crear Cuenta"}</h2>
<p style={{ color: "#bdbdbd", marginBottom: 16 }}>Inicia sesion con tu correo para acumular y canjear puntos del programa de fidelizacion.</p>
<label style={S.label}>Correo electronico</label>
<input type="email" value={accountEmail} onChange={e => setAccountEmail(e.target.value)} style={{ ...S.input, marginBottom: 14 }} placeholder="tu@correo.com" />
<label style={S.label}>Contrasena</label>
<input type="password" value={accountPassword} onChange={e => setAccountPassword(e.target.value)} onKeyDown={e => e.key === "Enter" && handleAccountAuth()} style={{ ...S.input, marginBottom: 14 }} placeholder="Minimo 6 caracteres" />
{accountError && <p style={{ color: "#ff4444", marginBottom: 12 }}>{accountError}</p>}
<button onClick={handleAccountAuth} disabled={accountBusy} style={{ ...S.btn, width: "100%", padding: "12px", opacity: accountBusy ? 0.6 : 1 }}>{accountBusy ? "Un momento..." : (accountMode === "login" ? "Ingresar" : "Crear cuenta")}</button>
<button onClick={() => { setAccountMode(accountMode === "login" ? "signup" : "login"); setAccountError(""); }} style={{ ...S.btnOutline, width: "100%", padding: "10px", marginTop: 10 }}>{accountMode === "login" ? "No tenes cuenta? Registrate" : "Ya tenes cuenta? Ingresa"}</button>
</div>
)}
</div>
</div>
)}
{consultaModal && (
<div onClick={() => { if (!consultaEnviando) setConsultaModal(null); }} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.72)", zIndex: 400, display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }}>
<div onClick={e => e.stopPropagation()} style={{ background: "#141414", border: "1px solid rgba(212,175,55,0.5)", borderRadius: "16px", padding: "24px 22px", width: "100%", maxWidth: "380px", boxSizing: "border-box" }}>
<div style={{ color: "#d4af37", fontWeight: 800, fontSize: "18px", marginBottom: "6px", fontFamily: "'Playfair Display', serif" }}>Antes de escribirnos</div>
<div style={{ color: "#bdbdbd", fontSize: "13.5px", marginBottom: "16px" }}>{consultaModal.tipo === "general" ? "Dejanos tu nombre y te ayudamos por WhatsApp a elegir tu perfume con el Black Friday." : consultaModal.tipo === "carrito" ? "Dejanos tu nombre y te respondemos por WhatsApp con tu carrito a mano." : "Dejanos tu nombre y te respondemos por WhatsApp sobre " + getProductName(consultaModal.producto) + "."}</div>
<label style={{ color: "#e8ddc0", fontSize: "13px", fontWeight: 600 }}>Tu nombre *</label>
<input type="text" autoFocus value={consultaNombre} onChange={e => setConsultaNombre(e.target.value)} onKeyDown={e => { if (e.key === "Enter") enviarConsulta(); }} placeholder="Ej: Laura" style={{ ...S.input, marginTop: "6px", marginBottom: "12px" }} />
<label style={{ color: "#e8ddc0", fontSize: "13px", fontWeight: 600 }}>Tu teléfono <span style={{ color: "#8a8a8a", fontWeight: 400 }}>(opcional)</span></label>
<input type="tel" value={consultaTelefono} onChange={e => setConsultaTelefono(e.target.value)} onKeyDown={e => { if (e.key === "Enter") enviarConsulta(); }} placeholder="Ej: 291 555 1234" style={{ ...S.input, marginTop: "6px", marginBottom: "12px" }} />
{consultaError && <div style={{ color: "#ff8a8a", fontSize: "13px", marginBottom: "10px" }}>{consultaError}</div>}
<button type="button" onClick={enviarConsulta} disabled={consultaEnviando} style={{ width: "100%", padding: "13px", background: "#25D366", color: "#fff", border: "none", borderRadius: "10px", fontSize: "15px", fontWeight: 700, cursor: "pointer", opacity: consultaEnviando ? 0.6 : 1 }}>{consultaEnviando ? "Abriendo WhatsApp..." : "💬 Continuar a WhatsApp"}</button>
<button type="button" onClick={() => setConsultaModal(null)} disabled={consultaEnviando} style={{ width: "100%", marginTop: "8px", padding: "10px", background: "transparent", color: "#9a9a9a", border: "none", fontSize: "13px", cursor: "pointer" }}>Cancelar</button>
</div>
</div>
)}
{showQuiz && (
<div style={S.modal} onClick={() => setShowQuiz(false)}>
<div style={S.modalBox} onClick={e => e.stopPropagation()}>
<button onClick={() => setShowQuiz(false)} style={{ position: "fixed", top: "16px", right: "16px", background: "rgba(0,0,0,0.65)", border: "none", color: "#fff", fontSize: "20px", cursor: "pointer", width: "40px", height: "40px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60 }}>x</button>
<h2 style={{ marginTop: 0, marginBottom: 4, fontFamily: "'Playfair Display', serif", color: "#d4af37" }}>Encontrá tu perfume ideal</h2>
{quizStep < QUIZ_QUESTIONS.length ? (
<div>
<p style={{ color: "#8a8a8a", fontSize: 13, margin: "0 0 6px" }}>Pregunta {quizStep + 1} de {QUIZ_QUESTIONS.length}</p>
<div style={{ height: "4px", background: "#2b2b2b", borderRadius: "2px", marginBottom: "22px", overflow: "hidden" }}>
<div style={{ height: "100%", width: (quizStep / QUIZ_QUESTIONS.length * 100) + "%", background: "linear-gradient(135deg, #d4af37, #a8842c)", transition: "width .3s" }} />
</div>
<h3 style={{ marginTop: 0, marginBottom: "16px" }}>{QUIZ_QUESTIONS[quizStep].pregunta}</h3>
<div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
{QUIZ_QUESTIONS[quizStep].opciones.map(o => (
<button key={o.value + o.label} onClick={() => { setQuizAnswers(a => ({ ...a, [QUIZ_QUESTIONS[quizStep].key]: o.value })); setQuizStep(s => s + 1); }} style={{ ...S.btnOutline, textAlign: "left", padding: "13px 16px" }}>{o.label}</button>
))}
</div>
{quizStep > 0 && <button onClick={() => setQuizStep(s => s - 1)} style={{ ...S.btnGray, marginTop: "16px" }}>← Volver</button>}
</div>
) : (
<div>
<p style={{ color: "#bdbdbd", marginBottom: "16px" }}>Estos son los que más se ajustan a lo que buscás:</p>
<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
{getQuizRecommendations().map(p => (
<a key={p.id} href={productUrl(p)} style={{ display: "block", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "10px", cursor: "pointer", textDecoration: "none", color: "inherit" }} onClick={(e) => { e.preventDefault(); setShowQuiz(false); setSelectedProduct(p); }}>
<img src={optimizeImg(getProductImage(p), "t")} alt={getProductName(p)} loading="lazy" decoding="async" style={{ width: "100%", height: "90px", objectFit: "contain", background: "#fff", borderRadius: "6px", marginBottom: "8px" }} />
<div style={{ fontSize: "12px", marginBottom: "4px", lineHeight: "1.3" }}>{getProductName(p)}</div>
<div style={{ color: "#d4af37", fontWeight: "700", fontSize: "13px" }}>{formatPrice(priceCyber(p, getProductPrice(p)))}</div>
</a>
))}
</div>
{getQuizRecommendations().length === 0 && <p style={{ color: "#bdbdbd" }}>No encontramos un match exacto todavía. Probá de nuevo con otras respuestas o mirá todo el catálogo.</p>}
<button onClick={() => { setQuizStep(0); setQuizAnswers({ genero: "", ocasion: "", aroma: "", tipo: "" }); }} style={{ ...S.btnOutline, width: "100%", marginTop: "16px" }}>Volver a intentar</button>
<button onClick={() => setShowQuiz(false)} style={{ ...S.btn, width: "100%", marginTop: "10px" }}>Ver todo el catálogo</button>
</div>
)}
</div>
</div>
)}
{showCart && (
<div onClick={() => setShowCart(false)} style={S.cartBackdrop}>
<div onClick={(e) => e.stopPropagation()} style={S.cartOverlay}>
<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
<h3 style={{ margin: 0 }}>Tu Carrito</h3>
<button onClick={() => setShowCart(false)} style={{ background: "none", border: "none", color: "#fff", fontSize: "22px", cursor: "pointer" }}>x</button>
</div>
{cart.length === 0 ? (
<p style={{ color: "#bdbdbd" }}>El carrito esta vacio</p>
) : (
<>
{(cyberFase === "on" || cyberFase === "pre") && (() => {
const enCurso = cyberFase === "on";
const diff = Math.max((enCurso ? CYBER.fin : CYBER.inicio) - nowTick, 0);
const dd = Math.floor(diff / 86400000), hh = Math.floor((diff % 86400000) / 3600000), mm = Math.floor((diff % 3600000) / 60000);
const txt = (dd > 0 ? dd + (dd === 1 ? " día " : " días ") : "") + hh + " h " + mm + " min";
const restante = enCurso ? Math.max(0, Math.min(100, diff / (CYBER.fin - CYBER.inicio) * 100)) : 100;
const urgente = enCurso && diff < 6 * 3600000;
return (
<div style={{ background: "#2a2210", border: "1px solid " + (urgente ? "#ff6b4a" : "#d4af37"), borderRadius: "8px", padding: "12px 14px", marginBottom: "12px" }}>
<div style={{ fontSize: "13.5px", fontWeight: 800, color: urgente ? "#ff9a7a" : "#d4af37", marginBottom: "8px" }}>{enCurso ? (urgente ? "⚡ ¡Últimas horas! " : "🖤 Black Friday: ") + "te quedan " + txt + " con " + CYBER.pct + "% OFF (" + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes)" : "🖤 Black Friday empieza en " + txt + ": " + CYBER.pct + "% OFF en todo y " + CYBER.pct3 + "% llevando " + CYBER.min3 + " perfumes"}</div>
<div style={{ height: "6px", background: "#2b2b2b", borderRadius: "3px", overflow: "hidden" }}><div style={{ height: "100%", width: restante + "%", background: urgente ? "linear-gradient(90deg, #ff6b4a, #d4af37)" : "linear-gradient(135deg, #d4af37, #a8842c)", transition: "width .5s" }} /></div>
</div>
);
})()}
{festivoOn && navidadEnvioOk && (
<div style={{ background: "rgba(138,26,43,0.25)", border: "1px solid #8a1a2b", borderRadius: "8px", padding: "10px 14px", marginBottom: "12px", fontSize: "13px", color: "#fff3d6", fontWeight: "700" }}>🎄 Último pedido con envío a todo el país para Navidad: lunes 21/12. Pedí antes para llegar a tiempo.</div>
)}
{cyberOn && cyberPerf > 0 && cyberPerf < CYBER.min3 && (
<div style={{ background: "rgba(212,175,55,0.18)", border: "1px solid #d4af37", borderRadius: "8px", padding: "10px 14px", marginBottom: "12px", fontSize: "13px", color: "#fff3d6", fontWeight: "700" }}>
🖤 Sumá {CYBER.min3 - cyberPerf} perfume{CYBER.min3 - cyberPerf > 1 ? "s" : ""} más y tu descuento sube de {CYBER.pct}% a {CYBER.pct3}% en toda tu compra
</div>
)}
{cyberOn && cyberPerf >= CYBER.min3 && cyberDiscount > 0 && (
<div style={{ background: "rgba(126,168,122,0.22)", border: "1px solid #7ea87a", borderRadius: "8px", padding: "10px 14px", marginBottom: "12px", fontSize: "13px", color: "#eafce6", fontWeight: "700" }}>
🎉 Llevás {cyberPerf} perfumes: {CYBER.pct3}% OFF aplicado en toda tu compra (-{formatPrice(cyberDiscount)})
</div>
)}
<div style={{ background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "12px 14px", marginBottom: "16px" }}>
<div style={{ fontSize: "13px", color: neceserReached ? "#7ea87a" : "#e8ddc0", marginBottom: "8px" }}>
{neceserReached
? "🎁 ¡Listo! Te llevás un neceser de regalo con este pedido"
: <>🎁 Te faltan <strong style={{ color: "#d4af37" }}>{formatPrice(neceserRemaining)}</strong> para llevarte un neceser de regalo</>}
</div>
<div style={{ height: "6px", background: "#2b2b2b", borderRadius: "3px", overflow: "hidden" }}>
<div style={{ height: "100%", width: Math.min(100, (finalTotal / NECESER_THRESHOLD) * 100) + "%", background: neceserReached ? "#7ea87a" : "linear-gradient(135deg, #d4af37, #a8842c)", transition: "width .3s" }} />
</div>
<div style={{ fontSize: "11px", color: "#8a8a8a", marginTop: "6px" }}>Neceser de regalo cuando el total de tu compra (ya con descuento) llega a {formatPrice(NECESER_THRESHOLD)}. En Bahia Blanca el envio es gratis siempre.</div>
</div>
<div style={{ background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "12px 14px", marginBottom: "16px" }}>
<div style={{ fontSize: "13px", color: envioReached ? "#7ea87a" : "#e8ddc0", marginBottom: "8px" }}>
{envioReached
? (envioGratisCombo && envioRemaining > 0 ? "🚚 ¡Listo! Tu combo incluye envío gratis a todo el país" : "🚚 ¡Listo! Envío gratis a todo el país en este pedido")
: <>🚚 Te faltan <strong style={{ color: "#d4af37" }}>{formatPrice(envioRemaining)}</strong> para envío gratis a todo el país</>}
</div>
<div style={{ height: "6px", background: "#2b2b2b", borderRadius: "3px", overflow: "hidden" }}>
<div style={{ height: "100%", width: (envioReached ? 100 : Math.min(100, (finalTotal / ENVIO_GRATIS_PAIS) * 100)) + "%", background: envioReached ? "#7ea87a" : "linear-gradient(135deg, #d4af37, #a8842c)", transition: "width .3s" }} />
</div>
<div style={{ fontSize: "11px", color: "#8a8a8a", marginTop: "6px" }}>Envío gratis a todo el país desde {formatPrice(ENVIO_GRATIS_PAIS)} (total ya con descuento). Por debajo de ese monto coordinamos el costo por WhatsApp.</div>
</div>
{!cyberOn && decantComboCount > 0 && decantComboCount < DECANT_COMBO_MIN && (
<div style={{ background: "rgba(212,175,55,0.18)", border: "1px solid #d4af37", borderRadius: "8px", padding: "10px 14px", marginBottom: "16px", fontSize: "13px", color: "#fff3d6", fontWeight: "700" }}>
🎁 Sumá {DECANT_COMBO_MIN - decantComboCount} decant{DECANT_COMBO_MIN - decantComboCount > 1 ? "s" : ""} distinto{DECANT_COMBO_MIN - decantComboCount > 1 ? "s" : ""} más y llevate {Math.round(DECANT_COMBO_DISCOUNT_PCT * 100)}% OFF en todos tus decants
</div>
)}
{decantComboActive && (
<div style={{ background: "rgba(126,168,122,0.22)", border: "1px solid #7ea87a", borderRadius: "8px", padding: "10px 14px", marginBottom: "16px", fontSize: "13px", color: "#eafce6", fontWeight: "700" }}>
🎉 Set de {decantComboCount} decants distintos: {Math.round(DECANT_COMBO_DISCOUNT_PCT * 100)}% OFF aplicado (-{formatPrice(decantComboDiscount)})
</div>
)}
{!cyberOn && perfumeComboConfig && perfumeComboConfig.activo && perfumeComboPct > 0 && perfumeComboQty > 0 && perfumeComboQty < perfumeComboMin && (
<div style={{ background: "rgba(212,175,55,0.18)", border: "1px solid #d4af37", borderRadius: "8px", padding: "10px 14px", marginBottom: "16px", fontSize: "13px", color: "#fff3d6", fontWeight: "700" }}>
🎁 Sumá {perfumeComboMin - perfumeComboQty} perfume{perfumeComboMin - perfumeComboQty > 1 ? "s" : ""} más y llevate {Math.round(perfumeComboPct)}% OFF en tus perfumes
</div>
)}
{perfumeComboActive && (
<div style={{ background: "rgba(126,168,122,0.22)", border: "1px solid #7ea87a", borderRadius: "8px", padding: "10px 14px", marginBottom: "16px", fontSize: "13px", color: "#eafce6", fontWeight: "700" }}>
🎉 Combo de {perfumeComboQty} perfumes: {Math.round(perfumeComboPct)}% OFF aplicado (-{formatPrice(perfumeComboDiscount)})
</div>
)}
{cart.map(item => (
<div key={item.id} style={{ display: "flex", gap: "12px", marginBottom: "16px", alignItems: "center" }}>
<img src={optimizeImg(getProductImage(item), "t")} alt={getProductName(item)} loading="lazy" decoding="async" style={{ width: "60px", height: "60px", objectFit: "contain", background: "#fff", borderRadius: "6px" }} />
<div style={{ flex: 1 }}>
<div style={{ fontWeight: "bold", fontSize: "14px" }}>{getProductName(item)}</div>
{dispTextoItem(item) && <div style={{ fontSize: "11.5px", fontWeight: 700, color: dispTextoItem(item).startsWith("POR ENCARGO") ? "#f0b24a" : "#9ddb9d" }}>{dispTextoItem(item).startsWith("POR ENCARGO") ? "⏳ " : "✔ "}{dispTextoItem(item)}</div>}
{item.isCombo && Array.isArray(item.comboItems) && item.comboItems.length > 0 && <div style={{ fontSize: "11.5px", color: "#9a9a9a", lineHeight: 1.35 }}>{item.comboItems.map(x => x.nombre).join(" + ")}</div>}
{item.isCombo && item.envioGratis && <div style={{ fontSize: "11.5px", color: "#9ddb9d", fontWeight: 700 }}>🚚 Envío gratis</div>}
<div style={{ color: "#d4af37", display: "flex", gap: "8px", alignItems: "baseline", flexWrap: "wrap" }}>{cyberAplica(item) ? precioCyberJSX(item, getProductPrice(item)) : formatPrice(getProductPrice(item))}</div>
<div style={S.qtyStepperRow}>
<button onClick={() => updateCartQty(item.id, -1)} style={S.qtyBtn} aria-label="Restar">-</button>
<span style={S.qtyValue}>{item.qty}</span>
<button onClick={() => updateCartQty(item.id, 1)} style={S.qtyBtn} aria-label="Sumar">+</button>
</div>
</div>
<button onClick={() => removeFromCart(item.id)} style={{ background: "rgba(139,26,42,0.9)", color: "#fff", border: "none", padding: "4px 10px", borderRadius: "6px", cursor: "pointer", fontSize: "13px" }}>✕</button>
</div>
))}
{cartSuggestions.length > 0 && (
<div style={{ marginBottom: "16px" }}>
<div style={{ fontSize: "13px", fontWeight: "700", color: "#d4af37", marginBottom: "10px" }}>Tambien te puede interesar</div>
<div style={{ display: "flex", gap: "10px", overflowX: "auto", paddingBottom: "4px" }}>
{cartSuggestions.map(p => (
<div key={p.id} style={{ flexShrink: 0, width: "108px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "8px", textAlign: "center" }}>
<img src={optimizeImg(getProductImage(p), "t")} alt={getProductName(p)} loading="lazy" decoding="async" style={{ width: "100%", height: "70px", objectFit: "contain", background: "#fff", borderRadius: "6px", marginBottom: "6px" }} />
<div style={{ fontSize: "11px", color: "#fff", marginBottom: "4px", minHeight: "28px", lineHeight: "1.3" }}>{getProductName(p)}</div>
<div style={{ fontSize: "12px", color: "#d4af37", fontWeight: "700", marginBottom: "6px" }}>{formatPrice(priceCyber(p, getProductPrice(p)))}</div>
<button onClick={() => addToCart(p)} style={{ width: "100%", background: "transparent", border: "1px solid #d4af37", color: "#d4af37", borderRadius: "6px", padding: "5px", fontSize: "11px", cursor: "pointer" }}>+ Agregar</button>
</div>
))}
</div>
</div>
)}
<button type="button" onClick={() => abrirConsulta("carrito")} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", width: "100%", padding: "11px", marginBottom: "16px", fontSize: "14px", fontWeight: "700", borderRadius: "8px", border: "1px solid #25D366", background: "transparent", color: "#25D366", textDecoration: "none", boxSizing: "border-box" , cursor: "pointer" }}>💬 Prefiero consultar este carrito por WhatsApp</button>
<div style={{ borderTop: "1px solid #2b2b2b", paddingTop: "16px", marginTop: "16px" }}>
<div style={{ fontSize: "20px", fontWeight: "bold", marginBottom: "16px" }}>Total: {formatPrice(totalAPagar)}{transfDiscount > 0 && <span style={{ color: "#9ddb9d", fontSize: 13, display: "block" }}>(incluye {TRANSFERENCIA_PCT}% OFF por pagar con {paymentMethod === "transferencia" ? "transferencia" : "efectivo"}: -{formatPrice(transfDiscount)})</span>}{transfPotencial > 0 && transfDiscount === 0 && paymentMethod !== "nave" && <span style={{ color: "#9ddb9d", fontSize: 13, display: "block" }}>💸 Pagando con transferencia o efectivo: {formatPrice(finalTotal - transfPotencial)} ({TRANSFERENCIA_PCT}% OFF)</span>}{discountFromPoints > 0 && <span style={{ color: "#d4af37", fontSize: 13, display: "block" }}>(incluye descuento de {formatPrice(discountFromPoints)} por puntos)</span>}{decantComboDiscount > 0 && <span style={{ color: "#7ea87a", fontSize: 13, display: "block" }}>(incluye {formatPrice(decantComboDiscount)} OFF por set de decants)</span>}{perfumeComboDiscount > 0 && <span style={{ color: "#7ea87a", fontSize: 13, display: "block" }}>(incluye {formatPrice(perfumeComboDiscount)} OFF por combo de perfumes)</span>}{cyberDiscount > 0 && <span style={{ color: "#f5d36b", fontSize: 13, display: "block" }}>(incluye {formatPrice(cyberDiscount)} OFF de Black Friday {cyberPctDe(cart)}%)</span>}{cuponDiscount > 0 && <span style={{ color: "#9ddb9d", fontSize: 13, display: "block" }}>(incluye {formatPrice(cuponDiscount)} OFF por cupon {cuponEval.cupon && cuponEval.cupon.id})</span>}</div>
<div id="gs-envio-datos" style={S.checkoutSectionTitle}>📦 Datos de envío</div>
<div style={{ marginBottom: 12 }}>
<input type="text" onFocus={trackFormStart} placeholder="Nombre y apellido *" value={customerName} onChange={e => { setCustomerName(e.target.value); if (checkoutError) setCheckoutError(""); }} style={{ ...S.input, marginBottom: 8, ...(checkoutError && !customerName.trim() ? { border: "1px solid #8b1a2a" } : {}) }} />
<input type="text" onFocus={trackFormStart} placeholder="Calle y numero *" value={customerStreet} onChange={e => { setCustomerStreet(e.target.value); if (checkoutError) setCheckoutError(""); }} style={{ ...S.input, marginBottom: 8, ...(checkoutError && !customerStreet.trim() ? { border: "1px solid #8b1a2a" } : {}) }} />
<input type="text" onFocus={trackFormStart} placeholder="Barrio o localidad *" value={customerLocality} onChange={e => { setCustomerLocality(e.target.value); if (checkoutError) setCheckoutError(""); }} style={{ ...S.input, marginBottom: 8, ...(checkoutError && !customerLocality.trim() ? { border: "1px solid #8b1a2a" } : {}) }} />
<textarea placeholder="Referencia para la entrega (piso, depto, entre calles...) - opcional" value={customerReference} onChange={e => setCustomerReference(e.target.value)} style={{ ...S.input, minHeight: 44, resize: "vertical", marginBottom: 8 }} />
<input type="text" onFocus={trackFormStart} placeholder="Tu telefono de contacto *" value={customerPhone} onChange={e => { setCustomerPhone(e.target.value); if (checkoutError) setCheckoutError(""); }} style={{ ...S.input, ...(checkoutError && customerPhone.replace(/\D/g, "").length < 8 ? { border: "1px solid #8b1a2a" } : {}) }} />
{checkoutError && <p style={{ color: "#e57373", fontSize: 13, margin: "6px 0 0" }}>{checkoutError}</p>}
</div>
<p style={{ color: "#8a8a8a", fontSize: 12, margin: "-8px 0 12px" }}>* Campos obligatorios para poder pedir por WhatsApp. Guardamos tu carrito con tu WhatsApp para ayudarte a terminar la compra.</p>
<button type="button" onClick={() => setShowBenefits(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", background: "#1a1a1a", border: "1px solid #2b2b2b", color: "#e8ddc0", borderRadius: "8px", padding: "11px 12px", marginBottom: "12px", fontSize: "13.5px", fontWeight: 600, cursor: "pointer" }}><span>🎁 ¿Tenés un código, puntos o es un regalo?</span><span style={{ color: "#d4af37" }}>{(showBenefits || cyberOn) ? "▴" : "▾"}</span></button>
{(showBenefits || cyberOn) && (<>
{cyberOn ? (
<div style={{ background: "#2a2210", border: "1px solid #d4af37", borderRadius: "8px", padding: "12px 14px", marginBottom: "12px", color: "#f5d36b", fontSize: "13.5px", fontWeight: 700 }}>{"🖤 Ya tenés el " + CYBER.pct + "% de Black Friday aplicado en los precios (y " + CYBER.pct3 + "% si llevás " + CYBER.min3 + " perfumes). Es el único descuento activo hasta el 7/12: no se suman cupones, puntos ni referidos."}</div>
) : (
<>
<div style={S.cartPointsBox}>{user ? (<>{customerPoints !== null && (<div style={{ color: "#d4af37", fontSize: 13 }}>Tenes {customerPoints} puntos ({formatPrice(pointsToDiscount(customerPoints))} disponibles){pointsToDiscount(customerPoints) > 0 && (<label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, color: "#fff" }}><input type="checkbox" checked={redeemPoints} onChange={e => setRedeemPoints(e.target.checked)} />Usar mis puntos en este pedido</label>)}</div>)}<button style={{ ...S.btnOutline, width: "100%", marginTop: 8 }} onClick={() => loadMyPoints(user.uid)} disabled={pointsLoading}>{pointsLoading ? "Consultando..." : "Actualizar mis puntos"}</button>{referralCode && (<div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid #2b2b2b" }}><p style={{ color: "#bdbdbd", fontSize: 12, margin: "0 0 4px" }}>Tu codigo de referido: <strong style={{ color: "#fff" }}>{referralCode}</strong></p><a href={"https://api.whatsapp.com/send?text=" + encodeURIComponent("Te invito a comprar en Esencia Perfumeria! Usa mi codigo " + referralCode + " y ambos recibimos $1.000 de descuento en tu primera compra. https://www.esenciaperfumeria.com.ar")} target="_blank" rel="noreferrer" style={{ color: "#d4af37", fontSize: 12, textDecoration: "underline" }}>Compartir con un amigo y ganar $1.000</a></div>)}</>) : (<button style={{ ...S.btnOutline, width: "100%" }} onClick={() => { setAccountMode("login"); setAccountError(""); setShowAccountModal(true); }}>Ingresa para sumar/usar puntos</button>)}</div>
<input type="text" value={promoCode} onChange={(e) => setPromoCode(e.target.value)} placeholder="Codigo de descuento (opcional)" style={{ width: "100%", padding: "10px", marginBottom: "4px", borderRadius: "6px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "14px", boxSizing: "border-box" }} />
{promoCode.trim() && (cuponEval.motivo === null && cuponEval.cupon ? (
<p style={{ color: "#9ddb9d", fontSize: "13px", margin: "0 0 12px" }}>✓ Cupon {cuponEval.cupon.id} aplicado: {formatPrice(cuponDiscount)} de descuento{!cyberOn && <span style={{ display: "block", color: "#bdbdbd", fontSize: "12px", marginTop: "2px" }}>Los cupones no se suman al {TRANSFERENCIA_PCT}% OFF por transferencia o efectivo: se aplica el cupón.</span>}</p>
) : (
<p style={{ color: "#e0b84a", fontSize: "13px", margin: "0 0 12px" }}>
{cuponEval.motivo === "no_encontrado" && "Ese codigo no existe."}
{cuponEval.motivo === "inactivo" && "Ese cupon ya no esta activo."}
{cuponEval.motivo === "vencido" && "Ese cupon ya vencio."}
{cuponEval.motivo === "cyber_solo" && "Durante el Black Friday el descuento ya aplicado es el unico activo: los cupones no se suman."}
{cuponEval.motivo === "cyber" && "No hace falta el codigo: el descuento de Black Friday se aplica solo en los precios hasta el 7 de diciembre."}
{cuponEval.motivo === "minimo" && cuponEval.cupon && ("Necesitas una compra minima de " + formatPrice(cuponEval.cupon.minCompra) + " para usar este cupon.")}
</p>
))}
<input type="text" value={referralInput} onChange={(e) => setReferralInput(e.target.value)} placeholder="Codigo de referido de un amigo (opcional)" style={{ width: "100%", padding: "10px", marginBottom: "8px", borderRadius: "6px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "14px", boxSizing: "border-box" }} />{referralInput.trim() && (<p style={{ color: "#d4af37", fontSize: "13px", margin: "0 0 12px" }}>Si el codigo es valido, se descuentan $1.000 al confirmar el pedido.</p>)}{user && referralCredit > 0 && !referralInput.trim() && (<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#d4af37", fontSize: "14px", marginBottom: "12px" }}><input type="checkbox" checked={redeemReferralCredit} onChange={(e) => setRedeemReferralCredit(e.target.checked)} />Usar mi credito de referidos ($1.000 de descuento en esta compra)</label>)}
</>
)}
<div style={{ background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "10px 12px", marginBottom: "12px" }}>
<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "14px", cursor: "pointer" }}><input type="checkbox" checked={isGift} onChange={e => setIsGift(e.target.checked)} />🎁 Es un regalo</label>
{isGift && (<textarea value={giftMessage} onChange={e => setGiftMessage(e.target.value)} placeholder="Mensaje para incluir (opcional)" style={{ ...S.input, marginTop: "8px", minHeight: "50px", resize: "vertical", width: "100%", boxSizing: "border-box" }} />)}
{isGift && (<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "13px", cursor: "pointer", marginTop: "8px" }}><input type="checkbox" checked={giftWrap} onChange={e => setGiftWrap(e.target.checked)} />🎀 Envolver para regalo (sin costo)</label>)}
{isGift && (<label style={{ display: "flex", alignItems: "center", gap: "8px", color: "#fff", fontSize: "13px", cursor: "pointer", marginTop: "8px" }}><input type="checkbox" checked={hideGiftPrice} onChange={e => setHideGiftPrice(e.target.checked)} />No mostrar el precio en el paquete</label>)}
</div>
</>)}
<div style={S.checkoutSectionTitle}>💳 Forma de pago *</div>
<div style={{ fontSize: "12.5px", color: "#bdbdbd", lineHeight: "1.5", margin: "-4px 0 8px" }}>Podés pagar con <strong style={{ color: "#e8ddc0" }}>transferencia{!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : ""}</strong>, con <strong style={{ color: "#e8ddc0" }}>efectivo retirando en persona{!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : ""}</strong>, o con <strong style={{ color: "#e8ddc0" }}>tarjeta de débito o crédito en cuotas</strong> a través de Nave.</div>
<div style={{ background: "#1a1a1a", border: "1px solid " + (checkoutError && !paymentMethod ? "#8b1a2a" : "#2b2b2b"), borderRadius: "8px", padding: "10px 12px", marginBottom: "12px" }}>
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
<label style={{ display: "flex", alignItems: "center", gap: "6px", color: "#fff", fontSize: "14px", cursor: "pointer", border: "1px solid " + (paymentMethod === "transferencia" ? "#d4af37" : "#2b2b2b"), borderRadius: "6px", padding: "8px 10px", flex: "1 1 140px" }}>
<input type="radio" name="paymentMethod" checked={paymentMethod === "transferencia"} onChange={() => { choosePayment("transferencia"); if (checkoutError) setCheckoutError(""); }} />
🏦 Transferencia bancaria{!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : ""}
</label>
<label style={{ display: "flex", alignItems: "center", gap: "6px", color: "#fff", fontSize: "14px", cursor: "pointer", border: "1px solid " + (paymentMethod === "efectivo" ? "#d4af37" : "#2b2b2b"), borderRadius: "6px", padding: "8px 10px", flex: "1 1 140px" }}>
<input type="radio" name="paymentMethod" checked={paymentMethod === "efectivo"} onChange={() => { choosePayment("efectivo"); if (checkoutError) setCheckoutError(""); }} />
💵 Efectivo (retiro en persona){!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : ""}
</label>
{NAVE_ENABLED && (
<label style={{ display: "flex", alignItems: "center", gap: "6px", color: "#fff", fontSize: "14px", cursor: "pointer", border: "1px solid " + (paymentMethod === "nave" ? "#d4af37" : "#2b2b2b"), borderRadius: "6px", padding: "8px 10px", flex: "1 1 140px" }}>
<input type="radio" name="paymentMethod" checked={paymentMethod === "nave"} onChange={() => { choosePayment("nave"); if (checkoutError) setCheckoutError(""); }} />
💳 Tarjeta de débito o crédito · cuotas (Nave)
</label>
)}
</div>
{paymentMethod === "nave" && (
<div style={{ marginTop: "10px", fontSize: "13px", color: "#e8ddc0", lineHeight: "1.7" }}>
<p style={{ margin: 0 }}>💳 Pagás con tarjeta de débito o de crédito (en cuotas o en un pago) o con QR, en el checkout seguro de Nave (Banco Galicia). Apenas se acredite el pago te abrimos WhatsApp para coordinar el envío.</p>
<p style={{ marginTop: "8px", marginBottom: 0, color: "#bdbdbd" }}>Por ahora los puntos y los codigos de referido no se descuentan pagando con Nave — para usarlos, elegi transferencia o efectivo.</p>
</div>
)}
{paymentMethod === "transferencia" && (
<div style={{ marginTop: "10px", fontSize: "13px", color: "#e8ddc0", lineHeight: "1.7" }}>
<div><strong style={{ color: "#d4af37" }}>Banco:</strong> {BANK_TRANSFER_INFO.banco}</div>
<div><strong style={{ color: "#d4af37" }}>Titular:</strong> {BANK_TRANSFER_INFO.titular}</div>
<div><strong style={{ color: "#d4af37" }}>CUIL:</strong> {BANK_TRANSFER_INFO.cuil}</div>
<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}><strong style={{ color: "#d4af37" }}>CBU:</strong><span>{BANK_TRANSFER_INFO.cbu}</span><button type="button" onClick={() => { navigator.clipboard.writeText(BANK_TRANSFER_INFO.cbu); showToast("CBU copiado"); }} style={{ background: "transparent", border: "1px solid #d4af37", color: "#d4af37", borderRadius: "5px", padding: "2px 8px", fontSize: "11px", cursor: "pointer" }}>Copiar</button></div>
<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginTop: "2px" }}><strong style={{ color: "#d4af37" }}>Alias:</strong><span>{BANK_TRANSFER_INFO.alias}</span><button type="button" onClick={() => { navigator.clipboard.writeText(BANK_TRANSFER_INFO.alias); showToast("Alias copiado"); }} style={{ background: "transparent", border: "1px solid #d4af37", color: "#d4af37", borderRadius: "5px", padding: "2px 8px", fontSize: "11px", cursor: "pointer" }}>Copiar</button></div>
<p style={{ marginTop: "8px", marginBottom: 0, color: "#bdbdbd" }}>Despues de transferir, mandanos el comprobante por este mismo WhatsApp para confirmar tu pedido y coordinar la entrega.</p>
<p style={{ marginTop: "8px", marginBottom: 0, color: "#e8ddc0" }}>📍 Con transferencia podés retirarlo en persona o, si estás en Bahía Blanca, recibirlo en tu domicilio: transferís el valor del perfume y te lo enviamos ya pago. Lo coordinamos por WhatsApp.</p>
</div>
)}
{paymentMethod === "efectivo" && (
<div style={{ marginTop: "10px", fontSize: "13px", color: "#e8ddc0", lineHeight: "1.6" }}>
<p style={{ margin: 0 }}>💵 El pago en efectivo es <strong>solo con retiro en persona</strong> en Bahía Blanca: pagás cuando lo retirás. No hacemos entregas en domicilio con pago en efectivo.</p>
<p style={{ marginTop: "8px", marginBottom: 0, color: "#bdbdbd" }}>📍 La dirección de retiro te la pasamos por WhatsApp cuando coordinamos el pedido. Si preferís que te lo enviemos, pagá por transferencia o con tarjeta.</p>
</div>
)}
</div>
<div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "14px", padding: "12px 14px", background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px" }}>
<div style={{ display: "flex", alignItems: "flex-start", gap: "8px", fontSize: "12.5px", color: "#e8ddc0" }}><span>✔️</span><span>100% original, con garantia</span></div>
<div style={{ display: "flex", alignItems: "flex-start", gap: "8px", fontSize: "12.5px", color: "#e8ddc0" }}><span>🔄</span><span>Cambios sin problema si algo no es lo que esperabas</span></div>
<div style={{ display: "flex", alignItems: "flex-start", gap: "8px", fontSize: "12.5px", color: "#e8ddc0" }}><span>📦</span><span>{cart.some(i => getProductDisp(i) === "pedido") ? "Algunos productos de tu pedido son por encargue: revisa los dias habiles en cada ficha" : "Coordinamos el envio apenas confirmes tu pedido por WhatsApp"}</span></div>
{getOrderCutoffMessage(cart) && (<div style={{ display: "flex", alignItems: "flex-start", gap: "8px", fontSize: "12.5px", color: "#d4af37", fontWeight: 600 }}><span>{getOrderCutoffMessage(cart)}</span></div>)}
</div>
<div style={{ position: "sticky", bottom: 0, zIndex: 5, background: "#0f0f0f", padding: "10px 0 4px", marginTop: "4px", borderTop: "1px solid #2b2b2b" }}>
{checkoutError && <p style={{ color: "#e57373", fontSize: 13, margin: "0 0 8px" }}>{checkoutError}</p>}
<button onClick={() => handleCheckout()} style={{ ...S.btn, display: "block", width: "100%", border: "none", textAlign: "center", padding: "13px", cursor: "pointer", fontSize: "15px" }}>
{paymentMethod === "nave" ? "Pagar con tarjeta (Nave)" : "Pedir por WhatsApp"} · {formatPrice(totalAPagar)}
</button>
</div>
<div style={{ display: "flex", justifyContent: "space-between", gap: "8px", marginTop: "16px", paddingTop: "16px", borderTop: "1px solid #2b2b2b" }}>
<div style={{ flex: 1, textAlign: "center", fontSize: "10px", color: "#bdbdbd" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", margin: "0 auto 4px" }}><path d="M20 6L9 17l-5-5"></path></svg>100% Original</div>
<div style={{ flex: 1, textAlign: "center", fontSize: "10px", color: "#bdbdbd" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block", margin: "0 auto 4px" }}><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>Envio asegurado</div>

</div>
</div>
</>
)}
</div>
</div>
)}
{hayVersionNueva && (
<div style={{ position: "fixed", left: "50%", bottom: "84px", transform: "translateX(-50%)", zIndex: 250, background: "#1a1a1a", border: "1px solid #d4af37", borderRadius: "30px", padding: "10px 12px 10px 18px", display: "flex", alignItems: "center", gap: "12px", boxShadow: "0 6px 20px rgba(0,0,0,0.4)", maxWidth: "92vw", boxSizing: "border-box" }}>
<span style={{ color: "#fff", fontSize: "13px" }}>✨ Hay una versión nueva de la tienda</span>
<button type="button" onClick={() => window.location.reload()} style={{ background: "#d4af37", color: "#000", border: "none", borderRadius: "20px", padding: "7px 14px", fontWeight: 800, fontSize: "13px", cursor: "pointer", whiteSpace: "nowrap" }}>Actualizar</button>
</div>
)}
{toast && (
<div style={S.toast}>{toast}</div>
)}
{showCartReminder && cart.length > 0 && !showCart && (
<div style={S.cartReminder}>
<button onClick={() => setShowCartReminder(false)} style={S.cartReminderClose} aria-label="Cerrar">×</button>
<div style={{ fontSize: "13px", color: "#e8ddc0", marginBottom: "10px", lineHeight: 1.4 }}>🛍️ Todavia tenes {cart.reduce((a, i) => a + i.qty, 0)} {cart.reduce((a, i) => a + i.qty, 0) === 1 ? "producto" : "productos"} en tu carrito ({formatPrice(totalCart)})</div>
<button onClick={() => { setShowCart(true); setShowCartReminder(false); }} style={{ ...S.btn, width: "100%", padding: "9px", fontSize: "13px" }}>Retomar mi carrito</button>
</div>
)}
{(() => {
const resenasNotice = resenas.filter(r => r.estado !== "pendiente" && r.texto);
const rN = reviewNoticeIdx !== null ? resenasNotice[reviewNoticeIdx] : null;
if (!rN) return null;
return (
<div style={S.reviewNotice}>
<button onClick={() => setReviewNoticeIdx(null)} style={S.reviewNoticeClose} aria-label="Cerrar">×</button>
<div style={{ color: "#d4af37", fontSize: "13px", marginBottom: "6px" }}>{"★".repeat(rN.estrellas || 5)}{"☆".repeat(5 - (rN.estrellas || 5))}</div>
<div style={{ fontSize: "13px", color: "#e8ddc0", marginBottom: "8px", lineHeight: 1.4 }}>"{rN.texto}"</div>
<div style={{ fontSize: "11.5px", color: "#9a9a9a" }}>{rN.nombre}{rN.ciudad ? ` · ${rN.ciudad}` : ""} · Reseña real</div>
</div>
);
})()}
{welcomePopupOpen && (
<div style={S.modal} onClick={() => setWelcomePopupOpen(false)}>
<div style={{ ...S.modalBox, maxWidth: "420px", textAlign: "center" }} onClick={e => e.stopPropagation()}>
<button onClick={() => setWelcomePopupOpen(false)} style={{ position: "absolute", top: "12px", right: "12px", background: "none", border: "none", color: "#9a9a9a", fontSize: "20px", cursor: "pointer", lineHeight: 1 }}>×</button>
{welcomePopupDone ? (
<>
<div style={{ fontSize: "34px", marginBottom: "8px" }}>🎉</div>
<h2 style={{ margin: "0 0 10px", fontFamily: "'Playfair Display', serif", color: "#d4af37", fontSize: "22px" }}>Listo, ya sos parte!</h2>
<p style={{ color: "#bdbdbd", fontSize: "14px", lineHeight: 1.5, margin: "0 0 16px" }}>Usá este código en el carrito para llevarte 5% OFF en tu primera compra:</p>
<div style={{ background: "#0f0f0f", border: "2px dashed #d4af37", borderRadius: "10px", padding: "14px", fontSize: "22px", fontWeight: "800", letterSpacing: "2px", color: "#d4af37", marginBottom: "16px" }}>{WELCOME_COUPON_CODE}</div>
<button style={{ ...S.btn, width: "100%" }} onClick={() => setWelcomePopupOpen(false)}>Seguir viendo perfumes</button>
</>
) : (
<>
<div style={{ fontSize: "34px", marginBottom: "8px" }}>✨</div>
<h2 style={{ margin: "0 0 10px", fontFamily: "'Playfair Display', serif", color: "#d4af37", fontSize: "22px" }}>5% OFF en tu primera compra</h2>
<p style={{ color: "#bdbdbd", fontSize: "14px", lineHeight: 1.5, margin: "0 0 16px" }}>Dejanos tu WhatsApp y te mandamos el cupón al toque, más ofertas y novedades directo a tu celular.</p>
<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
<input type="tel" placeholder="Tu WhatsApp (con código de área)" value={welcomePopupPhone} onChange={e => setWelcomePopupPhone(e.target.value)} onKeyDown={e => e.key === "Enter" && handleWelcomePopupSubscribe()} style={S.input} />
<button style={{ ...S.btn, width: "100%", opacity: welcomePopupSaving ? 0.6 : 1 }} onClick={handleWelcomePopupSubscribe} disabled={welcomePopupSaving}>{welcomePopupSaving ? "Un momento..." : "Quiero mi 5% OFF"}</button>
</div>
<button onClick={() => setWelcomePopupOpen(false)} style={{ background: "none", border: "none", color: "#7a7a7a", fontSize: "12px", cursor: "pointer", marginTop: "12px" }}>No, gracias</button>
</>
)}
</div>
</div>
)}
{quickSheet && (
<div onClick={() => setQuickSheet(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.72)", zIndex: 300, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
<div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: "480px", background: "#0f0f0f", borderTop: "2px solid #d4af37", borderRadius: "16px 16px 0 0", padding: "16px 16px 20px", maxHeight: "92vh", overflowY: "auto", boxSizing: "border-box" }}>
<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
<div style={{ color: "#d4af37", fontWeight: 800, fontSize: "18px" }}>⚡ Terminá tu pedido</div>
<button type="button" onClick={() => setQuickSheet(null)} aria-label="Cerrar" style={{ background: "none", border: "none", color: "#bdbdbd", fontSize: "22px", cursor: "pointer", lineHeight: 1 }}>×</button>
</div>
<div style={{ background: "#1a1a1a", border: "1px solid #2b2b2b", borderRadius: "8px", padding: "10px 12px", marginBottom: "12px", fontSize: "13px", color: "#e8ddc0" }}>
{cart.map(i => (<div key={i.id} style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}><span>{getProductName(i)}{i.qty > 1 ? " x" + i.qty : ""}</span><span style={{ color: "#bdbdbd", whiteSpace: "nowrap" }}>{getProductDisp(i) === "pedido" ? "⏳ POR ENCARGO" : "✔ EN STOCK"}</span></div>))}
<div style={{ marginTop: "8px", paddingTop: "8px", borderTop: "1px solid #2b2b2b", fontWeight: 800, color: "#fff", fontSize: "16px" }}>Total: {formatPrice(totalAPagar)}{transfDiscount > 0 && <span style={{ color: "#9ddb9d", fontSize: "12px", fontWeight: 600, display: "block" }}>incluye {TRANSFERENCIA_PCT}% OFF por pagar con {paymentMethod === "transferencia" ? "transferencia" : "efectivo"}</span>}</div>
</div>
<input type="text" onFocus={trackFormStart} placeholder="Nombre y apellido *" value={customerName} onChange={(e) => { setCustomerName(e.target.value); setQuickSheetError(""); }} style={{ width: "100%", padding: "12px", marginBottom: "8px", borderRadius: "8px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "16px", boxSizing: "border-box" }} />
<input type="tel" inputMode="tel" onFocus={trackFormStart} placeholder="Tu WhatsApp *" value={customerPhone} onChange={(e) => { setCustomerPhone(e.target.value); setQuickSheetError(""); }} style={{ width: "100%", padding: "12px", marginBottom: "8px", borderRadius: "8px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "16px", boxSizing: "border-box" }} />
<input type="text" onFocus={trackFormStart} placeholder="Calle y numero *" value={customerStreet} onChange={(e) => { setCustomerStreet(e.target.value); setQuickSheetError(""); }} style={{ width: "100%", padding: "12px", marginBottom: "8px", borderRadius: "8px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "16px", boxSizing: "border-box" }} />
<input type="text" onFocus={trackFormStart} placeholder="Barrio o localidad *" value={customerLocality} onChange={(e) => { setCustomerLocality(e.target.value); setQuickSheetError(""); }} style={{ width: "100%", padding: "12px", marginBottom: "8px", borderRadius: "8px", border: "1px solid #2b2b2b", background: "#1a1a1a", color: "#fff", fontSize: "16px", boxSizing: "border-box" }} />
<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
{[["transferencia", "🏦 Transferencia" + (!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : "")], ["efectivo", "💵 Efectivo · retiro" + (!cyberOn && cuponDiscount <= 0 ? " (" + TRANSFERENCIA_PCT + "% OFF)" : "")]].concat(NAVE_ENABLED ? [["nave", "💳 Tarjeta débito/crédito · cuotas (Nave)"]] : []).map(([k, l]) => (
<button key={k} type="button" onClick={() => choosePayment(k)} style={{ flex: "1 1 140px", padding: "10px", borderRadius: "8px", fontSize: "13px", fontWeight: 700, cursor: "pointer", background: paymentMethod === k ? "rgba(212,175,55,0.15)" : "#1a1a1a", border: "1px solid " + (paymentMethod === k ? "#d4af37" : "#2b2b2b"), color: paymentMethod === k ? "#f5e3a1" : "#e8ddc0" }}>{l}</button>
))}
</div>
{paymentMethod === "efectivo" && <p style={{ color: "#e8ddc0", fontSize: 12.5, lineHeight: 1.5, margin: "0 0 10px" }}>💵 El efectivo es solo con retiro en persona en Bahía Blanca. La dirección de retiro te la pasamos por WhatsApp. Si preferís que te lo enviemos, pagá por transferencia o tarjeta.</p>}
{paymentMethod === "transferencia" && <p style={{ color: "#e8ddc0", fontSize: 12.5, lineHeight: 1.5, margin: "0 0 10px" }}>📍 Con transferencia podés retirarlo o, en Bahía Blanca, recibirlo ya pago en tu domicilio. Lo coordinamos por WhatsApp.</p>}
{quickSheetError && <p style={{ color: "#e57373", fontSize: 13, margin: "0 0 8px" }}>{quickSheetError}</p>}
<button type="button" onClick={confirmarQuickSheet} style={{ ...S.btn, display: "block", width: "100%", border: "none", textAlign: "center", padding: "14px", cursor: "pointer", fontSize: "15px" }}>{paymentMethod === "nave" ? "Pagar con tarjeta (Nave)" : "Pedir por WhatsApp"} · {formatPrice(totalAPagar)}</button>
<button type="button" onClick={() => { setQuickSheet(null); setShowCart(true); }} style={{ display: "block", margin: "12px auto 0", background: "none", border: "none", color: "#bdbdbd", fontSize: "13px", textDecoration: "underline", cursor: "pointer" }}>Ver carrito completo</button>
</div>
</div>
)}
{cart.length > 0 && !showCart && (
<div className="gs-mobile-cart-bar" style={S.mobileCartBar} onClick={() => setShowCart(true)}>
<span style={S.mobileCartBarText}>{cart.reduce((a, i) => a + i.qty, 0)} {cart.reduce((a, i) => a + i.qty, 0) === 1 ? "producto" : "productos"} · {formatPrice(finalTotal)}</span>
<span style={S.mobileCartBarBtn}>Ver carrito</span>
</div>
)}
{cyberOn && !showCart && !consultaModal && (
<button type="button" onClick={() => abrirConsulta("general")} style={{ position: "fixed", left: "14px", bottom: "14px", zIndex: 90, background: "#25D366", color: "#fff", border: "none", borderRadius: "28px", padding: "12px 18px", fontSize: "14px", fontWeight: 800, cursor: "pointer", boxShadow: "0 6px 18px rgba(0,0,0,0.35)" }}>💬 Consultá tu Black Friday por WhatsApp</button>
)}
<button className="gs-assistant-btn" style={S.assistantBtn} onClick={() => setAssistantOpen(!assistantOpen)} title="Asistente virtual">
<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#0f0f0f" strokeWidth="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>
</button>
{assistantOpen && (
<div style={S.assistantPanel}>
<div style={S.assistantHeader}>
<strong style={{ fontSize: "14px" }}>Asistente Esencia Perfumeria</strong>
<button onClick={() => setAssistantOpen(false)} style={{ background: "none", border: "none", color: "#fff", fontSize: "18px", cursor: "pointer" }}>x</button>
</div>
<div style={S.assistantBody}>
{assistantChat.map((m, i) => (
<div key={i} style={m.from === "bot" ? S.assistantBubbleBot : S.assistantBubbleUser}>{m.text}</div>
))}
</div>
<div style={S.assistantOptions}>
{assistantFaqs.map((faq, i) => (
<button key={i} style={S.assistantOptionBtn} onClick={() => askAssistant(faq)}>{faq.q}</button>
))}
<a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", padding: "9px 12px", fontSize: "13px", fontWeight: "700", borderRadius: "8px", background: "#25D366", color: "#fff", textDecoration: "none" }}>Hablar por WhatsApp</a>
</div>
</div>
)}
{festivoOn && (
<div className="gs-xm-band">🎄 Felices Fiestas de parte de Esencia Perfumería 🎁{navidadEnvioOk && <small>Último pedido con envío a todo el país: lunes 21/12 · Envío gratis en Bahía Blanca</small>}</div>
)}
<footer style={S.footer}>
<div style={S.footerInner}>
<div>
<div style={S.footerBrand}>Esencia Perfumeria</div>
<p style={S.footerText}>Perfumes originales de diseñador y arabes en Bahia Blanca, con envios a todo el pais. Mas de 300 fragancias: mas de 150 en stock y el resto por encargo.</p>
<div style={S.footerTrustRow}>
<span style={S.footerTrustBadge}>✔ 100% Original</span>
<span style={S.footerTrustBadge}>🚚 Envío gratis al país desde $350.000</span>
<span style={S.footerTrustBadge}>🔄 Cambios sin problema</span>
</div>
</div>
<div>
<div style={S.footerHeading}>Novedades por email</div>
<p style={S.footerText}>Sumate para enterarte de lanzamientos y promos exclusivas antes que nadie.</p>
<div style={{ display: "flex", gap: "6px", marginTop: "10px" }}>
<input type="email" value={newsletterEmail} onChange={e => setNewsletterEmail(e.target.value)} onKeyDown={e => e.key === "Enter" && handleSubscribeNewsletter()} placeholder="Tu email" style={{ ...S.input, padding: "8px 10px", fontSize: "13px" }} />
<button onClick={handleSubscribeNewsletter} disabled={newsletterSaving} style={{ ...S.btn, padding: "8px 14px", fontSize: "13px", opacity: newsletterSaving ? 0.6 : 1, whiteSpace: "nowrap" }}>{newsletterSaving ? "..." : "Sumarme"}</button>
</div>
</div>
<div>
<div style={S.footerHeading}>Ayuda</div>
<a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={S.footerLink}>Hacer un pedido por WhatsApp</a>
<a href={"https://api.whatsapp.com/send?phone=5492914261941&text=" + encodeURIComponent("📦 *CONSULTA SOBRE UN PEDIDO*\n" + WA_LINEA + "\nTengo una consulta sobre mi pedido.\n🔢 N° de pedido: \n\nGracias 🙏")} target="_blank" rel="noreferrer" style={S.footerLink}>Consultar sobre un pedido</a>
<a href="#" onClick={(e) => { e.preventDefault(); setAssistantOpen(true); }} style={S.footerLink}>Preguntas frecuentes</a>
<a href="#advFilterSection" style={S.footerLink}>Encontra tu perfume ideal</a>
<a href="/blog" onClick={(e) => { e.preventDefault(); setPage("blog"); window.history.pushState({}, "", "/blog"); window.scrollTo(0, 0); }} style={S.footerLink}>Blog</a>
<a href="/confianza" onClick={(e) => { e.preventDefault(); setPage("confianza"); window.history.pushState({}, "", "/confianza"); window.scrollTo(0, 0); }} style={S.footerLink}>Comprá con confianza</a>
<a href="/devoluciones" onClick={(e) => { e.preventDefault(); setPage("devoluciones"); window.history.pushState({}, "", "/devoluciones"); window.scrollTo(0, 0); }} style={S.footerLink}>Política de Cambios y Devoluciones</a>
<a href="/devoluciones#arrepentimiento" onClick={(e) => { e.preventDefault(); setPage("devoluciones"); window.history.pushState({}, "", "/devoluciones"); window.scrollTo(0, 0); }} style={S.footerLink}>Botón de Arrepentimiento</a>
<a href="/opinar" onClick={(e) => { e.preventDefault(); setPage("opinar"); window.history.pushState({}, "", "/opinar"); window.scrollTo(0, 0); }} style={S.footerLink}>Dejar mi opinión</a>
<a href={GOOGLE_REVIEW_URL} target="_blank" rel="noreferrer" style={S.footerLink}>Opinar en Google</a>
</div>
<div>
<div style={S.footerHeading}>Contacto</div>
<a href="https://wa.me/2914261941" target="_blank" rel="noreferrer" style={S.footerLink}>WhatsApp: +54 9 291 426-1941</a>
<a href="https://www.instagram.com/esenciaperfumeria.bb/" target="_blank" rel="noreferrer" style={S.footerLink}>Instagram: @esenciaperfumeria.bb</a>
<span style={S.footerLink}>Bahia Blanca, Argentina</span>
</div>
<div>
<div style={S.footerHeading}>Compras</div>
<span style={S.footerLink}>Pago: tarjeta de débito y crédito (cuotas, interés según tu banco), Mercado Pago, Nave; transferencia, o efectivo con retiro en persona</span>
<span style={S.footerLink}>Envio gratis dentro de Bahia Blanca</span>
<span style={S.footerLink}>Envío gratis a todo el país desde $350.000</span>
</div>
<div>
<div style={S.footerHeading}>Perfumes</div>
<a href="/perfumes-arabes-bahia-blanca" style={S.footerLink}>Perfumes árabes en Bahía Blanca</a>
<a href="/perfumes-de-disenador-bahia-blanca" style={S.footerLink}>Perfumes de diseñador</a>
<a href="/perfumes-para-hombre-bahia-blanca" style={S.footerLink}>Perfumes para hombre</a>
<a href="/perfumes-para-mujer-bahia-blanca" style={S.footerLink}>Perfumes para mujer</a>
<a href="/decants-de-perfumes-bahia-blanca" style={S.footerLink}>Decants de perfumes</a>
<a href="/perfumes-para-regalar-bahia-blanca" style={S.footerLink}>Perfumes para regalar</a>
<a href="/perfumes-originales-envio-todo-el-pais" style={S.footerLink}>Envíos a todo el país</a>
<a href="/perfumes-lattafa-bahia-blanca" style={S.footerLink}>Lattafa</a>
</div>
</div>
<div style={S.footerBottom}>
<span>© {new Date().getFullYear()} Esencia Perfumeria. Todos los derechos reservados.</span>
<span>Precios en pesos argentinos. Stock sujeto a disponibilidad.</span>
</div>
</footer>
</div>
);
}
