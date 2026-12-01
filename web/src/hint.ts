export const waitingHint = (n: number): string =>
  n === 0 ? '' : n === 1 ? '1 bestelling wacht op een factuur' : `${n} bestellingen wachten op een factuur`;
