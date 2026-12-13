import { defineConfig } from 'vite';
export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/midnight-viaduct/' : '/',
  build: {
    outDir: 'dist/web',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{name:'three-vendor',test:/node_modules[\\/]three[\\/]/,priority:10}],
        },
      },
    },
  },
});
