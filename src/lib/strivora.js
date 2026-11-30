'use strict';
/**
 * Client for Strivora, which evaluates the quotes MDG receives online.
 * Strivora reads each quote PDF, checks compliance (CSD, tax, declarations), scores it under the
 * 80/20 or 90/10 preference point system, and ranks the quotes. People review and sign off in
 * Strivora; MDG shows the results and records the award once Strivora's evaluation is signed off.
 *
 * Settings: STRIVORA_URL and STRIVORA_API_KEY (a key created under Strivora > Connections).
 */
const config = require('../config');

class StrivoraError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function isConfigured() {
  return Boolean(config.strivora.url && config.strivora.apiKey);
}

async function call(pathname, { method = 'GET', json, form, raw = false } = {}) {
  if (!isConfigured()) throw new StrivoraError('Strivora is not connected. Set STRIVORA_URL and STRIVORA_API_KEY.');
  const headers = { Authorization: `Bearer ${config.strivora.apiKey}` };
  let body;
  if (json) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  let res;
  try {
    res = await fetch(`${config.strivora.url}/api/v1${pathname}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(config.strivora.timeoutMs),
    });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? 'did not respond in time' : 'could not be reached';
    throw new StrivoraError(`Strivora ${reason} at ${config.strivora.url}. Check that it is running.`);
  }
  if (raw && res.ok) return res;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw new StrivoraError((data && data.error) || `Strivora returned an error (${res.status}).`, res.status);
  return data;
}

/** Creates (or finds) the evaluation for one opportunity. */
function createEvaluation(opp) {
  return call('/evaluations', {
    method: 'POST',
    json: {
      external_ref: `mdg-opportunity-${opp.id}`,
      reference: opp.reference,
      title: opp.title,
      closing_date: String(opp.closes_at || '').slice(0, 10),
      estimate: opp.estimate ?? null,
    },
  });
}

/** Sends one quote PDF. Strivora reads it straight away. */
function sendQuote(evaluationId, quote, pdfBuffer) {
  const form = new FormData();
  form.append('external_ref', quote.reference);
  form.append('bidder_name', quote.company_name);
  form.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), `${quote.reference}.pdf`);
  return call(`/evaluations/${encodeURIComponent(evaluationId)}/bids`, { method: 'POST', form });
}

function getEvaluation(evaluationId) {
  return call(`/evaluations/${encodeURIComponent(evaluationId)}`);
}

function getReport(evaluationId) {
  return call(`/evaluations/${encodeURIComponent(evaluationId)}/report`, { raw: true });
}

module.exports = { isConfigured, createEvaluation, sendQuote, getEvaluation, getReport, StrivoraError };
