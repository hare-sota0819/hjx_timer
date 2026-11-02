const {test,expect,_electron:electron}=require('@playwright/test');
const path=require('node:path');const fs=require('node:fs');const os=require('node:os');
let app,page,dataDir;
test.beforeAll(async()=>{dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'focusdesk-test-'));app=await electron.launch({args:[path.resolve('.')],env:{...process.env,FOCUSDESK_TEST:'1',FOCUSDESK_DATA_DIR:dataDir}});page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');});
test.afterAll(async()=>{if(app)await app.close();});
test('create project/task, time a session, sync widget, persist after restart',async()=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.evaluate(()=>window.focusdesk.command('settings:update',{appleEnabled:false,reminderListId:'test-daily-todo'}));
 await expect(page.getByRole('heading',{name:/^@\d{6}$/})).toBeVisible();
 await page.getByRole('button',{name:'새 프로젝트',exact:true}).click();
 await page.getByLabel('프로젝트 이름').fill('Desktop test');
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await page.getByRole('button',{name:'Desktop test에 업무 추가',exact:true}).click();
 await page.getByLabel('업무 이름').fill('Timed task');
 await page.getByLabel('태그').fill('코딩, 테스트');
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await expect(page.getByRole('region',{name:'집중 타이머'})).toBeVisible();
 const created=await page.evaluate(async()=>{const s=await window.focusdesk.command('snapshot');return s.tasks.find(t=>t.title==='Timed task');});
 expect(created.reminderListId).toBe('test-daily-todo');expect(created.managedReminder).toBe(true);expect(created.createdDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
 await page.getByRole('button',{name:'자율 측정',exact:true}).click();
 await expect(page.locator('.timer-digits')).toHaveText('00:00');
 await page.getByRole('button',{name:'시작',exact:true}).click();
 await expect.poll(()=>page.locator('.timer-digits').innerText()).not.toBe('00:00');
 const newWindow=app.waitForEvent('window');await page.getByRole('button',{name:'미니 타이머'}).click();const widget=await newWindow;await widget.waitForLoadState('domcontentloaded');
 await expect(widget.locator('.mini-task-name')).toHaveText('Timed task');
 await expect(widget.locator('.mini-pomo-circle')).toHaveCount(0);
 const miniBounds=await widget.locator('.mini-timer-bar').boundingBox();
 expect(miniBounds.height).toBe(34);
 const layout=await widget.evaluate(()=>{const bar=document.querySelector('.mini-timer-bar');return{width:bar.clientWidth,scroll:bar.scrollWidth,viewport:innerWidth};});
 expect(layout.scroll).toBeLessThanOrEqual(layout.width);
 expect(layout.viewport).toBe(320);
 await widget.getByRole('button',{name:'일시정지',exact:true}).click();
 await expect(page.getByRole('button',{name:'시작',exact:true})).toBeVisible();
 await page.screenshot({path:'test-results/focusdesk-desktop.png'});await widget.screenshot({path:'test-results/focusdesk-widget.png'});
 await widget.getByRole('button',{name:'세션 종료',exact:true}).click();
 await expect(page.locator('.session-row')).toHaveCount(1);
 await expect(widget.locator('.mini-session-time')).toHaveText('00:00');

 await widget.screenshot({path:'test-results/focusdesk-widget-idle.png'});
 await expect(page.getByRole('button',{name:'시작',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'뽀모도로',exact:true}).click();
 await page.getByLabel('집중 시간 (분)').fill('1');
 await page.getByRole('button',{name:'시작',exact:true}).click();
 await expect(page.locator('.timer-digits')).toHaveText(/00:|01:/);
 await expect(widget.locator('.mini-pomo-circle')).toBeVisible();
 await widget.screenshot({path:'test-results/focusdesk-widget-pomodoro.png'});
 await page.getByRole('button',{name:'세션 종료',exact:true}).click();
 expect(errors).toEqual([]);
 await app.close();
 app=await electron.launch({args:[path.resolve('.')],env:{...process.env,FOCUSDESK_TEST:'1',FOCUSDESK_DATA_DIR:dataDir}});page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
 await expect(page.locator('.task-tree-row',{hasText:'Timed task'})).toBeVisible();
 await expect(page.locator('.session-row').first()).toContainText('Timed task');
 await expect(page.locator('.error-banner')).toHaveCount(0);
});
test('compact layout keeps timer controls reachable and task edits work',async()=>{
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,720));
 await page.locator('.task-tree-row',{hasText:'HW4'}).click();
 await page.getByRole('button',{name:'뽀모도로',exact:true}).click();
 const bounds=await page.getByRole('button',{name:'시작',exact:true}).boundingBox();
 const viewport=await page.evaluate(()=>({height:innerHeight,width:innerWidth,scroll:document.documentElement.scrollWidth}));
 expect(bounds.y+bounds.height).toBeLessThanOrEqual(viewport.height);
 expect(viewport.scroll).toBeLessThanOrEqual(viewport.width);
 const settingsBounds=await page.getByRole('button',{name:'설정 및 연동',exact:true}).boundingBox();
 expect(settingsBounds.y+settingsBounds.height).toBeLessThanOrEqual(viewport.height);
 await page.getByRole('button',{name:'선택한 업무 수정',exact:true}).click();
 await page.getByLabel('업무 이름').fill('HW4 revised');await page.getByLabel('태그').fill('과제, 집중');
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await expect(page.locator('.timer-task-name')).toContainText('HW4 revised');
 await page.screenshot({path:'test-results/focusdesk-compact.png'});
});

