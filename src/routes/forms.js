'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const { validate, COMPANY_REG, CSD } = require('../lib/validate');
const { verifyCsrf, hashIp, isBot } = require('../lib/security');
const mailer = require('../lib/mailer');
const uploads = require('../lib/uploads');
const auth = require('../lib/portal-auth');

const router = express.Router();

const formLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 8,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res, next) => {
    const err = new Error('Too many submissions from your connection in a short time. Wait 15 minutes and try again, or contact us by phone.');
    err.status = 429;
    err.expose = true;
    next(err);
  },
});

/* ------------------------------------------------------------------ */
/* Contact / quote request                                             */
/* ------------------------------------------------------------------ */

const ENQUIRY_TYPES = {
  quote: 'Quote request',
  opportunity: 'Opportunity or tender question',
  supplier: 'Supplier question',
  general: 'General enquiry',
};

const contactSchema = {
  type: { label: 'Enquiry type', required: true, oneOf: Object.keys(ENQUIRY_TYPES), requiredMessage: 'Choose what your enquiry is about.' },
  name: { label: 'Your name', required: true, max: 120, requiredMessage: 'Enter your name.' },
  company: { label: 'Organisation', max: 160 },
  email: { label: 'Email address', required: true, type: 'email', max: 200, requiredMessage: 'Enter your email address so we can reply.' },
  phone: { label: 'Phone number', type: 'phone', max: 30 },
  location: { label: 'Project location', max: 200 },
  opportunity_ref: { label: 'Reference', max: 40 },
  message: { label: 'Message', required: true, min: 10, max: 4000, requiredMessage: 'Tell us about your project or question.' },
  consent: { label: 'consent', type: 'checkbox', required: true, requiredMessage: 'Tick the box so we can use your details to reply.' },
};

function contactForm(req, res, { values = {}, errors = {}, status = 200 } = {}) {
  const q = req.query || {};
  const defaults = {
    type: Object.keys(ENQUIRY_TYPES).includes(q.type) ? q.type : 'quote',
    opportunity_ref: typeof q.ref === 'string' ? q.ref.slice(0, 40) : '',
  };
  res.status(status).page('pages/contact', {
    title: 'Contact us',
    description: 'Request a quote, ask about an opportunity, or contact Makhuluseni Development Group in Kloof, KwaZulu-Natal.',
    values: { ...defaults, ...values },
    errors,
    types: ENQUIRY_TYPES,
  });
}

router.get('/contact', (req, res) => contactForm(req, res));

router.post('/contact', formLimiter, verifyCsrf, async (req, res, next) => {
  try {
    if (isBot(req.body)) return res.redirect(303, '/contact/thanks');
    const { values, errors } = validate(req.body, contactSchema);
    if (Object.keys(errors).length) return contactForm(req, res, { values, errors, status: 422 });

    const reference = db.nextReference('Q');
    const info = db.get().prepare(`INSERT INTO enquiries (reference, type, name, company, email, phone, location, opportunity_ref, message, ip_hash)
      VALUES (@reference, @type, @name, @company, @email, @phone, @location, @opportunity_ref, @message, @ip_hash)`)
      .run({ ...values, reference, ip_hash: hashIp(req.ip) });

    mailer.notifyEnquiry({ ...values, id: info.lastInsertRowid, reference, typeLabel: ENQUIRY_TYPES[values.type] }).catch(() => {});
    req.session.submitted = { kind: 'enquiry', reference, name: values.name, email: values.email };
    res.redirect(303, '/contact/thanks');
  } catch (err) {
    next(err);
  }
});

router.get('/contact/thanks', (req, res) => {
  const s = req.session.submitted;
  if (!s || s.kind !== 'enquiry') return res.redirect('/contact');
  res.page('pages/thanks', { title: 'Enquiry received', description: '', submitted: s, noindex: true });
});

/* ------------------------------------------------------------------ */
/* Supplier registration                                               */
/* ------------------------------------------------------------------ */

