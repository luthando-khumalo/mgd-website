'use strict';
/**
 * Online quotes: approved suppliers respond to an open opportunity with one PDF and their total price.
 * Quotes are sealed: nobody at MDG can see prices or open documents until the closing time.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const fmt = require('../lib/format');
const uploads = require('../lib/uploads');
const mailer = require('../lib/mailer');
const compliance = require('../lib/compliance');
const { validate } = require('../lib/validate');
const { currentSupplier, STATUS_TEXT } = require('./supplier-portal');
const { verifyCsrf, hashIp, isBot } = require('../lib/security');

const router = express.Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 6,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res, next) => {
    const err = new Error('Too many submissions from your connection in a short time. Wait 15 minutes and try again.');
    err.status = 429;
    err.expose = true;
    next(err);
  },
});

/*
 * Only approved suppliers quote. Their company details come from their supplier account,
 * and their compliance documents from the vault, so the form asks only for the quote itself.
 */
const schema = {
  price: { label: 'Total price', required: true, max: 20, pattern: /^\s*R?\s*\d[\d\s,]*(\.\d{1,2})?\s*$/, patternMessage: 'Enter the total price in rand, for example 214 650.00.', requiredMessage: 'Enter your total price including VAT.' },
  notes: { label: 'Notes', max: 1000 },
  consent: { label: 'declaration', type: 'checkbox', required: true, requiredMessage: 'Tick the box to confirm your quote.' },
};

const parsePrice = (v) => Number(String(v).replace(/[^\d.]/g, ''));

function findOpen(ref) {
  const opp = db.get().prepare('SELECT * FROM opportunities WHERE reference = ? AND published = 1').get(ref);
  if (!opp) return { opp: null };
  return { opp, closed: fmt.isPast(opp.closes_at), online: opp.accepts_online !== 0 };
}

function form(req, res, opp, { values = {}, errors = {}, status = 200, fileLost = false } = {}) {
  const supplier = currentSupplier(req);
  const approved = Boolean(supplier && supplier.status === 'approved');
  const previous = supplier
    ? db.get().prepare("SELECT reference, created_at FROM quotes WHERE opportunity_id = ? AND supplier_id = ? AND status = 'received'").get(opp.id, supplier.id)
    : null;
  res.status(status).page('pages/quote', {
    title: `Submit a quote: ${opp.reference}`,
    description: `Submit your quote online for ${opp.title} (${opp.reference}).`,
    opp,
    closesLabel: fmt.dateTime(opp.closes_at),
    requirementItems: fmt.lines(opp.requirements),
    supplier,
    approved,
    statusText: STATUS_TEXT,
    vault: approved ? compliance.vault(supplier.id) : null,
    previous,
    values,
    errors,
    fileLost,
    maxMb: config.bidMaxMb,
    signInUrl: `/portal/supplier/login?next=${encodeURIComponent(`/opportunities/${opp.reference}/quote`)}`,
    noindex: true,
  });
}

router.get('/opportunities/:ref/quote', (req, res, next) => {
  const { opp, closed, online } = findOpen(req.params.ref);
  if (!opp) return next();
  if (closed || !online) return res.redirect(`/opportunities/${encodeURIComponent(opp.reference)}`);
  form(req, res, opp);
});

function refuse(next, status, message) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return next(err);
}

