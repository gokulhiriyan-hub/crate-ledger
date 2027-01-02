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
    const expenses = round2(numOrZero(purchase.expenses));
    const otherCharges = round2(numOrZero(purchase.otherCharges));
    const totalExtras = round2(transportCharges + expenses + otherCharges);
    const totalCost = round2(amountPaid + totalExtras);
    const costPerKg = qtyKg > 0 ? round2(totalCost / qtyKg) : 0;
    const remarks = String(purchase.remarks || '').trim();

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
      expenses,
      otherCharges,
      totalExtras,
      totalCost,
      costPerKg,
      remarks,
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
    let totalExpenses = 0;
    let totalOtherCharges = 0;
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
      totalExpenses += d.expenses;
      totalOtherCharges += d.otherCharges;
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
      totalExpenses: round2(totalExpenses),
      totalOtherCharges: round2(totalOtherCharges),
      totalExtraCharges: round2(totalTransport + totalExpenses + totalOtherCharges),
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

  const DEFAULT_ARTICLE_CODES = {
    tea: '101',
    varikee: '102',
    biscuit: '103'
  };

  function getArticleCodeForItem(itemName) {
    const norm = normalizeItemName(itemName).toLowerCase();
    if (state && Array.isArray(state.rates)) {
      const found = state.rates.find((r) => r.item.toLowerCase() === norm);
      if (found && found.articleCode) return String(found.articleCode).trim();
    }
    return DEFAULT_ARTICLE_CODES[norm] || '';
  }

  function findRateByArticleCode(code) {
    const clean = String(code || '').trim();
    if (!clean || !state || !Array.isArray(state.rates)) return null;
    return state.rates.find((r) => String(r.articleCode || '').trim() === clean) || null;
  }

  function ensureArticleCodes(target) {
    if (!target) return;
    if (Array.isArray(target.rates)) {
      target.rates.forEach((r) => {
        if (!r.articleCode || String(r.articleCode).trim() === '') {
          const norm = normalizeItemName(r.item).toLowerCase();
          if (DEFAULT_ARTICLE_CODES[norm]) r.articleCode = DEFAULT_ARTICLE_CODES[norm];
        }
      });
      // Keep billing/rates order tidy: 101 Tea, 102 Varikee, 103 Biscuit, then custom codes
      target.rates.sort((a, b) => {
        const ca = Number(a.articleCode) || 9999;
        const cb = Number(b.articleCode) || 9999;
        if (ca !== cb) return ca - cb;
        return a.item.localeCompare(b.item);
      });
    }
    if (Array.isArray(target.sales)) {
      target.sales.forEach((s) => {
        if (!s.articleCode) {
          const norm = normalizeItemName(s.item).toLowerCase();
          const match = (target.rates || []).find((r) => r.item.toLowerCase() === norm);
          s.articleCode = (match && match.articleCode) || DEFAULT_ARTICLE_CODES[norm] || '';
        }
      });
    }
    if (!target.upiId) target.upiId = DEFAULT_UPI_ID;
    if (!target.upiName || target.upiName === 'Crate Ledger') target.upiName = DEFAULT_UPI_NAME;
  }

  const DEFAULT_UPI_ID = 'vijayan.157-2@okhdfcbank';
  const DEFAULT_UPI_NAME = 'VG Sellers';

  function getUpiConfig() {
    return {
      upiId: (state && state.upiId ? String(state.upiId).trim() : '') || DEFAULT_UPI_ID,
      upiName: (state && state.upiName ? String(state.upiName).trim() : '') || DEFAULT_UPI_NAME
    };
  }

  function updateUpiConfig(upiId, upiName) {
    takeSnapshot();
    state.upiId = String(upiId || '').trim() || DEFAULT_UPI_ID;
    state.upiName = String(upiName || '').trim() || DEFAULT_UPI_NAME;
    saveState(true);
  }

  function buildUpiUri(opts = {}) {
    const { upiId, upiName } = getUpiConfig();
    const params = [
      `pa=${encodeURIComponent(upiId)}`,
      `pn=${encodeURIComponent(upiName)}`,
      `cu=INR`
    ];
    const amt = Number(opts.amount);
    if (Number.isFinite(amt) && amt > 0) {
      params.splice(2, 0, `am=${amt.toFixed(2)}`);
    }
    if (opts.note && String(opts.note).trim()) {
      params.push(`tn=${encodeURIComponent(String(opts.note).trim().slice(0, 40))}`);
    }
    return `upi://pay?${params.join('&')}`;
  }

  function computeCollectionSummary() {
    const today = todayISO();
    const [y, m, d] = today.split('-').map(Number);
    const todayDt = new Date(y, m - 1, d);
    // Week: Monday (start) -> Sunday (end)
    const dayOfWeek = todayDt.getDay(); // 0=Sun..6=Sat
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const weekStartDt = new Date(y, m - 1, d + diffToMon);
    const weekEndDt = new Date(weekStartDt.getFullYear(), weekStartDt.getMonth(), weekStartDt.getDate() + 6);
    const toISO = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const weekStart = toISO(weekStartDt);
    const weekEnd = toISO(weekEndDt);
    const monthPrefix = today.slice(0, 7);
    const monthLabel = todayDt.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

    const makeBucket = (key, label, rangeLabel) => ({
      key,
      label,
      rangeLabel,
      collected: 0,
      paidCount: 0,
      salesTotal: 0,
      orderCount: 0,
      pending: 0,
      pendingCount: 0,
      byMode: {}
    });

    const dayB = makeBucket('day', 'Today', formatDateDisplay(today));
    const weekB = makeBucket('week', 'This Week', `${formatDateShort(weekStart)} – ${formatDateShort(weekEnd)}`);
    const monthB = makeBucket('month', 'This Month', monthLabel);

    const addToBucket = (bucket, s, dDerived, isInSalesPeriod, isInPayPeriod) => {
      if (isInSalesPeriod) {
        bucket.salesTotal = round2(bucket.salesTotal + dDerived.amount);
        bucket.orderCount += 1;
        if (dDerived.status === 'Pending') {
          bucket.pending = round2(bucket.pending + dDerived.amount);
          bucket.pendingCount += 1;
        }
      }
      if (isInPayPeriod && dDerived.status === 'Paid') {
        bucket.collected = round2(bucket.collected + dDerived.amount);
        bucket.paidCount += 1;
        const mode = (s.paymentMode && s.paymentMode.trim()) || 'Paid';
        bucket.byMode[mode] = round2((bucket.byMode[mode] || 0) + dDerived.amount);
      }
    };

    state.sales.forEach((s) => {
      const dd = computeSaleDerived(s);
      const sd = s.date || '';
      const pd = s.paymentDate || '';
      addToBucket(dayB, s, dd, sd === today, pd === today);
      addToBucket(weekB, s, dd, sd >= weekStart && sd <= weekEnd, pd >= weekStart && pd <= weekEnd);
      addToBucket(monthB, s, dd, sd.startsWith(monthPrefix), pd.startsWith(monthPrefix));
    });

    return { day: dayB, week: weekB, month: monthB };
  }

  function buildCollectionWhatsAppText(periodKey = 'day') {
    const cs = computeCollectionSummary();
    const bucket = cs[periodKey] || cs.day;
    const modeEntries = Object.entries(bucket.byMode);
    const modeLine = modeEntries.length > 0
      ? modeEntries.map(([k, v]) => `• ${k}: *${formatINR(v)}*`).join('\n')
      : '• No payments collected yet';
    const { upiId } = getUpiConfig();

    return [
      `📊 *VG Sellers — ${bucket.label} Collection*`,
      `📅 ${bucket.rangeLabel}`,
      `────────────────────`,
      `✅ Total Collected: *${formatINR(bucket.collected)}* (${bucket.paidCount} paid)`,
      `💰 Total Sales: *${formatINR(bucket.salesTotal)}* (${bucket.orderCount} orders)`,
      `⏳ Pending Due: *${formatINR(bucket.pending)}* (${bucket.pendingCount})`,
      '',
      `*Collected by Mode:*`,
      modeLine,
      '',
      `💳 UPI ID: \`${upiId}\``
    ].join('\n');
  }

  function getNextBillNo() {
    let maxNum = 0;
    (state && state.sales ? state.sales : []).forEach((s) => {
      if (!s.billNo) return;
      const m = String(s.billNo).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    });
    return `CL-${String(maxNum + 1).padStart(3, '0')}`;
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
          ensureArticleCodes(state);
          return state;
        }
      }
    } catch (err) {
      console.warn('Could not read localStorage, falling back to seed data.', err);
    }
    state = global.CrateSeed.createSeedData();
    ensureArticleCodes(state);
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
    const normItem = normalizeItemName(payload.item);
    const record = {
      id: payload.id || uid('sale'),
      billNo: payload.billNo ? String(payload.billNo).trim() : '',
      articleCode: payload.articleCode ? String(payload.articleCode).trim() : getArticleCodeForItem(normItem),
      date: payload.date || todayISO(),
      customer: String(payload.customer || '').trim(),
      item: normItem,
      packSize: Number(payload.packSize) > 0 ? Number(payload.packSize) : Number(payload.qtyKg) || 1,
      packs: Number(payload.packs) > 0 ? Number(payload.packs) : 1,
      qtyKg: round2(Number(payload.qtyKg) || (Number(payload.packSize) || 1) * (Number(payload.packs) || 1)),
      rate: round2(numOrZero(payload.rate)),
      paymentDate: String(payload.paymentDate || '').trim(),
      paymentMode: String(payload.paymentMode || '').trim()
    };
    const idx = state.sales.findIndex((s) => s.id === record.id);
    if (idx >= 0) state.sales[idx] = { ...state.sales[idx], ...record };
    else state.sales.push(record);
    saveState(true);
    return record;
  }

  function saveBill(payload) {
    const items = Array.isArray(payload.items) ? payload.items.filter((it) => it && it.item) : [];
    if (items.length === 0) throw new Error('Add at least one item to the bill.');

    takeSnapshot();
    const billNo = String(payload.billNo || getNextBillNo()).trim();
    const date = payload.date || todayISO();
    const customer = String(payload.customer || 'Walk-in').trim() || 'Walk-in';
    const paymentDate = String(payload.paymentDate || '').trim();
    const paymentMode = paymentDate ? (String(payload.paymentMode || 'Gpay').trim() || 'Gpay') : '';
    const subtotal = round2(items.reduce((sum, it) => sum + numOrZero(it.rate) * Math.max(1, Number(it.packs) || 1), 0));
    const discount = Math.min(subtotal, Math.max(0, round2(numOrZero(payload.discount))));
    const grandTotal = round2(subtotal - discount);

    let remainingDiscount = discount;
    const savedLines = items.map((it, idx) => {
      const packs = Math.max(1, Number(it.packs) || 1);
      const packSize = Number(it.packSize) > 0 ? Number(it.packSize) : 1;
      const unitRate = round2(numOrZero(it.rate));
      const lineGross = round2(unitRate * packs);
      let lineDisc = 0;
      if (discount > 0 && subtotal > 0) {
        if (idx === items.length - 1) lineDisc = round2(remainingDiscount);
        else lineDisc = round2((lineGross / subtotal) * discount);
        remainingDiscount = round2(remainingDiscount - lineDisc);
      }
      const netLineAmt = Math.max(0, round2(lineGross - lineDisc));
      const effectiveRate = round2(netLineAmt / packs);
      const normItem = normalizeItemName(it.item);

      const rec = {
        id: uid('sale'),
        billNo,
        articleCode: it.articleCode ? String(it.articleCode).trim() : getArticleCodeForItem(normItem),
        date,
        customer,
        item: normItem,
        packSize,
        packs,
        qtyKg: round2(packSize * packs),
        unitRate,
        rate: effectiveRate,
        billSubtotal: subtotal,
        billDiscount: discount,
        billGrandTotal: grandTotal,
        paymentDate,
        paymentMode
      };
      state.sales.push(rec);
      return rec;
    });

    saveState(true);
    return {
      billNo,
      date,
      customer,
      paymentDate,
      paymentMode,
      status: paymentDate ? 'Paid' : 'Pending',
      subtotal,
      discount,
      grandTotal,
      lines: savedLines
    };
  }

  function getBillsGrouped() {
    const map = new Map();
    state.sales.forEach((s) => {
      if (!s.billNo) return;
      if (!map.has(s.billNo)) {
        map.set(s.billNo, {
          billNo: s.billNo,
          date: s.date,
          customer: s.customer,
          paymentDate: s.paymentDate || '',
          paymentMode: s.paymentMode || '',
          status: s.paymentDate ? 'Paid' : 'Pending',
          subtotal: 0,
          discount: numOrZero(s.billDiscount),
          grandTotal: 0,
          lines: []
        });
      }
      const bill = map.get(s.billNo);
      const d = computeSaleDerived(s);
      bill.lines.push(s);
      const gross = s.unitRate !== undefined ? round2(numOrZero(s.unitRate) * d.packs) : d.amount;
      bill.subtotal = round2(bill.subtotal + gross);
      bill.grandTotal = round2(bill.grandTotal + d.amount);
      if (!s.paymentDate) bill.status = 'Pending';
    });
    return Array.from(map.values()).sort((a, b) => {
      const cmp = (b.date || '').localeCompare(a.date || '');
      if (cmp !== 0) return cmp;
      return b.billNo.localeCompare(a.billNo, undefined, { numeric: true });
    });
  }

  function buildBillWhatsAppText(bill) {
    const lines = [
      `🧾 *VG Sellers — Bill Receipt*`,
      `Bill No: *${bill.billNo}*  |  Date: ${formatDateDisplay(bill.date)}`,
      `Customer: *${bill.customer}*`,
      `────────────────────`
    ];
    bill.lines.forEach((s) => {
      const d = computeSaleDerived(s);
      const code = s.articleCode ? `[${s.articleCode}] ` : '';
      const unitRate = s.unitRate !== undefined ? numOrZero(s.unitRate) : d.rate;
      const lineGross = round2(unitRate * d.packs);
      lines.push(`${code}${s.item} · ${formatPackLabel(d.packSize)} × ${d.packs} @ ${formatINR(unitRate)} = *${formatINR(lineGross)}*`);
    });
    lines.push(`────────────────────`);
    if (bill.discount > 0) {
      lines.push(`Subtotal: ${formatINR(bill.subtotal)}`);
      lines.push(`Discount: -${formatINR(bill.discount)}`);
    }
    lines.push(`*GRAND TOTAL: ${formatINR(bill.grandTotal)}*`);
    lines.push(
      bill.status === 'Paid'
        ? `Status: ✅ PAID (${bill.paymentMode || 'Paid'}${bill.paymentDate ? ` on ${formatDateShort(bill.paymentDate)}` : ''})`
        : `Status: ⏳ PENDING\n💳 Pay via UPI: ${getUpiConfig().upiId}`
    );
    lines.push('', `Thank you for your business!`);
    return lines.join('\n');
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
      expenses: round2(numOrZero(payload.expenses)),
      otherCharges: round2(numOrZero(payload.otherCharges)),
      remarks: String(payload.remarks || '').trim(),
      partnerA: numOrNull(payload.partnerA),
      partnerB: numOrNull(payload.partnerB)
    };
    const idx = state.purchases.findIndex((p) => p.id === record.id);
    if (idx >= 0) state.purchases[idx] = record;
    else state.purchases.push(record);
    saveState(true);
    return record;
  }

  function updatePurchaseRemarks(id, remarks) {
    const target = state.purchases.find((p) => p.id === id);
    if (!target) return null;
    takeSnapshot();
    target.remarks = String(remarks || '').trim();
    saveState(true);
    return target;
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
      articleCode: payload.articleCode !== undefined ? String(payload.articleCode).trim() : getArticleCodeForItem(item),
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
    // Keep article codes synchronized on matching items
    state.sales.forEach((s) => {
      if (s.item.toLowerCase() === item.toLowerCase() && record.articleCode) {
        s.articleCode = record.articleCode;
      }
    });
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
      upiId: newState.upiId || DEFAULT_UPI_ID,
      upiName: newState.upiName || DEFAULT_UPI_NAME,
      rates: newState.rates,
      sales: newState.sales,
      purchases: newState.purchases,
      updatedAt: newState.updatedAt || new Date().toISOString()
    };
    ensureArticleCodes(state);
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
    const headers = ['Bill No', 'Date', 'Customer Name', 'Article Code', 'Sold Item', 'Pack Size (KG)', 'Packs', 'QTY (KG)', 'Rate (INR)', 'Amount (INR)', 'Payment Date', 'Payment Mode', 'Status'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.sales.forEach((s) => {
      const d = computeSaleDerived(s);
      lines.push([
        s.billNo || '', s.date, s.customer, s.articleCode || getArticleCodeForItem(s.item), s.item, d.packSize, d.packs, d.qtyKg, d.rate, d.amount, s.paymentDate || '', s.paymentMode || '', d.status
      ].map(escapeCSV).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportPurchasesCSV() {
    const [pA, pB] = state.partners;
    const headers = ['Date of Purchase', 'Purchase Item', 'Amount Paid (INR)', 'QTY (KG)', 'Payment Mode', 'Transport Charges (INR)', 'Expenses (INR)', 'Other Charges (INR)', 'Cost / KG (INR)', 'Total Cost (INR)', `${pA} (INR)`, `${pB} (INR)`, 'Remarks', 'Reconciliation Status'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.purchases.forEach((p) => {
      const d = computePurchaseDerived(p);
      lines.push([
        p.date, p.item, d.amountPaid, d.qtyKg, p.paymentMode || '',
        p.transportCharges === null || p.transportCharges === undefined ? '' : p.transportCharges,
        d.expenses, d.otherCharges,
        d.costPerKg, d.totalCost,
        p.partnerA === null || p.partnerA === undefined ? '' : p.partnerA,
        p.partnerB === null || p.partnerB === undefined ? '' : p.partnerB,
        d.remarks,
        d.isIncomplete ? `Incomplete: ${d.issues.join('; ')}` : 'Reconciled'
      ].map(escapeCSV).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportRatesCSV() {
    const headers = ['Article Code', 'Item', '1KG', '1/2 KG', '1/4 KG'];
    const lines = [headers.map(escapeCSV).join(',')];
    state.rates.forEach((r) => {
      lines.push([r.articleCode || '', r.item, r.price1kg, r.priceHalf, r.priceQuarter].map(escapeCSV).join(','));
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
      const iExp = findIdx(['expense']);
      const iOther = findIdx(['other charge', 'other']);
      const iRem = findIdx(['remark', 'note']);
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
          expenses: iExp >= 0 ? numOrZero(r[iExp]) : 0,
          otherCharges: iOther >= 0 ? numOrZero(r[iOther]) : 0,
          remarks: iRem >= 0 ? String(r[iRem] || '').trim() : '',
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
      `📦 *VG Sellers — Daily Summary*`,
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
    getArticleCodeForItem,
    findRateByArticleCode,
    getNextBillNo,
    getUpiConfig,
    updateUpiConfig,
    buildUpiUri,
    computeCollectionSummary,
    buildCollectionWhatsAppText,
    getSuggestedRate,
    computeSaleDerived,
    computePurchaseDerived,
    computeDashboardMetrics,
    getUniqueCustomers,
    upsertSale,
    saveBill,
    getBillsGrouped,
    buildBillWhatsAppText,
    markSalePaid,
    deleteSale,
    upsertPurchase,
    updatePurchaseRemarks,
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
