/* =========================================================
   King Collection — Cloudflare Worker (Unified v12)
   Static PWA + Monthly Hooks + Order Webhook + Meta/Instagram Bridge
   ========================================================= */

const IST_OFFSET_MS = 330 * 60000;
const DEFAULT_DAYS = [10, 25];
const MAX_EVENTS_PER_REQUEST = 200;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Cron-Secret"
};

function pad2(n) { return (n < 10 ? "0" : "") + n; }
function jsonResponse(data, status) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  Object.keys(CORS_HEADERS).forEach(k => { headers[k] = CORS_HEADERS[k]; });
  return new Response(JSON.stringify(data), { status: status || 200, headers });
}
function toText(v, max) {
  const s = (v === undefined || v === null) ? "" : String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}
function toNumber(v, def) {
  const n = Number(v);
  return isFinite(n) ? n : def;
}

function istParts(nowMs) {
  const ms = (typeof nowMs === "number" && isFinite(nowMs)) ? nowMs : Date.now();
  const d = new Date(ms + IST_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}
function isoDate(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }
function parseDays(raw, fallback) {
  let arr = Array.isArray(raw) ? raw : (typeof raw === "string" && raw.trim() ? raw.split(/[^0-9]+/) : []);
  const out = [];
  for (let i = 0; i < arr.length && out.length < 2; i++) {
    const n = Math.floor(Number(arr[i]));
    if (isFinite(n) && n >= 1 && n <= 28 && out.indexOf(n) < 0) out.push(n);
  }
  out.sort((a, b) => a - b);
  return out.length ? out : ((fallback && fallback.length) ? fallback : DEFAULT_DAYS.slice());
}

async function kvGet(env, key) {
  try { if (env && env.KC_KV && typeof env.KC_KV.get === "function") return await env.KC_KV.get(key); } catch (e) {}
  return null;
}
async function kvPut(env, key, value) {
  try { if (env && env.KC_KV && typeof env.KC_KV.put === "function") { await env.KC_KV.put(key, value); return true; } } catch (e) {}
  return false;
}
async function kvListKeys(env, prefix, maximum) {
  const names = [];
  try {
    if (!env || !env.KC_KV || typeof env.KC_KV.list !== "function") return names;
    let cursor;
    for (let page = 0; page < 5; page++) {
      const res = await env.KC_KV.list(cursor ? { prefix, cursor } : { prefix });
      const keys = (res && Array.isArray(res.keys)) ? res.keys : [];
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] && keys[i].name) names.push(keys[i].name);
        if (names.length >= (maximum || 1000)) return names;
      }
      if (!res || res.list_complete !== false || !res.cursor) break;
      cursor = res.cursor;
    }
  } catch (e) {}
  return names;
}

