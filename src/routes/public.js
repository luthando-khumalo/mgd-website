'use strict';
const express = require('express');
const db = require('../db');
const config = require('../config');
const fmt = require('../lib/format');
const uploads = require('../lib/uploads');
const services = require('../content/services');
const company = require('../content/company');

const router = express.Router();

const CATEGORY_LABELS = { municipal: 'Municipal contract', private: 'Private development', procurement: 'Procurement contract' };

function projectView(p) {
  return {
    ...p,
    categoryLabel: CATEGORY_LABELS[p.category] || p.category,
    scopeItems: fmt.lines(p.scope),
    bodyParagraphs: fmt.paragraphs(p.body),
    imageUrl: p.image ? `/media/${p.image}` : `/img/drawings/plan-${((p.plan_variant - 1) % 6) + 1}.svg`,
    hasPhoto: Boolean(p.image),
  };
}

function opportunityView(o) {
  const closed = fmt.isPast(o.closes_at);
  const days = fmt.daysUntil(o.closes_at);
  return {
    ...o,
    closed,
    daysLeft: days,
    closesLabel: fmt.dateTime(o.closes_at),
    requirementItems: fmt.lines(o.requirements),
    descriptionParagraphs: fmt.paragraphs(o.description),
  };
}

function openOpportunities(limit = 50) {
  return db.get().prepare(`SELECT * FROM opportunities WHERE published = 1 ORDER BY closes_at ASC LIMIT ?`).all(limit)
    .map(opportunityView).filter((o) => !o.closed);
}

router.get('/', (req, res) => {
  const projects = db.get().prepare('SELECT * FROM projects WHERE published = 1 ORDER BY featured DESC, sort_order ASC, id DESC LIMIT 3').all().map(projectView);
  res.page('pages/home', {
    title: '',
    description: 'Makhuluseni Development Group builds roads and civil works across KwaZulu-Natal and manages the procurement behind them. Based in Kloof, working for municipalities and private developers.',
    projects,
    opportunities: openOpportunities(3),
    isHome: true,
  });
});

router.get('/about', (req, res) => {
  res.page('pages/about', {
    title: 'About us',
    description: `${company.legalName} is a privately owned road and civil works contractor based in Kloof, KwaZulu-Natal, registered in ${company.registeredYear}.`,
  });
});

router.get('/services', (req, res) => {
  res.page('pages/services', {
    title: 'Services',
    description: 'Roads and civil works, procurement and contract administration, supplier development, and site and materials logistics in KwaZulu-Natal.',
  });
});

router.get('/services/:slug', (req, res, next) => {
  const service = services.find((s) => s.slug === req.params.slug);
  if (!service) return next();
  const related = db.get().prepare('SELECT * FROM projects WHERE published = 1 ORDER BY featured DESC, sort_order ASC LIMIT 2').all().map(projectView);
  res.page('pages/service', { title: service.name, description: service.metaDescription, service, related });
});

router.get('/projects', (req, res) => {
  const filter = Object.keys(CATEGORY_LABELS).includes(req.query.type) ? req.query.type : '';
  const rows = filter
    ? db.get().prepare('SELECT * FROM projects WHERE published = 1 AND category = ? ORDER BY sort_order ASC, id DESC').all(filter)
    : db.get().prepare('SELECT * FROM projects WHERE published = 1 ORDER BY sort_order ASC, id DESC').all();
  res.page('pages/projects', {
    title: 'Projects',
    description: 'Road, civil and procurement projects delivered by Makhuluseni Development Group in KwaZulu-Natal.',
    projects: rows.map(projectView),
    filter,
    categories: CATEGORY_LABELS,
  });
});

router.get('/projects/:slug', (req, res, next) => {
  const p = db.get().prepare('SELECT * FROM projects WHERE slug = ? AND published = 1').get(req.params.slug);
  if (!p) return next();
  const project = projectView(p);
  const others = db.get().prepare('SELECT * FROM projects WHERE published = 1 AND id != ? ORDER BY sort_order ASC LIMIT 2').all(p.id).map(projectView);
  res.page('pages/project', { title: project.title, description: project.summary, project, others });
});

