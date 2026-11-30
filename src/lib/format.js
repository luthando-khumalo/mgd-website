'use strict';
/** Formatting helpers exposed to templates as `fmt`. Dates are shown in South African time. */

const TZ = 'Africa/Johannesburg';

function parseLocal(iso) {
  if (!iso) return null;
  // Stored values are either 'YYYY-MM-DD HH:MM:SS' (UTC, from SQLite) or 'YYYY-MM-DDTHH:MM' (SAST, entered by admins)
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)) return new Date(iso.replace(' ', 'T') + 'Z');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(iso)) return new Date(iso + '+02:00');
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function date(iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) {
  const d = parseLocal(iso);
  return d ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...opts }).format(d) : '';
}

function dateTime(iso) {
  const d = parseLocal(iso);
  if (!d) return '';
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${day}, ${time}`;
}

function shortDate(iso) {
  return date(iso, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Machine-readable datetime for <time datetime="">. */
function isoAttr(iso) {
  const d = parseLocal(iso);
  return d ? d.toISOString() : '';
}

function isPast(iso) {
  const d = parseLocal(iso);
  return d ? d.getTime() < Date.now() : false;
}

function daysUntil(iso) {
  const d = parseLocal(iso);
  if (!d) return null;
  return Math.ceil((d.getTime() - Date.now()) / 86400000);
}

/** R 214 650.00 (space thousands separator, as used in South African tender documents). */
function rand(n) {
  if (n === null || n === undefined || n === '' || !Number.isFinite(Number(n))) return '';
  const [w, c] = Number(n).toFixed(2).split('.');
  return `R ${w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${c}`;
}

function points(n) {
  return n === null || n === undefined ? '–' : Number(n).toFixed(2);
}

function lines(text) {
  return String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
}

function paragraphs(text) {
  return String(text || '').split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
}

function bytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

module.exports = { date, dateTime, shortDate, isoAttr, isPast, daysUntil, lines, paragraphs, bytes, parseLocal, rand, points };
