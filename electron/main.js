'use strict';
const {app, BrowserWindow, shell, dialog, ipcMain, net, session, clipboard}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const Engine=require('./engine');
const {search,provider}=require('./search');
const lib=require('./library');
const check=process.argv.includes('--lunaria-check');
const browserMode=process.platform==='win32' && process.argv.includes('--http');
const panel=path.join(__dirname,'../web/panel.html');
let browserServer;

if(check)app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'Lunaria-test-')));
const home=app.getPath('userData'), config=path.join(home,'preferences.json');
const resources=app.isPackaged?process.resourcesPath:path.join(__dirname,'..');
const index=path.join(__dirname,'../index.html');
const defaultFolder=check?path.join(home,'Music'):path.join(app.getPath('music'),'Lunaria');
let main,engine,user,folder,prefs={},tasks=new AbortController(),writes=Promise.resolve(),ready;
function start(){
  if(!engine||engine.closed){
    const key=createHash('sha256').update(folder).digest('hex').slice(0,16);
    engine=new Engine(resources,path.join(home,'MediaGrab',key),folder,!app.isPackaged);
  }
  return engine;
}
function stopSearch(){
  tasks.abort();tasks=new AbortController();
  engine?.discard();
}
async function initFolder(){
  folder=prefs.folder||defaultFolder;
  if(prefs.folder&&!fs.existsSync(folder))throw Error('找不到原音乐库，请接入磁盘或在设置中重新选择。');
  await lib.prepare(folder);
}
function pickFiles(options){
  if(browserMode){main.show();main.focus();}
  return dialog.showOpenDialog(main,options);
}
async function chooseFolder(){
  const pick=await pickFiles({title:'选择存放 Lunaria 音乐库的位置',properties:['openDirectory','createDirectory']});
  if(pick.canceled)return false;
  if(engine&&!engine.closed){
    const state=await engine.call('state');
    if(state.active||state.queued)throw Error('请等当前下载结束再切换音乐库。');
  }
  let dest=pick.filePaths[0];
  if(path.basename(dest)!=='Lunaria'&&!fs.existsSync(path.join(dest,'Lunaria.json')))dest=path.join(dest,'Lunaria');
  if(dest===folder && ready)return false;
  await writes;
  await lib.prepare(dest);
  await lib.read(path.join(dest,'Lunaria.json'),{});
  await lib.write(config,{...prefs,folder:dest});
  stopSearch();engine?.stop();engine=null;
  folder=prefs.folder=dest;ready=true;
  return true;
}
function save(data){
  if(!Array.isArray(data.playlists)||!data.songs||data.folder!==folder)throw Error('音乐库已切换，请重新打开。');
  const dest=path.join(folder,'Lunaria.json');
  const p=writes.then(()=>lib.write(dest,{version:1,songs:data.songs,playlists:data.playlists,current:data.current}));
  writes=p.catch(()=>{});return p;
}
async function switchMode(toBrowser){
  if(engine&&!engine.closed){
    const {active,queued}=await engine.call('state');
    if(active||queued)throw Error('请等下载结束，再切换使用方式。');
  }
  await writes;
  app.relaunch({args:[...(app.isPackaged?[]:[app.getAppPath()]),...(toBrowser?['--http']:[])]});
  app.quit();
}
async function rpc(op,a={}){
  if(op==='openBrowser'&&browserServer)return shell.openExternal(browserServer.url);
  if(op==='switchNative'&&browserMode)return switchMode(false);
  if(op==='switchWeb'&&!browserMode&&app.isPackaged&&process.platform==='win32')return switchMode(true);
  if(op==='profile')return {name:user||'',wall:prefs.wall?pathToFileURL(path.join(home,prefs.wall)).href:null};
  if(op==='login'){
    if(typeof a.name!=='string'||!a.name.trim()||a.name.length>36)throw Error('请填写 1 至 36 字的昵称。');
    prefs.name=a.remember?a.name.trim():'';
    await lib.write(config,prefs);user=a.name.trim();
    return user;
  }
  if(!user)throw Error('请先登录');
  if(op==='paste')return clipboard.readText().slice(0,16000);
  if(op==='wall'){
    const pick=await pickFiles({properties:['openFile'],filters:[{name:'背景图片',extensions:['jpg','jpeg','webp','png','gif']}]});
    if(pick.canceled)return null;
    const src=pick.filePaths[0],ext=path.extname(src).toLowerCase();
    if(!/^\.(jpe?g|png|webp|gif)$/.test(ext))throw Error('不支持的图片格式');
    const dest=path.join(home,'Wallpaper'+ext);
    await fs.promises.copyFile(src,dest);prefs.wall=path.basename(dest);await lib.write(config,prefs);
    return pathToFileURL(dest).href+'?t='+Date.now();
  }

  if(op==='search')return search(a.key,a.query,(url,opts)=>net.fetch(url,opts),tasks.signal);
  if(op==='openSite'){
    const url=provider(a.key,a.query).page(encodeURIComponent(a.query.trim()));
    return shell.openExternal(url);
  }
  if(op==='resetSearch'){stopSearch();return;}
  if(op==='folder')return chooseFolder();
  if(!ready){await initFolder();ready=true;}
  if(op==='import'){
    const pick=await pickFiles({properties:a.directory?['openDirectory']:['openFile','multiSelections'],
      filters:[{name:'音乐和视频',extensions:lib.extensions}]});
    if(pick.canceled)return null;
    return lib.copyMusic(pick.filePaths,folder);
  }
  if(op==='reveal')return shell.openPath(folder);
  if(op==='save')return save(a);
  if(op==='library'){
    await writes;
    let records;
    try{records=await start().call('library');}catch{ /* local playback still works */ }
    return lib.library(folder,records);
  }
  if(['analyze','health','state','download','clear','cancel'].includes(op))return start().call(op,a);
  throw Error('不支持的操作');
}
ipcMain.handle('lunaria',async(event,op,args)=>{
  if(!main || event.sender!==main.webContents || event.senderFrame!==main.webContents.mainFrame ||
     event.senderFrame.url!==pathToFileURL(browserMode?panel:index).href)throw Error('窗口不可用');
  try{return {ok:true,data:await rpc(op,args)};}catch(e){return {ok:false,error:e.message};}
});
async function openBrowserMode(){
  const page=path.join(resources,app.isPackaged?'Lunaria.html':'dist/Lunaria-1.3.0.html');
  browserServer=await require('./http').listen({html:fs.readFileSync(page),rpc,port:check?0:4189});
  main=new BrowserWindow({width:490,height:431,resizable:false,autoHideMenuBar:true,show:false,
    title:'Lunaria · 网页版',backgroundColor:'#fff9f4',
    webPreferences:{preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  main.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  main.webContents.on('will-navigate',event=>event.preventDefault());
  main.on('closed',()=>{main=null;browserServer.close();});
  await main.loadFile(panel);
  if(check){
    await initFolder();await start().call('testConversion');
    const test=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}});
    const errors=[];
    test.webContents.on('console-message',d=>{if(d.level==='error')errors.push(d.message);});
    await test.loadURL(browserServer.url);
    const result=await test.webContents.executeJavaScript('('+browserCheck.toString()+')()');
    if(errors.length||!result.duration)throw Error(errors.join(' ')||'HTTP audio failed');
    console.log(JSON.stringify(result));test.destroy();app.quit();
  }else{main.show();await shell.openExternal(browserServer.url);}
}
async function browserCheck(){
  if(!window.lunariaDesktop.http)throw Error('HTTP session not initialized');
  const invoke=window.lunariaDesktop.invoke;
  const $=s=>document.querySelector(s);
  $('#loginName').value='HTTP Test';$('#loginForm').requestSubmit();
  async function wait(cond){
    for(let i=0;i<180;i++){if(cond())return;await new Promise(resolve=>setTimeout(resolve,100));}
    throw Error('Timeout: '+$('#loginError').textContent+' '+$('#connectionNote').textContent);
  }
  await wait(()=>$('#libraryList .track-row')&&$('#connectionNote').textContent.includes('Python'));
  const library=await invoke('library');
  const media=library.tracks[0].url;
  if(!media.startsWith('/media/'))throw Error('invalid media path');
  const range=await fetch(media,{headers:{Range:'bytes=0-15'}});
  if(range.status!==206||(await range.arrayBuffer()).byteLength!==16)throw Error('HTTP range');
  $('#libraryList .track-row').click();
  const audio=$('#audioElement');await wait(()=>audio.duration>0);
  audio.pause();
  const info=await invoke('analyze',{text:'http://127.0.0.1:1/local-test.mp4'});
  if(info.items.length!==1)throw Error('MediaGrab HTTP');
  return {http:true,duration:audio.duration,range:range.status,formats:info.items[0].modes,versions:await invoke('health')};
}
async function create(){
  if(browserMode)return openBrowserMode();
  main=new BrowserWindow({width:1380,height:900,minWidth:980,minHeight:680,show:false,title:'Lunaria',
    backgroundColor:'#fbf8f4',titleBarStyle:process.platform==='darwin'?'hiddenInset':'default',
    webPreferences:{backgroundThrottling:!check,additionalArguments:check?['--lunaria-check']:app.isPackaged?['--windows-app']:[],preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  if(process.platform==='win32')main.removeMenu();
  main.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  main.webContents.on('will-navigate',e=>e.preventDefault());
  main.on('closed',()=>{main=null;stopSearch();});
  const errors=[];
  if(check)main.webContents.on('console-message',d=>{if(d.level==='error')errors.push(d.message);});
  await main.loadFile(index);
  if(check){
    await initFolder();
    const versions=await start().call('health');
    const codec=await start().call('testConversion');
    const smoke=await main.webContents.executeJavaScript('window.checkLunaria()');
    if(!smoke||errors.length)throw Error(errors.join(' ')||'UI check failed');
    console.log(JSON.stringify({versions,smoke,codec,arch:process.arch}));
    app.quit();
  }else{main.show();}
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',(_e,args)=>{
    if(process.platform==='win32' && args.includes('--http')!==browserMode){
      switchMode(!browserMode).catch(e=>dialog.showErrorBox('Lunaria',e.message));return;
    }
    main?.restore();main?.focus();if(browserServer)shell.openExternal(browserServer.url);
  });
  app.whenReady().then(async()=>{
    session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
    prefs=await lib.read(config,{});user=prefs.name;
    await create();
    app.on('activate',()=>{if(!main)create();});
  }).catch(e=>{if(!check)dialog.showErrorBox('Lunaria',e.message);console.error(e);app.exit(1);});
  app.on('before-quit',()=>{engine?.stop();});
  app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
}
