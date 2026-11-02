import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=path.resolve('node_modules/electron');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if(process.platform!=='darwin'){console.log('This draft targets macOS.');process.exit(0);}
const executable='Electron.app/Contents/MacOS/Electron';
const file=`electron-v${pkg.version}-darwin-${process.arch}.zip`;
const cache=path.resolve('.cache/electron');fs.mkdirSync(cache,{recursive:true});
const zip=path.join(cache,file);
const installed=fs.existsSync(path.join(root,'dist',executable));
if(installed&&fs.existsSync(zip))process.exit(0);
if(!fs.existsSync(zip)){
  console.log('Downloading the official Electron runtime…');
  const result=spawnSync('curl',['--fail','--location','--silent','--show-error','--connect-timeout','20','--max-time','600','--continue-at','-','--output',zip+'.partial',`https://github.com/electron/electron/releases/download/v${pkg.version}/${file}`],{stdio:'inherit'});
  if(result.status!==0)process.exit(result.status??1);fs.renameSync(zip+'.partial',zip);
}
const checksums=JSON.parse(fs.readFileSync(path.join(root,'checksums.json'),'utf8'));
const digest=createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
if(checksums[file]!==digest)throw new Error('Electron archive checksum verification failed.');
if(!installed){const dist=path.join(root,'dist');fs.mkdirSync(dist,{recursive:true});const result=spawnSync('ditto',['-x','-k',zip,dist],{stdio:'inherit'});if(result.status!==0)process.exit(result.status??1);fs.writeFileSync(path.join(root,'path.txt'),executable);}
console.log('Electron runtime verified.');