/* ---------- Monthly friendly message ---------- */
function sanitizeEvent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const eventId = toText(raw.eventId, 160);
  if (!eventId) return null;
  const cycleKey = toText(raw.cycleKey, 20);
  return {
    eventId, type: "monthly_msg_sent", accountKey: toText(raw.accountKey, 120),
    name: toText(raw.name, 80), phone: toText(raw.phone, 20),
    amount: Math.round(toNumber(raw.amount, 0) * 100) / 100,
    cycleKey, monthKey: toText(raw.monthKey, 12) || cycleKey.slice(0, 7),
    day: Math.floor(toNumber(raw.day, 0)), sentAt: toNumber(raw.sentAt, 0),
    message: toText(raw.message, 1200)
  };
}
function eventsFromBody(body) {
  if (!body) return [];
  if (Array.isArray(body.events)) return body.events;
  if (Array.isArray(body)) return body;
  return body.eventId ? [body] : [];
}
async function handleWebhook(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: "bad_json" }, 400); }
  const rawEvents = eventsFromBody(body).slice(0, MAX_EVENTS_PER_REQUEST);
  const seenHere = {}, acceptedIds = [], duplicateIds = [];
  for (const raw of rawEvents) {
    const ev = sanitizeEvent(raw);
    if (!ev) continue;
    if (seenHere[ev.eventId]) { duplicateIds.push(ev.eventId); continue; }
    seenHere[ev.eventId] = true;
    const key = "kc:sent:" + ev.eventId;
    if (await kvGet(env, key)) { duplicateIds.push(ev.eventId); continue; }
    ev.trackedAt = Date.now();
    await kvPut(env, key, JSON.stringify(ev));
    acceptedIds.push(ev.eventId);
  }
  return jsonResponse({ ok: true, accepted: acceptedIds.length, duplicates: duplicateIds.length, acceptedIds, duplicateIds, persisted: !!(env && env.KC_KV) });
}
async function handleSentList(url, env) {
  const month = toText(url.searchParams.get("month"), 7);
  const monthOk = /^\d{4}-\d{2}$/.test(month) ? month : "";
  const keys = await kvListKeys(env, "kc:sent:", 1000);
  const events = [];
  for (const k of keys) {
    const text = await kvGet(env, k);
    if (!text) continue;
    try {
      const ev = JSON.parse(text);
      if (ev && ev.eventId && (!monthOk || String(ev.monthKey || "").startsWith(monthOk))) events.push(ev);
    } catch (e) {}
  }
  events.sort((a, b) => toNumber(b.sentAt, 0) - toNumber(a.sentAt, 0));
  return jsonResponse({ ok: true, month: monthOk || "all", count: events.length, events: events.slice(0, 500), persisted: !!(env && env.KC_KV) });
}
async function handleDue(url, env) {
  const p = istParts(toNumber(url.searchParams.get("now"), Date.now()));
  const monthParam = toText(url.searchParams.get("month"), 7);
  let y = p.y, m = p.m;
  if (/^\d{4}-\d{2}$/.test(monthParam)) {
    y = Number(monthParam.slice(0, 4)); m = Number(monthParam.slice(5, 7));
    if (!(m >= 1 && m <= 12)) { y = p.y; m = p.m; }
  }
  const days = parseDays(url.searchParams.get("days") || (env && env.MONTHLY_DAYS), DEFAULT_DAYS);
  const cycles = [];
  for (const d of days) {
    const cycleKey = isoDate(y, m, d);
    cycles.push({ cycleKey, monthKey: y + "-" + pad2(m), day: d, recorded: !!(await kvGet(env, "kc:cycle:" + cycleKey)) });
  }
  return jsonResponse({ ok: true, month: y + "-" + pad2(m), days, cycles, persisted: !!(env && env.KC_KV) });
}
async function runCronCheck(env, nowMs, opts) {
  const o = opts || {};
  const t = (typeof nowMs === "number" && isFinite(nowMs)) ? nowMs : Date.now();
  const p = istParts(t);
  const days = parseDays(o.days || (env && env.MONTHLY_DAYS), DEFAULT_DAYS);
  const today = isoDate(p.y, p.m, p.d);
  if (days.indexOf(p.d) < 0 && !o.force) return { ok: true, ran: false, reason: "not_a_monthly_day", today, day: p.d, days };
  const monthKey = p.y + "-" + pad2(p.m);
  const recordKey = "kc:cycle:" + today;
  const duplicate = !!(await kvGet(env, recordKey));
  let persisted = false;
  if (!duplicate) persisted = await kvPut(env, recordKey, JSON.stringify({ type: "monthly_cycle", cycleKey: today, monthKey, day: p.d, istDate: today, days, recordedAt: t, source: o.source || "cron" }));
  let webhook = "skipped";
  const hookUrl = env && env.MONTHLY_WEBHOOK_URL;
  if (!duplicate && hookUrl && typeof fetch === "function") {
    try {
      const res = await fetch(hookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "monthly_cycle", cycleKey: today, monthKey, day: p.d, days, source: o.source || "cron" }) });
      webhook = res && res.ok ? "sent" : ("http_" + (res ? res.status : 0));
    } catch (e) { webhook = "error"; }
  }
  return { ok: true, ran: true, duplicate, cycleKey: today, monthKey, day: p.d, webhook, persisted: persisted || !!(env && env.KC_KV) };
}

/* ---------- Order intake webhook ---------- */
const ORDER_CHANNELS = ["website", "instagram", "whatsapp", "facebook"];
const ORDER_KV_PREFIX = "kc:ordq:";
const ORDER_MEM_QUEUE = [];

