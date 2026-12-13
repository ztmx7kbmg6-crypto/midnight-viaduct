import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist/server',
    emptyOutDir: false,
    minify: true,
    target: 'es2022',
    lib: {
      entry: 'src/worker/index.ts',
      formats: ['es'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
