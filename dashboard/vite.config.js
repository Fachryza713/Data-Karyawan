import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Satu entry (index.html). Portal karyawan (/app) dan HR (/hr) dipisah lewat react-router-dom.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    // Development: /api diteruskan ke backend NestJS. Browser hanya melihat origin
    // Vite (localhost:5173), jadi cookie refresh (httpOnly, path /api/v1/auth)
    // tidak terkena aturan lintas origin/SameSite.
    server: {
      proxy: {
        '/api': {
          target: env.VITE_API_PROXY_TARGET || 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          // Pustaka pihak ketiga dipisah dari kode aplikasi agar bisa di-cache browser antar-rilis.
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            supabase: ['@supabase/supabase-js'],
            query: ['@tanstack/react-query'],
          },
        },
      },
    },
  };
});