function orderChannel(raw, fallback) {
  const a = toText(raw, 30).toLowerCase();
  if (ORDER_CHANNELS.includes(a)) return a;
  const b = toText(fallback, 30).toLowerCase();
  return ORDER_CHANNELS.includes(b) ? b : "website";
}
function sanitizeWebhookOrder(raw, fallbackChannel, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const cust = raw.customer || {}, addr = raw.address || {};
  const id = toText(raw.id || raw.orderId || raw.eventId, 80) || ("wh_" + nowMs + "_" + Math.floor(Math.random() * 1e9).toString(36));
  let qty = Math.min(99, Math.max(1, Math.floor(toNumber(raw.qty, 1))));
  let unitPrice = Math.max(0, Math.round(toNumber(raw.unitPrice ?? raw.price ?? raw.rate, 0) * 100) / 100);
  let total = Math.max(0, Math.round(toNumber(raw.total, unitPrice * qty) * 100) / 100);
  let prepaidAmount = Math.min(total, Math.max(0, toNumber(raw.prepaidAmount, 0)));
  const channel = orderChannel(raw.channel || raw.source, fallbackChannel);
  return {
    id, orderId: id, code: toText(raw.code, 20),
    name: toText(raw.name || raw.customerName || cust.name, 60),
    phone: toText(raw.phone || raw.customerPhone || cust.phone, 20),
    productId: toText(raw.productId, 80),
    productName: toText(raw.productName || raw.product || raw.item || raw.productTitle, 80),
    brand: toText(raw.brand, 60), sku: toText(raw.sku, 40),
    color: toText(raw.color, 30), size: toText(raw.size, 30),
    qty, unitPrice, total, prepaidAmount: Math.round(prepaidAmount * 100) / 100,
    source: channel, channel, note: toText(raw.note || raw.message, 200),
    pin: toText(raw.pin || addr.pin, 12).replace(/\D/g, "").slice(0, 6),
    state: toText(raw.state || addr.state, 60), district: toText(raw.district || addr.district, 60),
    block: toText(raw.block || addr.block, 60), postOffice: toText(raw.postOffice || addr.postOffice, 80),
    village: toText(raw.village || addr.village, 80), house: toText(raw.house || addr.house, 160),
    landmark: toText(raw.landmark || addr.landmark, 120),
    createdAt: toNumber(raw.createdAt, nowMs) || nowMs, receivedAt: nowMs
  };
}
async function storeQueuedOrder(env, order) {
  const useKv = !!(env && env.KC_KV && typeof env.KC_KV.get === "function");
  if (useKv) {
    const key = ORDER_KV_PREFIX + order.id;
    if (await kvGet(env, key)) return false;
    await kvPut(env, key, JSON.stringify(order));
    return true;
  }
  if (ORDER_MEM_QUEUE.some(o => o && o.id === order.id)) return false;
  ORDER_MEM_QUEUE.push(order);
  if (ORDER_MEM_QUEUE.length > 500) ORDER_MEM_QUEUE.shift();
  return true;
}
async function handleOrdersWebhook(request, env, url) {
  const method = String(request.method || "GET").toUpperCase();
  const nowMs = Date.now();
  const useKv = !!(env && env.KC_KV && typeof env.KC_KV.get === "function");
  if (method === "GET") {
    const orders = [];
    if (useKv) {
      const keys = await kvListKeys(env, ORDER_KV_PREFIX, 1000);
      for (const k of keys) {
        const txt = await kvGet(env, k);
        if (txt) { try { orders.push(JSON.parse(txt)); } catch (e) {} }
      }
    } else orders.push(...ORDER_MEM_QUEUE);
    orders.sort((a, b) => toNumber(a.createdAt, 0) - toNumber(b.createdAt, 0));
    return jsonResponse({ ok: true, count: orders.length, orders: orders.slice(-500), persisted: useKv });
  }
  let body;
  try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: "bad_json" }, 400); }
  const rawList = (Array.isArray(body.orders) ? body.orders : (Array.isArray(body) ? body : [body])).slice(0, 200);
  const fallbackChannel = url.searchParams.get("channel") || url.searchParams.get("source") || "";
  const acceptedIds = [], duplicateIds = [];
  for (const raw of rawList) {
    const order = sanitizeWebhookOrder(raw, fallbackChannel, nowMs);
    if (!order) continue;
    if (await storeQueuedOrder(env, order)) acceptedIds.push(order.id);
    else duplicateIds.push(order.id);
  }
  return jsonResponse({ ok: true, accepted: acceptedIds.length, duplicates: duplicateIds.length, ids: acceptedIds, persisted: useKv });
}

