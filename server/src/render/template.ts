import { DEFAULTS, type Settings } from '../db.ts';
import type { OrderItem, PlatformId, Snapshot } from '../orders.ts';
import { DISCOUNT_LABEL, invoiceTotals, shippedLineTotal, showsDiscount, shownUnitPrice, VAT_PERCENT } from '../money.ts';
import { formatDate, formatEuro } from '../format.ts';
import { chargeRows, outsideRows } from '../invoiceLines.ts';
import { invoiceableItems, latestShipDate } from '../orders.ts';

export interface InvoiceInput {
  snapshot: Snapshot; settings: Settings; fontCss: string; logoDataUri: string | null;
  invoiceNumber: string; invoiceDate: Date; tz: string;
  preview: boolean; labels: { order: string; code: string };
}

const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENT[c]);
const lines = (ls: (string | false | undefined)[]) => ls.filter((l): l is string => !!l).map((l) => `<div>${esc(l)}</div>`).join('');

const header = (i: InvoiceInput) => {
  const c = i.settings;
  const hasLogo = Boolean(i.logoDataUri);
  const brand = hasLogo ? `<img class="logo" src="${esc(i.logoDataUri!)}" alt="">` : `<div class="wordmark">${esc(c.companyName)}</div>`;
  const company = lines([hasLogo && c.companyName, c.street, [c.postalCode, c.city].filter(Boolean).join(' '),
    c.kvk && `KVK: ${c.kvk}`, c.btw && `BTW: ${c.btw}`, c.iban && `IBAN: ${c.iban}`, c.email, ...c.extraLines]);
  return `<header><div>${brand}</div><div class="company">${company}</div></header>`;
};

