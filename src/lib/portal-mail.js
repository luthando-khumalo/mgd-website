'use strict';
/** Emails sent by the client and supplier portals. Plain text, from the site's normal sender. */
const config = require('../config');
const company = require('../content/company');
const mailer = require('./mailer');

const sign = `\n\n${company.shortName || 'MDG'}\n${company.legalName}\n${company.phone || ''}`.trimEnd();

function clientInvite({ user, clientName, token, invitedBy }) {
  return mailer.send({
    to: user.email,
    subject: `Your ${company.shortName || 'MDG'} client portal account`,
    text: `Hello ${user.name},

${invitedBy || company.legalName} has set up a client portal account for you${clientName ? ` at ${clientName}` : ''}. In the portal you can follow your project's progress, see each stage, and view the site photos our team posts.

Choose your password here (the link works once and expires in 7 days):
${config.siteUrl}/portal/client/set-password/${token}

After that, sign in at ${config.siteUrl}/portal/client.${sign}`,
  });
}

function passwordReset({ to, name, token, portal }) {
  const label = portal === 'client' ? 'client portal' : 'supplier portal';
  return mailer.send({
    to,
    subject: `Reset your ${company.shortName || 'MDG'} ${label} password`,
    text: `Hello ${name},

Someone asked to reset the password for this email address on the ${company.shortName || 'MDG'} ${label}. If that was you, choose a new password here (the link works once and expires in 2 hours):
${config.siteUrl}/portal/${portal}/set-password/${token}

If you didn't ask, ignore this email. Your password hasn't changed.${sign}`,
  });
}

function supplierApproved(s) {
  return mailer.send({
    to: s.email,
    subject: `You're an approved ${company.shortName || 'MDG'} supplier`,
    text: `Hello ${s.contact_name},

${s.company_name} (${s.reference}) is now an approved supplier. You can quote online on any open request for quotation:
${config.siteUrl}/opportunities

Keep your compliance documents current in the supplier portal. We attach them to every quote you submit, and we'll remind you before any of them expires:
${config.siteUrl}/portal/supplier/documents${sign}`,
  });
}

function complianceReminder(s, lines) {
  return mailer.send({
    to: s.email,
    subject: `Compliance documents to update – ${s.company_name}`,
    text: `Hello ${s.contact_name},

These documents in your ${company.shortName || 'MDG'} supplier portal need attention:

${lines.map((l) => `- ${l}`).join('\n')}

Quotes are evaluated with the documents on file at the closing time, so an expired document can make a quote non-responsive. Upload the new version here:
${config.siteUrl}/portal/supplier/documents${sign}`,
  });
}

function projectUpdate({ users, project, update }) {
  return Promise.all(users.map((u) => mailer.send({
    to: u.email,
    subject: `Progress update: ${project.name}`,
    text: `Hello ${u.name},

There's a new update on ${project.name}: "${update.title}". The project is ${project.progress}% complete.

See the update${update.photoCount ? ` and ${update.photoCount} new ${update.photoCount === 1 ? 'photo' : 'photos'}` : ''} in your client portal:
${config.siteUrl}/portal/client/projects/${project.id}${sign}`,
  })));
}

module.exports = { clientInvite, passwordReset, supplierApproved, complianceReminder, projectUpdate };
