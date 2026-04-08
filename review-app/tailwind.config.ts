import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        luma: {
          bg: '#FFFFFF',
          primary: '#111111',
          secondary: '#6B7280',
          accent: '#3C0000',
        },
      },
      fontFamily: {
        title: ['Ruda', 'sans-serif'],
        ui: ['Hind Vadodara', 'sans-serif'],
        body: ['Varela', 'sans-serif'],
      },
      fontSize: {
        h1: ['32px', { fontWeight: '700' }],
        h2: ['24px', { fontWeight: '600' }],
        h3: ['18px', { fontWeight: '600' }],
        body: ['14px', { fontWeight: '400' }],
        bodyLg: ['16px', { fontWeight: '500' }],
        small: ['12px', { fontWeight: '400' }],
      },
      spacing: {
        'luma-1': '4px',
        'luma-2': '8px',
        'luma-3': '12px',
        'luma-4': '16px',
        'luma-6': '24px',
        'luma-8': '32px',
        'luma-12': '48px',
      },
      maxWidth: {
        'luma-page': '1280px',
      },
      padding: {
        'luma-page': '24px',
      },
    },
  },
  plugins: [],
} satisfies Config
