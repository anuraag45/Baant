import type { Config } from 'tailwindcss';

/** Colors come from CSS variables in globals.css so light, dark and the theme override share one source. */
const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: token('canvas'),
        surface: token('surface'),
        sunken: token('sunken'),
        ink: token('ink'),
        muted: token('muted'),
        line: token('line'),
        accent: token('accent'),
        'on-accent': token('on-accent'),
        'accent-ink': token('accent-ink'),
        get: token('get'),
        'get-soft': token('get-soft'),
        owe: token('owe'),
        'owe-soft': token('owe-soft'),
      },
      fontFamily: {
        sans: [
          'ui-rounded',
          '"SF Pro Rounded"',
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          '"Noto Sans"',
          'sans-serif',
        ],
        display: ['"Iowan Old Style"', '"Palatino Linotype"', 'Palatino', 'Georgia', 'serif'],
      },
      borderRadius: { card: '1.25rem', sheet: '1.75rem' },
      boxShadow: {
        card: '0 1px 0 rgb(var(--line) / 0.6), 0 8px 24px -12px rgb(var(--shadow) / 0.25)',
        fab: '0 10px 24px -8px rgb(var(--shadow) / 0.55)',
      },
      keyframes: {
        'sheet-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
        pulse2: { '0%,100%': { opacity: '1' }, '50%': { opacity: '0.55' } },
      },
      animation: {
        'sheet-up': 'sheet-up 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        fade: 'fade 160ms ease-out',
        pulse2: 'pulse2 1.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};

export default config;
