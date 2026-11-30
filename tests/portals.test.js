'use strict';
/** Supplier portal (vault, reminders, bid packs, resets) and client portal (invitations, projects, photos). */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mgd-portals-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = TMP;
process.env.DB_FILE = 'test.sqlite';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-for-tests-1234';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { PDFDocument } = require('pdf-lib');
const { createApp } = require('../src/app');
const db = require('../src/db');
const mailer = require('../src/lib/mailer');
const compliance = require('../src/lib/compliance');
const reminders = require('../src/lib/reminders');
const bidPack = require('../src/lib/bid-pack');

const app = createApp();
after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PHOTO = fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'work', 'kerb-laying-480.webp'));
const PASSWORD = 'portal password 123';
const hash = bcrypt.hashSync(PASSWORD, 4);
const ADMIN = { email: 'office@makhuluseni.co.za', password: 'correct horse battery staple' };
db.get().prepare('INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)').run(ADMIN.email, 'Office', bcrypt.hashSync(ADMIN.password, 4));

const csrfFrom = (html) => {
  const m = html.match(/name="_csrf" value="([^"]+)"/);
  assert.ok(m, 'page should contain a CSRF token');
  return m[1];
};
const lastMail = (to) => [...mailer.outbox].reverse().find((m) => m.to === to);
const tokenIn = (text, portal) => text.match(new RegExp(`/portal/${portal}/set-password/([\\w-]+)`))[1];
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date(Date.now() + n * 86400000));

function addSupplier(n, status = 'approved') {
  const info = db.get().prepare(`INSERT INTO suppliers (reference, company_name, registration_number, csd_number, contact_name, email, phone, status, password_hash)
    VALUES (?, ?, ?, ?, ?, ?, '073 000 1111', ?, ?)`).run(db.nextReference('S'), `Vault Test ${n} (Pty) Ltd`, `2020/00000${n}/07`, `MAAA000000${n}`, `Contact ${n}`, `vault${n}@supplier.example`, status, hash);
  return Number(info.lastInsertRowid);
}

async function signInAs(portal, email, password = PASSWORD, next = '') {
  const agent = request.agent(app);
  const page = await agent.get(`/portal/${portal}/login`);
  const res = await agent.post(`/portal/${portal}/login`).type('form').send({ _csrf: csrfFrom(page.text), email, password, next });
  return { agent, res };
}

async function admin() {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login');
  await agent.post('/admin/login').type('form').send({ _csrf: csrfFrom(page.text), ...ADMIN });
  return agent;
}

async function adminForm(agent, pageUrl, url, form, attach) {
  const page = await agent.get(pageUrl);
  let req = agent.post(url);
  if (attach) {
    req = req.field('_csrf', csrfFrom(page.text));
    for (const [k, v] of Object.entries(form)) req = req.field(k, v);
    for (const [k, buf, name] of attach) req = req.attach(k, buf, name);
    return req;
  }
  return req.type('form').send({ _csrf: csrfFrom(page.text), ...form });
}

/* ---------------- Supplier portal ---------------- */

test('the supplier portal needs a sign-in and rejects a wrong password', async () => {
  addSupplier(1);
  const anon = await request(app).get('/portal/supplier/documents');
  assert.equal(anon.status, 302);
  assert.match(anon.headers.location, /^\/portal\/supplier\/login\?next=/);
  const wrong = await signInAs('supplier', 'vault1@supplier.example', 'not the password');
  assert.equal(wrong.res.status, 401);
  const ok = await signInAs('supplier', 'VAULT1@supplier.example');
  assert.equal(ok.res.status, 303, 'email is matched without regard to case');
  const home = await ok.agent.get('/portal/supplier');
  assert.match(home.text, /Approved supplier/);
  assert.match(home.text, /0\/3/, 'no required documents yet');
});

test('sign-in only sends people to pages inside the site', async () => {
  const evil = await signInAs('supplier', 'vault1@supplier.example', PASSWORD, '//evil.example/steal');
  assert.equal(evil.res.headers.location, '/portal/supplier');
  const quote = await signInAs('supplier', 'vault1@supplier.example', PASSWORD, '/opportunities/MDG-RFQ-1/quote');
  assert.equal(quote.res.headers.location, '/opportunities/MDG-RFQ-1/quote');
});

