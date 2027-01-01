/* Pre-loaded schema and sample data extracted from PRICE.xlsx (SALES, Purchase, PRICE tabs) */
(function (global) {
  const SEED_VERSION = 1;

  function createSeedData() {
    return {
      schemaVersion: SEED_VERSION,
      partners: ['Vijiyan', 'Gokul'],
      upiId: 'vijayan.157-2@okhdfcbank',
      upiName: 'Crate Ledger',
      rates: [
        { id: 'rate-tea', articleCode: '101', item: 'Tea', price1kg: 380, priceHalf: 190, priceQuarter: 95, color: '#164E3D' },
        { id: 'rate-varikee', articleCode: '102', item: 'Varikee', price1kg: 280, priceHalf: 140, priceQuarter: 70, color: '#C27803' },
        { id: 'rate-biscuit', articleCode: '103', item: 'Biscuit', price1kg: 300, priceHalf: 150, priceQuarter: 75, color: '#7C3AED' }
      ],
      sales: [
        {
          id: 'sale-1',
          date: '2026-12-30',
          customer: 'Ganesh',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.25,
          packs: 1,
          qtyKg: 0.25,
          rate: 90,
          paymentDate: '',
          paymentMode: ''
        },
        {
          id: 'sale-2',
          date: '2026-12-30',
          customer: 'Geetha',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.25,
          packs: 1,
          qtyKg: 0.25,
          rate: 90,
          paymentDate: '2026-12-30',
          paymentMode: 'Gpay'
        },
        {
          id: 'sale-3',
          date: '2026-12-30',
          customer: 'Vaishli',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.5,
          packs: 1,
          qtyKg: 0.5,
          rate: 150,
          paymentDate: '2027-01-01',
          paymentMode: 'Gpay'
        },
        {
          id: 'sale-4',
          date: '2026-12-30',
          customer: 'Usa',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.25,
          packs: 1,
          qtyKg: 0.25,
          rate: 90,
          paymentDate: '2027-01-01',
          paymentMode: 'Gpay'
        },
        {
          id: 'sale-5',
          date: '2026-12-30',
          customer: 'Gopal',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.5,
          packs: 1,
          qtyKg: 0.5,
          rate: 150,
          paymentDate: '',
          paymentMode: ''
        },
        {
          id: 'sale-6',
          date: '2026-12-30',
          customer: 'Bhuvana',
          articleCode: '102',
          item: 'Varikee',
          packSize: 0.25,
          packs: 1,
          qtyKg: 0.25,
          rate: 90,
          paymentDate: '',
          paymentMode: ''
        },
        {
          id: 'sale-7',
          date: '2026-12-31',
          customer: 'Gayathri',
          articleCode: '102',
          item: 'Varikee',
          packSize: 1,
          packs: 1,
          qtyKg: 1,
          rate: 280,
          paymentDate: '',
          paymentMode: ''
        },
        {
          id: 'sale-8',
          date: '2027-01-01',
          customer: 'Vaishli',
          articleCode: '101',
          item: 'Tea',
          packSize: 0.5,
          packs: 1,
          qtyKg: 0.5,
          rate: 200,
          paymentDate: '2027-01-01',
          paymentMode: 'Gpay'
        }
      ],
      purchases: [
        {
          id: 'pur-1',
          date: '2026-12-29',
          item: 'Tea',
          amountPaid: 1250,
          qtyKg: 5,
          paymentMode: 'Gpay',
          transportCharges: 250,
          partnerA: 510, // Vijiyan
          partnerB: 990  // Gokul
        },
        {
          id: 'pur-2',
          date: '2026-12-29',
          item: 'Varikee',
          amountPaid: 1040,
          qtyKg: 4,
          paymentMode: 'Gpay',
          transportCharges: 0,
          partnerA: 260, // Vijiyan
          partnerB: 780  // Gokul
        },
        {
          id: 'pur-3',
          date: '2027-01-01',
          item: 'Varikee',
          amountPaid: 4000,
          qtyKg: 20,
          paymentMode: 'Gpay',
          transportCharges: null, // Blank in workbook -> flagged for reconciliation
          partnerA: null,
          partnerB: null
        }
      ],
      updatedAt: '2027-01-01T14:21:29.000Z'
    };
  }

  global.CrateSeed = {
    SEED_VERSION,
    createSeedData
  };
})(window);
