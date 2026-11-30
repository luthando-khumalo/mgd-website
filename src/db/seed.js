'use strict';
/**
 * Seed data.
 *  - Base seed (always, only when the table is empty): the three projects from the original site.
 *  - Demo seed (npm run seed:demo, never in production): sample opportunities so the
 *    Opportunities pages can be previewed. Delete them from the admin before going live.
 */
const db = require('./index');

const PROJECTS = [
  {
    slug: 'emolweni-access-road-upgrade',
    title: 'Emolweni Access Road Upgrade',
    category: 'municipal',
    location: 'Kloof, KwaZulu-Natal',
    summary: 'Resurfacing and stormwater upgrade for a residential access road in Kloof.',
    scope: 'Resurfacing of the existing road\nStormwater drainage upgrade',
    body: 'An upgrade of a residential access road in Kloof. The work covered resurfacing the existing road and upgrading the stormwater drainage that serves it.',
    plan_variant: 1,
    featured: 1,
    sort_order: 1,
  },
  {
    slug: 'kloof-ridge-estate-roads',
    title: 'Kloof Ridge Estate Roads',
    category: 'private',
    location: 'Kloof, KwaZulu-Natal',
    summary: 'Internal road network and stormwater management for a residential estate.',
    scope: 'Internal estate road network\nStormwater management',
    body: 'Construction of the internal road network for a residential estate, together with the stormwater management that serves it.',
    plan_variant: 3,
    featured: 1,
    sort_order: 2,
  },
  {
    slug: 'ethekwini-materials-supply-panel',
    title: 'eThekwini Materials Supply Panel',
    category: 'procurement',
    location: 'eThekwini, KwaZulu-Natal',
    summary: 'Managed a multi-vendor materials supply panel for a municipal roads programme.',
    scope: 'Supplier panel management\nQuotations, orders and delivery coordination',
    body: 'MDG managed a panel of materials suppliers for a municipal roads programme, coordinating quotations, orders and deliveries across several vendors.',
    plan_variant: 5,
    featured: 1,
    sort_order: 3,
  },
];

function seedBase() {
  const d = db.get();
  const count = d.prepare('SELECT COUNT(*) AS n FROM projects').get().n;
  if (count > 0) return 0;
  const insert = d.prepare(`INSERT INTO projects (slug, title, category, location, summary, scope, body, plan_variant, featured, sort_order)
    VALUES (@slug, @title, @category, @location, @summary, @scope, @body, @plan_variant, @featured, @sort_order)`);
  d.transaction(() => PROJECTS.forEach((p) => insert.run(p)))();
  return PROJECTS.length;
}

