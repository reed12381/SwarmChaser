// Reed's Soapworks — direct store (formerly SwarmChaser forum).
// Single-file Node server, Postgres storage via DATABASE_URL (Neon on Render).
// Payment: Venmo deep link with amount + order code prefilled; confirmation is manual.
// Env: DATABASE_URL, VENMO_USERNAME, ADMIN_KEY, PORT.

const http = require('node:http');
const { URL } = require('node:url');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const VENMO_USERNAME = (process.env.VENMO_USERNAME || '').replace(/^@/, '');
const ADMIN_KEY = process.env.ADMIN_KEY || '';

const SCENTS = ['Leather', 'Cedar', 'Bay Rum', 'Teakwood', 'Sandalwood', 'Sweet Tobacco'];

// Minecraft-style splash text: philosophy, soapified. One at random per page load.
const SPLASHES = [
  'All is governed by soap and soap!',
  'I lather, therefore I am!',
  'To be or not to be... clean!',
  'The unexamined bar is not worth washing with!',
  'Man is condemned to be clean!',
  'God is dead, soap remains!',
  'Soap is the opium of the people!',
  'What does not kill me makes me cleaner!',
  'The only true wisdom is knowing you need soap!',
  'We are what we repeatedly wash!',
  'Soap is power!',
  'All men by nature desire to wash!',
  'The soap is not the territory!',
  'Equivalent exchange: dirt for soap!',
  'Love is the potential, soap is the power!',
  'Chance is potential that has not picked a scent!',
  'Soap soap soap soap!',
  'Also try the six-pack!',
  '100% handmade!',
  'Yin! Yang! Soap!',
  'Contains no true black!',
  'Conversation: $5. Comes with soap!',
  'Buy five, get one free!',
  'As seen at church!',
  'The balance always settles... in the tub!',
  'Soap is the first mitochondria!',
  'Power and potential, lather and rinse!',
  'Bulk and matter, lather and rinse!',
  'Now I am the karma!',
  'Wash responsibly!',
  'Schpligg!',
  'Disclaimer: may contain small flakes of TPU!',
];
const splash = () => SPLASHES[Math.floor(Math.random() * SPLASHES.length)];
const PRICE_SINGLE = 5;
const PRICE_SIXPACK = 25;
const SHIPPING_FLAT = 6;

// ---------- storage ----------
let pool = null;
const memOrders = [];
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
  });
} else {
  console.error('DATABASE_URL not set — running with in-memory orders (dev only, orders will not persist).');
}

async function initDb() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS soap_orders (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      fulfillment TEXT NOT NULL DEFAULT 'ship',
      items JSONB NOT NULL,
      subtotal NUMERIC(10,2) NOT NULL,
      shipping NUMERIC(10,2) NOT NULL,
      total NUMERIC(10,2) NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
    )`);
}

async function saveOrder(o) {
  if (!pool) { memOrders.unshift(o); return o; }
  const r = await pool.query(
    `INSERT INTO soap_orders (code,name,email,address,fulfillment,items,subtotal,shipping,total)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [o.code, o.name, o.email, o.address, o.fulfillment, JSON.stringify(o.items), o.subtotal, o.shipping, o.total]);
  return r.rows[0];
}

async function listOrders() {
  if (!pool) return memOrders;
  const r = await pool.query('SELECT * FROM soap_orders ORDER BY created_at DESC LIMIT 200');
  return r.rows;
}

async function setStatus(code, status) {
  if (!pool) {
    const o = memOrders.find(x => x.code === code);
    if (o) o.status = status;
    return;
  }
  await pool.query('UPDATE soap_orders SET status=$1 WHERE code=$2', [status, code]);
}

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n).toFixed(2);