test('right timer uses a second-stepped solid circle/manual minutes; projects archive, restore and delete',async()=>{
 await expect(page.locator('.sidebar .timer-panel')).toHaveCount(0);
 await expect(page.locator('.insights .timer-panel')).toBeVisible();
 await expect(page.locator('.focus-circle')).toBeVisible();
 await expect(page.locator('.focus-ticks')).toHaveCount(0);
 const input=page.getByLabel('집중 시간 (분)');
 await expect(input).toHaveAttribute('type','text');
 await input.fill('abc');await expect(input).not.toHaveValue('abc');
 await input.fill('1');await page.getByRole('button',{name:'시작',exact:true}).click();
 await expect.poll(async()=>Number(await page.locator('.focus-circle').getAttribute('data-remaining-seconds'))).toBeLessThan(60);
 await page.getByRole('button',{name:'일시정지',exact:true}).click();
 const frozen=await page.locator('.focus-circle').getAttribute('style');
 await page.screenshot({path:'test-results/focusdesk-solid-circle.png'});
 expect(await page.locator('.focus-circle').getAttribute('style')).toBe(frozen);
 await page.getByRole('button',{name:'세션 종료',exact:true}).click();
 await expect(page.locator('.selected-detail .task-notes')).toHaveCount(0);
 await page.getByRole('button',{name:'Desktop test 수정',exact:true}).click();
 await page.getByRole('button',{name:'프로젝트 보관',exact:true}).click();
 await expect(page.locator('.project-tree')).not.toContainText('Desktop test');
 await page.getByRole('button',{name:'아카이브',exact:true}).click();
 await expect(page.locator('.task-board')).toContainText('Timed task');
 await page.getByRole('button',{name:'프로젝트 복원',exact:true}).click();
 await expect(page.locator('.project-tree')).toContainText('Desktop test');
 await page.getByRole('button',{name:'Desktop test 수정',exact:true}).click();
 await page.getByRole('button',{name:'프로젝트 삭제',exact:true}).click();
 await expect(page.getByRole('dialog')).toContainText('영구 삭제');
 await page.getByRole('button',{name:'돌아가기',exact:true}).click();
 await page.getByRole('button',{name:'취소',exact:true}).click();
 await expect(page.locator('.project-tree')).toContainText('Desktop test');
 // Deleting a running project must stop its timer and clear both windows.
 await page.locator('.task-tree-row',{hasText:'Timed task'}).click();
 await page.getByRole('button',{name:'시작',exact:true}).click();
 await page.getByRole('button',{name:'Desktop test 수정',exact:true}).click();
 await page.getByRole('button',{name:'프로젝트 삭제',exact:true}).click();
 await page.getByRole('button',{name:'삭제 확인',exact:true}).click();
 await expect(page.locator('.project-tree')).not.toContainText('Desktop test');
 const state=await page.evaluate(()=>window.focusdesk.command('snapshot'));
 expect(state.timer).toBeNull();expect(state.tasks.some(t=>t.title==='Timed task')).toBe(false);
 expect(state.sessions.every(s=>state.tasks.some(t=>t.id===s.taskId))).toBe(true);
 await page.getByRole('button',{name:'모든 업무',exact:false}).click();
 await page.locator('.task-tree-row',{hasText:'HW4 revised'}).click();
 await page.screenshot({path:'test-results/focusdesk-right-timer.png'});
});

