/**
 * WaterLite — the table of the 24 hourly demand factors: from the Design menu and the Simulation tab.
 */
(function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const say = (hi, en) => (S().lang !== 'en' ? hi : en);
  const two = (h) => String(h).padStart(2, '0');
  const MOST = 24; // all the water of the day in one hour

  /** What the fields say: { factors, bad }. An empty one is the factor of the manual; bad: the hours that hold no number from 0 to MOST. */
  function read(texts, standard) {
    const bad = [], factors = texts.map((t, h) => {
      const raw = String(t == null ? '' : t).trim(), v = raw === '' ? standard[h] : Number(raw);
      if (!Number.isFinite(v) || v < 0 || v > MOST) { bad.push(h); return 0; }
      return v;
    });
    return { factors, bad };
  }
  const sumOf = (factors) => factors.reduce((a, b) => a + b, 0);
  const toDay = (factors) => { const sum = sumOf(factors); return sum > 0 ? factors.map((v) => Number((v * 24 / sum).toFixed(3))) : factors; };

  function open() {
    const st = S(), State = root.WL.State, standard = State.defaultDrawOffPattern(), earlier = State.earlierDrawOffPattern();
    const average = ((st.network && st.network.nodes) || []).reduce((q, n) => q + (n.type === 'junction' ? Number(n.demand) || 0 : 0), 0);
    const cell = (h) => `<label style="display:grid;grid-template-columns:58px 1fr 62px;align-items:center;gap:6px;font-size:12px">
        <span>${two(h)}–${two(h + 1)}</span>
        <input data-factor="${h}" type="number" min="0" max="${MOST}" step="0.05" value="${st.sim.pattern[h]}" placeholder="${standard[h]}"/>
        <span data-flow="${h}" class="muted" style="text-align:right"></span></label>`;
    const body = root.WL.UI.openModal(say('🕐 24 घंटे के मांग गुणक', '🕐 Hourly demand factors'),
      `<p style="margin:0 0 8px;font-size:12.5px;line-height:1.55">${say('हर घंटे की मांग = औसत मांग × उस घंटे का गुणक। डिफ़ॉल्ट CPHEEO Manual 2024, Part A, Annexure 12.1 (पृष्ठ 1127) के उदाहरण से है। खाली छोड़े खाने में डिफ़ॉल्ट गुणक लगेगा।',
        'Demand of an hour = average demand × the factor of that hour. The default is the example in the CPHEEO Manual 2024, Part A, Annexure 12.1 (p. 1127). An empty field takes the default factor.')}</p>
       <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">
         <button type="button" class="btn-sm" data-set="standard" title="${say('CPHEEO manual के उदाहरण वाले 24 गुणक भरें', 'Fill in the 24 factors of the example in the CPHEEO manual')}">↻ ${say('CPHEEO डिफ़ॉल्ट', 'CPHEEO default')}</button>
         <button type="button" class="btn-sm" data-set="earlier" title="${say('वे गुणक जो ऐप में पहले से भरे आते थे', 'The factors that the app gave before')}">${say('ऐप का पुराना pattern', 'Earlier app pattern')}</button>
         <button type="button" class="btn-sm" data-set="day" title="${say('सब गुणकों को एक अनुपात में बदलें, ताकि दिन की कुल मांग न बदले', 'Change all factors in one proportion, so that the demand of the day stays the same')}">${say('जोड़ 24 करें', 'Scale the sum to 24')}</button>
       </div>
       <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));grid-auto-flow:row;gap:5px 18px">${Array.from({ length: 24 }, (_, h) => cell(h)).join('')}</div>
       <div id="patSum" class="callout" style="margin-top:10px"></div>`,
      [{ label: say('रद्द करें', 'Cancel'), cls: 'btn', onClick: root.WL.UI.closeModal }, { label: say('लागू करें', 'Apply'), cls: 'btn-primary', onClick: apply }]);
    if (!body) return;
    const fields = Array.from(body.querySelectorAll('[data-factor]')), now = () => read(fields.map((el) => (el.validity && el.validity.badInput ? 'x' : el.value)), standard);
    const show = () => {
      const { factors, bad } = now(), sum = sumOf(factors), top = factors.indexOf(Math.max(...factors)), right = Math.abs(sum - 24) < 0.005, box = body.querySelector('#patSum');
      fields.forEach((el, h) => {
        el.style.borderColor = bad.includes(h) ? '#dc2626' : '';
        body.querySelector(`[data-flow="${h}"]`).textContent = average > 0 && !bad.includes(h) ? `${(average * factors[h]).toFixed(1)} L/s` : '';
      });
      box.className = `callout ${bad.length ? 'err' : right ? 'ok' : 'warn'}`;
      box.textContent = bad.length ? say(`0 से ${MOST} के बीच की संख्या चाहिए: ${bad.map(two).join(', ')} बजे`, `A number from 0 to ${MOST} is needed at hour ${bad.map(two).join(', ')}`)
        : `${say('जोड़', 'Sum')} ${sum.toFixed(2)}${right ? ' ✔' : say(` ⚠ 24 होना चाहिए: दिन की मांग असल की ${(sum / 24).toFixed(3)} गुना होगी`, ` ⚠ should be 24: the day's demand becomes ${(sum / 24).toFixed(3)} times the real one`)} • ${say('सबसे ज़्यादा', 'Highest')} ×${factors[top]} (${two(top)}:00)`;
    };
    const fill = (factors) => { fields.forEach((el, h) => { el.value = String(factors[h]); }); show(); };
    fields.forEach((el) => el.addEventListener('input', show));
    body.querySelector('[data-set="standard"]').addEventListener('click', () => fill(standard));
    body.querySelector('[data-set="earlier"]').addEventListener('click', () => fill(earlier));
    body.querySelector('[data-set="day"]').addEventListener('click', () => { const { factors, bad } = now(); if (!bad.length) fill(toDay(factors)); });
    show();

    function apply() {
      const { factors, bad } = now();
      if (bad.length) { show(); return; }
      if (!(sumOf(factors) > 0)) { root.WL.UI.toast(say('⚠ सारे गुणक 0 हैं। कम से कम एक घंटे में मांग चाहिए।', '⚠ All factors are 0. At least one hour needs a demand.')); return; }
      const changed = factors.some((v, h) => v !== st.sim.pattern[h]);
      st.sim.pattern = factors;
      root.WL.UI.closeModal();
      if (!changed) return;
      root.WL.Main.ctxApi.renderStepTabs();
      root.WL.Main.ctxApi.renderActiveTab();
      const again = [State.zoningIsStale() && say('ज़ोनिंग', 'zoning'), st.sim.lastRun && State.simulationIsStale() && say('सिमुलेशन', 'the simulation')].filter(Boolean);
      root.WL.UI.toast(say('✔ नए गुणक लग गए।', '✔ The new factors are in use.') + (again.length ? say(` अब ${again.join(' और ')} दोबारा चलाएँ।`, ` Run ${again.join(' and ')} again.`) : ''), 7000);
    }
  }

  root.WL = root.WL || {};
  root.WL.PatternUI = { open, read, toDay };
})(typeof self !== 'undefined' ? self : this);
