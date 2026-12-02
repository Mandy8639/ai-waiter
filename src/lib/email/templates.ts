/**
 * The owner emails' words and markup (phase F). Pure — no network, no
 * database, no `server-only` — so every sentence an owner reads is
 * unit-tested.
 *
 * Written to be read, not skimmed past:
 *   - The subject line carries the answer ("Nashta yesterday: 12 orders,
 *     $184.50"), so the email is useful without opening it.
 *   - Plain markup, one column, no images, no tracking pixels. Images are
 *     blocked by default in most mail clients, and a pixel is surveillance
 *     an owner never asked for.
 *   - Every email says why it arrived and links to the setting that stops
 *     it.
 *   - Every value from the database is escaped. A dish name is text a
 *     restaurant typed; in an HTML email it must never become markup.
 */
import { formatMoney } from "@/lib/orders/format";

export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(options: {
  heading: string;
  bodyHtml: string;
  settingsUrl: string;
  reason: string;
}): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#faf8f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1a17;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ece6df;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${escapeHtml(options.heading)}</h1>
      ${options.bodyHtml}
      <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#7a716a;">
        ${escapeHtml(options.reason)}
        <a href="${escapeHtml(options.settingsUrl)}" style="color:#7a716a;">Change email settings</a>.
      </p>
    </div>
  </body>
</html>`;
}

function button(url: string, label: string): string {
  return `<p style="margin:20px 0 0;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#7a2e10;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600;">${escapeHtml(label)}</a></p>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;">${escapeHtml(text)}</p>`;
}

// The daily summary ---------------------------------------------------------

