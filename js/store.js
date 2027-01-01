/* Offline-first localStorage store, calculation engine, and CSV/JSON import-export */
(function (global) {
  const STORAGE_KEY = 'crate_ledger_state_v1';
  const ITEM_COLORS = {
    varikee: '#C27803',
    tea: '#164E3D',
    biscuit: '#7C3AED'
  };

  let state = null;
  let undoSnapshot = null;
  const listeners = new Set();

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function isBlank(v) {
    return v === null || v === undefined || v === '';
  }

  function numOrNull(v) {
    if (isBlank(v)) return null;
    const cleaned = String(v).replace(/[₹,\s]/g, '');
    if (cleaned === '') return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function numOrZero(v) {
    const n = numOrNull(v);
    return n === null ? 0 : n;
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function normalizeItemName(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const lower = s.toLowerCase();
    if (lower === 'biscut' || lower === 'biscuits' || lower === 'biscuit') return 'Biscuit';
    if (lower === 'varikee' || lower === 'varkey' || lower === 'variki') return 'Varikee';
    if (lower === 'tea') return 'Tea';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function getItemColor(itemName) {
    const norm = normalizeItemName(itemName).toLowerCase();
    if (ITEM_COLORS[norm]) return ITEM_COLORS[norm];
    const existing = state && state.rates.find((r) => r.item.toLowerCase() === norm);
    return (existing && existing.color) || '#0284C7';
  }

  function formatINR(amount, opts = {}) {
    const val = Number(amount) || 0;
    const hasFraction = Math.abs(val % 1) > 0.004;
    const formatter = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: opts.forceDecimals ? 2 : hasFraction ? 2 : 0,
      maximumFractionDigits: 2
    });
    return formatter.format(val);
  }

  function formatKG(kg) {
    const val = round2(Number(kg) || 0);
    return `${val.toLocaleString('en-IN', { maximumFractionDigits: 2 })} KG`;
  }

  function formatPackLabel(packSize) {
    const p = Number(packSize);
    if (Math.abs(p - 0.25) < 0.001) return '1/4 KG';
    if (Math.abs(p - 0.5) < 0.001) return '1/2 KG';
    if (Math.abs(p - 1) < 0.001) return '1 KG';
    if (p > 0) return `${round2(p)} KG`;
    return 'Custom';
  }

  function formatDateDisplay(isoDate) {
    if (!isoDate) return '—';
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    const [y, m, d] = parts.map(Number);
    const dt = new Date(y, m - 1, d);
    if (Number.isNaN(dt.getTime())) return isoDate;
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatDateShort(isoDate) {
    if (!isoDate) return '—';
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    const [y, m, d] = parts.map(Number);
    const dt = new Date(y, m - 1, d);
    if (Number.isNaN(dt.getTime())) return isoDate;
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  }

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseFlexibleDate(raw) {
    if (!raw) return '';
    const s = String(raw).trim();
    if (!s) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    // Handle M/D/YYYY (Excel export format in PRICE.xlsx) or D/M/YYYY
    const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) {
      let a = Number(m[1]);
      let b = Number(m[2]);
      const y = Number(m[3]);
      let month = a;
      let day = b;
      if (a > 12 && b <= 12) {
        day = a;
        month = b;
      }
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
    }
    return '';
  }

  function parseQtyFraction(raw) {
    const s = String(raw || '').trim();
    if (!s) return 0;
    const fracMatch = s.match(/^(\d+)\s*\/\s*(\d+)$/);
    if (fracMatch) {
      const num = Number(fracMatch[1]);
      const den = Number(fracMatch[2]);
      return den ? round2(num / den) : 0;
    }
    const num = Number(s.replace(/[^\d.]/g, ''));
    return Number.isFinite(num) ? round2(num) : 0;
  }

  /* Sale helpers */
  function getSuggestedRate(itemName, packSize) {
    const norm = normalizeItemName(itemName).toLowerCase();
    const rateRow = state.rates.find((r) => r.item.toLowerCase() === norm);
    if (!rateRow) return null;
    const p = Number(packSize);
    if (Math.abs(p - 1) < 0.001) return round2(rateRow.price1kg);
    if (Math.abs(p - 0.5) < 0.001) return round2(rateRow.priceHalf);
    if (Math.abs(p - 0.25) < 0.001) return round2(rateRow.priceQuarter);
    if (p > 0) return round2(rateRow.price1kg * p);
    return round2(rateRow.price1kg);
  }

  function computeSaleDerived(sale) {
    const packs = Number(sale.packs) > 0 ? Number(sale.packs) : 1;
    const packSize = Number(sale.packSize) > 0 ? Number(sale.packSize) : Number(sale.qtyKg) || 0;
    const qtyKg = round2(Number(sale.qtyKg) > 0 ? Number(sale.qtyKg) : packSize * packs);
    const rate = round2(numOrZero(sale.rate));
    const amount = round2(rate * packs);
    const status = sale.paymentDate && String(sale.paymentDate).trim() !== '' ? 'Paid' : 'Pending';
    const cardRate = getSuggestedRate(sale.item, packSize);
    const rateVariance = cardRate !== null ? round2(rate - cardRate) : 0;
    return { packs, packSize, qtyKg, rate, amount, status, cardRate, rateVariance };
  }

  /* Purchase helpers */
  function computePurchaseDerived(purchase) {
    const amountPaid = round2(numOrZero(purchase.amountPaid));
    const qtyKg = round2(numOrZero(purchase.qtyKg));
    const transportBlank = isBlank(purchase.transportCharges);
    const transportCharges = transportBlank ? 0 : round2(numOrZero(purchase.transportCharges));
    const totalCost = round2(amountPaid + transportCharges);
    const costPerKg = qtyKg > 0 ? round2(totalCost / qtyKg) : 0;

    const partnerABlank = isBlank(purchase.partnerA);
    const partnerBBlank = isBlank(purchase.partnerB);
    const partnerA = partnerABlank ? 0 : round2(numOrZero(purchase.partnerA));
    const partnerB = partnerBBlank ? 0 : round2(numOrZero(purchase.partnerB));
    const partnerSum = round2(partnerA + partnerB);
    const splitVariance = round2(totalCost - partnerSum);

    const pNames = state ? state.partners : ['Vijiyan', 'Gokul'];
    const issues = [];
    if (transportBlank) issues.push('Transport blank');
    if (partnerABlank && partnerBBlank) {
      issues.push('Partner splits missing');
    } else {
      if (partnerABlank) issues.push(`${pNames[0]} blank`);
      if (partnerBBlank) issues.push(`${pNames[1]} blank`);
    }
    if (!(partnerABlank && partnerBBlank) && Math.abs(splitVariance) > 0.01) {
      issues.push(`Split off by ${formatINR(splitVariance)}`);
    }

    return {
      amountPaid,
      qtyKg,
      transportBlank,
      transportCharges,
      totalCost,
      costPerKg,
      partnerABlank,
      partnerBBlank,
      partnerA,
      partnerB,
      partnerSum,
      splitVariance,
      isIncomplete: issues.length > 0,
      issues
    };
  }

  function computeDashboardMetrics() {
    let totalSales = 0;
    let collectedSales = 0;
    let pendingReceivables = 0;
    let pendingCount = 0;
    let paidCount = 0;

    const itemMap = new Map();
    const ensureItem = (name) => {
      const norm = normalizeItemName(name) || 'Other';
      if (!itemMap.has(norm)) {
        itemMap.set(norm, {
          item: norm,
          color: getItemColor(norm),
          purchasedKg: 0,
          soldKg: 0,
          balanceKg: 0,
          purchaseCost: 0,
          salesRevenue: 0,
          lastCostPerKg: 0
        });
      }
      return itemMap.get(norm);
    };

    // Ensure all rate-card items always appear in order (Varikee, Biscuit, Tea, ...)
    state.rates.forEach((r) => ensureItem(r.item));

    state.sales.forEach((s) => {
      const d = computeSaleDerived(s);
      totalSales += d.amount;
      if (d.status === 'Paid') {
        collectedSales += d.amount;
        paidCount += 1;
      } else {
        pendingReceivables += d.amount;
        pendingCount += 1;
      }
      const bucket = ensureItem(s.item);
      bucket.soldKg = round2(bucket.soldKg + d.qtyKg);
      bucket.salesRevenue = round2(bucket.salesRevenue + d.amount);
    });

    let totalPurchaseCost = 0;
    let totalAmountPaid = 0;
    let totalTransport = 0;
    let partnerATotal = 0;
    let partnerBTotal = 0;
    let incompletePurchases = 0;

    // Track latest purchase date per item for cost/kg hint
    const sortedPurchases = [...state.purchases].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    sortedPurchases.forEach((p) => {
      const d = computePurchaseDerived(p);
      totalPurchaseCost += d.totalCost;
      totalAmountPaid += d.amountPaid;
      totalTransport += d.transportCharges;
      partnerATotal += d.partnerA;
      partnerBTotal += d.partnerB;
      if (d.isIncomplete) incompletePurchases += 1;

      const bucket = ensureItem(p.item);
      bucket.purchasedKg = round2(bucket.purchasedKg + d.qtyKg);
      bucket.purchaseCost = round2(bucket.purchaseCost + d.totalCost);
      if (bucket.lastCostPerKg === 0 && d.costPerKg > 0) {
        bucket.lastCostPerKg = d.costPerKg;
      }
    });

    // Order stock items nicely: Varikee, Tea, Biscuit, then any extras
    const preferredOrder = ['varikee', 'tea', 'biscuit'];
    const items = Array.from(itemMap.values()).map((it) => ({
      ...it,
      balanceKg: round2(it.purchasedKg - it.soldKg)
    }));
    items.sort((a, b) => {
      const ai = preferredOrder.indexOf(a.item.toLowerCase());
      const bi = preferredOrder.indexOf(b.item.toLowerCase());
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.item.localeCompare(b.item);
    });

    const recordedPartnerTotal = round2(partnerATotal + partnerBTotal);
    const partnerVariance = round2(totalPurchaseCost - recordedPartnerTotal);
    const netCashflow = round2(totalSales - totalPurchaseCost);
    const collectedCashflow = round2(collectedSales - totalPurchaseCost);

    return {
      totalSales: round2(totalSales),
      collectedSales: round2(collectedSales),
      pendingReceivables: round2(pendingReceivables),
      pendingCount,
      paidCount,
      totalPurchaseCost: round2(totalPurchaseCost),
      totalAmountPaid: round2(totalAmountPaid),
      totalTransport: round2(totalTransport),
      incompletePurchases,
      netCashflow,
      collectedCashflow,
      partnerATotal: round2(partnerATotal),
      partnerBTotal: round2(partnerBTotal),
      recordedPartnerTotal,
      partnerVariance,
      items
    };
  }

  /* Persistence */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.sales) && Array.isArray(parsed.purchases) && Array.isArray(parsed.rates)) {
          state = parsed;
          if (!Array.isArray(state.partners) || state.partners.length < 2) {
            state.partners = ['Vijiyan', 'Gokul'];
          }
          return state;
        }
      }
    } catch (err) {
      console.warn('Could not read localStorage, falling back to seed data.', err);
    }
    state = global.CrateSeed.createSeedData();
    saveState(false);
    return state;
  }

  function saveState(notifySync = true) {
    state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed to persist state to localStorage', err);
    }
    listeners.forEach((fn) => {
      try { fn(state, { notifySync }); } catch (e) { console.error(e); }
    });
  }

  function takeSnapshot() {
    undoSnapshot = JSON.parse(JSON.stringify(state));
  }

  function undoLastAction() {
    if (!undoSnapshot) return false;
    state = undoSnapshot;
    undoSnapshot = null;
    saveState(true);
    return true;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  /* CRUD Operations */
  function upsertSale(payload) {
    takeSnapshot();
    const record = {
      id: payload.id || uid('sale'),
      date: payload.date || todayISO(),
      customer: String(payload.customer || '').trim(),
      item: normalizeItemName(payload.item),
      packSize: Number(payload.packSize) > 0 ? Number(payload.packSize) : Number(payload.qtyKg) || 1,
      packs: Number(payload.packs) > 0 ? Number(payload.packs) : 1,
      qtyKg: round2(Number(payload.qtyKg) || (Number(payload.packSize) || 1) * (Number(payload.packs) || 1)),
      rate: round2(numOrZero(payload.rate)),
      paymentDate: String(payload.paymentDate || '').trim(),
      paymentMode: String(payload.paymentMode || '').trim()
    };
    const idx = state.sales.findIndex((s) => s.id === record.id);
    if (idx >= 0) state.sales[idx] = record;
    else state.sales.push(record);
    saveState(true);
    return record;
  }

  function markSalePaid(id, paymentMode = 'Gpay', paymentDate = todayISO()) {
    const target = state.sales.find((s) => s.id === id);
    if (!target) return null;
    takeSnapshot();
    target.paymentDate = paymentDate;
    target.paymentMode = paymentMode || 'Gpay';
    saveState(true);
    return target;
  }

  function deleteSale(id) {
    takeSnapshot();
    state.sales = state.sales.filter((s) => s.id !== id);
    saveState(true);
  }

  function upsertPurchase(payload) {
    takeSnapshot();
    const record = {
      id: payload.id || uid('pur'),
      date: payload.date || todayISO(),
      item: normalizeItemName(payload.item),
      amountPaid: round2(numOrZero(payload.amountPaid)),
      qtyKg: round2(numOrZero(payload.qtyKg)),
      paymentMode: String(payload.paymentMode || 'Gpay').trim(),
      transportCharges: numOrNull(payload.transportCharges),
      partnerA: numOrNull(payload.partnerA),
      partnerB: numOrNull(payload.partnerB)
    };
    const idx = state.purchases.findIndex((p) => p.id === record.id);
    if (idx >= 0) state.purchases[idx] = record;
    else state.purchases.push(record);
    saveState(true);
    return record;
  }

  function deletePurchase(id) {
    takeSnapshot();
    state.purchases = state.purchases.filter((p) => p.id !== id);
    saveState(true);
  }

  function upsertRate(payload) {
    takeSnapshot();
    const item = normalizeItemName(payload.item);
    const record = {
      id: payload.id || uid('rate'),
      item,
      price1kg: round2(numOrZero(payload.price1kg)),
      priceHalf: round2(numOrZero(payload.priceHalf)),
      priceQuarter: round2(numOrZero(payload.priceQuarter)),
      color: payload.color || getItemColor(item)
    };
    const idx = state.rates.findIndex(
      (r) => r.id === record.id || r.item.toLowerCase() === item.toLowerCase()
    );
    if (idx >= 0) state.rates[idx] = { ...state.rates[idx], ...record, id: state.rates[idx].id };
    else state.rates.push(record);
    saveState(true);
    return record;
  }

  function deleteRate(id) {
    takeSnapshot();
    state.rates = state.rates.filter((r) => r.id !== id);
    saveState(true);
  }

  function updatePartners(nameA, nameB) {
    takeSnapshot();
    state.partners = [String(nameA || 'Vijiyan').trim(), String(nameB || 'Gokul').trim()];
    saveState(true);
  }

  function resetToSampleData() {
    takeSnapshot();
    state = global.CrateSeed.createSeedData();
    saveState(true);
  }

  function replaceState(newState, notifySync = false) {
    if (!newState || !Array.isArray(newState.sales) || !Array.isArray(newState.purchases) || !Array.isArray(newState.rates)) {
      throw new Error('Invalid ledger data format.');
    }
    takeSnapshot();
    state = {
      schemaVersion: newState.schemaVersion || 1,
      partners: Array.isArray(newState.partners) && newState.partners.length >= 2 ? newState.partners : ['Vijiyan', 'Gokul'],
      rates: newState.rates,
      sales: newState.sales,
      purchases: newState.purchases,
      updatedAt: newState.updatedAt || new Date().toISOString()
    };
    saveState(notifySync);
  }

  function getUniqueCustomers() {
    const set = new Set();
    state.sales.forEach((s) => {
      if (s.customer && s.customer.trim()) set.add(s.customer.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  /* CSV Helpers */
  function escapeCSV(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function parseCSVText(text) {
    const rows = [];
    let current = [];
    let field = '';
    let inQuotes = false;
    const cleaned = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        current.push(field.trim());
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i += 1;
        current.push(field.trim());
        if (current.some((cell) => cell !== '')) rows.push(current);
        current = [];
        field = '';
      } else {
        field += ch;
      }
    }
    current.push(field.trim());
    if (current.some((cell) => cell !== '')) rows.push(current);
    return rows;
  }

  function exportSalesCSV() {
    const headers = ['Date', 'Customer Name', 'Sold Item', 'Pack Size (KG)', 'Packs', 'QTY (KG)', 'Rate (INR)', 'Amount (INR)', 'Payment Date', 'Payment Mode', 'Status'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.sales.forEach((s) => {
      const d = computeSaleDerived(s);
      lines.push([
        s.date, s.customer, s.item, d.packSize, d.packs, d.qtyKg, d.rate, d.amount, s.paymentDate || '', s.paymentMode || '', d.status
      ].map(escapeCSV).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportPurchasesCSV() {
    const [pA, pB] = state.partners;
    const headers = ['Date of Purchase', 'Purchase Item', 'Amount Paid (INR)', 'QTY (KG)', 'Payment Mode', 'Transport Charges (INR)', 'Cost / KG (INR)', 'Total Cost (INR)', `${pA} (INR)`, `${pB} (INR)`, 'Reconciliation Status'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.purchases.forEach((p) => {
      const d = computePurchaseDerived(p);
      lines.push([
        p.date, p.item, d.amountPaid, d.qtyKg, p.paymentMode || '',
        p.transportCharges === null || p.transportCharges === undefined ? '' : p.transportCharges,
        d.costPerKg, d.totalCost,
        p.partnerA === null || p.partnerA === undefined ? '' : p.partnerA,
        p.partnerB === null || p.partnerB === undefined ? '' : p.partnerB,
        d.isIncomplete ? `Incomplete: ${d.issues.join('; ')}` : 'Reconciled'
      ].map(escapeCSV).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportRatesCSV() {
    const headers = ['Item', '1KG', '1/2 KG', '1/4 KG'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.rates.forEach((r) => {
      lines.push([r.item, r.price1kg, r.priceHalf, r.priceQuarter].map(escapeCSV).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function importCSVSmart(text) {
    const rows = parseCSVText(text);
    if (rows.length < 2) throw new Error('CSV needs a header row and at least one data row.');
    const headers = rows[0].map((h) => h.toLowerCase().replace(/\s+/g, ' ').trim());
    const findIdx = (patterns) => headers.findIndex((h) => patterns.some((pt) => h.includes(pt)));

    // Detect tab type from header columns
    if (findIdx(['custome', 'customer', 'sold item']) !== -1) {
      const iDate = findIdx(['date']);
      const iCust = findIdx(['custome', 'customer']);
      const iItem = findIdx(['sold item', 'item']);
      const iPack = findIdx(['pack size']);
      const iPacks = findIdx(['packs']);
      const iQty = findIdx(['qty']);
      const iRate = findIdx(['rate']);
      const iPayDate = findIdx(['payment date']);
      const iPayMode = findIdx(['payment mode', 'mode']);

      takeSnapshot();
      let added = 0;
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i];
        const customer = iCust >= 0 ? r[iCust] : '';
        const item = iItem >= 0 ? normalizeItemName(r[iItem]) : '';
        if (!customer && !item) continue;
        const qtyRaw = iQty >= 0 ? parseQtyFraction(r[iQty]) : 0;
        const packSize = iPack >= 0 && r[iPack] ? parseQtyFraction(r[iPack]) : qtyRaw || 1;
        const packs = iPacks >= 0 && Number(r[iPacks]) > 0 ? Number(r[iPacks]) : 1;
        state.sales.push({
          id: uid('sale'),
          date: parseFlexibleDate(iDate >= 0 ? r[iDate] : '') || todayISO(),
          customer: customer || 'Walk-in',
          item: item || 'Varikee',
          packSize,
          packs,
          qtyKg: qtyRaw || round2(packSize * packs),
          rate: numOrZero(iRate >= 0 ? r[iRate] : 0),
          paymentDate: parseFlexibleDate(iPayDate >= 0 ? r[iPayDate] : ''),
          paymentMode: iPayMode >= 0 ? (r[iPayMode] || '').trim() : ''
        });
        added += 1;
      }
      saveState(true);
      return { type: 'Sales', count: added };
    }

    if (findIdx(['purchase item', 'transport', 'amount paid']) !== -1) {
      const iDate = findIdx(['date']);
      const iItem = findIdx(['purchase item', 'item']);
      const iAmt = findIdx(['amount paid', 'amount']);
      const iQty = findIdx(['qty']);
      const iMode = findIdx(['payment mode', 'mode']);
      const iTrans = findIdx(['transport']);
      const [pAName, pBName] = state.partners;
      const iPA = findIdx([pAName.toLowerCase(), 'vijiyan', 'vijay']);
      const iPB = findIdx([pBName.toLowerCase(), 'gokul']);

      takeSnapshot();
      let added = 0;
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i];
        const item = iItem >= 0 ? normalizeItemName(r[iItem]) : '';
        if (!item) continue;
        state.purchases.push({
          id: uid('pur'),
          date: parseFlexibleDate(iDate >= 0 ? r[iDate] : '') || todayISO(),
          item,
          amountPaid: numOrZero(iAmt >= 0 ? r[iAmt] : 0),
          qtyKg: parseQtyFraction(iQty >= 0 ? r[iQty] : 0),
          paymentMode: iMode >= 0 ? (r[iMode] || 'Gpay').trim() : 'Gpay',
          transportCharges: iTrans >= 0 ? numOrNull(r[iTrans]) : null,
          partnerA: iPA >= 0 ? numOrNull(r[iPA]) : null,
          partnerB: iPB >= 0 ? numOrNull(r[iPB]) : null
        });
        added += 1;
      }
      saveState(true);
      return { type: 'Purchases', count: added };
    }

    if (findIdx(['1kg', '1 kg']) !== -1 || findIdx(['1/2', '1/4']) !== -1) {
      const iItem = findIdx(['item']);
      const i1 = findIdx(['1kg', '1 kg']);
      const iHalf = findIdx(['1/2', 'half']);
      const iQuarter = findIdx(['1/4', 'quarter']);

      takeSnapshot();
      let count = 0;
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i];
        const item = iItem >= 0 ? normalizeItemName(r[iItem]) : '';
        if (!item) continue;
        const p1 = numOrZero(i1 >= 0 ? r[i1] : 0);
        const pHalf = iHalf >= 0 && r[iHalf] !== '' ? numOrZero(r[iHalf]) : round2(p1 / 2);
        const pQuarter = iQuarter >= 0 && r[iQuarter] !== '' ? numOrZero(r[iQuarter]) : round2(pHalf / 2);
        const existingIdx = state.rates.findIndex((x) => x.item.toLowerCase() === item.toLowerCase());
        if (existingIdx >= 0) {
          state.rates[existingIdx] = { ...state.rates[existingIdx], price1kg: p1, priceHalf: pHalf, priceQuarter: pQuarter };
        } else {
          state.rates.push({ id: uid('rate'), item, price1kg: p1, priceHalf: pHalf, priceQuarter: pQuarter, color: getItemColor(item) });
        }
        count += 1;
      }
      saveState(true);
      return { type: 'Rates', count };
    }

    throw new Error('Could not recognize CSV headers. Export a template CSV or match SALES / Purchase / PRICE column names.');
  }

  function exportJSON() {
    return JSON.stringify(state, null, 2);
  }

  function importJSON(text) {
    const parsed = JSON.parse(text);
    replaceState(parsed, true);
    return parsed;
  }

  function buildWhatsAppSummary(dateFilter) {
    const targetSales = dateFilter
      ? state.sales.filter((s) => s.date === dateFilter)
      : state.sales;
    const titleDate = dateFilter ? formatDateDisplay(dateFilter) : 'All Dates';

    let paidTotal = 0;
    let pendingTotal = 0;
    const paidLines = [];
    const pendingLines = [];
    const byMode = {};

    targetSales.forEach((s) => {
      const d = computeSaleDerived(s);
      const line = `• ${s.customer} — ${s.item} (${formatPackLabel(d.packSize)}${d.packs > 1 ? ` × ${d.packs}` : ''}): ${formatINR(d.amount)}`;
      if (d.status === 'Paid') {
        paidTotal += d.amount;
        const mode = s.paymentMode || 'Paid';
        byMode[mode] = round2((byMode[mode] || 0) + d.amount);
        paidLines.push(`${line} [${mode}]`);
      } else {
        pendingTotal += d.amount;
        pendingLines.push(line);
      }
    });

    const total = round2(paidTotal + pendingTotal);
    const lines = [
      `📦 *Crate Ledger — Daily Summary*`,
      `📅 ${titleDate}`,
      `────────────────────`,
      `💰 Total Sales: *${formatINR(total)}* (${targetSales.length} orders)`,
      `✅ Collected: *${formatINR(paidTotal)}*`,
      `⏳ Pending: *${formatINR(pendingTotal)}* (${pendingLines.length})`
    ];

    if (Object.keys(byMode).length > 0) {
      const modeStr = Object.entries(byMode).map(([k, v]) => `${k}: ${formatINR(v)}`).join(' · ');
      lines.push(`💳 Modes: ${modeStr}`);
    }

    if (pendingLines.length > 0) {
      lines.push('', `*Pending Dues:*`, ...pendingLines);
    }
    if (paidLines.length > 0) {
      lines.push('', `*Paid Orders:*`, ...paidLines);
    }

    const metrics = computeDashboardMetrics();
    lines.push(
      '',
      `*Stock Balance:*`,
      ...metrics.items.map((it) => `• ${it.item}: ${formatKG(it.balanceKg)} left`)
    );

    return lines.join('\n');
  }

  loadState();

  global.CrateStore = {
    getState: () => state,
    subscribe,
    round2,
    isBlank,
    formatINR,
    formatKG,
    formatPackLabel,
    formatDateDisplay,
    formatDateShort,
    todayISO,
    getItemColor,
    normalizeItemName,
    getSuggestedRate,
    computeSaleDerived,
    computePurchaseDerived,
    computeDashboardMetrics,
    getUniqueCustomers,
    upsertSale,
    markSalePaid,
    deleteSale,
    upsertPurchase,
    deletePurchase,
    upsertRate,
    deleteRate,
    updatePartners,
    resetToSampleData,
    replaceState,
    undoLastAction,
    hasUndo: () => undoSnapshot !== null,
    exportSalesCSV,
    exportPurchasesCSV,
    exportRatesCSV,
    importCSVSmart,
    exportJSON,
    importJSON,
    buildWhatsAppSummary
  };
})(window);
