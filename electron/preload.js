const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('lunariaDesktop',{
  invoke:async(op,args)=>{
    const result=await ipcRenderer.invoke('lunaria',op,args);
    if(!result.ok)throw Error(result.error);
    return result.data;
  },
  windowsApp:process.platform==='win32'&&process.argv.includes('--windows-app'),
  check:process.argv.includes('--lunaria-check')
});