export interface DailySummaryData {
  restaurantName: string;
  /** "Monday, September 28" — already in the restaurant's own calendar. */
  dayLabel: string;
  currency: string;
  orderCount: number;
  orderValue: number;
  cancelledCount: number;
  tableRequestCount: number;
  topItems: Array<{ name: string; quantity: number }>;
  /** Waiter replies the AI watchdog flagged that day (20261206090000). */
  aiIncidentCount?: number;
  reportsUrl: string;
  settingsUrl: string;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function renderDailySummary(data: DailySummaryData): EmailMessage {
  const value = formatMoney(data.orderValue, data.currency);
  const orders = plural(data.orderCount, "order", "orders");
  const subject = `${data.restaurantName} yesterday: ${orders}, ${value}`;

  const lines: string[] = [
    `${orders} worth ${value}.`,
    data.orderCount > 0
      ? `That's ${formatMoney(data.orderValue / data.orderCount, data.currency)} an order on average.`
      : "",
    data.cancelledCount > 0
      ? `${plural(data.cancelledCount, "order was", "orders were")} cancelled and left out of these numbers.`
      : "",
    data.tableRequestCount > 0
      ? `Tables asked for a waiter or the bill ${plural(data.tableRequestCount, "time", "times")}.`
      : "",
    data.aiIncidentCount && data.aiIncidentCount > 0
      ? `The AI waiter had trouble with ${plural(data.aiIncidentCount, "reply", "replies")} (failed, fell back or was very slow) — the details are on your dashboard.`
      : "",
  ].filter(Boolean);

  const top = data.topItems.slice(0, 3);
  const topHtml = top.length
    ? `<p style="margin:16px 0 6px;font-size:13px;font-weight:600;color:#7a716a;text-transform:uppercase;letter-spacing:.04em;">Most ordered</p>
       <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.6;">
         ${top.map((item) => `<li>${escapeHtml(item.name)} &times; ${item.quantity}</li>`).join("")}
       </ol>`
    : "";
  const topText = top.length
    ? `\nMost ordered:\n${top.map((item, i) => `${i + 1}. ${item.name} x ${item.quantity}`).join("\n")}\n`
    : "";

  const reason = `You're getting this because you own ${data.restaurantName} on Tableside and daily summaries are on.`;

  return {
    subject,
    html: layout({
      heading: `${data.restaurantName} · ${data.dayLabel}`,
      bodyHtml:
        lines.map(paragraph).join("") +
        topHtml +
        `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#7a716a;">Order value counts orders placed, whether or not they've been paid yet. Money actually taken is on your Reports page.</p>` +
        button(data.reportsUrl, "Open Reports"),
      settingsUrl: data.settingsUrl,
      reason,
    }),
    text: `${data.restaurantName} · ${data.dayLabel}

${lines.join("\n")}
${topText}
Order value counts orders placed, whether or not they've been paid yet. Money actually taken is on your Reports page: ${data.reportsUrl}

${reason} Change email settings: ${data.settingsUrl}
`,
  };
}

// Payment alerts --------------------------------------------------------------

interface AlertBase {
  restaurantName: string;
  settingsUrl: string;
}

function alert(options: {
  subject: string;
  heading: string;
  paragraphs: string[];
  actionUrl: string;
  actionLabel: string;
  restaurantName: string;
  settingsUrl: string;
}): EmailMessage {
  const reason = `You're getting this because you own ${options.restaurantName} on Tableside and payment alerts are on.`;
  return {
    subject: options.subject,
    html: layout({
      heading: options.heading,
      bodyHtml:
        options.paragraphs.map(paragraph).join("") +
        button(options.actionUrl, options.actionLabel),
      settingsUrl: options.settingsUrl,
      reason,
    }),
    text: `${options.heading}

${options.paragraphs.join("\n\n")}

${options.actionLabel}: ${options.actionUrl}

${reason} Change email settings: ${options.settingsUrl}
`,
  };
}

/** The restaurant's own Tableside subscription failed to renew. */
export function renderSubscriptionPastDue(
  data: AlertBase & { billingUrl: string },
): EmailMessage {
  return alert({
    subject: `Action needed: your Tableside payment for ${data.restaurantName} didn't go through`,
    heading: "Your Tableside payment didn't go through",
    paragraphs: [
      `We couldn't take this period's payment for ${data.restaurantName}. Stripe usually tries again over the next few days.`,
      "Updating your card now avoids any interruption to your menu, orders and AI waiter.",
    ],
    actionUrl: data.billingUrl,
    actionLabel: "Update payment details",
    restaurantName: data.restaurantName,
    settingsUrl: data.settingsUrl,
  });
}

/** Their Stripe account can no longer take card payments from diners. */
export function renderCardPaymentsDisabled(
  data: AlertBase & { paymentsUrl: string },
): EmailMessage {
  return alert({
    subject: `Action needed: ${data.restaurantName} can't take card payments right now`,
    heading: "Card payments are switched off",
    paragraphs: [
      `Stripe has paused card payments for ${data.restaurantName}. This usually means Stripe needs more information from you.`,
      "Until it's resolved, diners can still order, but they can't pay by card through Tableside.",
    ],
    actionUrl: data.paymentsUrl,
    actionLabel: "See what Stripe needs",
    restaurantName: data.restaurantName,
    settingsUrl: data.settingsUrl,
  });
}

/** A diner's delayed payment (e.g. a bank payment) failed after they left. */
export function renderDinerPaymentFailed(
  data: AlertBase & {
    /** Every order the payment covered — a tab settles several at once. */
    orderNumbers: number[];
    amount: number;
    currency: string;
    ordersUrl: string;
  },
): EmailMessage {
  const numbers = [...data.orderNumbers].sort((a, b) => a - b);
  const order =
    numbers.length === 0
      ? "an order"
      : numbers.length === 1
        ? `order #${numbers[0]}`
        : `orders ${numbers.map((n) => `#${n}`).join(", ")}`;
  const amount = formatMoney(data.amount, data.currency);
  return alert({
    subject: `A payment of ${amount} for ${order} at ${data.restaurantName} failed`,
    heading: `A diner's payment failed (${amount})`,
    paragraphs: [
      `The payment for ${order} used a delayed payment method, and it has now failed. You have not been paid for ${numbers.length > 1 ? "them" : "it"}.`,
      "If the diner is still around, ask them to pay another way. Otherwise you may want to follow up.",
    ],
    actionUrl: data.ordersUrl,
    actionLabel: "Open orders",
    restaurantName: data.restaurantName,
    settingsUrl: data.settingsUrl,
  });
}

// The platform admin's weekly AI cost (Admin Phase 4) -------------------------

export interface WeeklyAiCostData {
  subject: string;
  /** "12–18 Oct". */
  weekLabel: string;
  /** Already worded: "$3.40", "0.4¢". */
  totalCost: string;
  waiterChats: number;
  restaurants: number;
  perChat: string | null;
  /** The costliest restaurants first, already worded. */
  rows: Array<{ name: string; chats: number; cost: string }>;
  unpriced: number;
  adminUrl: string;
}

export function renderWeeklyAiCost(data: WeeklyAiCostData): EmailMessage {
  const lines = [
    `The AI cost ${data.totalCost} in the week of ${data.weekLabel} (UTC), across ${plural(data.restaurants, "restaurant", "restaurants")}.`,
    data.waiterChats > 0
      ? `Diners sent the AI waiter ${plural(data.waiterChats, "message", "messages")}${data.perChat ? `, ${data.perChat} each on average` : ""}.`
      : "No diner used the AI waiter.",
    data.unpriced > 0
      ? `${plural(data.unpriced, "use", "uses")} came back without a cost and aren't counted here; OpenRouter's own total on the Admin page includes them.`
      : "",
  ].filter(Boolean);

  const rows = data.rows.slice(0, 10);
  const tableHtml = rows.length
    ? `<table style="width:100%;border-collapse:collapse;margin:8px 0 0;font-size:14px;">
         <tr style="color:#7a716a;font-size:12px;text-align:left;">
           <th style="padding:6px 0;">Restaurant</th>
           <th style="padding:6px 0;text-align:right;">Chats</th>
           <th style="padding:6px 0;text-align:right;">AI cost</th>
         </tr>
         ${rows
           .map(
             (r) =>
               `<tr style="border-top:1px solid #ece6df;"><td style="padding:6px 0;">${escapeHtml(r.name)}</td><td style="padding:6px 0;text-align:right;">${r.chats}</td><td style="padding:6px 0;text-align:right;">${escapeHtml(r.cost)}</td></tr>`,
           )
           .join("")}
       </table>`
    : "";
  const tableText = rows.length
    ? `\n${rows.map((r) => `${r.name}: ${r.chats} chats, ${r.cost}`).join("\n")}\n`
    : "";

  const reason =
    "You're getting this because your email is in PLATFORM_ADMIN_EMAILS for Tableside.";

  return {
    subject: data.subject,
    html: layout({
      heading: `AI cost, ${data.weekLabel}`,
      bodyHtml:
        lines.map(paragraph).join("") +
        tableHtml +
        button(data.adminUrl, "Open Admin"),
      settingsUrl: data.adminUrl,
      reason,
    }),
    text: `AI cost, ${data.weekLabel}

${lines.join("\n")}
${tableText}
Open Admin: ${data.adminUrl}

${reason}
`,
  };
}

// A guest's receipt, sent from Settle up or Reports ---------------------------

export interface ReceiptEmailData {
  restaurantName: string;
  /** "12 Main St, Newark, NJ", if the restaurant has one. */
  restaurantAddress: string | null;
  currency: string;
  /** "Oct 26, 2026, 7:45 PM", already in the restaurant's time zone. */
  paidLabel: string;
  /** "Cash", "Card", "Card machine". */
  methodLabel: string;
  lines: Array<{ name: string; quantity: number; amount: number }>;
  /** The dishes' total, before tip. */
  amount: number;
  tip: number;
  refunded: number;
  /** What the guest paid, less anything refunded. */
  net: number;
}

/**
 * The receipt itself, in the email: a guest who paid cash has no link to a
 * receipt page, so nothing here depends on one.
 */
export function renderReceiptEmail(data: ReceiptEmailData): EmailMessage {
  const money = (v: number) => formatMoney(v, data.currency);
  const row = (left: string, right: string, bold = false) =>
    `<tr><td style="padding:4px 0;${bold ? "font-weight:600;" : ""}">${escapeHtml(left)}</td><td style="padding:4px 0;text-align:right;${bold ? "font-weight:600;" : ""}">${escapeHtml(right)}</td></tr>`;
  const dishRows = data.lines
    .map((l) => row(`${l.quantity} × ${l.name}`, money(l.amount)))
    .join("");
  const totals = [
    data.lines.length > 0 ? row("Bill", money(data.amount)) : "",
    data.tip > 0 ? row("Tip", money(data.tip)) : "",
    data.refunded > 0 ? row("Refunded", `-${money(data.refunded)}`) : "",
    row(`Paid · ${data.methodLabel}`, money(data.net), true),
  ].join("");
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#faf8f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1a17;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ece6df;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 4px;font-size:20px;line-height:1.3;">${escapeHtml(data.restaurantName)}</h1>
      ${data.restaurantAddress ? `<p style="margin:0 0 4px;font-size:13px;color:#7a716a;">${escapeHtml(data.restaurantAddress)}</p>` : ""}
      <p style="margin:0 0 16px;font-size:13px;color:#7a716a;">Receipt · ${escapeHtml(data.paidLabel)}</p>
      <table style="width:100%;border-collapse:collapse;font-size:15px;">
        ${dishRows}
        ${dishRows ? '<tr><td colspan="2" style="border-top:1px solid #ece6df;padding:0;"></td></tr>' : ""}
        ${totals}
      </table>
      <p style="margin:24px 0 0;font-size:13px;color:#7a716a;">Thank you for dining with us.</p>
    </div>
  </body>
</html>`;
  const text = [
    data.restaurantName,
    data.restaurantAddress ?? "",
    `Receipt · ${data.paidLabel}`,
    "",
    ...data.lines.map((l) => `${l.quantity} x ${l.name}  ${money(l.amount)}`),
    data.lines.length > 0 ? `Bill  ${money(data.amount)}` : "",
    data.tip > 0 ? `Tip  ${money(data.tip)}` : "",
    data.refunded > 0 ? `Refunded  -${money(data.refunded)}` : "",
    `Paid · ${data.methodLabel}  ${money(data.net)}`,
    "",
    "Thank you for dining with us.",
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
  return {
    subject: `Your receipt from ${data.restaurantName}`,
    html,
    text,
  };
}

// The welcome reward ----------------------------------------------------------

export interface WelcomeRewardData {
  restaurantName: string;
  guestName: string;
  /** What the code gets the guest, in the owner's own words ("Free Garlic Naan"). */
  rewardLabel: string;
  code: string;
  /** "Dec 18" — the last day the code works. */
  expiresLabel: string;
  menuUrl: string;
  unsubscribeUrl?: string | null;
}

/**
 * The diner's copy of the code they were just shown on screen (Growth
 * Suite A2). Transactional, not marketing: it exists because a code
 * seen once on a phone in a restaurant is a code lost by Tuesday. It is
 * only ever sent to a guest who gave the address for this offer and
 * ticked the email box — capture-core.ts's consent, honoured here.
 * Standalone markup like the receipt's: the owner layout's footer
 * (email settings, reports links) is not a diner's business.
 */
export function renderWelcomeReward(data: WelcomeRewardData): EmailMessage {
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#faf8f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1a17;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ece6df;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 4px;font-size:20px;line-height:1.3;">${escapeHtml(data.rewardLabel)} at ${escapeHtml(data.restaurantName)}</h1>
      <p style="margin:0 0 16px;font-size:13px;color:#7a716a;">Your welcome reward, ${escapeHtml(data.guestName)}</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.5;">Show this code when you order on your next visit, or enter it in your cart:</p>
      <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:3px;">${escapeHtml(data.code)}</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.5;">It works once, until ${escapeHtml(data.expiresLabel)}.</p>
      ${button(data.menuUrl, "See the menu")}
      <p style="margin:24px 0 0;font-size:13px;color:#7a716a;">You got this email because you asked us to save your free-appetizer offer at ${escapeHtml(data.restaurantName)}.${unsubscribeHtml(data.unsubscribeUrl)}</p>
    </div>
  </body>
</html>`;
  const text =
    [
      `${data.rewardLabel} at ${data.restaurantName}`,
      "",
      `Your welcome code: ${data.code}`,
      `It works once, until ${data.expiresLabel}. Show it when you order, or enter it in your cart.`,
      "",
      `Menu: ${data.menuUrl}`,
      "",
      `You got this email because you asked us to save your free-appetizer offer at ${data.restaurantName}.`,
    ].join("\n") + unsubscribeText(data.unsubscribeUrl);
  return {
    subject: `Your code for ${data.rewardLabel.toLowerCase()} at ${data.restaurantName}`,
    html,
    text,
  };
}

// Review requests & recovery (Growth Suite A3) ---------------------------------

/** A diner-facing email's frame: the receipt's standalone markup, not the owner layout. */
function guestLayout(options: {
  heading: string;
  bodyHtml: string;
  footer: string;
  unsubscribeUrl?: string | null;
}): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#faf8f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1a17;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #ece6df;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${escapeHtml(options.heading)}</h1>
      ${options.bodyHtml}
      <p style="margin:24px 0 0;font-size:13px;color:#7a716a;">${escapeHtml(options.footer)}${unsubscribeHtml(options.unsubscribeUrl)}</p>
    </div>
  </body>
</html>`;
}

/** The footer's way out (20261209090000): a page with one button, never a side effect on the GET. */
function unsubscribeHtml(url: string | null | undefined): string {
  return url
    ? ` <a href="${escapeHtml(url)}" style="color:#7a716a;">Unsubscribe</a>.`
    : "";
}

function unsubscribeText(url: string | null | undefined): string {
  return url ? `\nUnsubscribe: ${url}` : "";
}

function guestFooter(restaurantName: string): string {
  return `You got this email because you left your email address at ${restaurantName} and ticked the box saying they could email you.`;
}

export interface ReviewRequestData {
  restaurantName: string;
  guestName: string;
  reviewUrl: string;
  unsubscribeUrl?: string | null;
}

/**
 * The review ask (Growth Suite A3): one per guest per visit, about two
 * hours after their food was served, only to a guest who ticked the
 * email box. The same words for every guest, whatever they rated —
 * Google forbids asking only the happy ones — and no incentive, ever.
 */
export function renderReviewRequest(data: ReviewRequestData): EmailMessage {
  const first = data.guestName.trim().split(/\s+/)[0] || "there";
  const lines = [
    `Hi ${first},`,
    `Thank you for coming to ${data.restaurantName} today.`,
    "If you have a minute, we'd be grateful if you'd share how it went on Google. Every review helps a small restaurant, and we read them all.",
  ];
  return {
    subject: `How was your visit to ${data.restaurantName}?`,
    html: guestLayout({
      heading: `Thanks for visiting ${data.restaurantName}`,
      bodyHtml:
        lines.map(paragraph).join("") +
        button(data.reviewUrl, "Write a Google review"),
      footer: guestFooter(data.restaurantName),
      unsubscribeUrl: data.unsubscribeUrl,
    }),
    text:
      [
        ...lines,
        "",
        `Write a Google review: ${data.reviewUrl}`,
        "",
        guestFooter(data.restaurantName),
      ].join("\n") + unsubscribeText(data.unsubscribeUrl),
  };
}

export interface RecoveryApologyData {
  restaurantName: string;
  guestName: string;
  /** The owner's own words, exactly as they sent them. */
  message: string;
  /** The same review ask every guest gets, when it rides along. */
  reviewUrl: string | null;
  unsubscribeUrl?: string | null;
}

/**
 * The owner's apology to an unhappy guest (Growth Suite A3). Only ever
 * sent by an owner or manager pressing Send on the alert; the words are
 * theirs (an AI draft they edited, or their own). When the guest's
 * review ask is still waiting it rides along at the end, worded exactly
 * as everyone else's — asked, never gated, never bargained for.
 */
export function renderRecoveryApology(data: RecoveryApologyData): EmailMessage {
  const first = data.guestName.trim().split(/\s+/)[0] || "there";
  const paragraphs = data.message
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const ask =
    "If you'd like to share your experience publicly, you can leave a Google review.";
  const html =
    paragraph(`Hi ${first},`) +
    paragraphs
      .map(
        (p) =>
          `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`,
      )
      .join("") +
    paragraph(`— The team at ${data.restaurantName}`) +
    (data.reviewUrl
      ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#7a716a;">${escapeHtml(ask)} <a href="${escapeHtml(data.reviewUrl)}" style="color:#7a716a;">Google review</a></p>`
      : "");
  return {
    subject: `A note from ${data.restaurantName}`,
    html: guestLayout({
      heading: `From ${data.restaurantName}`,
      bodyHtml: html,
      footer: guestFooter(data.restaurantName),
      unsubscribeUrl: data.unsubscribeUrl,
    }),
    text:
      [
        `Hi ${first},`,
        "",
        paragraphs.join("\n\n"),
        "",
        `— The team at ${data.restaurantName}`,
        ...(data.reviewUrl ? ["", `${ask} ${data.reviewUrl}`] : []),
        "",
        guestFooter(data.restaurantName),
      ].join("\n") + unsubscribeText(data.unsubscribeUrl),
  };
}

