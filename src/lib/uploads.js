'use strict';
/**
 * File uploads.
 * Files are held in memory by multer, checked by size AND by their actual
 * content (magic bytes, not the extension or the browser's MIME type), then
 * written to disk under a random name.
 *
 *  uploads/private/  supplier documents, downloadable only by signed-in admins
 *  uploads/public/   project photos and RFQ documents, served at /media/<name>
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const config = require('../config');

const PRIVATE_DIR = path.join(config.uploadDir, 'private');
const PUBLIC_DIR = path.join(config.uploadDir, 'public');

function ensureDirs() {
  fs.mkdirSync(PRIVATE_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

const SIGNATURES = {
  pdf: { mime: 'application/pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  png: { mime: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { mime: 'image/webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};

function sniff(buffer, allowed) {
  for (const ext of allowed) {
    if (SIGNATURES[ext].test(buffer)) return { ext, mime: SIGNATURES[ext].mime };
  }
  return null;
}

/** Fields are names (one file each) or { name, maxCount } for several. */
function memoryUpload(fields, maxMb) {
  const specs = fields.map((f) => (typeof f === 'string' ? { name: f, maxCount: 1 } : f));
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb * 1024 * 1024, files: specs.reduce((n, f) => n + f.maxCount, 0), fields: 60, fieldSize: 20000 },
  }).fields(specs);
}

/** Wrap multer so size/count errors become friendly form errors instead of a 500. */
function handleUpload(fields, { maxMb = config.maxUploadMb } = {}) {
  const mw = memoryUpload(fields, maxMb);
  return (req, res, next) => {
    mw(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        req.uploadError = err.code === 'LIMIT_FILE_SIZE'
          ? `Each file must be ${maxMb} MB or smaller.`
          : (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')
            ? 'Too many files were attached at once.'
            : 'The upload could not be read. Check the files and try again.';
        req.files = {};
        req.body = req.body || {};
        return next();
      }
      return next(err);
    });
  };
}

/** Validate an uploaded file. Returns { file, error }. */
function checkFile(req, field, allowed, { required = false, label = 'File' } = {}) {
  const file = req.files && req.files[field] && req.files[field][0];
  if (!file || !file.size) {
    return required ? { error: `Attach the ${label.toLowerCase()}.` } : {};
  }
  const kind = sniff(file.buffer, allowed);
  if (!kind) {
    const names = allowed.map((a) => a.toUpperCase()).join(', ').replace(/, ([^,]*)$/, ' or $1');
    return { error: `${label} must be a ${names} file.` };
  }
  return { file: { ...file, ext: kind.ext, mime: kind.mime } };
}

/** Validate several files sent under one field. Returns { files, error }. */
function checkFiles(req, field, allowed, { label = 'Each file' } = {}) {
  const list = ((req.files && req.files[field]) || []).filter((f) => f.size);
  const files = [];
  for (const file of list) {
    const kind = sniff(file.buffer, allowed);
    if (!kind) {
      const names = allowed.map((a) => a.toUpperCase()).join(', ').replace(/, ([^,]*)$/, ' or $1');
      return { files: [], error: `${label} must be a ${names} file. "${safeOriginalName(file.originalname)}" isn't.` };
    }
    files.push({ ...file, ext: kind.ext, mime: kind.mime });
  }
  return { files };
}

function store(file, visibility = 'private') {
  ensureDirs();
  const name = `${crypto.randomBytes(16).toString('hex')}.${file.ext}`;
  const dir = visibility === 'public' ? PUBLIC_DIR : PRIVATE_DIR;
  fs.writeFileSync(path.join(dir, name), file.buffer, { mode: 0o640 });
  return name;
}

const SAFE_NAME = /^[a-f0-9]{32}\.(pdf|png|jpg|webp)$/;

function resolve(name, visibility = 'private') {
  if (!SAFE_NAME.test(name)) return null;
  const p = path.join(visibility === 'public' ? PUBLIC_DIR : PRIVATE_DIR, name);
  return fs.existsSync(p) ? p : null;
}

function read(name, visibility = 'private') {
  const p = resolve(name, visibility);
  return p ? fs.readFileSync(p) : null;
}

function remove(name, visibility = 'private') {
  const p = resolve(name, visibility);
  if (p) fs.rmSync(p, { force: true });
}

function safeOriginalName(name) {
  return String(name || 'document').replace(/[^\w.\- ()]+/g, '_').slice(0, 120);
}

module.exports = { handleUpload, checkFile, checkFiles, sniff, store, resolve, read, remove, ensureDirs, safeOriginalName, PUBLIC_DIR, PRIVATE_DIR };
