import { packager } from '@electron/packager';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

// The target defaults to this machine: `darwin-arm64` on a Mac, `win32-<arch>` on
// Windows. `--target=win32-x64` cross-builds the Windows app from macOS or Linux.
const target =
  process.argv.find((argument) => argument.startsWith('--target='))?.slice(9) ||
  (process.platform === 'darwin' ? 'darwin-arm64' : `${process.platform}-${process.arch}`);
const [platform, arch] = target.split('-');
if (target !== 'darwin-arm64' && platform !== 'win32')
  throw new Error(`Packaging supports darwin-arm64 and win32-x64/arm64, not ${target}.`);
if (platform === 'darwin' && process.platform !== 'darwin')
  throw new Error('The macOS app must be built and signed on a Mac.');

// Stage only runtime files. Personal data, source history, tests and local
// configuration must never be picked up by the desktop packager.
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-package-'));
const metadata = JSON.parse(fs.readFileSync('package.json', 'utf8'));
fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify(
    {
      name: metadata.name,
      productName: metadata.productName,
      version: metadata.version,
      description: metadata.description,
      main: metadata.main,
      type: metadata.type,
    },
    null,
    2,
  ),
);
fs.cpSync('dist', path.join(stage, 'dist'), { recursive: true });
fs.mkdirSync(path.join(stage, 'electron'));
for (const file of fs.readdirSync('electron').filter((file) => file.endsWith('.cjs')))
  fs.copyFileSync(path.join('electron', file), path.join(stage, 'electron', file));
if (platform === 'win32') {
  // Windows has no EventKit bridge. It ships the tray and window icon instead.
  fs.mkdirSync(path.join(stage, 'assets'));
  fs.copyFileSync('assets/archive.ico', path.join(stage, 'assets/archive.ico'));
  const result = await packager({
    electronZipDir: path.resolve('.cache/electron'),
    dir: stage,
    out: path.resolve('release'),
    overwrite: true,
    prune: false,
    electronVersion: JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8'))
      .version,
    name: 'archive',
    icon: path.resolve('assets/archive.ico'),
    platform,
    arch,
    appVersion: metadata.version,
    win32metadata: { CompanyName: 'archive', FileDescription: 'archive', ProductName: 'archive' },
    asar: false,
  });
  const folder = path.basename(result[0]),
    runtime = path.join(result[0], 'resources', 'app');
  if (
    !fs.existsSync(path.join(result[0], 'archive.exe')) ||
    fs.readdirSync(runtime).sort().join() !== 'assets,dist,electron,package.json'
  )
    throw new Error(`Unexpected contents in ${result[0]}`);
  const archive = path.resolve(`release/archive-v${metadata.version}-win-${arch}.zip`);
  fs.rmSync(archive, { force: true });
  // Windows bundles bsdtar, which writes ZIP archives; macOS and Linux have zip.
  if (process.platform === 'win32')
    execFileSync(
      path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'),
      ['-a', '-c', '-f', archive, '-C', path.resolve('release'), folder],
      { stdio: 'inherit' },
    );
  else
    execFileSync('zip', ['-q', '-r', archive, folder], {
      cwd: path.resolve('release'),
      stdio: 'inherit',
    });
  // The build is unsigned: Windows SmartScreen asks for confirmation on first launch.
  console.log(`App: ${path.join(result[0], 'archive.exe')}\nTransfer ZIP: ${archive}`);
  process.exit(0);
}

// macOS: bundle the EventKit bridge, then sign and verify the app.
fs.mkdirSync(path.join(stage, 'native/build'), { recursive: true });
fs.copyFileSync('native/build/FocusdeskBridge', path.join(stage, 'native/build/FocusdeskBridge'));
fs.chmodSync(path.join(stage, 'native/build/FocusdeskBridge'), 0o755);

const result = await packager({
  electronZipDir: path.resolve('.cache/electron'),
  dir: stage,
  out: path.resolve('release'),
  overwrite: true,
  prune: false,
  electronVersion: JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8'))
    .version,
  name: 'archive',
  icon: path.resolve('assets/Focusdesk.icns'),
  appBundleId: 'dev.archive.desktop',
  platform: 'darwin',
  arch: 'arm64',
  appVersion: metadata.version,
  extendInfo: {
    LSMinimumSystemVersion: '14.0',
    NSRemindersFullAccessUsageDescription: '선택한 미리알림 목록과 업무를 양방향으로 동기화합니다.',
    NSCalendarsFullAccessUsageDescription: '캘린더 일정을 보여주고 업무 시간을 예약합니다.',
    NSRemindersUsageDescription: '업무와 미리알림을 연결합니다.',
    NSCalendarsUsageDescription: '업무 시간을 캘린더에 연결합니다.',
  },
  // Rebranding invalidates Electron's original bundle seal. Sign nested code
  // inside-out, then seal the final app before it is archived for another Mac.
  // Ad-hoc signing verifies integrity; it is not Developer ID notarization.
  osxSign: {
    identity: '-',
    identityValidation: false,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    optionsForFile: (filePath) => ({
      hardenedRuntime: true,
      timestamp: 'none',
      entitlements: [
        'com.apple.security.cs.allow-jit',
        // Ad-hoc signatures have no Team ID for library validation to match.
        'com.apple.security.cs.disable-library-validation',
        // EventKit needs this entitlement with Hardened Runtime, in addition
        // to usage descriptions and the user's macOS privacy approval.
        ...(['archive.app', 'archive', 'FocusdeskBridge'].includes(path.basename(filePath))
          ? ['com.apple.security.personal-information.calendars']
          : []),
      ],
    }),
  },
  asar: false,
});
const bundle = path.resolve(result[0], 'archive.app');
const archive = path.resolve(`release/archive-v${metadata.version}-mac-arm64.zip`);
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', bundle], {
  stdio: 'inherit',
});
execFileSync(
  '/usr/bin/codesign',
  [
    '--verify',
    '--strict',
    path.join(bundle, 'Contents/Resources/app/native/build/FocusdeskBridge'),
  ],
  { stdio: 'inherit' },
);
for (const target of [
  bundle,
  path.join(bundle, 'Contents/Resources/app/native/build/FocusdeskBridge'),
]) {
  const entitlements = execFileSync(
    '/usr/bin/codesign',
    ['--display', '--entitlements', '-', '--xml', target],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (
    !/<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\s*\/>/.test(
      entitlements,
    )
  ) {
    throw new Error(`Calendar access entitlement is missing from ${target}`);
  }
}
// ditto preserves framework symlinks and executable permissions in the ZIP.
execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive], {
  stdio: 'inherit',
});
console.log(`App: ${bundle}\nTransfer ZIP: ${archive}`);