export interface GuestRecoveryAlertData {
  restaurantName: string;
  guestName: string;
  rating: number;
  comment: string | null;
  orderNumber: number;
  draft: string;
  alertUrl: string;
  settingsUrl: string;
  /**
   * False for a rating left after the visit's review email had already
   * been decided (20261211090000): nothing is on hold, so the email
   * mustn't say it is. Defaults to true.
   */
  reviewHeld?: boolean;
}

/**
 * The owner hears first (Growth Suite A3): a guest who left their
 * details rated the visit 1–2 stars. The feedback, the drafted apology,
 * and one button to the alert, where it can be edited and sent. Nothing
 * reaches the guest from this email.
 */
export function renderGuestRecoveryAlert(
  data: GuestRecoveryAlertData,
): EmailMessage {
  const stars = `${data.rating} of 5`;
  const reason = `You're getting this because you own ${data.restaurantName} on Tableside and unhappy-guest alerts are on.`;
  const commentHtml = data.comment
    ? `<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #ece6df;font-size:15px;line-height:1.5;">${escapeHtml(data.comment)}</blockquote>`
    : paragraph("They didn't leave a comment.");
  return {
    subject: `${data.guestName} rated their visit ${stars}`,
    html: layout({
      heading: `${data.guestName} rated their visit ${stars}`,
      bodyHtml:
        paragraph(
          data.reviewHeld === false
            ? `Order #${data.orderNumber}. They rated it after their visit's review email had already gone out (or been decided), so nothing is on hold — but they left their email and agreed to hear from you, so you can still reply.`
            : `Order #${data.orderNumber}. They left their email and agreed to hear from you, so you can reply before anything else reaches them. Their Google review email is held until you send an apology or release it (or for 48 hours).`,
        ) +
        commentHtml +
        `<p style="margin:16px 0 6px;font-size:13px;font-weight:600;color:#7a716a;text-transform:uppercase;letter-spacing:.04em;">Drafted apology</p>` +
        `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;white-space:pre-wrap;">${escapeHtml(data.draft)}</p>` +
        paragraph("Nothing is sent to the guest until you press Send.") +
        button(data.alertUrl, "Review and send"),
      settingsUrl: data.settingsUrl,
      reason,
    }),
    text: `${data.guestName} rated their visit ${stars}

Order #${data.orderNumber}. ${data.reviewHeld === false ? "They rated it after their review email had already been decided, so nothing is on hold; you can still reply." : "Their Google review email is held until you send an apology or release it (or for 48 hours)."}

${data.comment ? `"${data.comment}"` : "They didn't leave a comment."}

Drafted apology:
${data.draft}

Nothing is sent to the guest until you press Send: ${data.alertUrl}

${reason} Change email settings: ${data.settingsUrl}
`,
  };
}

