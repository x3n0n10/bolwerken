// Label and badge classes for an invoice's bol upload status (aggregate or per shipment).
const MAP: Record<string, [string, string]> = {
  none: ['Niet geüpload', 'bg-muted/15 text-muted'],
  processing: ['Bezig', 'bg-warn/15 text-warn'],
  success: ['Geüpload', 'bg-ok/15 text-ok'],
  partial: ['Deels', 'bg-warn/15 text-warn'],
  failed: ['Mislukt', 'bg-err/15 text-err'],
};
export const uploadStatus = (s: string): [label: string, cls: string] => MAP[s] ?? [s, MAP.none[1]];
