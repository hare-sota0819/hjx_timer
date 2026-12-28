import { packager } from '@electron/packager';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';

// The app's names: the program and its release files are named after brand.program.
const brand = createRequire(import.meta.url)('../electron/brand.cjs');

// The target defaults to this machine: `darwin-arm64` on a Mac, `win32-<arch>` on
// Windows. `--target=win32-x64` cross-builds the Windows app from macOS or Linux, and
// `--target=darwin-x64` builds the Intel Mac app on an Apple Silicon Mac.
const target =
  process.argv.find((argument) => argument.startsWith('--target='))?.slice(9) ||
  (process.platform === 'darwin' ? 'darwin-arm64' : `${process.platform}-${process.arch}`);
const [platform, arch] = target.split('-');
if (!['darwin-arm64', 'darwin-x64'].includes(target) && platform !== 'win32')
  throw new Error(`Packaging supports darwin-arm64/x64 and win32-x64/arm64, not ${target}.`);
if (platform === 'darwin' && process.platform !== 'darwin')
  throw new Error('The macOS app must be built and signed on a Mac.');

// Stage only runtime files. Personal data, source history, tests and local
// configuration must never be picked up by the desktop packager.
const stage = fs.mkdtempSync(path.join(os.tmpdir(), `${brand.file}-package-`));
const metadata = JSON.parse(fs.readFileSync('package.json', 'utf8'));
fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify(
    {
      name: metadata.name,
      productName: brand.name,
      // The updater of an earlier version reads the program's name here when it has changed.
      program: brand.program,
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
// Google sign-in for the release: the OAuth client comes from the build's environment (a GitHub
// secret) or a local, untracked .google-client.json. It never lives in the repository. Google
// treats a desktop app's client as public, so shipping it inside the app is how it is meant to work.
const googleClient = process.env.ARCHIVE_GOOGLE_CLIENT_ID
  ? {
      clientId: process.env.ARCHIVE_GOOGLE_CLIENT_ID.trim(),
      clientSecret: (process.env.ARCHIVE_GOOGLE_CLIENT_SECRET || '').trim(),
    }
  : fs.existsSync('.google-client.json')
    ? JSON.parse(fs.readFileSync('.google-client.json', 'utf8'))
    : null;
if (googleClient?.clientId) {
  fs.writeFileSync(
    path.join(stage, 'electron', 'google-client.json'),
    JSON.stringify({ clientId: googleClient.clientId, clientSecret: googleClient.clientSecret }),
  );
  console.log('Google Calendar sign-in: included.');
} else console.log('Google Calendar sign-in: not included (no client given).');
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
    name: brand.program,
    icon: path.resolve('assets/archive.ico'),
    platform,
    arch,
    appVersion: metadata.version,
    win32metadata: {
      CompanyName: brand.name,
      FileDescription: brand.name,
      ProductName: brand.name,
    },
    asar: false,
  });
  const folder = path.basename(result[0]),
    runtime = path.join(result[0], 'resources', 'app');
  if (
    !fs.existsSync(path.join(result[0], `${brand.program}.exe`)) ||
    fs.readdirSync(runtime).sort().join() !== 'assets,dist,electron,package.json'
  )
    throw new Error(`Unexpected contents in ${result[0]}`);
  const archive = path.resolve(`release/${brand.program}-v${metadata.version}-windows-${arch}.zip`);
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
  console.log(`App: ${path.join(result[0], `${brand.program}.exe`)}\nTransfer ZIP: ${archive}`);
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
  name: brand.program,
  icon: path.resolve('assets/Focusdesk.icns'),
  appBundleId: brand.bundleId,
  platform: 'darwin',
  arch,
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
        ...([`${brand.program}.app`, brand.program, 'FocusdeskBridge'].includes(
          path.basename(filePath),
        )
          ? ['com.apple.security.personal-information.calendars']
          : []),
      ],
    }),
  },
  asar: false,
});
const bundle = path.resolve(result[0], `${brand.program}.app`);
const archive = path.resolve(`release/${brand.program}-v${metadata.version}-mac-${arch}.zip`);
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