router.get('/portal', (req, res) => {
  res.page('pages/portal', {
    title: 'Client and supplier portals',
    description: 'Sign in to the Makhuluseni Development Group client portal to follow your project, or the supplier portal to keep your compliance documents current and quote online.',
  });
});

router.get('/suppliers', (req, res) => {
  res.page('pages/suppliers', {
    title: 'Become a supplier',
    description: 'How to join the Makhuluseni Development Group supplier pool: who we buy from, the documents we need, and how applications are evaluated.',
    opportunities: openOpportunities(3),
  });
});

router.get('/opportunities', (req, res) => {
  const all = db.get().prepare('SELECT * FROM opportunities WHERE published = 1 ORDER BY closes_at DESC LIMIT 100').all().map(opportunityView);
  const open = all.filter((o) => !o.closed).sort((a, b) => a.closes_at.localeCompare(b.closes_at));
  const closed = all.filter((o) => o.closed).slice(0, 10);
  res.page('pages/opportunities', {
    title: 'Opportunities',
    description: 'Open requests for quotation and tender opportunities from Makhuluseni Development Group for suppliers and subcontractors.',
    open,
    closed,
  });
});

router.get('/opportunities/:ref', (req, res, next) => {
  const o = db.get().prepare('SELECT * FROM opportunities WHERE reference = ? AND published = 1').get(req.params.ref);
  if (!o) return next();
  const opportunity = opportunityView(o);
  res.page('pages/opportunity', { title: `${o.title} (${o.reference})`, description: o.summary, opportunity });
});

router.get('/privacy', (req, res) => {
  res.page('pages/privacy', {
    title: 'Privacy notice',
    description: 'How Makhuluseni Development Group collects, uses and protects personal information, in line with POPIA.',
  });
});

// Public media (project photos, RFQ documents)
router.get('/media/:name', (req, res, next) => {
  const file = uploads.resolve(req.params.name, 'public');
  if (!file) return next();
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (file.endsWith('.pdf')) {
    const o = db.get().prepare('SELECT document_name FROM opportunities WHERE document = ?').get(req.params.name);
    return res.download(file, o ? o.document_name : 'document.pdf');
  }
  res.sendFile(file);
});

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /portal/client\nDisallow: /portal/supplier\nAllow: /\n\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
});

router.get('/sitemap.xml', (req, res) => {
  const base = config.siteUrl;
  const urls = ['/', '/about', '/services', ...services.map((s) => `/services/${s.slug}`), '/projects', '/suppliers', '/suppliers/register', '/opportunities', '/contact', '/portal', '/privacy'];
  const projects = db.get().prepare('SELECT slug, updated_at FROM projects WHERE published = 1').all();
  const opps = db.get().prepare('SELECT reference, updated_at FROM opportunities WHERE published = 1').all();
  const entries = [
    ...urls.map((u) => `<url><loc>${base}${u}</loc></url>`),
    ...projects.map((p) => `<url><loc>${base}/projects/${p.slug}</loc><lastmod>${p.updated_at.slice(0, 10)}</lastmod></url>`),
    ...opps.map((o) => `<url><loc>${base}/opportunities/${encodeURIComponent(o.reference)}</loc><lastmod>${o.updated_at.slice(0, 10)}</lastmod></url>`),
  ];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join('')}</urlset>\n`);
});

router.get('/site.webmanifest', (req, res) => {
  res.type('application/manifest+json').send(JSON.stringify({
    name: company.name,
    short_name: company.shortName,
    start_url: '/',
    display: 'browser',
    background_color: '#FFFFFF',
    theme_color: '#12780C',
    icons: [
      { src: '/img/brand/png/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/img/brand/png/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/img/brand/png/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }));
});

router.get('/api/health', (req, res) => {
  try {
    db.get().prepare('SELECT 1').get();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

module.exports = router;
module.exports.projectView = projectView;
module.exports.opportunityView = opportunityView;
module.exports.CATEGORY_LABELS = CATEGORY_LABELS;
