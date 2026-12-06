/**
 * The three customer emails: order confirmed, shipped and delivered. Pure functions, so they
 * can be tested and previewed without a database. Colours are navy, red and green (never yellow).
 */
export type EmailKind = "confirmation" | "shipped" | "delivered";

export interface OrderEmailData {
  storeName: string;
  storeDomain: string;
  orderNumber: string;
  customerName: string | null;
  currency: string;
  items: Array<{ title: string; quantity: number; unitPrice: number }>;
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  address: {
    name: string;
    line1: string;
    line2: string | null;
    city: string;
    region: string | null;
    postalCode: string;
    country: string;
  };
  trackingNumber: string | null;
  carrier: string | null;
  trackingUrl: string | null;
  /** Where customers write for help (the reply-to address). */
  helpEmail: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const NAVY = "#1b2a4a";
const RED = "#c8102e";
const GREEN = "#1a7f37";
const GREY = "#5b6577";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** A tracking page for the number: the carrier's link from CJ, else 17TRACK (works for any carrier). */
export function trackingLink(trackingNumber: string | null, cjUrl: string | null): string | null {
  if (cjUrl && /^https?:\/\//i.test(cjUrl)) return cjUrl;
  if (!trackingNumber) return null;
  return `https://t.17track.net/en#nums=${encodeURIComponent(trackingNumber)}`;
}

function firstName(name: string | null): string {
  const f = (name ?? "").trim().split(/\s+/)[0];
  return f ? f : "there";
}

function addressLines(a: OrderEmailData["address"]): string[] {
  return [
    a.name,
    a.line1,
    a.line2,
    [a.city, a.region, a.postalCode].filter(Boolean).join(", "),
    a.country,
  ].filter((x): x is string => !!x && x.trim().length > 0);
}

function helpMailto(d: OrderEmailData): string {
  const q = new URLSearchParams({ subject: `Order ${d.orderNumber}` })
    .toString()
    .replace(/\+/g, "%20");
  return `mailto:${d.helpEmail}?${q}`;
}

function button(href: string, label: string, colour: string): string {
  return `<a href="${escapeHtml(href)}" style="display:inline-block;background:${colour};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px">${escapeHtml(label)}</a>`;
}

function itemsTable(d: OrderEmailData, withTotals: boolean): string {
  const rows = d.items
    .map(
      (i) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e3e6ec">${escapeHtml(i.title)} × ${i.quantity}</td><td style="padding:8px 0;border-bottom:1px solid #e3e6ec;text-align:right;white-space:nowrap">${money(i.unitPrice * i.quantity, d.currency)}</td></tr>`,
    )
    .join("");
  if (!withTotals)
    return `<table role="presentation" width="100%" style="border-collapse:collapse">${rows}</table>`;
  const line = (label: string, v: string, bold = false) =>
    `<tr><td style="padding:4px 0;color:${bold ? NAVY : GREY}${bold ? ";font-weight:bold" : ""}">${label}</td><td style="padding:4px 0;text-align:right${bold ? ";font-weight:bold" : ""}">${v}</td></tr>`;
  return `<table role="presentation" width="100%" style="border-collapse:collapse">${rows}
${line("Subtotal", money(d.subtotal, d.currency))}
${d.discount > 0 ? line("Discount", `−${money(d.discount, d.currency)}`) : ""}
${line("Shipping", d.shipping > 0 ? money(d.shipping, d.currency) : "Included")}
${d.tax > 0 ? line("Tax", money(d.tax, d.currency)) : ""}
${line("Total paid", money(d.total, d.currency), true)}</table>`;
}

function layout(d: OrderEmailData, accent: string, heading: string, body: string): string {
  const site = `https://${d.storeDomain}`;
  return `<!doctype html><html><body style="margin:0;background:#f4f5f8;font-family:Arial,Helvetica,sans-serif;color:#1f2633">
<table role="presentation" width="100%" style="background:#f4f5f8;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:${NAVY};padding:18px 24px"><a href="${escapeHtml(site)}" style="color:#ffffff;text-decoration:none;font-size:20px;font-weight:bold">${escapeHtml(d.storeName)}</a></td></tr>
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 12px;font-size:22px;color:${NAVY}">${escapeHtml(heading)}</h1>
${body}
<p style="margin:24px 0 0;color:${GREY};font-size:13px">Order number: <b style="color:${NAVY}">${escapeHtml(d.orderNumber)}</b></p>
</td></tr>
<tr><td style="background:#f0f2f6;padding:16px 24px;font-size:13px;color:${GREY}">
Need help? Just reply to this email, or write to <a href="${escapeHtml(helpMailto(d))}" style="color:${NAVY}">${escapeHtml(d.helpEmail)}</a> with your order number.<br>
<a href="${escapeHtml(site)}" style="color:${NAVY}">${escapeHtml(d.storeDomain)}</a> · Powered by GetServices.ai
</td></tr></table></td></tr></table></body></html>`;
}

function textFooter(d: OrderEmailData): string {
  return `\nOrder number: ${d.orderNumber}\n\nNeed help? Reply to this email or write to ${d.helpEmail} with your order number.\nhttps://${d.storeDomain}`;
}

export function renderEmail(kind: EmailKind, d: OrderEmailData): RenderedEmail {
  const hi = `Hi ${firstName(d.customerName)},`;
  const address = addressLines(d.address);
  const track = trackingLink(d.trackingNumber, d.trackingUrl);
  const trackLine = d.trackingNumber
    ? `${d.carrier ? `${d.carrier} tracking number` : "Tracking number"}: ${d.trackingNumber}`
    : "";

  if (kind === "confirmation") {
    const html = layout(
      d,
      RED,
      "Thank you, your order is confirmed",
      `<p style="margin:0 0 12px">${escapeHtml(hi)}</p>
<p style="margin:0 0 16px">We've received your payment and are getting your order ready. You'll get another email with a tracking number as soon as it ships.</p>
${itemsTable(d, true)}
<h2 style="margin:20px 0 6px;font-size:15px;color:${NAVY}">Shipping to</h2>
<p style="margin:0;line-height:1.5">${address.map(escapeHtml).join("<br>")}</p>
<p style="margin:16px 0 0;color:${GREY};font-size:13px">If anything in the address is wrong, reply to this email right away so we can fix it before it ships.</p>`,
    );
    const text = `${hi}\n\nThank you, your order is confirmed. We've received your payment and are getting your order ready. You'll get another email with a tracking number as soon as it ships.\n\n${d.items
      .map((i) => `- ${i.title} x ${i.quantity}: ${money(i.unitPrice * i.quantity, d.currency)}`)
      .join(
        "\n",
      )}\nTotal paid: ${money(d.total, d.currency)}\n\nShipping to:\n${address.join("\n")}\n\nIf anything in the address is wrong, reply right away so we can fix it before it ships.${textFooter(d)}`;
    return { subject: `Order confirmed: ${d.orderNumber}`, html, text };
  }

  if (kind === "shipped") {
    const html = layout(
      d,
      NAVY,
      "Good news, your order is on its way",
      `<p style="margin:0 0 12px">${escapeHtml(hi)}</p>
<p style="margin:0 0 16px">Your order has shipped.${trackLine ? ` ${escapeHtml(trackLine)}.` : ""}</p>
${
  track
    ? `<p style="margin:0 0 16px">${button(track, "Track your package", RED)}</p>
<p style="margin:0 0 16px;color:${GREY};font-size:13px">Tracking can take a day or two to show the first scan.</p>`
    : ""
}
${itemsTable(d, false)}
<h2 style="margin:20px 0 6px;font-size:15px;color:${NAVY}">Shipping to</h2>
<p style="margin:0;line-height:1.5">${address.map(escapeHtml).join("<br>")}</p>`,
    );
    const text = `${hi}\n\nGood news, your order is on its way.${trackLine ? `\n${trackLine}` : ""}${track ? `\nTrack your package: ${track}\n(Tracking can take a day or two to show the first scan.)` : ""}\n\n${d.items
      .map((i) => `- ${i.title} x ${i.quantity}`)
      .join("\n")}\n\nShipping to:\n${address.join("\n")}${textFooter(d)}`;
    return { subject: `Your order has shipped: ${d.orderNumber}`, html, text };
  }

  const html = layout(
    d,
    GREEN,
    "Your order has been delivered",
    `<p style="margin:0 0 12px">${escapeHtml(hi)}</p>
<p style="margin:0 0 16px">Your package was delivered. We hope you love it!</p>
${itemsTable(d, false)}
<p style="margin:16px 0 0">If anything arrived damaged or wrong, or the package isn't there, reply to this email with your order number (and a photo if something is damaged) and we'll put it right.</p>
${track ? `<p style="margin:16px 0 0;font-size:13px"><a href="${escapeHtml(track)}" style="color:${NAVY}">See the delivery details</a></p>` : ""}`,
  );
  const text = `${hi}\n\nYour package was delivered. We hope you love it!\n\n${d.items
    .map((i) => `- ${i.title} x ${i.quantity}`)
    .join(
      "\n",
    )}\n\nIf anything arrived damaged or wrong, or the package isn't there, reply with your order number (and a photo if something is damaged) and we'll put it right.${track ? `\nDelivery details: ${track}` : ""}${textFooter(d)}`;
  return { subject: `Delivered: your order ${d.orderNumber}`, html, text };
}
