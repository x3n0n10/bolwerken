import type { PlatformId, Snapshot } from './orders.ts';

// Invented data for the settings preview; never real orders.
export const sampleSnapshot = (platform: PlatformId): Snapshot => ({
  id: 'sample', createdAt: 0, orderId: '1000000001', platform, rankedAt: '2026-11-01T10:00:00+01:00', orderDate: '2026-11-01T10:00:00+01:00',
  customer: { company: 'Voorbeeld BV', vatNumber: 'NL000000000B01', name: 'Jan Jansen', street: 'Voorbeeldstraat 1', postalCode: '1234AB', city: 'Voorbeeldstad', countryCode: 'NL' },
  paymentMethod: platform === 'woo' ? 'iDEAL' : undefined,
  items: [
    { orderItemId: 'S1', code: '8710000000011', title: 'Voorbeeldproduct met een vrij lange naam', unitPrice: 2495, totalPrice: 4990, quantity: 2, quantityShipped: 2, quantityCancelled: 0, shipDate: '2026-11-03' },
    { orderItemId: 'S2', code: '8710000000028', title: 'Tweede voorbeeldproduct', unitPrice: 1299, totalPrice: 1299, quantity: 1, quantityShipped: 1, quantityCancelled: 0, shipDate: '2026-11-03' },
    { orderItemId: 'S3', code: '8710000000035', title: 'Derde voorbeeldproduct', unitPrice: 899, totalPrice: 899, quantity: 1, quantityShipped: 1, quantityCancelled: 0, shipDate: '2026-11-04' },
  ],
  charges: [], shipmentIds: ['SH1'], thumbnails: {},
});
