import { execFileSync } from 'node:child_process';
import { cp, mkdir, copyFile } from 'node:fs/promises';

execFileSync('./node_modules/.bin/vite',['build','--config','vite.worker.config.ts'],{stdio:'inherit'});
await cp('dist/web','dist/client',{recursive:true,force:true});
await mkdir('dist/.openai',{recursive:true});
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
console.log('Sites package ready: dist/server/index.js, dist/client/, dist/.openai/hosting.json');
