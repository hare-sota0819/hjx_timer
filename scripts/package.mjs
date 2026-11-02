import { packager } from '@electron/packager';
import path from 'node:path';
const result=await packager({electronZipDir:path.resolve('.cache/electron'),dir:'.',out:'release',overwrite:true,name:'hjxarchive',icon:'assets/Focusdesk.icns',appBundleId:'com.hjx.focusdesk',platform:'darwin',arch:'arm64',appVersion:'0.1.0',extendInfo:{NSRemindersFullAccessUsageDescription:'선택한 미리알림 목록과 업무를 양방향으로 동기화합니다.',NSCalendarsFullAccessUsageDescription:'캘린더 일정을 보여주고 업무 시간을 예약합니다.',NSRemindersUsageDescription:'업무와 미리알림을 연결합니다.',NSCalendarsUsageDescription:'업무 시간을 캘린더에 연결합니다.'},ignore:[/^\/src($|\/)/,/^\/tests($|\/)/,/^\/test-results($|\/)/,/^\/\.cache($|\/)/,/^\/\.git($|\/)/,/^\/release($|\/)/,/^\/playwright-report($|\/)/],asar:false});
console.log(result.join('\n'));
