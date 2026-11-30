'use strict';
/**
 * Admin → Clients: client organisations, their portal users, their projects,
 * and the progress updates and site photos the client sees in the client portal.
 * Mounted inside the admin router, after sign-in is required.
 */
const express = require('express');
const db = require('../db');
const uploads = require('../lib/uploads');
const auth = require('../lib/portal-auth');
const portalMail = require('../lib/portal-mail');
const { imageSize } = require('../lib/image-size');
const { validate } = require('../lib/validate');
const { verifyCsrf } = require('../lib/security');
const { HEALTH, STAGES } = require('./client-portal');

const router = express.Router();
const MAX_PHOTOS = 8;
const PHOTO_MB = 10;

function page(res, view, data = {}) {
  res.page(`admin/${view}`, { noindex: true, description: '', HEALTH, STAGES, ...data }, 'admin/layout');
}

function flash(req, message, kind = 'success') {
  req.session.flash = { message, kind };
}

function loadClient(id) {
  return db.get().prepare('SELECT * FROM clients WHERE id = ?').get(id) || null;
}

function loadProject(clientId, id) {
  return db.get().prepare('SELECT * FROM client_projects WHERE id = ? AND client_id = ?').get(id, clientId) || null;
}

/** Remove the photo files that belong to these update ids (rows go with ON DELETE CASCADE). */
function removePhotoFiles(where, ...params) {
  db.get().prepare(`SELECT ph.stored_name FROM update_photos ph JOIN project_updates u ON u.id = ph.update_id
    JOIN client_projects p ON p.id = u.project_id WHERE ${where}`).all(...params)
    .forEach((ph) => uploads.remove(ph.stored_name, 'private'));
}

function inviteState(user) {
  if (user.password_hash) return { label: 'Active', tone: 'ok' };
  const open = db.get().prepare("SELECT 1 FROM portal_tokens WHERE account_type = 'client' AND account_id = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > datetime('now')").get(user.id);
  return open ? { label: 'Invited', tone: 'warn' } : { label: 'Invitation expired', tone: 'bad' };
}

/* ---------------- Clients ---------------- */

const clientSchema = {
  name: { label: 'Organisation name', required: true, max: 160, requiredMessage: 'Enter the client\'s organisation name.' },
  notes: { label: 'Internal notes', max: 2000 },
};

router.get('/', (req, res) => {
  const rows = db.get().prepare(`SELECT c.*,
      (SELECT COUNT(*) FROM client_users u WHERE u.client_id = c.id) AS user_count,
      (SELECT COUNT(*) FROM client_users u WHERE u.client_id = c.id AND u.password_hash != '') AS active_count,
      (SELECT COUNT(*) FROM client_projects p WHERE p.client_id = c.id) AS project_count,
      (SELECT COUNT(*) FROM client_projects p WHERE p.client_id = c.id AND p.health != 'complete') AS live_count
    FROM clients c ORDER BY c.name`).all();
  page(res, 'clients', { title: 'Clients', rows, values: {}, errors: {} });
});

router.post('/', verifyCsrf, (req, res) => {
  const { values, errors } = validate(req.body, clientSchema);
  if (Object.keys(errors).length) {
    const rows = db.get().prepare('SELECT c.*, 0 AS user_count, 0 AS active_count, 0 AS project_count, 0 AS live_count FROM clients c ORDER BY c.name').all();
    res.status(422);
    return page(res, 'clients', { title: 'Clients', rows, values, errors });
  }
  const info = db.get().prepare('INSERT INTO clients (name, notes) VALUES (?, ?)').run(values.name, values.notes);
  flash(req, `${values.name} added. Now invite the people who should see its projects.`);
  res.redirect(303, `/admin/clients/${info.lastInsertRowid}`);
});

function clientPage(req, res, client, { userValues = {}, userErrors = {}, status = 200 } = {}) {
  const d = db.get();
  const users = d.prepare('SELECT * FROM client_users WHERE client_id = ? ORDER BY name').all(client.id).map((u) => ({ ...u, state: inviteState(u) }));
  const projects = d.prepare(`SELECT p.*, (SELECT COUNT(*) FROM project_updates u WHERE u.project_id = p.id) AS update_count,
    (SELECT MAX(created_at) FROM project_updates u WHERE u.project_id = p.id) AS last_update
    FROM client_projects p WHERE p.client_id = ? ORDER BY (p.health = 'complete'), p.updated_at DESC`).all(client.id);
  res.status(status);
  page(res, 'client', { title: client.name, client, users, projects, userValues, userErrors });
}

