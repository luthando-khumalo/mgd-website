'use strict';
/**
 * Online quotes and the Strivora connection.
 * Strivora is replaced by a small mock server that speaks the same /api/v1 contract.
 */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mgd-quotes-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TMP;
process.env.DB_FILE = 'test.sqlite';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-for-tests-1234';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { createApp } = require('../src/app');
const db = require('../src/db');
const mailer = require('../src/lib/mailer');

const app = createApp();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const KEY = 'stv_test_key_for_mdg';

/* ---------------- Mock Strivora ---------------- */

const mock = { evaluations: new Map(), requests: [], created: 0 };

function snapshot(ev) {
  const bids = [...ev.bids.values()];
  const priced = bids.map((b) => ({ ...b, price: b.price })).sort((a, b) => a.price - b.price);
  const low = priced.length ? priced[0].price : 0;
  const ranking = priced.map((b, i) => {
    const pricePoints = Math.round(80 * (1 - (b.price - low) / low) * 100) / 100;
    return {
      bid_id: b.id, external_ref: b.external_ref, bidder_name: b.bidder_name, price: b.price, eligible: true, excluded_reason: null,
      price_points: pricePoints, goal_points: 10, total_points: pricePoints + 10, rank: i + 1, flags: [],
    };
  });
  return {
    id: ev.id, reference: ev.reference, title: ev.title, system: '80/20', status: ev.status,
    status_text: ev.status, final: ev.status === 'signed_off', url: `http://strivora.test/evaluations/${ev.id}`,
    signed_off: ev.status === 'signed_off' ? { by: 'Thandi Mokoena', at: '2026-11-30T13:00:00Z', note: '' } : null,
    bids: bids.map((b) => ({ id: b.id, external_ref: b.external_ref, read_status: 'read', bidder_name: b.bidder_name, price: b.price, confirmed: false })),
    results: { provisional: ev.status !== 'signed_off', max_price_points: 80, max_goal_points: 20, lowest_acceptable_price: low, ranking, tender_flags: [] },
    counts: { bids: bids.length, read: bids.length, confirmed: ev.status === 'signed_off' ? bids.length : 0, failed: 0 },
  };
}

const field = (body, name) => {
  const m = body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`));
  return m ? m[1] : '';
};

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    mock.requests.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const send = (status, data, headers = { 'Content-Type': 'application/json' }) => {
      res.writeHead(status, headers);
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: 'Unknown connection key.' });
    const parts = req.url.split('?')[0].split('/').filter(Boolean); // api, v1, evaluations, :id, ...
    if (req.method === 'POST' && parts.length === 3) {
      const input = JSON.parse(body.toString('utf8'));
      const existing = [...mock.evaluations.values()].find((e) => e.external_ref === input.external_ref);
      if (existing) return send(200, snapshot(existing));
      mock.created += 1;
      const ev = { id: `ev-${mock.created}`, external_ref: input.external_ref, reference: input.reference, title: input.title, status: 'draft', bids: new Map() };
      mock.evaluations.set(ev.id, ev);
      return send(201, snapshot(ev));
    }
    const ev = mock.evaluations.get(parts[3]);
    if (!ev) return send(404, { error: 'Evaluation not found.' });
    if (req.method === 'GET' && parts.length === 4) return send(200, snapshot(ev));
    if (req.method === 'POST' && parts[4] === 'bids') {
      const text = body.toString('latin1');
      assert.ok(text.includes('%PDF-'), 'the quote PDF should be sent');
      const ref = field(text, 'external_ref');
      const quote = db.get().prepare('SELECT price FROM quotes WHERE reference = ?').get(ref);
      const bid = { id: `bid-${ref}`, external_ref: ref, bidder_name: field(text, 'bidder_name'), price: quote.price };
      ev.bids.set(ref, bid);
      return send(202, { id: bid.id, external_ref: ref, read_status: 'reading' });
    }
    if (req.method === 'GET' && parts[4] === 'report') {
      return send(200, Buffer.from('PK fake docx'), {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="Evaluation_Report_${ev.reference}.docx"`,
      });
    }
    return send(404, { error: 'Not found.' });
  });
});

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  config.strivora.url = `http://127.0.0.1:${server.address().port}`;
  config.strivora.apiKey = KEY;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

