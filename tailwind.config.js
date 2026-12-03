/** @type {import('tailwindcss').Config} */
export default {
  // 测试文件里会出现 'animate-pulse'、'panel' 这类断言字符串，若不排除，
  // Tailwind 会把它们当成「用到的类名」打进生产 CSS，导致产物莫名变大
  content: ['./index.html', './src/**/*.{js,jsx}', '!./src/**/*.test.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        brand: {
          300: '#7dd3fc',
          400: '#38bdf8',
          500: '#0ea5e9',
          600: '#0284c7',
        },
        // 涨红跌绿（国内习惯）。两个色值同时用于文字与图表，保证全站口径一致
        up: '#f43f5e',
        down: '#22c55e',
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(56,189,248,0.22), 0 18px 40px -20px rgba(14,165,233,0.55)',
        panel: '0 12px 32px -18px rgba(2,6,23,0.9)',
      },
      keyframes: {
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        breathe: {
          '0%,100%': { opacity: '0.45' },
          '50%': { opacity: '0.95' },
        },
      },
      animation: {
        'fade-up': 'fadeUp 0.45s ease both',
        breathe: 'breathe 6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
