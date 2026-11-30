'use strict';
/**
 * Builds the single PDF sent to Strivora for a quote: the supplier's quote document first,
 * then the compliance documents from their vault (as on file at the closing time).
 * The quote stays first so Strivora reads its forms and price before anything else.
 * Images (JPG/PNG) become pages. A document that can't be merged (for example a
 * password-protected PDF) is left out and listed, so the evaluator knows to ask for it.
 */
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const uploads = require('./uploads');
const compliance = require('./compliance');
const fmt = require('./format');

const A4 = [595.28, 841.89];

async function appendPdf(pack, bytes) {
  const src = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = await pack.copyPages(src, src.getPageIndices());
  pages.forEach((p) => pack.addPage(p));
}

async function appendImage(pack, bytes, mime) {
  const img = mime === 'image/png' ? await pack.embedPng(bytes) : await pack.embedJpg(bytes);
  const page = pack.addPage(A4);
  const margin = 36;
  const scale = Math.min((A4[0] - margin * 2) / img.width, (A4[1] - margin * 2) / img.height, 1);
  const w = img.width * scale;
  const h = img.height * scale;
  page.drawImage(img, { x: (A4[0] - w) / 2, y: (A4[1] - h) / 2, width: w, height: h });
}

async function addDivider(pack, font, bold, title, lines) {
  const page = pack.addPage(A4);
  page.drawText('Compliance documents from the MDG supplier portal', { x: 56, y: 760, size: 10, font, color: rgb(0.35, 0.37, 0.4) });
  page.drawText(title, { x: 56, y: 730, size: 18, font: bold, color: rgb(0.1, 0.12, 0.15) });
  lines.forEach((line, i) => page.drawText(line, { x: 56, y: 700 - i * 18, size: 11, font, color: rgb(0.2, 0.22, 0.25) }));
}

/**
 * @param {Buffer} quotePdf the supplier's quote document
 * @param {{ supplier_id: number|null }} quote
 * @param {{ closes_at: string }} opportunity
 * @returns {Promise<{ buffer: Buffer, included: string[], skipped: string[] }>}
 */
async function build(quotePdf, quote, opportunity) {
  if (!quote.supplier_id) return { buffer: quotePdf, included: [], skipped: [] };
  const docs = compliance.documentsAt(quote.supplier_id, fmt.parseLocal(opportunity.closes_at));
  if (!docs.length) return { buffer: quotePdf, included: [], skipped: [] };

  const pack = await PDFDocument.create();
  await appendPdf(pack, quotePdf);
  const font = await pack.embedFont(StandardFonts.Helvetica);
  const bold = await pack.embedFont(StandardFonts.HelveticaBold);

  const included = [];
  const skipped = [];
  const contents = [];
  const parts = [];
  for (const { type, doc } of docs) {
    const bytes = uploads.read(doc.stored_name, 'private');
    if (bytes) parts.push({ type, doc, bytes });
    else skipped.push(type.label);
  }
  for (const { type, doc } of parts) {
    const until = compliance.validUntil(type, doc);
    contents.push(`${type.label}${until ? `, valid until ${fmt.date(until)}` : ''}`);
  }
  await addDivider(pack, font, bold, 'Supplier compliance documents', [
    'The documents below were on file in the supplier portal at the closing time.',
    '',
    ...contents.map((c, i) => `${i + 1}.  ${c}`),
  ]);
  for (const { type, doc, bytes } of parts) {
    try {
      const before = pack.getPageCount();
      try {
        if (doc.mime === 'application/pdf') await appendPdf(pack, bytes);
        else await appendImage(pack, bytes, doc.mime);
        included.push(type.label);
      } catch (err) {
        // Remove any pages half-added for this document
        while (pack.getPageCount() > before) pack.removePage(pack.getPageCount() - 1);
        throw err;
      }
    } catch {
      skipped.push(type.label);
    }
  }
  if (!included.length) return { buffer: quotePdf, included, skipped };
  return { buffer: Buffer.from(await pack.save()), included, skipped };
}

module.exports = { build };