router.post('/opportunities/:ref/quote', limiter, uploads.handleUpload(['document'], { maxMb: config.bidMaxMb }), verifyCsrf, (req, res, next) => {
  try {
    const { opp, closed, online } = findOpen(req.params.ref);
    if (!opp) return next();
    if (closed || !online) return refuse(next, 410, `${opp.reference} closed on ${fmt.dateTime(opp.closes_at)}. Late quotes can't be accepted.`);
    const supplier = currentSupplier(req);
    if (!supplier) return refuse(next, 401, 'Sign in to the supplier portal to submit a quote.');
    if (supplier.status !== 'approved') return refuse(next, 403, 'Only approved suppliers can quote online. We\'ll email you when your account is approved.');
    if (isBot(req.body)) return res.redirect(303, `/opportunities/${encodeURIComponent(opp.reference)}`);

    const { values, errors } = validate(req.body, schema);
    const price = parsePrice(values.price);
    if (!errors.price && !(price > 0)) errors.price = 'Enter a total price above zero.';
    let file;
    if (req.uploadError) errors.document = req.uploadError;
    else {
      const checked = uploads.checkFile(req, 'document', ['pdf'], { required: true, label: 'Quote document' });
      if (checked.error) errors.document = checked.error;
      file = checked.file;
    }
    if (Object.keys(errors).length) {
      return form(req, res, opp, { values, errors, status: 422, fileLost: Boolean(req.files && req.files.document) });
    }

    const d = db.get();
    const reference = db.nextReference('B');
    const stored = uploads.store(file, 'private');
    try {
      d.transaction(() => {
        // A new quote from the same supplier replaces its earlier one
        d.prepare("UPDATE quotes SET status = 'superseded' WHERE opportunity_id = ? AND (supplier_id = ? OR registration_number = ?) AND status = 'received'")
          .run(opp.id, supplier.id, supplier.registration_number);
        d.prepare(`INSERT INTO quotes (reference, opportunity_id, supplier_id, company_name, registration_number, csd_number, contact_name, email, phone, price, notes, stored_name, original_name, size, ip_hash)
          VALUES (@reference, @opportunity_id, @supplier_id, @company_name, @registration_number, @csd_number, @contact_name, @email, @phone, @price, @notes, @stored_name, @original_name, @size, @ip_hash)`)
          .run({
            reference,
            opportunity_id: opp.id,
            supplier_id: supplier.id,
            company_name: supplier.company_name,
            registration_number: supplier.registration_number,
            csd_number: supplier.csd_number,
            contact_name: supplier.contact_name,
            email: supplier.email,
            phone: supplier.phone,
            price,
            notes: values.notes,
            stored_name: stored,
            original_name: uploads.safeOriginalName(file.originalname),
            size: file.size,
            ip_hash: hashIp(req.ip),
          });
      })();
    } catch (err) {
      uploads.remove(stored, 'private');
      throw err;
    }

    // The notification deliberately leaves out the price: quotes stay sealed until closing.
    mailer.send({
      to: config.mail.notify,
      subject: `Quote received for ${opp.reference} – ${supplier.company_name}`,
      text: `A quote was submitted online.\n\nOpportunity: ${opp.reference} ${opp.title}\nQuote reference: ${reference}\nCompany: ${supplier.company_name} (${supplier.reference})\nContact: ${supplier.contact_name}, ${supplier.email}\n\nQuotes stay sealed until ${fmt.dateTime(opp.closes_at)}.\n${config.siteUrl}/admin/opportunities/${opp.id}/quotes`,
    }).catch(() => {});
    if (config.mail.sendAcknowledgements) {
      mailer.send({
        to: supplier.email,
        subject: `Quote received: ${opp.reference} (${reference})`,
        text: `Hello ${supplier.contact_name},\n\nWe've received ${supplier.company_name}'s quote for ${opp.reference} ${opp.title}. Your reference is ${reference}.\n\nQuotes are sealed until the closing time, ${fmt.dateTime(opp.closes_at)}. Your compliance documents on file at that time are attached to your quote for evaluation.\n\nIf you need to change your quote, submit it again before the closing time. We consider only your latest submission. You can follow it in the supplier portal: ${config.siteUrl}/portal/supplier/quotes`,
      }).catch(() => {});
    }
    req.session.submitted = { kind: 'quote', reference, name: supplier.contact_name, email: supplier.email, company: supplier.company_name, opportunity: opp.reference, closes: fmt.dateTime(opp.closes_at) };
    res.redirect(303, `/opportunities/${encodeURIComponent(opp.reference)}/quote/thanks`);
  } catch (err) {
    next(err);
  }
});

router.get('/opportunities/:ref/quote/thanks', (req, res) => {
  const s = req.session.submitted;
  if (!s || s.kind !== 'quote') return res.redirect(`/opportunities/${encodeURIComponent(req.params.ref)}`);
  res.page('pages/thanks', { title: 'Quote received', description: '', submitted: s, noindex: true });
});

module.exports = router;
