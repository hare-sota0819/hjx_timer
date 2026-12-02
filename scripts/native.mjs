import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
if (process.platform !== 'darwin') {
  console.log('Apple bridge builds on macOS only; skipping.');
  process.exit(0);
}
mkdirSync('native/build', { recursive: true });
mkdirSync('.cache/clang', { recursive: true });
// Objective-C uses the same EventKit API without depending on matching Swift SDK modules.
// One universal binary serves both the Apple Silicon and the Intel app.
const result = spawnSync(
  'xcrun',
  [
    'clang',
    '-arch',
    'arm64',
    '-arch',
    'x86_64',
    '-fobjc-arc',
    '-fblocks',
    '-fno-modules',
    '-mmacosx-version-min=14.0',
    '-framework',
    'EventKit',
    '-framework',
    'Foundation',
    '-Wl,-sectcreate,__TEXT,__info_plist,' + path.resolve('native/Info.plist'),
    'native/Bridge.m',
    '-o',
    'native/build/FocusdeskBridge',
  ],
  { stdio: 'inherit' },
);
process.exit(result.status ?? 1);
