'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const session = require('express-session');

const config = require('./config');
const db = require('./db');
const { seedBase } = require('./db/seed');
const SqliteStore = require('./lib/session-store');
const { csrfToken } = require('./lib/security');
const fmt = require('./lib/format');
const uploads = require('./lib/uploads');
const company = require('./content/company');
const services = require('./content/services');
const processContent = require('./content/process');
const photos = require('./content/photos');
const illustrations = require('./content/illustrations');
const compliance = require('./lib/compliance');

const PUBLIC_DIR = path.join(config.ROOT, 'public');

/** Content hash per asset so browsers can cache CSS/JS for a year and still get updates. */
const assetHashes = new Map();
function asset(url) {
  if (!assetHashes.has(url)) {
    try {
      const buf = fs.readFileSync(path.join(PUBLIC_DIR, url));
      assetHashes.set(url, crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10));
    } catch {
      assetHashes.set(url, '0');
    }
  }
  return `${url}?v=${assetHashes.get(url)}`;
}

const NAV = [
  { href: '/about', label: 'About' },
  { href: '/services', label: 'Services' },
  { href: '/projects', label: 'Projects' },
  { href: '/suppliers', label: 'Suppliers' },
  { href: '/opportunities', label: 'Opportunities' },
  { href: '/contact', label: 'Contact' },
];

function createApp() {
  const database = db.open();
  seedBase();
  uploads.ensureDirs();
  require('./routes/admin').ensureBootstrapAdmin();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(config.ROOT, 'views'));
  if (config.isProd) app.set('view cache', true);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'object-src': ["'none'"],
        ...(config.isProd ? { 'upgrade-insecure-requests': [] } : {}),
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
    next();
  });
  app.use(compression());

  // Static files. Fonts and hashed assets are cached hard; everything else briefly.
  app.use(express.static(PUBLIC_DIR, {
    index: false,
    setHeaders(res, filePath) {
      if (/\.(woff2?|png|ico|jpg|webp)$/.test(filePath) || /[?&]v=/.test(res.req.originalUrl)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  }));

  app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));

  app.use(session({
    name: 'mdg.sid',
    secret: config.sessionSecret,
    store: new SqliteStore(database),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: 1000 * 60 * 60 * 8,
    },
  }));

  // Locals available in every template
  app.use((req, res, next) => {
    res.locals.company = company;
    res.locals.services = services;
    res.locals.sequences = processContent;
    res.locals.photos = photos;
    res.locals.nav = NAV;
    res.locals.path = req.path;
    res.locals.query = req.query;
    res.locals.siteUrl = config.siteUrl;
    res.locals.asset = asset;
    res.locals.fmt = fmt;
    res.locals.year = new Date().getFullYear();
    res.locals.csrf = () => csrfToken(req);
    res.locals.admin = req.session && req.session.adminId ? { id: req.session.adminId, email: req.session.adminEmail } : null;
    // Which portal (if any) this visitor is signed in to, for the header link
    res.locals.portalHome = req.session && req.session.clientUserId ? '/portal/client' : (req.session && req.session.supplierId ? '/portal/supplier' : '');
    res.locals.illustrations = illustrations;
    res.locals.compliance = compliance;
    res.locals.flash = req.session && req.session.flash;
    if (req.session && req.session.flash) delete req.session.flash;
    res.locals.isCurrent = (href) => (href === '/' ? req.path === '/' : req.path === href || req.path.startsWith(href + '/'));

    /** Render a view inside a layout. */
    res.page = (view, data = {}, layout = 'layout') => {
      res.render(view, data, (err, body) => {
        if (err) return next(err);
        res.render(layout, { ...data, body }, (err2, html) => {
          if (err2) return next(err2);
          res.send(html);
        });
      });
    };
    next();
  });

  app.use(require('./routes/public'));
  app.use(require('./routes/forms'));
  app.use(require('./routes/quotes'));
  app.use('/portal/supplier', require('./routes/supplier-portal'));
  app.use('/portal/client', require('./routes/client-portal'));
  app.use('/admin', require('./routes/admin'));

  // 404
  app.use((req, res) => {
    res.status(404);
    res.page('pages/not-found', { title: 'Page not found', description: '' });
  });

  // Errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status);
    const message = err.expose || status < 500 ? err.message : 'Something went wrong on our side. Please try again, or contact us by phone or email.';
    if (res.headersSent) return;
    try {
      res.page('pages/error', { title: status === 403 ? 'Form expired' : 'Something went wrong', description: '', status, message });
    } catch {
      res.type('text').send(message);
    }
  });

  return app;
}

module.exports = { createApp, asset };
