// Label and badge classes for an invoice's bol upload status (aggregate or per shipment).
const MAP: Record<string, [string, string]> = {
  none: ['Niet geüpload', 'bg-slate-100 text-slate-700'],
  processing: ['Bezig', 'bg-amber-100 text-amber-800'],
  success: ['Geüpload', 'bg-green-100 text-green-800'],
  partial: ['Deels', 'bg-amber-100 text-amber-800'],
  failed: ['Mislukt', 'bg-red-100 text-red-800'],
};
export const uploadStatus = (s: string): [label: string, cls: string] => MAP[s] ?? [s, MAP.none[1]];