// The Monday digest (20261208090000) ------------------------------------------------

export interface WeeklyDigestData {
  restaurantName: string;
  /** "Nov 23 – 29", already in the restaurant's own calendar. */
  weekLabel: string;
  currency: string;
  orderCount: number;
  orderValue: number;
  prevOrderCount: number;
  prevOrderValue: number;
  cancelledCount: number;
  topItems: Array<{ name: string; quantity: number }>;
  feedbackCount: number;
  avgRating: number | null;
  lowRatingCount: number;
  guestsNew: number;
  guestsReturning: number;
  reviewAsksSent: number;
  ownerAlerts: number;
  aiIncidents: number;
  reportsUrl: string;
  automationsUrl: string;
  settingsUrl: string;
}

/** "up 12% on the week before", "the same as", "down 3%"; null when there's nothing to compare with. */
export function weekOverWeek(current: number, previous: number): string | null {
  if (previous <= 0) return null;
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return "the same as the week before";
  return `${change > 0 ? "up" : "down"} ${Math.abs(change)}% on the week before`;
}

/**
 * The owner's Monday digest: last week, from rows the app already holds,
 * compared only with the week before. Like the daily summary, the
 * subject carries the answer, every value is escaped, and it says why it
 * arrived and how to stop it. Sections with nothing in them are left out
 * rather than shown as zeros.
 */