/* ---------------- Fixtures ---------------- */

const ADMIN = { email: 'buyer@makhuluseni.co.za', password: 'correct horse battery staple' };
db.get().prepare('INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)').run(ADMIN.email, 'Buyer', bcrypt.hashSync(ADMIN.password, 4));

const FUTURE = '2099-06-30T11:00';
const PAST = '2020-06-30T11:00';
function addOpportunity(reference, closesAt, extra = {}) {
  const info = db.get().prepare(`INSERT INTO opportunities (reference, title, summary, closes_at, accepts_online, estimate)
    VALUES (@reference, @title, @summary, @closes_at, @accepts_online, @estimate)`).run({
    reference, title: 'Precast kerbs and channels', summary: 'Supply and deliver precast kerbs to site.', closes_at: closesAt,
    accepts_online: 1, estimate: 250000, ...extra,
  });
  return Number(info.lastInsertRowid);
}
const closeNow = (id) => db.get().prepare('UPDATE opportunities SET closes_at = ? WHERE id = ?').run(PAST, id);
const opp = (id) => db.get().prepare('SELECT * FROM opportunities WHERE id = ?').get(id);

const csrfFrom = (html) => {
  const m = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(m, 'form should contain a CSRF token');
  return m[1];
};

const supplier = (n, price) => ({
  company_name: `Supplier ${n} (Pty) Ltd`, registration_number: `2019/10000${n}/07`, csd_number: `maaa000000${n}`,
  contact_name: `Contact ${n}`, email: `quotes${n}@supplier.example`, phone: '073 000 1111', price, consent: 'yes',
});

