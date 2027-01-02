/* VG Sellers — Online & Offline AI Business Advisor (Tamil · English · Tanglish)
   - Works 100% offline with live ledger-aware clarifications, insights, and marketing copy.
   - Optional Online AI (Google Gemini or OpenAI-compatible API) for multi-turn
     follow-up clarifications and personalized business improvement advice. */
(function (global) {
  const OLD_KEY_STORAGE = 'crate_ledger_gemini_key_v1';
  const CFG_STORAGE = 'vg_sellers_ai_cfg_v1';

  const DEFAULT_CFG = {
    provider: 'gemini', // 'gemini' | 'openai'
    apiKey: '',
    openaiUrl: 'https://api.openai.com/v1/chat/completions',
    openaiModel: 'gpt-4o-mini',
    language: 'ta' // 'ta' | 'en' | 'tanglish'
  };

  let config = { ...DEFAULT_CFG };
  let chatHistory = []; // [{ role: 'user'|'assistant', text, title?, waShareText?, source?, note? }]

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_STORAGE);
      if (raw) {
        config = { ...DEFAULT_CFG, ...JSON.parse(raw) };
      } else {
        const legacyKey = localStorage.getItem(OLD_KEY_STORAGE);
        if (legacyKey) config.apiKey = legacyKey.trim();
      }
    } catch (e) {}
  }

  function saveConfig(next) {
    config = {
      ...config,
      ...next,
      apiKey: String((next.apiKey !== undefined ? next.apiKey : config.apiKey) || '').trim(),
      openaiUrl: String((next.openaiUrl !== undefined ? next.openaiUrl : config.openaiUrl) || DEFAULT_CFG.openaiUrl).trim(),
      openaiModel: String((next.openaiModel !== undefined ? next.openaiModel : config.openaiModel) || DEFAULT_CFG.openaiModel).trim()
    };
    try {
      localStorage.setItem(CFG_STORAGE, JSON.stringify(config));
      if (config.provider === 'gemini') {
        if (config.apiKey) localStorage.setItem(OLD_KEY_STORAGE, config.apiKey);
        else localStorage.removeItem(OLD_KEY_STORAGE);
      }
    } catch (e) {}
  }

  function isOnlineAiReady() {
    return Boolean(config.apiKey && config.apiKey.trim()) && navigator.onLine;
  }

  function getApiKey() {
    return config.apiKey || '';
  }

  function setApiKey(key) {
    saveConfig({ apiKey: key });
  }

  function getChatHistory() {
    return chatHistory;
  }

  function clearChat() {
    chatHistory = [];
  }

  function getBusinessContext() {
    const Store = global.CrateStore;
    const state = Store.getState();
    const m = Store.computeDashboardMetrics();
    const cs = Store.computeCollectionSummary();
    const { upiId } = Store.getUpiConfig();
    const [pA, pB] = state.partners || ['Vijiyan', 'Gokul'];

    const pendingSales = state.sales
      .map((s) => ({ raw: s, d: Store.computeSaleDerived(s) }))
      .filter((x) => x.d.status === 'Pending');
    const pendingNames = Array.from(new Set(pendingSales.map((x) => x.raw.customer))).filter(Boolean);
    const pendingBreakdown = pendingSales
      .map((x) => `${x.raw.customer} (${x.raw.item} ${Store.formatINR(x.d.amount)})`)
      .join(', ');

    const stockSorted = [...m.items].sort((a, b) => b.balanceKg - a.balanceKg);
    const highestStock = stockSorted[0] || { item: 'Varikee', balanceKg: 0 };
    const zeroItems = m.items.filter((it) => it.purchasedKg === 0 || it.balanceKg <= 0).map((it) => it.item);

    const rateByItem = new Map(state.rates.map((r) => [r.item.toLowerCase(), r]));
    const margins = m.items
      .filter((it) => it.lastCostPerKg > 0)
      .map((it) => {
        const rr = rateByItem.get(it.item.toLowerCase());
        const sell1kg = rr ? Number(rr.price1kg) : 0;
        return {
          item: it.item,
          costPerKg: it.lastCostPerKg,
          sell1kg,
          margin: Store.round2(sell1kg - it.lastCostPerKg)
        };
      });

    const purchaseNotes = state.purchases
      .filter((p) => p.remarks && String(p.remarks).trim())
      .slice(-5)
      .map((p) => `${p.item} (${p.date}): ${String(p.remarks).trim()}`);

    return {
      Store,
      state,
      m,
      cs,
      upiId,
      pA,
      pB,
      pendingSales,
      pendingNames,
      pendingBreakdown,
      highestStock,
      zeroItems,
      margins,
      purchaseNotes
    };
  }

  function buildSystemPrompt(lang) {
    const { Store, state, m, cs, upiId, pA, pB, pendingBreakdown, margins, purchaseNotes } = getBusinessContext();
    const langInstruction =
      lang === 'en'
        ? 'Reply in clear, practical, concise English with short bullet points.'
        : lang === 'tanglish'
        ? 'Reply in friendly, practical Tanglish (Tamil words written in English letters, easy to read on WhatsApp).'
        : 'Reply in clear, natural, practical Tamil (short bullet points, ready-to-share WhatsApp copy when helpful).';

    return [
      'You are the practical AI Business Strategy, Accounting Clarification & Marketing Advisor for "VG Sellers", a small shop/reseller in India (INR ₹) selling Tea (code 101), Varikee (code 102), Biscuit (code 103), and occasional other supply items.',
      langInstruction,
      'Always use the exact live business figures below when answering questions or suggesting improvements. Never invent fake transactions. Keep answers crisp and actionable for mobile screens.',
      '',
      'LIVE BUSINESS SNAPSHOT:',
      `- Total Sales: ${Store.formatINR(m.totalSales)} (${state.sales.length} orders) | Collected: ${Store.formatINR(m.collectedSales)} (${m.paidCount}) | Pending: ${Store.formatINR(m.pendingReceivables)} (${m.pendingCount})`,
      `- Pending Customers: ${pendingBreakdown || 'None'}`,
      `- Collections: Today ${Store.formatINR(cs.day.collected)} (${cs.day.paidCount} paid) | This Week ${Store.formatINR(cs.week.collected)} (${cs.week.paidCount} paid) | This Month ${Store.formatINR(cs.month.collected)} (${cs.month.paidCount} paid)`,
      `- Total Purchase Cost (Landed): ${Store.formatINR(m.totalPurchaseCost)} [Paid ${Store.formatINR(m.totalAmountPaid)}, Transport ${Store.formatINR(m.totalTransport)}, Expenses ${Store.formatINR(m.totalExpenses)}, Other Charges ${Store.formatINR(m.totalOtherCharges)}]`,
      `- Incomplete Purchases Flagged: ${m.incompletePurchases}`,
      `- Net Cashflow (Sales - Purchases): ${Store.formatINR(m.netCashflow)}`,
      `- Partner Splits: ${pA} ${Store.formatINR(m.partnerATotal)}, ${pB} ${Store.formatINR(m.partnerBTotal)}, Unassigned Variance ${Store.formatINR(m.partnerVariance)}`,
      `- Stock: ${m.items.map((it) => `${it.item}: bought ${it.purchasedKg}kg, sold ${it.soldKg}kg, left ${it.balanceKg}kg, rev ${Store.formatINR(it.salesRevenue)}`).join('; ')}`,
      `- Margins (1kg sell vs last cost/kg): ${margins.map((x) => `${x.item}: cost ${Store.formatINR(x.costPerKg)}, sell ${Store.formatINR(x.sell1kg)}, margin ${Store.formatINR(x.margin)}/kg`).join('; ') || 'No purchase cost history'}`,
      `- Rate Card: ${state.rates.map((r) => `[${r.articleCode || '-'}] ${r.item}: 1KG ${Store.formatINR(r.price1kg)}, 1/2KG ${Store.formatINR(r.priceHalf)}, 1/4KG ${Store.formatINR(r.priceQuarter)}`).join('; ')}`,
      purchaseNotes.length ? `- Purchase Remarks: ${purchaseNotes.join(' | ')}` : '',
      `- UPI ID: ${upiId}`
    ].filter(Boolean).join('\n');
  }

  function generateLiveInsights() {
    const { Store, m, cs, pendingNames, highestStock, zeroItems, margins } = getBusinessContext();
    const insights = [];

    if (m.pendingReceivables > 0) {
      const names = pendingNames.slice(0, 4).join(', ');
      insights.push({
        icon: '💰',
        tag: 'வசூல் உத்தி',
        tone: 'warn',
        title: `${Store.formatINR(m.pendingReceivables)} நிலுவை உள்ளது (${m.pendingCount} ஆர்டர்)`,
        body: `${names ? `${names} ஆகியோரிடம் ` : ''}நிலுவைத் தொகையை WhatsApp UPI QR நினைவூட்டல் மூலம் இன்று வசூலிக்கவும்.`
      });
    } else {
      insights.push({
        icon: '✅',
        tag: 'வசூல் சிறப்பு',
        tone: 'good',
        title: 'நிலுவைத் தொகை எதுவும் இல்லை!',
        body: 'அனைத்து விற்பனைத் தொகையும் வசூலாகியுள்ளது.'
      });
    }

    if (highestStock && highestStock.balanceKg > 0) {
      insights.push({
        icon: '📦',
        tag: 'ஸ்டாக் நகர்வு',
        tone: 'primary',
        title: `${highestStock.item} கையிருப்பு: ${Store.formatKG(highestStock.balanceKg)}`,
        body: `${highestStock.item} விற்பனையை வேகப்படுத்த வார இறுதி குடும்ப காம்போ ஆஃபரை WhatsApp Status-இல் போடவும்.`
      });
    }

    if (zeroItems.length > 0) {
      insights.push({
        icon: '🛍️',
        tag: 'புதிய வருமானம்',
        tone: 'primary',
        title: `${zeroItems.join(', ')} விற்பனை தொடங்கவில்லை`,
        body: `ஏற்கனவே வாங்கும் வாடிக்கையாளர்களிடம் "Tea + ${zeroItems[0]}" ¼ KG சாம்பிள் பேக் பரிந்துரை செய்யவும்.`
      });
    }

    if (Math.abs(m.partnerVariance) > 0.01) {
      insights.push({
        icon: '⚖️',
        tag: 'கணக்கு சரிபார்ப்பு',
        tone: 'danger',
        title: `கூட்டாளர் பங்கு வித்தியாசம்: ${Store.formatINR(m.partnerVariance)}`,
        body: `Purchases பிரிவில் போக்குவரத்து செலவு மற்றும் ${m.incompletePurchases} முழுமையற்ற பதிவுகளை உடனே பூர்த்தி செய்யவும்.`
      });
    }

    const bestMargin = [...margins].sort((a, b) => b.margin - a.margin)[0];
    if (bestMargin && bestMargin.margin > 0) {
      insights.push({
        icon: '📈',
        tag: 'அதிக லாபப் பொருள்',
        tone: 'good',
        title: `${bestMargin.item}: ஒரு கிலோவுக்கு ${Store.formatINR(bestMargin.margin)} லாபம்`,
        body: `அடக்க விலை ${Store.formatINR(bestMargin.costPerKg)}/kg, விற்பனை விலை ${Store.formatINR(bestMargin.sell1kg)}/kg.`
      });
    }

    insights.push({
      icon: '📅',
      tag: 'இன்றைய வசூல்',
      tone: 'primary',
      title: `இன்று: ${Store.formatINR(cs.day.collected)} · வாரம்: ${Store.formatINR(cs.week.collected)}`,
      body: `மாத வசூல் ${Store.formatINR(cs.month.collected)}.`
    });

    return insights;
  }

  function buildOfflineAnswer(rawPrompt) {
    const q = String(rawPrompt || '').toLowerCase();
    const lang = config.language || 'ta';
    const { Store, state, m, cs, upiId, pA, pB, pendingNames, pendingBreakdown, highestStock, margins } = getBusinessContext();
    const ratesList = state.rates
      .map((r) => `• ${r.articleCode ? `[${r.articleCode}] ` : ''}${r.item}: 1KG ${Store.formatINR(r.price1kg)} | ½KG ${Store.formatINR(r.priceHalf)} | ¼KG ${Store.formatINR(r.priceQuarter)}`)
      .join('\n');

    // Partner split / expenses clarification
    if (/partner|vijiyan|vijay|gokul|split|expense|transport|other charge|கூட்டாளர்|பங்கு|செலவு|போக்குவரத்து/.test(q)) {
      const text = lang === 'en'
        ? [
            `• ${pA} recorded: ${Store.formatINR(m.partnerATotal)}`,
            `• ${pB} recorded: ${Store.formatINR(m.partnerBTotal)}`,
            `• Landed Purchase Total: ${Store.formatINR(m.totalPurchaseCost)}`,
            `  (Paid ${Store.formatINR(m.totalAmountPaid)} + Transport ${Store.formatINR(m.totalTransport)} + Expenses ${Store.formatINR(m.totalExpenses)} + Other ${Store.formatINR(m.totalOtherCharges)})`,
            `• Unassigned Variance: ${Store.formatINR(m.partnerVariance)} (${m.incompletePurchases} incomplete)`
          ].join('\n')
        : [
            `• ${pA} பங்கு: *${Store.formatINR(m.partnerATotal)}*`,
            `• ${pB} பங்கு: *${Store.formatINR(m.partnerBTotal)}*`,
            `• மொத்த கொள்முதல்: *${Store.formatINR(m.totalPurchaseCost)}*`,
            `  (பொருள் ${Store.formatINR(m.totalAmountPaid)} + போக்குவரத்து ${Store.formatINR(m.totalTransport)} + செலவு ${Store.formatINR(m.totalExpenses)} + இதர ${Store.formatINR(m.totalOtherCharges)})`,
            `• பிரிக்கப்படாத வித்தியாசம்: *${Store.formatINR(m.partnerVariance)}* (${m.incompletePurchases} பதிவு)`
          ].join('\n');
      return { title: lang === 'en' ? 'Partner & Expense Breakdown' : 'கூட்டாளர் & செலவு கணக்கு', text, waShareText: text, source: 'offline' };
    }

    // Profit / margin clarification
    if (/profit|margin|cost|லாபம்|விலை|மார்கின்|வருமானம்/.test(q)) {
      const mLines = margins.map((x) => `• ${x.item}: அடக்க ${Store.formatINR(x.costPerKg)}/kg → விற்பனை ${Store.formatINR(x.sell1kg)}/kg = *${Store.formatINR(x.margin)}/kg*`);
      const text = lang === 'en'
        ? [
            `• Net Cashflow (Sales − Purchases): ${Store.formatINR(m.netCashflow)}`,
            `• Total Sales: ${Store.formatINR(m.totalSales)} | Purchase Cost: ${Store.formatINR(m.totalPurchaseCost)}`,
            '',
            `Per-KG Margins (based on latest purchase):`,
            ...margins.map((x) => `• ${x.item}: Cost ${Store.formatINR(x.costPerKg)} → Sell ${Store.formatINR(x.sell1kg)} = ${Store.formatINR(x.margin)}/kg`)
          ].join('\n')
        : [
            `• நிகர பணப்புழக்கம் (விற்பனை − கொள்முதல்): *${Store.formatINR(m.netCashflow)}*`,
            `• மொத்த விற்பனை: ${Store.formatINR(m.totalSales)} | கொள்முதல்: ${Store.formatINR(m.totalPurchaseCost)}`,
            '',
            `*ஒரு கிலோ லாபம்:*`,
            ...(mLines.length ? mLines : ['• இன்னும் கொள்முதல் விலை இல்லை'])
          ].join('\n');
      return { title: lang === 'en' ? 'Profit & Margin Clarification' : 'லாபம் & அடக்க விலை விளக்கம்', text, waShareText: text, source: 'offline' };
    }

    // Pending / Due Collection
    if (/pending|due|collect|நிலுவை|வசூல்|கடன்|பணம்|reminder|நினைவூட்டல்/.test(q)) {
      const namesStr = pendingNames.length > 0 ? pendingNames.join(', ') : (lang === 'en' ? 'None' : 'யாருமில்லை');
      if (lang === 'en') {
        const msg = `Hi! Friendly reminder from VG Sellers — you can pay your pending balance easily via UPI:\n${upiId}\nThank you!`;
        return {
          title: 'Pending Dues Collection Plan',
          text: [
            `• Pending Total: ${Store.formatINR(m.pendingReceivables)} (${m.pendingCount} orders)`,
            `• Breakdown: ${pendingBreakdown || 'None'}`,
            '',
            'Action Plan:',
            `1. Send WhatsApp bill + UPI QR (${upiId}) to ${namesStr}.`,
            '2. Follow up politely between 10 AM–11 AM or 6 PM–7 PM.',
            '3. Offer ₹5–₹10 instant GPay discount on future 1 KG orders.',
            '',
            `Ready message:\n${msg}`
          ].join('\n'),
          waShareText: msg,
          source: 'offline'
        };
      }
      return {
        title: 'நிலுவைத் தொகை வசூல் திட்டம்',
        text: [
          `📊 தற்போதைய நிலுவை: *${Store.formatINR(m.pendingReceivables)}* (${m.pendingCount} ஆர்டர்)`,
          `👥 வாடிக்கையாளர்கள்: ${namesStr}`,
          '',
          `✅ *செய்ய வேண்டிய 4 உத்திகள்:*`,
          `1. WhatsApp-இல் நேரடியாக பில் + UPI QR (${upiId}) அனுப்பி எளிதாக பணம் பெறவும்.`,
          `2. காலை 10 மணி அல்லது மாலை 6 மணிக்கு அன்பான நினைவூட்டல் அனுப்பவும்.`,
          `3. இனி ¼ KG / ½ KG ஆர்டர்களுக்கு முன்கூட்டியே GPay கட்டணம் பெற பழக்குங்கள்.`,
          `4. ஒரே நேரத்தில் 1 KG கடன் இன்றி வாங்குபவர்களுக்கு ₹10 தள்ளுபடி கொடுங்கள்.`,
          '',
          `📲 *அனுப்பத் தயாரான Tamil WhatsApp மெசேஜ்:*`,
          `வணக்கம்! உங்கள் VG Sellers ஆர்டரின் நிலுவைத் தொகையை எளிதாக கீழ்கண்ட UPI ID மூலம் செலுத்தலாம்:\n💳 ${upiId}\nநன்றி! 🙏`
        ].join('\n'),
        waShareText: `வணக்கம்! 🙏\nஉங்கள் VG Sellers வாங்கிய பொருட்களுக்கான நிலுவைத் தொகையை கீழ்கண்ட UPI ID மூலம் எளிதாக செலுத்தலாம்:\n💳 UPI ID: ${upiId}\nபணம் செலுத்திய பிறகு ஸ்கிரீன்ஷாட் அனுப்பவும். நன்றி!`,
        source: 'offline'
      };
    }

    // Combo / Bundle Ideas
    if (/combo|bundle|காம்போ|தொகுப்பு|pack|பேக்/.test(q)) {
      const tea = state.rates.find((r) => r.item.toLowerCase() === 'tea');
      const varikee = state.rates.find((r) => r.item.toLowerCase() === 'varikee');
      const biscuit = state.rates.find((r) => r.item.toLowerCase() === 'biscuit');
      const combo1 = Store.round2(((tea && tea.priceHalf) || 190) + ((varikee && varikee.priceHalf) || 140) - 15);
      const combo2 = Store.round2(((tea && tea.priceQuarter) || 95) + ((varikee && varikee.priceQuarter) || 70) + ((biscuit && biscuit.priceQuarter) || 75) - 10);
      if (lang === 'en') {
        const wa = `Evening Tea Combo! Tea 1/2 KG + Varikee 1/2 KG = ${Store.formatINR(combo1)} (Save ₹15). Trio Taste Pack (Tea+Varikee+Biscuit 1/4 KG each) = ${Store.formatINR(combo2)}. UPI: ${upiId}`;
        return {
          title: 'High-Converting Combo Offer Ideas',
          text: [
            `1. Evening Tea Combo — ${Store.formatINR(combo1)} (Save ₹15): [101] Tea ½ KG + [102] Varikee ½ KG (moves ${Store.formatKG(highestStock.balanceKg)} ${highestStock.item} stock fast!).`,
            `2. Trio Taste Pack — ${Store.formatINR(combo2)} (Save ₹10): [101] Tea ¼ KG + [102] Varikee ¼ KG + [103] Biscuit ¼ KG.`,
            `3. Office / Shop Bulk Pack: 1 KG each with ₹40 off or free delivery.`
          ].join('\n'),
          waShareText: wa,
          source: 'offline'
        };
      }
      return {
        title: 'அதிகம் விற்கும் காம்போ ஆஃபர் ஐடியாக்கள்',
        text: [
          `🎯 *3 சூப்பர் காம்போ பேக் யோசனைகள்:*`,
          '',
          `1️⃣ *மாலை டீ டைம் காம்போ — ${Store.formatINR(combo1)}* (₹15 சேமிப்பு)`,
          `   • [101] டீ ½ KG + [102] வரிகி ½ KG`,
          `   • தற்போது வரிகி கையிருப்பு ${Store.formatKG(highestStock.balanceKg)} இருப்பதால் இது வேகமாக விற்கும்!`,
          '',
          `2️⃣ *சிறு குடும்ப டேஸ்ட் பேக் — ${Store.formatINR(combo2)}* (₹10 சேமிப்பு)`,
          `   • [101] டீ ¼ KG + [102] வரிகி ¼ KG + [103] பிஸ்கட் ¼ KG`,
          `   • பிஸ்கட் வாங்கி பழகாத வாடிக்கையாளர்களை அறிமுகப்படுத்த சிறந்தது!`,
          '',
          `3️⃣ *ஆபீஸ் / கடை மொத்த பேக்*`,
          `   • டீ 1 KG + வரிகி 1 KG + பிஸ்கட் 1 KG எடுத்தால் ₹40 தள்ளுபடி (அல்லது இலவச டெலிவரி).`
        ].join('\n'),
        waShareText: `🎁 *மாலை டீ டைம் காம்போ ஆஃபர்!*\n☕ டீ ½ KG + 🥨 வரிகி ½ KG = *${Store.formatINR(combo1)}* மட்டுமே (₹15 சேமிப்பு)!\n🍪 டீ + வரிகி + பிஸ்கட் (தலா ¼ KG) = *${Store.formatINR(combo2)}*!\n💳 UPI: ${upiId}`,
        source: 'offline'
      };
    }

    // WhatsApp Ad / Marketing Post
    if (/whatsapp|ad|promo|message|status|விளம்பரம்|வாட்ஸ்அப்|மெசேஜ்|ஸ்டேட்டஸ்|offer|சலுகை|ஆஃபர்/.test(q)) {
      const waAd = lang === 'en'
        ? `Fresh Tea, Varikee & Biscuit at VG Sellers!\n${ratesList}\n\nToday's Offer: Buy Tea 1/2 KG + Varikee 1/2 KG & save ₹15!\nOrder on WhatsApp · UPI: ${upiId}`
        : [
            `☕🍪 *VG Sellers — புதிய & சுவையான டீ, வரிகி, பிஸ்கட்!* 🍪☕`,
            '',
            ratesList,
            '',
            `🎁 *இன்றைய சிறப்பு சலுகை:*`,
            `👉 டீ (½ KG) + வரிகி (½ KG) காம்போ எடுத்தால் *₹15 தள்ளுபடி!*`,
            `📲 ஆர்டர் செய்ய WhatsApp-இல் மெசேஜ் அனுப்புங்கள்!`,
            `💳 GPay / UPI: ${upiId}`
          ].join('\n');
      return {
        title: lang === 'en' ? 'Ready-to-Share WhatsApp Ad' : 'WhatsApp விளம்பரப் பதிவு (Share-க்குத் தயார்)',
        text: waAd,
        waShareText: waAd,
        source: 'offline'
      };
    }

    // Stock clearance / Varikee focus
    if (/stock|clear|varikee|வரிகி|ஸ்டாக்|கையிருப்பு|தள்ளி/.test(q)) {
      const text = lang === 'en'
        ? [
            `Highest Stock: ${highestStock.item} (${Store.formatKG(highestStock.balanceKg)} left)`,
            '1. Offer ₹20 trial 100g packs to existing customers.',
            '2. Run apartment/office group order: 5 packs = ₹20 off.',
            '3. Post fresh photos on WhatsApp Status Fri evening & Sat morning.',
            '4. Pitch 1 KG wholesale packs to 3–5 nearby tea stalls.'
          ].join('\n')
        : [
            `📦 தற்போதைய அதிக கையிருப்பு: *${highestStock.item} — ${Store.formatKG(highestStock.balanceKg)}*`,
            '',
            `1. *மினி சாம்பிள் சேல்:* பழைய வாடிக்கையாளர்களுக்கு ₹20/100g ட்ரையல் பேக் கொடுங்கள்.`,
            `2. *அப்பார்ட்மென்ட் / ஆபீஸ் குரூப் ஆர்டர்:* 5 பேக் ஒன்றாக எடுத்தால் ₹20 தள்ளுபடி.`,
            `3. *வார இறுதி ஸ்டேட்டஸ்:* வெள்ளி மாலை & சனி காலை WhatsApp Status-இல் போட்டோவுடன் விலை போடவும்.`,
            `4. *ரெகுலர் கடைகளுக்கு சப்ளை:* அருகிலுள்ள 3–5 டீக்கடைகளுக்கு 1 KG ஹோல்சேல் விலையில் சப்ளை செய்யுங்கள்.`,
            `5. *ரெஃபரல் சலுகை:* நண்பரை அறிமுகப்படுத்தினால் அடுத்த ஆர்டரில் ₹15 தள்ளுபடி!`
          ].join('\n');
      return {
        title: lang === 'en' ? `Clear ${highestStock.item} Stock Fast` : `${highestStock.item} ஸ்டாக் வேகமாக விற்க 5 வழிகள்`,
        text,
        waShareText: `🥨 *புதிய, மொறுமொறு ${highestStock.item}!*\nஇப்போது கிடைக்கும்: ¼ KG, ½ KG, 1 KG பேக்குகளில்!\n💳 UPI: ${upiId}`,
        source: 'offline'
      };
    }

    // Default holistic growth plan
    if (lang === 'en') {
      const text = [
        `• Sales: ${Store.formatINR(m.totalSales)} | Collected: ${Store.formatINR(m.collectedSales)} | Pending: ${Store.formatINR(m.pendingReceivables)}`,
        `• Today: ${Store.formatINR(cs.day.collected)} | Week: ${Store.formatINR(cs.week.collected)} | Month: ${Store.formatINR(cs.month.collected)}`,
        `• Priority Stock: ${highestStock.item} (${Store.formatKG(highestStock.balanceKg)} left)`,
        '',
        'Top 4 Improvement Steps:',
        `1. Collect ${Store.formatINR(m.pendingReceivables)} via WhatsApp + UPI QR (${upiId}).`,
        '2. Push Tea [101] + Varikee [102] + Biscuit [103] combo packs.',
        `3. Reconcile ${m.incompletePurchases} incomplete purchase entries for exact profit.`,
        '4. Send daily WhatsApp Broadcast updates & add QR stickers on packs.'
      ].join('\n');
      return { title: 'VG Sellers Business Improvement Plan', text, waShareText: text, source: 'offline' };
    }

    return {
      title: 'உங்கள் வியாபாரத்திற்கான முழுமையான AI திட்டம்',
      text: [
        `📊 *லைவ் கணக்கு சுருக்கம்:*`,
        `• மொத்த விற்பனை: *${Store.formatINR(m.totalSales)}* (வசூல்: ${Store.formatINR(m.collectedSales)})`,
        `• நிலுவை: *${Store.formatINR(m.pendingReceivables)}* (${m.pendingCount} ஆர்டர்)`,
        `• மொத்த கொள்முதல்: *${Store.formatINR(m.totalPurchaseCost)}*`,
        `• கையிருப்பு முன்னுரிமை: *${highestStock.item}* (${Store.formatKG(highestStock.balanceKg)})`,
        '',
        `🎯 *இன்று முதல் செய்ய வேண்டிய 4 முக்கிய நடவடிக்கைகள்:*`,
        `1. *வசூல்:* நிலுவையில் உள்ள ${Store.formatINR(m.pendingReceivables)} தொகையை WhatsApp UPI QR மூலம் வசூலிக்கவும்.`,
        `2. *விற்பனை:* டீ [101] + வரிகி [102] + பிஸ்கட் [103] காம்போ ஆஃபராக ₹10–₹15 தள்ளுபடியில் விற்கவும்.`,
        `3. *கணக்கு:* ${m.incompletePurchases > 0 ? `${m.incompletePurchases} முழுமையற்ற கொள்முதல் பதிவுகளை பூர்த்தி செய்யவும்.` : 'கொள்முதல் கணக்குகள் சரியாக உள்ளன!'}`,
        `4. *தினசரி பழக்கம்:* மாலை 7 மணிக்கு வசூல் அறிக்கையை WhatsApp-இல் பகிரவும்.`
      ].join('\n'),
      waShareText: `☕ *VG Sellers — புதிய டீ, வரிகி, பிஸ்கட் விற்பனை!*\n${ratesList}\n💳 UPI: ${upiId}\nஇன்றே ஆர்டர் செய்யுங்கள்!`,
      source: 'offline'
    };
  }

  async function askGeminiLive(promptText) {
    const key = config.apiKey;
    const sysPrompt = buildSystemPrompt(config.language);
    const recentTurns = chatHistory.slice(-8).map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }]
    }));
    recentTurns.push({ role: 'user', parts: [{ text: promptText }] });

    const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
    let lastErr = null;
    for (const model of models) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: sysPrompt }] },
            contents: recentTurns,
            generationConfig: { temperature: 0.7, maxOutputTokens: 800 }
          })
        }
      );
      if (!res.ok) {
        lastErr = new Error(`Gemini HTTP ${res.status}`);
        if (res.status === 404) continue; // Fallback to next model
        throw lastErr;
      }
      const data = await res.json();
      const text =
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts.map((p) => p.text || '').join('');
      if (!text || !text.trim()) throw new Error('Empty AI response');
      return {
        title: `Online AI · Gemini`,
        text: text.trim(),
        waShareText: text.trim(),
        source: 'online'
      };
    }
    throw lastErr || new Error('Gemini API unavailable');
  }

  async function askOpenAiLive(promptText) {
    const sysPrompt = buildSystemPrompt(config.language);
    const messages = [{ role: 'system', content: sysPrompt }];
    chatHistory.slice(-8).forEach((m) => {
      messages.push({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text });
    });
    messages.push({ role: 'user', content: promptText });

    const res = await fetch(config.openaiUrl || DEFAULT_CFG.openaiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.openaiModel || DEFAULT_CFG.openaiModel,
        messages,
        temperature: 0.7,
        max_tokens: 800
      })
    });
    if (!res.ok) throw new Error(`AI API HTTP ${res.status}`);
    const data = await res.json();
    const text =
      data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      data.choices[0].message.content;
    if (!text || !text.trim()) throw new Error('Empty AI response');
    return {
      title: `Online AI · ${config.openaiModel || 'OpenAI'}`,
      text: text.trim(),
      waShareText: text.trim(),
      source: 'online'
    };
  }

  async function ask(promptText) {
    const userMsg = String(promptText || '').trim() || 'Give me a complete business improvement plan.';
    let ans;
    if (isOnlineAiReady()) {
      try {
        ans = config.provider === 'openai'
          ? await askOpenAiLive(userMsg)
          : await askGeminiLive(userMsg);
      } catch (err) {
        ans = buildOfflineAnswer(userMsg);
        ans.note = `Online AI error (${err.message}) — answered offline instead.`;
      }
    } else {
      ans = buildOfflineAnswer(userMsg);
      if (config.apiKey && !navigator.onLine) {
        ans.note = 'Offline right now — answered with Offline AI.';
      }
    }
    chatHistory.push({ role: 'user', text: userMsg });
    chatHistory.push({ role: 'assistant', ...ans });
    if (chatHistory.length > 24) chatHistory = chatHistory.slice(-24);
    return ans;
  }

  async function testConnection() {
    if (!config.apiKey) return { ok: false, error: 'Paste your API key first.' };
    if (!navigator.onLine) return { ok: false, error: 'You are offline.' };
    try {
      const testRes = config.provider === 'openai'
        ? await askOpenAiLive('Say "OK" and one short greeting for VG Sellers.')
        : await askGeminiLive('Say "OK" and one short greeting for VG Sellers.');
      return { ok: true, preview: testRes.text.slice(0, 90) };
    } catch (err) {
      return { ok: false, error: err.message || 'Connection failed' };
    }
  }

  loadConfig();

  global.CrateAI = {
    getConfig: () => ({ ...config }),
    saveConfig,
    isOnlineAiReady,
    getApiKey,
    setApiKey,
    getChatHistory,
    clearChat,
    generateLiveInsights,
    ask,
    testConnection
  };
})(window);