router.get('/:id', (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  clientPage(req, res, client);
});

router.post('/:id', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  const { values, errors } = validate(req.body, clientSchema);
  if (Object.keys(errors).length) {
    flash(req, Object.values(errors)[0], 'error');
    return res.redirect(303, `/admin/clients/${client.id}`);
  }
  db.get().prepare('UPDATE clients SET name = ?, notes = ? WHERE id = ?').run(values.name, values.notes, client.id);
  flash(req, 'Client details saved.');
  res.redirect(303, `/admin/clients/${client.id}`);
});

router.post('/:id/delete', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  removePhotoFiles('p.client_id = ?', client.id);
  const d = db.get();
  d.transaction(() => {
    d.prepare("DELETE FROM portal_tokens WHERE account_type = 'client' AND account_id IN (SELECT id FROM client_users WHERE client_id = ?)").run(client.id);
    d.prepare('DELETE FROM clients WHERE id = ?').run(client.id);
  })();
  flash(req, `${client.name}, its portal accounts, projects and photos are deleted.`);
  res.redirect(303, '/admin/clients');
});

/* ---------------- Portal users ---------------- */

const userSchema = {
  name: { label: 'Name', required: true, max: 120, requiredMessage: 'Enter the person\'s name.' },
  email: { label: 'Email address', required: true, type: 'email', max: 200, requiredMessage: 'Enter their email address.' },
};

router.post('/:id/users', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  const { values, errors } = validate(req.body, userSchema);
  if (!errors.email && db.get().prepare('SELECT 1 FROM client_users WHERE email = ?').get(values.email)) {
    errors.email = 'Someone already has a client portal account with this email address.';
  }
  if (Object.keys(errors).length) return clientPage(req, res, client, { userValues: values, userErrors: errors, status: 422 });
  const info = db.get().prepare('INSERT INTO client_users (client_id, name, email) VALUES (?, ?, ?)').run(client.id, values.name, values.email);
  const user = { id: info.lastInsertRowid, ...values };
  const token = auth.createToken('invite', 'client', user.id);
  portalMail.clientInvite({ user, clientName: client.name, token }).catch(() => {});
  flash(req, `Invitation emailed to ${values.email}. The link works for 7 days.`);
  res.redirect(303, `/admin/clients/${client.id}#people`);
});

router.post('/:id/users/:uid/invite', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  const user = client && db.get().prepare('SELECT * FROM client_users WHERE id = ? AND client_id = ?').get(req.params.uid, client.id);
  if (!user) return next();
  const kind = user.password_hash ? 'reset' : 'invite';
  const token = auth.createToken(kind, 'client', user.id);
  if (kind === 'invite') portalMail.clientInvite({ user, clientName: client.name, token }).catch(() => {});
  else portalMail.passwordReset({ to: user.email, name: user.name, token, portal: 'client' }).catch(() => {});
  flash(req, kind === 'invite' ? `New invitation emailed to ${user.email}.` : `Password reset link emailed to ${user.email}.`);
  res.redirect(303, `/admin/clients/${client.id}#people`);
});

router.post('/:id/users/:uid/delete', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  const user = client && db.get().prepare('SELECT * FROM client_users WHERE id = ? AND client_id = ?').get(req.params.uid, client.id);
  if (!user) return next();
  db.get().prepare("DELETE FROM portal_tokens WHERE account_type = 'client' AND account_id = ?").run(user.id);
  db.get().prepare('DELETE FROM client_users WHERE id = ?').run(user.id);
  // Their sessions end on the next request: currentUser() no longer finds them
  flash(req, `${user.name} can no longer sign in to the client portal.`);
  res.redirect(303, `/admin/clients/${client.id}#people`);
});

/* ---------------- Projects ---------------- */

const DATE = { max: 10, pattern: /^\d{4}-\d{2}-\d{2}$/, patternMessage: 'Enter a date.' };
const projectSchema = {
  name: { label: 'Project name', required: true, max: 160, requiredMessage: 'Enter the project name.' },
  reference: { label: 'Contract or order number', max: 60 },
  location: { label: 'Location', max: 160 },
  summary: { label: 'Summary', max: 1000 },
  stage: { label: 'Stage', required: true, oneOf: STAGES.map((s, i) => String(i)) },
  progress: { label: 'Progress', required: true, max: 3, pattern: /^\d{1,3}$/, patternMessage: 'Enter a whole number from 0 to 100.' },
  health: { label: 'Status', required: true, oneOf: Object.keys(HEALTH) },
  starts_on: { label: 'Start date', ...DATE },
  ends_on: { label: 'Planned completion', ...DATE },
  site_contact: { label: 'Site contact', max: 160 },
};

