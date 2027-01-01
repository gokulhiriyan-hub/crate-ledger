/* Compact Offline ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level M, Versions 1–8)
   Zero dependencies — works 100% offline for UPI payment QR codes. */
(function (global) {
  // GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function polyMul(p, q) {
    const out = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) {
        out[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return out;
  }

  function rsGenerator(degree) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      g = polyMul(g, new Uint8Array([1, EXP[i]]));
    }
    return g;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const factor = res[i];
      if (factor !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return res.slice(data.length);
  }

  // ISO/IEC 18004 ECC Level M specs (Versions 1–8)
  const VERSIONS = [
    null,
    { size: 21, totalData: 16, ecPerBlock: 10, groups: [[1, 16]], align: [] },
    { size: 25, totalData: 28, ecPerBlock: 16, groups: [[1, 28]], align: [6, 18] },
    { size: 29, totalData: 44, ecPerBlock: 26, groups: [[1, 44]], align: [6, 22] },
    { size: 33, totalData: 64, ecPerBlock: 18, groups: [[2, 32]], align: [6, 26] },
    { size: 37, totalData: 86, ecPerBlock: 24, groups: [[2, 43]], align: [6, 30] },
    { size: 41, totalData: 108, ecPerBlock: 16, groups: [[4, 27]], align: [6, 34] },
    { size: 45, totalData: 124, ecPerBlock: 18, groups: [[4, 31]], align: [6, 22, 38] },
    { size: 49, totalData: 154, ecPerBlock: 22, groups: [[2, 38], [2, 39]], align: [6, 24, 42] }
  ];

  // BCH format info for ECC Level M (00) + mask (0..7)
  function getFormatBits(mask) {
    const data = (0b00 << 3) | mask; // ECC M = 00
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  // BCH version info for Versions >= 7
  function getVersionBits(ver) {
    let rem = ver << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (ver << 12) | rem;
  }

  function toUtf8Bytes(str) {
    if (global.TextEncoder) return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & 0xff);
    return new Uint8Array(out);
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 8; v++) {
      // Byte mode header: 4 bits mode + 8 bits length (all V1–V8 use 8-bit count)
      const cap = VERSIONS[v].totalData - 2;
      if (byteLen <= cap) return v;
    }
    throw new Error('Text too long for QR code');
  }

  function encodeDataCodewords(bytes, spec) {
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

    const maxBits = spec.totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      codewords.push(b);
    }
    const pads = [0xec, 0x11];
    let pIdx = 0;
    while (codewords.length < spec.totalData) {
      codewords.push(pads[pIdx % 2]);
      pIdx++;
    }
    return new Uint8Array(codewords);
  }

  function interleaveBlocks(rawData, spec) {
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, dataLen] of spec.groups) {
      for (let i = 0; i < count; i++) {
        const block = rawData.slice(offset, offset + dataLen);
        offset += dataLen;
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
      }
    }
    const out = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) if (i < b.length) out.push(b[i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (const b of ecBlocks) out.push(b[i]);
    }
    return out;
  }

  function buildBaseMatrix(ver, spec) {
    const n = spec.size;
    const grid = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
    const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

    const setFunc = (r, c, val) => {
      if (r < 0 || c < 0 || r >= n || c >= n) return;
      grid[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r;
          const cc = c0 + c;
          if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onBorder = inOuter && (r === 0 || r === 6 || c === 0 || c === 6);
          const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setFunc(rr, cc, onBorder || inCenter ? 1 : 0);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (!isFunc[6][i]) setFunc(6, i, bit);
      if (!isFunc[i][6]) setFunc(i, 6, bit);
    }

    // Alignment patterns
    const coords = spec.align;
    for (let i = 0; i < coords.length; i++) {
      for (let j = 0; j < coords.length; j++) {
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === coords.length - 1) ||
          (i === coords.length - 1 && j === 0)
        ) continue;
        const r0 = coords[i];
        const c0 = coords[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunc(r0 + dr, c0 + dc, dark ? 1 : 0);
          }
        }
      }
    }

    // Dark module
    setFunc(4 * ver + 9, 8, 1);

    // Reserve format info cells
    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setFunc(8, i, 0);
      if (!isFunc[i][8]) setFunc(i, 8, 0);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, n - 1 - i, 0);
      if (i < 7) setFunc(n - 1 - i, 8, 0);
    }

    // Version info for V7+
    if (ver >= 7) {
      const vBits = getVersionBits(ver);
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >>> i) & 1;
        const r = Math.floor(i / 3);
        const c = (n - 11) + (i % 3);
        setFunc(r, c, bit);
        setFunc(c, r, bit);
      }
    }

    return { grid, isFunc };
  }

  function applyFormatInfo(grid, n, mask) {
    const bits = getFormatBits(mask);
    // Bit 14 (MSB) -> top-left around finder
    const getBit = (idx) => (bits >>> idx) & 1;
    for (let i = 0; i <= 5; i++) grid[8][i] = getBit(14 - i);
    grid[8][7] = getBit(8);
    grid[8][8] = getBit(7);
    grid[7][8] = getBit(6);
    for (let i = 0; i <= 5; i++) grid[5 - i][8] = getBit(5 - i);

    for (let i = 0; i < 7; i++) grid[n - 1 - i][8] = getBit(14 - i);
    for (let i = 0; i < 8; i++) grid[8][n - 8 + i] = getBit(7 - i);
  }

  function placeDataAndMask(baseGrid, isFunc, codewords, mask) {
    const n = baseGrid.length;
    const grid = baseGrid.map((row) => new Int8Array(row));
    const maskFn = [
      (r, c) => (r + c) % 2 === 0,
      (r) => r % 2 === 0,
      (_, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    ][mask];

    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let col = n - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < n; step++) {
        const r = upward ? n - 1 - step : step;
        for (let offset = 0; offset < 2; offset++) {
          const c = col - offset;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          if (maskFn(r, c)) bit ^= 1;
          grid[r][c] = bit;
        }
      }
      upward = !upward;
    }
    applyFormatInfo(grid, n, mask);
    return grid;
  }

  function penaltyScore(grid) {
    const n = grid.length;
    let score = 0;
    // Rule 1: Runs of 5+
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (grid[r][c] === grid[r][c - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (grid[r][c] === grid[r - 1][c]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
      }
    }
    // Rule 4: Dark ratio balance
    let dark = 0;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) dark += grid[r][c];
    const pct = (dark * 100) / (n * n);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text) {
    const bytes = toUtf8Bytes(String(text || ''));
    const ver = pickVersion(bytes.length);
    const spec = VERSIONS[ver];
    const dataCW = encodeDataCodewords(bytes, spec);
    const fullCW = interleaveBlocks(dataCW, spec);
    const { grid: baseGrid, isFunc } = buildBaseMatrix(ver, spec);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = placeDataAndMask(baseGrid, isFunc, fullCW, mask);
      const s = penaltyScore(candidate);
      if (s < bestScore) {
        bestScore = s;
        bestGrid = candidate;
      }
    }
    return bestGrid;
  }

  function renderSVG(text, sizePx = 220, margin = 4) {
    const grid = encode(text);
    const n = grid.length;
    const total = n + margin * 2;
    let path = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (grid[r][c]) {
          path += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="UPI Payment QR Code"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${path}" fill="#111827"/></svg>`;
  }

  function renderCanvasDataUrl(text, payeeName, upiId, amountText) {
    const grid = encode(text);
    const n = grid.length;
    const scale = 8;
    const quiet = 4;
    const qrPx = (n + quiet * 2) * scale;
    const padX = 36;
    const headerH = 74;
    const footerH = 84;
    const W = qrPx + padX * 2;
    const H = headerH + qrPx + footerH;

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Subtle branded frame
    ctx.strokeStyle = '#164E3D';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, W - 20, H - 20);

    ctx.fillStyle = '#164E3D';
    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(payeeName || 'Crate Ledger', W / 2, 46);

    ctx.fillStyle = '#4D5B55';
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(amountText ? `Scan & Pay ${amountText}` : 'Scan & Pay via GPay / PhonePe / Paytm', W / 2, 68);

    // QR modules
    ctx.fillStyle = '#111827';
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        if (grid[r][col]) {
          ctx.fillRect(padX + (col + quiet) * scale, headerH + (r + quiet) * scale, scale, scale);
        }
      }
    }

    ctx.fillStyle = '#18221E';
    ctx.font = 'bold 17px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(upiId, W / 2, headerH + qrPx + 34);
    ctx.fillStyle = '#76837D';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('UPI · Instant Bank Transfer', W / 2, headerH + qrPx + 58);

    return c.toDataURL('image/png');
  }

  global.CrateQR = {
    encode,
    renderSVG,
    renderCanvasDataUrl
  };
})(window);