const SUPPLIER_CATEGORIES = {
  materials: 'Construction materials',
  plant: 'Plant hire',
  subcontracting: 'Specialist subcontracting',
  transport: 'Transport and haulage',
  professional: 'Professional services',
  other: 'Other goods or services',
};

const BBBEE_LEVELS = {
  'level-1': 'Level 1', 'level-2': 'Level 2', 'level-3': 'Level 3', 'level-4': 'Level 4',
  'level-5': 'Level 5', 'level-6': 'Level 6', 'level-7': 'Level 7', 'level-8': 'Level 8',
  'non-compliant': 'Non-compliant', unsure: 'Not sure',
};

const DOCUMENTS = [
  { field: 'doc_registration', kind: 'registration', label: 'Company registration document', required: true, hint: 'CIPC registration certificate (CoR14.3) or equivalent.' },
  { field: 'doc_tax', kind: 'tax', label: 'Tax compliance status', required: true, hint: 'SARS tax compliance status PIN letter, not older than 3 months.' },
  { field: 'doc_bbbee', kind: 'bbbee', label: 'B-BBEE certificate or sworn affidavit', required: false, hint: 'Optional, but it counts in evaluation.' },
  { field: 'doc_profile', kind: 'profile', label: 'Company profile or capability statement', required: false, hint: 'References, key equipment and past work.' },
];

const supplierSchema = {
  company_name: { label: 'Registered company name', required: true, max: 200, requiredMessage: 'Enter your registered company name.' },
  trading_name: { label: 'Trading name', max: 200 },
  registration_number: { label: 'Registration number', required: true, max: 20, pattern: COMPANY_REG, patternMessage: 'Enter the CIPC registration number in the format 2020/123456/07.', requiredMessage: 'Enter your CIPC registration number.' },
  csd_number: { label: 'CSD supplier number', max: 20, pattern: CSD, patternMessage: 'CSD numbers start with MAAA followed by 7 digits, for example MAAA0123456.' },
  vat_number: { label: 'VAT number', max: 10, pattern: /^4\d{9}$/, patternMessage: 'South African VAT numbers have 10 digits and start with 4.' },
  bbbee_level: { label: 'B-BBEE level', oneOf: Object.keys(BBBEE_LEVELS) },
  cidb_grading: { label: 'CIDB grading', max: 20 },
  categories: { label: 'Category', type: 'array', required: true, oneOf: Object.keys(SUPPLIER_CATEGORIES), requiredMessage: 'Choose at least one thing you supply.' },
  areas: { label: 'Areas you serve', max: 300 },
  contact_name: { label: 'Contact person', required: true, max: 120, requiredMessage: 'Enter the name of the person we should contact.' },
  contact_role: { label: 'Role', max: 120 },
  email: { label: 'Email address', required: true, type: 'email', max: 200, requiredMessage: 'Enter an email address for the contact person.' },
  phone: { label: 'Phone number', required: true, type: 'phone', max: 30, requiredMessage: 'Enter a phone number for the contact person.' },
  notes: { label: 'Anything else', max: 2000 },
  consent: { label: 'consent', type: 'checkbox', required: true, requiredMessage: 'Tick the box to confirm the details and allow us to assess your application.' },
};

function supplierForm(req, res, { values = {}, errors = {}, status = 200, filesLost = false } = {}) {
  res.status(status).page('pages/supplier-register', {
    title: 'Register as a supplier',
    description: 'Apply to join the Makhuluseni Development Group supplier pool. Upload your registration and tax documents and choose what you supply.',
    values: { categories: [], ...values },
    errors,
    filesLost,
    categories: SUPPLIER_CATEGORIES,
    bbbeeLevels: BBBEE_LEVELS,
    documents: DOCUMENTS,
    maxUploadMb: config.maxUploadMb,
    minPassword: auth.MIN_PASSWORD,
  });
}

router.get('/suppliers/register', (req, res) => supplierForm(req, res));

