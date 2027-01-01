/* Client-side Login Lock Screen for Crate Ledger (Salted SHA-256)
   Default credentials configured for User ID "VG".
   Note: For public internet hosting requiring server-enforced security,
   pair with Supabase Auth or host-level authentication. */
(function (global) {
  const SESSION_KEY = 'crate_ledger_auth_session_v1';
  const CUSTOM_CRED_KEY = 'crate_ledger_auth_cred_v1';
  const SALT = 'crate-ledger-v1';
  // Salted SHA-256 digest of default partner credentials
  const DEFAULT_HASH = 'a58d18e609a1f8224eaed2f2a657ddd618ae9bbb834bd2ada08b1f401b933ed5';

  /* Compact pure-JS SHA-256 fallback (for non-HTTPS LAN previews without crypto.subtle) */
  function sha256Fallback(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    const maxWord = Math.pow(2, 32);
    const result = [];
    const words = [];
    const utf8 = unescape(encodeURIComponent(ascii));
    const bitLength = utf8.length * 8;
    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    const msg = utf8 + '\x80';
    let padded = msg;
    while ((padded.length % 64) - 56) padded += '\x00';
    for (let i = 0; i < padded.length; i++) {
      const j = padded.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (bitLength / maxWord) | 0;
    words[words.length] = bitLength;
    for (let j = 0; j < words.length;) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result.push((b < 16 ? '0' : '') + b.toString(16));
      }
    }
    return result.join('');
  }

  async function hashCredentials(userId, password) {
    const payload = `${SALT}::${String(userId || '').trim().toUpperCase()}::${String(password || '')}`;
    if (global.crypto && global.crypto.subtle && global.TextEncoder) {
      const buf = new TextEncoder().encode(payload);
      const digest = await global.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return sha256Fallback(payload);
  }

  function getActiveHash() {
    try {
      const raw = localStorage.getItem(CUSTOM_CRED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.hash) return parsed.hash;
      }
    } catch (e) {}
    return DEFAULT_HASH;
  }

  function isAuthenticated() {
    try {
      return (
        sessionStorage.getItem(SESSION_KEY) === '1' ||
        localStorage.getItem(SESSION_KEY) === '1'
      );
    } catch (e) {
      return false;
    }
  }

  function getCurrentUser() {
    try {
      return (
        sessionStorage.getItem(`${SESSION_KEY}_user`) ||
        localStorage.getItem(`${SESSION_KEY}_user`) ||
        'VG'
      );
    } catch (e) {
      return 'VG';
    }
  }

  function setSession(userId, remember) {
    const cleanUser = String(userId || '').trim().toUpperCase() || 'VG';
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
      sessionStorage.setItem(`${SESSION_KEY}_user`, cleanUser);
      if (remember) {
        localStorage.setItem(SESSION_KEY, '1');
        localStorage.setItem(`${SESSION_KEY}_user`, cleanUser);
      } else {
        localStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(`${SESSION_KEY}_user`);
      }
    } catch (e) {}
  }

  function logout() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(`${SESSION_KEY}_user`);
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(`${SESSION_KEY}_user`);
    } catch (e) {}
  }

  async function verify(userId, password) {
    const candidate = await hashCredentials(userId, password);
    return candidate === getActiveHash();
  }

  async function updateCredentials(currentUser, currentPass, newUser, newPass) {
    const ok = await verify(currentUser, currentPass);
    if (!ok) return { ok: false, error: 'Current User ID or Password is incorrect.' };
    const cleanUser = String(newUser || '').trim().toUpperCase();
    if (!cleanUser) return { ok: false, error: 'New User ID cannot be empty.' };
    if (String(newPass || '').length < 4) return { ok: false, error: 'Password must be at least 4 characters.' };
    const newHash = await hashCredentials(cleanUser, newPass);
    localStorage.setItem(CUSTOM_CRED_KEY, JSON.stringify({ hash: newHash, updatedAt: new Date().toISOString() }));
    const remembered = localStorage.getItem(SESSION_KEY) === '1';
    setSession(cleanUser, remembered);
    return { ok: true };
  }

  function resetToDefaultCredentials() {
    localStorage.removeItem(CUSTOM_CRED_KEY);
  }

  global.CrateAuth = {
    isAuthenticated,
    getCurrentUser,
    verify,
    setSession,
    logout,
    updateCredentials,
    resetToDefaultCredentials
  };
})(window);
