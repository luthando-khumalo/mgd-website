'use strict';
/**
 * Small, explicit server-side validation. Client-side checks are only for
 * convenience; everything is validated again here.
 */

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
// South African numbers: 0XX XXX XXXX or +27 XX XXX XXXX, spaces/dashes allowed
const PHONE = /^(?:\+27|0)\s?\d{2}[\s-]?\d{3}[\s-]?\d{4}$/;
// CIPC company registration number, e.g. 2020/634102/07
const COMPANY_REG = /^\d{4}\/\d{6}\/\d{2}$/;
// Central Supplier Database number, e.g. MAAA0123456
const CSD = /^MAAA\d{7}$/i;

function clean(v, max = 2000) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) v = v[0];
  return String(v).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

/**
 * schema: { field: { label, required, max, min, pattern, patternMessage, oneOf, type } }
 * Returns { values, errors } where errors is { field: message }.
 */
function validate(body, schema) {
  const values = {};
  const errors = {};
  for (const [field, rule] of Object.entries(schema)) {
    const max = rule.max || 2000;
    if (rule.type === 'array') {
      let arr = body[field];
      if (arr === undefined) arr = [];
      if (!Array.isArray(arr)) arr = [arr];
      arr = arr.map((x) => clean(x, 60)).filter(Boolean);
      if (rule.oneOf) arr = arr.filter((x) => rule.oneOf.includes(x));
      values[field] = [...new Set(arr)];
      if (rule.required && values[field].length === 0) errors[field] = rule.requiredMessage || `Choose at least one ${rule.label.toLowerCase()}.`;
      continue;
    }
    if (rule.type === 'checkbox') {
      values[field] = Boolean(body[field]);
      if (rule.required && !values[field]) errors[field] = rule.requiredMessage || `Tick the box to confirm ${rule.label.toLowerCase()}.`;
      continue;
    }
    const value = clean(body[field], max + 1);
    values[field] = value.slice(0, max);
    if (!value) {
      if (rule.required) errors[field] = rule.requiredMessage || `Enter ${rule.label.toLowerCase()}.`;
      continue;
    }
    if (value.length > max) errors[field] = `${rule.label} must be ${max} characters or fewer.`;
    else if (rule.min && value.length < rule.min) errors[field] = `${rule.label} must be at least ${rule.min} characters.`;
    else if (rule.type === 'email' && !EMAIL.test(value)) errors[field] = 'Enter an email address in the format name@company.co.za.';
    else if (rule.type === 'phone' && !PHONE.test(value)) errors[field] = 'Enter a South African number, for example 073 313 0737 or +27 73 313 0737.';
    else if (rule.pattern && !rule.pattern.test(value)) errors[field] = rule.patternMessage || `${rule.label} is not in the expected format.`;
    else if (rule.oneOf && !rule.oneOf.includes(value)) errors[field] = `Choose a valid ${rule.label.toLowerCase()}.`;
  }
  return { values, errors };
}

module.exports = { validate, clean, EMAIL, PHONE, COMPANY_REG, CSD };