test('delete a saved focus session updates history without stopping the active timer',async()=>{
 await page.getByRole('button',{name:/^@\d{6}$/}).click();
 const before=await page.evaluate(()=>window.focusdesk.command('snapshot'));
 expect(before.sessions.length).toBeGreaterThan(0);
 const removed=before.sessions[0];
 await page.getByRole('button',{name:'자율 측정',exact:true}).click();
 await page.getByRole('button',{name:'시작',exact:true}).click();
 await page.locator('.session-delete').first().click();
 await page.getByRole('button',{name:'취소',exact:true}).click();
 expect((await page.evaluate(()=>window.focusdesk.command('snapshot'))).sessions.length).toBe(before.sessions.length);
 await page.locator('.session-delete').first().click();
 await page.getByRole('button',{name:'삭제 확인',exact:true}).click();
 await expect(page.locator('.session-row')).toHaveCount(before.sessions.length-1);
 const after=await page.evaluate(()=>window.focusdesk.command('snapshot'));
 expect(after.sessions.some(s=>s.id===removed.id)).toBe(false);
 expect(after.tasks).toEqual(before.tasks);expect(after.timer.status).toBe('running');
 await expect(page.locator('.timeline-block.actual:not(.running)')).toHaveCount(after.sessions.reduce((sum,s)=>sum+s.segments.length,0));
 await page.getByRole('button',{name:'세션 종료',exact:true}).click();
 await page.screenshot({path:'test-results/focusdesk-session-delete.png'});
});

test('completed work is hidden by default and returns through the date picker; inbox stays hidden',async()=>{
 const {Store}=require('../electron/store.cjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'focusdesk-history-')),store=new Store(path.join(dir,'focusdesk.sqlite'),{seed:false});
 store.setSetting('initialized',true);
 const project=store.addProject({name:'History project'}),inbox=store.addProject({name:'미리알림'});store.setSetting('reminderProjectId',inbox.id);
 const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);yesterday.setHours(12,0,0,0);
 const key=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
 const date=key(yesterday);
 store.addTask({projectId:project.id,title:'Past completed',completed:true,completedAt:yesterday.getTime(),dueDate:date});
 store.addTask({projectId:project.id,title:'Today completed',completed:true,completedAt:Date.now()});
 store.addTask({projectId:project.id,title:'Overdue pending',dueDate:date});
 const focused=store.addTask({projectId:project.id,title:'Past focus only'});
 store.addTask({projectId:inbox.id,title:'Imported pending',reminderId:'remote'});
 store.addSession({id:'history-session',taskId:focused.id,mode:'free',targetSeconds:0,startedAt:yesterday.getTime(),endedAt:yesterday.getTime()+60000,seconds:60,segments:[{start:yesterday.getTime(),end:yesterday.getTime()+60000}]});store.close();
 const history=await electron.launch({args:[path.resolve('.')],env:{...process.env,FOCUSDESK_TEST:'1',FOCUSDESK_DATA_DIR:dir}});
 try{
  const win=await history.firstWindow();await win.waitForLoadState('domcontentloaded');
  await expect(win.locator('.project-tree')).not.toContainText('미리알림');
  await expect(win.locator('.project-tree')).not.toContainText('Past completed');
  await expect(win.locator('.project-tree')).toContainText('Overdue pending');
  await expect(win.locator('.day-task-history')).toContainText('Today completed');
  await win.getByRole('button',{name:'모든 업무',exact:false}).click();
  await expect(win.locator('.task-board')).not.toContainText('Past completed');
  await expect(win.locator('.task-board')).toContainText('Imported pending');
  await win.getByLabel('지난 완료 업무 포함').check();await expect(win.locator('.task-board')).toContainText('Past completed');
  await win.getByRole('button',{name:/^@\d{6}$/}).click();
  await win.getByLabel('기록 날짜').fill(date);
  await expect(win.locator('.day-task-history')).toContainText('Past completed');
  await expect(win.locator('.day-task-history')).toContainText('Past focus only');
  await expect(win.locator('.project-tree')).not.toContainText('Overdue pending');
  await win.screenshot({path:'test-results/focusdesk-history.png'});
  await win.getByRole('button',{name:'오늘',exact:true}).click();
  await expect(win.locator('.day-task-history')).not.toContainText('Past completed');
  await expect(win.locator('.project-tree')).toContainText('Overdue pending');
 }finally{await history.close();}
});