/* ---------- Meta / Instagram Webhook Bridge ---------- */
function parseMetaLead(text) {
  const s = String(text || "").trim();
  const mob = (s.match(/(?:\+91[\s-]?)?[6-9]\d{9}/) || [])[0] || "";
  const parts = s.split(/[,\n|;]+/).map(x => x.trim()).filter(Boolean);
  const name = parts[0] ? parts[0].slice(0, 120) : "Instagram Lead";
  const itemPart = parts.find(p => /\d+\s*[x×]/i.test(p)) || "";
  const addr = parts.filter(p => p !== parts[0] && p !== itemPart && p !== mob).join(", ").slice(0, 600);
  const qty = Math.max(1, Number((itemPart.match(/(\d+)\s*[x×]/i) || [])[1] || 1));
  return { name, mobile: mob, item: itemPart || "Instagram enquiry", qty, addr };
}
async function handleMetaWebhook(request, env, url) {
  const verifyToken = (env && env.META_VERIFY_TOKEN) || "king-collection-verify";
  if (request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") || "";
    if (mode === "subscribe" && token === verifyToken) return new Response(challenge, { status: 200 });
    return new Response("Forbidden", { status: 403 });
  }
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  let body = {};
  try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: "bad_json" }, 400); }
  const entries = body.entry || [];
  const nowMs = Date.now();
  let created = 0;
  for (const entry of entries) {
    const events = [].concat(entry.messaging || [], entry.standby || []);
    for (const ev of events) {
      const text = (ev.message && ev.message.text) || "";
      if (!text) continue;
      const lead = parseMetaLead(text);
      if (!lead.mobile) continue;
      const ord = sanitizeWebhookOrder({
        id: "ORD-" + nowMs.toString(36).toUpperCase() + created,
        name: lead.name, phone: lead.mobile, productName: lead.item,
        qty: lead.qty, house: lead.addr, source: "instagram", note: text
      }, "instagram", nowMs);
      if (ord && await storeQueuedOrder(env, ord)) created++;
    }
    for (const ch of (entry.changes || [])) {
      for (const item of ((ch.value && ch.value.items) || [])) {
        const text = item.text || "";
        if (!text) continue;
        const lead = parseMetaLead(text);
        if (!lead.mobile) continue;
        const ord = sanitizeWebhookOrder({
          id: "ORD-" + nowMs.toString(36).toUpperCase() + created,
          name: lead.name, phone: lead.mobile, productName: lead.item,
          qty: lead.qty, house: lead.addr, source: "instagram", note: text
        }, "instagram", nowMs);
        if (ord && await storeQueuedOrder(env, ord)) created++;
      }
    }
  }
  return jsonResponse({ ok: true, created });
}

/* ---------- HTTP entry ---------- */
async function handleFetch(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = String(request.method || "GET").toUpperCase();

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (path === "/api/monthly/health") return jsonResponse({ ok: true, service: "king-collection-worker", days: parseDays(env && env.MONTHLY_DAYS, DEFAULT_DAYS) });
  if (path === "/api/monthly/webhook") return method === "POST" ? handleWebhook(request, env) : jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  if (path === "/api/orders/webhook") return (method === "GET" || method === "POST") ? handleOrdersWebhook(request, env, url) : jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  if (path === "/api/meta/webhook") return handleMetaWebhook(request, env, url);
  if (path === "/api/orders/track") return method === "POST" ? jsonResponse({ ok: true, service: "king-collection-worker", stored: true }) : jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  if (path === "/api/monthly/sent" && method === "GET") return handleSentList(url, env);
  if (path === "/api/monthly/due" && method === "GET") return handleDue(url, env);
  if (path === "/api/monthly/cron" || path === "/api/monthly/run") {
    const secret = env && env.CRON_SECRET;
    if (secret && (request.headers.get("x-cron-secret") || url.searchParams.get("secret") || "") !== secret) return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    const nowMs = toNumber(url.searchParams.get("now"), Date.now());
    return jsonResponse(await runCronCheck(env, nowMs, { days: url.searchParams.get("days") || null, force: url.searchParams.get("force") === "1", source: "manual" }));
  }
  if (path.startsWith("/api/")) return jsonResponse({ ok: false, error: "not_found" }, 404);
  if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") return env.ASSETS.fetch(request);
  return jsonResponse({ ok: false, error: "not_found" }, 404);
}

export default {
  async fetch(request, env) {
    try { return await handleFetch(request, env); }
    catch (err) { return jsonResponse({ ok: false, error: "internal_error", message: toText(err && err.message, 160) }, 500); }
  },
  async scheduled(event, env, ctx) {
    const nowMs = (event && event.scheduledTime > 0) ? event.scheduledTime : Date.now();
    const job = runCronCheck(env, nowMs, { source: "cron" }).catch(() => ({ ok: false }));
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job);
    return job;
  }
};