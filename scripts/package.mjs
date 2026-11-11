import { packager } from '@electron/packager';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const result=await packager({
  electronZipDir:path.resolve('.cache/electron'),dir:'.',out:'release',overwrite:true,
  name:'hjxarchive',icon:'assets/Focusdesk.icns',appBundleId:'com.hjx.focusdesk',
  platform:'darwin',arch:'arm64',appVersion:'0.1.0',
  extendInfo:{
    NSRemindersFullAccessUsageDescription:'선택한 미리알림 목록과 업무를 양방향으로 동기화합니다.',
    NSCalendarsFullAccessUsageDescription:'캘린더 일정을 보여주고 업무 시간을 예약합니다.',
    NSRemindersUsageDescription:'업무와 미리알림을 연결합니다.',
    NSCalendarsUsageDescription:'업무 시간을 캘린더에 연결합니다.'
  },
  // Rebranding invalidates Electron's original bundle seal. Sign nested code
  // inside-out, then seal the final app before it is archived for another Mac.
  // Ad-hoc signing verifies integrity; it is not Developer ID notarization.
  osxSign:{
    identity:'-',identityValidation:false,
    preAutoEntitlements:false,preEmbedProvisioningProfile:false,
    optionsForFile:filePath=>({
      hardenedRuntime:true,timestamp:'none',
      entitlements:[
        'com.apple.security.cs.allow-jit',
        // Ad-hoc signatures have no Team ID for library validation to match.
        'com.apple.security.cs.disable-library-validation',
        // EventKit needs this entitlement with Hardened Runtime, in addition
        // to usage descriptions and the user's macOS privacy approval.
        ...(['hjxarchive.app','hjxarchive','FocusdeskBridge'].includes(path.basename(filePath))
          ? ['com.apple.security.personal-information.calendars'] : [])
      ]
    })
  },
  ignore:[/^\/src($|\/)/,/^\/tests($|\/)/,/^\/test-results($|\/)/,/^\/\.cache($|\/)/,/^\/\.git($|\/)/,/^\/release($|\/)/,/^\/playwright-report($|\/)/],
  asar:false
});
const bundle=path.resolve(result[0],'hjxarchive.app');
const archive=path.resolve('release/hjxarchive-mac-arm64.zip');
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict','--verbose=2',bundle],{stdio:'inherit'});
execFileSync('/usr/bin/codesign',['--verify','--strict',path.join(bundle,'Contents/Resources/app/native/build/FocusdeskBridge')],{stdio:'inherit'});
for(const target of [bundle,path.join(bundle,'Contents/Resources/app/native/build/FocusdeskBridge')]){
  const entitlements=execFileSync('/usr/bin/codesign',['--display','--entitlements','-','--xml',target],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
  if(!/<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\s*\/>/.test(entitlements)){
    throw new Error(`Calendar access entitlement is missing from ${target}`);
  }
}
// ditto preserves framework symlinks and executable permissions in the ZIP.
execFileSync('/usr/bin/ditto',['-c','-k','--sequesterRsrc','--keepParent',bundle,archive],{stdio:'inherit'});
console.log(`App: ${bundle}\nTransfer ZIP: ${archive}`);
