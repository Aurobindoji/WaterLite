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

  function getTauriInvoke() {
    if (typeof window === 'undefined') return null;
    if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      return window.__TAURI__.core.invoke;
    }
    if (window.__TAURI__ && typeof window.__TAURI__.invoke === 'function') {
      return window.__TAURI__.invoke;
    }
    return null;
  }

  // warn: what has to be known about the file; it stands before the word that it was saved, which would else wipe it off
  const said = (warn, text, ms) => toast(warn ? `⚠ ${warn} • ${text}` : text, warn ? 12000 : ms);

  function browserDownloadBlob(blob, filename, warn) {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 10000);
    said(warn, `⬇ डाउनलोड शुरू: ${filename}`, 4000);
  }

  function saveExportBytes(uint8, filename, mime, warn) {
    const invoke = getTauriInvoke();
    if (invoke) {
      invoke('save_export_file', { filename: String(filename || 'export.dat'), bytes: Array.from(uint8) })
        .then((res) => {
          if (res && res.ok && res.path) {
            said(warn, `✔ फ़ाइल सेव हो गई: ${res.path}`, 6500);
          } else {
            toast(`⚠ सेव त्रुटि: ${(res && res.error) || 'Unknown'} — ब्राउज़र डाउनलोड प्रयास`, 5000);
            browserDownloadBlob(new Blob([uint8], { type: mime }), filename, warn);
          }
        })
        .catch(() => {
          browserDownloadBlob(new Blob([uint8], { type: mime }), filename, warn);
        });
      return;
    }
    browserDownloadBlob(new Blob([uint8], { type: mime }), filename, warn);
  }

  function downloadText(text, filename, mime = 'text/plain;charset=utf-8', warn = '') {
    const str = String(text == null ? '' : text);
    const bytes = typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(str)
      : Uint8Array.from(str, (c) => c.charCodeAt(0) & 0xff);
    saveExportBytes(bytes, filename, mime, warn);
  }

  function downloadBytes(uint8, filename, mime = 'application/octet-stream', warn = '') {
    const arr = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8 || []);
    saveExportBytes(arr, filename, mime, warn);
  }

  let modalCleanup = null;

  function runModalCleanup() {
    if (typeof modalCleanup === 'function') {
      try { modalCleanup(); } catch (_) {}
      modalCleanup = null;
    }
  }

  function openModal(title, bodyHtml, footButtons, opts) {
    runModalCleanup();
    const modal = document.getElementById('wlModal');
    const card = modal && modal.querySelector('.modal-card');
    const tEl = document.getElementById('wlModalTitle');
    const bEl = document.getElementById('wlModalBody');
    const fEl = document.getElementById('wlModalFoot');
    if (!modal || !tEl || !bEl || !fEl) return null;
    if (card) {
      card.classList.toggle('wide', Boolean(opts && opts.wide));
      card.classList.toggle('warn-glow', Boolean(opts && opts.warnGlow));
    }
    if (opts && typeof opts.onClose === 'function') modalCleanup = opts.onClose;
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
    runModalCleanup();
    const modal = document.getElementById('wlModal');
    if (modal) modal.classList.add('hidden');
  }

  /** Ask, with one button for each answer { label, value, cls }. Gives the value; null when the window is closed. */
  function ask(title, bodyHtml, answers) {
    return new Promise((resolve) => {
      let answer = null;
      const shown = openModal(title, `<div style="font-size:13px;line-height:1.6">${bodyHtml}</div>`,
        answers.map((a) => ({ label: a.label, cls: a.cls || 'btn', onClick: () => { answer = a.value; closeModal(); } })),
        { onClose: () => resolve(answer) });
      if (!shown) resolve(answers[0].value);
    });
  }

  /** Before demands are given out from the population: may the user's own be replaced? 'apply', 'keep', or null = stop. */
  async function askLoads(isHi, mld) {
    const WL = globalThis.WL; // set after this file is loaded
    const own = WL.State.ownLoads(mld);
    if (!own) return 'apply';
    if (own.kept) return 'keep';
    const got = await ask(isHi ? '💧 मांग किसकी रखें?' : '💧 Which demands?',
      isHi ? `${own.count} जंक्शनों पर आपकी भरी या EPANET से आई मांग है (कुल मांग <b>${own.lps.toFixed(1)} L/s</b>)।<br/>आबादी के हिसाब से नई बँटे तो कुल <b>${(mld / 0.0864).toFixed(1)} L/s</b> होगी और हर जंक्शन का पुराना अंक बदलेगा (Ctrl+Z से लौटेगा)।`
        : `${own.count} junction(s) carry demands typed by you or from an EPANET file (all together <b>${own.lps.toFixed(1)} L/s</b>).<br/>Given out anew from the population they come to <b>${(mld / 0.0864).toFixed(1)} L/s</b> and every junction's figure changes (Ctrl+Z brings yours back).`,
      [{ label: isHi ? 'आबादी से नई बाँटें' : 'From the population', value: 'apply', cls: 'btn-primary' },
        { label: isHi ? 'मेरी मांग रखें' : 'Keep mine', value: 'keep' },
        { label: isHi ? 'रुकें' : 'Cancel', value: null }]);
    if (got === 'keep') WL.State.keepOwnLoads(mld);
    if (got === 'apply') WL.State.store.population._lastAppliedKey = '';
    return got;
  }

  /**
   * Tanks that no pipe joins give no water. placed: the tank just put on the map, else all of them are asked about before a run.
   * 'join' (done here), 'no', or null = stop.
   */
  async function askLooseTanks(isHi, network, placed) {
    const Z = globalThis.WL.WaterZoning, esc = globalThis.WL.Spatial.escHtml;
    const loose = Z.looseTanks(network).filter((t) => !placed || t === placed), near = loose.map((t) => Z.nearestJunction(network, t));
    if (!loose.length || !near.every(Boolean)) return 'no';
    const names = loose.map((t, i) => `<b>${esc(t.label)}</b> → ${esc(near[i].node.label || near[i].node.id)} (${near[i].d.toFixed(0)} m)`).join('<br/>');
    const got = await ask(isHi ? '⚠️ टंकी किसी पाइप से जुड़ी नहीं है' : '⚠️ No pipe joins this tank',
      isHi ? `जंक्शन के पास या ऊपर रखने से टंकी अपने-आप नहीं जुड़ती; बिना पाइप के उससे पानी नहीं जाएगा।<br/>सबसे पास का जंक्शन:<br/>${names}`
        : `A tank set beside or on a junction is not joined by itself; without a pipe it gives no water.<br/>The nearest junction:<br/>${names}`,
      [{ label: isHi ? 'पाइप से जोड़ दें' : 'Join by a pipe', value: 'join', cls: 'btn-primary' },
        { label: placed ? (isHi ? 'पाइप मैं खींचूँगा' : 'I will draw the pipe') : (isHi ? 'बिना जोड़े चलाएँ' : 'Run without joining'), value: 'no' }]
        .concat(placed ? [] : [{ label: isHi ? 'रुकें' : 'Cancel', value: null }]));
    if (got === 'join') {
      if (!placed) globalThis.WL.State.snapshotNetwork();
      loose.forEach((t) => Z.joinTank(network, t));
    }
    return got;
  }

  /**
   * The number typed into a field. An empty field or one outside min..max gives null, says so and shows the old value
   * again, so that a cleared field never turns into a 0. opts.empty: what an empty field stands for, where that has a meaning.
   */
  // What a typed level (m), demand (L/s), size (mm) or length (m) can be; more is a slip of the hand
  const RANGE = { elevation: { min: -500, max: 9000 }, demand: { min: -5000, max: 5000 }, diameter: { min: 10, max: 5000 }, length: { min: 0.1, max: 100000 } };
  function readNumber(el, old, opts) {
    const o = opts || {}, raw = String(el.value).trim(), v = Number(raw);
    if (raw === '' && o.empty !== undefined) return o.empty;
    if (raw !== '' && Number.isFinite(v) && v >= (o.min ?? -Infinity) && v <= (o.max ?? Infinity)) return v;
    el.value = Number.isFinite(Number(old)) && old !== null && old !== undefined ? String(old) : '';
    const isHi = document.documentElement.lang !== 'en', both = o.min !== undefined && o.max !== undefined;
    const range = both
      ? (isHi ? `${o.min} से ${o.max} के बीच की ` : ` from ${o.min} to ${o.max}`)
      : o.min !== undefined ? (isHi ? `${o.min} या उससे बड़ी ` : ` of ${o.min} or more`) : '';
    toast(isHi ? `⚠ यहाँ ${range}संख्या चाहिए — पुराना मान रखा गया है।` : `⚠ Enter a number${range} — the old value was kept.`, 4500);
    return null;
  }

  /**
   * The word on a solution without a design (at average demand), for the pill above the map: { cls, text, title }.
   * minP: the least pressure the project asks for. Green only where every junction has it.
   */
  function solvedPill(network, res, minP, isHi) {
    if (!res || !res.ok) return { cls: 'err', text: 'Check Network', title: ((res && res.errors) || []).join(' ') };
    const tr = (hi, en) => (isHi ? hi : en), least = res.summary.minPressure, valve = (res.valvesShort || [])[0];
    const at = `${tr('औसत मांग पर: न्यूनतम', 'At average demand: min')} ${Number.isFinite(least) ? `${least.toFixed(1)}m` : '—'}`;
    if (valve) return { cls: 'err', text: tr(`${valve.label} की सेटिंग कम है`, `${valve.label} is set too low`), title: globalThis.WaterLiteSolver.tightValveText(valve, isHi) };
    const got = (network.nodes || []).filter((n) => n.type === 'junction').map((n) => res.nodeResults[n.id]).filter(Boolean);
    const dry = got.filter((r) => !r.connected && r.demand > 0).length, low = got.filter((r) => r.connected && r.pressure < minP - 0.005).length;
    if (dry) return { cls: 'err', text: `${at} • ${tr(`${dry} जंक्शन तक पानी नहीं`, `${dry} junction(s) get no water`)}`, title: '' };
    if (low) return { cls: least < 0 ? 'err' : 'warn', text: `${at} • ${tr(`${low} जंक्शन पर दाब कम`, `${low} junction(s) low`)}`, title: tr(`${minP} m से कम`, `Below ${minP} m`) };
    return { cls: 'ok', text: at, title: '' };
  }

  function safeSlug(s) {
    return String(s || 'waterlite').toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'waterlite';
  }

  function showBusy(msg, sub, onCancel) {
    const ov = typeof document !== 'undefined' && document.getElementById('busyOverlay');
    const tx = typeof document !== 'undefined' && document.getElementById('busyText');
    const sb = typeof document !== 'undefined' && document.getElementById('busySub');
    if (tx) tx.textContent = msg || 'Processing…';
    if (sb) sb.textContent = sub || '';
    offerBusyCancel(onCancel);
    if (ov) ov.classList.remove('hidden');
  }

  // A cancel button under the text of the busy screen; none without a function to call
  function offerBusyCancel(onCancel) {
    const sb = typeof document !== 'undefined' && document.getElementById('busySub');
    removeBusyCancel();
    if (sb && typeof onCancel === 'function') {
      const isHi = document.documentElement.lang === 'hi';
      const b = document.createElement('button');
      b.type = 'button';
      b.id = 'busyCancel';
      b.className = 'btn-sm';
      b.style.marginTop = '10px';
      b.textContent = isHi ? '✖ रद्द करें' : '✖ Cancel';
      b.addEventListener('click', () => {
        b.disabled = true;
        b.textContent = isHi ? 'रोका जा रहा है…' : 'Stopping…';
        onCancel();
      });
      sb.after(b);
    }
  }

  function removeBusyCancel() {
    const b = typeof document !== 'undefined' && document.getElementById('busyCancel');
    if (b) b.remove();
  }

  function hideBusy() {
    removeBusyCancel();
    const ov = typeof document !== 'undefined' && document.getElementById('busyOverlay');
    if (ov) ov.classList.add('hidden');
  }

  // The busy screen stops the mouse. The keys have to stop with it, or Ctrl+Z and Delete would change the network under a running
  // calculation. Let through: Tab, the cancel button's own keys, function keys and what goes with Alt.
  function stopKeysWhileBusy(e) {
    const ov = document.getElementById('busyOverlay');
    if (!ov || ov.classList.contains('hidden') || e.altKey || e.key === 'Tab' || /^F\d+$/.test(e.key)) return;
    if (e.target && e.target.id === 'busyCancel' && (e.key === 'Enter' || e.key === ' ')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', stopKeysWhileBusy, true);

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
            if (err && err.message === 'NETWORK_CHANGED') toast(document.documentElement.lang === 'hi' ? '⚠ गणना के बीच में नेटवर्क बदल गया, इसलिए नतीजा नहीं लगाया गया। फिर से चलाएँ।' : '⚠ The network was changed during the calculation, so the result was not used. Run it again.', 9000);
            else if (err && err.message === 'CANCELLED') toast(document.documentElement.lang === 'hi' ? 'गणना रोक दी गई; पाइप के व्यास नहीं बदले।' : 'Stopped; the pipe sizes have not changed.');
            else {
              console.error('[WL Busy]', err);
              toast(`Error: ${err && err.message ? err.message : err}`);
            }
            resolve(null);
          } finally {
            hideBusy();
          }
        }, 24);
      });
    });
  }

  return {
    ask,
    askLoads,
    askLooseTanks,
    getTauriInvoke,
    toast,
    downloadText,
    downloadBytes,
    openModal,
    closeModal,
    readNumber,
    RANGE,
    solvedPill,
    safeSlug,
    showBusy,
    offerBusyCancel,
    hideBusy,
    withBusy
  };
});
