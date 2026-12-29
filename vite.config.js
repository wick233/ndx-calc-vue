import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const publicFiles = ['manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'ndx-data.js', 'spx-data.js', 'qqq-data.js', 'fx-data.js'];
const readPublic = name => readFileSync(new URL(`./public/${name}`, import.meta.url));

function offlineShell() {
  return {
    name: 'qd-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle: { order: 'post', handler(_options, bundle) {
      const template = readPublic('sw.js').toString();
      const files = [...publicFiles, ...Object.keys(bundle).filter(name => name === 'index.html' || name.startsWith('assets/') && !name.endsWith('.map'))].sort();
      if (!files.includes('index.html')) this.error('Missing offline shell: index.html');
      const hash = createHash('sha256').update(template);
      for (const file of files) {
        const output = bundle[file];
        hash.update(file).update('\0').update(!output ? readPublic(file) : output.type === 'chunk' ? output.code : output.source);
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: template
        .replace('__QD_REVISION__', JSON.stringify(hash.digest('hex')))
        .replace('__QD_FILES__', JSON.stringify(files)) });
    } },
  };
}

export default defineConfig({ plugins: [vue(), offlineShell()] });
