import { access, copyFile, readFile } from 'node:fs/promises';

const marker = new URL('../.site-maintenance', import.meta.url);
const maintenancePage = new URL('../maintenance.html', import.meta.url);
const publishedIndex = new URL('../dist/web/index.html', import.meta.url);

try {
  await access(marker);
} catch {
  console.log('Pages maintenance mode is off.');
  process.exit(0);
}

const message = (await readFile(marker, 'utf8')).trim();
if (!message) throw new Error('.site-maintenance must contain the reason for maintenance.');
await copyFile(maintenancePage, publishedIndex);
console.log('Pages maintenance mode is on; the game entry point has been replaced.');
