'use strict';
/**
 * Email notifications. With SMTP configured, sends through nodemailer.
 * Without it (local development, tests), messages are logged instead so
 * nothing is silently lost. Sending never blocks or fails a form submission:
 * the record is already in the database.
 */
const nodemailer = require('nodemailer');
const config = require('../config');
const company = require('../content/company');

let transport;
function getTransport() {
  if (transport !== undefined) return transport;
  if (!config.mail.host) {
    transport = null;
    return transport;
  }
  transport = nodemailer.createTransport({
    host: config.mail.host,
    port: config.mail.port,
    secure: config.mail.secure,
    auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
  });
  return transport;
}

const outbox = []; // last few messages, for tests and the dev log

async function send({ to, subject, text, replyTo }) {
  const msg = { from: config.mail.from, to, subject, text, replyTo };
  outbox.push(msg);
  if (outbox.length > 20) outbox.shift();
  const t = getTransport();
  if (!t) {
    if (!config.isTest) console.log(`[mail:not-configured] To: ${to} | ${subject}`);
    return { logged: true };
  }
  try {
    return await t.sendMail(msg);
  } catch (err) {
    console.error('[mail:error]', err.message);
    return { error: err.message };
  }
}

function lines(obj) {
  return Object.entries(obj)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

async function notifyEnquiry(e) {
  const subject = `New ${e.typeLabel.toLowerCase()} – ${e.reference} – ${e.name}`;
  const text = `${lines({
    Reference: e.reference,
    Type: e.typeLabel,
    Name: e.name,
    Company: e.company,
    Email: e.email,
    Phone: e.phone,
    'Project location': e.location,
    'Opportunity reference': e.opportunity_ref,
  })}\n\n${e.message}\n\nOpen in admin: ${config.siteUrl}/admin/enquiries/${e.id}`;
  await send({ to: config.mail.notify, subject, text, replyTo: e.email });
  if (config.mail.sendAcknowledgements) {
    await send({
      to: e.email,
      subject: `We've received your enquiry (${e.reference})`,
      text: `Hello ${e.name},\n\nThank you for contacting ${company.name}. Your reference is ${e.reference}. We reply to most enquiries within two working days.\n\nIf you need to add anything, reply to this email and keep the reference in the subject line.\n\n${company.legalName}\n${company.phone.display}\n${company.email}`,
      replyTo: company.email,
    });
  }
}

async function notifySupplier(s) {
  const subject = `New supplier application – ${s.reference} – ${s.company_name}`;
  const text = `${lines({
    Reference: s.reference,
    Company: s.company_name,
    'Trading as': s.trading_name,
    'Registration no.': s.registration_number,
    'CSD no.': s.csd_number,
    Categories: s.categoryLabels,
    Contact: `${s.contact_name}${s.contact_role ? ` (${s.contact_role})` : ''}`,
    Email: s.email,
    Phone: s.phone,
    Documents: s.documentCount,
  })}\n\nReview in admin: ${config.siteUrl}/admin/suppliers/${s.id}`;
  await send({ to: config.mail.notify, subject, text, replyTo: s.email });
  if (config.mail.sendAcknowledgements) {
    await send({
      to: s.email,
      subject: `Supplier application received (${s.reference})`,
      text: `Hello ${s.contact_name},\n\nThank you for applying to join the ${company.name} supplier pool. Your reference is ${s.reference}.\n\nWe review the pool every quarter and will contact you with the outcome. We never charge a fee to register as a supplier.\n\n${company.legalName}`,
      replyTo: company.email,
    });
  }
}

module.exports = { send, notifyEnquiry, notifySupplier, outbox };