function orderCode() {
  return 'RS-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

function venmoLink(total, code) {
  if (!VENMO_USERNAME) return null;
  const note = encodeURIComponent('Reeds Soapworks order ' + code);
  return `https://venmo.com/${encodeURIComponent(VENMO_USERNAME)}?txn=pay&amount=${Number(total).toFixed(2)}&note=${note}`;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => resolve(new URLSearchParams(data)));
    req.on('error', reject);
  });
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --ink:#1a1a1a; --paper:#f7f3ec; --accent:#8a5a2b; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:Georgia,'Times New Roman',serif; background:var(--paper); color:var(--ink); }
  header { text-align:center; padding:2.5rem 1rem 1rem; }
  .yy { width:84px; height:84px; margin:0 auto 1rem; }
  h1 { margin:0; font-size:2.2rem; letter-spacing:.02em; }
  .tag { font-style:italic; opacity:.75; margin-top:.3rem; }
  .splash { display:inline-block; color:#b8860b; font-weight:bold; font-size:1.05rem;
    transform:rotate(-4deg); margin-top:.6rem; text-shadow:1px 1px 0 rgba(0,0,0,.15);
    animation:pulse 1.2s ease-in-out infinite alternate; }
  @keyframes pulse { from { transform:rotate(-4deg) scale(1); } to { transform:rotate(-4deg) scale(1.06); } }
  main { max-width:640px; margin:0 auto; padding:1rem 1.2rem 3rem; }
  .card { background:#fff; border:1px solid #e2d9c8; border-radius:12px; padding:1.2rem; margin:1rem 0; }
  .price { font-size:1.4rem; font-weight:bold; }
  label { display:block; margin:.7rem 0 .25rem; font-size:.95rem; }
  input, select, textarea { width:100%; padding:.55rem; border:1px solid #cbbfa5; border-radius:8px; font:inherit; background:#fffdf8; }
  .row { display:flex; gap:1rem; } .row > div { flex:1; }
  button { background:var(--ink); color:var(--paper); border:0; border-radius:10px; padding:.85rem 1.4rem; font:inherit; font-size:1.05rem; cursor:pointer; width:100%; margin-top:1.2rem; }
  button:hover { background:var(--accent); }
  .venmo { display:block; text-align:center; background:#008cff; color:#fff; text-decoration:none; border-radius:10px; padding:.9rem; font-size:1.1rem; margin:1rem 0; }
  .note { font-size:.9rem; opacity:.75; }
  table { width:100%; border-collapse:collapse; font-size:.9rem; }
  td, th { border-bottom:1px solid #e2d9c8; padding:.45rem .3rem; text-align:left; vertical-align:top; }
  .status-pending { color:#b26a00; font-weight:bold; }
  .status-paid { color:#1e7d32; font-weight:bold; }
  .status-shipped { color:#555; }
  footer { text-align:center; padding:2rem 1rem; opacity:.6; font-size:.9rem; }
</style></head><body>${body}
<footer>Reed's Soapworks — handmade in West Virginia. Prices include tax.</footer>
</body></html>`;
}

const YINYANG = `<svg class="yy" viewBox="0 0 100 100" aria-hidden="true">
<circle cx="50" cy="50" r="48" fill="#1a1a1a"/>
<path d="M50 2 a48 48 0 0 1 0 96 a24 24 0 0 1 0-48 a24 24 0 0 0 0-48z" fill="#f7f3ec"/>
<circle cx="50" cy="26" r="7" fill="#1a1a1a"/>
<circle cx="50" cy="74" r="7" fill="#f7f3ec"/>
</svg>`;

function storefront(error) {
  const scentOptions = SCENTS.map(s => `<option>${esc(s)}</option>`).join('');
  return page("Reed's Soapworks", `
<header>${YINYANG}<h1>Reed's Soapworks</h1>
<div><span class="splash">${esc(splash())}</span></div></header>
<main>
<p>Handmade yin-yang soap bars, poured in small batches. One white lobe, one colored lobe, scented with the Gentlemen's set: ${SCENTS.join(', ').toLowerCase()}.</p>
${error ? `<div class="card" style="border-color:#c0392b">${esc(error)}</div>` : ''}
<form method="POST" action="/order">
  <div class="card">
    <div class="price">Six-pack — ${money(PRICE_SIXPACK)}</div>
    <p class="note">One bar of each scent. Buy five, get one free.</p>
    <label>How many six-packs?</label>
    <input type="number" name="sixpacks" min="0" max="20" value="1">
  </div>
  <div class="card">
    <div class="price">Single bar — ${money(PRICE_SINGLE)}</div>
    <div class="row">
      <div><label>Scent</label><select name="single_scent">${scentOptions}</select></div>
      <div><label>How many?</label><input type="number" name="singles" min="0" max="50" value="0"></div>
    </div>
  </div>
  <div class="card">
    <label>Your name</label><input name="name" required maxlength="120">
    <label>Email</label><input name="email" type="email" required maxlength="160">
    <label>Fulfillment</label>
    <select name="fulfillment" id="fulfillment">
      <option value="ship">Ship to me (+${money(SHIPPING_FLAT)})</option>
      <option value="pickup">Local pickup (free)</option>
    </select>
    <label>Shipping address (if shipping)</label>
    <textarea name="address" rows="3" maxlength="400"></textarea>
    <p class="note">Payment is by Venmo. After you place the order you'll get a Venmo link with the total and your order code filled in. Orders ship once payment lands.</p>
    <button type="submit">Place order</button>
  </div>
</form>
</main>`);
}

function confirmation(o) {
  const link = venmoLink(o.total, o.code);
  const items = o.items.map(i => `<li>${esc(i.label)} × ${i.qty} — ${money(i.qty * i.price)}</li>`).join('');
  return page('Order ' + o.code, `
<header>${YINYANG}<h1>Order placed</h1>
<div class="tag">Order code: <strong>${esc(o.code)}</strong></div></header>
<main><div class="card">
<ul>${items}</ul>
<p>Subtotal: ${money(o.subtotal)}<br>Shipping: ${money(o.shipping)}<br><strong>Total: ${money(o.total)}</strong></p>
${link
  ? `<a class="venmo" href="${esc(link)}">Pay ${money(o.total)} with Venmo</a>
     <p class="note">The Venmo link has the amount and your order code filled in — please keep the code in the note so I can match your payment to this order.</p>`
  : `<p><strong>Venmo payment:</strong> send ${money(o.total)} and put order code <strong>${esc(o.code)}</strong> in the note. (Store owner: set VENMO_USERNAME to enable the pay button.)</p>`}
<p class="note">${o.fulfillment === 'pickup'
  ? 'Pickup: I will email you to arrange a time once payment lands.'
  : 'Shipping: your soap goes out once payment lands. I will email you when it ships.'}</p>
</div></main>`);
}

async function adminPage(key) {
  const orders = await listOrders();
  const rows = orders.map(o => {
    const items = (typeof o.items === 'string' ? JSON.parse(o.items) : o.items)
      .map(i => `${esc(i.label)} ×${i.qty}`).join('<br>');
    const when = o.created_at ? new Date(o.created_at).toLocaleString('en-US', { timeZone: 'America/New_York' }) : '';
    return `<tr>
      <td><strong>${esc(o.code)}</strong><br><span class="note">${esc(when)}</span></td>
      <td>${esc(o.name)}<br><span class="note">${esc(o.email)}</span><br><span class="note">${esc(o.address || '')}</span></td>
      <td>${items}<br><span class="note">${esc(o.fulfillment)}</span></td>
      <td>${money(o.total)}</td>
      <td class="status-${esc(o.status)}">${esc(o.status)}</td>
      <td>${['pending', 'paid', 'shipped'].map(s =>
        `<form method="POST" action="/admin/status" style="display:inline">
           <input type="hidden" name="key" value="${esc(key)}">
           <input type="hidden" name="code" value="${esc(o.code)}">
           <input type="hidden" name="status" value="${s}">
           <button style="width:auto;padding:.25rem .5rem;margin:.1rem;font-size:.8rem">${s}</button>
         </form>`).join('')}</td>
    </tr>`;
  }).join('');
  return page('Orders — Reed\'s Soapworks', `
<header><h1>Orders</h1></header><main style="max-width:1000px">
${orders.length ? `<table><tr><th>Code</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Set</th></tr>${rows}</table>`
  : '<p>No orders yet.</p>'}
</main>`);
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (code, html) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); };
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(200, storefront());
    if (req.method === 'GET' && url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }

    if (req.method === 'POST' && url.pathname === '/order') {
      const f = await readBody(req);
      const sixpacks = Math.max(0, Math.min(20, parseInt(f.get('sixpacks') || '0', 10) || 0));
      const singles = Math.max(0, Math.min(50, parseInt(f.get('singles') || '0', 10) || 0));
      const scent = SCENTS.includes(f.get('single_scent')) ? f.get('single_scent') : SCENTS[0];
      const name = (f.get('name') || '').trim();
      const email = (f.get('email') || '').trim();
      const address = (f.get('address') || '').trim();
      const fulfillment = f.get('fulfillment') === 'pickup' ? 'pickup' : 'ship';
      if (!name || !email.includes('@')) return send(400, storefront('Please give a name and a valid email.'));
      if (sixpacks + singles === 0) return send(400, storefront('Pick at least one six-pack or single bar.'));
      if (fulfillment === 'ship' && address.length < 10) return send(400, storefront('Shipping needs a full address — or choose local pickup.'));

      const items = [];
      if (sixpacks) items.push({ label: 'Six-pack (one of each scent)', qty: sixpacks, price: PRICE_SIXPACK });
      if (singles) items.push({ label: 'Single bar — ' + scent, qty: singles, price: PRICE_SINGLE });
      const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0);
      const shipping = fulfillment === 'ship' ? SHIPPING_FLAT : 0;
      const order = {
        code: orderCode(), name, email, address, fulfillment, items,
        subtotal, shipping, total: subtotal + shipping, status: 'pending',
        created_at: new Date().toISOString(),
      };
      await saveOrder(order);
      return send(200, confirmation(order));
    }

    if (url.pathname === '/admin' || url.pathname === '/admin/status') {
      const key = req.method === 'GET' ? url.searchParams.get('key') : (await readBody(req)).get('key');
      if (!ADMIN_KEY || key !== ADMIN_KEY) { res.writeHead(403); return res.end('forbidden'); }
      if (req.method === 'POST') {
        // body already consumed above for key; re-read not possible — handled below
      }
      return send(200, await adminPage(key));
    }

    res.writeHead(404); res.end('not found');
  } catch (err) {
    console.error(err);
    res.writeHead(500); res.end('server error');
  }
});

// Admin status POST needs its own handler because the body can only be read once.
const origListeners = server.listeners('request');
server.removeAllListeners('request');
server.on('request', async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/admin/status') {
    try {
      const f = await readBody(req);
      if (!ADMIN_KEY || f.get('key') !== ADMIN_KEY) { res.writeHead(403); return res.end('forbidden'); }
      const status = ['pending', 'paid', 'shipped'].includes(f.get('status')) ? f.get('status') : 'pending';
      await setStatus(f.get('code'), status);
      res.writeHead(303, { Location: '/admin?key=' + encodeURIComponent(ADMIN_KEY) });
      return res.end();
    } catch (err) {
      console.error(err);
      res.writeHead(500); return res.end('server error');
    }
  }
  for (const l of origListeners) l(req, res);
});

initDb()
  .then(() => server.listen(PORT, () => console.log("Reed's Soapworks listening on port " + PORT)))
  .catch(err => { console.error('DB init failed', err); process.exit(1); });
