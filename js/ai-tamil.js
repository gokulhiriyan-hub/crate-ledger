/* Crate Ledger — Tamil AI Business Strategy & Marketing Advisor
   Works 100% offline with live ledger-aware Tamil strategies,
   plus optional live Gemini API integration using a user-supplied key. */
(function (global) {
  const API_KEY_STORAGE = 'crate_ledger_gemini_key_v1';

  function getApiKey() {
    try {
      return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function setApiKey(key) {
    try {
      const clean = String(key || '').trim();
      if (clean) localStorage.setItem(API_KEY_STORAGE, clean);
      else localStorage.removeItem(API_KEY_STORAGE);
    } catch (e) {}
  }

  function getBusinessContext() {
    const Store = global.CrateStore;
    const state = Store.getState();
    const m = Store.computeDashboardMetrics();
    const cs = Store.computeCollectionSummary();
    const { upiId } = Store.getUpiConfig();

    const pendingSales = state.sales
      .map((s) => ({ raw: s, d: Store.computeSaleDerived(s) }))
      .filter((x) => x.d.status === 'Pending');
    const pendingNames = Array.from(new Set(pendingSales.map((x) => x.raw.customer))).filter(Boolean);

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

    return {
      Store,
      state,
      m,
      cs,
      upiId,
      pendingSales,
      pendingNames,
      highestStock,
      zeroItems,
      margins
    };
  }

  function generateLiveInsights() {
    const { Store, m, cs, pendingNames, highestStock, zeroItems, margins } = getBusinessContext();
    const insights = [];

    // 1. Pending Receivables
    if (m.pendingReceivables > 0) {
      const names = pendingNames.slice(0, 4).join(', ');
      insights.push({
        icon: '💰',
        tag: 'வசூல் உத்தி',
        tone: 'warn',
        title: `${Store.formatINR(m.pendingReceivables)} நிலுவை உள்ளது (${m.pendingCount} ஆர்டர்)`,
        body: `${names ? `${names} ஆகியோரிடம் ` : ''}நிலுவைத் தொகையை WhatsApp UPI QR நினைவூட்டல் மூலம் இன்று வசூலிக்கவும். கடன் விற்பனைக்கு பதிலாக முன்பணம் / GPay உடனடி கட்டணத்திற்கு ₹5–₹10 தள்ளுபடி வழங்கலாம்.`
      });
    } else {
      insights.push({
        icon: '✅',
        tag: 'வசூல் சிறப்பு',
        tone: 'good',
        title: 'நிலுவைத் தொகை எதுவும் இல்லை!',
        body: 'உங்கள் அனைத்து விற்பனைத் தொகையும் வசூலாகியுள்ளது. இதேபோல் GPay / UPI உடனடி கட்டணத்தை தொடருங்கள்.'
      });
    }

    // 2. High Balance Stock Alert
    if (highestStock && highestStock.balanceKg > 0) {
      insights.push({
        icon: '📦',
        tag: 'ஸ்டாக் நகர்வு',
        tone: 'primary',
        title: `${highestStock.item} கையிருப்பு: ${Store.formatKG(highestStock.balanceKg)}`,
        body: `${highestStock.item} விற்பனையை வேகப்படுத்த "¼ KG + ½ KG குடும்ப காம்போ" அல்லது "1 KG வாங்கினால் ₹15 தள்ளுபடி" என்ற வார இறுதி சலுகையை WhatsApp Status-இல் போடவும்.`
      });
    }

    // 3. Unstocked / Zero-Sale Item Opportunity
    if (zeroItems.length > 0) {
      insights.push({
        icon: '🛍️',
        tag: 'புதிய வருமானம்',
        tone: 'primary',
        title: `${zeroItems.join(', ')} விற்பனை தொடங்கவில்லை`,
        body: `ஏற்கனவே வாங்கும் வாடிக்கையாளர்களிடம் "Tea + ${zeroItems[0]}" சாம்பிள் பேக் (¼ KG) பரிந்துரை செய்தால் கூடுதல் வருமானம் கிடைக்கும்.`
      });
    }

    // 4. Partner Reconciliation Alert
    if (Math.abs(m.partnerVariance) > 0.01) {
      insights.push({
        icon: '⚖️',
        tag: 'கணக்கு சரிபார்ப்பு',
        tone: 'danger',
        title: `கூட்டாளர் பங்கு வித்தியாசம்: ${Store.formatINR(m.partnerVariance)}`,
        body: `Purchases பிரிவில் போக்குவரத்து செலவு மற்றும் ${m.incompletePurchases} முழுமையற்ற பதிவுகளை உடனே பூர்த்தி செய்தால் லாப-நஷ்ட கணக்கு துல்லியமாக இருக்கும்.`
      });
    }

    // 5. Margin insight
    const bestMargin = margins.sort((a, b) => b.margin - a.margin)[0];
    if (bestMargin && bestMargin.margin > 0) {
      insights.push({
        icon: '📈',
        tag: 'அதிக லாபப் பொருள்',
        tone: 'good',
        title: `${bestMargin.item}: ஒரு கிலோவுக்கு ${Store.formatINR(bestMargin.margin)} லாபம்`,
        body: `அடக்க விலை ${Store.formatINR(bestMargin.costPerKg)}/kg, விற்பனை விலை ${Store.formatINR(bestMargin.sell1kg)}/kg. இந்தப் பொருளுக்கு அதிக கவனம் செலுத்துங்கள்!`
      });
    }

    // 6. Collection momentum
    insights.push({
      icon: '📅',
      tag: 'இன்றைய வசூல்',
      tone: 'primary',
      title: `இன்று: ${Store.formatINR(cs.day.collected)} · வாரம்: ${Store.formatINR(cs.week.collected)}`,
      body: `மாத வசூல் ${Store.formatINR(cs.month.collected)}. ஒவ்வொரு நாளும் மாலை 7 மணிக்கு WhatsApp Daily Summary அனுப்புவது கணக்கை சுத்தமாக வைத்திருக்க உதவும்.`
    });

    return insights;
  }

  function buildOfflineTamilAnswer(rawPrompt) {
    const q = String(rawPrompt || '').toLowerCase();
    const { Store, state, m, cs, upiId, pendingNames, highestStock, margins } = getBusinessContext();
    const ratesList = state.rates
      .map((r) => `• ${r.articleCode ? `[${r.articleCode}] ` : ''}${r.item}: 1KG ${Store.formatINR(r.price1kg)} | ½KG ${Store.formatINR(r.priceHalf)} | ¼KG ${Store.formatINR(r.priceQuarter)}`)
      .join('\n');

    // Pending / Due Collection
    if (/pending|due|collect|நிலுவை|வசூல்|கடன்|பணம்|reminder|நினைவூட்டல்/.test(q)) {
      const namesStr = pendingNames.length > 0 ? pendingNames.join(', ') : 'யாருமில்லை';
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
          `வணக்கம்! உங்கள் Crate Ledger ஆர்டரின் நிலுவைத் தொகையை எளிதாக கீழ்கண்ட UPI ID மூலம் செலுத்தலாம்:\n💳 ${upiId}\nநன்றி! 🙏`
        ].join('\n'),
        waShareText: `வணக்கம்! 🙏\nஉங்கள் Crate Ledger வாங்கிய பொருட்களுக்கான நிலுவைத் தொகையை கீழ்கண்ட UPI ID மூலம் எளிதாக செலுத்தலாம்:\n💳 UPI ID: ${upiId}\nபணம் செலுத்திய பிறகு ஸ்கிரீன்ஷாட் அனுப்பவும். நன்றி!`
      };
    }

    // Combo / Bundle Ideas (checked before general ad/offer keywords so "combo offer" hits here)
    if (/combo|bundle|காம்போ|தொகுப்பு|pack|பேக்|biscuit|பிஸ்கட்/.test(q)) {
      const tea = state.rates.find((r) => r.item.toLowerCase() === 'tea');
      const varikee = state.rates.find((r) => r.item.toLowerCase() === 'varikee');
      const biscuit = state.rates.find((r) => r.item.toLowerCase() === 'biscuit');
      const combo1 = Store.round2(((tea && tea.priceHalf) || 190) + ((varikee && varikee.priceHalf) || 140) - 15);
      const combo2 = Store.round2(((tea && tea.priceQuarter) || 95) + ((varikee && varikee.priceQuarter) || 70) + ((biscuit && biscuit.priceQuarter) || 75) - 10);
      return {
        title: 'அதிகம் விற்கும் காம்போ ஆஃபர் ஐடியாக்கள்',
        text: [
          `🎯 *3 சூப்பர் காம்போ பேக் யோசனைகள்:*`,
          ``,
          `1️⃣ *மாலை டீ டைம் காம்போ — ${Store.formatINR(combo1)}* (₹15 சேமிப்பு)`,
          `   • [101] டீ ½ KG + [102] வரிகி ½ KG`,
          `   • தற்போது வரிகி கையிருப்பு ${Store.formatKG(highestStock.balanceKg)} இருப்பதால் இது வேகமாக விற்கும்!`,
          ``,
          `2️⃣ *சிறு குடும்ப டேஸ்ட் பேக் — ${Store.formatINR(combo2)}* (₹10 சேமிப்பு)`,
          `   • [101] டீ ¼ KG + [102] வரிகி ¼ KG + [103] பிஸ்கட் ¼ KG`,
          `   • பிஸ்கட் வாங்கி பழகாத வாடிக்கையாளர்களை அறிமுகப்படுத்த சிறந்தது!`,
          ``,
          `3️⃣ *ஆபீஸ் / கடை மொத்த பேக்*`,
          `   • டீ 1 KG + வரிகி 1 KG + பிஸ்கட் 1 KG எடுத்தால் ₹40 தள்ளுபடி (அல்லது இலவச டெலிவரி).`,
          ``,
          `💡 *டிப்:* ¼ KG பேக் விலை லாப விகிதம் அதிகம் என்பதால் அதை முன்வைத்து விளம்பரம் செய்யவும்!`
        ].join('\n'),
        waShareText: `🎁 *மாலை டீ டைம் காம்போ ஆஃபர்!*\n☕ டீ ½ KG + 🥨 வரிகி ½ KG = *${Store.formatINR(combo1)}* மட்டுமே (₹15 சேமிப்பு)!\n🍪 டீ + வரிகி + பிஸ்கட் (தலா ¼ KG) = *${Store.formatINR(combo2)}*!\n💳 UPI: ${upiId}`
      };
    }

    // WhatsApp Ad / Marketing Post
    if (/whatsapp|ad|promo|message|status|விளம்பரம்|வாட்ஸ்அப்|மெசேஜ்|ஸ்டேட்டஸ்|offer|சலுகை|ஆஃபர்/.test(q)) {
      const waAd = [
        `☕🍪 *புதிய & சுவையான டீ, வரிகி, பிஸ்கட்!* 🍪☕`,
        ``,
        `உங்கள் குடும்பத்திற்கு சூப்பர் சுவை! சுத்தமான, புதிய ஸ்டாக் இப்போது கிடைக்கும்:`,
        ratesList,
        ``,
        `🎁 *இன்றைய சிறப்பு சலுகை:*`,
        `👉 டீ (½ KG) + வரிகி (½ KG) காம்போ எடுத்தால் *₹15 தள்ளுபடி!*`,
        `👉 ₹500 மேல் ஆர்டருக்கு இலவச பேக்கிங் / விரைவு டெலிவரி!`,
        ``,
        `📲 ஆர்டர் செய்ய WhatsApp-இல் மெசேஜ் அனுப்புங்கள்!`,
        `💳 GPay / UPI: ${upiId}`
      ].join('\n');
      return {
        title: 'WhatsApp விளம்பரப் பதிவு (Share-க்குத் தயார்)',
        text: waAd,
        waShareText: waAd
      };
    }

    // Stock clearance / Varikee focus
    if (/stock|clear|varikee|வரிகி|ஸ்டாக்|கையிருப்பு|தள்ளி/.test(q)) {
      return {
        title: `${highestStock.item} ஸ்டாக் வேகமாக விற்க 5 வழிகள்`,
        text: [
          `📦 தற்போதைய அதிக கையிருப்பு: *${highestStock.item} — ${Store.formatKG(highestStock.balanceKg)}*`,
          ``,
          `1. *மினி சாம்பிள் சேல்:* பழைய வாடிக்கையாளர்களுக்கு ₹20/100g ட்ரையல் பேக் கொடுங்கள்.`,
          `2. *அப்பார்ட்மென்ட் / ஆபீஸ் குரூப் ஆர்டர்:* ஒரு குரூப்பில் 5 பேக் ஒன்றாக எடுத்தால் ₹20 தள்ளுபடி.`,
          `3. *வார இறுதி ஸ்டேட்டஸ்:* வெள்ளி மாலை & சனி காலை WhatsApp Status-இல் சுடச்சுட போட்டோவுடன் விலை போடவும்.`,
          `4. *ரெகுலர் கடைகளுக்கு சப்ளை:* அருகிலுள்ள 3–5 டீக்கடைகளுக்கு 1 KG ஹோல்சேல் விலையில் சப்ளை செய்யுங்கள்.`,
          `5. *ரெஃபரல் சலுகை:* நண்பரை அறிமுகப்படுத்தினால் அடுத்த ஆர்டரில் ₹15 தள்ளுபடி!`
        ].join('\n'),
        waShareText: `🥨 *புதிய, மொறுமொறு ${highestStock.item}!* 🥨\nஇப்போது கிடைக்கும்: ¼ KG, ½ KG, 1 KG பேக்குகளில்!\nமொத்த ஆர்டர் / குடும்ப பேக்கிற்கு சிறப்பு தள்ளுபடி!\n💳 UPI: ${upiId}`
      };
    }

    // New customers / Marketing growth
    if (/new|customer|market|grow|sales|விற்பனை|அதிகரிக்க|வாடிக்கையாளர்|மார்க்கெட்டிங்|புதிய|strategy|உத்தி/.test(q)) {
      const topM = margins.sort((a, b) => b.margin - a.margin)[0];
      return {
        title: 'விற்பனை & புதிய வாடிக்கையாளர் வளர்ச்சி உத்தி',
        text: [
          `📈 *உங்கள் தற்போதைய நிலை:*`,
          `• மொத்த விற்பனை: ${Store.formatINR(m.totalSales)} | இன்று வசூல்: ${Store.formatINR(cs.day.collected)}`,
          `• இந்த வாரம்: ${Store.formatINR(cs.week.collected)} | இந்த மாதம்: ${Store.formatINR(cs.month.collected)}`,
          topM ? `• அதிக லாபம்: ${topM.item} (${Store.formatINR(topM.margin)}/kg)` : '',
          '',
          `🚀 *இந்த வாரம் செய்ய வேண்டிய 6 மார்க்கெட்டிங் ஐடியாக்கள்:*`,
          `1. *WhatsApp Broadcast List:* பழைய வாடிக்கையாளர்களை ஒரு பட்டியலில் சேர்த்து வெள்ளி தோறும் சலுகை மெசேஜ் அனுப்புங்கள்.`,
          `2. *சுவையான போட்டோ & ரீல்ஸ்:* பேக்கிங் செய்யும் 15-வினாடி வீடியோவை WhatsApp Status & Instagram-இல் போடுங்கள்.`,
          `3. *நண்பர் பரிந்துரை (Referral):* "உங்கள் நண்பர் ஒருவர் ஆர்டர் செய்தால் இருவருக்கும் ₹10 தள்ளுபடி!"`,
          `4. *நெருக்கமான கடை / ஆபீஸ் டையப்:* அருகிலுள்ள அலுவலகங்களுக்கு மாதாந்திர டீ + பிஸ்கட் சப்ஸ்கிரிப்ஷன் பேக்.`,
          `5. *QR ஸ்டிக்கர்:* ஒவ்வொரு ¼ KG & ½ KG பாக்கெட்டிலும் உங்கள் பெயர் + WhatsApp எண் + UPI ID ஒட்டுங்கள்.`,
          `6. *1 KG லாயல்டி கார்டு:* 5 முறை வாங்குபவர்களுக்கு 6வது முறை 100g இலவசம்!`
        ].filter(Boolean).join('\n'),
        waShareText: `☕ *Crate Ledger — உங்கள் நண்பர்களுக்கு பரிந்துரைக்கவும்!*\nசுவையான டீ, வரிகி, பிஸ்கட்!\nஉங்கள் நண்பர் ஒருவர் ஆர்டர் செய்தால் *இருவருக்கும் ₹10 தள்ளுபடி* 🎁\n💳 UPI: ${upiId}`
      };
    }

    // Default holistic Tamil business strategy plan
    return {
      title: 'உங்கள் வியாபாரத்திற்கான முழுமையான Tamil AI திட்டம்',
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
        `4. *தினசரி பழக்கம்:* மாலை 7 மணிக்கு வாடிக்கையாளர் & வசூல் அறிக்கையை WhatsApp-இல் பகிர்ந்து நாளை முடிக்கவும்.`
      ].join('\n'),
      waShareText: `☕ *புதிய டீ, வரிகி, பிஸ்கட் விற்பனை!*\n${ratesList}\n💳 UPI: ${upiId}\nஇன்றே ஆர்டர் செய்யுங்கள்!`
    };
  }

  async function askGeminiLive(promptText) {
    const key = getApiKey();
    if (!key || !navigator.onLine) return null;
    const { Store, state, m, cs, upiId } = getBusinessContext();
    const sysContext = [
      'You are a practical Tamil small-business strategy and marketing advisor for "Crate Ledger" selling Tea (101), Varikee (102), and Biscuit (103) in India (INR ₹).',
      'Always answer in clear, friendly, practical Tamil (short bullet points, ready-to-use WhatsApp marketing copy when helpful).',
      `Live data: Total Sales ₹${m.totalSales}, Collected ₹${m.collectedSales}, Pending ₹${m.pendingReceivables} (${m.pendingCount} orders), Purchase Cost ₹${m.totalPurchaseCost}, Today Collected ₹${cs.day.collected}, Week Collected ₹${cs.week.collected}, Month Collected ₹${cs.month.collected}.`,
      `Stock: ${m.items.map((it) => `${it.item} ${it.balanceKg}kg left (rev ₹${it.salesRevenue})`).join('; ')}.`,
      `Rates: ${state.rates.map((r) => `${r.item}(#${r.articleCode}): 1kg=₹${r.price1kg}, 1/2=₹${r.priceHalf}, 1/4=₹${r.priceQuarter}`).join('; ')}.`,
      `UPI ID: ${upiId}.`
    ].join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            { role: 'user', parts: [{ text: `${sysContext}\n\nQuestion: ${promptText}` }] }
          ],
          generationConfig: { temperature: 0.7, maxOutputTokens: 650 }
        })
      }
    );
    if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}`);
    const data = await res.json();
    const text =
      data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts &&
      data.candidates[0].content.parts[0]
        ? data.candidates[0].content.parts[0].text
        : '';
    if (!text) throw new Error('Empty AI response');
    return {
      title: 'Gemini Live AI பதில் (தமிழ்)',
      text: text.trim(),
      waShareText: text.trim(),
      source: 'gemini'
    };
  }

  async function ask(promptText) {
    const key = getApiKey();
    if (key && navigator.onLine) {
      try {
        return await askGeminiLive(promptText);
      } catch (err) {
        const fallback = buildOfflineTamilAnswer(promptText);
        fallback.note = `Live Gemini AI இணைப்பு கிடைக்கவில்லை (${err.message}) — ஆஃப்லைன் Tamil AI பதில் காட்டப்பட்டுள்ளது.`;
        return fallback;
      }
    }
    return buildOfflineTamilAnswer(promptText);
  }

  global.CrateAI = {
    getApiKey,
    setApiKey,
    generateLiveInsights,
    ask
  };
})(window);
