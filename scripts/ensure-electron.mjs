import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
// Downloads the official Electron runtime, verifies its SHA-256 and installs it
// for this machine. `--target=win32-x64` only fetches and verifies another
// platform's ZIP so `npm run package:win` can cross-build from macOS or Linux.
const root = path.resolve('node_modules/electron');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const executables = {
  darwin: 'Electron.app/Contents/MacOS/Electron',
  win32: 'electron.exe',
  linux: 'electron',
};
const host = `${process.platform}-${process.arch}`;
const target = process.argv.find((argument) => argument.startsWith('--target='))?.slice(9) || host;
const executable = executables[target.split('-')[0]];
if (!executable) {
  console.error(`Electron has no runtime for ${target}.`);
  process.exit(1);
}
const file = `electron-v${pkg.version}-${target}.zip`;
const cache = path.resolve('.cache/electron');
fs.mkdirSync(cache, { recursive: true });
const zip = path.join(cache, file);
// A cross-build target is only packaged, never run from node_modules.
const installed = target !== host || fs.existsSync(path.join(root, 'dist', executable));
if (installed && fs.existsSync(zip)) process.exit(0);
if (!fs.existsSync(zip)) {
  console.log(`Downloading the official Electron runtime (${target})…`);
  // curl ships with macOS and with Windows 10 1803 or later.
  const result = spawnSync(
    'curl',
    [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--connect-timeout',
      '20',
      '--max-time',
      '600',
      '--continue-at',
      '-',
      '--output',
      zip + '.partial',
      `https://github.com/electron/electron/releases/download/v${pkg.version}/${file}`,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
  fs.renameSync(zip + '.partial', zip);
}
const checksums = JSON.parse(fs.readFileSync(path.join(root, 'checksums.json'), 'utf8'));
const digest = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
if (checksums[file] !== digest) throw new Error('Electron archive checksum verification failed.');
if (!installed) {
  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  // ditto keeps the macOS bundle's symlinks. Windows uses its bundled bsdtar by
  // full path, because a GNU tar earlier on PATH (Git Bash) cannot read ZIP files.
  const [command, args] =
    process.platform === 'darwin'
      ? ['ditto', ['-x', '-k', zip, dist]]
      : process.platform === 'win32'
        ? [
            path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'),
            ['-xf', zip, '-C', dist],
          ]
        : ['unzip', ['-q', '-o', zip, '-d', dist]];
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
  fs.writeFileSync(path.join(root, 'path.txt'), executable);
}
console.log('Electron runtime verified.');
