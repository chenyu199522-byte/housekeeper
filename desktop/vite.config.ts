/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import path from 'path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import cards from './assets/cards/catalog.json';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const fonts = ['inter-latin.woff2','outfit-latin.woff2','press-start-2p-latin.ttf'];
export default defineConfig({
      base: './',
      server: {
        port: 3000,
        host: 'localhost',
        strictPort: true,
        watch: { ignored: ['**/data/**', '**/app/**', '**/backups/**', '**/.qa-data/**', '**/.qa-output/**', '**/release-*/**'] },
      },
      plugins: [react({jsxImportSource:'@/services/langlib'}), {
        name: 'housekeeper-card-faces',
        generateBundle() {
          for (const {file, sha256} of Object.values(cards)) {
            if(!/^[a-z0-9-]+\.(jpg|webp|png)$/.test(file))throw Error('Invalid card filename');
            const fileName='assets/cards/'+file;
            const source=readFileSync(path.resolve(__dirname,fileName));
            if(createHash('sha256').update(source).digest('hex')!==sha256)throw Error('Unexpected card image: '+file);
            this.emitFile({type:'asset',fileName,source});
          }
        },
      }, {
        name:'housekeeper-fonts',
        generateBundle() {
          for (const name of fonts) this.emitFile({type:'asset',fileName:'fonts/'+name,source:readFileSync(path.resolve(__dirname,'public/fonts',name))});
        }
      }],
      resolve: {
        alias: {
          ...(process.env.VITE_HOUSEKEEPER_PUBLIC==='1'
            ? {'./demoRewardFaces':path.resolve(__dirname,'components/publicDemoFaces.ts')} : {}),
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        // Only the verified fonts above are published from public/.
        copyPublicDir:false,
        chunkSizeWarningLimit: 1000, // Aumenta leggermente il limite di warning (opzionale, ma utile)
        rollupOptions: {
          output: {
            banner: '/*! Housekeeper by YU. Modified from KatanOS by Kevin Ricchiuto (Apache-2.0). YU contributions: see LICENSE. Upstream: see LICENSE-KatanOS and NOTICE-KatanOS. */',
            manualChunks: (id) => {
              if (id.includes('node_modules')) {
                // Separa le librerie principali di React
                if (id.includes('react') || id.includes('react-dom') || id.includes('react-router-dom')) {
                  return 'vendor-react';
                }
                // Separa la libreria dei grafici (spesso pesante)
                if (id.includes('chart.js')) {
                  return 'vendor-charts';
                }
                // Separa le icone
                if (id.includes('lucide-react')) {
                  return 'vendor-icons';
                }
                // Tutto il resto va in un chunk generico "vendor"
                return 'vendor';
              }
            }
          }
        }
      }
});