function isoInDays(days, hour = 11) {
  const t = new Date(Date.now() + days * 86400000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(hour)}:00`;
}

function seedDemo() {
  const d = db.get();
  const year = new Date().getFullYear();
  const demo = [
    {
      reference: `MDG-RFQ-${year}-014`,
      title: 'Supply and delivery of G5 gravel material',
      category: 'Construction materials',
      summary: 'Natural gravel for road layer works on a residential road contract in the Outer West area.',
      description: 'We are requesting quotations for the supply and delivery of G5 natural gravel to site. Quantities, delivery schedule and site address are in the RFQ document.\n\nQuote per cubic metre delivered, and state the source of the material.',
      requirements: 'Company registration documents\nValid tax compliance status PIN\nCSD supplier number\nLaboratory test results for the material source',
      briefing: 'No compulsory briefing session.',
      submit_to: 'siyandak@makhuluseni.co.za',
      closes_at: isoInDays(9),
    },
    {
      reference: `MDG-RFQ-${year}-015`,
      title: 'Hire of TLB with operator',
      category: 'Plant hire',
      summary: 'A tractor-loader-backhoe with an experienced operator for stormwater works, about six weeks.',
      description: 'We need a TLB with operator for trenching and backfilling on a stormwater upgrade. Quote a daily dry and wet rate, and include the machine\'s age and service records.',
      requirements: 'Company registration documents\nValid tax compliance status PIN\nOperator\'s competency certificate\nProof of plant insurance',
      briefing: 'Optional site visit by arrangement.',
      submit_to: 'siyandak@makhuluseni.co.za',
      closes_at: isoInDays(16, 12),
    },
    {
      reference: `MDG-RFQ-${year}-011`,
      title: 'Precast kerbs and channels',
      category: 'Construction materials',
      summary: 'Supply of precast concrete kerbs and channels for an estate road contract.',
      description: 'Supply of precast kerbs and channels, delivered to site in two batches.',
      requirements: 'Company registration documents\nValid tax compliance status PIN',
      briefing: '',
      submit_to: 'siyandak@makhuluseni.co.za',
      closes_at: isoInDays(-12),
    },
  ];
  const insert = d.prepare(`INSERT OR IGNORE INTO opportunities (reference, title, category, summary, description, requirements, briefing, submit_to, closes_at)
    VALUES (@reference, @title, @category, @summary, @description, @requirements, @briefing, @submit_to, @closes_at)`);
  d.transaction(() => demo.forEach((o) => insert.run(o)))();
  seedDemoQuotes(year);
  return demo.length;
}

/**
 * Demo quotes: four on the closed request (ready to send to Strivora) and two sealed on an open one.
 * The PDFs in tools/demo-quotes were made with Strivora's sample-bid generator, so Strivora's
 * demo mode can read them.
 */
const DEMO_QUOTES = [
  { file: 'Umgeni_Precast_Pty_Ltd_quote.pdf', company_name: 'Umgeni Precast (Pty) Ltd', registration_number: '2014/221873/07', csd_number: 'MAAA0518823', contact_name: 'Nokuthula Mkhize', email: 'tenders@umgeniprecast.example', phone: '031 700 4412', price: 214650 },
  { file: 'Inanda_Concrete_Products_CC_quote.pdf', company_name: 'Inanda Concrete Products CC', registration_number: '2008/031776/23', csd_number: 'MAAA0287441', contact_name: 'Rajesh Govender', email: 'quotes@inandaconcrete.example', phone: '031 519 2280', price: 198300 },
  { file: 'Mvoti_Building_Supplies_Pty_Ltd_quote.pdf', company_name: 'Mvoti Building Supplies (Pty) Ltd', registration_number: '2019/604218/07', csd_number: 'MAAA0890126', contact_name: 'Sbu Ntuli', email: 'sales@mvotisupplies.example', phone: '032 551 0938', price: 236900 },
  { file: 'Coastline_Readymix_Pty_Ltd_quote.pdf', company_name: 'Coastline Readymix (Pty) Ltd', registration_number: '2012/118902/07', csd_number: 'MAAA0377010', contact_name: 'Pieter Botha', email: 'bids@coastlinereadymix.example', phone: '031 266 7741', price: 189750 },
];

function seedDemoQuotes(year) {
  const fs = require('node:fs');
  const path = require('node:path');
  const uploads = require('../lib/uploads');
  const d = db.get();
  if (d.prepare('SELECT COUNT(*) AS n FROM quotes').get().n > 0) return;
  const closedOpp = d.prepare('SELECT * FROM opportunities WHERE reference = ?').get(`MDG-RFQ-${year}-011`);
  const openOpp = d.prepare('SELECT * FROM opportunities WHERE reference = ?').get(`MDG-RFQ-${year}-014`);
  const dir = path.join(__dirname, '..', '..', 'tools', 'demo-quotes');
  const ins = d.prepare(`INSERT INTO quotes (reference, opportunity_id, company_name, registration_number, csd_number, contact_name, email, phone, price, stored_name, original_name, size, created_at)
    VALUES (@reference, @opportunity_id, @company_name, @registration_number, @csd_number, @contact_name, @email, @phone, @price, @stored_name, @original_name, @size, @created_at)`);
  const add = (opp, q, daysBeforeClose) => {
    const buffer = fs.readFileSync(path.join(dir, q.file));
    const stored = uploads.store({ buffer, ext: 'pdf' }, 'private');
    const closes = new Date(opp.closes_at + '+02:00').getTime();
    const when = new Date(Math.min(closes, Date.now()) - daysBeforeClose * 86400000).toISOString().replace('T', ' ').slice(0, 19);
    ins.run({ ...q, reference: db.nextReference('B'), opportunity_id: opp.id, stored_name: stored, original_name: q.file, size: buffer.length, created_at: when });
  };
  if (closedOpp) DEMO_QUOTES.forEach((q, i) => add(closedOpp, q, 4 - i * 0.7));
  if (openOpp) DEMO_QUOTES.slice(0, 2).forEach((q, i) => add(openOpp, q, 1 + i));
}

module.exports = { seedBase, seedDemo, PROJECTS, DEMO_QUOTES };

if (require.main === module) {
  (async () => {
    db.open();
    const n = seedBase();
    console.log(`Projects seeded: ${n}`);
    if (process.argv.includes('--demo')) {
      if (require('../config').isProd) {
        console.error('Refusing to seed demo data in production.');
        process.exit(1);
      }
      const portals = require('./seed-portals');
      console.log(`Demo opportunities seeded: ${seedDemo()}`);
      if (await portals.seedDemoSuppliers(DEMO_QUOTES)) {
        console.log(`Demo supplier portal: sign in as ${DEMO_QUOTES[0].email} (or any demo supplier) with ${portals.SUPPLIER_PASSWORD}`);
      }
      if (await portals.seedDemoClient()) {
        console.log(`Demo client portal: sign in as client@hillcrestpark.example with ${portals.CLIENT_PASSWORD}`);
      }
    }
    db.close();
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