router.post('/suppliers/register',
  formLimiter,
  uploads.handleUpload(DOCUMENTS.map((d) => d.field)),
  verifyCsrf,
  async (req, res, next) => {
    try {
      if (isBot(req.body)) return res.redirect(303, '/suppliers/register/thanks');
      const { values, errors } = validate(req.body, supplierSchema);
      if (values.csd_number) values.csd_number = values.csd_number.toUpperCase();
      // The application is also the supplier's portal account
      const pwError = auth.passwordError(req.body.password, undefined, { email: values.email });
      if (pwError) errors.password = pwError;
      else if (String(req.body.password) !== String(req.body.confirm || '')) errors.confirm = 'The two passwords don\'t match.';
      if (!errors.email && values.email && db.get().prepare("SELECT 1 FROM suppliers WHERE email = ? COLLATE NOCASE AND password_hash != ''").get(values.email)) {
        errors.email = 'There\'s already a supplier account for this email address. Sign in to the supplier portal instead, or reset your password there.';
      }

      const files = [];
      if (req.uploadError) {
        errors.doc_registration = req.uploadError;
      } else {
        for (const d of DOCUMENTS) {
          const { file, error } = uploads.checkFile(req, d.field, ['pdf', 'jpg', 'png'], { required: d.required, label: d.label });
          if (error) errors[d.field] = error;
          else if (file) files.push({ ...d, file });
        }
      }

      if (Object.keys(errors).length) {
        const hadFiles = Boolean(req.files && Object.keys(req.files).length);
        return supplierForm(req, res, { values, errors, status: 422, filesLost: hadFiles });
      }

      const reference = db.nextReference('S');
      const d = db.get();
      const stored = [];
      let supplierId;
      try {
        d.transaction(() => {
          const info = d.prepare(`INSERT INTO suppliers (reference, company_name, trading_name, registration_number, csd_number, vat_number, bbbee_level, cidb_grading,
            categories, areas, contact_name, contact_role, email, phone, notes_from_supplier, ip_hash, password_hash)
            VALUES (@reference, @company_name, @trading_name, @registration_number, @csd_number, @vat_number, @bbbee_level, @cidb_grading,
            @categories, @areas, @contact_name, @contact_role, @email, @phone, @notes, @ip_hash, @password_hash)`)
            .run({ ...values, reference, categories: JSON.stringify(values.categories), ip_hash: hashIp(req.ip), password_hash: auth.hashPassword(req.body.password) });
          supplierId = info.lastInsertRowid;
          const insDoc = d.prepare(`INSERT INTO supplier_documents (supplier_id, kind, original_name, stored_name, mime, size) VALUES (?, ?, ?, ?, ?, ?)`);
          for (const f of files) {
            const name = uploads.store(f.file, 'private');
            stored.push(name);
            insDoc.run(supplierId, f.kind, uploads.safeOriginalName(f.file.originalname), name, f.file.mime, f.file.size);
          }
        })();
      } catch (err) {
        stored.forEach((n) => uploads.remove(n, 'private'));
        throw err;
      }

      mailer.notifySupplier({
        ...values,
        id: supplierId,
        reference,
        categoryLabels: values.categories.map((c) => SUPPLIER_CATEGORIES[c]).join(', '),
        documentCount: files.length,
      }).catch(() => {});
      // Signed straight in, so they can add the rest of their documents while they wait for approval.
      // (Signing in replaces the session, so the confirmation details are set afterwards.)
      await auth.signIn(req, 'supplierId', supplierId);
      req.session.submitted = { kind: 'supplier', reference, name: values.contact_name, email: values.email, company: values.company_name };
      res.redirect(303, '/suppliers/register/thanks');
    } catch (err) {
      next(err);
    }
  });

router.get('/suppliers/register/thanks', (req, res) => {
  const s = req.session.submitted;
  if (!s || s.kind !== 'supplier') return res.redirect('/suppliers/register');
  res.page('pages/thanks', { title: 'Application received', description: '', submitted: s, noindex: true });
});

module.exports = router;
module.exports.ENQUIRY_TYPES = ENQUIRY_TYPES;
module.exports.SUPPLIER_CATEGORIES = SUPPLIER_CATEGORIES;
module.exports.BBBEE_LEVELS = BBBEE_LEVELS;
module.exports.DOCUMENTS = DOCUMENTS;
