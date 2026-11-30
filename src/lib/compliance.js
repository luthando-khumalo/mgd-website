'use strict';
/**
 * Supplier compliance vault: which documents MDG keeps on file, how long each stays valid,
 * and the status of each one for a supplier.
 *
 * validity:
 *   'expires' — the document carries its own expiry date (tax PIN, B-BBEE, CIDB, COIDA, insurance)
 *   'issued'  — valid for `months` from the date it was issued (CSD report, bank letter)
 *   'none'    — doesn't expire (CIPC registration, company profile)
 */
const db = require('../db');
const fmt = require('./format');

const DOC_TYPES = [
  { kind: 'csd', label: 'CSD registration report', short: 'CSD report', required: true, validity: 'issued', months: 3,
    hint: 'Your full Central Supplier Database report, printed in the last 3 months.' },
  { kind: 'tax', label: 'Tax compliance status (SARS PIN letter)', short: 'Tax compliance', required: true, validity: 'expires',
    hint: 'The SARS letter showing your PIN and its expiry date.' },
  { kind: 'registration', label: 'Company registration (CIPC)', short: 'CIPC registration', required: true, validity: 'none',
    hint: 'CoR14.3 or the equivalent registration certificate.' },
  { kind: 'bbbee', label: 'B-BBEE certificate or sworn affidavit', short: 'B-BBEE', required: false, validity: 'expires',
    hint: 'Valid for 12 months. It counts towards specific-goal points.' },
  { kind: 'bank', label: 'Bank confirmation letter', short: 'Bank letter', required: false, validity: 'issued', months: 3,
    hint: 'Stamped by your bank, not older than 3 months. Needed before MDG can pay you.' },
  { kind: 'cidb', label: 'CIDB registration', short: 'CIDB', required: false, validity: 'expires',
    hint: 'For contractors. Shows your grading.' },
  { kind: 'coida', label: 'COIDA letter of good standing', short: 'COIDA', required: false, validity: 'expires',
    hint: 'Needed before your team works on an MDG site.' },
  { kind: 'insurance', label: 'Public liability insurance', short: 'Insurance', required: false, validity: 'expires',
    hint: 'The schedule showing your cover and renewal date.' },
  { kind: 'profile', label: 'Company profile', short: 'Company profile', required: false, validity: 'none',
    hint: 'Capability, key plant and references.' },
];
const BY_KIND = Object.fromEntries(DOC_TYPES.map((t) => [t.kind, t]));

/** Documents included in the bid pack sent to Strivora, in this order. */
const PACK_KINDS = ['csd', 'tax', 'registration', 'bbbee', 'cidb'];

const STATUS = {
  current: { label: 'Current', tone: 'ok' },
  expiring: { label: 'Expires soon', tone: 'warn' },
  expired: { label: 'Expired', tone: 'bad' },
  needs_date: { label: 'Date needed', tone: 'warn' },
  missing: { label: 'Missing', tone: 'bad' },
  optional: { label: 'Not on file', tone: 'muted' },
};

const WARN_DAYS = 30;

function todayIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(now); // YYYY-MM-DD
}

function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

/** The date a document stops being valid, or '' when it doesn't expire or the date isn't known. */
function validUntil(type, doc) {
  if (type.validity === 'expires') return doc.expires_on || '';
  if (type.validity === 'issued') return doc.issued_on ? addMonths(doc.issued_on, type.months) : '';
  return '';
}

/** Status of one document (or none) of the given type. */
function statusOf(type, doc, now = new Date()) {
  if (!doc) return { status: type.required ? 'missing' : 'optional', until: '', daysLeft: null };
  if (type.validity === 'none') return { status: 'current', until: '', daysLeft: null };
  const until = validUntil(type, doc);
  if (!until) return { status: 'needs_date', until: '', daysLeft: null };
  const daysLeft = daysBetween(todayIso(now), until);
  if (daysLeft < 0) return { status: 'expired', until, daysLeft };
  if (daysLeft <= WARN_DAYS) return { status: 'expiring', until, daysLeft };
  return { status: 'current', until, daysLeft };
}

function currentDocuments(supplierId) {
  return db.get().prepare(`SELECT * FROM supplier_documents WHERE supplier_id = ? AND replaced_at IS NULL ORDER BY created_at DESC, id DESC`).all(supplierId);
}

/** The vault for one supplier: every document type with its current document and status. */
function vault(supplierId, now = new Date()) {
  const docs = currentDocuments(supplierId);
  const items = DOC_TYPES.map((type) => {
    const doc = docs.find((d) => d.kind === type.kind) || null;
    return { type, doc, ...statusOf(type, doc, now) };
  });
  const required = items.filter((i) => i.type.required);
  const problems = items.filter((i) => ['missing', 'expired', 'needs_date'].includes(i.status) && (i.type.required || i.doc));
  const soon = items.filter((i) => i.status === 'expiring');
  const nextExpiry = items.filter((i) => i.until && i.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0] || null;
  return {
    items,
    requiredTotal: required.length,
    requiredOk: required.filter((i) => ['current', 'expiring'].includes(i.status)).length,
    problems,
    soon,
    nextExpiry,
    compliant: problems.filter((i) => i.type.required).length === 0,
  };
}

/** One-line summary of what's wrong, for banners and emails. */
function describe(item) {
  const name = item.type.short;
  if (item.status === 'missing') return `${name}: not on file`;
  if (item.status === 'expired') return `${name}: expired on ${fmt.date(item.until)}`;
  if (item.status === 'needs_date') return `${name}: add the ${item.type.validity === 'issued' ? 'issue' : 'expiry'} date`;
  if (item.status === 'expiring') return `${name}: expires on ${fmt.date(item.until)} (${item.daysLeft === 0 ? 'today' : `${item.daysLeft} ${item.daysLeft === 1 ? 'day' : 'days'}`})`;
  return `${name}: current`;
}

/**
 * The version of each pack document the supplier had on file at a moment (the closing time):
 * the latest uploaded before it, even if it has since been replaced.
 */
function documentsAt(supplierId, moment) {
  const cutoff = moment.getTime();
  const all = db.get().prepare('SELECT * FROM supplier_documents WHERE supplier_id = ? ORDER BY created_at DESC, id DESC').all(supplierId);
  const out = [];
  for (const kind of PACK_KINDS) {
    const doc = all.find((d) => d.kind === kind && Date.parse(`${d.created_at.replace(' ', 'T')}Z`) <= cutoff);
    if (doc) out.push({ type: BY_KIND[kind], doc });
  }
  return out;
}

module.exports = { DOC_TYPES, BY_KIND, PACK_KINDS, STATUS, WARN_DAYS, vault, statusOf, validUntil, describe, documentsAt, todayIso, addMonths };
