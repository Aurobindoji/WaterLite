/**
 * WaterLite v3.0 — Shared UI Helpers (Downloads, Toasts, Modal Host, Formatters)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.UI = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let toastTimer = null;

  function toast(msg, ms = 3200) {
    const el = typeof document !== 'undefined' && document.getElementById('toastBar');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function downloadBlob(blob, filename) {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 600);
  }

  function downloadText(text, filename, mime = 'text/plain;charset=utf-8') {
    downloadBlob(new Blob([text], { type: mime }), filename);
  }

  function downloadBytes(uint8, filename, mime = 'application/octet-stream') {
    downloadBlob(new Blob([uint8], { type: mime }), filename);
  }

  function openModal(title, bodyHtml, footButtons, opts) {
    const modal = document.getElementById('wlModal');
    const card = modal && modal.querySelector('.modal-card');
    const tEl = document.getElementById('wlModalTitle');
    const bEl = document.getElementById('wlModalBody');
    const fEl = document.getElementById('wlModalFoot');
    if (!modal || !tEl || !bEl || !fEl) return null;
    if (card) card.classList.toggle('wide', Boolean(opts && opts.wide));
    tEl.textContent = title;
    bEl.innerHTML = bodyHtml || '';
    fEl.innerHTML = '';
    (footButtons || [{ label: 'Close', cls: 'btn', onClick: closeModal }]).forEach((btnDef) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = btnDef.cls || 'btn';
      b.textContent = btnDef.label;
      b.addEventListener('click', () => btnDef.onClick && btnDef.onClick(bEl));
      fEl.appendChild(b);
    });
    modal.classList.remove('hidden');
    return bEl;
  }

  function closeModal() {
    const modal = document.getElementById('wlModal');
    if (modal) modal.classList.add('hidden');
  }

  function safeSlug(s) {
    return String(s || 'waterlite').toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'waterlite';
  }

  function showBusy(msg, sub) {
    const ov = typeof document !== 'undefined' && document.getElementById('busyOverlay');
    const tx = typeof document !== 'undefined' && document.getElementById('busyText');
    const sb = typeof document !== 'undefined' && document.getElementById('busySub');
    if (tx) tx.textContent = msg || 'Processing…';
    if (sb) sb.textContent = sub || '';
    if (ov) ov.classList.remove('hidden');
  }

  function hideBusy() {
    const ov = typeof document !== 'undefined' && document.getElementById('busyOverlay');
    if (ov) ov.classList.add('hidden');
  }

  // Ensures browser paints the centered blurred spinner BEFORE running heavy sync/async computation
  function withBusy(msg, fn, sub) {
    showBusy(msg, sub);
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(async () => {
          try {
            const res = await fn();
            resolve(res);
          } catch (err) {
            console.error('[WL Busy]', err);
            toast(`Error: ${err && err.message ? err.message : err}`);
            resolve(null);
          } finally {
            hideBusy();
          }
        }, 24);
      });
    });
  }

  return {
    toast,
    downloadText,
    downloadBytes,
    openModal,
    closeModal,
    safeSlug,
    showBusy,
    hideBusy,
    withBusy
  };
});
