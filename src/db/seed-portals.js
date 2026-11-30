'use strict';
/**
 * Demo data for the portals (npm run seed:demo, never in production):
 *  - the four demo quote suppliers become approved supplier accounts with a compliance vault,
 *    one with everything current and three with something to fix;
 *  - one supplier waiting for approval;
 *  - a demo client with two projects, progress updates and site photos.
 * The demo site photos reuse the illustrative work pictures. All names are fictional.
 */
const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const db = require('./index');
const uploads = require('../lib/uploads');
const auth = require('../lib/portal-auth');
const compliance = require('../lib/compliance');
const { imageSize } = require('../lib/image-size');

const SUPPLIER_PASSWORD = 'demo-supplier-2026';
const CLIENT_PASSWORD = 'demo-client-2026';

const dayIso = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(new Date(Date.now() + days * 86400000));
const sqlAgo = (days) => new Date(Date.now() - days * 86400000).toISOString().replace('T', ' ').slice(0, 19);

async function demoPdf(title, lines) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([595.28, 841.89]);
  page.drawRectangle({ x: 0, y: 800, width: 595.28, height: 42, color: rgb(0.93, 0.95, 0.93) });
  page.drawText('DEMO DOCUMENT - NOT A REAL CERTIFICATE', { x: 56, y: 816, size: 9, font: bold, color: rgb(0.55, 0.2, 0.1) });
  page.drawText(title, { x: 56, y: 750, size: 18, font: bold });
  lines.forEach((l, i) => page.drawText(l, { x: 56, y: 712 - i * 20, size: 11, font }));
  return Buffer.from(await pdf.save());
}

/* vault: kind -> days relative to today (issued_on for CSD and bank letters, expires_on for the rest) */
const DEMO_SUPPLIERS = [
  { registration_number: '2014/221873/07', categories: ['materials'], areas: 'eThekwini, Pinetown, Hammarsdale', bbbee_level: 'level-1', vault: { csd: -20, tax: 210, registration: 0, bbbee: 160, bank: -35 } },
  { registration_number: '2008/031776/23', categories: ['materials', 'transport'], areas: 'Inanda, Verulam, Durban North', bbbee_level: 'level-2', vault: { csd: -40, tax: 18, registration: 0, bbbee: 90 } },
  { registration_number: '2019/604218/07', categories: ['materials'], areas: 'KwaDukuza, Stanger, Ballito', bbbee_level: 'level-1', vault: { csd: -100, tax: 300, registration: 0, bbbee: 200 } },
  { registration_number: '2012/118902/07', categories: ['materials', 'plant'], areas: 'Durban, Pinetown', bbbee_level: 'level-4', vault: { csd: -15, tax: -10, registration: 0 } },
];

async function storeDoc(supplierId, kind, supplier, offset) {
  const type = compliance.BY_KIND[kind];
  const date = dayIso(offset);
  const lines = [
    `Supplier: ${supplier.company_name}`,
    `Registration number: ${supplier.registration_number}`,
    kind === 'csd' ? `CSD supplier number: ${supplier.csd_number}` : '',
    kind === 'tax' ? `Tax compliance status: ${offset < 0 ? 'Expired' : 'Compliant'}` : '',
    type.validity === 'expires' ? `Valid until: ${date}` : (type.validity === 'issued' ? `Date issued: ${date}` : ''),
  ].filter(Boolean);
  const buffer = await demoPdf(type.label, lines);
  const stored = uploads.store({ buffer, ext: 'pdf' }, 'private');
  db.get().prepare(`INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size, issued_on, expires_on, created_at)
    VALUES (?, ?, ?, ?, 'application/pdf', ?, ?, ?, ?)`).run(
    supplierId, kind, `${type.short.replace(/\W+/g, '_')}.pdf`, stored, buffer.length,
    type.validity === 'issued' ? date : '', type.validity === 'expires' ? date : '', sqlAgo(30));
}

async function seedDemoSuppliers(demoQuotes) {
  const d = db.get();
  if (d.prepare("SELECT COUNT(*) n FROM suppliers WHERE password_hash != ''").get().n > 0) return 0;
  const hash = auth.hashPassword(SUPPLIER_PASSWORD);
  let n = 0;
  for (const q of demoQuotes) {
    const extra = DEMO_SUPPLIERS.find((s) => s.registration_number === q.registration_number);
    const info = d.prepare(`INSERT INTO suppliers (reference, company_name, registration_number, csd_number, bbbee_level, categories, areas,
      contact_name, contact_role, email, phone, status, password_hash, approved_at, created_at)
      VALUES (@reference, @company_name, @registration_number, @csd_number, @bbbee_level, @categories, @areas,
      @contact_name, 'Tenders', @email, @phone, 'approved', @hash, @approved_at, @created_at)`).run({
      ...q, reference: db.nextReference('S'), bbbee_level: extra.bbbee_level, categories: JSON.stringify(extra.categories), areas: extra.areas,
      hash, approved_at: sqlAgo(60), created_at: sqlAgo(75),
    });
    for (const [kind, offset] of Object.entries(extra.vault)) await storeDoc(info.lastInsertRowid, kind, q, offset);
    d.prepare('UPDATE quotes SET supplier_id = ? WHERE registration_number = ?').run(info.lastInsertRowid, q.registration_number);
    n += 1;
  }
  // One application waiting for approval, to show the review flow in the admin
  const pending = { company_name: 'Thukela Plant Hire (Pty) Ltd', registration_number: '2021/447120/07', csd_number: 'MAAA1093351' };
  const info = d.prepare(`INSERT INTO suppliers (reference, company_name, registration_number, csd_number, categories, areas, contact_name, email, phone, status, password_hash, created_at)
    VALUES (?, ?, ?, ?, '["plant"]', 'Ladysmith, Estcourt', 'Zanele Khoza', 'hire@thukelaplant.example', '036 631 0042', 'received', ?, ?)`)
    .run(db.nextReference('S'), pending.company_name, pending.registration_number, pending.csd_number, hash, sqlAgo(2));
  await storeDoc(info.lastInsertRowid, 'registration', pending, 0);
  await storeDoc(info.lastInsertRowid, 'tax', pending, 120);
  return n + 1;
}

