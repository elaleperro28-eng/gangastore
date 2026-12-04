// Recalculo de precios en el SERVIDOR. La pagina manda que productos hay en el
// carrito (id + cantidad) y el codigo promocional, pero el precio real sale
// siempre de Firestore: asi nadie puede pagar de menos editando el total o los
// precios desde el navegador.
//
// Replica exactamente las reglas de la tienda (App.jsx):
//   - precio de cada linea: producto, decant (precioDecant5/10) o combo armado
//   - 5% OFF si hay 3 decants distintos
//   - descuento por cantidad de perfumes (config en productos/_site_perfume_combo)
//   - cupones (coleccion "cupones", id = codigo en mayusculas)
// El descuento por puntos no aplica al pagar con Nave.

import { getDocData } from "./firestore-admin.js";

const DECANT_COMBO_MIN = 3;
const DECANT_COMBO_DISCOUNT_PCT = 0.05;
const MAX_QTY = 99;

// BLACK FRIDAY: del 25/11 al 7/12/2026 (hora Argentina).
// DEBE coincidir con CYBER en App.jsx: 10% automatico en los precios y 15% si el carrito lleva
// 3 perfumes o mas (el 15% reemplaza al 10%, no se suma). No aplica a Gift Cards ni combos
// armados, y durante la campania es el UNICO descuento (sin combos por cantidad, ni cupones).
const CYBER_PCT = 10;
const CYBER_PCT3 = 15;
const CYBER_MIN3 = 3;
const CYBER_INICIO = Date.parse("2026-11-25T00:00:00-03:00");
const CYBER_FIN = Date.parse("2026-12-07T23:59:59-03:00");
const cyberActivo = () => { const t = Date.now(); return t >= CYBER_INICIO && t < CYBER_FIN; };
const esGiftCard = (nombre) => /gift\s*card/i.test(String(nombre || ""));
// Mismo criterio que "ajusteExcluido" en App.jsx: cosmeticos (etiqueta), Victoria's Secret y Gift Cards
// NO cuentan como perfume para el escalon del 15%.
const noEsPerfume = (p) => esGiftCard(p.nombre || p.name) || (Array.isArray(p.etiquetas) && p.etiquetas.includes("cosmeticos")) || /victoria/i.test(String(p.nombre || "") + " " + String(p.marca || ""));

function num(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

async function resolveLinePrice(id) {
  if (id.startsWith("combo_")) {
    const combo = await getDocData("combos", id.slice("combo_".length));
    // Un combo pausado o marcado como agotado en el admin no se puede comprar.
    return combo && combo.activo !== false && !combo.agotado ? { price: num(combo.precioCombo), kind: "combo" } : null;
  }
  const m = id.match(/^(.+)_decant(5|10)$/);
  if (m) {
    const p = await getDocData("productos", m[1]);
    if (!p) return null;
    return { price: num(m[2] === "5" ? p.precioDecant5 : p.precioDecant10), kind: "decant", baseId: m[1], giftCard: esGiftCard(p.nombre || p.name) };
  }
  const p = await getDocData("productos", id);
  return p ? { price: num(p.precio || p.price), kind: "perfume", giftCard: esGiftCard(p.nombre || p.name), noPerfume: noEsPerfume(p) } : null;
}

function evalCupon(cupon, total) {
  if (!cupon || !cupon.activo) return 0;
  if (cupon.fechaExpiracion) {
    const exp = new Date(cupon.fechaExpiracion + "T23:59:59");
    if (!isNaN(exp.getTime()) && exp < new Date()) return 0;
  }
  if (cupon.minCompra && total < num(cupon.minCompra)) return 0;
  return cupon.tipo === "monto"
    ? Math.min(num(cupon.valor), total)
    : Math.round((total * Math.max(0, Math.min(100, num(cupon.valor)))) / 100);
}

// items: [{ id, qty }]. Devuelve { ok, total, lines } o { ok:false, reason }.
export async function computeServerTotal(items, promoCode) {
  if (!Array.isArray(items) || items.length === 0) return { ok: false, reason: "carrito_vacio" };

  const lines = [];
  for (const it of items.slice(0, 50)) {
    const id = String((it && it.id) || "").slice(0, 120);
    const qty = Math.min(Math.max(1, Math.floor(num(it && it.qty))), MAX_QTY);
    if (!id) return { ok: false, reason: "item_sin_id" };
    const r = await resolveLinePrice(id);
    if (!r || r.price <= 0) return { ok: false, reason: "producto_no_encontrado:" + id };
    lines.push({ id, qty, ...r });
  }

  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
  let discount = 0;

  if (cyberActivo()) {
    // Black Friday: 10% (15% si lleva 3+ perfumes) sobre todo lo que no sea Gift Card ni combo armado.
    const elegible = lines.filter((l) => l.kind !== "combo" && !l.giftCard);
    const perfumeQty = lines.filter((l) => l.kind === "perfume" && !l.noPerfume).reduce((a, l) => a + l.qty, 0);
    const pct = perfumeQty >= CYBER_MIN3 ? CYBER_PCT3 : CYBER_PCT;
    discount += Math.round((elegible.reduce((a, l) => a + l.price * l.qty, 0) * pct) / 100);
  } else {
    const decants = lines.filter((l) => l.kind === "decant");
    if (new Set(decants.map((l) => l.baseId)).size >= DECANT_COMBO_MIN) {
      discount += Math.round(decants.reduce((a, l) => a + l.price * l.qty, 0) * DECANT_COMBO_DISCOUNT_PCT);
    }

    const perfumes = lines.filter((l) => l.kind === "perfume");
    const cfg = await getDocData("productos", "_site_perfume_combo");
    const minQty = (cfg && num(cfg.minCantidad)) || 2;
    const pct = (cfg && num(cfg.descuentoPct)) || 0;
    const perfumeQty = perfumes.reduce((a, l) => a + l.qty, 0);
    if (cfg && cfg.activo && perfumeQty >= minQty && pct > 0) {
      discount += Math.round((perfumes.reduce((a, l) => a + l.price * l.qty, 0) * pct) / 100);
    }

    const code = String(promoCode || "").trim().toUpperCase();
    if (code) {
      const cupon = await getDocData("cupones", code);
      discount += evalCupon(cupon, subtotal);
    }
  }

  return { ok: true, total: Math.max(subtotal - discount, 0), subtotal, discount, lines };
}