function checkProgress(values, errors) {
  const n = Number(values.progress);
  if (!errors.progress && (n < 0 || n > 100)) errors.progress = 'Enter a whole number from 0 to 100.';
  if (values.starts_on && values.ends_on && values.ends_on < values.starts_on) errors.ends_on = 'Planned completion must be after the start date.';
}

function projectPage(req, res, client, project, { values, errors = {}, updateValues = {}, updateErrors = {}, status = 200 } = {}) {
  const updates = project
    ? db.get().prepare('SELECT * FROM project_updates WHERE project_id = ? ORDER BY created_at DESC, id DESC').all(project.id)
    : [];
  const photos = updates.length
    ? db.get().prepare(`SELECT * FROM update_photos WHERE update_id IN (${updates.map(() => '?').join(',')}) ORDER BY id`).all(...updates.map((u) => u.id))
    : [];
  res.status(status);
  page(res, 'client-project', {
    title: project ? project.name : 'New project',
    client,
    project,
    values: values || (project ? { ...project, stage: String(project.stage), progress: String(project.progress) } : { stage: '0', progress: '0', health: 'on_track' }),
    errors,
    updates: updates.map((u) => ({ ...u, photos: photos.filter((p) => p.update_id === u.id) })),
    updateValues: { stage: project ? String(project.stage) : '0', progress: project ? String(project.progress) : '0', notify: '1', ...updateValues },
    updateErrors,
    maxPhotos: MAX_PHOTOS,
    photoMb: PHOTO_MB,
  });
}

router.get('/:id/projects/new', (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  projectPage(req, res, client, null);
});

router.post('/:id/projects', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  if (!client) return next();
  const { values, errors } = validate(req.body, projectSchema);
  checkProgress(values, errors);
  if (Object.keys(errors).length) return projectPage(req, res, client, null, { values, errors, status: 422 });
  const info = db.get().prepare(`INSERT INTO client_projects (client_id, reference, name, location, summary, stage, progress, health, starts_on, ends_on, site_contact)
    VALUES (@client_id, @reference, @name, @location, @summary, @stage, @progress, @health, @starts_on, @ends_on, @site_contact)`)
    .run({ ...values, client_id: client.id, stage: Number(values.stage), progress: Number(values.progress) });
  flash(req, `${values.name} added. ${client.name}'s portal users can see it now.`);
  res.redirect(303, `/admin/clients/${client.id}/projects/${info.lastInsertRowid}`);
});

router.get('/:id/projects/:pid', (req, res, next) => {
  const client = loadClient(req.params.id);
  const project = client && loadProject(client.id, req.params.pid);
  if (!project) return next();
  projectPage(req, res, client, project);
});

router.post('/:id/projects/:pid', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  const project = client && loadProject(client.id, req.params.pid);
  if (!project) return next();
  const { values, errors } = validate(req.body, projectSchema);
  checkProgress(values, errors);
  if (Object.keys(errors).length) return projectPage(req, res, client, project, { values, errors, status: 422 });
  db.get().prepare(`UPDATE client_projects SET reference = @reference, name = @name, location = @location, summary = @summary, stage = @stage,
    progress = @progress, health = @health, starts_on = @starts_on, ends_on = @ends_on, site_contact = @site_contact, updated_at = datetime('now') WHERE id = @id`)
    .run({ ...values, stage: Number(values.stage), progress: Number(values.progress), id: project.id });
  flash(req, 'Project saved.');
  res.redirect(303, `/admin/clients/${client.id}/projects/${project.id}`);
});

router.post('/:id/projects/:pid/delete', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  const project = client && loadProject(client.id, req.params.pid);
  if (!project) return next();
  removePhotoFiles('p.id = ?', project.id);
  db.get().prepare('DELETE FROM client_projects WHERE id = ?').run(project.id);
  flash(req, `${project.name} and its updates are deleted.`);
  res.redirect(303, `/admin/clients/${client.id}`);
});

/* ---------------- Updates and photos ---------------- */

