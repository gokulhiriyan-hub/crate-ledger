/* VG Sellers — Main UI Controller */
(function () {
  const Auth = window.CrateAuth;
  const Store = window.CrateStore;
  const Sync = window.CrateSync;

  const ui = {
    activeTab: 'dashboard',
    salesFilter: 'all', // all | pending | paid | item:<name>
    salesSearch: '',
    purchasesFilter: 'all', // all | incomplete | reconciled | item:<name>
    purchasesSearch: '',
    billCart: [], // { key, articleCode, item, packSize, packs, rate }
    billCodeInput: '',
    billQuickPack: 0.5,
    billCustomer: '',
    billDate: '',
    billDiscount: '',
    billPayStatus: 'Gpay', // 'pending' | 'Gpay' | 'Cash' | 'UPI'
    collectPeriod: 'day', // 'day' | 'week' | 'month'
    aiAutoSpeak: localStorage.getItem('vg_ai_autospeak') === '1',
    aiListening: false,
    aiSpeakingIdx: -1,
    deferredInstallPrompt: null,
    activeModal: null,
    importMode: null
  };

  /* Small utilities */
  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showToast(message, opts = {}) {
    const region = document.getElementById('toast-region');
    const el = document.createElement('div');
    el.className = `toast ${opts.type || ''}`;
    el.innerHTML = `<span>${esc(message)}</span>`;
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => {
        opts.onAction();
        el.remove();
      });
      el.appendChild(btn);
    }
    region.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, opts.duration || 3600);
  }

  /* Modal Bottom Sheet */
  function openModal(title, htmlContent, onBind) {
    const backdrop = document.getElementById('modal-backdrop');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body');
    titleEl.textContent = title;
    bodyEl.innerHTML = htmlContent;
    backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    if (typeof onBind === 'function') onBind(bodyEl);
  }

  function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.hidden = true;
    document.body.style.overflow = '';
    ui.activeModal = null;
  }

  /* Header Sync Status */
  function renderHeaderStatus() {
    const { status, lastError } = Sync.getStatus();
    const config = Sync.getConfig();
    const dot = document.getElementById('network-dot');
    const text = document.getElementById('sync-status-text');
    const syncBtn = document.getElementById('btn-quick-sync');
    dot.className = 'status-dot';
    if (syncBtn) syncBtn.hidden = !config || config.provider === 'none';

    if (status === 'offline') {
      dot.classList.add('offline');
      text.textContent = 'Offline · Saved locally';
    } else if (status === 'syncing') {
      dot.classList.add('syncing');
      text.textContent = 'Syncing updates…';
    } else if (status === 'needs-setup') {
      dot.classList.add('needs-setup');
      text.textContent = 'Sync setup needed · Tap here';
    } else if (status === 'error') {
      dot.classList.add('error');
      text.textContent = `Sync error: ${lastError ? lastError.slice(0, 26) : 'Tap settings'}`;
    } else if (status === 'synced' && config.provider !== 'none') {
      const label = config.provider === 'sheets' ? 'Sheets' : 'Supabase';
      text.textContent = `Synced · ${label}`;
    } else {
      text.textContent = 'Local · Offline-ready';
    }
  }

  /* Tab Switching & Badges */
  function updateNavBadges() {
    const m = Store.computeDashboardMetrics();
    const bSales = document.getElementById('badge-sales');
    const bPurchases = document.getElementById('badge-purchases');
    const bBilling = document.getElementById('badge-billing');
    if (bBilling) {
      const cartQty = ui.billCart.reduce((sum, l) => sum + (Number(l.packs) || 1), 0);
      if (cartQty > 0) {
        bBilling.hidden = false;
        bBilling.textContent = cartQty > 99 ? '99+' : String(cartQty);
      } else {
        bBilling.hidden = true;
      }
    }
    if (m.pendingCount > 0) {
      bSales.hidden = false;
      bSales.textContent = m.pendingCount > 99 ? '99+' : String(m.pendingCount);
    } else {
      bSales.hidden = true;
    }
    if (m.incompletePurchases > 0) {
      bPurchases.hidden = false;
      bPurchases.textContent = m.incompletePurchases > 99 ? '99+' : String(m.incompletePurchases);
    } else {
      bPurchases.hidden = true;
    }
  }

  function updateFab() {
    const fab = document.getElementById('fab-add');
    const label = document.getElementById('fab-label');
    if (ui.activeTab === 'billing' || ui.activeTab === 'ai') {
      fab.classList.add('hidden');
      return;
    }
    fab.classList.remove('hidden');
    if (ui.activeTab === 'sales' || ui.activeTab === 'dashboard') {
      label.textContent = 'Add Sale';
    } else if (ui.activeTab === 'purchases') {
      label.textContent = 'Add Purchase';
    } else if (ui.activeTab === 'rates') {
      label.textContent = 'Add Item';
    }
  }

  function switchTab(tabName) {
    const valid = ['dashboard', 'billing', 'sales', 'purchases', 'rates', 'ai'];
    if (!valid.includes(tabName)) tabName = 'dashboard';
    if (ui.activeTab === 'ai' && tabName !== 'ai') {
      stopVoiceInput();
      stopSpeaking();
    }
    ui.activeTab = tabName;

    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${tabName}`);
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      const isActive = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isActive);
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (location.hash.replace(/^#/, '').split('?')[0] !== tabName) {
      history.replaceState(null, '', `#${tabName}`);
    }
    updateFab();
    renderCurrentTab();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* ========================================================================
     1. DASHBOARD TAB
     ======================================================================== */
  function renderStockBarChart(items) {
    const maxVal = Math.max(1, ...items.flatMap((it) => [it.purchasedKg, it.soldKg]));
    // Round max up cleanly for nice grid ticks
    const step = maxVal <= 5 ? 1 : maxVal <= 15 ? 5 : maxVal <= 40 ? 10 : 20;
    const chartMax = Math.ceil(maxVal / step) * step;

    const width = 440;
    const height = 200;
    const padL = 36;
    const padR = 14;
    const padT = 22;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;
    const groupW = innerW / Math.max(1, items.length);
    const barW = Math.min(34, groupW * 0.28);
    const gap = 6;

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Store.round2(chartMax * t));
    const gridLines = ticks
      .map((val) => {
        const y = padT + innerH - (val / chartMax) * innerH;
        return `
          <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#E6DFD2" stroke-width="1" ${val === 0 ? '' : 'stroke-dasharray="3 3"'} />
          <text x="${padL - 7}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#76837D" font-weight="600">${val}</text>
        `;
      })
      .join('');

    const bars = items
      .map((it, i) => {
        const cx = padL + groupW * i + groupW / 2;
        const pH = (it.purchasedKg / chartMax) * innerH;
        const sH = (it.soldKg / chartMax) * innerH;
        const pY = padT + innerH - pH;
        const sY = padT + innerH - sH;
        return `
          <g>
            <rect x="${cx - barW - gap / 2}" y="${pY}" width="${barW}" height="${Math.max(pH, 0)}" rx="5" fill="#164E3D" />
            <text x="${cx - barW / 2 - gap / 2}" y="${pY - 5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#164E3D">${it.purchasedKg}</text>
            <rect x="${cx + gap / 2}" y="${sY}" width="${barW}" height="${Math.max(sH, 0)}" rx="5" fill="#E5A024" />
            <text x="${cx + barW / 2 + gap / 2}" y="${sY - 5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#9A5B00">${it.soldKg}</text>
            <text x="${cx}" y="${height - 10}" text-anchor="middle" font-size="12" font-weight="700" fill="#18221E">${esc(it.item)}</text>
          </g>
        `;
      })
      .join('');

    return `
      <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Purchased versus Sold KG bar chart">
        ${gridLines}
        ${bars}
      </svg>
    `;
  }

  function openUpiQrModal(opts = {}) {
    const QR = window.CrateQR;
    const { upiId, upiName } = Store.getUpiConfig();
    let curAmount = Number(opts.amount) > 0 ? Store.round2(opts.amount) : '';
    const note = opts.note || (opts.billNo ? `Bill ${opts.billNo}` : '');

    const html = `
      <div class="upi-qr-panel">
        <div style="font-size:15px;font-weight:800;color:var(--primary);">${esc(upiName)}</div>
        <div style="font-size:12px;color:var(--ink-secondary);margin-top:2px;">Scan with GPay, PhonePe, Paytm, or any UPI App</div>
        <div class="upi-qr-svg" id="upi-qr-container"></div>
        <div class="upi-id-pill">
          <span>${esc(upiId)}</span>
        </div>
        ${note ? `<div style="font-size:11.5px;color:var(--ink-muted);margin-top:5px;">Note: ${esc(note)}</div>` : ''}
      </div>

      <div class="form-group">
        <label class="form-label" for="upi-amt-input">Amount (₹) — optional</label>
        <input type="number" step="any" min="0" id="upi-amt-input" class="form-control num" placeholder="Leave blank for any amount" value="${esc(curAmount)}" />
      </div>

      <div class="btn-grid" style="margin-bottom:8px;">
        <button type="button" class="btn btn-secondary btn-sm" id="upi-copy-id">Copy UPI ID</button>
        <button type="button" class="btn btn-secondary btn-sm" id="upi-dl-png">Save / Share QR</button>
      </div>
      <a href="#" id="upi-open-app" class="btn btn-primary btn-block" style="text-decoration:none;">Open UPI Payment App</a>
    `;

    openModal('UPI Payment QR Code', html, (body) => {
      const container = body.querySelector('#upi-qr-container');
      const amtInput = body.querySelector('#upi-amt-input');
      const openLink = body.querySelector('#upi-open-app');

      function refreshQR() {
        const amt = Number(amtInput.value) > 0 ? Number(amtInput.value) : 0;
        const uri = Store.buildUpiUri({ amount: amt, note });
        container.innerHTML = QR ? QR.renderSVG(uri, 210, 4) : `<p>${esc(uri)}</p>`;
        openLink.href = uri;
      }

      amtInput.addEventListener('input', refreshQR);
      refreshQR();

      body.querySelector('#upi-copy-id').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(upiId);
        } catch (e) {
          const ta = document.createElement('textarea');
          ta.value = upiId;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast(`Copied UPI ID: ${upiId}`, { type: 'success' });
      });

      body.querySelector('#upi-dl-png').addEventListener('click', async () => {
        if (!QR) return;
        const amt = Number(amtInput.value) > 0 ? Number(amtInput.value) : 0;
        const uri = Store.buildUpiUri({ amount: amt, note });
        const amtLabel = amt > 0 ? Store.formatINR(amt) : '';
        const dataUrl = QR.renderCanvasDataUrl(uri, upiName, upiId, amtLabel);
        const fileName = `vg-sellers-upi-qr${amt > 0 ? `-${amt}` : ''}.png`;
        try {
          if (navigator.share && navigator.canShare) {
            const res = await fetch(dataUrl);
            const blob = await res.blob();
            const file = new File([blob], fileName, { type: 'image/png' });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({ title: 'VG Sellers UPI QR', text: `Pay ${amtLabel || ''} to ${upiId}`, files: [file] });
              return;
            }
          }
        } catch (e) {}
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast('UPI QR image saved!', { type: 'success' });
      });
    });
  }

  /* ========================================================================
     SPEAK AI (Two-Way Voice Input + Text-to-Speech) & DEDICATED AI TAB
     ======================================================================== */
  let activeRecognition = null;

  function getSpeechLang() {
    const AI = window.CrateAI;
    const lang = AI ? AI.getConfig().language : 'ta';
    return lang === 'ta' ? 'ta-IN' : 'en-IN';
  }

  function stripForSpeech(raw) {
    const lang = window.CrateAI ? window.CrateAI.getConfig().language : 'ta';
    const rupeeWord = lang === 'ta' ? 'ரூபாய் ' : 'rupees ';
    return String(raw || '')
      .replace(/₹\s*/g, rupeeWord)
      .replace(/[•*`#_~>]/g, ' ')
      .replace(/[─━—]+/g, ', ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stopSpeaking() {
    ui.aiSpeakingIdx = -1;
    try {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
    } catch (e) {}
  }

  function speakText(rawText, msgIdx = -1, onEnd = null) {
    if (!('speechSynthesis' in window)) {
      showToast('Voice playback is not supported in this browser', { type: 'error' });
      return;
    }
    stopSpeaking();
    const cleaned = stripForSpeech(rawText);
    if (!cleaned) return;
    const langCode = getSpeechLang();
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = langCode;
    utter.rate = langCode === 'ta-IN' ? 0.94 : 1.0;

    try {
      const voices = window.speechSynthesis.getVoices() || [];
      const exact = voices.find((v) => v.lang && v.lang.toLowerCase() === langCode.toLowerCase());
      const prefix = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(langCode.slice(0, 2).toLowerCase()));
      if (exact || prefix) utter.voice = exact || prefix;
    } catch (e) {}

    ui.aiSpeakingIdx = msgIdx;
    utter.onend = () => {
      ui.aiSpeakingIdx = -1;
      if (typeof onEnd === 'function') onEnd();
    };
    utter.onerror = () => {
      ui.aiSpeakingIdx = -1;
      if (typeof onEnd === 'function') onEnd();
    };
    window.speechSynthesis.speak(utter);
  }

  function stopVoiceInput() {
    ui.aiListening = false;
    if (activeRecognition) {
      try { activeRecognition.stop(); } catch (e) {}
      activeRecognition = null;
    }
  }

  function startVoiceInput({ onInterim, onFinal, onStateChange }) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice input requires Chrome / Edge / Safari on HTTPS or localhost', { type: 'error', duration: 4000 });
      return;
    }
    stopSpeaking();
    if (ui.aiListening) {
      stopVoiceInput();
      if (onStateChange) onStateChange(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = getSpeechLang();
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalTranscript = '';

    rec.onstart = () => {
      ui.aiListening = true;
      if (onStateChange) onStateChange(true);
    };
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += chunk + ' ';
        else interim += chunk;
      }
      if (onInterim) onInterim((finalTranscript + interim).trim());
    };
    rec.onerror = (ev) => {
      ui.aiListening = false;
      activeRecognition = null;
      if (onStateChange) onStateChange(false);
      if (ev.error === 'not-allowed') {
        showToast('Microphone permission denied — allow mic access in browser settings', { type: 'error', duration: 4500 });
      } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
        showToast(`Voice error: ${ev.error}`, { type: 'error' });
      }
    };
    rec.onend = () => {
      ui.aiListening = false;
      activeRecognition = null;
      if (onStateChange) onStateChange(false);
      const cleaned = finalTranscript.trim();
      if (cleaned && onFinal) onFinal(cleaned);
    };

    activeRecognition = rec;
    try {
      rec.start();
    } catch (e) {
      ui.aiListening = false;
      activeRecognition = null;
      if (onStateChange) onStateChange(false);
    }
  }

  function openTamilAiModal() {
    switchTab('ai');
  }

  function renderAiTab(initialPrompt = '') {
    const el = document.getElementById('view-ai');
    const AI = window.CrateAI;
    if (!el || !AI) return;
    const cfg = AI.getConfig();
    const onlineReady = AI.isOnlineAiReady();
    const insights = AI.generateLiveInsights();
    const activeLang = cfg.language || 'ta';

    const promptsByLang = {
      ta: [
        ['விற்பனை அதிகரிக்க', 'விற்பனையை அதிகரிக்க சிறந்த மார்க்கெட்டிங் உத்திகள் கொடுங்கள்'],
        ['நிலுவை வசூல்', 'நிலுவைத் தொகை வசூல் திட்டம் & WhatsApp நினைவூட்டல் மெசேஜ்'],
        ['லாபம் விளக்கம்', 'எனது லாபம் மற்றும் அடக்க விலை விவரங்களை தெளிவாக சொல்லுங்கள்'],
        ['கூட்டாளர் கணக்கு', 'கூட்டாளர் பங்கு மற்றும் செலவு கணக்கை விளக்குங்கள்'],
        ['காம்போ ஆஃபர்', 'டீ, வரிகி, பிஸ்கட் காம்போ ஆஃபர் ஐடியாக்கள் கொடுங்கள்'],
        ['WhatsApp விளம்பரம்', 'டீ, வரிகி, பிஸ்கட் WhatsApp விளம்பர மெசேஜ் எழுதுங்கள்']
      ],
      en: [
        ['Grow Sales', 'Give me practical ideas to improve sales this week'],
        ['Pending Dues', 'Who has pending dues and draft a polite reminder?'],
        ['Profit & Margin', 'Clarify my profit, landed costs, and per-kg margins'],
        ['Partner Split', 'Explain Vijiyan vs Gokul splits and variance'],
        ['Combo Offers', 'Suggest best combo offer packs for Tea, Varikee & Biscuit'],
        ['WhatsApp Ad', 'Write a short WhatsApp promo ad with rates and UPI ID']
      ],
      tanglish: [
        ['Sales Increase', 'Sales increase panna simple marketing ideas sollunga'],
        ['Pending Vasool', 'Pending amount yaru kitta irukku? Reminder message kudu'],
        ['Profit Check', 'Profit & cost per kg clear-a explain pannunga'],
        ['Partner Split', 'Vijiyan & Gokul share balance detail sollunga'],
        ['Combo Offer', 'Tea, Varikee, Biscuit combo offer idea kudu'],
        ['WhatsApp Ad', 'WhatsApp status-ku super ad message ezhudhunga']
      ]
    };

    const quickPrompts = promptsByLang[activeLang] || promptsByLang.ta;

    el.innerHTML = `
      <div class="card" style="padding:13px 14px;">
        <div class="ai-top-bar">
          <span class="badge ${onlineReady ? 'paid' : 'neutral'}" id="ai-mode-badge">
            ${onlineReady ? `● Online AI (${cfg.provider === 'openai' ? esc(cfg.openaiModel || 'OpenAI') : 'Gemini'})` : '⚡ Offline AI · Instant'}
          </span>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost btn-sm ai-auto-speak-btn ${ui.aiAutoSpeak ? 'active' : ''}" style="min-height:28px;padding:0 8px;font-size:11px;" id="ai-autospeak-btn" title="Auto-read AI replies aloud">
              ${ui.aiAutoSpeak ? '🔊 Speak ON' : '🔇 Speak OFF'}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" style="min-height:28px;padding:0 8px;font-size:11px;" id="ai-clear-chat-btn">Clear</button>
            <button type="button" class="btn btn-secondary btn-sm" style="min-height:28px;padding:0 9px;font-size:11px;" id="ai-toggle-setup">${onlineReady ? 'Online ⚙' : 'Setup Online AI'}</button>
          </div>
        </div>

        <div class="seg-group" id="ai-lang-group" style="margin-bottom:9px;">
          <button type="button" class="seg-btn ${activeLang === 'ta' ? 'active' : ''}" data-ai-lang="ta" style="min-height:32px;font-size:12px;">தமிழ்</button>
          <button type="button" class="seg-btn ${activeLang === 'en' ? 'active' : ''}" data-ai-lang="en" style="min-height:32px;font-size:12px;">English</button>
          <button type="button" class="seg-btn ${activeLang === 'tanglish' ? 'active' : ''}" data-ai-lang="tanglish" style="min-height:32px;font-size:12px;">Tanglish</button>
        </div>

        <!-- Online AI Provider Setup Drawer -->
        <div class="settings-section" id="ai-online-setup" style="margin-bottom:10px;background:#F4FBF7;border-color:#BFE0D2;" hidden>
          <h3 style="margin-bottom:4px;">Online AI Setup (Multi-Turn Chat)</h3>
          <p style="margin-bottom:8px;font-size:12px;">Connect a free <strong>Google Gemini</strong> key (<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="color:var(--primary);font-weight:700;">aistudio.google.com/apikey</a>) or any OpenAI-compatible API. Stored <strong>only on this device</strong>.</p>

          <div class="seg-group" id="ai-prov-group" style="margin-bottom:8px;">
            <button type="button" class="seg-btn ${cfg.provider !== 'openai' ? 'active' : ''}" data-ai-prov="gemini" style="min-height:34px;font-size:12px;">Google Gemini</button>
            <button type="button" class="seg-btn ${cfg.provider === 'openai' ? 'active' : ''}" data-ai-prov="openai" style="min-height:34px;font-size:12px;">OpenAI / Compatible</button>
          </div>

          <div class="form-group" style="margin-bottom:8px;">
            <label class="form-label" for="ai-api-key">API Key</label>
            <input type="password" id="ai-api-key" class="form-control" placeholder="${cfg.provider === 'openai' ? 'sk-...' : 'AIza...'}" value="${esc(cfg.apiKey)}" />
          </div>

          <div id="ai-openai-extras" ${cfg.provider === 'openai' ? '' : 'hidden'}>
            <div class="form-grid" style="margin-bottom:8px;">
              <div class="form-group">
                <label class="form-label" for="ai-oai-url">Endpoint URL</label>
                <input type="url" id="ai-oai-url" class="form-control" style="font-size:12px;" value="${esc(cfg.openaiUrl)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="ai-oai-model">Model</label>
                <input type="text" id="ai-oai-model" class="form-control" style="font-size:12.5px;" value="${esc(cfg.openaiModel)}" />
              </div>
            </div>
          </div>

          <div class="btn-grid" style="margin-bottom:6px;">
            <button type="button" class="btn btn-primary btn-sm" id="ai-save-cfg">Save &amp; Enable</button>
            <button type="button" class="btn btn-secondary btn-sm" id="ai-test-cfg">Test Connection</button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm btn-block" id="ai-use-offline">Disconnect (Offline Only)</button>
        </div>

        <!-- Quick Prompt Chips -->
        <div class="ai-chip-grid" id="ai-chips-wrap">
          ${quickPrompts.map(([label, prompt]) => `
            <button type="button" class="ai-prompt-chip" data-ai-prompt="${esc(prompt)}">${esc(label)}</button>
          `).join('')}
        </div>

        <!-- Multi-turn Chat History -->
        <div class="ai-chat-thread ai-tab-chat" id="ai-chat-thread"></div>

        <!-- Listening indicator -->
        <div class="ai-speak-status" id="ai-listen-bar" hidden>
          <span>● Listening (${activeLang === 'ta' ? 'தமிழ்' : 'English'})… speak now</span>
          <button type="button" class="btn btn-danger-outline btn-sm" style="min-height:24px;padding:0 8px;font-size:11px;" id="ai-stop-mic">Stop</button>
        </div>

        <!-- Prompt Input + Speak AI Mic -->
        <form id="ai-ask-form" class="pos-code-bar" style="margin:8px 0 0;gap:6px;">
          <button type="button" class="ai-mic-btn ${ui.aiListening ? 'listening' : ''}" id="ai-mic-btn" title="Speak AI (Voice Input)" aria-label="Speak to AI">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          </button>
          <input type="text" id="ai-prompt-input" class="form-control" style="flex:1;min-height:46px;" placeholder="${activeLang === 'en' ? 'Tap mic or type your question…' : 'மைக் அழுத்தி பேசவும் அல்லது டைப் செய்யவும்…'}" value="${esc(initialPrompt)}" />
          <button type="submit" class="btn btn-primary" id="ai-ask-btn" style="min-height:46px;padding:0 13px;">${activeLang === 'en' ? 'Ask' : 'கேள்'}</button>
        </form>
      </div>

      <div class="section-heading">
        <h3>${activeLang === 'en' ? 'Live Ledger Insights' : 'உங்கள் கணக்கின் முக்கிய ஆலோசனைகள்'}</h3>
      </div>
      <div class="card" style="padding:12px;">
        ${insights.map((ins) => `
          <div class="ai-insight-item ${ins.tone || ''}">
            <div class="ai-insight-title"><span>${ins.icon}</span><span>${esc(ins.title)}</span></div>
            <div class="ai-insight-body">${esc(ins.body)}</div>
          </div>
        `).join('')}
      </div>
    `;

    const thread = el.querySelector('#ai-chat-thread');
    const input = el.querySelector('#ai-prompt-input');
    const askBtn = el.querySelector('#ai-ask-btn');
    const micBtn = el.querySelector('#ai-mic-btn');
    const listenBar = el.querySelector('#ai-listen-bar');
    const setupBox = el.querySelector('#ai-online-setup');
    const badge = el.querySelector('#ai-mode-badge');
    const autoSpeakBtn = el.querySelector('#ai-autospeak-btn');
    let selectedProv = cfg.provider || 'gemini';

    function refreshBadge() {
      const cur = AI.getConfig();
      const ready = AI.isOnlineAiReady();
      badge.className = `badge ${ready ? 'paid' : 'neutral'}`;
      badge.textContent = ready
        ? `● Online AI (${cur.provider === 'openai' ? cur.openaiModel || 'OpenAI' : 'Gemini'})`
        : '⚡ Offline AI · Instant';
      const toggleBtn = el.querySelector('#ai-toggle-setup');
      if (toggleBtn) toggleBtn.textContent = ready ? 'Online ⚙' : 'Setup Online AI';
    }

    async function copyText(val) {
      try {
        await navigator.clipboard.writeText(val);
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('Copied!', { type: 'success' });
    }

    function renderThread(thinking = false) {
      const history = AI.getChatHistory();
      if (history.length === 0 && !thinking) {
        thread.innerHTML = `<div class="ai-empty-hint">${activeLang === 'en' ? 'Tap 🎤 Mic to Speak AI, tap a chip, or type any question.' : '🎤 மைக் பட்டனை அழுத்தி பேசவும் அல்லது மேலே உள்ள பட்டனைத் தொடவும்.'}</div>`;
        return;
      }
      thread.innerHTML = history.map((msg, idx) => {
        if (msg.role === 'user') {
          return `<div class="ai-bubble user">${esc(msg.text)}</div>`;
        }
        const isSpeaking = ui.aiSpeakingIdx === idx;
        return `
          <div class="ai-bubble bot">
            <div class="ai-bubble-meta">
              <strong>${esc(msg.title || 'AI Advisor')}</strong>
              <span class="badge ${msg.source === 'online' ? 'paid' : 'neutral'}" style="font-size:9.5px;padding:1px 6px;">${msg.source === 'online' ? 'Online' : 'Offline'}</span>
            </div>
            ${msg.note ? `<div class="ai-bubble-note">${esc(msg.note)}</div>` : ''}
            <div class="ai-answer-text">${esc(msg.text)}</div>
            <div class="ai-bubble-actions">
              <button type="button" class="btn ${isSpeaking ? 'btn-danger-outline' : 'btn-secondary'} btn-sm" data-speak-msg="${idx}" style="min-height:29px;font-size:11.5px;">${isSpeaking ? '⏹ Stop' : '🔊 Listen'}</button>
              <button type="button" class="btn btn-secondary btn-sm" data-copy-msg="${idx}" style="min-height:29px;font-size:11.5px;">Copy</button>
              <button type="button" class="btn btn-whatsapp btn-sm" data-wa-msg="${idx}" style="min-height:29px;font-size:11.5px;">WhatsApp</button>
            </div>
          </div>
        `;
      }).join('') + (thinking ? `<div class="ai-bubble bot"><div class="ai-answer-text">${AI.isOnlineAiReady() ? 'Thinking online…' : 'யோசித்துக்கொண்டிருக்கிறேன்…'}</div></div>` : '');

      thread.querySelectorAll('[data-speak-msg]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.speakMsg);
          if (ui.aiSpeakingIdx === idx) {
            stopSpeaking();
            renderThread(false);
            return;
          }
          const m = AI.getChatHistory()[idx];
          if (m) {
            speakText(m.text, idx, () => renderThread(false));
            renderThread(false);
          }
        });
      });
      thread.querySelectorAll('[data-copy-msg]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = AI.getChatHistory()[Number(btn.dataset.copyMsg)];
          if (m) copyText(m.waShareText || m.text);
        });
      });
      thread.querySelectorAll('[data-wa-msg]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = AI.getChatHistory()[Number(btn.dataset.waMsg)];
          if (m) window.open(`https://wa.me/?text=${encodeURIComponent(m.waShareText || m.text)}`, '_blank', 'noopener,noreferrer');
        });
      });
      thread.scrollTop = thread.scrollHeight;
    }

    async function runPrompt(text, shouldAutoSpeak = false) {
      const clean = String(text || '').trim();
      if (!clean) return;
      input.value = '';
      askBtn.disabled = true;
      renderThread(true);
      try {
        const ans = await AI.ask(clean);
        const hist = AI.getChatHistory();
        const latestIdx = hist.length - 1;
        if (shouldAutoSpeak || ui.aiAutoSpeak) {
          speakText(ans.text, latestIdx, () => renderThread(false));
        }
      } finally {
        askBtn.disabled = false;
        renderThread(false);
      }
    }

    micBtn.addEventListener('click', () => {
      startVoiceInput({
        onStateChange: (listening) => {
          micBtn.classList.toggle('listening', listening);
          listenBar.hidden = !listening;
        },
        onInterim: (text) => { input.value = text; },
        onFinal: (text) => {
          runPrompt(text, true);
        }
      });
    });

    el.querySelector('#ai-stop-mic').addEventListener('click', () => {
      stopVoiceInput();
      micBtn.classList.remove('listening');
      listenBar.hidden = true;
    });

    autoSpeakBtn.addEventListener('click', () => {
      ui.aiAutoSpeak = !ui.aiAutoSpeak;
      try { localStorage.setItem('vg_ai_autospeak', ui.aiAutoSpeak ? '1' : '0'); } catch (e) {}
      autoSpeakBtn.classList.toggle('active', ui.aiAutoSpeak);
      autoSpeakBtn.textContent = ui.aiAutoSpeak ? '🔊 Speak ON' : '🔇 Speak OFF';
      if (!ui.aiAutoSpeak) { stopSpeaking(); renderThread(false); }
      showToast(ui.aiAutoSpeak ? 'Speak AI voice replies ON' : 'Auto-speak turned OFF');
    });

    el.querySelector('#ai-toggle-setup').addEventListener('click', () => {
      setupBox.hidden = !setupBox.hidden;
    });

    el.querySelector('#ai-clear-chat-btn').addEventListener('click', () => {
      stopSpeaking();
      AI.clearChat();
      renderThread(false);
      showToast('Chat cleared');
    });

    el.querySelectorAll('[data-ai-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopSpeaking();
        stopVoiceInput();
        AI.saveConfig({ language: btn.dataset.aiLang });
        renderAiTab(input.value);
      });
    });

    el.querySelectorAll('[data-ai-prov]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedProv = btn.dataset.aiProv;
        el.querySelectorAll('[data-ai-prov]').forEach((b) => b.classList.toggle('active', b === btn));
        el.querySelector('#ai-openai-extras').hidden = selectedProv !== 'openai';
        el.querySelector('#ai-api-key').placeholder = selectedProv === 'openai' ? 'sk-...' : 'AIza...';
      });
    });

    function saveSetupFields() {
      AI.saveConfig({
        provider: selectedProv,
        apiKey: el.querySelector('#ai-api-key').value.trim(),
        openaiUrl: el.querySelector('#ai-oai-url').value.trim(),
        openaiModel: el.querySelector('#ai-oai-model').value.trim()
      });
      refreshBadge();
    }

    el.querySelector('#ai-save-cfg').addEventListener('click', () => {
      saveSetupFields();
      if (AI.getApiKey()) {
        setupBox.hidden = true;
        showToast('Online AI enabled on this device!', { type: 'success' });
      } else {
        showToast('Paste an API key to enable Online AI', { type: 'error' });
      }
    });

    el.querySelector('#ai-test-cfg').addEventListener('click', async () => {
      saveSetupFields();
      const btn = el.querySelector('#ai-test-cfg');
      btn.disabled = true;
      btn.textContent = 'Testing…';
      try {
        const res = await AI.testConnection();
        showToast(res.ok ? `Connected! ${res.preview}` : `Failed: ${res.error}`, {
          type: res.ok ? 'success' : 'error',
          duration: 4500
        });
      } finally {
        btn.disabled = false;
        btn.textContent = 'Test Connection';
      }
    });

    el.querySelector('#ai-use-offline').addEventListener('click', () => {
      AI.saveConfig({ apiKey: '' });
      el.querySelector('#ai-api-key').value = '';
      refreshBadge();
      setupBox.hidden = true;
      showToast('Switched to Offline AI mode');
    });

    el.querySelector('#ai-ask-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runPrompt(input.value, false);
    });

    el.querySelectorAll('[data-ai-prompt]').forEach((chip) => {
      chip.addEventListener('click', () => runPrompt(chip.dataset.aiPrompt, false));
    });

    renderThread(false);
    if (initialPrompt) runPrompt(initialPrompt, false);
  }

  function renderDashboard() {
    const el = document.getElementById('view-dashboard');
    const state = Store.getState();
    const m = Store.computeDashboardMetrics();
    const cs = Store.computeCollectionSummary();
    const activeCol = cs[ui.collectPeriod] || cs.day;
    const modeEntries = Object.entries(activeCol.byMode);
    const [pA, pB] = state.partners;

    const totalForBar = Math.max(m.totalPurchaseCost, m.recordedPartnerTotal, 1);
    const pctA = Math.max(0, (m.partnerATotal / totalForBar) * 100);
    const pctB = Math.max(0, (m.partnerBTotal / totalForBar) * 100);
    const pctGap = Math.max(0, 100 - pctA - pctB);
    const shareOfRecordedA = m.recordedPartnerTotal > 0 ? Math.round((m.partnerATotal / m.recordedPartnerTotal) * 100) : 0;
    const shareOfRecordedB = m.recordedPartnerTotal > 0 ? Math.round((m.partnerBTotal / m.recordedPartnerTotal) * 100) : 0;
    const hasPartnerVariance = Math.abs(m.partnerVariance) > 0.01;

    const alertsHtml = [];
    if (m.incompletePurchases > 0) {
      alertsHtml.push(`
        <div class="alert-banner danger">
          <div class="alert-banner-left">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></svg>
            <span>${m.incompletePurchases} purchase ${m.incompletePurchases === 1 ? 'entry needs' : 'entries need'} transport or split details</span>
          </div>
          <button type="button" data-action="go-incomplete-purchases">Review</button>
        </div>
      `);
    }
    if (m.pendingCount > 0) {
      alertsHtml.push(`
        <div class="alert-banner">
          <div class="alert-banner-left">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
            <span>${m.pendingCount} pending ${m.pendingCount === 1 ? 'sale' : 'sales'} totaling ${Store.formatINR(m.pendingReceivables)}</span>
          </div>
          <button type="button" data-action="go-pending-sales">Collect</button>
        </div>
      `);
    }

    el.innerHTML = `
      ${alertsHtml.join('')}

      <div class="kpi-grid">
        <div class="kpi-card primary" data-action="go-sales">
          <div class="kpi-label">Total Sales <span>${state.sales.length} orders</span></div>
          <div class="kpi-value">${Store.formatINR(m.totalSales)}</div>
          <div class="kpi-meta">Collected: ${Store.formatINR(m.collectedSales)} (${m.paidCount})</div>
        </div>

        <div class="kpi-card ${m.pendingReceivables > 0 ? 'warn' : ''}" data-action="go-pending-sales">
          <div class="kpi-label">Pending Due <span>${m.pendingCount}</span></div>
          <div class="kpi-value">${Store.formatINR(m.pendingReceivables)}</div>
          <div class="kpi-meta">Tap to mark paid</div>
        </div>

        <div class="kpi-card" data-action="go-purchases">
          <div class="kpi-label">Purchase Cost <span>${state.purchases.length}</span></div>
          <div class="kpi-value">${Store.formatINR(m.totalPurchaseCost)}</div>
          <div class="kpi-meta">${m.totalExpenses > 0 || m.totalOtherCharges > 0 ? `Incl. ${Store.formatINR(m.totalExtraCharges)} extras` : `Incl. ${Store.formatINR(m.totalTransport)} transport`}</div>
        </div>

        <div class="kpi-card ${m.netCashflow < 0 ? 'neg' : ''}">
          <div class="kpi-label">Net Cashflow</div>
          <div class="kpi-value">${Store.formatINR(m.netCashflow)}</div>
          <div class="kpi-meta">Sales − Purchases</div>
        </div>
      </div>

      <div class="quick-actions">
        <button type="button" class="quick-btn" data-action="quick-add-sale">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#164E3D" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span>New Sale</span>
        </button>
        <button type="button" class="quick-btn" data-action="quick-add-purchase">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#C27803" stroke-width="2.2" stroke-linecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
          <span>Purchase</span>
        </button>
        <button type="button" class="quick-btn" data-action="open-upi-qr" style="background:var(--primary-soft);border-color:#BFE0D2;color:var(--primary);">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M17 20h3v-3M14 20h.01"/></svg>
          <span>UPI QR</span>
        </button>
        <button type="button" class="quick-btn whatsapp" data-action="open-whatsapp">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
          <span>WhatsApp</span>
        </button>
      </div>

      <!-- Collection Summary: Day / Week / Month -->
      <div class="card">
        <div class="card-header" style="margin-bottom:9px;">
          <div>
            <h2 class="card-title">Collection Summary</h2>
            <p class="card-subtitle">Collected payments — Day, Week &amp; Month</p>
          </div>
          <button type="button" class="btn btn-whatsapp btn-sm" data-action="share-collection-wa">Share</button>
        </div>

        <div class="collect-tabs" role="tablist" aria-label="Collection period">
          ${[cs.day, cs.week, cs.month].map((b) => `
            <button type="button" class="collect-tile ${ui.collectPeriod === b.key ? 'active' : ''}" data-collect-period="${b.key}">
              <div class="collect-tile-label">${b.key === 'day' ? 'Today' : b.key === 'week' ? 'Week' : 'Month'}</div>
              <div class="collect-tile-val">${Store.formatINR(b.collected)}</div>
              <div class="collect-tile-sub">${b.paidCount} paid</div>
            </button>
          `).join('')}
        </div>

        <div class="collect-detail">
          <div class="collect-detail-row">
            <span>${esc(activeCol.label)} (${esc(activeCol.rangeLabel)})</span>
            <strong style="color:var(--success);">Collected ${Store.formatINR(activeCol.collected)}</strong>
          </div>
          <div class="collect-detail-row">
            <span>Total Sales (${activeCol.orderCount} orders)</span>
            <strong>${Store.formatINR(activeCol.salesTotal)}</strong>
          </div>
          <div class="collect-detail-row">
            <span>Pending Due (${activeCol.pendingCount} orders)</span>
            <strong style="color:${activeCol.pending > 0 ? '#9A5B00' : 'var(--ink)'};">${Store.formatINR(activeCol.pending)}</strong>
          </div>
          <div class="collect-modes">
            ${modeEntries.length > 0
              ? modeEntries.map(([mode, val]) => `<span class="badge paid">${esc(mode)}: ${Store.formatINR(val)}</span>`).join('')
              : `<span class="badge neutral">No payments recorded in this period</span>`}
          </div>
        </div>
      </div>

      <!-- Partner Share Reconciliation -->
      <div class="card">
        <div class="card-header" style="margin-bottom: 4px;">
          <div>
            <h2 class="card-title">Partner Share Reconciliation</h2>
            <p class="card-subtitle">${esc(pA)} &amp; ${esc(pB)} recorded shares vs. landed purchases</p>
          </div>
          <span class="badge ${hasPartnerVariance ? 'incomplete' : 'paid'}">
            ${hasPartnerVariance ? 'Variance' : 'Balanced'}
          </span>
        </div>

        <div class="partner-bar-wrap" aria-label="Partner contribution share bar">
          <div class="partner-bar-seg a" style="width:${pctA}%" title="${esc(pA)}: ${Store.formatINR(m.partnerATotal)}"></div>
          <div class="partner-bar-seg b" style="width:${pctB}%" title="${esc(pB)}: ${Store.formatINR(m.partnerBTotal)}"></div>
          ${pctGap > 0.2 ? `<div class="partner-bar-seg gap" style="width:${pctGap}%" title="Unassigned: ${Store.formatINR(m.partnerVariance)}"></div>` : ''}
        </div>

        <div class="partner-grid">
          <div class="partner-tile">
            <div class="partner-tile-top"><span class="dot partner-a"></span> ${esc(pA)}</div>
            <div class="partner-amt num">${Store.formatINR(m.partnerATotal)}</div>
            <div class="partner-share">${shareOfRecordedA}% of recorded splits</div>
          </div>
          <div class="partner-tile">
            <div class="partner-tile-top"><span class="dot partner-b"></span> ${esc(pB)}</div>
            <div class="partner-amt num">${Store.formatINR(m.partnerBTotal)}</div>
            <div class="partner-share">${shareOfRecordedB}% of recorded splits</div>
          </div>
        </div>

        <div class="reconcile-summary ${hasPartnerVariance ? 'has-variance' : ''}">
          <div class="reconcile-row">
            <span>Landed Purchase Total</span>
            <strong>${Store.formatINR(m.totalPurchaseCost)}</strong>
          </div>
          <div class="reconcile-row">
            <span>Recorded Partner Splits</span>
            <strong>${Store.formatINR(m.recordedPartnerTotal)}</strong>
          </div>
          <div class="reconcile-row" style="border-top: 1px dashed currentColor; padding-top: 5px; margin-top: 2px;">
            <span><strong>Variance (Unassigned)</strong></span>
            <strong>${Store.formatINR(m.partnerVariance)}</strong>
          </div>
        </div>

        ${hasPartnerVariance ? `
          <button type="button" class="btn btn-danger-outline btn-sm btn-block" style="margin-top: 10px;" data-action="go-incomplete-purchases">
            Review Unsplit Purchases (${m.incompletePurchases})
          </button>
        ` : ''}
      </div>

      <!-- Item-wise Stock Summary -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Item-wise Stock Summary</h2>
            <p class="card-subtitle">Balance KG = Purchased − Sold</p>
          </div>
        </div>

        <div class="stock-list">
          ${m.items.map((it) => `
            <div class="stock-card">
              <div class="stock-top">
                <span class="item-chip-title">
                  <span class="item-dot" style="background:${it.color}"></span>
                  ${esc(it.item)}
                </span>
                <span class="badge ${it.balanceKg < 0 ? 'incomplete' : it.balanceKg === 0 ? 'neutral' : 'paid'}">
                  ${it.balanceKg < 0 ? 'Oversold' : it.balanceKg === 0 ? 'No Stock' : `${Store.formatKG(it.balanceKg)} left`}
                </span>
              </div>
              <div class="stock-metrics">
                <div class="stock-metric">
                  <div class="stock-metric-label">Purchased</div>
                  <div class="stock-metric-val num">${it.purchasedKg} kg</div>
                </div>
                <div class="stock-metric">
                  <div class="stock-metric-label">Sold</div>
                  <div class="stock-metric-val num">${it.soldKg} kg</div>
                </div>
                <div class="stock-metric">
                  <div class="stock-metric-label">Balance</div>
                  <div class="stock-metric-val num ${it.balanceKg < 0 ? 'low' : it.balanceKg > 0 ? 'good' : ''}">${it.balanceKg} kg</div>
                </div>
                <div class="stock-metric">
                  <div class="stock-metric-label">Revenue</div>
                  <div class="stock-metric-val num">${Store.formatINR(it.salesRevenue)}</div>
                </div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Purchased vs Sold Bar Chart -->
      <div class="card">
        <div class="card-header" style="margin-bottom: 6px;">
          <div>
            <h2 class="card-title">Purchased vs. Sold (KG)</h2>
            <p class="card-subtitle">Live comparison across stock items</p>
          </div>
        </div>
        <div class="chart-legend">
          <span class="chart-legend-item"><span class="chart-swatch" style="background:#164E3D"></span> Purchased KG</span>
          <span class="chart-legend-item"><span class="chart-swatch" style="background:#E5A024"></span> Sold KG</span>
        </div>
        <div class="chart-container">
          ${renderStockBarChart(m.items)}
        </div>
      </div>
    `;

    el.querySelectorAll('[data-collect-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.collectPeriod = btn.dataset.collectPeriod;
        renderDashboard();
      });
    });

    el.querySelectorAll('[data-action]').forEach((node) => {
      node.addEventListener('click', () => {
        const act = node.dataset.action;
        if (act === 'go-sales') { ui.salesFilter = 'all'; switchTab('sales'); }
        if (act === 'go-pending-sales') { ui.salesFilter = 'pending'; switchTab('sales'); }
        if (act === 'go-purchases') { ui.purchasesFilter = 'all'; switchTab('purchases'); }
        if (act === 'go-incomplete-purchases') { ui.purchasesFilter = 'incomplete'; switchTab('purchases'); }
        if (act === 'quick-add-sale') openSaleModal();
        if (act === 'quick-add-purchase') openPurchaseModal();
        if (act === 'open-upi-qr') openUpiQrModal();
        if (act === 'open-tamil-ai') openTamilAiModal();
        if (act === 'open-whatsapp') openWhatsAppModal();
        if (act === 'share-collection-wa') {
          const text = Store.buildCollectionWhatsAppText(ui.collectPeriod);
          window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
        }
      });
    });
  }

  /* ========================================================================
     1B. BILLING (POS) TAB — Article Codes 101 Tea, 102 Varikee, 103 Biscuit
     ======================================================================== */
  function addItemToBill(rateRow, packSize) {
    if (!rateRow) return;
    const pSize = Number(packSize) || 1;
    const suggested = Store.getSuggestedRate(rateRow.item, pSize) || 0;
    const key = `${rateRow.articleCode || rateRow.item}|${pSize}`;
    const existing = ui.billCart.find((l) => l.key === key);
    if (existing) {
      existing.packs += 1;
    } else {
      ui.billCart.push({
        key,
        articleCode: rateRow.articleCode || Store.getArticleCodeForItem(rateRow.item),
        item: rateRow.item,
        packSize: pSize,
        packs: 1,
        rate: suggested
      });
    }
    updateNavBadges();
    showToast(`Added ${rateRow.articleCode ? `[${rateRow.articleCode}] ` : ''}${rateRow.item} (${Store.formatPackLabel(pSize)})`, { type: 'success', duration: 1500 });
    renderBilling();
  }

  function openBillReceiptModal(bill) {
    const waText = Store.buildBillWhatsAppText(bill);
    const { upiId } = Store.getUpiConfig();
    const upiUri = Store.buildUpiUri({ amount: bill.grandTotal, note: `Bill ${bill.billNo}` });
    const qrSvg = window.CrateQR ? window.CrateQR.renderSVG(upiUri, 150, 3) : '';
    const html = `
      <div class="receipt-box" id="printable-receipt">
        <div class="receipt-head">
          <h3>VG SELLERS</h3>
          <p>TAX / CASH MEMO · RECEIPT</p>
        </div>
        <div class="receipt-meta"><span><strong>Bill No:</strong> ${esc(bill.billNo)}</span><span><strong>Date:</strong> ${Store.formatDateShort(bill.date)}</span></div>
        <div class="receipt-meta"><span><strong>Customer:</strong> ${esc(bill.customer)}</span><span><strong>Status:</strong> ${bill.status === 'Paid' ? `PAID (${esc(bill.paymentMode || 'Paid')})` : 'PENDING'}</span></div>

        <table class="receipt-table">
          <thead>
            <tr>
              <th>Code / Item</th>
              <th>Qty</th>
              <th>Rate</th>
              <th>Amt</th>
            </tr>
          </thead>
          <tbody>
            ${bill.lines.map((s) => {
              const d = Store.computeSaleDerived(s);
              const unitRate = s.unitRate !== undefined ? Number(s.unitRate) : d.rate;
              const gross = Store.round2(unitRate * d.packs);
              return `
                <tr>
                  <td>${s.articleCode ? `<strong>${esc(s.articleCode)}</strong> ` : ''}${esc(s.item)}<br><small style="color:#55615B;">${Store.formatPackLabel(d.packSize)}</small></td>
                  <td>${d.packs}</td>
                  <td class="num">${Store.formatINR(unitRate)}</td>
                  <td class="num"><strong>${Store.formatINR(gross)}</strong></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>

        ${bill.discount > 0 ? `
          <div class="receipt-total-row"><span>Subtotal</span><span class="num">${Store.formatINR(bill.subtotal)}</span></div>
          <div class="receipt-total-row"><span>Discount</span><span class="num">-${Store.formatINR(bill.discount)}</span></div>
        ` : ''}
        <div class="receipt-total-row receipt-grand"><span>TOTAL</span><span class="num">${Store.formatINR(bill.grandTotal)}</span></div>
        <div class="receipt-qr">
          <div style="font-size:10.5px;font-weight:700;">Scan to Pay ${Store.formatINR(bill.grandTotal)} (UPI)</div>
          ${qrSvg}
          <div style="font-size:10.5px;color:#4D5B55;">${esc(upiId)}</div>
        </div>
        <p style="text-align:center;font-size:10.5px;color:#55615B;margin:8px 0 0;">Thank you for your business!</p>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" id="rcp-copy">Copy</button>
        <button type="button" class="btn btn-secondary" id="rcp-print">Print</button>
        <button type="button" class="btn btn-whatsapp" id="rcp-wa" style="flex:1.3;">WhatsApp</button>
      </div>
    `;

    openModal(`Bill ${bill.billNo}`, html, (body) => {
      body.querySelector('#rcp-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(waText);
        } catch (e) {
          const ta = document.createElement('textarea');
          ta.value = waText;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast('Bill copied to clipboard!', { type: 'success' });
      });
      body.querySelector('#rcp-print').addEventListener('click', () => window.print());
      body.querySelector('#rcp-wa').addEventListener('click', () => {
        window.open(`https://wa.me/?text=${encodeURIComponent(waText)}`, '_blank', 'noopener,noreferrer');
      });
    });
  }

  function renderBilling() {
    const el = document.getElementById('view-billing');
    const state = Store.getState();
    const customers = Store.getUniqueCustomers();
    const bills = Store.getBillsGrouped();
    const nextBillNo = Store.getNextBillNo();
    if (!ui.billDate) ui.billDate = Store.todayISO();

    const codeTrim = ui.billCodeInput.trim();
    const matchedRate = codeTrim ? Store.findRateByArticleCode(codeTrim) : null;
    const subtotal = Store.round2(
      ui.billCart.reduce((sum, l) => sum + (Number(l.rate) || 0) * Math.max(1, Number(l.packs) || 1), 0)
    );
    const discount = Math.min(subtotal, Math.max(0, Store.round2(Number(ui.billDiscount) || 0)));
    const grandTotal = Store.round2(subtotal - discount);

    el.innerHTML = `
      <div class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h2 class="card-title">Quick Billing (POS)</h2>
            <p class="card-subtitle">Enter Article Code (${state.rates.filter((r) => r.articleCode).map((r) => `${esc(r.articleCode)} ${esc(r.item)}`).join(' · ')})</p>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm" id="billing-top-qr">UPI QR</button>
            <span class="badge paid">${esc(nextBillNo)}</span>
          </div>
        </div>

        <div class="form-group" style="margin-bottom:9px;">
          <label class="form-label" for="bill-customer-top">
            <span>Customer Name</span>
            <span style="font-weight:500;color:var(--ink-muted);">blank = Walk-in</span>
          </label>
          <input type="text" id="bill-customer-top" class="form-control" list="bill-cust-list-top" placeholder="Enter customer name" value="${esc(ui.billCustomer)}" />
          <datalist id="bill-cust-list-top">
            ${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}
          </datalist>
        </div>

        <form id="pos-code-form" class="pos-code-bar">
          <input type="text" inputmode="numeric" id="pos-code-input" class="pos-code-input" placeholder="Code: 101, 102, 103…" value="${esc(ui.billCodeInput)}" autocomplete="off" />
          <button type="submit" class="btn btn-primary" id="pos-code-add-btn">Add</button>
        </form>

        <div class="seg-group" style="margin-bottom:8px;">
          ${[[0.25, '1/4 KG'], [0.5, '1/2 KG'], [1, '1 KG']].map(([val, lbl]) => `
            <button type="button" class="seg-btn ${Math.abs(ui.billQuickPack - val) < 0.001 ? 'active' : ''}" data-qpack="${val}" style="min-height:34px;font-size:12px;">${lbl}</button>
          `).join('')}
        </div>

        ${codeTrim ? `
          <div class="pos-code-match ${matchedRate ? '' : 'miss'}">
            ${matchedRate
              ? `<span><strong>${esc(matchedRate.articleCode)} · ${esc(matchedRate.item)}</strong></span><span>${Store.formatPackLabel(ui.billQuickPack)}: ${Store.formatINR(Store.getSuggestedRate(matchedRate.item, ui.billQuickPack))}</span>`
              : `<span>No item found for code "${esc(codeTrim)}"</span><span>Try 101–103</span>`}
          </div>
        ` : ''}

        <div class="pos-catalog">
          ${state.rates.map((r) => `
            <div class="pos-item-card">
              <div class="pos-item-head">
                <span class="pos-item-name">
                  <span class="code-badge">${esc(r.articleCode || '—')}</span>
                  <span class="item-dot" style="background:${r.color || Store.getItemColor(r.item)};width:9px;height:9px;"></span>
                  <span>${esc(r.item)}</span>
                </span>
                <span style="font-size:11.5px;color:var(--ink-muted);font-weight:700;">${Store.formatINR(r.price1kg)}/kg</span>
              </div>
              <div class="pos-pack-btns">
                <button type="button" class="pos-pack-btn" data-add-id="${esc(r.id)}" data-add-pack="0.25">+ ¼ KG <span>${Store.formatINR(r.priceQuarter)}</span></button>
                <button type="button" class="pos-pack-btn" data-add-id="${esc(r.id)}" data-add-pack="0.5">+ ½ KG <span>${Store.formatINR(r.priceHalf)}</span></button>
                <button type="button" class="pos-pack-btn" data-add-id="${esc(r.id)}" data-add-pack="1">+ 1 KG <span>${Store.formatINR(r.price1kg)}</span></button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Current Bill Cart -->
      <div class="card">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <h2 class="card-title">Current Bill · ${esc(nextBillNo)}</h2>
            <p class="card-subtitle">${ui.billCart.length} ${ui.billCart.length === 1 ? 'line item' : 'line items'}</p>
          </div>
          ${ui.billCart.length > 0 ? `<button type="button" class="btn btn-ghost btn-sm" id="bill-clear-btn">Clear</button>` : ''}
        </div>

        ${ui.billCart.length === 0 ? `
          <p style="margin:6px 0;font-size:13px;color:var(--ink-muted);text-align:center;">Type an article code (<strong>101</strong>, <strong>102</strong>, <strong>103</strong>) or tap a pack above to build a bill.</p>
        ` : `
          <div id="bill-lines-list">
            ${ui.billCart.map((l, idx) => `
              <div class="bill-line" data-line-idx="${idx}">
                <div class="bill-line-top">
                  <span style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:14px;">
                    <span class="code-badge soft">${esc(l.articleCode || '—')}</span>
                    ${esc(l.item)} <span style="font-weight:600;color:var(--ink-secondary);font-size:12px;">(${Store.formatPackLabel(l.packSize)})</span>
                  </span>
                  <button type="button" class="icon-btn-sm" style="width:28px;height:28px;color:var(--danger);" data-rm-line="${idx}" aria-label="Remove line">✕</button>
                </div>
                <div class="bill-line-controls">
                  <div class="qty-stepper">
                    <button type="button" data-dec-line="${idx}" aria-label="Decrease">−</button>
                    <span>${l.packs}</span>
                    <button type="button" data-inc-line="${idx}" aria-label="Increase">+</button>
                  </div>
                  <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--ink-secondary);font-weight:700;">
                    ₹ <input type="number" step="1" min="0" class="bill-rate-mini" data-rate-line="${idx}" value="${esc(l.rate)}" />
                  </label>
                  <strong class="num" style="font-size:15px;min-width:62px;text-align:right;">${Store.formatINR(l.rate * l.packs)}</strong>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="form-grid" style="margin:10px 0;">
            <div class="form-group">
              <label class="form-label" for="bill-customer">Customer</label>
              <input type="text" id="bill-customer" class="form-control" list="bill-cust-list" placeholder="Walk-in" value="${esc(ui.billCustomer)}" />
              <datalist id="bill-cust-list">
                ${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}
              </datalist>
            </div>
            <div class="form-group">
              <label class="form-label" for="bill-discount">Discount (₹)</label>
              <input type="number" step="1" min="0" id="bill-discount" class="form-control num" placeholder="0" value="${esc(ui.billDiscount)}" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Payment Status</label>
            <div class="seg-group" id="bill-pay-group">
              ${[['Gpay', 'Gpay'], ['Cash', 'Cash'], ['UPI', 'UPI'], ['pending', 'Pending']].map(([val, lbl]) => `
                <button type="button" class="seg-btn ${ui.billPayStatus === val ? 'active' : ''}" data-bpay="${val}" style="min-width:58px;padding:0 6px;">${lbl}</button>
              `).join('')}
            </div>
          </div>

        <div class="computed-box">
            <div class="computed-row"><span>Customer</span><strong>${esc(ui.billCustomer.trim() || 'Walk-in')}</strong></div>
            <div class="computed-row"><span>Subtotal</span><strong id="bill-sub-val">${Store.formatINR(subtotal)}</strong></div>
            ${discount > 0 ? `<div class="computed-row"><span>Discount</span><strong style="color:var(--danger);">-${Store.formatINR(discount)}</strong></div>` : ''}
            <div class="computed-row computed-total"><span>Grand Total</span><strong id="bill-grand-val">${Store.formatINR(grandTotal)}</strong></div>
          </div>

          <div class="form-actions" style="margin-top:0;">
            <button type="button" class="btn btn-secondary" id="bill-show-qr">UPI QR</button>
            <button type="button" class="btn btn-primary" id="bill-save-btn" style="flex:1.6;min-height:46px;font-size:14.5px;">
              Generate Bill (${Store.formatINR(grandTotal)})
            </button>
          </div>
        `}
      </div>

      ${bills.length > 0 ? `
        <div class="section-heading">
          <h3>Recent Bills (${bills.length})</h3>
        </div>
        <div class="entry-list">
          ${bills.slice(0, 10).map((b) => `
            <article class="entry-card ${b.status === 'Paid' ? 'paid-border' : 'pending-border'}">
              <div class="entry-top">
                <div class="entry-title-group">
                  <h3 class="entry-title">
                    <span class="code-badge">${esc(b.billNo)}</span>
                    <span>${esc(b.customer)}</span>
                    <span class="badge ${b.status === 'Paid' ? 'paid' : 'pending'}">${b.status}</span>
                  </h3>
                  <p class="entry-sub">
                    <span>${b.lines.map((l) => `${l.articleCode ? `[${l.articleCode}] ` : ''}${l.item}`).join(', ')}</span>
                    <span>· ${Store.formatDateShort(b.date)}</span>
                  </p>
                </div>
                <div class="entry-right">
                  <div class="entry-amount num">${Store.formatINR(b.grandTotal)}</div>
                </div>
              </div>
              <div class="entry-meta-row">
                <span>${b.status === 'Paid' ? `Paid via ${esc(b.paymentMode || 'Paid')}` : 'Pending due'}</span>
                <div class="entry-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-view-bill="${esc(b.billNo)}">View Receipt</button>
                </div>
              </div>
            </article>
          `).join('')}
        </div>
      ` : ''}
    `;

    // Bind top customer name & UPI QR
    const topCust = el.querySelector('#bill-customer-top');
    if (topCust) {
      topCust.addEventListener('input', (e) => {
        ui.billCustomer = e.target.value;
        const mirror = el.querySelector('#bill-customer');
        if (mirror && mirror !== e.target) mirror.value = ui.billCustomer;
      });
    }
    const topQrBtn = el.querySelector('#billing-top-qr');
    if (topQrBtn) {
      topQrBtn.addEventListener('click', () => openUpiQrModal({ amount: grandTotal > 0 ? grandTotal : 0, billNo: grandTotal > 0 ? nextBillNo : '' }));
    }
    const cartQrBtn = el.querySelector('#bill-show-qr');
    if (cartQrBtn) {
      cartQrBtn.addEventListener('click', () => openUpiQrModal({ amount: grandTotal, billNo: nextBillNo }));
    }

    // Bind quick article code input
    const codeInp = el.querySelector('#pos-code-input');
    codeInp.addEventListener('input', (e) => {
      ui.billCodeInput = e.target.value;
      const pos = e.target.selectionStart;
      renderBilling();
      const ref = document.getElementById('pos-code-input');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    });

    el.querySelector('#pos-code-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const found = Store.findRateByArticleCode(ui.billCodeInput);
      if (!found) {
        showToast('Enter a valid article code (101 Tea, 102 Varikee, 103 Biscuit)', { type: 'error' });
        return;
      }
      ui.billCodeInput = '';
      addItemToBill(found, ui.billQuickPack);
      const ref = document.getElementById('pos-code-input');
      if (ref) ref.focus();
    });

    el.querySelectorAll('[data-qpack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.billQuickPack = Number(btn.dataset.qpack);
        renderBilling();
      });
    });

    el.querySelectorAll('[data-add-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rateRow = state.rates.find((r) => r.id === btn.dataset.addId);
        addItemToBill(rateRow, Number(btn.dataset.addPack));
      });
    });

    const clearBtn = el.querySelector('#bill-clear-btn');
    if (clearBtn) clearBtn.addEventListener('click', () => {
      ui.billCart = [];
      ui.billDiscount = '';
      updateNavBadges();
      renderBilling();
    });

    el.querySelectorAll('[data-dec-line]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.decLine);
        if (ui.billCart[idx].packs > 1) ui.billCart[idx].packs -= 1;
        else ui.billCart.splice(idx, 1);
        updateNavBadges();
        renderBilling();
      });
    });

    el.querySelectorAll('[data-inc-line]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.incLine);
        ui.billCart[idx].packs += 1;
        updateNavBadges();
        renderBilling();
      });
    });

    el.querySelectorAll('[data-rm-line]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.billCart.splice(Number(btn.dataset.rmLine), 1);
        updateNavBadges();
        renderBilling();
      });
    });

    el.querySelectorAll('[data-rate-line]').forEach((inp) => {
      inp.addEventListener('change', (e) => {
        const idx = Number(inp.dataset.rateLine);
        ui.billCart[idx].rate = Math.max(0, Number(e.target.value) || 0);
        renderBilling();
      });
    });

    const custInp = el.querySelector('#bill-customer');
    if (custInp) custInp.addEventListener('input', (e) => { ui.billCustomer = e.target.value; });

    const discInp = el.querySelector('#bill-discount');
    if (discInp) discInp.addEventListener('change', (e) => {
      ui.billDiscount = e.target.value;
      renderBilling();
    });

    el.querySelectorAll('[data-bpay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.billPayStatus = btn.dataset.bpay;
        renderBilling();
      });
    });

    const saveBtn = el.querySelector('#bill-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const isPending = ui.billPayStatus === 'pending';
        const savedBill = Store.saveBill({
          billNo: nextBillNo,
          date: Store.todayISO(),
          customer: ui.billCustomer.trim() || 'Walk-in',
          discount: Number(ui.billDiscount) || 0,
          paymentDate: isPending ? '' : Store.todayISO(),
          paymentMode: isPending ? '' : ui.billPayStatus,
          items: ui.billCart
        });
        ui.billCart = [];
        ui.billCustomer = '';
        ui.billDiscount = '';
        updateNavBadges();
        renderBilling();
        showToast(`Saved bill ${savedBill.billNo}!`, { type: 'success' });
        openBillReceiptModal(savedBill);
      });
    }

    el.querySelectorAll('[data-view-bill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = bills.find((b) => b.billNo === btn.dataset.viewBill);
        if (found) openBillReceiptModal(found);
      });
    });
  }

  /* ========================================================================
     2. SALES TAB
     ======================================================================== */
  function renderSales() {
    const el = document.getElementById('view-sales');
    const state = Store.getState();
    const m = Store.computeDashboardMetrics();
    const items = state.rates.map((r) => r.item);

    const search = ui.salesSearch.trim().toLowerCase();
    const filtered = state.sales
      .map((s) => ({ raw: s, d: Store.computeSaleDerived(s) }))
      .filter(({ raw, d }) => {
        if (ui.salesFilter === 'pending' && d.status !== 'Pending') return false;
        if (ui.salesFilter === 'paid' && d.status !== 'Paid') return false;
        if (ui.salesFilter.startsWith('item:')) {
          const targetItem = ui.salesFilter.slice(5).toLowerCase();
          if (raw.item.toLowerCase() !== targetItem) return false;
        }
        if (search) {
          const hay = `${raw.billNo || ''} ${raw.articleCode || Store.getArticleCodeForItem(raw.item)} ${raw.customer} ${raw.item} ${raw.paymentMode} ${d.status} ${raw.date}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = (b.raw.date || '').localeCompare(a.raw.date || '');
        if (cmp !== 0) return cmp;
        return (b.raw.id || '').localeCompare(a.raw.id || '');
      });

    const filteredTotal = filtered.reduce((sum, x) => sum + x.d.amount, 0);

    const cs = Store.computeCollectionSummary();
    el.innerHTML = `
      <div class="summary-strip" style="margin-bottom:8px;">
        <div class="strip-tile">
          <div class="strip-label">Today Paid</div>
          <div class="strip-val good num">${Store.formatINR(cs.day.collected)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Week Paid</div>
          <div class="strip-val good num">${Store.formatINR(cs.week.collected)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Month Paid</div>
          <div class="strip-val good num">${Store.formatINR(cs.month.collected)}</div>
        </div>
      </div>

      <div class="summary-strip">
        <div class="strip-tile">
          <div class="strip-label">Total Sales</div>
          <div class="strip-val num">${Store.formatINR(m.totalSales)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Collected</div>
          <div class="strip-val good num">${Store.formatINR(m.collectedSales)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Pending (${m.pendingCount})</div>
          <div class="strip-val warn num">${Store.formatINR(m.pendingReceivables)}</div>
        </div>
      </div>

      <div class="toolbar">
        <div class="search-box">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input type="search" class="search-input" id="sales-search-input" placeholder="Search code, bill, customer, item…" value="${esc(ui.salesSearch)}" />
          ${ui.salesSearch ? `<button type="button" class="search-clear" id="sales-search-clear" aria-label="Clear search">✕</button>` : ''}
        </div>
        <button type="button" class="toolbar-btn" id="btn-sales-whatsapp" title="WhatsApp Daily Summary">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
          <span>Summary</span>
        </button>
      </div>

      <div class="chip-row" role="tablist" aria-label="Filter sales">
        <button type="button" class="filter-chip ${ui.salesFilter === 'all' ? 'active' : ''}" data-filter="all">All (${state.sales.length})</button>
        <button type="button" class="filter-chip ${ui.salesFilter === 'pending' ? 'active' : ''}" data-filter="pending">Pending (${m.pendingCount})</button>
        <button type="button" class="filter-chip ${ui.salesFilter === 'paid' ? 'active' : ''}" data-filter="paid">Paid (${m.paidCount})</button>
        ${items.map((name) => `
          <button type="button" class="filter-chip ${ui.salesFilter === `item:${name}` ? 'active' : ''}" data-filter="item:${esc(name)}">
            <span class="item-dot" style="background:${Store.getItemColor(name)};width:8px;height:8px;"></span>${esc(name)}
          </button>
        `).join('')}
      </div>

      ${search || ui.salesFilter !== 'all' ? `
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--ink-secondary);margin:0 2px 8px;">
          <span>Showing <strong>${filtered.length}</strong> ${filtered.length === 1 ? 'order' : 'orders'}</span>
          <span>Subtotal: <strong class="num">${Store.formatINR(filteredTotal)}</strong></span>
        </div>
      ` : ''}

      <div class="entry-list">
        ${filtered.length === 0 ? `
          <div class="empty-state">
            <h4>No matching sales</h4>
            <p>Try clearing your filter or record a new customer sale.</p>
            <button type="button" class="btn btn-primary btn-sm" id="btn-empty-add-sale">+ Add Sale</button>
          </div>
        ` : filtered.map(({ raw, d }) => `
          <article class="entry-card ${d.status === 'Paid' ? 'paid-border' : 'pending-border'}" data-sale-id="${esc(raw.id)}">
            <div class="entry-top">
              <div class="entry-title-group">
                <h3 class="entry-title">
                  ${raw.billNo ? `<span class="code-badge">${esc(raw.billNo)}</span>` : ''}
                  <span>${esc(raw.customer)}</span>
                  <span class="badge ${d.status === 'Paid' ? 'paid' : 'pending'}">${d.status}</span>
                </h3>
                <p class="entry-sub">
                  ${raw.articleCode || Store.getArticleCodeForItem(raw.item) ? `<span class="code-badge soft">${esc(raw.articleCode || Store.getArticleCodeForItem(raw.item))}</span>` : ''}
                  <span class="item-dot" style="background:${Store.getItemColor(raw.item)};width:9px;height:9px;"></span>
                  <strong>${esc(raw.item)}</strong>
                  <span>·</span>
                  <span>${Store.formatPackLabel(d.packSize)}${d.packs > 1 ? ` × ${d.packs}` : ''}</span>
                  ${d.packs > 1 ? `<span class="badge neutral">${Store.formatKG(d.qtyKg)}</span>` : ''}
                  ${Math.abs(d.rateVariance) > 0.01 ? `<span class="badge override">${d.rateVariance > 0 ? '+' : ''}${Store.formatINR(d.rateVariance)} vs card</span>` : ''}
                </p>
              </div>
              <div class="entry-right">
                <div class="entry-amount num">${Store.formatINR(d.amount)}</div>
                <div style="font-size:11.5px;color:var(--ink-muted);">${Store.formatDateShort(raw.date)}</div>
              </div>
            </div>

            <div class="entry-meta-row">
              <span>
                ${d.status === 'Paid'
                  ? `Paid ${Store.formatDateShort(raw.paymentDate)}${raw.paymentMode ? ` · <strong>${esc(raw.paymentMode)}</strong>` : ''}`
                  : `Awaiting payment`}
              </span>
              <div class="entry-actions">
                ${d.status === 'Pending'
                  ? `<button type="button" class="btn btn-success btn-sm" data-mark-paid="${esc(raw.id)}">✓ Mark Paid</button>
                     <button type="button" class="btn btn-ghost btn-sm" data-edit-sale="${esc(raw.id)}">Edit</button>`
                  : `<span class="badge paid" title="Payment completed — editing locked">🔒 Locked</span>`}
              </div>
            </div>
          </article>
        `).join('')}
      </div>
    `;

    const sInput = document.getElementById('sales-search-input');
    sInput.addEventListener('input', (e) => {
      ui.salesSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderSales();
      const ref = document.getElementById('sales-search-input');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    });
    const sClear = document.getElementById('sales-search-clear');
    if (sClear) sClear.addEventListener('click', () => { ui.salesSearch = ''; renderSales(); });

    document.getElementById('btn-sales-whatsapp').addEventListener('click', openWhatsAppModal);
    const emptyAdd = document.getElementById('btn-empty-add-sale');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openSaleModal());

    el.querySelectorAll('[data-filter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.salesFilter = chip.dataset.filter;
        renderSales();
      });
    });

    el.querySelectorAll('[data-mark-paid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.markPaid;
        const sale = Store.markSalePaid(id, 'Gpay', Store.todayISO());
        if (sale) {
          showToast(`Marked ${sale.customer} Paid via Gpay`, {
            type: 'success',
            actionLabel: 'Undo',
            onAction: () => { Store.undoLastAction(); }
          });
        }
      });
    });

    el.querySelectorAll('[data-edit-sale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.sales.find((s) => s.id === btn.dataset.editSale);
        if (found) openSaleModal(found);
      });
    });
  }

  function openSaleModal(existing = null) {
    if (existing && Store.computeSaleDerived(existing).status === 'Paid') {
      showToast('Paid sales are locked and cannot be edited');
      return;
    }
    const state = Store.getState();
    const items = state.rates.map((r) => r.item);
    const customers = Store.getUniqueCustomers();
    const isEdit = Boolean(existing);

    const draft = existing
      ? { ...existing }
      : {
          id: '',
          date: Store.todayISO(),
          customer: '',
          item: items[0] || 'Varikee',
          packSize: 0.25,
          packs: 1,
          qtyKg: 0.25,
          rate: Store.getSuggestedRate(items[0] || 'Varikee', 0.25) || 0,
          paymentDate: '',
          paymentMode: ''
        };

    const isStandardPack = [0.25, 0.5, 1].some((v) => Math.abs(draft.packSize - v) < 0.001);
    let customPackMode = !isStandardPack;
    let rateOverridden = isEdit && Math.abs(draft.rate - (Store.getSuggestedRate(draft.item, draft.packSize) || 0)) > 0.01;

    const html = `
      <form id="sale-form">
        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="sf-date">Sale Date</label>
            <input type="date" id="sf-date" class="form-control" required value="${esc(draft.date)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sf-customer">Customer Name</label>
            <input type="text" id="sf-customer" class="form-control" list="customer-list" required placeholder="e.g. Ganesh" value="${esc(draft.customer)}" />
            <datalist id="customer-list">
              ${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}
            </datalist>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Sold Item</label>
          <div class="seg-group" id="sf-item-group">
            ${items.map((name) => `
              <button type="button" class="seg-btn ${draft.item.toLowerCase() === name.toLowerCase() ? 'active' : ''}" data-item="${esc(name)}">${esc(name)}</button>
            `).join('')}
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Pack Size</label>
          <div class="seg-group" id="sf-pack-group">
            <button type="button" class="seg-btn ${!customPackMode && Math.abs(draft.packSize - 0.25) < 0.001 ? 'active' : ''}" data-pack="0.25">1/4 KG</button>
            <button type="button" class="seg-btn ${!customPackMode && Math.abs(draft.packSize - 0.5) < 0.001 ? 'active' : ''}" data-pack="0.5">1/2 KG</button>
            <button type="button" class="seg-btn ${!customPackMode && Math.abs(draft.packSize - 1) < 0.001 ? 'active' : ''}" data-pack="1">1 KG</button>
            <button type="button" class="seg-btn ${customPackMode ? 'active' : ''}" data-pack="custom">Custom</button>
          </div>
        </div>

        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group" id="sf-custom-qty-wrap" ${customPackMode ? '' : 'hidden'}>
            <label class="form-label" for="sf-pack-custom">Custom KG / pack</label>
            <input type="number" step="0.05" min="0.05" id="sf-pack-custom" class="form-control num" value="${esc(draft.packSize)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sf-packs">No. of Packs</label>
            <input type="number" step="1" min="1" id="sf-packs" class="form-control num" value="${esc(draft.packs || 1)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sf-rate">
              <span>Rate / Pack (₹)</span>
              <span id="sf-rate-hint" style="font-size:11px;color:var(--primary);"></span>
            </label>
            <input type="number" step="1" min="0" id="sf-rate" class="form-control num" required value="${esc(draft.rate)}" />
          </div>
        </div>

        <div class="computed-box">
          <div class="computed-row"><span>Total Quantity</span><strong id="sf-total-qty">${Store.formatKG(draft.packSize * (draft.packs || 1))}</strong></div>
          <div class="computed-row"><span>Status Preview</span><strong id="sf-status-preview">${draft.paymentDate ? 'Paid' : 'Pending'}</strong></div>
          <div class="computed-row computed-total"><span>Total Amount</span><strong id="sf-total-amt">${Store.formatINR((draft.rate || 0) * (draft.packs || 1))}</strong></div>
        </div>

        <div class="form-grid" style="margin-bottom:8px;">
          <div class="form-group">
            <label class="form-label" for="sf-pay-date">
              <span>Payment Date</span>
              <span style="font-weight:500;color:var(--ink-muted);">blank = Pending</span>
            </label>
            <input type="date" id="sf-pay-date" class="form-control" value="${esc(draft.paymentDate || '')}" />
            <div class="helper-chip-row">
              <button type="button" class="helper-chip" id="sf-paid-today">Paid Today</button>
              <button type="button" class="helper-chip" id="sf-clear-paid">Keep Pending</button>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Payment Mode</label>
            <div class="seg-group" id="sf-mode-group">
              ${['Gpay', 'Cash', 'UPI'].map((mode) => `
                <button type="button" class="seg-btn ${draft.paymentMode === mode ? 'active' : ''}" data-mode="${mode}" style="min-width:52px;padding:0 6px;">${mode}</button>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="form-actions">
          ${isEdit ? `<button type="button" class="btn btn-danger-outline" id="sf-delete">Delete</button>` : ''}
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Sale' : 'Add Sale'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit Sale' : 'New Sale', html, (body) => {
      let selectedItem = draft.item;
      let selectedPack = draft.packSize;
      let selectedMode = draft.paymentMode || '';

      const rateInput = body.querySelector('#sf-rate');
      const rateHint = body.querySelector('#sf-rate-hint');
      const packsInput = body.querySelector('#sf-packs');
      const customWrap = body.querySelector('#sf-custom-qty-wrap');
      const customInput = body.querySelector('#sf-pack-custom');
      const payDateInput = body.querySelector('#sf-pay-date');

      function refreshSummary() {
        const packs = Math.max(1, Number(packsInput.value) || 1);
        const packSize = customPackMode ? Math.max(0.05, Number(customInput.value) || 0.25) : selectedPack;
        const rate = Number(rateInput.value) || 0;
        const card = Store.getSuggestedRate(selectedItem, packSize);

        body.querySelector('#sf-total-qty').textContent = Store.formatKG(packSize * packs);
        body.querySelector('#sf-total-amt').textContent = Store.formatINR(rate * packs);
        body.querySelector('#sf-status-preview').textContent = payDateInput.value ? 'Paid' : 'Pending';
        body.querySelector('#sf-status-preview').style.color = payDateInput.value ? 'var(--success)' : '#9A5B00';

        if (card !== null) {
          if (Math.abs(rate - card) > 0.01) {
            rateHint.innerHTML = `<button type="button" id="sf-reset-card" style="border:none;background:none;padding:0;color:var(--primary);font-weight:700;text-decoration:underline;font-size:11px;">Reset ₹${card}</button>`;
            const rb = body.querySelector('#sf-reset-card');
            if (rb) rb.addEventListener('click', () => {
              rateInput.value = card;
              rateOverridden = false;
              refreshSummary();
            });
          } else {
            rateHint.textContent = `Card: ₹${card}`;
          }
        } else {
          rateHint.textContent = '';
        }
      }

      function applySuggestedRate() {
        if (rateOverridden) return;
        const packSize = customPackMode ? Math.max(0.05, Number(customInput.value) || 0.25) : selectedPack;
        const suggested = Store.getSuggestedRate(selectedItem, packSize);
        if (suggested !== null) rateInput.value = suggested;
      }

      body.querySelectorAll('#sf-item-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedItem = btn.dataset.item;
          body.querySelectorAll('#sf-item-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
          rateOverridden = false;
          applySuggestedRate();
          refreshSummary();
        });
      });

      body.querySelectorAll('#sf-pack-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          body.querySelectorAll('#sf-pack-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
          if (btn.dataset.pack === 'custom') {
            customPackMode = true;
            customWrap.hidden = false;
          } else {
            customPackMode = false;
            customWrap.hidden = true;
            selectedPack = Number(btn.dataset.pack);
          }
          rateOverridden = false;
          applySuggestedRate();
          refreshSummary();
        });
      });

      customInput.addEventListener('input', () => {
        rateOverridden = false;
        applySuggestedRate();
        refreshSummary();
      });
      packsInput.addEventListener('input', refreshSummary);
      rateInput.addEventListener('input', () => {
        rateOverridden = true;
        refreshSummary();
      });
      payDateInput.addEventListener('input', () => {
        if (payDateInput.value && !selectedMode) {
          selectedMode = 'Gpay';
          body.querySelectorAll('#sf-mode-group .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === selectedMode));
        }
        refreshSummary();
      });

      body.querySelector('#sf-paid-today').addEventListener('click', () => {
        payDateInput.value = Store.todayISO();
        if (!selectedMode) {
          selectedMode = 'Gpay';
          body.querySelectorAll('#sf-mode-group .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === selectedMode));
        }
        refreshSummary();
      });

      body.querySelector('#sf-clear-paid').addEventListener('click', () => {
        payDateInput.value = '';
        selectedMode = '';
        body.querySelectorAll('#sf-mode-group .seg-btn').forEach((b) => b.classList.remove('active'));
        refreshSummary();
      });

      body.querySelectorAll('#sf-mode-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const clicked = btn.dataset.mode;
          selectedMode = selectedMode === clicked ? '' : clicked;
          body.querySelectorAll('#sf-mode-group .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === selectedMode));
        });
      });

      const delBtn = body.querySelector('#sf-delete');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          Store.deleteSale(existing.id);
          closeModal();
          showToast('Sale deleted', { actionLabel: 'Undo', onAction: () => Store.undoLastAction() });
        });
      }

      body.querySelector('#sale-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const packs = Math.max(1, Number(packsInput.value) || 1);
        const packSize = customPackMode ? Math.max(0.05, Number(customInput.value) || 0.25) : selectedPack;
        const payDate = payDateInput.value.trim();
        Store.upsertSale({
          id: existing ? existing.id : undefined,
          date: body.querySelector('#sf-date').value,
          customer: body.querySelector('#sf-customer').value,
          item: selectedItem,
          packSize,
          packs,
          qtyKg: Store.round2(packSize * packs),
          rate: Number(rateInput.value) || 0,
          paymentDate: payDate,
          paymentMode: payDate ? (selectedMode || 'Gpay') : selectedMode
        });
        closeModal();
        showToast(isEdit ? 'Sale updated' : 'Sale added', { type: 'success' });
      });

      refreshSummary();
    });
  }

  /* ========================================================================
     3. PURCHASES TAB
     ======================================================================== */
  function renderPurchases() {
    const el = document.getElementById('view-purchases');
    const state = Store.getState();
    const m = Store.computeDashboardMetrics();
    const [pA, pB] = state.partners;
    const items = state.rates.map((r) => r.item);
    const search = ui.purchasesSearch.trim().toLowerCase();

    const filtered = state.purchases
      .map((p) => ({ raw: p, d: Store.computePurchaseDerived(p) }))
      .filter(({ raw, d }) => {
        if (ui.purchasesFilter === 'incomplete' && !d.isIncomplete) return false;
        if (ui.purchasesFilter === 'reconciled' && d.isIncomplete) return false;
        if (ui.purchasesFilter.startsWith('item:')) {
          if (raw.item.toLowerCase() !== ui.purchasesFilter.slice(5).toLowerCase()) return false;
        }
        if (search) {
          const hay = `${raw.item} ${raw.paymentMode} ${raw.date} ${raw.remarks || ''} ${d.issues.join(' ')}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.raw.date || '').localeCompare(a.raw.date || ''));

    el.innerHTML = `
      <div class="summary-strip">
        <div class="strip-tile">
          <div class="strip-label">Total Landed</div>
          <div class="strip-val num">${Store.formatINR(m.totalPurchaseCost)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Extras</div>
          <div class="strip-val num">${Store.formatINR(m.totalExtraCharges)}</div>
        </div>
        <div class="strip-tile">
          <div class="strip-label">Flagged</div>
          <div class="strip-val ${m.incompletePurchases > 0 ? 'danger' : 'good'} num">${m.incompletePurchases}</div>
        </div>
      </div>

      <div class="toolbar">
        <div class="search-box">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input type="search" class="search-input" id="pur-search-input" placeholder="Search item, mode, remarks…" value="${esc(ui.purchasesSearch)}" />
          ${ui.purchasesSearch ? `<button type="button" class="search-clear" id="pur-search-clear" aria-label="Clear search">✕</button>` : ''}
        </div>
      </div>

      <div class="chip-row">
        <button type="button" class="filter-chip ${ui.purchasesFilter === 'all' ? 'active' : ''}" data-pfilter="all">All (${state.purchases.length})</button>
        <button type="button" class="filter-chip flag ${ui.purchasesFilter === 'incomplete' ? 'active' : ''}" data-pfilter="incomplete">Incomplete (${m.incompletePurchases})</button>
        <button type="button" class="filter-chip ${ui.purchasesFilter === 'reconciled' ? 'active' : ''}" data-pfilter="reconciled">Reconciled</button>
        ${items.map((name) => `
          <button type="button" class="filter-chip ${ui.purchasesFilter === `item:${name}` ? 'active' : ''}" data-pfilter="item:${esc(name)}">
            <span class="item-dot" style="background:${Store.getItemColor(name)};width:8px;height:8px;"></span>${esc(name)}
          </button>
        `).join('')}
      </div>

      <div class="entry-list">
        ${filtered.length === 0 ? `
          <div class="empty-state">
            <h4>No matching purchases</h4>
            <p>All clear here — or add a new stock purchase entry.</p>
            <button type="button" class="btn btn-primary btn-sm" id="btn-empty-add-pur">+ Add Purchase</button>
          </div>
        ` : filtered.map(({ raw, d }) => {
          const totalForBar = Math.max(d.totalCost, d.partnerSum, 1);
          const pctA = Math.max(0, (d.partnerA / totalForBar) * 100);
          const pctB = Math.max(0, (d.partnerB / totalForBar) * 100);
          return `
            <article class="entry-card ${d.isIncomplete ? 'incomplete-border' : 'paid-border'}">
              <div class="entry-top">
                <div class="entry-title-group">
                  <h3 class="entry-title">
                    <span class="item-dot" style="background:${Store.getItemColor(raw.item)};width:10px;height:10px;"></span>
                    <span>${esc(raw.item)}</span>
                    <span class="badge neutral">${Store.formatKG(d.qtyKg)}</span>
                    ${d.isIncomplete
                      ? `<span class="badge incomplete">⚠ Incomplete</span>`
                      : `<span class="badge paid">Reconciled</span>`}
                  </h3>
                  <p class="entry-sub">
                    <span>${Store.formatDateDisplay(raw.date)}</span>
                    <span>·</span>
                    <span>${esc(raw.paymentMode || '—')}</span>
                  </p>
                </div>
                <div class="entry-right">
                  <div class="entry-amount num">${Store.formatINR(d.totalCost)}</div>
                  <div style="font-size:11.5px;color:var(--ink-muted);">${Store.formatINR(d.costPerKg)}/kg</div>
                </div>
              </div>

              <div class="purchase-grid">
                <div class="p-cell">
                  <div class="p-cell-label">Amount Paid</div>
                  <div class="p-cell-val num">${Store.formatINR(d.amountPaid)}</div>
                </div>
                <div class="p-cell">
                  <div class="p-cell-label">Transport</div>
                  <div class="p-cell-val num ${d.transportBlank ? 'missing' : ''}">
                    ${d.transportBlank ? 'Blank' : Store.formatINR(d.transportCharges)}
                  </div>
                </div>
                <div class="p-cell">
                  <div class="p-cell-label">Expenses</div>
                  <div class="p-cell-val num">${Store.formatINR(d.expenses)}</div>
                </div>
                <div class="p-cell">
                  <div class="p-cell-label">Other Charges</div>
                  <div class="p-cell-val num">${Store.formatINR(d.otherCharges)}</div>
                </div>
              </div>

              ${d.remarks ? `<div class="purchase-remark"><strong>Remarks:</strong> ${esc(d.remarks)}</div>` : ''}

              <div class="purchase-splits">
                <div class="split-labels">
                  <span><span class="dot partner-a" style="margin-right:4px;"></span>${esc(pA)}: ${d.partnerABlank ? '<span style="color:var(--danger)">Blank</span>' : Store.formatINR(d.partnerA)}</span>
                  <span>${esc(pB)}: ${d.partnerBBlank ? '<span style="color:var(--danger)">Blank</span>' : Store.formatINR(d.partnerB)} <span class="dot partner-b" style="margin-left:4px;"></span></span>
                </div>
                <div class="split-bar">
                  <div class="partner-bar-seg a" style="width:${pctA}%"></div>
                  <div class="partner-bar-seg b" style="width:${pctB}%"></div>
                </div>
              </div>

              ${d.isIncomplete ? `
                <div class="issue-list">
                  ${d.issues.map((iss) => `<span class="badge incomplete">${esc(iss)}</span>`).join('')}
                </div>
              ` : ''}

              <div class="entry-meta-row">
                <span style="color:${d.isIncomplete ? 'var(--danger)' : 'var(--ink-muted)'};font-weight:${d.isIncomplete ? '700' : '500'};">
                  ${d.isIncomplete ? 'Needs reconciliation' : `Splits match ${Store.formatINR(d.partnerSum)}`}
                </span>
                <div class="entry-actions">
                  ${d.isIncomplete
                    ? `<button type="button" class="btn btn-primary btn-sm" data-edit-pur="${esc(raw.id)}">Complete Entry</button>`
                    : `<button type="button" class="btn btn-ghost btn-sm" data-remark-pur="${esc(raw.id)}">${d.remarks ? 'Note' : '+ Note'}</button>
                       <span class="badge paid" title="Payment &amp; splits completed — editing locked">🔒 Locked</span>`}
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;

    const pInput = document.getElementById('pur-search-input');
    pInput.addEventListener('input', (e) => {
      ui.purchasesSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderPurchases();
      const ref = document.getElementById('pur-search-input');
      if (ref) { ref.focus(); ref.setSelectionRange(pos, pos); }
    });
    const pClear = document.getElementById('pur-search-clear');
    if (pClear) pClear.addEventListener('click', () => { ui.purchasesSearch = ''; renderPurchases(); });

    const emptyAdd = document.getElementById('btn-empty-add-pur');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openPurchaseModal());

    el.querySelectorAll('[data-pfilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.purchasesFilter = chip.dataset.pfilter;
        renderPurchases();
      });
    });

    el.querySelectorAll('[data-edit-pur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.purchases.find((p) => p.id === btn.dataset.editPur);
        if (found) openPurchaseModal(found);
      });
    });

    el.querySelectorAll('[data-remark-pur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.purchases.find((p) => p.id === btn.dataset.remarkPur);
        if (found) openPurchaseRemarkModal(found);
      });
    });
  }

  function openPurchaseRemarkModal(purchase) {
    const html = `
      <form id="pur-remark-form">
        <p style="margin:0 0 10px;font-size:12.5px;color:var(--ink-secondary);">
          <strong>${esc(purchase.item)}</strong> · ${Store.formatDateDisplay(purchase.date)} <span class="badge paid" style="margin-left:4px;">Amounts Locked</span>
        </p>
        <div class="form-group">
          <label class="form-label" for="prm-text">Remarks / Notes</label>
          <textarea id="prm-text" class="form-control" placeholder="e.g. Supplier name, bill ref, packing details, unloading note…">${esc(purchase.remarks || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Save Remark</button>
      </form>
    `;
    openModal('Purchase Remarks', html, (body) => {
      body.querySelector('#pur-remark-form').addEventListener('submit', (e) => {
        e.preventDefault();
        Store.updatePurchaseRemarks(purchase.id, body.querySelector('#prm-text').value);
        closeModal();
        showToast('Purchase remark saved', { type: 'success' });
      });
    });
  }

  function openPurchaseModal(existing = null) {
    if (existing && !Store.computePurchaseDerived(existing).isIncomplete) {
      showToast('Completed purchases are locked and cannot be edited');
      return;
    }
    const state = Store.getState();
    const [pA, pB] = state.partners;
    const items = state.rates.map((r) => r.item);
    const isEdit = Boolean(existing);

    const draft = existing
      ? { ...existing }
      : {
          id: '',
          date: Store.todayISO(),
          item: items[0] || 'Varikee',
          amountPaid: '',
          qtyKg: '',
          paymentMode: 'Gpay',
          transportCharges: '',
          expenses: '',
          otherCharges: '',
          remarks: '',
          partnerA: '',
          partnerB: ''
        };

    const isKnownRateItem = items.some((name) => name.toLowerCase() === String(draft.item || '').toLowerCase());
    let isOtherSelected = Boolean(draft.item) && !isKnownRateItem;

    const presetOtherItems = ['Packing Bags', 'Covers / Pouches', 'Labels / Stickers', 'Sugar', 'Milk Powder', 'Cardamom', 'Masala', 'Coffee', 'Mixture', 'Fuel'];
    const pastCustomItems = state.purchases
      .map((p) => String(p.item || '').trim())
      .filter((name) => name && !items.some((r) => r.toLowerCase() === name.toLowerCase()));
    const otherChoices = Array.from(new Set([...pastCustomItems, ...presetOtherItems]));
    const draftInDropdown = otherChoices.some((o) => o.toLowerCase() === String(draft.item || '').toLowerCase());

    const html = `
      <form id="purchase-form">
        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="pf-date">Date of Purchase</label>
            <input type="date" id="pf-date" class="form-control" required value="${esc(draft.date)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Payment Mode</label>
            <div class="seg-group" id="pf-mode-group">
              ${['Gpay', 'Cash', 'UPI'].map((mode) => `
                <button type="button" class="seg-btn ${draft.paymentMode === mode ? 'active' : ''}" data-mode="${mode}" style="min-width:50px;padding:0 6px;">${mode}</button>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Purchase Item</label>
          <div class="seg-group" id="pf-item-group">
            ${items.map((name) => `
              <button type="button" class="seg-btn ${!isOtherSelected && draft.item.toLowerCase() === name.toLowerCase() ? 'active' : ''}" data-item="${esc(name)}">${esc(name)}</button>
            `).join('')}
            <button type="button" class="seg-btn ${isOtherSelected ? 'active' : ''}" data-item="__other__">Other</button>
          </div>
        </div>

        <div class="form-group" id="pf-other-item-wrap" ${isOtherSelected ? '' : 'hidden'}>
          <label class="form-label" for="pf-other-select">Select or Enter Item Name</label>
          <select id="pf-other-select" class="form-control" style="margin-bottom:6px;">
            <option value="">-- Choose Item --</option>
            ${otherChoices.map((o) => `<option value="${esc(o)}" ${isOtherSelected && draft.item.toLowerCase() === o.toLowerCase() ? 'selected' : ''}>${esc(o)}</option>`).join('')}
            <option value="__custom__" ${isOtherSelected && !draftInDropdown ? 'selected' : ''}>+ Type custom item name…</option>
          </select>
          <input type="text" id="pf-other-custom" class="form-control" placeholder="Enter item name (e.g. Tea Bags)" value="${isOtherSelected && !draftInDropdown ? esc(draft.item) : ''}" ${isOtherSelected && !draftInDropdown ? '' : 'hidden'} />
        </div>

        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="pf-amount">Amount Paid (₹)</label>
            <input type="number" step="any" min="0" id="pf-amount" class="form-control num" required placeholder="e.g. 4000" value="${esc(draft.amountPaid)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="pf-qty">QTY (KG)</label>
            <input type="number" step="any" min="0.01" id="pf-qty" class="form-control num" required placeholder="e.g. 20" value="${esc(draft.qtyKg)}" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="pf-transport">
            <span>Transport Charges (₹)</span>
            <span style="font-weight:500;color:var(--ink-muted);">blank flags review</span>
          </label>
          <input type="number" step="any" min="0" id="pf-transport" class="form-control num" placeholder="Leave blank if unknown" value="${draft.transportCharges === null || draft.transportCharges === undefined ? '' : esc(draft.transportCharges)}" />
          <div class="helper-chip-row">
            <button type="button" class="helper-chip" id="pf-trans-zero">₹0 (No transport)</button>
            <button type="button" class="helper-chip" id="pf-trans-250">+ ₹250</button>
          </div>
        </div>

        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="pf-expenses">Expenses (₹)</label>
            <input type="number" step="any" min="0" id="pf-expenses" class="form-control num" placeholder="0" value="${draft.expenses ? esc(draft.expenses) : ''}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="pf-other">Other Charges (₹)</label>
            <input type="number" step="any" min="0" id="pf-other" class="form-control num" placeholder="0" value="${draft.otherCharges ? esc(draft.otherCharges) : ''}" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="pf-remarks">Remarks / Notes</label>
          <textarea id="pf-remarks" class="form-control" style="min-height:68px;" placeholder="e.g. Supplier name, unloading, bags, bill ref…">${esc(draft.remarks || '')}</textarea>
        </div>

        <div class="computed-box">
          <div class="computed-row"><span>Landed Total Cost</span><strong id="pf-total-cost">₹0</strong></div>
          <div class="computed-row"><span>Landed Cost / KG</span><strong id="pf-cost-kg">₹0</strong></div>
          <div class="computed-row computed-total">
            <span>Split Variance</span>
            <strong id="pf-variance" style="color:var(--success);">₹0</strong>
          </div>
        </div>

        <div class="form-grid" style="margin-bottom:6px;">
          <div class="form-group">
            <label class="form-label" for="pf-pa">${esc(pA)} (₹)</label>
            <input type="number" step="any" min="0" id="pf-pa" class="form-control num" placeholder="Share ₹" value="${draft.partnerA === null || draft.partnerA === undefined ? '' : esc(draft.partnerA)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="pf-pb">${esc(pB)} (₹)</label>
            <input type="number" step="any" min="0" id="pf-pb" class="form-control num" placeholder="Share ₹" value="${draft.partnerB === null || draft.partnerB === undefined ? '' : esc(draft.partnerB)}" />
          </div>
        </div>
        <div class="helper-chip-row" style="margin-bottom:10px;">
          <button type="button" class="helper-chip" id="pf-split-50">Split 50/50</button>
          <button type="button" class="helper-chip" id="pf-all-a">All ${esc(pA)}</button>
          <button type="button" class="helper-chip" id="pf-all-b">All ${esc(pB)}</button>
          <button type="button" class="helper-chip" id="pf-fill-rem">Fill Balance</button>
        </div>

        <div class="form-actions">
          ${isEdit ? `<button type="button" class="btn btn-danger-outline" id="pf-delete">Delete</button>` : ''}
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Purchase' : 'Add Purchase'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Edit Purchase' : 'New Purchase', html, (body) => {
      let selectedItem = draft.item;
      let selectedMode = draft.paymentMode || 'Gpay';

      const amtInput = body.querySelector('#pf-amount');
      const qtyInput = body.querySelector('#pf-qty');
      const transInput = body.querySelector('#pf-transport');
      const expInput = body.querySelector('#pf-expenses');
      const otherInput = body.querySelector('#pf-other');
      const remarksInput = body.querySelector('#pf-remarks');
      const paInput = body.querySelector('#pf-pa');
      const pbInput = body.querySelector('#pf-pb');

      function calcTotal() {
        const amt = Number(amtInput.value) || 0;
        const trans = transInput.value === '' ? 0 : (Number(transInput.value) || 0);
        const exp = Number(expInput.value) || 0;
        const other = Number(otherInput.value) || 0;
        return Store.round2(amt + trans + exp + other);
      }

      function refresh() {
        const total = calcTotal();
        const qty = Number(qtyInput.value) || 0;
        const cpk = qty > 0 ? total / qty : 0;
        const pa = paInput.value === '' ? 0 : (Number(paInput.value) || 0);
        const pb = pbInput.value === '' ? 0 : (Number(pbInput.value) || 0);
        const variance = Store.round2(total - (pa + pb));

        body.querySelector('#pf-total-cost').textContent = Store.formatINR(total);
        body.querySelector('#pf-cost-kg').textContent = qty > 0 ? `${Store.formatINR(cpk)}/kg` : '—';
        const vEl = body.querySelector('#pf-variance');
        vEl.textContent = Math.abs(variance) < 0.01 ? 'Balanced ✓' : Store.formatINR(variance);
        vEl.style.color = Math.abs(variance) < 0.01 ? 'var(--success)' : 'var(--danger)';
      }

      const otherWrap = body.querySelector('#pf-other-item-wrap');
      const otherSelect = body.querySelector('#pf-other-select');
      const otherCustom = body.querySelector('#pf-other-custom');

      body.querySelectorAll('#pf-item-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          body.querySelectorAll('#pf-item-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
          if (btn.dataset.item === '__other__') {
            isOtherSelected = true;
            otherWrap.hidden = false;
            if (otherSelect.value === '__custom__') {
              otherCustom.hidden = false;
              otherCustom.focus();
            }
          } else {
            isOtherSelected = false;
            otherWrap.hidden = true;
            selectedItem = btn.dataset.item;
          }
        });
      });

      otherSelect.addEventListener('change', () => {
        if (otherSelect.value === '__custom__') {
          otherCustom.hidden = false;
          otherCustom.focus();
        } else {
          otherCustom.hidden = true;
          otherCustom.value = '';
        }
      });

      body.querySelectorAll('#pf-mode-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedMode = btn.dataset.mode;
          body.querySelectorAll('#pf-mode-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        });
      });

      body.querySelector('#pf-trans-zero').addEventListener('click', () => { transInput.value = '0'; refresh(); });
      body.querySelector('#pf-trans-250').addEventListener('click', () => { transInput.value = '250'; refresh(); });

      body.querySelector('#pf-split-50').addEventListener('click', () => {
        const total = calcTotal();
        const half = Store.round2(total / 2);
        paInput.value = half;
        pbInput.value = Store.round2(total - half);
        refresh();
      });
      body.querySelector('#pf-all-a').addEventListener('click', () => {
        paInput.value = calcTotal();
        pbInput.value = 0;
        refresh();
      });
      body.querySelector('#pf-all-b').addEventListener('click', () => {
        paInput.value = 0;
        pbInput.value = calcTotal();
        refresh();
      });
      body.querySelector('#pf-fill-rem').addEventListener('click', () => {
        const total = calcTotal();
        if (paInput.value !== '' && pbInput.value === '') {
          pbInput.value = Math.max(0, Store.round2(total - Number(paInput.value)));
        } else if (pbInput.value !== '' && paInput.value === '') {
          paInput.value = Math.max(0, Store.round2(total - Number(pbInput.value)));
        } else if (paInput.value === '' && pbInput.value === '') {
          const half = Store.round2(total / 2);
          paInput.value = half;
          pbInput.value = Store.round2(total - half);
        }
        refresh();
      });

      [amtInput, qtyInput, transInput, expInput, otherInput, paInput, pbInput].forEach((inp) => inp.addEventListener('input', refresh));

      const delBtn = body.querySelector('#pf-delete');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          Store.deletePurchase(existing.id);
          closeModal();
          showToast('Purchase deleted', { actionLabel: 'Undo', onAction: () => Store.undoLastAction() });
        });
      }

      body.querySelector('#purchase-form').addEventListener('submit', (e) => {
        e.preventDefault();
        let finalItem = selectedItem;
        if (isOtherSelected) {
          if (otherSelect.value === '__custom__') {
            finalItem = otherCustom.value.trim();
          } else {
            finalItem = (otherSelect.value || otherCustom.value || '').trim();
          }
          if (!finalItem) {
            showToast('Select or enter an item name for Other', { type: 'error' });
            if (otherSelect.value === '__custom__') otherCustom.focus();
            else otherSelect.focus();
            return;
          }
        }
        Store.upsertPurchase({
          id: existing ? existing.id : undefined,
          date: body.querySelector('#pf-date').value,
          item: finalItem,
          amountPaid: amtInput.value,
          qtyKg: qtyInput.value,
          paymentMode: selectedMode,
          transportCharges: transInput.value === '' ? null : Number(transInput.value),
          expenses: Number(expInput.value) || 0,
          otherCharges: Number(otherInput.value) || 0,
          remarks: remarksInput.value.trim(),
          partnerA: paInput.value === '' ? null : Number(paInput.value),
          partnerB: pbInput.value === '' ? null : Number(pbInput.value)
        });
        closeModal();
        showToast(isEdit ? 'Purchase updated' : 'Purchase added', { type: 'success' });
      });

      refresh();
    });
  }

  /* ========================================================================
     4. RATES TAB (PRICE)
     ======================================================================== */
  function renderRates() {
    const el = document.getElementById('view-rates');
    const state = Store.getState();
    const metrics = Store.computeDashboardMetrics();
    const costMap = new Map(metrics.items.map((it) => [it.item.toLowerCase(), it.lastCostPerKg]));

    el.innerHTML = `
      <div class="card" style="padding:12px 14px;background:var(--primary-soft);border-color:#BFE0D2;">
        <p style="margin:0;font-size:12.5px;color:#0F3B2E;">
          <strong>PRICE Rate Card:</strong> Changes here auto-suggest selling rates in the Sales tab immediately. You can still override individual sale rates anytime.
        </p>
      </div>

      <div id="rate-cards-list">
        ${state.rates.map((r) => {
          const lastCost = costMap.get(r.item.toLowerCase()) || 0;
          const margin = lastCost > 0 ? Store.round2(r.price1kg - lastCost) : null;
          return `
            <div class="rate-card" data-rate-id="${esc(r.id)}">
              <div class="rate-card-head">
                <span class="item-chip-title">
                  <input type="text" inputmode="numeric" class="rate-code-input" data-field="articleCode" value="${esc(r.articleCode || '')}" placeholder="Code" title="Article Code" />
                  <span class="item-dot" style="background:${r.color || Store.getItemColor(r.item)}"></span>
                  ${esc(r.item)}
                </span>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-secondary btn-sm" data-autofill-rate="${esc(r.id)}" title="Set 1/2 KG and 1/4 KG from 1 KG price">Auto ½ &amp; ¼</button>
                  <button type="button" class="btn btn-primary btn-sm" data-save-rate="${esc(r.id)}">Save</button>
                </div>
              </div>

              <div class="rate-inputs">
                <div class="rate-field">
                  <label>1 KG</label>
                  <div class="rate-input-wrap">
                    <span>₹</span>
                    <input type="number" step="1" min="0" class="rate-input" data-field="price1kg" value="${esc(r.price1kg)}" />
                  </div>
                </div>
                <div class="rate-field">
                  <label>1/2 KG</label>
                  <div class="rate-input-wrap">
                    <span>₹</span>
                    <input type="number" step="1" min="0" class="rate-input" data-field="priceHalf" value="${esc(r.priceHalf)}" />
                  </div>
                </div>
                <div class="rate-field">
                  <label>1/4 KG</label>
                  <div class="rate-input-wrap">
                    <span>₹</span>
                    <input type="number" step="1" min="0" class="rate-input" data-field="priceQuarter" value="${esc(r.priceQuarter)}" />
                  </div>
                </div>
              </div>

              <div class="rate-foot">
                <span>
                  ${lastCost > 0
                    ? `Last Cost: <strong class="num">${Store.formatINR(lastCost)}/kg</strong> · Est. margin: <strong class="num" style="color:${margin >= 0 ? 'var(--success)' : 'var(--danger)'};">${Store.formatINR(margin)}/kg</strong>`
                    : `No purchase history yet`}
                </span>
                ${state.rates.length > 1 ? `<button type="button" style="border:none;background:none;color:var(--danger);font-size:12px;font-weight:700;padding:2px 4px;" data-del-rate="${esc(r.id)}">Remove</button>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    el.querySelectorAll('[data-autofill-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = btn.closest('.rate-card');
        const p1 = Number(card.querySelector('[data-field="price1kg"]').value) || 0;
        const pHalf = Store.round2(p1 / 2);
        const pQuarter = Store.round2(pHalf / 2);
        card.querySelector('[data-field="priceHalf"]').value = pHalf;
        card.querySelector('[data-field="priceQuarter"]').value = pQuarter;
        showToast('Half & quarter rates filled — tap Save');
      });
    });

    el.querySelectorAll('[data-save-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.saveRate;
        const card = btn.closest('.rate-card');
        const existing = state.rates.find((r) => r.id === id);
        if (!existing) return;
        Store.upsertRate({
          ...existing,
          articleCode: card.querySelector('[data-field="articleCode"]').value.trim(),
          price1kg: Number(card.querySelector('[data-field="price1kg"]').value) || 0,
          priceHalf: Number(card.querySelector('[data-field="priceHalf"]').value) || 0,
          priceQuarter: Number(card.querySelector('[data-field="priceQuarter"]').value) || 0
        });
        showToast(`${existing.item} rates updated`, { type: 'success' });
      });
    });

    el.querySelectorAll('[data-del-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delRate;
        Store.deleteRate(id);
        showToast('Item removed from rate card', { actionLabel: 'Undo', onAction: () => Store.undoLastAction() });
      });
    });
  }

  function openAddRateModal() {
    const html = `
      <form id="rate-form">
        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="rf-code">Article Code</label>
            <input type="text" inputmode="numeric" id="rf-code" class="form-control num" placeholder="e.g. 104" />
          </div>
          <div class="form-group">
            <label class="form-label" for="rf-item">Item Name</label>
            <input type="text" id="rf-item" class="form-control" required placeholder="e.g. Coffee, Mixture" />
          </div>
        </div>
        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="rf-1kg">1 KG Price (₹)</label>
            <input type="number" step="1" min="0" id="rf-1kg" class="form-control num" required placeholder="320" />
          </div>
          <div class="form-group">
            <label class="form-label" for="rf-half">1/2 KG Price (₹)</label>
            <input type="number" step="1" min="0" id="rf-half" class="form-control num" required placeholder="160" />
          </div>
        </div>
        <div class="form-grid" style="margin-bottom:12px;">
          <div class="form-group">
            <label class="form-label" for="rf-quarter">1/4 KG Price (₹)</label>
            <input type="number" step="1" min="0" id="rf-quarter" class="form-control num" required placeholder="80" />
          </div>
          <div class="form-group">
            <label class="form-label" for="rf-color">Accent Color</label>
            <input type="color" id="rf-color" class="form-control" style="padding:4px;height:44px;" value="#0284C7" />
          </div>
        </div>
        <div class="helper-chip-row" style="margin-bottom:10px;">
          <button type="button" class="helper-chip" id="rf-auto">Auto-fill ½ &amp; ¼ from 1 KG</button>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Add Item to Rate Card</button>
      </form>
    `;
    openModal('Add Rate Card Item', html, (body) => {
      body.querySelector('#rf-auto').addEventListener('click', () => {
        const p1 = Number(body.querySelector('#rf-1kg').value) || 0;
        body.querySelector('#rf-half').value = Store.round2(p1 / 2);
        body.querySelector('#rf-quarter').value = Store.round2(p1 / 4);
      });
      body.querySelector('#rate-form').addEventListener('submit', (e) => {
        e.preventDefault();
        Store.upsertRate({
          articleCode: body.querySelector('#rf-code').value.trim(),
          item: body.querySelector('#rf-item').value,
          price1kg: Number(body.querySelector('#rf-1kg').value) || 0,
          priceHalf: Number(body.querySelector('#rf-half').value) || 0,
          priceQuarter: Number(body.querySelector('#rf-quarter').value) || 0,
          color: body.querySelector('#rf-color').value
        });
        closeModal();
        showToast('Item added to Rate Card', { type: 'success' });
      });
    });
  }

  /* ========================================================================
     5. WHATSAPP DAILY SUMMARY MODAL
     ======================================================================== */
  function openWhatsAppModal() {
    const state = Store.getState();
    const dates = Array.from(new Set(state.sales.map((s) => s.date).filter(Boolean))).sort((a, b) => b.localeCompare(a));
    const defaultDate = dates.includes(Store.todayISO()) ? Store.todayISO() : '';

    const html = `
      <div class="form-group">
        <label class="form-label" for="wa-date-select">Select Date</label>
        <select id="wa-date-select" class="form-control">
          <option value="">All Sales Dates (${state.sales.length} orders)</option>
          ${dates.map((d) => `<option value="${esc(d)}" ${d === defaultDate ? 'selected' : ''}>${Store.formatDateDisplay(d)}${d === Store.todayISO() ? ' (Today)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label class="form-label" for="wa-preview">WhatsApp Message Preview</label>
        <textarea id="wa-preview" class="form-control" style="min-height:220px;font-family:inherit;"></textarea>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" id="wa-copy" style="flex:1;">Copy Text</button>
        <button type="button" class="btn btn-whatsapp" id="wa-share" style="flex:1.2;">Share on WhatsApp</button>
      </div>
    `;

    openModal('WhatsApp Daily Summary', html, (body) => {
      const sel = body.querySelector('#wa-date-select');
      const txt = body.querySelector('#wa-preview');

      function updateText() {
        txt.value = Store.buildWhatsAppSummary(sel.value);
      }

      sel.addEventListener('change', updateText);
      updateText();

      body.querySelector('#wa-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(txt.value);
          showToast('Summary copied to clipboard', { type: 'success' });
        } catch (e) {
          txt.select();
          document.execCommand('copy');
          showToast('Summary copied', { type: 'success' });
        }
      });

      body.querySelector('#wa-share').addEventListener('click', () => {
        const url = `https://wa.me/?text=${encodeURIComponent(txt.value)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
      });
    });
  }

  /* ========================================================================
     6. INSTALL APP MODAL (Android Chrome & iPhone Safari)
     ======================================================================== */
  function openInstallModal() {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const html = `
      ${isStandalone ? `
        <div class="settings-section" style="background:var(--success-soft);border-color:var(--success-border);">
          <h3 style="color:var(--success);">✓ Already Installed</h3>
          <p style="margin:0;color:#065F46;">VG Sellers is running as an installed app on this device.</p>
        </div>
      ` : ''}

      ${ui.deferredInstallPrompt ? `
        <div class="settings-section" style="background:var(--primary-soft);border-color:#BFE0D2;">
          <h3>Instant Install Available</h3>
          <p>Add VG Sellers directly to your Home Screen for one-tap offline access.</p>
          <button type="button" class="btn btn-primary btn-block" id="btn-prompt-install">Install VG Sellers</button>
        </div>
      ` : ''}

      <div class="settings-section">
        <h3>Share as Android App (APK or Play-style Install)</h3>
        <ol class="guide-steps">
          <li><strong>Host on HTTPS (free, 1 min):</strong> Drag-and-drop this project folder onto <strong>app.netlify.com/drop</strong> (or GitHub Pages / Cloudflare Pages) to get an HTTPS link.</li>
          <li><strong>Option A — Instant Android App:</strong> Share that link on WhatsApp. Open it in <strong>Android Chrome → ⋮ → Install app</strong>. It installs full-screen with the VG Sellers icon and works offline.</li>
          <li><strong>Option B — Downloadable .APK file:</strong> Paste your HTTPS link into <strong>pwabuilder.com</strong> → <strong>Package for Stores → Android</strong> to download a signed <code>.apk</code> file you can share directly on WhatsApp.</li>
        </ol>
      </div>

      <div class="settings-section" style="margin-bottom:0;">
        <h3>iPhone / iPad (Safari)</h3>
        <ol class="guide-steps">
          <li>Open the HTTPS link in <strong>Safari</strong> (Chrome on iOS cannot install PWAs directly).</li>
          <li>Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom bar.</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
        </ol>
      </div>
    `;

    openModal('Install VG Sellers', html, (body) => {
      const installBtn = body.querySelector('#btn-prompt-install');
      if (installBtn && ui.deferredInstallPrompt) {
        installBtn.addEventListener('click', async () => {
          ui.deferredInstallPrompt.prompt();
          const result = await ui.deferredInstallPrompt.userChoice;
          if (result && result.outcome === 'accepted') {
            showToast('Installing VG Sellers…', { type: 'success' });
          }
          ui.deferredInstallPrompt = null;
          closeModal();
        });
      }
    });
  }

  /* ========================================================================
     7. SETTINGS / BACKUP / IMPORT-EXPORT / LIVE SYNC MODAL
     ======================================================================== */
  function openSettingsModal() {
    const state = Store.getState();
    const cfg = Sync.getConfig();
    const [pA, pB] = state.partners;

    const html = `
      <div class="settings-section">
        <h3>Backup &amp; Excel Export</h3>
        <p>Your ledger is stored offline in this browser. Export backups regularly or open CSVs in Excel.</p>
        <div class="btn-grid" style="margin-bottom:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="exp-json">Export JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="imp-json">Import JSON</button>
          <button type="button" class="btn btn-secondary btn-sm" id="exp-sales-csv">Sales CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" id="exp-pur-csv">Purchases CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" id="exp-rates-csv">Rates CSV</button>
          <button type="button" class="btn btn-secondary btn-sm" id="imp-csv">Import CSV</button>
        </div>
        <p style="margin:0;font-size:11.5px;color:var(--ink-muted);">CSV import auto-detects Excel SALES, Purchase, and PRICE headers (including fractions like <code>1/4</code>, <code>1/2</code>, and <code>BISCUT</code>).</p>
      </div>

      <div class="settings-section">
        <h3>Live Sync (Optional)</h3>
        <p>Share real-time updates between ${esc(pA)} and ${esc(pB)}'s phones using a free Google Sheet or Supabase table.</p>

        <div class="seg-group" id="sync-provider-group" style="margin-bottom:10px;">
          <button type="button" class="seg-btn ${cfg.provider === 'none' ? 'active' : ''}" data-prov="none">Local Only</button>
          <button type="button" class="seg-btn ${cfg.provider === 'sheets' ? 'active' : ''}" data-prov="sheets">Google Sheets</button>
          <button type="button" class="seg-btn ${cfg.provider === 'supabase' ? 'active' : ''}" data-prov="supabase">Supabase</button>
        </div>

        <div id="sync-sheets-fields" ${cfg.provider === 'sheets' ? '' : 'hidden'}>
          <div class="form-group">
            <label class="form-label" for="sync-sheets-url">Apps Script Web App URL</label>
            <input type="url" id="sync-sheets-url" class="form-control" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(cfg.sheetsUrl)}" />
          </div>
          <details style="margin-bottom:10px;">
            <summary style="font-size:12.5px;font-weight:700;color:var(--primary);cursor:pointer;">Show Google Apps Script code</summary>
            <pre class="code-block" id="apps-script-preview">${esc(Sync.APPS_SCRIPT_CODE)}</pre>
            <button type="button" class="btn btn-secondary btn-sm" id="copy-apps-script">Copy Apps Script</button>
          </details>
        </div>

        <div id="sync-supabase-fields" ${cfg.provider === 'supabase' ? '' : 'hidden'}>
          <p class="sync-hint">In Supabase Dashboard → <strong>Project Settings → API</strong>, copy your Project URL and <code>anon public</code> key. (Or switch to <strong>Local Only</strong> / <strong>Google Sheets</strong>.)</p>
          <div class="form-group">
            <label class="form-label" for="sync-sb-url">Supabase Project URL</label>
            <input type="url" id="sync-sb-url" class="form-control" placeholder="https://xyz.supabase.co" value="${esc(cfg.supabaseUrl)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sync-sb-key">Supabase Anon Public Key</label>
            <input type="text" id="sync-sb-key" class="form-control" placeholder="eyJhbGciOi..." value="${esc(cfg.supabaseKey)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sync-sb-id">Shared Ledger ID</label>
            <input type="text" id="sync-sb-id" class="form-control" value="${esc(cfg.ledgerId || 'vijiyan-gokul-main')}" />
          </div>
          <details style="margin-bottom:10px;">
            <summary style="font-size:12.5px;font-weight:700;color:var(--primary);cursor:pointer;">Show Supabase SQL schema</summary>
            <pre class="code-block">${esc(Sync.SUPABASE_SQL)}</pre>
            <button type="button" class="btn btn-secondary btn-sm" id="copy-sb-sql">Copy SQL</button>
          </details>
        </div>

        <div class="sync-warning-note" id="sync-missing-note" hidden></div>

        <div id="sync-controls" ${cfg.provider === 'none' ? 'hidden' : ''}>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;margin-bottom:10px;">
            <input type="checkbox" id="sync-auto" ${cfg.autoSync ? 'checked' : ''} style="width:18px;height:18px;" />
            Auto-push changes when online
          </label>
          <div class="btn-grid">
            <button type="button" class="btn btn-primary btn-sm" id="sync-push-now">↑ Push Local</button>
            <button type="button" class="btn btn-secondary btn-sm" id="sync-pull-now">↓ Pull Remote</button>
          </div>
          ${cfg.lastSyncedAt ? `<p style="margin:8px 0 0;font-size:11.5px;color:var(--ink-muted);">Last synced: ${new Date(cfg.lastSyncedAt).toLocaleString('en-IN')}</p>` : ''}
        </div>
        <button type="button" class="btn btn-secondary btn-sm btn-block" id="sync-save-cfg" style="margin-top:8px;">Save Sync Settings</button>
      </div>

      <div class="settings-section">
        <h3>UPI Payment QR</h3>
        <p>Used in Billing, Receipts, and WhatsApp summaries for instant scan-to-pay.</p>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="form-group">
            <label class="form-label" for="upi-cfg-id">UPI ID</label>
            <input type="text" id="upi-cfg-id" class="form-control" value="${esc(Store.getUpiConfig().upiId)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="upi-cfg-name">Payee Name</label>
            <input type="text" id="upi-cfg-name" class="form-control" value="${esc(Store.getUpiConfig().upiName)}" />
          </div>
        </div>
        <div class="btn-grid">
          <button type="button" class="btn btn-primary btn-sm" id="save-upi-cfg">Save UPI ID</button>
          <button type="button" class="btn btn-secondary btn-sm" id="preview-upi-qr">Show QR Code</button>
        </div>
      </div>

      <div class="settings-section">
        <h3>Partner Names</h3>
        <div class="form-grid" style="margin-bottom:8px;">
          <div class="form-group">
            <label class="form-label" for="partner-a-name">Partner 1</label>
            <input type="text" id="partner-a-name" class="form-control" value="${esc(pA)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="partner-b-name">Partner 2</label>
            <input type="text" id="partner-b-name" class="form-control" value="${esc(pB)}" />
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="save-partners">Update Names</button>
      </div>

      <div class="settings-section">
        <h3>App Lock &amp; Login</h3>
        <p>Signed in as <strong>${esc(Auth.getCurrentUser())}</strong>. Lock the app when handing the phone over, or update credentials below.</p>
        <button type="button" class="btn btn-secondary btn-sm btn-block" id="btn-lock-now" style="margin-bottom:10px;">Lock App / Sign Out</button>
        <details>
          <summary style="font-size:12.5px;font-weight:700;color:var(--primary);cursor:pointer;">Change User ID or Password</summary>
          <div class="form-grid" style="margin:8px 0;">
            <div class="form-group">
              <label class="form-label" for="chg-cur-pass">Current Password</label>
              <input type="password" id="chg-cur-pass" class="form-control" placeholder="Current" />
            </div>
            <div class="form-group">
              <label class="form-label" for="chg-new-user">New User ID</label>
              <input type="text" id="chg-new-user" class="form-control" value="${esc(Auth.getCurrentUser())}" autocapitalize="characters" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="chg-new-pass">New Password</label>
            <input type="password" id="chg-new-pass" class="form-control" placeholder="Min 4 characters" />
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-creds">Update Login</button>
        </details>
      </div>

      <div class="settings-section" style="margin-bottom:0;border-color:var(--danger-border);background:var(--danger-soft);">
        <h3 style="color:var(--danger);">Reset Sample Data</h3>
        <p style="color:#8A1C13;">Restore the original sample rows from your Excel workbook (SALES, Purchase, PRICE).</p>
        <button type="button" class="btn btn-danger-outline btn-sm" id="btn-reset-demo">Restore Sample Workbook Data</button>
      </div>
    `;

    openModal('Backup, Sync & Settings', html, (body) => {
      const fileInput = document.getElementById('hidden-file-input');
      let selectedProv = cfg.provider;

      body.querySelector('#exp-json').addEventListener('click', () => {
        downloadFile(`vg-sellers-backup-${Store.todayISO()}.json`, Store.exportJSON(), 'application/json');
        showToast('JSON backup downloaded', { type: 'success' });
      });
      body.querySelector('#exp-sales-csv').addEventListener('click', () => {
        downloadFile(`vg-sellers-sales-${Store.todayISO()}.csv`, Store.exportSalesCSV(), 'text/csv;charset=utf-8');
        showToast('Sales CSV downloaded', { type: 'success' });
      });
      body.querySelector('#exp-pur-csv').addEventListener('click', () => {
        downloadFile(`vg-sellers-purchases-${Store.todayISO()}.csv`, Store.exportPurchasesCSV(), 'text/csv;charset=utf-8');
        showToast('Purchases CSV downloaded', { type: 'success' });
      });
      body.querySelector('#exp-rates-csv').addEventListener('click', () => {
        downloadFile(`vg-sellers-rates-${Store.todayISO()}.csv`, Store.exportRatesCSV(), 'text/csv;charset=utf-8');
        showToast('Rates CSV downloaded', { type: 'success' });
      });

      body.querySelector('#imp-json').addEventListener('click', () => {
        ui.importMode = 'json';
        fileInput.accept = '.json,application/json';
        fileInput.value = '';
        fileInput.click();
      });
      body.querySelector('#imp-csv').addEventListener('click', () => {
        ui.importMode = 'csv';
        fileInput.accept = '.csv,text/csv';
        fileInput.value = '';
        fileInput.click();
      });

      const missingNote = body.querySelector('#sync-missing-note');

      function readDraftSyncCfg() {
        return {
          provider: selectedProv,
          autoSync: body.querySelector('#sync-auto').checked,
          sheetsUrl: body.querySelector('#sync-sheets-url').value.trim(),
          supabaseUrl: body.querySelector('#sync-sb-url').value.trim(),
          supabaseKey: body.querySelector('#sync-sb-key').value.trim(),
          ledgerId: body.querySelector('#sync-sb-id').value.trim() || 'vijiyan-gokul-main'
        };
      }

      function refreshMissingNote() {
        const draft = readDraftSyncCfg();
        const missing = Sync.getMissingFields(draft);
        if (missing) {
          missingNote.hidden = false;
          missingNote.innerHTML = `<span>Enter <strong>${esc(missing)}</strong> to activate online sync — or tap <strong>Local Only</strong> to keep using the app without a warning.</span>`;
        } else {
          missingNote.hidden = true;
          missingNote.innerHTML = '';
        }
      }

      body.querySelectorAll('#sync-provider-group .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedProv = btn.dataset.prov;
          body.querySelectorAll('#sync-provider-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
          body.querySelector('#sync-sheets-fields').hidden = selectedProv !== 'sheets';
          body.querySelector('#sync-supabase-fields').hidden = selectedProv !== 'supabase';
          body.querySelector('#sync-controls').hidden = selectedProv === 'none';
          refreshMissingNote();
        });
      });

      ['#sync-sheets-url', '#sync-sb-url', '#sync-sb-key'].forEach((sel) => {
        body.querySelector(sel).addEventListener('input', refreshMissingNote);
      });

      function persistSyncFields() {
        const draft = readDraftSyncCfg();
        Sync.saveConfig(draft);
        return draft;
      }

      refreshMissingNote();

      body.querySelector('#sync-save-cfg').addEventListener('click', () => {
        const draft = persistSyncFields();
        const missing = Sync.getMissingFields(draft);
        if (missing) {
          showToast(`Saved — enter ${missing} or pick Local Only`);
        } else {
          showToast('Sync settings saved', { type: 'success' });
        }
      });

      body.querySelector('#sync-push-now').addEventListener('click', async () => {
        persistSyncFields();
        const res = await Sync.push(Store.getState());
        showToast(res.ok ? 'Pushed latest ledger to cloud!' : (res.needsSetup ? res.error : `Push failed: ${res.error}`), {
          type: res.ok ? 'success' : (res.needsSetup ? '' : 'error')
        });
      });

      body.querySelector('#sync-pull-now').addEventListener('click', async () => {
        persistSyncFields();
        const res = await Sync.pull();
        if (!res.ok) {
          showToast(res.needsSetup ? res.error : `Pull failed: ${res.error}`, { type: res.needsSetup ? '' : 'error' });
        } else if (res.empty) {
          showToast('Remote sheet/table is empty — tap Push Local first.');
        } else {
          try {
            Store.replaceState(res.data, false);
            showToast('Pulled latest ledger from cloud!', { type: 'success' });
          } catch (err) {
            showToast('Remote data format was invalid', { type: 'error' });
          }
        }
      });

      const copyTextSafe = async (value, successMsg) => {
        try {
          await navigator.clipboard.writeText(value);
        } catch (e) {
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast(successMsg, { type: 'success' });
      };

      const copyGS = body.querySelector('#copy-apps-script');
      if (copyGS) copyGS.addEventListener('click', () => copyTextSafe(Sync.APPS_SCRIPT_CODE, 'Apps Script copied!'));
      const copySQL = body.querySelector('#copy-sb-sql');
      if (copySQL) copySQL.addEventListener('click', () => copyTextSafe(Sync.SUPABASE_SQL, 'SQL schema copied!'));

      body.querySelector('#save-upi-cfg').addEventListener('click', () => {
        Store.updateUpiConfig(
          body.querySelector('#upi-cfg-id').value,
          body.querySelector('#upi-cfg-name').value
        );
        showToast('UPI ID updated!', { type: 'success' });
      });
      body.querySelector('#preview-upi-qr').addEventListener('click', () => {
        Store.updateUpiConfig(
          body.querySelector('#upi-cfg-id').value,
          body.querySelector('#upi-cfg-name').value
        );
        closeModal();
        openUpiQrModal();
      });

      body.querySelector('#save-partners').addEventListener('click', () => {
        Store.updatePartners(
          body.querySelector('#partner-a-name').value,
          body.querySelector('#partner-b-name').value
        );
        showToast('Partner names updated', { type: 'success' });
      });

      body.querySelector('#btn-lock-now').addEventListener('click', () => {
        closeModal();
        lockApp();
      });

      body.querySelector('#btn-save-creds').addEventListener('click', async () => {
        const res = await Auth.updateCredentials(
          Auth.getCurrentUser(),
          body.querySelector('#chg-cur-pass').value,
          body.querySelector('#chg-new-user').value,
          body.querySelector('#chg-new-pass').value
        );
        if (res.ok) {
          body.querySelector('#chg-cur-pass').value = '';
          body.querySelector('#chg-new-pass').value = '';
          showToast('Login credentials updated!', { type: 'success' });
        } else {
          showToast(res.error, { type: 'error' });
        }
      });

      body.querySelector('#btn-reset-demo').addEventListener('click', () => {
        Store.resetToSampleData();
        closeModal();
        showToast('Restored Excel sample data', { actionLabel: 'Undo', onAction: () => Store.undoLastAction() });
      });
    });
  }

  /* Main Render Dispatch */
  function renderCurrentTab() {
    updateNavBadges();
    if (ui.activeTab === 'dashboard') renderDashboard();
    else if (ui.activeTab === 'billing') renderBilling();
    else if (ui.activeTab === 'sales') renderSales();
    else if (ui.activeTab === 'purchases') renderPurchases();
    else if (ui.activeTab === 'rates') renderRates();
    else if (ui.activeTab === 'ai') renderAiTab();
  }

  /* Smart Online Two-Way Sync (pulls newer remote data automatically on open/resume) */
  let lastAutoPullTs = 0;
  async function syncWithCloud(opts = { manual: false }) {
    const cfg = Sync.getConfig();
    if (cfg.provider === 'none') {
      if (opts.manual) openSettingsModal();
      return;
    }
    if (!Sync.isConfigured(cfg)) {
      if (opts.manual) {
        openSettingsModal();
        showToast(`Enter ${Sync.getMissingFields(cfg)} or switch to Local Only`);
      }
      return;
    }
    if (!navigator.onLine) {
      if (opts.manual) showToast('Offline — changes stay saved locally', { type: 'error' });
      return;
    }
    if (!opts.manual && Date.now() - lastAutoPullTs < 8000) return;
    lastAutoPullTs = Date.now();

    const res = await Sync.pull();
    if (!res.ok) {
      if (opts.manual) showToast(`Sync failed: ${res.error}`, { type: 'error' });
      return;
    }
    if (res.empty) {
      const pushed = await Sync.push(Store.getState());
      if (opts.manual) {
        showToast(pushed.ok ? 'Uploaded ledger to cloud!' : `Push failed: ${pushed.error}`, {
          type: pushed.ok ? 'success' : 'error'
        });
      }
      return;
    }

    const remoteTime = Date.parse(res.data && res.data.updatedAt ? res.data.updatedAt : '') || 0;
    const localTime = Date.parse(Store.getState().updatedAt || '') || 0;
    if (remoteTime > localTime) {
      try {
        Store.replaceState(res.data, false);
        if (opts.manual) showToast('Updated with latest online entries!', { type: 'success' });
        else showToast('Synced latest updates', { type: 'success', duration: 2200 });
      } catch (err) {
        if (opts.manual) showToast('Remote data format was invalid', { type: 'error' });
      }
    } else if (localTime > remoteTime) {
      const pushed = await Sync.push(Store.getState());
      if (opts.manual) {
        showToast(pushed.ok ? 'Synced local changes online!' : `Push failed: ${pushed.error}`, {
          type: pushed.ok ? 'success' : 'error'
        });
      }
    } else if (opts.manual) {
      showToast('Already up to date!', { type: 'success' });
    }
  }

  /* Login Gate Helpers */
  function showAuthGate() {
    const gate = document.getElementById('auth-gate');
    const errEl = document.getElementById('auth-error');
    const passEl = document.getElementById('auth-pass');
    gate.hidden = false;
    errEl.hidden = true;
    if (passEl) passEl.value = '';
    document.body.style.overflow = 'hidden';
    setTimeout(() => {
      const userEl = document.getElementById('auth-user');
      if (userEl && !userEl.value) userEl.focus();
      else if (passEl) passEl.focus();
    }, 80);
  }

  function hideAuthGate() {
    const gate = document.getElementById('auth-gate');
    gate.hidden = true;
    document.body.style.overflow = '';
  }

  function lockApp() {
    Auth.logout();
    showAuthGate();
    showToast('App locked');
  }

  function bindAuthGate() {
    const form = document.getElementById('auth-form');
    const card = form.closest('.auth-card');
    const userEl = document.getElementById('auth-user');
    const passEl = document.getElementById('auth-pass');
    const remEl = document.getElementById('auth-remember');
    const errEl = document.getElementById('auth-error');
    const toggleBtn = document.getElementById('auth-toggle-pass');

    toggleBtn.addEventListener('click', () => {
      const isHidden = passEl.type === 'password';
      passEl.type = isHidden ? 'text' : 'password';
      toggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.hidden = true;
      const ok = await Auth.verify(userEl.value, passEl.value);
      if (ok) {
        Auth.setSession(userEl.value, remEl.checked);
        hideAuthGate();
        showToast(`Welcome, ${Auth.getCurrentUser()}!`, { type: 'success' });
        syncWithCloud({ manual: false });
      } else {
        errEl.textContent = 'Invalid User ID or Password. Please try again.';
        errEl.hidden = false;
        card.classList.remove('shake');
        void card.offsetWidth;
        card.classList.add('shake');
        passEl.select();
      }
    });

    if (Auth.isAuthenticated()) {
      hideAuthGate();
    } else {
      showAuthGate();
    }
  }

  /* Event Wiring & Boot */
  function init() {
    bindAuthGate();

    // Bottom nav
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Header buttons
    document.getElementById('header-subtitle').addEventListener('click', () => {
      const st = Sync.getStatus().status;
      if (st === 'error' || st === 'needs-setup') openSettingsModal();
    });
    document.getElementById('btn-quick-sync').addEventListener('click', () => syncWithCloud({ manual: true }));
    document.getElementById('btn-lock-header').addEventListener('click', lockApp);
    document.getElementById('btn-install-header').addEventListener('click', openInstallModal);
    document.getElementById('btn-sync-header').addEventListener('click', openSettingsModal);

    // Contextual FAB
    document.getElementById('fab-add').addEventListener('click', () => {
      if (ui.activeTab === 'purchases') openPurchaseModal();
      else if (ui.activeTab === 'rates') openAddRateModal();
      else openSaleModal();
    });

    // Modal dismiss
    document.getElementById('modal-close').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !document.getElementById('modal-backdrop').hidden) closeModal();
    });

    // File import handler
    document.getElementById('hidden-file-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          if (ui.importMode === 'json' || file.name.toLowerCase().endsWith('.json')) {
            Store.importJSON(String(reader.result));
            closeModal();
            showToast('JSON backup restored!', { type: 'success' });
          } else {
            const info = Store.importCSVSmart(String(reader.result));
            closeModal();
            showToast(`Imported ${info.count} ${info.type} rows!`, { type: 'success' });
          }
        } catch (err) {
          showToast(err.message || 'Import failed', { type: 'error', duration: 5000 });
        }
      };
      reader.readAsText(file);
    });

    // Store & Sync subscriptions
    Store.subscribe((nextState, meta) => {
      renderCurrentTab();
      if (meta && meta.notifySync) Sync.scheduleAutoPush(nextState);
    });
    Sync.subscribe(renderHeaderStatus);

    // Install prompt capture (Android Chrome / Desktop Edge & Chrome)
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      ui.deferredInstallPrompt = e;
      const btn = document.getElementById('btn-install-header');
      if (btn) btn.style.background = 'rgba(246, 200, 95, 0.28)';
    });

    // Register Service Worker
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    }

    // Handle initial hash & PWA shortcut query (?new=1)
    const rawHash = location.hash.replace(/^#/, '');
    const [tabPart, queryPart] = rawHash.split('?');
    switchTab(tabPart || 'dashboard');
    renderHeaderStatus();

    if (queryPart && queryPart.includes('new=1')) {
      if (tabPart === 'purchases') setTimeout(() => openPurchaseModal(), 120);
      else if (tabPart === 'sales') setTimeout(() => openSaleModal(), 120);
    }

    // Auto-pull latest shared updates when online on open, reconnect, or tab resume
    if (Auth.isAuthenticated()) syncWithCloud({ manual: false });
    window.addEventListener('online', () => {
      if (Auth.isAuthenticated()) syncWithCloud({ manual: false });
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Auth.isAuthenticated()) syncWithCloud({ manual: false });
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