export function renderWeeklyDigest(data: WeeklyDigestData): EmailMessage {
  const value = formatMoney(data.orderValue, data.currency);
  const orders = plural(data.orderCount, "order", "orders");
  const trend = weekOverWeek(data.orderValue, data.prevOrderValue);

  const business = [
    `${orders} worth ${value}${trend ? `, ${trend}` : ""}.`,
    data.cancelledCount > 0
      ? `${plural(data.cancelledCount, "order was", "orders were")} cancelled and left out of these numbers.`
      : "",
  ].filter(Boolean);

  const guests = [
    data.guestsNew > 0
      ? `${plural(data.guestsNew, "new guest", "new guests")} left their details.`
      : "",
    data.guestsReturning > 0
      ? `${plural(data.guestsReturning, "guest", "guests")} you'd seen before came back.`
      : "",
  ].filter(Boolean);

  const feedback = [
    data.feedbackCount > 0 && data.avgRating !== null
      ? `${plural(data.feedbackCount, "rating", "ratings")}, averaging ${data.avgRating.toFixed(1)} of 5${data.lowRatingCount > 0 ? ` (${data.lowRatingCount} of them 1–2 stars)` : ""}.`
      : "",
    data.reviewAsksSent > 0
      ? `${plural(data.reviewAsksSent, "Google review ask", "Google review asks")} sent.`
      : "",
    data.ownerAlerts > 0
      ? `${plural(data.ownerAlerts, "unhappy-guest alert", "unhappy-guest alerts")} raised for you.`
      : "",
    data.aiIncidents > 0
      ? `The AI waiter had trouble with ${plural(data.aiIncidents, "reply", "replies")}.`
      : "",
  ].filter(Boolean);

  const top = data.topItems.slice(0, 3);
  const section = (title: string, lines: string[]) =>
    lines.length
      ? `<p style="margin:16px 0 6px;font-size:13px;font-weight:600;color:#7a716a;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(title)}</p>` +
        lines.map(paragraph).join("")
      : "";
  const topHtml = top.length
    ? `<p style="margin:16px 0 6px;font-size:13px;font-weight:600;color:#7a716a;text-transform:uppercase;letter-spacing:.04em;">Most ordered</p>
       <ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.6;">
         ${top.map((item) => `<li>${escapeHtml(item.name)} &times; ${item.quantity}</li>`).join("")}
       </ol>`
    : "";
  const textSection = (title: string, lines: string[]) =>
    lines.length ? `\n${title}:\n${lines.join("\n")}\n` : "";
  const topText = top.length
    ? `\nMost ordered:\n${top.map((item, i) => `${i + 1}. ${item.name} x ${item.quantity}`).join("\n")}\n`
    : "";

  const reason = `You're getting this because you own ${data.restaurantName} on Tableside and the Monday digest is on.`;
  const heading = `${data.restaurantName} · week of ${data.weekLabel}`;

  return {
    subject: `${data.restaurantName} last week: ${orders}, ${value}`,
    html: layout({
      heading,
      bodyHtml:
        business.map(paragraph).join("") +
        topHtml +
        section("Guests", guests) +
        section("Feedback & reviews", feedback) +
        button(data.reportsUrl, "Open Reports"),
      settingsUrl: data.settingsUrl,
      reason,
    }),
    text: `${heading}

${business.join("\n")}
${topText}${textSection("Guests", guests)}${textSection("Feedback & reviews", feedback)}
Reports: ${data.reportsUrl}
Automations: ${data.automationsUrl}

${reason} Change email settings: ${data.settingsUrl}
`,
  };
}

