'use strict';
/**
 * Client portal (/portal/client).
 * MDG invites the people at a client organisation; they see their organisation's projects:
 * the current stage, progress, key dates, and the updates and site photos MDG posts.
 * Accounts are created by MDG only (Admin → Clients). There is no public sign-up.
 */
const express = require('express');
const db = require('../db');
const uploads = require('../lib/uploads');
const auth = require('../lib/portal-auth');
const portalMail = require('../lib/portal-mail');
const processContent = require('../content/process');
const { verifyCsrf } = require('../lib/security');

const router = express.Router();
const BASE = '/portal/client';

const HEALTH = {
  on_track: { label: 'On track', tone: 'ok' },
  at_risk: { label: 'At risk', tone: 'warn' },
  delayed: { label: 'Delayed', tone: 'bad' },
  complete: { label: 'Complete', tone: 'ok' },
};
const STAGES = processContent.projectStages.map(([name, text]) => ({ name, text }));

/* ---------------- Helpers ---------------- */

function currentUser(req) {
  if (!req.session || !req.session.clientUserId) return null;
  return db.get().prepare(`SELECT u.*, c.name AS client_name FROM client_users u JOIN clients c ON c.id = u.client_id
    WHERE u.id = ? AND u.password_hash != ''`).get(req.session.clientUserId) || null;
}

function requireClient(req, res, next) {
  const user = currentUser(req);
  if (!user) {
    const nextUrl = req.method === 'GET' ? `?next=${encodeURIComponent(req.originalUrl)}` : '';
    return res.redirect(`${BASE}/login${nextUrl}`);
  }
  req.clientUser = user;
  res.locals.clientUser = user;
  next();
}

function page(req, res, view, data = {}) {
  res.locals.portal = 'client';
  res.page(`portal/${view}`, { noindex: true, description: '', HEALTH, STAGES, ...data });
}

function flash(req, message, kind = 'success') {
  req.session.flash = { message, kind };
}

/** Project with the client's own organisation, or null: a client never sees another client's work. */
function ownProject(req, id) {
  return db.get().prepare('SELECT * FROM client_projects WHERE id = ? AND client_id = ?').get(id, req.clientUser.client_id) || null;
}

function updatesFor(projectIds) {
  if (!projectIds.length) return [];
  const d = db.get();
  const updates = d.prepare(`SELECT u.*, p.name AS project_name FROM project_updates u JOIN client_projects p ON p.id = u.project_id
    WHERE u.project_id IN (${projectIds.map(() => '?').join(',')}) ORDER BY u.created_at DESC, u.id DESC`).all(...projectIds);
  const photos = updates.length
    ? d.prepare(`SELECT * FROM update_photos WHERE update_id IN (${updates.map(() => '?').join(',')}) ORDER BY id`).all(...updates.map((u) => u.id))
    : [];
  return updates.map((u) => ({ ...u, photos: photos.filter((p) => p.update_id === u.id) }));
}

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

/* ---------------- Sign in, out, invitations and resets ---------------- */

function loginPage(req, res, data = {}) {
  page(req, res, 'login', { title: 'Client portal sign in', portalName: 'Client portal', action: `${BASE}/login`, forgot: `${BASE}/forgot`, email: '', error: '', next: '', ...data });
}

router.get('/login', (req, res) => {
  if (currentUser(req)) return res.redirect(auth.safeNext(req.query.next, BASE) || BASE);
  loginPage(req, res, { next: auth.safeNext(req.query.next, BASE) });
});

router.post('/login', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().slice(0, 200);
    const user = db.get().prepare('SELECT * FROM client_users WHERE email = ?').get(email);
    const ok = await auth.checkPassword(req.body.password, user && user.password_hash);
    if (!ok) {
      res.status(401);
      return loginPage(req, res, { email, next: auth.safeNext(req.body.next, BASE), error: 'That email and password don\'t match a client account.' });
    }
    await auth.signIn(req, 'clientUserId', user.id);
    db.get().prepare("UPDATE client_users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
    res.redirect(303, auth.safeNext(req.body.next, BASE) || BASE);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', verifyCsrf, (req, res) => {
  delete req.session.clientUserId;
  req.session.save(() => res.redirect(303, `${BASE}/login?signed_out=1`));
});

router.get('/forgot', (req, res) => page(req, res, 'forgot', { title: 'Reset your password', portalName: 'Client portal', action: `${BASE}/forgot`, back: `${BASE}/login`, sent: false, email: '' }));

router.post('/forgot', auth.emailLimiter, verifyCsrf, (req, res) => {
  const email = String(req.body.email || '').trim().slice(0, 200);
  const user = db.get().prepare('SELECT * FROM client_users WHERE email = ?').get(email);
  if (user) {
    // Someone who never accepted their invitation gets a fresh invitation instead
    const kind = user.password_hash ? 'reset' : 'invite';
    const token = auth.createToken(kind, 'client', user.id);
    if (kind === 'reset') portalMail.passwordReset({ to: user.email, name: user.name, token, portal: 'client' }).catch(() => {});
    else portalMail.clientInvite({ user, token }).catch(() => {});
  }
  page(req, res, 'forgot', { title: 'Check your email', portalName: 'Client portal', action: `${BASE}/forgot`, back: `${BASE}/login`, sent: true, email });
});