const PROJECTS = [
  {
    reference: 'HPD-C-0412', name: 'Phase 2 access road and stormwater', location: 'Hillcrest, eThekwini', stage: 2, progress: 64, health: 'on_track',
    summary: '1.2 km of new access road with kerbs, a lined side drain and piped stormwater crossings, serving the second phase of the estate.',
    starts: -95, ends: 60, site_contact: 'Sipho Dlamini, site agent, 073 000 0000',
    updates: [
      { days: 88, stage: 0, progress: 8, title: 'Site established and setting out complete', body: 'The site office, water and safety fencing are in place, and the road centre line and levels are pegged.\n\nNext: confirming delivery dates for pipes and kerbs with our suppliers.', photos: [['site-office', 'Site office and safety fencing at the gate']] },
      { days: 70, stage: 1, progress: 22, title: 'Pipes, kerbs and base material delivered', body: 'All precast stormwater pipes and the first batch of kerbs arrived and were checked against the order. Crushed stone for the base layer is stockpiled on site.', photos: [['delivery-check', 'Checking the precast delivery against the order'], ['aggregate-delivery', 'Base material stockpiled for layer works']] },
      { days: 41, stage: 2, progress: 41, title: 'Stormwater pipes laid on the eastern section', body: 'Four pipe crossings are laid and backfilled. The bedding and joints were inspected before backfilling, and the records are in the contract file.', photos: [['stormwater-pipes', 'Lowering a 900 mm pipe into the trench']] },
      { days: 12, stage: 2, progress: 58, title: 'Base layer compacted and tested', body: 'The crushed-stone base on the eastern section is compacted. Density tests passed at every test point (98–101% of the target).\n\nThe western section follows once the last crossing is complete.', photos: [['layer-works', 'Compacting the base layer']] },
      { days: 3, stage: 2, progress: 64, title: 'Kerbs set along the eastern section', body: 'Kerbs are set and the lined side drain is complete on the eastern section. Surfacing is planned for the second half of next month, weather permitting.', photos: [['kerb-laying', 'Setting kerbs to the string line'], ['stormwater-channel', 'The lined side drain after rain']] },
    ],
  },
  {
    reference: 'HPD-C-0438', name: 'Internal streets: block paving', location: 'Hillcrest, eThekwini', stage: 1, progress: 15, health: 'at_risk',
    summary: 'Interlocking block paving to 650 m of internal streets, with kerbs and edge restraints.',
    starts: -20, ends: 120, site_contact: 'Sipho Dlamini, site agent, 073 000 0000',
    updates: [
      { days: 6, stage: 1, progress: 15, title: 'Paving block supply delayed by two weeks', body: 'Our block supplier has a two-week backlog. We\'ve placed a second order with another approved local supplier for half the quantity, so laying can start on the planned date.\n\nWe\'ll confirm the revised programme by the end of next week.', photos: [['precast-yard', 'Blocks curing at the second supplier\'s yard']] },
    ],
  },
];

async function seedDemoClient() {
  const d = db.get();
  if (d.prepare('SELECT COUNT(*) n FROM clients').get().n > 0) return 0;
  const client = d.prepare('INSERT INTO clients (name, notes, created_at) VALUES (?, ?, ?)').run('Hillcrest Park Developments (Pty) Ltd', 'Demo client.', sqlAgo(100));
  const clientId = client.lastInsertRowid;
  d.prepare('INSERT INTO client_users (client_id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(clientId, 'Ayanda Zulu', 'client@hillcrestpark.example', auth.hashPassword(CLIENT_PASSWORD), sqlAgo(98));
  // A second person who hasn't accepted the invitation yet
  const invited = d.prepare('INSERT INTO client_users (client_id, name, email) VALUES (?, ?, ?)').run(clientId, 'Kevin Naidoo', 'engineer@hillcrestpark.example');
  auth.createToken('invite', 'client', invited.lastInsertRowid);

  const workDir = path.join(__dirname, '..', '..', 'public', 'img', 'work');
  for (const p of PROJECTS) {
    const info = d.prepare(`INSERT INTO client_projects (client_id, reference, name, location, summary, stage, progress, health, starts_on, ends_on, site_contact, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(clientId, p.reference, p.name, p.location, p.summary, p.stage, p.progress, p.health,
      dayIso(p.starts), dayIso(p.ends), p.site_contact, sqlAgo(-p.starts), sqlAgo(p.updates[p.updates.length - 1].days));
    for (const u of p.updates) {
      const up = d.prepare('INSERT INTO project_updates (project_id, title, body, stage, progress, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(info.lastInsertRowid, u.title, u.body, u.stage, u.progress, 'Sipho Dlamini', sqlAgo(u.days));
      for (const [slug, caption] of u.photos) {
        const buffer = fs.readFileSync(path.join(workDir, `${slug}-1280.webp`));
        const stored = uploads.store({ buffer, ext: 'webp' }, 'private');
        const { width, height } = imageSize(buffer);
        d.prepare('INSERT INTO update_photos (update_id, stored_name, mime, size, width, height, caption) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(up.lastInsertRowid, stored, 'image/webp', buffer.length, width, height, caption);
      }
    }
  }
  return 1;
}

module.exports = { seedDemoSuppliers, seedDemoClient, SUPPLIER_PASSWORD, CLIENT_PASSWORD };
