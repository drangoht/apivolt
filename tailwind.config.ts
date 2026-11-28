import type { Config } from 'tailwindcss'

export default {
  content: ['./src/client/index.html', './src/client/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
} satisfies Config
