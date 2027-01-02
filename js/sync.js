/* Optional live sync adapters: Google Sheets (Apps Script Web App) & Supabase REST */
(function (global) {
  const SYNC_CONFIG_KEY = 'crate_ledger_sync_cfg_v1';

  const APPS_SCRIPT_CODE = `// Deploy as Web App: Execute as "Me", Who has access: "Anyone"
// Sheet tabs are created automatically on first sync.
const SHEET_ID = SpreadsheetApp.getActiveSpreadsheet().getId();

function getOrCreateSheet(name) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  return sheet;
}

function doGet() {
  const sheet = getOrCreateSheet('CrateLedgerSync');
  const raw = sheet.getRange('A1').getValue();
  const output = raw ? raw : JSON.stringify({ empty: true });
  return ContentService.createTextOutput(output).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    const sheet = getOrCreateSheet('CrateLedgerSync');
    sheet.getRange('A1').setValue(JSON.stringify(payload));
    sheet.getRange('B1').setValue(new Date().toISOString());

    // Optional human-readable mirror tabs
    writeTab('SALES_LIVE', ['Date','Customer Name','Sold Item','Pack KG','Packs','QTY KG','Rate','Payment Date','Payment Mode'],
      (payload.sales || []).map(s => [s.date, s.customer, s.item, s.packSize, s.packs, s.qtyKg, s.rate, s.paymentDate, s.paymentMode]));
    writeTab('PURCHASE_LIVE', ['Date','Item','Amount Paid','QTY KG','Mode','Transport','Expenses','Other Charges', (payload.partners||['Vijiyan','Gokul'])[0], (payload.partners||['Vijiyan','Gokul'])[1], 'Remarks'],
      (payload.purchases || []).map(p => [p.date, p.item, p.amountPaid, p.qtyKg, p.paymentMode, p.transportCharges ?? '', p.expenses ?? 0, p.otherCharges ?? 0, p.partnerA ?? '', p.partnerB ?? '', p.remarks ?? '']));
    writeTab('PRICE_LIVE', ['Item','1KG','1/2 KG','1/4 KG'],
      (payload.rates || []).map(r => [r.item, r.price1kg, r.priceHalf, r.priceQuarter]));

    return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedAt: payload.updatedAt }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function writeTab(name, headers, rows) {
  const sheet = getOrCreateSheet(name);
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
}`;

  const SUPABASE_SQL = `-- Run once in Supabase SQL Editor
create table if not exists crate_ledger_sync (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table crate_ledger_sync enable row level security;

-- Shared workspace policy (tighten with Auth if deploying publicly)
create policy "Allow ledger sync read/write"
  on crate_ledger_sync
  for all
  using (true)
  with check (true);`;

  let config = {
    provider: 'none', // 'none' | 'sheets' | 'supabase'
    autoSync: true,
    sheetsUrl: '',
    supabaseUrl: '',
    supabaseKey: '',
    ledgerId: 'vijiyan-gokul-main',
    lastSyncedAt: ''
  };

  let status = 'local'; // 'local' | 'needs-setup' | 'synced' | 'syncing' | 'offline' | 'error'
  let lastError = '';
  let syncTimer = null;
  const listeners = new Set();

  function isValidHttpsUrl(raw) {
    if (!raw) return false;
    try {
      const u = new URL(String(raw).trim());
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch (e) {
      return false;
    }
  }

  function getMissingFields(cfg = config) {
    if (cfg.provider === 'sheets') {
      if (!cfg.sheetsUrl || !cfg.sheetsUrl.trim()) return 'Google Apps Script Web App URL';
      if (!isValidHttpsUrl(cfg.sheetsUrl)) return 'valid Google Apps Script URL (https://...)';
      return '';
    }
    if (cfg.provider === 'supabase') {
      const hasUrl = Boolean(cfg.supabaseUrl && cfg.supabaseUrl.trim());
      const hasKey = Boolean(cfg.supabaseKey && cfg.supabaseKey.trim());
      if (!hasUrl && !hasKey) return 'Supabase Project URL and Anon Key';
      if (!hasUrl) return 'Supabase Project URL';
      if (!isValidHttpsUrl(cfg.supabaseUrl)) return 'valid Supabase Project URL (https://xyz.supabase.co)';
      if (!hasKey) return 'Supabase Anon Key';
      return '';
    }
    return '';
  }

  function isConfigured(cfg = config) {
    return cfg.provider !== 'none' && getMissingFields(cfg) === '';
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      if (raw) config = { ...config, ...JSON.parse(raw) };
    } catch (e) {}
    updateOfflineStatus();
  }

  function saveConfig(next) {
    config = {
      ...config,
      ...next,
      sheetsUrl: String((next.sheetsUrl !== undefined ? next.sheetsUrl : config.sheetsUrl) || '').trim(),
      supabaseUrl: String((next.supabaseUrl !== undefined ? next.supabaseUrl : config.supabaseUrl) || '').trim().replace(/\/+$/, ''),
      supabaseKey: String((next.supabaseKey !== undefined ? next.supabaseKey : config.supabaseKey) || '').trim()
    };
    try {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(config));
    } catch (e) {}
    lastError = '';
    if (!navigator.onLine) {
      status = 'offline';
    } else if (config.provider === 'none') {
      status = 'local';
    } else if (!isConfigured(config)) {
      status = 'needs-setup';
    } else if (config.lastSyncedAt) {
      status = 'synced';
    } else {
      status = 'local';
    }
    notify();
  }

  function notify() {
    listeners.forEach((fn) => {
      try { fn({ config, status, lastError }); } catch (e) {}
    });
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function updateOfflineStatus() {
    if (!navigator.onLine) {
      status = 'offline';
    } else if (config.provider === 'none') {
      status = 'local';
    } else if (!isConfigured(config)) {
      status = 'needs-setup';
      lastError = '';
    } else if (config.lastSyncedAt) {
      status = 'synced';
    } else {
      status = 'local';
    }
    notify();
  }

  async function push(state) {
    if (config.provider === 'none') return { ok: false, error: 'Sync is disabled.' };
    const missing = getMissingFields(config);
    if (missing) {
      status = 'needs-setup';
      lastError = '';
      notify();
      return { ok: false, needsSetup: true, error: `Enter ${missing} in Settings → Live Sync.` };
    }
    if (!navigator.onLine) {
      status = 'offline';
      notify();
      return { ok: false, error: 'You are offline. Saved locally.' };
    }

    status = 'syncing';
    lastError = '';
    notify();

    try {
      if (config.provider === 'sheets') {
        if (!config.sheetsUrl) throw new Error('Enter your Google Apps Script Web App URL.');
        const res = await fetch(config.sheetsUrl.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // Avoids CORS preflight on Apps Script
          body: JSON.stringify(state)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.ok === false) throw new Error(json.error || 'Apps Script error');
      } else if (config.provider === 'supabase') {
        if (!config.supabaseUrl || !config.supabaseKey) {
          throw new Error('Enter Supabase Project URL and Anon Key.');
        }
        const base = config.supabaseUrl.trim().replace(/\/$/, '');
        const res = await fetch(`${base}/rest/v1/crate_ledger_sync`, {
          method: 'POST',
          headers: {
            apikey: config.supabaseKey.trim(),
            Authorization: `Bearer ${config.supabaseKey.trim()}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates'
          },
          body: JSON.stringify({
            id: (config.ledgerId || 'vijiyan-gokul-main').trim(),
            data: state,
            updated_at: state.updatedAt || new Date().toISOString()
          })
        });
        if (!res.ok) {
          const msg = await res.text();
          throw new Error(`Supabase error ${res.status}: ${msg.slice(0, 120)}`);
        }
      }
      config.lastSyncedAt = new Date().toISOString();
      saveConfig({ lastSyncedAt: config.lastSyncedAt });
      status = 'synced';
      notify();
      return { ok: true };
    } catch (err) {
      status = 'error';
      lastError = err.message || 'Sync failed';
      notify();
      return { ok: false, error: lastError };
    }
  }

  async function pull() {
    if (config.provider === 'none') return { ok: false, error: 'Sync is disabled.' };
    const missing = getMissingFields(config);
    if (missing) {
      status = 'needs-setup';
      lastError = '';
      notify();
      return { ok: false, needsSetup: true, error: `Enter ${missing} in Settings → Live Sync.` };
    }
    if (!navigator.onLine) {
      status = 'offline';
      notify();
      return { ok: false, error: 'You are offline.' };
    }

    status = 'syncing';
    lastError = '';
    notify();

    try {
      let remoteData = null;
      if (config.provider === 'sheets') {
        if (!config.sheetsUrl) throw new Error('Enter your Google Apps Script Web App URL.');
        const sep = config.sheetsUrl.includes('?') ? '&' : '?';
        const res = await fetch(`${config.sheetsUrl.trim()}${sep}_t=${Date.now()}`, { method: 'GET' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.empty) {
          status = 'local';
          notify();
          return { ok: true, empty: true };
        }
        remoteData = json;
      } else if (config.provider === 'supabase') {
        if (!config.supabaseUrl || !config.supabaseKey) {
          throw new Error('Enter Supabase Project URL and Anon Key.');
        }
        const base = config.supabaseUrl.trim().replace(/\/$/, '');
        const id = encodeURIComponent((config.ledgerId || 'vijiyan-gokul-main').trim());
        const res = await fetch(`${base}/rest/v1/crate_ledger_sync?id=eq.${id}&select=data,updated_at`, {
          method: 'GET',
          headers: {
            apikey: config.supabaseKey.trim(),
            Authorization: `Bearer ${config.supabaseKey.trim()}`
          }
        });
        if (!res.ok) throw new Error(`Supabase error ${res.status}`);
        const rows = await res.json();
        if (!rows || rows.length === 0) {
          status = 'local';
          notify();
          return { ok: true, empty: true };
        }
        remoteData = rows[0].data;
      }

      config.lastSyncedAt = new Date().toISOString();
      saveConfig({ lastSyncedAt: config.lastSyncedAt });
      status = 'synced';
      notify();
      return { ok: true, data: remoteData };
    } catch (err) {
      status = 'error';
      lastError = err.message || 'Pull failed';
      notify();
      return { ok: false, error: lastError };
    }
  }

  function scheduleAutoPush(state) {
    if (!config.autoSync || !isConfigured(config) || !navigator.onLine) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      push(state);
    }, 1200);
  }

  window.addEventListener('online', updateOfflineStatus);
  window.addEventListener('offline', updateOfflineStatus);

  loadConfig();

  global.CrateSync = {
    APPS_SCRIPT_CODE,
    SUPABASE_SQL,
    getConfig: () => ({ ...config }),
    getStatus: () => ({ status, lastError }),
    getMissingFields,
    isConfigured,
    saveConfig,
    subscribe,
    push,
    pull,
    scheduleAutoPush
  };
})(window);
