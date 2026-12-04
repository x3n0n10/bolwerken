export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: { borderRadius: { card: '22px' }, borderColor: { DEFAULT: 'rgb(var(--sep) / <alpha-value>)' }, colors: Object.fromEntries(['bg', 'fg', 'muted', 'card', 'sep', 'tint', 'on-tint', 'ok', 'warn', 'err', 'bol', 'woo', 'vinted', 'hero-1', 'hero-2'].map((n) => [n, `rgb(var(--${n}) / <alpha-value>)`])) } },
};
