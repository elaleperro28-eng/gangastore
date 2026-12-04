// Definicion de las paginas de aterrizaje pensadas para Google (SEO).
// Las usan api/landing.js (arma cada pagina) y api/sitemap.js (las lista).
//
// filtro (todos opcionales, se combinan con "y"):
//   tipo      -> "arabe" | "disenador"  (campo tipoPerfume del producto)
//   generos   -> ["masculino","unisex"] (campo genero)
//   marca     -> texto que debe aparecer en la marca o en el nombre
//   decants   -> true: solo productos con decant de 5 ml / 10 ml
//   etiqueta  -> etiqueta del producto (ej. "para_regalar")
//   minimo    -> si el filtro deja menos de N perfumes, se completa con el resto del catalogo

export const PAGINAS_LANDING = [
  {
    slug: "perfumes-arabes-bahia-blanca",
    corto: "Perfumes árabes",
    title: "Perfumes Árabes Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes árabes originales en Bahía Blanca",
    desc: "Comprá perfumes árabes originales en Bahía Blanca: Lattafa, Armaf, Rasasi, Afnan y más. Envío gratis en la ciudad y envíos a todo el país.",
    filtro: { tipo: "arabe" },
    intro: [
      "Los perfumes árabes se hicieron famosos por su intensidad, su fijación y las estelas que dejan: notas de oud, ámbar, vainilla, especias y maderas, con una personalidad que se nota desde el primer rociado.",
      "En Esencia Perfumería seleccionamos fragancias árabes 100% originales de casas como Lattafa, Armaf, Rasasi, Afnan y Maison Alhambra. Si estás en Bahía Blanca, el envío es gratis, y despachamos a todo el país.",
    ],
    faq: [
      ["¿Los perfumes árabes que venden son originales?", "Sí. Todos los perfumes de Esencia Perfumería son 100% originales."],
      ["¿Hacen envíos a todo el país?", "Sí, enviamos a toda la Argentina. El envío es gratis en compras desde $350.000 y dentro de Bahía Blanca."],
      ["¿Cómo puedo pagar?", "Aceptamos tarjeta de débito y crédito (en cuotas, con el interés que calcula tu banco), Mercado Pago, Nave, y efectivo o transferencia coordinando por WhatsApp."],
      ["¿Qué perfume árabe me conviene si es mi primera vez?", "Si no sabés por dónde empezar, escribinos por WhatsApp y te recomendamos según los aromas que te gustan, la ocasión y tu presupuesto."],
    ],
  },
  {
    slug: "perfumes-originales-envio-todo-el-pais",
    corto: "Envíos a todo el país",
    title: "Perfumes Originales con Envío a Todo el País | Esencia Perfumería",
    h1: "Perfumes originales con envío a todo el país",
    desc: "Perfumes árabes y de diseñador 100% originales con envío a toda la Argentina. Envío gratis desde $350.000 y gratis en Bahía Blanca. Pagá con tarjeta, Mercado Pago o transferencia.",
    filtro: {},
    intro: [
      "Comprás desde cualquier provincia y te lo enviamos: perfumes árabes y de diseñador 100% originales, con envíos a toda la Argentina.",
      "El envío es gratis en compras desde $350.000, y siempre gratis dentro de Bahía Blanca. Podés pagar con tarjeta de débito o crédito (con cuotas, el interés lo calcula tu banco), Mercado Pago o Nave, y también por transferencia o efectivo coordinando por WhatsApp.",
    ],
    faq: [
      ["¿Envían perfumes a todo el país?", "Sí, hacemos envíos a toda la Argentina."],
      ["¿Cuánto cuesta el envío?", "Es gratis en compras desde $350.000 y siempre gratis dentro de Bahía Blanca. En el resto de los casos el costo se calcula según el destino al finalizar la compra."],
      ["¿Los perfumes son originales?", "Sí, todos los perfumes son 100% originales."],
      ["¿Puedo cambiar o devolver un perfume?", "Sí. Tenés nuestra política de cambios y devoluciones y el botón de arrepentimiento en el sitio."],
    ],
  },
  {
    slug: "perfumes-de-disenador-bahia-blanca",
    corto: "Perfumes de diseñador",
    title: "Perfumes de Diseñador Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes de diseñador originales en Bahía Blanca",
    desc: "Perfumes de diseñador 100% originales en Bahía Blanca: Carolina Herrera, Armani, Jean Paul Gaultier, Victoria's Secret y más. Envío gratis en la ciudad y a todo el país desde $350.000.",
    filtro: { tipo: "disenador" },
    intro: [
      "Las grandes casas de perfumería, en un solo lugar: fragancias de diseñador 100% originales para hombre, mujer y unisex.",
      "Encontrá clásicos y lanzamientos de Carolina Herrera, Armani, Jean Paul Gaultier, Victoria's Secret y otras marcas. Envío gratis en Bahía Blanca y envíos a todo el país.",
    ],
    faq: [
      ["¿Los perfumes de diseñador son originales?", "Sí, todos los perfumes son 100% originales."],
      ["¿Tienen envío gratis?", "Sí: gratis dentro de Bahía Blanca y gratis a todo el país en compras desde $350.000."],
      ["¿Puedo pagar en cuotas?", "Sí, con tarjeta de crédito en cuotas. El interés lo calcula tu banco."],
    ],
  },
  {
    slug: "decants-de-perfumes-bahia-blanca",
    corto: "Decants",
    title: "Decants de Perfumes Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Decants de perfumes originales en Bahía Blanca",
    desc: "Probá perfumes originales antes de comprar el frasco completo: decants de 5 ml y 10 ml en Bahía Blanca, con envío a todo el país.",
    filtro: { decants: true },
    intro: [
      "Un decant es una porción de perfume original fraccionada en un frasquito chico. Es la forma ideal de probar una fragancia varios días antes de decidirte por el frasco completo, o de llevarte varios aromas distintos sin gastar de más.",
      "Tenemos decants de 5 ml y de 10 ml de muchos de nuestros perfumes árabes y de diseñador. También podés armar combos de decants para regalar.",
    ],
    faq: [
      ["¿Qué es un decant?", "Es una cantidad chica de un perfume original, pasada a un frasco de viaje, para probarlo o llevarlo a todos lados."],
      ["¿Qué tamaños de decant tienen?", "Decants de 5 ml y de 10 ml, según el perfume. En cada producto ves el precio de cada tamaño."],
      ["¿Hacen envíos?", "Sí, enviamos a todo el país. Envío gratis en Bahía Blanca y en compras desde $350.000."],
    ],
  },
  {
    slug: "perfumes-para-hombre-bahia-blanca",
    corto: "Perfumes para hombre",
    title: "Perfumes para Hombre Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes para hombre originales en Bahía Blanca",
    desc: "Perfumes masculinos y unisex 100% originales en Bahía Blanca: árabes y de diseñador. Envío gratis en la ciudad y a todo el país desde $350.000.",
    filtro: { generos: ["masculino", "unisex"] },
    intro: [
      "Fragancias masculinas y unisex 100% originales, tanto árabes como de diseñador: frescas para el día, intensas para la noche y versátiles para todo el año.",
      "Elegí por aroma, marca o precio y recibilo con envío gratis en Bahía Blanca, o en todo el país en compras desde $350.000.",
    ],
    faq: [
      ["¿Qué perfume masculino conviene para el verano?", "Los aromas frescos, cítricos y acuáticos suelen funcionar mejor con calor. En cada producto vas a ver la temporada recomendada."],
      ["¿Son originales?", "Sí, todos los perfumes son 100% originales."],
      ["¿Cómo pago?", "Con tarjeta de débito o crédito, Mercado Pago, Nave, o efectivo y transferencia por WhatsApp."],
    ],
  },
  {
    slug: "perfumes-para-mujer-bahia-blanca",
    corto: "Perfumes para mujer",
    title: "Perfumes para Mujer Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes para mujer originales en Bahía Blanca",
    desc: "Perfumes femeninos y unisex 100% originales en Bahía Blanca: árabes y de diseñador. Envío gratis en la ciudad y a todo el país desde $350.000.",
    filtro: { generos: ["femenino", "unisex"] },
    intro: [
      "Fragancias femeninas y unisex 100% originales: dulces, florales, gourmand o elegantes, de casas árabes y de diseñador.",
      "Encontrá tu aroma, pagalo como prefieras y recibilo con envío gratis en Bahía Blanca, o a todo el país en compras desde $350.000.",
    ],
    faq: [
      ["¿Los perfumes para mujer son originales?", "Sí, todos los perfumes son 100% originales."],
      ["¿Tienen envío a todo el país?", "Sí, enviamos a toda la Argentina. Gratis desde $350.000 y siempre gratis en Bahía Blanca."],
      ["¿Puedo regalar un perfume?", "Sí. Si querés, escribinos por WhatsApp y te ayudamos a elegir según la persona y tu presupuesto."],
    ],
  },
  {
    slug: "perfumes-lattafa-bahia-blanca",
    corto: "Lattafa",
    title: "Perfumes Lattafa Originales en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes Lattafa originales en Bahía Blanca",
    desc: "Perfumes Lattafa 100% originales en Bahía Blanca, con envío gratis en la ciudad y envíos a todo el país.",
    filtro: { marca: "lattafa" },
    minimo: 0,
    intro: [
      "Lattafa es una de las casas árabes más elegidas por su relación entre calidad, presencia y precio. Tenemos sus fragancias más pedidas, 100% originales.",
      "Envío gratis en Bahía Blanca y envíos a todo el país.",
    ],
    faq: [
      ["¿Los Lattafa son originales?", "Sí, todos los perfumes que vendemos son 100% originales."],
      ["¿Hacen envíos?", "Sí, a todo el país. Gratis en Bahía Blanca y desde $350.000 al resto del país."],
    ],
  },
  {
    slug: "perfumes-armaf-bahia-blanca",
    corto: "Armaf",
    title: "Perfumes Armaf y Club de Nuit en Bahía Blanca | Esencia Perfumería",
    h1: "Perfumes Armaf originales en Bahía Blanca",
    desc: "Perfumes Armaf y Club de Nuit 100% originales en Bahía Blanca. Envío gratis en la ciudad y envíos a todo el país.",
    filtro: { marca: "armaf" },
    minimo: 0,
    intro: [
      "Armaf es una marca muy buscada, en especial la línea Club de Nuit. Tenemos sus perfumes 100% originales.",
      "Envío gratis en Bahía Blanca y envíos a todo el país.",
    ],
    faq: [
      ["¿Los Armaf son originales?", "Sí, todos los perfumes que vendemos son 100% originales."],
      ["¿Hacen envíos?", "Sí, a todo el país. Gratis en Bahía Blanca y desde $350.000 al resto del país."],
    ],
  },
  {
    slug: "perfumes-victorias-secret-bahia-blanca",
    corto: "Victoria's Secret",
    title: "Perfumes y Splash Victoria's Secret en Bahía Blanca | Esencia Perfumería",
    h1: "Victoria's Secret originales en Bahía Blanca",
    desc: "Fragancias Victoria's Secret 100% originales en Bahía Blanca, con envío gratis en la ciudad y envíos a todo el país.",
    filtro: { marca: "victoria" },
    minimo: 0,
    intro: [
      "Las fragancias de Victoria's Secret, dulces y fáciles de usar, 100% originales.",
      "Envío gratis en Bahía Blanca y envíos a todo el país.",
    ],
    faq: [
      ["¿Son originales?", "Sí, todos los productos que vendemos son 100% originales."],
      ["¿Hacen envíos?", "Sí, a todo el país. Gratis en Bahía Blanca y desde $350.000 al resto del país."],
    ],
  },
  {
    slug: "perfumes-para-regalar-bahia-blanca",
    corto: "Perfumes para regalar",
    title: "Perfumes para Regalar en Navidad | Esencia Perfumería Bahía Blanca",
    h1: "Perfumes para regalar en Navidad y fiestas",
    desc: "Ideas de perfumes originales para regalar en Navidad y fiestas. Envío gratis en Bahía Blanca y a todo el país desde $350.000.",
    filtro: { etiqueta: "para_regalar" },
    minimo: 12,
    intro: [
      "Un perfume es un regalo que siempre se usa. Reunimos fragancias originales, árabes y de diseñador, ideales para regalar en Navidad, Año Nuevo o cualquier ocasión.",
      "Si no sabés cuál elegir, escribinos por WhatsApp y te ayudamos a decidir según la persona y tu presupuesto. Envío gratis en Bahía Blanca y a todo el país en compras desde $350.000.",
    ],
    faq: [
      ["¿Qué perfume regalar si no conozco los gustos de la persona?", "Los aromas versátiles, ni muy dulces ni muy intensos, suelen ser una apuesta segura. Escribinos y te recomendamos opciones."],
      ["¿Puedo cambiar el perfume si no le gusta?", "Sí. Consultá nuestra política de cambios y devoluciones."],
      ["¿Hacen envíos?", "Sí, a todo el país. Gratis en Bahía Blanca y desde $350.000 al resto del país."],
    ],
  },
];

export function paginaLanding(slug) {
  return PAGINAS_LANDING.find((p) => p.slug === slug) || null;
}