const updateSchema = {
  title: { label: 'Headline', required: true, max: 160, requiredMessage: 'Give the update a short headline.' },
  body: { label: 'What happened', max: 4000 },
  stage: { label: 'Stage', required: true, oneOf: STAGES.map((s, i) => String(i)) },
  progress: { label: 'Progress', required: true, max: 3, pattern: /^\d{1,3}$/, patternMessage: 'Enter a whole number from 0 to 100.' },
  notify: { label: 'notify', type: 'checkbox' },
};

router.post('/:id/projects/:pid/updates',
  uploads.handleUpload([{ name: 'photos', maxCount: MAX_PHOTOS }], { maxMb: PHOTO_MB }),
  verifyCsrf,
  (req, res, next) => {
    try {
      const client = loadClient(req.params.id);
      const project = client && loadProject(client.id, req.params.pid);
      if (!project) return next();
      const { values, errors } = validate(req.body, updateSchema);
      checkProgress(values, errors);
      let files = [];
      if (req.uploadError) errors.photos = req.uploadError === 'Too many files were attached at once.' ? `Attach up to ${MAX_PHOTOS} photos per update.` : req.uploadError;
      else {
        const checked = uploads.checkFiles(req, 'photos', ['jpg', 'png', 'webp'], { label: 'Each photo' });
        if (checked.error) errors.photos = checked.error;
        files = checked.files;
      }
      if (Object.keys(errors).length) return projectPage(req, res, client, project, { updateValues: values, updateErrors: errors, status: 422 });

      const d = db.get();
      const stored = [];
      let updateId;
      try {
        d.transaction(() => {
          const info = d.prepare('INSERT INTO project_updates (project_id, title, body, stage, progress, author) VALUES (?, ?, ?, ?, ?, ?)')
            .run(project.id, values.title, values.body, Number(values.stage), Number(values.progress), res.locals.admin.name || '');
          updateId = info.lastInsertRowid;
          const ins = d.prepare('INSERT INTO update_photos (update_id, stored_name, mime, size, width, height) VALUES (?, ?, ?, ?, ?, ?)');
          for (const f of files) {
            const name = uploads.store(f, 'private');
            stored.push(name);
            const { width, height } = imageSize(f.buffer);
            ins.run(updateId, name, f.mime, f.size, width, height);
          }
          // The project moves to the stage and progress reported in its latest update
          d.prepare("UPDATE client_projects SET stage = ?, progress = ?, updated_at = datetime('now') WHERE id = ?")
            .run(Number(values.stage), Number(values.progress), project.id);
        })();
      } catch (err) {
        stored.forEach((n) => uploads.remove(n, 'private'));
        throw err;
      }

      let notified = 0;
      if (values.notify) {
        const users = d.prepare("SELECT * FROM client_users WHERE client_id = ? AND password_hash != ''").all(client.id);
        notified = users.length;
        const fresh = loadProject(client.id, project.id);
        portalMail.projectUpdate({ users, project: fresh, update: { title: values.title, photoCount: files.length } }).catch(() => {});
      }
      flash(req, `Update posted${files.length ? ` with ${files.length} ${files.length === 1 ? 'photo' : 'photos'}` : ''}.${notified ? ` ${notified} ${notified === 1 ? 'person was' : 'people were'} emailed.` : ''}`);
      res.redirect(303, `/admin/clients/${client.id}/projects/${project.id}#update-${updateId}`);
    } catch (err) {
      next(err);
    }
  });

router.post('/:id/projects/:pid/updates/:uid/delete', verifyCsrf, (req, res, next) => {
  const client = loadClient(req.params.id);
  const project = client && loadProject(client.id, req.params.pid);
  const update = project && db.get().prepare('SELECT * FROM project_updates WHERE id = ? AND project_id = ?').get(req.params.uid, project.id);
  if (!update) return next();
  removePhotoFiles('u.id = ?', update.id);
  db.get().prepare('DELETE FROM project_updates WHERE id = ?').run(update.id);
  flash(req, 'Update and its photos deleted.');
  res.redirect(303, `/admin/clients/${client.id}/projects/${project.id}`);
});

router.get('/photos/:photo', (req, res, next) => {
  const ph = db.get().prepare('SELECT * FROM update_photos WHERE id = ?').get(req.params.photo);
  const p = ph && uploads.resolve(ph.stored_name, 'private');
  if (!p) return next();
  res.setHeader('Content-Type', ph.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(p);
});

module.exports = router;
module.exports.MAX_PHOTOS = MAX_PHOTOS;