const meta = (i: InvoiceInput, items: OrderItem[]) => {
  const ship = latestShipDate(items);
  const rows = [['Factuurnummer', i.invoiceNumber], ['Factuurdatum', formatDate(i.invoiceDate, i.tz)],
    ['Leverdatum', ship ? formatDate(ship, i.tz) : ''], [i.labels.order, i.snapshot.orderId],
    ['Uw referentie', i.snapshot.customer.orderReference ?? '']];
  return `<dl class="meta">${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
};

const parties = (i: InvoiceInput, items: OrderItem[]) => {
  const c = i.snapshot.customer;
  const addr = lines([c.company, c.vatNumber && `BTW: ${c.vatNumber}`, c.company && c.name ? `T.a.v. ${c.name}` : c.name, c.street,
    `${c.postalCode} ${c.city}`.trim(), c.countryCode !== 'NL' && c.countryCode]);
  return `<section class="parties"><div class="customer">${addr}</div>${meta(i, items)}</section>`;
};

export type Row = { thumb?: string; title: string; code: string; qty: string; price: string; total: string };

const itemsTable = (i: InvoiceInput, items: OrderItem[]) => {
  const withCode = items.some((it) => it.code);
  const row = (r: Row) =>
    `<tr><td class="thumb">${r.thumb ? `<img src="${esc(r.thumb)}" alt="">` : ''}</td><td>${esc(r.title)}</td>${withCode ? `<td>${esc(r.code)}</td>` : ''}` +
    `<td class="n">${r.qty}</td><td class="n">${r.price}</td><td class="n">${r.total}</td></tr>`;
  const body = items.map((it) => row({ thumb: i.snapshot.thumbnails[it.orderItemId], title: it.title, code: it.code, qty: String(it.quantityShipped),
    price: formatEuro(shownUnitPrice(it)) + (showsDiscount(it) ? `<div class="note">${DISCOUNT_LABEL}</div>` : ''), total: formatEuro(shippedLineTotal(it)) }));
  return `<table class="items"><thead><tr><th></th><th>Artikel</th>${withCode ? `<th>${esc(i.labels.code)}</th>` : ''}<th class="n">Aantal</th><th class="n">Prijs</th><th class="n">Totaal</th></tr></thead><tbody>${body.join('')}${chargeRows(i.snapshot.charges, row)}</tbody></table>`;
};

const totals = (i: InvoiceInput, items: OrderItem[]) => {
  const t = invoiceTotals(items, i.snapshot.charges);
  return `<table class="totals"><tr><td>Subtotaal (excl. btw)</td><td class="n">${formatEuro(t.subtotal)}</td></tr>` +
    `<tr><td>Btw ${VAT_PERCENT}%</td><td class="n">${formatEuro(t.vat)}</td></tr>` +
    outsideRows(i.snapshot.charges, (label, amount) => `<tr><td>${esc(label)}</td><td class="n">${amount}</td></tr>`) +
    `<tr class="grand"><td>Totaal (incl. btw)</td><td class="n">${formatEuro(t.total)}</td></tr></table>`;
};

const para = (cls: string, text: string) => text ? `<p class="${cls}">${esc(text).replace(/\n/g, '<br>')}</p>` : '';

const texts = (s: Settings, snap: Snapshot) => `<section class="texts">${para('payment', s.platforms[snap.platform].paymentLine.replaceAll('{METHOD}', () => snap.paymentMethod ?? 'de webshop'))}${para('', s.thankYouText)}${para('closing', s.closingText)}${para('sign', s.signatureName)}${para('foot', s.footerText)}</section>`;

const CSS = (accent: string) => `
@page{size:A4}
*{box-sizing:border-box}
body{margin:0;padding:0 18mm;font-family:'InvoiceFont',sans-serif;font-size:10pt;line-height:1.45;color:#222}
body::before{content:'';display:block;height:4px;background:${accent};margin:0 -18mm 8mm}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:12mm}
.logo{max-height:18mm;max-width:60mm}.wordmark{font-size:20pt;font-weight:700;color:${accent}}
.company{text-align:right;font-size:8.5pt;color:#555}
h1{font-size:22pt;margin:12mm 0 6mm;color:${accent};font-weight:700}
.parties{display:flex;justify-content:space-between;gap:12mm;margin-bottom:8mm}
.customer{line-height:1.5}
.meta{display:grid;grid-template-columns:auto auto;gap:1mm 6mm;margin:0;font-size:9pt}.meta dt{color:#777}.meta dd{margin:0;text-align:right}
.header-text{margin:0 0 6mm}
table{width:100%;border-collapse:collapse}
.items th{background:${accent};color:#fff;text-align:left;font-weight:700;font-size:8.5pt;padding:2mm}
.items td{padding:2mm;border-bottom:1px solid #e3e3e3;vertical-align:middle}
.items tr{break-inside:avoid}
.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.note{font-size:7.5pt;color:#777}
.thumb{width:12mm}.thumb img{display:block;max-width:10mm;max-height:10mm}
.totals{width:75mm;margin:4mm 0 0 auto;break-inside:avoid}.totals td{padding:1mm 2mm}
.grand td{font-weight:700;border-top:2px solid ${accent};color:${accent};font-size:11pt}
/* the block may split over pages; paragraphs stay whole and the closing line stays with the signature */
.texts{margin-top:10mm}.texts p{margin:0 0 3mm;break-inside:avoid}.texts .closing{break-after:avoid}.texts .payment{font-weight:700}.texts .sign{margin-top:8mm}.texts .foot{margin-top:10mm;font-size:8.5pt;color:#777}
.watermark{position:fixed;top:45%;left:0;width:100%;text-align:center;font-size:110pt;font-weight:700;color:#000;opacity:.07;transform:rotate(-35deg);pointer-events:none}`;

export function renderInvoiceHtml(i: InvoiceInput): string {
  const accent = /^#[0-9a-fA-F]{6}$/.test(i.settings.accentColor) ? i.settings.accentColor : DEFAULTS.accentColor;
  const items = invoiceableItems(i.snapshot);
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Factuur ${esc(i.invoiceNumber)}</title><style>${i.fontCss}${CSS(accent)}</style></head><body>` +
    `${i.preview ? '<div class="watermark">VOORBEELD</div>' : ''}${header(i)}<h1>Factuur</h1>${parties(i, items)}${para('header-text', i.settings.headerText)}${itemsTable(i, items)}${totals(i, items)}${texts(i.settings, i.snapshot)}</body></html>`;
}