// Reservation reminders and the no-show follow-up (20261210090000) ------------------

export interface ReservationReminderData {
  restaurantName: string;
  guestName: string;
  /** "Fri, Dec 4, 7:30 PM EST" — in the restaurant's own clock. */
  whenLabel: string;
  partySize: number;
  /** The restaurant's public page, for directions and the menu. */
  restaurantUrl: string;
}

/**
 * The day-before reminder: transactional, for a booking the guest made
 * with this email. One per booking time — a reschedule gets a fresh one.
 * It tells the guest to phone to change it rather than inventing a
 * self-service flow that doesn't exist.
 */
export function renderReservationReminder(
  data: ReservationReminderData,
): EmailMessage {
  const first = data.guestName.trim().split(/\s+/)[0] || "there";
  const party = plural(data.partySize, "person", "people");
  const lines = [
    `Hi ${first},`,
    `This is a reminder of your table at ${data.restaurantName}: ${data.whenLabel}, for ${party}.`,
    "If your plans have changed, please let the restaurant know so they can give the table to someone else.",
  ];
  const footer = `You got this email because you booked a table at ${data.restaurantName} with this address.`;
  return {
    subject: `Reminder: ${data.restaurantName}, ${data.whenLabel}`,
    html: guestLayout({
      heading: `See you soon at ${data.restaurantName}`,
      bodyHtml:
        lines.map(paragraph).join("") +
        button(data.restaurantUrl, "See the menu"),
      footer,
    }),
    text: [...lines, "", `Menu: ${data.restaurantUrl}`, "", footer].join("\n"),
  };
}

