const { contextBridge, ipcRenderer }=require('electron');
contextBridge.exposeInMainWorld('focusdesk',{
  platform:process.platform,
  command:(name,payload)=>ipcRenderer.invoke('focusdesk:command',name,payload),
  onState:(callback)=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('focusdesk:state',listener);return()=>ipcRenderer.removeListener('focusdesk:state',listener);},
  onNotice:(callback)=>{const listener=(_event,message)=>callback(message);ipcRenderer.on('focusdesk:notice',listener);return()=>ipcRenderer.removeListener('focusdesk:notice',listener);}
});
