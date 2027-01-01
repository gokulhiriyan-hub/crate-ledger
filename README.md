# Crate Ledger (PWA)

A mobile-first, offline-ready Progressive Web App for tracking **sales, stock purchases, rate cards, and partner splits (Vijiyan & Gokul)**, pre-loaded with the schema and sample data from your `PRICE.xlsx` workbook (`SALES`, `Purchase`, and `PRICE` tabs).

Zero build step or Node.js required — pure HTML, CSS, and vanilla JavaScript.

## Login Gate

Crate Ledger opens with a partner lock screen verified via salted SHA-256 hashing. Tap the **Lock** icon in the top header or **Settings → App Lock & Login** to lock/sign out or change the User ID/password.

> **Security note:** Because this is a static offline-first PWA, the login screen acts as a client-side device privacy lock (not server-side authentication). For strict internet-facing access control, pair with Supabase Auth or host-level password protection.

## Share as an Android App (Two Easy Ways)

### Option A — Instant Android Install (Recommended, 1 minute, Free)
1. Upload this folder (or `Crate-Ledger-Upload.zip`) to **https://app.netlify.com/drop** (or GitHub Pages / Cloudflare Pages) to get a free **HTTPS** link.
2. Share that HTTPS link with Vijiyan and Gokul on WhatsApp.
3. Open it in **Google Chrome on Android → ⋮ Menu → Install app** (or tap **Install**).
   Crate Ledger installs full-screen in the app drawer with its icon and works offline.

### Option B — Real Downloadable `.APK` File (No Coding)
1. After uploading to HTTPS in Option A, open **https://www.pwabuilder.com**.
2. Paste your HTTPS link and click **Start**.
3. Click **Package for Stores → Android** to download a ready-to-install signed **`.apk` / `.aab`** package (real `192x192`, `512x512`, and maskable PNG icons are already configured in `manifest.json`).

## Running Locally

From this folder, start a lightweight static server with Python:

```powershell
python -m http.server 8080
```

Then open `http://localhost:8080` in your browser (or your PC's local IP from your phone on the same Wi-Fi).

> For full Service Worker offline caching & **Install App** support on phones, host this folder on any free HTTPS static host (**GitHub Pages**, **Netlify**, or **Cloudflare Pages**).

## Features Included

1. **Dashboard Tab**:
   - KPI cards: Total Sales, Pending Receivables, Total Purchase Cost, Net Cashflow (`Sales − Purchases`).
   - **Partner Share Reconciliation** comparing Vijiyan & Gokul recorded shares against landed purchase totals, highlighting unassigned variance with one-tap review.
   - Item-wise stock summary (Purchased KG, Sold KG, Balance KG, Sales Revenue) for **Varikee**, **Tea**, and **Biscuit**, plus a live **Purchased vs. Sold (KG)** bar chart.
2. **Sales Tab**:
   - Date, Customer Name (with autocomplete), Sold Item, Pack Size (`1/4 KG`, `1/2 KG`, `1 KG`, or custom), Packs, Rate (₹), Payment Date, Payment Mode (`Gpay`, `Cash`, `UPI`), Amount (₹), and auto Status (`Paid` / `Pending`).
   - Auto-suggests Rate from the PRICE tab with manual override detection and one-tap reset to rate card price.
   - One-tap **Mark Paid** button for pending sales (with Undo toast).
   - **WhatsApp Daily Summary** generator (Copy or open directly in WhatsApp).
3. **Purchases Tab**:
   - Date, Item, Amount Paid (₹), QTY (KG), Payment Mode, Transport Charges (₹), Cost / KG, Total Cost, and Vijiyan / Gokul partner splits.
   - Flags incomplete entries (blank transport charges, missing splits, or split mismatch) with an `Incomplete` filter chip and badge counter.
   - Quick split helpers (`50/50`, `All Vijiyan`, `All Gokul`, `Fill Balance`).
4. **Rates Tab (PRICE)**:
   - Editable `1 KG`, `1/2 KG`, and `1/4 KG` prices for Varikee, Biscuit, Tea (and any new items).
   - One-tap **Auto ½ & ¼** helper matching your Excel formulas (`=+B2/2`, `=+C2/2`).
   - Shows latest purchase Cost / KG and estimated margin per KG.
5. **Offline Storage, Backup & Live Sync**:
   - Saves automatically to `localStorage` and caches app shell via `sw.js`.
   - JSON backup Export/Import and Excel-compatible CSV Export/Import (supports `1/4`, `1/2`, `BISCUT`, and `Custome Name` Excel headers).
   - Optional **Google Sheets** (`apps-script/Code.gs`) or **Supabase** (`supabase-schema.sql`) live sync adapter.
6. **Install Instructions**:
   - Tap the **Download/Install** icon in the top-right header for Android Chrome and iPhone Safari instructions.