test('header goal can be edited in place and persists independently of the viewed day',async()=>{
 await page.getByRole('button',{name:'목표 수정',exact:true}).click();
 await page.getByLabel('목표명',{exact:true}).fill('ICML 2027');
 await page.getByLabel('목표 날짜',{exact:true}).fill('2027-01-22');
 await page.getByRole('button',{name:'저장',exact:true}).click();
 await expect(page.locator('.goal-button')).toContainText('ICML 2027');
 const countdown=await page.locator('.goal-button b').innerText();
 await page.getByRole('button',{name:/^@\d{6}$/}).click();
 await page.getByLabel('기록 날짜').fill('2025-01-01');
 await expect(page.locator('.goal-button b')).toHaveText(countdown);
 await expect(page.getByText('LOCAL WORKSPACE',{exact:true})).toHaveCount(0);
 await page.screenshot({path:'test-results/focusdesk-header-goal.png'});
 await app.close();
 app=await electron.launch({args:[path.resolve('.')],env:{...process.env,FOCUSDESK_TEST:'1',FOCUSDESK_DATA_DIR:dataDir}});page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
 await expect(page.locator('.goal-button')).toContainText('ICML 2027');
 const state=await page.evaluate(()=>window.focusdesk.command('snapshot'));
 expect(state.settings.reminderListId).toBe('test-daily-todo');
 await page.getByRole('button',{name:'목표 수정',exact:true}).click();
 await page.getByLabel('목표명',{exact:true}).fill('Another goal');await page.getByRole('button',{name:'취소',exact:true}).click();
 await expect(page.locator('.goal-button')).toContainText('ICML 2027');
 await page.getByRole('button',{name:'목표 수정',exact:true}).click();await page.getByRole('button',{name:'목표 지우기',exact:true}).click();
 await expect(page.locator('.goal-button')).toHaveText('목표 설정');
});

