/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    screens: {
      sm: '640px',
      md: '768px',
      lg: '1100px',
      xl: '1280px',
    },
    extend: {
      colors: {
        brand: {
          50: '#FFF7ED',
          100: '#FFEDD5',
          200: '#FED7AA',
          500: '#F97316',
          600: '#EA580C',
          700: '#C2410C',
          800: '#9A3412',
        },
        canvas: '#FBF7F2',
        surface: '#FFFFFF',
        border: '#EDE6DE',
        ink: '#1F1A17',
        muted: '#6B625B',
        placeholder: '#766C64',
        success: {
          DEFAULT: '#0E9F6E',
          fill: '#047857',
          hover: '#065F46',
        },
        veg: '#16A34A',
        danger: {
          DEFAULT: '#DC2626',
          text: '#B91C1C',
        },
        warning: {
          DEFAULT: '#B45309',
          bg: '#FEF3C7',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans Variable"', '"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        xs: ['0.75rem', { lineHeight: '1.4' }],      // 12px
        sm: ['0.875rem', { lineHeight: '1.5' }],     // 14px
        base: ['1rem', { lineHeight: '1.6' }],       // 16px
        lg: ['1.125rem', { lineHeight: '1.4' }],     // 18px
        xl: ['1.375rem', { lineHeight: '1.3' }],     // 22px
        '2xl': ['1.75rem', { lineHeight: '1.25' }],  // 28px
        '3xl': ['2.25rem', { lineHeight: '1.15' }],  // 36px
      },
      borderRadius: {
        input: '12px',
        card: '16px',
        sheet: '24px',
        pill: '9999px',
      },
      boxShadow: {
        sm: '0 1px 2px rgba(31, 26, 23, 0.06)',
        md: '0 8px 24px -8px rgba(31, 26, 23, 0.12)',
        lg: '0 20px 48px -12px rgba(31, 26, 23, 0.18)',
      },
      maxWidth: {
        chat: '720px',
      },
      width: {
        cart: '380px',
        sidebar: '280px',
      },
    },
  },
  plugins: [],
};
