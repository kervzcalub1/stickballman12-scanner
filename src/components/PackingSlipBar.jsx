// The packing-slip strip on the eBay Orders tab (docs/context/ebay-packing-slips.md): the ticked
// orders → one 4 x 6 in slip each, in ONE PDF that is saved (never printed from here). The
// server reads the orders from eBay when the button is pressed — that is where the buyer's
// address comes from — and the PDF is built in the browser (src/lib/packingSlip.js).
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { FormModal } from './common.jsx';
import { packingSlipFileName, packingSlipPdf, couponShown, slipPageCounts, slipGaps, applySlipEdits, unprintableEdits, MAX_SLIPS, SLIP_LIMITS } from '../lib/packingSlip.js';

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// orderIds() is called on click, so it always reads the ticks as they are now.
export function PackingSlipBar({ picked, orderIds, onSignOut, onDialog }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [settings, setSettings] = useState(null);   // the open settings form
  const [fill, setFill] = useState(null);           // { r, gaps }: shoes with a SKU / size to type before the PDF is made
  const over = picked > MAX_SLIPS;
  // One of the two forms is open: the page is told, so its "?" guide closes (docs/context/page-guide.md).
  const dialogOpen = !!fill || !!settings;
  useEffect(() => { onDialog?.(dialogOpen); }, [dialogOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step 1: read the orders from eBay. If any shoe has no SKU or no size (or a SKU we are not
  // sure of), stop and ask — the person types what is missing, THEN the PDF is made.
  async function go() {
    setBusy(true); setErr(''); setNote('');
    try {
      const r = await api.ebayPackingSlips(orderIds());
      if (!r.slips?.length) throw new Error(`eBay returned none of those orders${r.missing?.length ? ` (${r.missing.join(', ')})` : ''}. Nothing was made.`);
      const gaps = slipGaps(r.slips);
      if (gaps.length) { setFill({ r, gaps }); return; }
      await make(r, r.slips);
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      setErr(e.message || 'Couldn’t make the packing slips.');
    } finally { setBusy(false); }
  }
  // Step 2: build and save the PDF, and say what a person still has to look at.
  async function make(r, slips) {
    const now = new Date();
    const { doc, pages } = await packingSlipPdf(slips, r.settings, { now });
    save(doc.output('blob'), packingSlipFileName(now));
    const parts = [`${slips.length} slip${slips.length === 1 ? '' : 's'} made${couponShown(r.settings) ? '' : ' — no coupon on them (it is switched off)'}.`];
    // A long order runs onto a second page: say so, or the stack looks one sheet too tall.
    const sheets = slipPageCounts(pages).filter(([, n]) => n > 1);
    if (sheets.length) parts.push(`${pages.length} pages in the PDF — more than one for: ${sheets.map(([id, n]) => `${id} (${n} pages)`).join(', ')}.`);
    if (r.missing?.length) parts.push(`eBay did not return ${r.missing.length}: ${r.missing.join(', ')}.`);
    const cancelled = slips.filter((s) => s.cancelled).map((s) => s.order_id);
    if (cancelled.length) parts.push(`Cancelled on eBay, check before packing: ${cancelled.join(', ')}.`);
    setNote(parts.join(' '));
    // What a person must look at before the slip goes in a box — named per order, in red.
    const warn = slips.filter((s) => s.problems?.length).map((s) => `${s.order_id}: ${s.problems.join('; ')}.`);
    if (warn.length) setErr(`Check ${warn.length === 1 ? 'this slip' : 'these slips'} — ${warn.join(' ')}`);
  }
  async function makeFilled(values) {
    const { r, gaps } = fill;
    // Something the printer can't print exactly as typed is said here, before any PDF exists.
    const bad = unprintableEdits(values);
    if (bad.length) {
      const [orderId, line] = bad[0].split(':');
      const g = gaps.find((x) => x.order_id === orderId && String(x.line) === line);
      throw new Error(`The ${bad[0].endsWith(':sku') ? 'SKU' : 'size'} for ${orderId}${g ? ` (${g.title})` : ''} has characters the label printer can’t print — use plain letters, numbers and dashes.`);
    }
    await make(r, applySlipEdits(r.slips, values));
    setFill(null);
  }
  async function openSettings() {
    setErr('');
    try {
      const r = await api.ebaySlipSettings();
      setSettings({ ...r.settings, version: r.version });
      if (r.damaged) setErr('The saved slip settings couldn’t be read — these are the starting values. Check them and press Save.');
    }
    catch (e) { if (e.unauthorized) return onSignOut?.(); setErr(e.message || 'Couldn’t load the slip settings.'); }
  }
  async function saveSettings(v) {
    await api.ebaySlipSettingsSave({
      storeName: settings.storeName, storeUrl: settings.storeUrl, shipFrom: v.shipFrom,
      coupon: { on: v.on === 'yes', headline: v.headline, code: v.code, qrUrl: v.qrUrl, link: v.link, note: v.note },
    }, settings.version);
    setSettings(null); setNote('Slip settings saved — the next slips use them.');
  }

  return (
    <div className="pk-bar ps-bar" data-slip-bar="">
      <span className="muted xs" data-slip-count="">{picked ? `Packing slips for the ${picked} ticked order${picked === 1 ? '' : 's'}` : 'Tick orders to make their packing slips'}</span>
      <span className="pk-grow" />
      <button type="button" className="btn ghost sm" onClick={openSettings}>Coupon &amp; slip settings</button>
      <button type="button" className="btn primary sm" disabled={!picked || busy || over} onClick={go}>{busy ? 'Reading from eBay…' : `Download packing slips (${picked})`}</button>
      {over && <div className="error xs pk-err" role="alert">At most {MAX_SLIPS} orders at a time — untick {picked - MAX_SLIPS}.</div>}
      {err && <div className="error xs pk-err" role="alert">{err}</div>}
      {note && <div className="xs pk-err ps-done" role="status">{note}</div>}
      <p className="muted xs pk-note">A 4 × 6 in PDF, one order per page (an order with many shoes runs onto more): ship to, order #, each shoe with its SKU and size, the totals, and the store coupon. The address is read from eBay when you press the button. If a shoe has no SKU or size, you are asked to type it first.</p>
      {fill && (
        <FormModal title="Fill in what’s missing" submitLabel={`Make ${fill.r.slips.length} slip${fill.r.slips.length === 1 ? '' : 's'}`}
          message={`${fill.gaps.length} shoe${fill.gaps.length === 1 ? ' has' : 's have'} no SKU or size from eBay or Shopify${fill.r.copyFailed ? ' (Shopify’s listings couldn’t be read just now, so some SKUs are only the listing’s number)' : ''}. Type what you know — it is printed on the slip. Leave a box empty and that slip prints “-” and is listed to check.`}
          fields={fill.gaps.flatMap((g) => [
            ...(g.need.sku ? [{ name: `${g.order_id}:${g.line}:sku`, label: `SKU — ${g.order_id} · ${g.title}${g.size ? ` · size ${g.size}` : ''}`, value: g.sku, maxLength: 40, placeholder: 'the code on the box, e.g. DD1391-100', hint: g.sku ? 'This is the listing’s own number, not checked. Replace it with the code on the box. Left as it is, the slip is listed to check; emptied, it prints “-”.' : undefined }] : []),
            ...(g.need.size ? [{ name: `${g.order_id}:${g.line}:size`, label: `Size — ${g.order_id} · ${g.title}${g.sku ? ` · ${g.sku}` : ''}`, value: '', maxLength: 40, placeholder: 'e.g. 10.5 or 8.5W' }] : []),
          ])}
          onSubmit={makeFilled} onClose={() => { setFill(null); setNote('No slips were made — the form was closed.'); }} />
      )}
      {settings && (
        <FormModal title="Coupon & slip settings" submitLabel="Save"
          message="Printed on every packing slip. The coupon has no “valid until” date on the slip — switch it off here when it ends."
          fields={[
            { name: 'on', label: 'Print the coupon', type: 'select', value: settings.coupon.on ? 'yes' : 'no', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No — slips without a coupon' }] },
            { name: 'headline', label: 'Headline', value: settings.coupon.headline, maxLength: SLIP_LIMITS.headline, placeholder: 'Extra $10 off' },
            { name: 'code', label: 'Coupon code', value: settings.coupon.code, maxLength: SLIP_LIMITS.code },
            { name: 'qrUrl', label: 'QR code opens this link', value: settings.coupon.qrUrl, maxLength: SLIP_LIMITS.qrUrl, hint: `The coupon’s own page on eBay, at most ${SLIP_LIMITS.qrUrl} characters. Blank = no QR code.` },
            { name: 'link', label: 'Short link printed under the code', value: settings.coupon.link, maxLength: SLIP_LIMITS.link, placeholder: 'https://ebay.us/…' },
            { name: 'note', label: 'Small print', value: settings.coupon.note, maxLength: SLIP_LIMITS.note },
            { name: 'shipFrom', label: `Ship from (up to ${SLIP_LIMITS.shipFromLines} lines)`, type: 'textarea', rows: 4, value: settings.shipFrom, maxLength: 400, required: true },
          ]}
          onSubmit={saveSettings} onClose={() => setSettings(null)} />
      )}
    </div>
  );
}
