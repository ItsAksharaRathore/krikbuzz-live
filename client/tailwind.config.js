/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        pitch: {
          950: '#000000',
          900: '#0A0A0A',
          850: '#111111',
          800: '#18181B',
          700: '#27272A',
        },
        turf: {
          400: '#34D399',
          500: '#10B981',
          600: '#059669',
        },
        gold: {
          400: '#FBBF24',
          500: '#F59E0B',
        },
      },
      keyframes: {
        'ball-pop': {
          '0%': { transform: 'scale(0.65)', opacity: '0' },
          '70%': { transform: 'scale(1.08)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        'slide-in': {
          '0%': { transform: 'translateY(-10px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        'flash-banner': {
          '0%': { transform: 'translateY(-16px) scale(0.95)', opacity: '0' },
          '15%': { transform: 'translateY(0) scale(1)', opacity: '1' },
          '80%': { transform: 'translateY(0) scale(1)', opacity: '1' },
          '100%': { transform: 'translateY(-8px) scale(0.98)', opacity: '0' },
        },
      },
      animation: {
        'ball-pop': 'ball-pop 0.35s cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'slide-in': 'slide-in 0.28s ease-out forwards',
        'flash-banner': 'flash-banner 2.4s cubic-bezier(0.22, 1, 0.36, 1) forwards',
      },
    },
  },
  plugins: [],
};
