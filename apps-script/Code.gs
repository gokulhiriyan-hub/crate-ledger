// Crate Ledger — Google Sheets Live Sync Web App (Apps Script)
// Setup:
// 1. Create a new Google Sheet.
// 2. Extensions -> Apps Script -> paste this file -> Save.
// 3. Deploy -> New deployment -> Web app:
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Copy the Web App URL into Crate Ledger -> Settings -> Live Sync -> Google Sheets.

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

    const partners = payload.partners || ['Vijiyan', 'Gokul'];
    writeTab(
      'SALES_LIVE',
      ['Date', 'Customer Name', 'Sold Item', 'Pack KG', 'Packs', 'QTY KG', 'Rate', 'Payment Date', 'Payment Mode'],
      (payload.sales || []).map((s) => [
        s.date, s.customer, s.item, s.packSize, s.packs, s.qtyKg, s.rate, s.paymentDate, s.paymentMode
      ])
    );
    writeTab(
      'PURCHASE_LIVE',
      ['Date', 'Item', 'Amount Paid', 'QTY KG', 'Mode', 'Transport', 'Expenses', 'Other Charges', partners[0], partners[1], 'Remarks'],
      (payload.purchases || []).map((p) => [
        p.date, p.item, p.amountPaid, p.qtyKg, p.paymentMode,
        p.transportCharges == null ? '' : p.transportCharges,
        p.expenses == null ? 0 : p.expenses,
        p.otherCharges == null ? 0 : p.otherCharges,
        p.partnerA == null ? '' : p.partnerA,
        p.partnerB == null ? '' : p.partnerB,
        p.remarks || ''
      ])
    );
    writeTab(
      'PRICE_LIVE',
      ['Item', '1KG', '1/2 KG', '1/4 KG'],
      (payload.rates || []).map((r) => [r.item, r.price1kg, r.priceHalf, r.priceQuarter])
    );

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
}