test('the vault stores documents with dates, keeps earlier versions and shows status', async () => {
  const id = db.get().prepare("SELECT id FROM suppliers WHERE email = 'vault1@supplier.example'").get().id;
  const { agent } = await signInAs('supplier', 'vault1@supplier.example');
  const upload = (kind, dates, file = [PDF, `${kind}.pdf`]) => adminForm(agent, '/portal/supplier/documents', '/portal/supplier/documents', { kind, ...dates }, [['file', ...file]]);

  let res = await upload('tax', { expires_on: day(-1) });
  assert.equal(res.status, 422);
  assert.match(res.text, /already expired/);
  res = await upload('csd', { issued_on: day(3) });
  assert.match(res.text, /can(&#39;|')t be in the future/);
  res = await upload('tax', { expires_on: day(20) }, [Buffer.from('MZ not a pdf'), 'tax.pdf']);
  assert.equal(res.status, 422);

  assert.equal((await upload('tax', { expires_on: day(20) })).status, 303);
  assert.equal((await upload('csd', { issued_on: day(-10) })).status, 303);
  assert.equal((await upload('registration', {})).status, 303);
  let v = compliance.vault(id);
  assert.equal(v.requiredOk, 3);
  assert.equal(v.items.find((i) => i.type.kind === 'tax').status, 'expiring');
  assert.equal(v.items.find((i) => i.type.kind === 'csd').until, compliance.addMonths(day(-10), 3));

  // Replacing a document keeps the earlier version on file
  assert.equal((await upload('tax', { expires_on: day(200) })).status, 303);
  v = compliance.vault(id);
  assert.equal(v.items.find((i) => i.type.kind === 'tax').status, 'current');
  assert.equal(db.get().prepare("SELECT COUNT(*) n FROM supplier_documents WHERE supplier_id = ? AND kind = 'tax'").get(id).n, 2);
  const page = await agent.get('/portal/supplier/documents');
  assert.match(page.text, /Earlier versions/);
});

test('suppliers can open only their own documents', async () => {
  const otherId = addSupplier(2);
  db.get().prepare("INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size) VALUES (?, 'tax', 'x.pdf', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf', 'application/pdf', 10)").run(otherId);
  const theirs = db.get().prepare('SELECT id FROM supplier_documents WHERE supplier_id = ?').get(otherId).id;
  const mine = db.get().prepare("SELECT id FROM supplier_documents WHERE supplier_id = (SELECT id FROM suppliers WHERE email = 'vault1@supplier.example') AND replaced_at IS NULL LIMIT 1").get().id;
  const { agent } = await signInAs('supplier', 'vault1@supplier.example');
  assert.equal((await agent.get(`/portal/supplier/documents/${mine}/file`)).status, 200);
  assert.equal((await agent.get(`/portal/supplier/documents/${theirs}/file`)).status, 404);
});

test('documents uploaded with the application get their dates added later', async () => {
  const id = addSupplier(3, 'received');
  db.get().prepare("INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size) VALUES (?, 'tax', 'tax.pdf', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.pdf', 'application/pdf', 10)").run(id);
  assert.equal(compliance.vault(id).items.find((i) => i.type.kind === 'tax').status, 'needs_date');
  const docId = db.get().prepare('SELECT id FROM supplier_documents WHERE supplier_id = ?').get(id).id;
  const { agent } = await signInAs('supplier', 'vault3@supplier.example');
  const res = await adminForm(agent, '/portal/supplier/documents', `/portal/supplier/documents/${docId}/dates`, { expires_on: day(90) });
  assert.equal(res.status, 303);
  assert.equal(compliance.vault(id).items.find((i) => i.type.kind === 'tax').status, 'current');
});

test('reminders go once at 30 days, again at 7 days, and when a document expires', async () => {
  const id = addSupplier(4);
  const ins = db.get().prepare("INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size, expires_on) VALUES (?, ?, 'd.pdf', ?, 'application/pdf', 10, ?)");
  ins.run(id, 'tax', 'cccccccccccccccccccccccccccccccc.pdf', day(25));
  ins.run(id, 'bbbee', 'dddddddddddddddddddddddddddddddd.pdf', day(200));
  const before = mailer.outbox.length;
  await reminders.run();
  const sent = mailer.outbox.slice(before).filter((m) => m.to === 'vault4@supplier.example');
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Tax compliance: expires on/);
  assert.doesNotMatch(sent[0].text, /B-BBEE/);

  await reminders.run();
  assert.equal(mailer.outbox.slice(before).filter((m) => m.to === 'vault4@supplier.example').length, 1, 'no duplicate on the same step');

  await reminders.run(new Date(Date.now() + 20 * 86400000));
  await reminders.run(new Date(Date.now() + 30 * 86400000));
  const all = mailer.outbox.slice(before).filter((m) => m.to === 'vault4@supplier.example');
  assert.equal(all.length, 3);
  assert.match(all[2].text, /expired on/);
});

test('the bid pack puts the quote first, then the documents on file at closing', async () => {
  const id = addSupplier(5);
  const make = async (pages) => {
    const p = await PDFDocument.create();
    for (let i = 0; i < pages; i++) p.addPage();
    return Buffer.from(await p.save());
  };
  const uploads = require('../src/lib/uploads');
  const store = async (kind, pages, createdAt) => {
    const buffer = await make(pages);
    const name = uploads.store({ buffer, ext: 'pdf' }, 'private');
    db.get().prepare(`INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size, expires_on, created_at)
      VALUES (?, ?, ?, ?, 'application/pdf', ?, ?, ?)`).run(id, kind, `${kind}.pdf`, name, buffer.length, day(100), createdAt);
  };
  await store('tax', 2, '2026-01-10 08:00:00');
  await store('csd', 1, '2026-01-11 08:00:00');
  await store('bbbee', 4, '2026-03-01 08:00:00'); // after the closing time below: left out
  const quote = await make(3);
  const pack = await bidPack.build(quote, { supplier_id: id }, { closes_at: '2026-02-01T11:00' });
  const merged = await PDFDocument.load(pack.buffer);
  assert.equal(merged.getPageCount(), 3 + 1 + 2 + 1, 'quote, divider, tax and CSD');
  assert.deepEqual(pack.included.sort(), ['CSD registration report', 'Tax compliance status (SARS PIN letter)']);

  const none = await bidPack.build(quote, { supplier_id: null }, { closes_at: '2026-02-01T11:00' });
  assert.equal(none.buffer, quote, 'quotes without an account go as they are');
});

test('password reset: same answer for unknown emails, and links work once', async () => {
  const page = await request.agent(app).get('/portal/supplier/forgot');
  const agent = request.agent(app);
  const p = await agent.get('/portal/supplier/forgot');
  const unknown = await agent.post('/portal/supplier/forgot').type('form').send({ _csrf: csrfFrom(p.text), email: 'nobody@nowhere.example' });
  assert.match(unknown.text, /If <strong>nobody@nowhere.example<\/strong> has an account/);
  assert.ok(page.status === 200);

  const before = mailer.outbox.length;
  await agent.post('/portal/supplier/forgot').type('form').send({ _csrf: csrfFrom(p.text), email: 'vault5@supplier.example' });
  const mail = mailer.outbox.slice(before).find((m) => m.to === 'vault5@supplier.example');
  assert.ok(mail, 'reset email sent');
  const token = tokenIn(mail.text, 'supplier');
  const form = await agent.get(`/portal/supplier/set-password/${token}`);
  assert.equal(form.status, 200);
  const weak = await agent.post(`/portal/supplier/set-password/${token}`).type('form').send({ _csrf: csrfFrom(form.text), password: 'short', confirm: 'short' });
  assert.equal(weak.status, 422);
  const done = await agent.post(`/portal/supplier/set-password/${token}`).type('form').send({ _csrf: csrfFrom(form.text), password: 'a brand new password', confirm: 'a brand new password' });
  assert.equal(done.status, 303);
  assert.equal((await signInAs('supplier', 'vault5@supplier.example', 'a brand new password')).res.status, 303);
  assert.equal((await agent.get(`/portal/supplier/set-password/${token}`)).status, 410, 'the link works only once');
});

test('approving a supplier with an account emails them', async () => {
  const id = addSupplier(6, 'under_review');
  const agent = await admin();
  const before = mailer.outbox.length;
  const res = await adminForm(agent, `/admin/suppliers/${id}`, `/admin/suppliers/${id}`, { status: 'approved', admin_notes: 'Documents checked.' });
  assert.equal(res.status, 303);
  const s = db.get().prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  assert.equal(s.status, 'approved');
  assert.ok(s.approved_at);
  const mail = mailer.outbox.slice(before).find((m) => m.to === 'vault6@supplier.example');
  assert.match(mail.subject, /approved/);
  const page = await agent.get(`/admin/suppliers/${id}`);
  assert.match(page.text, /Compliance documents/);
});

/* ---------------- Client portal ---------------- */

test('an admin invites a client user, who sets a password and sees only their projects', async () => {
  const agent = await admin();
  let res = await adminForm(agent, '/admin/clients', '/admin/clients', { name: 'Acme Municipality' });
  assert.equal(res.status, 303);
  const clientId = Number(res.headers.location.split('/').pop());
  const other = db.get().prepare("INSERT INTO clients (name) VALUES ('Another Developer')").run().lastInsertRowid;
  const otherProject = db.get().prepare("INSERT INTO client_projects (client_id, name) VALUES (?, 'Not yours')").run(other).lastInsertRowid;

  res = await adminForm(agent, `/admin/clients/${clientId}`, `/admin/clients/${clientId}/projects`, {
    name: 'Ward 7 access road', reference: 'A-001', location: 'Kloof', summary: '', stage: '2', progress: '40', health: 'on_track', starts_on: day(-30), ends_on: day(60), site_contact: '',
  });
  assert.equal(res.status, 303);
  const projectId = Number(res.headers.location.split('/').pop());

  const before = mailer.outbox.length;
  res = await adminForm(agent, `/admin/clients/${clientId}`, `/admin/clients/${clientId}/users`, { name: 'Thandeka Mthembu', email: 'thandeka@acme.example' });
  assert.equal(res.status, 303);
  const dup = await adminForm(agent, `/admin/clients/${clientId}`, `/admin/clients/${clientId}/users`, { name: 'Again', email: 'THANDEKA@acme.example' });
  assert.equal(dup.status, 422);
  const invite = mailer.outbox.slice(before).find((m) => m.to === 'thandeka@acme.example');
  const token = tokenIn(invite.text, 'client');

  // Not active until the invitation is accepted
  assert.equal((await signInAs('client', 'thandeka@acme.example', '')).res.status, 401);

  const client = request.agent(app);
  const form = await client.get(`/portal/client/set-password/${token}`);
  assert.match(form.text, /Welcome, Thandeka Mthembu/);
  res = await client.post(`/portal/client/set-password/${token}`).type('form').send({ _csrf: csrfFrom(form.text), password: 'client password 1', confirm: 'client password 1' });
  assert.equal(res.status, 303);
  const home = await client.get('/portal/client');
  assert.match(home.text, /Ward 7 access road/);
  assert.match(home.text, /40% complete/);
  assert.doesNotMatch(home.text, /Not yours/);
  assert.equal((await client.get(`/portal/client/projects/${projectId}`)).status, 200);
  assert.equal((await client.get(`/portal/client/projects/${otherProject}`)).status, 404, 'another client\'s project is invisible');
});

test('posting an update moves the project on, adds private photos and emails the client', async () => {
  const clientId = db.get().prepare("SELECT id FROM clients WHERE name = 'Acme Municipality'").get().id;
  const projectId = db.get().prepare('SELECT id FROM client_projects WHERE client_id = ?').get(clientId).id;
  const agent = await admin();
  const url = `/admin/clients/${clientId}/projects/${projectId}`;

  let res = await adminForm(agent, url, `${url}/updates`, { title: 'Bad photo', body: '', stage: '2', progress: '45', notify: '1' }, [['photos', Buffer.from('%PDF-1.4 not an image'), 'photo.jpg']]);
  assert.equal(res.status, 422);
  assert.match(res.text, /Each photo must be a JPG, PNG or WEBP file/);

  const before = mailer.outbox.length;
  res = await adminForm(agent, url, `${url}/updates`, { title: 'Base layer complete', body: 'Density tests passed.', stage: '2', progress: '55', notify: '1' },
    [['photos', PHOTO, 'a.webp'], ['photos', PHOTO, 'b.webp']]);
  assert.equal(res.status, 303);
  const p = db.get().prepare('SELECT * FROM client_projects WHERE id = ?').get(projectId);
  assert.equal(p.progress, 55);
  const photos = db.get().prepare('SELECT * FROM update_photos').all();
  assert.equal(photos.length, 2);
  assert.equal(photos[0].width, 480, 'photo size is read from the file');
  assert.ok(mailer.outbox.slice(before).some((m) => m.to === 'thandeka@acme.example' && /Base layer complete/.test(m.text)));

  const client = (await signInAs('client', 'thandeka@acme.example', 'client password 1')).agent;
  const page = await client.get(`/portal/client/projects/${projectId}`);
  assert.match(page.text, /Base layer complete/);
  assert.match(page.text, /2 photos/);
  const img = await client.get(`/portal/client/photos/${photos[0].id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/webp');
  assert.equal((await request(app).get(`/portal/client/photos/${photos[0].id}`)).status, 302, 'signed out: no photo');

  // A user from another client can't see the photo
  const otherClient = db.get().prepare("SELECT id FROM clients WHERE name = 'Another Developer'").get().id;
  db.get().prepare("INSERT INTO client_users (client_id, name, email, password_hash) VALUES (?, 'Other', 'other@dev.example', ?)").run(otherClient, hash);
  const outsider = (await signInAs('client', 'other@dev.example')).agent;
  assert.equal((await outsider.get(`/portal/client/photos/${photos[0].id}`)).status, 404);
});

test('removing a client user ends their access straight away', async () => {
  const clientId = db.get().prepare("SELECT id FROM clients WHERE name = 'Acme Municipality'").get().id;
  const client = (await signInAs('client', 'thandeka@acme.example', 'client password 1')).agent;
  assert.equal((await client.get('/portal/client')).status, 200);
  const userId = db.get().prepare("SELECT id FROM client_users WHERE email = 'thandeka@acme.example'").get().id;
  const agent = await admin();
  const res = await adminForm(agent, `/admin/clients/${clientId}`, `/admin/clients/${clientId}/users/${userId}/delete`, {});
  assert.equal(res.status, 303);
  assert.equal((await client.get('/portal/client')).status, 302);
});

test('deleting a client removes its photo files', async () => {
  const clientId = db.get().prepare("SELECT id FROM clients WHERE name = 'Acme Municipality'").get().id;
  const names = db.get().prepare('SELECT stored_name FROM update_photos').all().map((r) => r.stored_name);
  assert.ok(names.length);
  const agent = await admin();
  const res = await adminForm(agent, `/admin/clients/${clientId}`, `/admin/clients/${clientId}/delete`, {});
  assert.equal(res.status, 303);
  names.forEach((n) => assert.equal(fs.existsSync(path.join(TMP, 'uploads', 'private', n)), false));
  assert.equal(db.get().prepare('SELECT COUNT(*) n FROM update_photos').get().n, 0);
});

test('the portal page links both portals, and the footer no longer links the sitemap', async () => {
  const res = await request(app).get('/portal');
  assert.equal(res.status, 200);
  assert.match(res.text, /href="\/portal\/client\/login"/);
  assert.match(res.text, /href="\/portal\/supplier\/login"/);
  assert.doesNotMatch(res.text, /href="\/sitemap.xml"/);
  assert.equal((await request(app).get('/sitemap.xml')).status, 200, 'the sitemap itself stays for search engines');
});
