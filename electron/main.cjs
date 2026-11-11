const {app,BrowserWindow,ipcMain,Tray,Menu,nativeImage,Notification,powerMonitor,screen,shell,dialog}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Store}=require('./store.cjs');
const {Timer}=require('./timer.cjs');
const {AppleBridge}=require('./apple.cjs');
const {exportRecords,previewRecords,importRecords,validateRecords,MAX_BYTES}=require('./records.cjs');
app.setName('hjxarchive');
// Keep the original data directory across the display-name change.
app.setPath('userData',path.join(app.getPath('appData'),'Focusdesk'));
if(process.env.FOCUSDESK_DATA_DIR)app.setPath('userData',process.env.FOCUSDESK_DATA_DIR);
const testing=!!process.env.FOCUSDESK_TEST;
let store,timer,apple,mainWindow,widget,tray,quitting=false,tickHandle,syncHandle;
let pendingRecordImport=null;
if(!app.requestSingleInstanceLock())app.quit();
else {
app.on('second-instance',(_event,argv)=>{showMain();if(argv.includes('--show-widget'))showWidget();});
app.whenReady().then(()=>{
  fs.mkdirSync(app.getPath('userData'),{recursive:true});
  store=new Store(path.join(app.getPath('userData'),'focusdesk.sqlite'));
  apple=new AppleBridge(store,app.getAppPath());
  timer=new Timer(store,{onChange:broadcast,onComplete:session=>{const task=store.task(session.taskId);notify('집중 완료',`${task?.title||'업무'} · ${Math.round(session.seconds/60)}분 집중했어요.`);notice('집중 시간이 끝났어요. 세션을 저장했어요.');}});
  setupIPC();createMain();createTray();
  if(process.argv.includes('--show-widget'))showWidget();
  if(store.getSetting('preferences',{}).appleEnabled)apple.sync().then(broadcast).catch(()=>broadcast());
  if(timer.state?.recovered)notice('앱이 종료되기 전 세션을 일시정지 상태로 복구했어요.');
  tickHandle=setInterval(()=>{timer.tick();updateTray();checkDue();},1000);
  syncHandle=setInterval(()=>{if(store.getSetting('preferences',{}).appleEnabled)apple.sync().then(broadcast).catch(()=>broadcast());},60000);
  powerMonitor.on('suspend',()=>{timer.pause();notice('Mac이 잠자기에 들어가 세션을 일시정지했어요.');});
  app.on('activate',showMain);
}).catch(error=>{console.error(error);app.quit();});
}
function snapshot(){return {...store.snapshot(),timer:timer.snapshot(),apple:{...apple.state,busy:apple.busy},widgetVisible:!!widget&&!widget.isDestroyed()&&widget.isVisible()};}
function broadcast(){if(!store||!timer)return;const state=snapshot();for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('focusdesk:state',state);updateTray();}
function notice(message){for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('focusdesk:notice',message);}
function notify(title,body){if(testing||!store.getSetting('preferences',{notifications:true}).notifications)return;if(Notification.isSupported())new Notification({title,body,silent:false}).show();}
function load(win,isWidget=false){const dev=process.env.FOCUSDESK_DEV_URL;if(dev)win.loadURL(dev+(isWidget?'?widget=1':''));else win.loadFile(path.join(__dirname,'..','dist','index.html'),{query:isWidget?{widget:'1'}:{}});}
function secure(win){win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',event=>event.preventDefault());win.webContents.on('did-finish-load',()=>{broadcast();});}
function createMain(){mainWindow=new BrowserWindow({width:1440,height:960,minWidth:1000,minHeight:720,show:false,title:'hjxarchive',backgroundColor:'#18181d',titleBarStyle:'hiddenInset',trafficLightPosition:{x:20,y:20},webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});secure(mainWindow);load(mainWindow);mainWindow.once('ready-to-show',()=>mainWindow.show());mainWindow.on('close',event=>{if(!quitting){event.preventDefault();mainWindow.hide();if(timer.state)showWidget();}});}
function showMain(){if(!mainWindow||mainWindow.isDestroyed())createMain();mainWindow.show();mainWindow.focus();}
function showWidget(){if(widget&&!widget.isDestroyed()){widget.show();broadcast();return;}
  const area=screen.getPrimaryDisplay().workArea;const saved=store.getSetting('widgetPosition');const candidate=saved&&screen.getAllDisplays().some(d=>saved.x>=d.workArea.x&&saved.y>=d.workArea.y&&saved.x+320<=d.workArea.x+d.workArea.width&&saved.y+40<=d.workArea.y+d.workArea.height)?saved:{x:area.x+area.width-336,y:area.y+12};
  widget=new BrowserWindow({width:320,height:40,x:candidate.x,y:candidate.y,resizable:false,minimizable:false,maximizable:false,frame:false,transparent:true,hasShadow:true,skipTaskbar:true,alwaysOnTop:true,show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  widget.setAlwaysOnTop(true,'floating');widget.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});secure(widget);load(widget,true);widget.once('ready-to-show',()=>{widget.showInactive();broadcast();});widget.on('moved',()=>{if(widget&&!widget.isDestroyed()){const [x,y]=widget.getPosition();store.setSetting('widgetPosition',{x,y});}});widget.on('closed',()=>{widget=null;broadcast();});}
function createTray(){
  const image=nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKElEQVQ4T2NkoBAwUqifYdQAhsEwYMTE/////2NgYGAAsdEACjQgBgAAdFEEH2mQ9b0AAAAASUVORK5CYII=');
  image.setTemplateImage(true);tray=new Tray(image);tray.setToolTip('hjxarchive');tray.on('click',showMain);updateTray();}
function updateTray(){if(!tray||!timer)return;const t=timer.snapshot();if(process.platform==='darwin'){const sec=t?(t.mode==='pomo'?Math.max(0,t.targetSeconds-t.elapsedSeconds):t.elapsedSeconds):0;tray.setTitle(t?`${t.status==='paused'?'Ⅱ ':''}${Math.floor(sec/60)}:${String(Math.floor(sec%60)).padStart(2,'0')}`:'◷');}tray.setContextMenu(Menu.buildFromTemplate([{label:'hjxarchive 열기',click:showMain},{label:'플로팅 위젯',click:showWidget},{type:'separator'},{label:t?.status==='running'?'일시정지':'계속하기',enabled:!!t,click:()=>t.status==='running'?timer.pause():timer.resume()},{label:'세션 종료',enabled:!!t,click:()=>timer.stop()},{type:'separator'},{label:'hjxarchive 종료',click:()=>app.quit()}]));}
function checkDue(){const now=new Date();if(now.getSeconds()!==0)return;const day=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');for(const task of store.tasks().filter(t=>!t.archived&&!store.projects().find(p=>p.id===t.projectId)?.archived&&!t.completed&&t.dueDate&&t.dueDate<=day)){const key=`due:${day}:${task.id}`;if(!store.getSetting(key)){notify(task.dueDate<day?'마감이 지난 업무':'오늘 마감',task.title);store.setSetting(key,true);}}}
function text(value,max=500){if(typeof value!=='string'||!value.trim()||value.length>max)throw new Error('입력 내용을 확인해 주세요.');return value.trim();}
function taskInput(p){if(!p||typeof p!=='object')throw new Error('업무 정보를 확인해 주세요.');const title=text(p.title);if(!store.projects().some(x=>x.id===p.projectId&&!x.archived))throw new Error('프로젝트를 선택해 주세요.');const date=p.dueDate||'';if(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('마감일을 확인해 주세요.');if(typeof p.notes!=='string'||p.notes.length>20000||!Array.isArray(p.tags)||p.tags.length>20||p.tags.some(x=>typeof x!=='string'||x.length>50))throw new Error('메모와 태그를 확인해 주세요.');return {title,projectId:p.projectId,notes:p.notes,tags:[...new Set(p.tags.map(x=>x.trim()).filter(Boolean))],dueDate:date};}
function setupIPC(){ipcMain.handle('focusdesk:command',async(event,command,p={})=>{
  if(![mainWindow?.webContents.id,widget?.webContents.id].includes(event.sender.id))throw new Error('허용되지 않은 창입니다.');
  try{
    let result;
    switch(command){
      case 'snapshot':return snapshot();
      case 'project:add':case 'project:update': {const name=text(p.name,100);const color=/^#[0-9a-f]{6}$/i.test(p.color)?p.color:'#ac9ae6';if(command==='project:add')result=store.addProject({name,color});else store.updateProject(text(p.id),{name,color});break;}
      case 'project:archive':case 'project:delete': {
        const id=text(p.id);
        if(store.task(timer.state?.taskId||'')?.projectId===id)timer.stop();
        if(command==='project:archive')store.archiveProject(id,!!p.archived);else store.deleteProject(id);
        break;
      }
      case 'task:add': {result=store.addLocalTask(taskInput(p));break;}
      case 'task:update':result=store.updateTask(text(p.id),taskInput(p));break;
      case 'task:complete': {const id=text(p.id);if(timer.state?.taskId===id)timer.stop();result=store.updateTask(id,{completed:!!p.completed});break;}
      case 'task:archive':{const id=text(p.id);if(timer.state?.taskId===id)timer.stop();result=store.updateTask(id,{archived:!!p.archived});break;}
      case 'session:add': {
        if(event.sender.id!==mainWindow?.webContents.id)throw new Error('메인 앱에서 집중 기록을 추가해 주세요.');
        result=store.addManualSession(p);break;
      }
      case 'session:delete':store.deleteSession(text(p.id));break;
      case 'timer:start':result=timer.start(text(p.taskId),p.mode,p.minutes);break;
      case 'timer:pause':timer.pause();break;
      case 'timer:resume':timer.resume();break;
      case 'timer:stop':result=timer.stop();break;
      case 'widget:show':showWidget();break;
      case 'widget:hide':widget?.close();break;
      case 'widget:menu': {
        if(!widget||widget.isDestroyed())break;
        const active=timer.snapshot();
        Menu.buildFromTemplate([
          {label:'메인 앱 열기',click:showMain},
          {type:'separator'},
          {label:active?.status==='running'?'일시정지':'계속하기',enabled:!!active,click:()=>active?.status==='running'?timer.pause():timer.resume()},
          {label:'세션 종료',enabled:!!active,click:()=>timer.stop()},
          {type:'separator'},
          {label:'위젯 숨기기',click:()=>widget?.close()}
        ]).popup({window:widget});
        break;
      }
      case 'main:show':showMain();break;
      case 'onboarding:done':store.setSetting('onboarded',true);break;
      case 'goal:update': {
        const name=typeof p.name==='string'?p.name.trim():'',date=typeof p.date==='string'?p.date:'';
        if(name||date){
          if(!name||name.length>60||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new Error('목표명과 올바른 목표 날짜를 입력해 주세요.');
        }
        store.setSetting('preferences',{...store.getSetting('preferences',{}),goalName:name,goalDate:date});break;
      }
      case 'settings:update':result=store.updatePreferences(p);break;
      case 'apple:connect':result=await apple.connect();break;
      case 'apple:sync':result=await apple.sync();break;
      case 'apple:schedule':{if(!Number.isFinite(Date.parse(p.start))||!Number.isFinite(Date.parse(p.end))||Date.parse(p.end)<=Date.parse(p.start))throw new Error('예약 시간을 확인해 주세요.');result=await apple.schedule(p);await apple.sync();break;}
      case 'data:show':await shell.openPath(app.getPath('userData'));break;
      case 'records:export': {
        if(event.sender.id!==mainWindow?.webContents.id)throw new Error('메인 앱에서 기록을 내보내 주세요.');
        const stamp=new Date().toLocaleDateString('sv-SE');
        const chosen=await dialog.showSaveDialog(mainWindow,{title:'집중 기록 내보내기',defaultPath:path.join(app.getPath('documents'),`hjxarchive-focus-${stamp}.json`),filters:[{name:'집중 기록',extensions:['json']}]});
        if(chosen.canceled||!chosen.filePath)return null;
        const records=exportRecords(store),temporary=chosen.filePath+'.'+randomUUID()+'.tmp';
        try{fs.writeFileSync(temporary,JSON.stringify(records),{flag:'wx',mode:0o600});fs.renameSync(temporary,chosen.filePath);}
        finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
        return {count:records.sessions.length};
      }
      case 'records:preview': {
        if(event.sender.id!==mainWindow?.webContents.id)throw new Error('메인 앱에서 기록을 가져와 주세요.');
        pendingRecordImport=null;
        const chosen=await dialog.showOpenDialog(mainWindow,{title:'집중 기록 가져오기',properties:['openFile'],filters:[{name:'집중 기록',extensions:['json']}]});
        if(chosen.canceled||!chosen.filePaths.length)return null;
        const file=chosen.filePaths[0],stat=fs.statSync(file);
        if(!stat.isFile()||stat.size>MAX_BYTES)throw new Error('20MB 이하의 집중 기록 파일을 선택해 주세요.');
        let records;
        try{records=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw new Error('기록 파일을 읽을 수 없어요. 원래 앱에서 다시 내보내 주세요.');}
        validateRecords(records);
        const preview=previewRecords(store,records),token=randomUUID();
        pendingRecordImport={token,records};return {...preview,token};
      }
      case 'records:import': {
        if(event.sender.id!==mainWindow?.webContents.id||!pendingRecordImport||p.token!==pendingRecordImport.token)throw new Error('가져올 기록 파일을 다시 선택해 주세요.');
        result=importRecords(store,pendingRecordImport.records,p.mappings);
        pendingRecordImport=null;break;
      }
      case 'records:cancel':pendingRecordImport=null;return null;
      default:throw new Error('지원하지 않는 요청이에요.');
    }
    broadcast();
    if(['task:add','task:update','task:complete','project:update','project:archive'].includes(command)&&store.getSetting('preferences',{}).appleEnabled)void apple.sync().then(broadcast).catch(()=>broadcast());
    return result;
  }catch(error){broadcast();throw new Error(error.message);}
});}
app.on('before-quit',()=>{quitting=true;if(timer?.state)timer.pause();clearInterval(tickHandle);clearInterval(syncHandle);});
app.on('will-quit',()=>{store?.close();});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