test('settings can create and bind a project to a separate reminder list',async()=>{
 await page.evaluate(()=>window.focusdesk.command('settings:update',{appleEnabled:false,reminderListId:'test-daily-todo'}));
 await app.evaluate(async({app})=>{
  const {createRequire}=process.getBuiltinModule('module');const load=createRequire(app.getAppPath()+'/package.json');const {AppleBridge}=load('./electron/apple.cjs');
  globalThis.__originalAppleCall=AppleBridge.prototype.call;
  const records=new Map([['homework-1',{id:'homework-1',title:'Imported homework',listId:'homework-list',completed:false,dueDate:'2030-01-01',modified:'v1'}]]);
  AppleBridge.prototype.call=async function(command,p={}){
   if(command==='connect'||command==='metadata')return{lists:[{id:'test-daily-todo',title:'Daily Todo'},{id:'homework-list',title:'과제'}],calendars:[]};
   if(command==='reminders')return{reminders:[...records.values()].filter(r=>r.listId===p.listId)};
   if(command==='events')return{events:[]};
   if(command==='saveReminder'){const id=p.reminderId||'new-'+records.size;records.set(id,{...p,id,modified:'v2'});return{id,modified:'v2'};}
   throw new Error('Unexpected test command');
  };
 });
 try{
  await page.getByRole('button',{name:'설정 및 연동',exact:true}).click();
  await page.getByRole('button',{name:'Apple 접근 권한 연결',exact:true}).click();
  await page.getByRole('button',{name:'+ 연동 추가',exact:true}).click();
  await page.getByLabel('별도 미리알림 목록 1',{exact:true}).selectOption('homework-list');
  await page.getByLabel('연결할 프로젝트 1',{exact:true}).selectOption('__new__');
  await page.getByLabel('새 연결 프로젝트 이름 1',{exact:true}).fill('과제 UI');
  await page.getByRole('button',{name:'저장하고 동기화',exact:true}).click();
  await expect(page.getByRole('status')).toContainText('동기화했어요');
  await page.screenshot({path:'test-results/focusdesk-project-reminder-settings.png'});
  const state=await page.evaluate(()=>window.focusdesk.command('snapshot'));
  const project=state.projects.find(p=>p.name==='과제 UI');expect(project).toBeTruthy();
  expect(state.settings.reminderListId).toBe('test-daily-todo');expect(state.settings.reminderLinks).toEqual([{listId:'homework-list',projectId:project.id}]);
  expect(state.tasks.find(t=>t.reminderId==='homework-1').projectId).toBe(project.id);
  await page.getByRole('dialog').getByRole('button',{name:'닫기',exact:true}).click();
  await page.getByRole('button',{name:'과제 UI에 업무 추가',exact:true}).click();
  await page.getByLabel('업무 이름').fill('New mapped task');await page.getByRole('button',{name:'저장',exact:true}).click();
  await expect.poll(async()=>{const s=await page.evaluate(()=>window.focusdesk.command('snapshot'));return s.tasks.find(t=>t.title==='New mapped task')?.reminderId;}).toBeTruthy();
  const after=await page.evaluate(()=>window.focusdesk.command('snapshot'));expect(after.tasks.find(t=>t.title==='New mapped task').reminderListId).toBe('homework-list');
 }finally{
  await page.evaluate(()=>window.focusdesk.command('settings:update',{appleEnabled:false}));
  await app.evaluate(async({app})=>{const {createRequire}=process.getBuiltinModule('module');const load=createRequire(app.getAppPath()+'/package.json');load('./electron/apple.cjs').AppleBridge.prototype.call=globalThis.__originalAppleCall;delete globalThis.__originalAppleCall;});
 }
});

test('packaged macOS app launches with its native bridge',async()=>{
 const executable=path.resolve('release/hjxarchive-darwin-arm64/hjxarchive.app/Contents/MacOS/hjxarchive');
 test.skip(!fs.existsSync(executable),'Package first to verify the bundled application');
 const packed=await electron.launch({executablePath:executable,args:[],env:{...process.env,FOCUSDESK_TEST:'1',FOCUSDESK_DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'focusdesk-packaged-'))}});
 try{expect(await packed.evaluate(({app})=>app.getName())).toBe('hjxarchive');const win=await packed.firstWindow();await win.waitForLoadState('domcontentloaded');await expect(win.getByRole('heading',{name:/^@\d{6}$/})).toBeVisible();const state=await win.evaluate(()=>window.focusdesk.command('snapshot'));expect(state.apple.available).toBe(true);expect(state.sessions).toEqual([]);await win.locator('.task-tree-row',{hasText:'HW4'}).click();await expect(win.getByRole('button',{name:'시작',exact:true})).toBeVisible();await win.screenshot({path:'test-results/focusdesk-packaged.png'});}finally{await packed.close();}
});