function setPasswordPage(req, res, token, data = {}) {
  page(req, res, 'set-password', { title: 'Choose your password', portalName: 'Client portal', action: `${BASE}/set-password/${token}`, error: '', valid: true, invite: false, ...data });
}

router.get('/set-password/:token', (req, res) => {
  const t = auth.findToken(req.params.token, 'client');
  if (!t) res.status(410);
  const user = t ? db.get().prepare('SELECT name FROM client_users WHERE id = ?').get(t.account_id) : null;
  setPasswordPage(req, res, req.params.token, { valid: Boolean(t), invite: t && t.kind === 'invite', name: user ? user.name : '' });
});

router.post('/set-password/:token', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const t = auth.findToken(req.params.token, 'client');
    if (!t) {
      res.status(410);
      return setPasswordPage(req, res, req.params.token, { valid: false });
    }
    const user = db.get().prepare('SELECT * FROM client_users WHERE id = ?').get(t.account_id);
    const error = auth.passwordError(req.body.password, req.body.confirm, { email: user.email });
    if (error) {
      res.status(422);
      return setPasswordPage(req, res, req.params.token, { error, invite: t.kind === 'invite', name: user.name });
    }
    db.get().prepare('UPDATE client_users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(req.body.password), user.id);
    auth.useToken(t.id);
    await auth.signIn(req, 'clientUserId', user.id);
    flash(req, t.kind === 'invite' ? `Welcome, ${user.name}. Your account is ready.` : 'Your new password is saved and you\'re signed in.');
    res.redirect(303, BASE);
  } catch (err) {
    next(err);
  }
});

/* ---------------- Signed in ---------------- */

router.use(requireClient);

router.get('/', (req, res) => {
  const projects = db.get().prepare(`SELECT p.*, (SELECT COUNT(*) FROM project_updates u WHERE u.project_id = p.id) AS update_count,
    (SELECT MAX(created_at) FROM project_updates u WHERE u.project_id = p.id) AS last_update
    FROM client_projects p WHERE p.client_id = ? ORDER BY (p.health = 'complete'), p.updated_at DESC`).all(req.clientUser.client_id);
  const recent = updatesFor(projects.map((p) => p.id)).slice(0, 4);
  page(req, res, 'client/dashboard', { title: 'Client portal', projects, recent, tab: 'projects' });
});

router.get('/projects/:id', (req, res, next) => {
  const project = ownProject(req, req.params.id);
  if (!project) return next();
  const updates = updatesFor([project.id]);
  const photoCount = updates.reduce((n, u) => n + u.photos.length, 0);
  page(req, res, 'client/project', { title: project.name, project, updates, photoCount, tab: 'projects' });
});

router.get('/photos/:id', (req, res, next) => {
  const photo = db.get().prepare(`SELECT ph.* FROM update_photos ph JOIN project_updates u ON u.id = ph.update_id
    JOIN client_projects p ON p.id = u.project_id WHERE ph.id = ? AND p.client_id = ?`).get(req.params.id, req.clientUser.client_id);
  if (!photo) return next();
  const p = uploads.resolve(photo.stored_name, 'private');
  if (!p) return next();
  res.setHeader('Content-Type', photo.mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(p);
});

router.get('/account', (req, res) => {
  const colleagues = db.get().prepare("SELECT name, email, last_login_at, password_hash != '' AS active FROM client_users WHERE client_id = ? ORDER BY name").all(req.clientUser.client_id);
  page(req, res, 'client/account', { title: 'Account', colleagues, pwError: '', tab: 'account' });
});

router.post('/account/password', auth.loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const user = db.get().prepare('SELECT * FROM client_users WHERE id = ?').get(req.clientUser.id);
    const colleagues = db.get().prepare("SELECT name, email, last_login_at, password_hash != '' AS active FROM client_users WHERE client_id = ? ORDER BY name").all(req.clientUser.client_id);
    const ok = await auth.checkPassword(req.body.current, user.password_hash);
    const pwError = ok ? auth.passwordError(req.body.password, req.body.confirm, { email: user.email }) : 'Your current password isn\'t right.';
    if (pwError) {
      res.status(422);
      return page(req, res, 'client/account', { title: 'Account', colleagues, pwError, tab: 'account' });
    }
    db.get().prepare('UPDATE client_users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(req.body.password), user.id);
    await auth.signIn(req, 'clientUserId', user.id);
    flash(req, 'Your password is changed.');
    res.redirect(303, `${BASE}/account`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.HEALTH = HEALTH;
module.exports.STAGES = STAGES;