/* Quotes come from approved suppliers signed in to the supplier portal */
const SUPPLIER_PASSWORD = 'supplier password 123';
const supplierHash = bcrypt.hashSync(SUPPLIER_PASSWORD, 4);
function ensureSupplier(f, status = 'approved') {
  const d = db.get();
  let row = d.prepare('SELECT * FROM suppliers WHERE registration_number = ?').get(f.registration_number);
  if (!row) {
    const info = d.prepare(`INSERT INTO suppliers (reference, company_name, registration_number, csd_number, contact_name, email, phone, status, password_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(db.nextReference('S'), f.company_name, f.registration_number, f.csd_number.toUpperCase(), f.contact_name, f.email, f.phone, status, supplierHash);
    row = d.prepare('SELECT * FROM suppliers WHERE id = ?').get(info.lastInsertRowid);
  }
  return row;
}

async function supplierAgent(f, status) {
  ensureSupplier(f, status);
  const agent = request.agent(app);
  const page = await agent.get('/portal/supplier/login');
  const res = await agent.post('/portal/supplier/login').type('form').send({ _csrf: csrfFrom(page.text), email: f.email, password: SUPPLIER_PASSWORD });
  assert.equal(res.status, 303, 'supplier signs in');
  return agent;
}

async function submitQuote(ref, fields, file = [PDF, 'quote.pdf'], { status = 'approved' } = {}) {
  const agent = await supplierAgent(fields, status);
  // A supplier may have opened the form before closing; any form in the session carries the token.
  const page = await agent.get(`/opportunities/${ref}/quote`);
  const token = csrfFrom(page.status === 200 && /name="_csrf"/.test(page.text) ? page.text : (await agent.get('/contact')).text);
  let req = agent.post(`/opportunities/${ref}/quote`).field('_csrf', token);
  for (const k of ['price', 'notes', 'consent']) if (fields[k] !== undefined) req = req.field(k, fields[k]);
  if (file) req = req.attach('document', file[0], file[1]);
  const res = await req;
  return { agent, res, page };
}

async function signIn() {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login');
  const res = await agent.post('/admin/login').type('form').send({ _csrf: csrfFrom(page.text), email: ADMIN.email, password: ADMIN.password });
  assert.equal(res.status, 303);
  return agent;
}

async function adminPost(agent, url, form = {}) {
  const id = url.match(/opportunities\/(\d+)/)[1];
  const page = await agent.get(`/admin/opportunities/${id}/quotes`);
  return agent.post(url).type('form').send({ _csrf: csrfFrom(page.text), ...form });
}

/* ---------------- Supplier side ---------------- */

test('an open opportunity offers online quoting and accepts a quote', async () => {
  addOpportunity('MDG-RFQ-TEST-001', FUTURE);
  const detail = await request(app).get('/opportunities/MDG-RFQ-TEST-001');
  assert.equal(detail.status, 200);
  assert.match(detail.text, /href="\/opportunities\/MDG-RFQ-TEST-001\/quote"/);

  const before = mailer.outbox.length;
  const { agent, res } = await submitQuote('MDG-RFQ-TEST-001', supplier(1, 'R 214 650.00'));
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/opportunities/MDG-RFQ-TEST-001/quote/thanks');
  const q = db.get().prepare("SELECT * FROM quotes WHERE email = 'quotes1@supplier.example'").get();
  assert.equal(q.price, 214650);
  assert.equal(q.csd_number, 'MAAA0000001');
  assert.ok(fs.existsSync(path.join(TMP, 'uploads', 'private', q.stored_name)));
  assert.ok(q.supplier_id, 'the quote is linked to the supplier account');
  const thanks = await agent.get('/opportunities/MDG-RFQ-TEST-001/quote/thanks');
  assert.match(thanks.text, /MDG-B-\d{4}-\d{4}/);
  const again = await agent.get('/opportunities/MDG-RFQ-TEST-001/quote');
  assert.match(again.text, /You've already quoted/);

  // MDG is told a quote arrived, but not the price: quotes are sealed
  const note = mailer.outbox.slice(before).find((m) => /Quote received for MDG-RFQ-TEST-001/.test(m.subject));
  assert.ok(note, 'MDG should be notified');
  assert.doesNotMatch(note.text, /214/);
});

test('quote validation: price and PDF only', async () => {
  const { res } = await submitQuote('MDG-RFQ-TEST-001', supplier(2, 'about two hundred'), [Buffer.from('GIF89a'), 'quote.pdf']);
  assert.equal(res.status, 422);
  assert.match(res.text, /Enter the total price in rand/);
  assert.match(res.text, /Quote document/);
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM quotes WHERE email = 'quotes2@supplier.example'").get().n, 0);
});

test('a second quote from the same company replaces the first', async () => {
  await submitQuote('MDG-RFQ-TEST-001', supplier(1, '209 000'));
  const rows = db.get().prepare("SELECT status, price FROM quotes WHERE registration_number = '2019/100001/07' ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.status), ['superseded', 'received']);
  assert.equal(rows[1].price, 209000);
});

test('late quotes are refused once the opportunity closes', async () => {
  addOpportunity('MDG-RFQ-TEST-002', PAST);
  const page = await request(app).get('/opportunities/MDG-RFQ-TEST-002/quote');
  assert.equal(page.status, 302);
  const { res } = await submitQuote('MDG-RFQ-TEST-002', supplier(3, '100 000'));
  assert.equal(res.status, 410);
  assert.match(res.text, /Late quotes can(&#39;|')t be accepted/);
});

test('opportunities that do not accept online quotes have no quote form', async () => {
  addOpportunity('MDG-RFQ-TEST-003', FUTURE, { accepts_online: 0 });
  const detail = await request(app).get('/opportunities/MDG-RFQ-TEST-003');
  assert.doesNotMatch(detail.text, /\/quote"/);
  const { res } = await submitQuote('MDG-RFQ-TEST-003', supplier(4, '100 000'));
  assert.equal(res.status, 410);
});

test('only approved suppliers can quote', async () => {
  const anon = await request(app).get('/opportunities/MDG-RFQ-TEST-001/quote');
  assert.equal(anon.status, 200);
  assert.match(anon.text, /Sign in to quote/);
  assert.doesNotMatch(anon.text, /name="document"/);
  const page = await request.agent(app).get('/contact');
  const posted = await request(app).post('/opportunities/MDG-RFQ-TEST-001/quote').set('Cookie', page.headers['set-cookie'])
    .field('_csrf', csrfFrom(page.text)).field('price', '100').field('consent', 'yes').attach('document', PDF, 'quote.pdf');
  assert.equal(posted.status, 401);

  const pending = { ...supplier(8, '100 000') };
  const { res, page: form } = await submitQuote('MDG-RFQ-TEST-001', pending, undefined, { status: 'received' });
  assert.match(form.text, /You can quote once you(&#39;|')re approved/);
  assert.equal(res.status, 403);
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM quotes WHERE email = 'quotes8@supplier.example'").get().n, 0);
});

/* ---------------- MDG side ---------------- */

test('quotes are sealed in the admin until the closing time', async () => {
  const agent = await signIn();
  const id = db.get().prepare("SELECT id FROM opportunities WHERE reference = 'MDG-RFQ-TEST-001'").get().id;
  const page = await agent.get(`/admin/opportunities/${id}/quotes`);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /209 000|214 650/, 'prices stay hidden');
  const quote = db.get().prepare("SELECT id FROM quotes WHERE opportunity_id = ? AND status = 'received'").get(id);
  const doc = await agent.get(`/admin/quotes/${quote.id}/document`);
  assert.equal(doc.status, 403);
  const send = await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
  assert.equal(send.status, 303);
  assert.equal(mock.requests.length, 0, 'nothing goes to Strivora before closing');
  assert.equal((await request(app).get(`/admin/quotes/${quote.id}/document`)).status, 302, 'documents need sign-in');
});

test('after closing, quotes go to Strivora and the ranking comes back', async () => {
  const id = db.get().prepare("SELECT id FROM opportunities WHERE reference = 'MDG-RFQ-TEST-001'").get().id;
  await submitQuote('MDG-RFQ-TEST-001', supplier(5, '198 300'));
  await submitQuote('MDG-RFQ-TEST-001', supplier(6, '236 900'));
  closeNow(id);
  const agent = await signIn();

  const doc = await agent.get(`/admin/quotes/${db.get().prepare('SELECT id FROM quotes WHERE opportunity_id = ? LIMIT 1').get(id).id}/document`);
  assert.equal(doc.status, 200, 'documents open after closing');

  const sent = await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
  assert.equal(sent.status, 303);
  assert.ok(mock.requests.every((r) => r.auth === `Bearer ${KEY}`), 'every call carries the connection key');
  const evalId = opp(id).strivora_evaluation_id;
  assert.ok(evalId);
  assert.equal(mock.evaluations.get(evalId).bids.size, 3, 'only current quotes are sent, superseded ones are not');
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM quotes WHERE opportunity_id = ? AND strivora_bid_id != ''").get(id).n, 3);

  // Sending again creates no duplicates
  await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
  assert.equal(mock.evaluations.size, 1);
  assert.equal(mock.evaluations.get(evalId).bids.size, 3);

  const page = await agent.get(`/admin/opportunities/${id}/quotes`);
  assert.match(page.text, /R 198 300\.00/);
  assert.match(page.text, /Provisional/);
  assert.ok(page.text.indexOf('Supplier 5') < page.text.indexOf('Supplier 6'), 'lowest price ranks first here');
  assert.doesNotMatch(page.text, /entered .* on the website/, 'matching prices raise nothing');

  // Strivora reads a different total from the document than the supplier typed
  const ev = mock.evaluations.get(evalId);
  ev.bids.values().next().value.price = 219000;
  const changed = await agent.get(`/admin/opportunities/${id}/quotes`);
  assert.match(changed.text, /entered R 209 000\.00 on the website, but the quote document shows R 219 000\.00/);
  ev.bids.values().next().value.price = 209000;
});

test('the award waits for sign-off, and a non-first award needs a reason', async () => {
  const id = db.get().prepare("SELECT id FROM opportunities WHERE reference = 'MDG-RFQ-TEST-001'").get().id;
  const agent = await signIn();
  const second = db.get().prepare("SELECT * FROM quotes WHERE opportunity_id = ? AND company_name = 'Supplier 1 (Pty) Ltd' AND status = 'received'").get(id);
  const first = db.get().prepare("SELECT * FROM quotes WHERE opportunity_id = ? AND company_name = 'Supplier 5 (Pty) Ltd'").get(id);

  let res = await adminPost(agent, `/admin/opportunities/${id}/award`, { quote_id: first.id });
  assert.equal(res.status, 303);
  assert.equal(opp(id).awarded_quote_id, null, 'no award before sign-off');

  mock.evaluations.get(opp(id).strivora_evaluation_id).status = 'signed_off';
  const page = await agent.get(`/admin/opportunities/${id}/quotes`);
  assert.match(page.text, /Thandi Mokoena/);
  assert.match(page.text, /Download evaluation report/);

  res = await adminPost(agent, `/admin/opportunities/${id}/award`, { quote_id: second.id });
  assert.equal(opp(id).awarded_quote_id, null, 'awarding the second-ranked quote without a note is refused');

  const before = mailer.outbox.length;
  res = await adminPost(agent, `/admin/opportunities/${id}/award`, { quote_id: second.id, award_note: 'Supplier 5 cannot deliver before the site deadline.', notify: '1' });
  assert.equal(res.status, 303);
  assert.equal(opp(id).awarded_quote_id, second.id);
  const outcomes = db.get().prepare("SELECT company_name, outcome FROM quotes WHERE opportunity_id = ? AND status = 'received' ORDER BY id").all(id);
  assert.deepEqual(outcomes.map((o) => o.outcome).sort(), ['awarded', 'unsuccessful', 'unsuccessful']);
  assert.equal(mailer.outbox.length - before, 3, 'every supplier hears the outcome');

  res = await adminPost(agent, `/admin/opportunities/${id}/award`, { quote_id: first.id, award_note: 'again' });
  assert.equal(opp(id).awarded_quote_id, second.id, 'an award is recorded once');

  const report = await agent.get(`/admin/opportunities/${id}/report`);
  assert.equal(report.status, 200);
  assert.match(report.headers['content-disposition'], /Evaluation_Report_MDG-RFQ-TEST-001\.docx/);
});

test('if Strivora loses the evaluation, MDG resets so the quotes can be sent again', async () => {
  const id = addOpportunity('MDG-RFQ-TEST-004', FUTURE);
  await submitQuote('MDG-RFQ-TEST-004', supplier(7, '120 000'));
  closeNow(id);
  const agent = await signIn();
  await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
  const lost = opp(id).strivora_evaluation_id;
  assert.ok(lost);
  mock.evaluations.delete(lost); // Strivora demo mode restarted

  const page = await agent.get(`/admin/opportunities/${id}/quotes`);
  assert.match(page.text, /Strivora no longer has this evaluation/);
  assert.equal(opp(id).strivora_evaluation_id, '');
  assert.equal(db.get().prepare('SELECT strivora_bid_id FROM quotes WHERE opportunity_id = ?').get(id).strivora_bid_id, '');

  await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
  assert.ok(opp(id).strivora_evaluation_id && opp(id).strivora_evaluation_id !== lost);
});

test('when Strivora is unreachable the admin says so instead of failing', async () => {
  const id = addOpportunity('MDG-RFQ-TEST-005', PAST);
  db.get().prepare(`INSERT INTO quotes (reference, opportunity_id, company_name, registration_number, contact_name, email, phone, price, stored_name, original_name, size)
    VALUES ('MDG-B-TEST-9999', ?, 'Offline Supplier', '2019/100009/07', 'Contact', 'x@supplier.example', '0730001111', 1000, 'missing.pdf', 'q.pdf', 10)`).run(id);
  const saved = config.strivora.url;
  config.strivora.url = 'http://127.0.0.1:9';
  try {
    const agent = await signIn();
    const res = await adminPost(agent, `/admin/opportunities/${id}/quotes/send`);
    assert.equal(res.status, 303);
    const page = await agent.get(`/admin/opportunities/${id}/quotes`);
    assert.match(page.text, /could not be reached/);
  } finally {
    config.strivora.url = saved;
  }
});