export interface NoShowFollowupData {
  restaurantName: string;
  guestName: string;
  /** The booking that was missed, in the restaurant's clock. */
  whenLabel: string;
  /** The restaurant's booking page. */
  rebookUrl: string;
}

/**
 * The one follow-up after a missed booking — only for a guest who ticked
 * the separate "it's OK to email me if I miss it" box. Warm, no blame,
 * no fee talk, no incentive.
 */
export function renderNoShowFollowup(data: NoShowFollowupData): EmailMessage {
  const first = data.guestName.trim().split(/\s+/)[0] || "there";
  const lines = [
    `Hi ${first},`,
    `We missed you at ${data.restaurantName} (${data.whenLabel}). We hope everything's all right.`,
    "If you'd still like to come, you can book another time whenever suits you.",
  ];
  const footer = `You got this email because, when you booked at ${data.restaurantName}, you said it was OK to email you once if you couldn't make it. We won't send another.`;
  return {
    subject: `We missed you at ${data.restaurantName}`,
    html: guestLayout({
      heading: `We missed you at ${data.restaurantName}`,
      bodyHtml:
        lines.map(paragraph).join("") + button(data.rebookUrl, "Book again"),
      footer,
    }),
    text: [...lines, "", `Book again: ${data.rebookUrl}`, "", footer].join(
      "\n",
    ),
  };
}
