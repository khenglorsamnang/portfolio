/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: { ink: '#020A09', burgundy: '#061512', wine: '#063B2D', rose: '#00DFA5', cream: '#8CFFE0', soft: '#F5FFF9', gold: '#00FFB2' },
      fontFamily: {
        display: ['"Space Grotesk"', '"Noto Sans Khmer"', 'sans-serif'],
        serif: ['Sora', '"Noto Sans Khmer"', 'sans-serif'],
        sans: ['Inter', '"Noto Sans Khmer"', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
