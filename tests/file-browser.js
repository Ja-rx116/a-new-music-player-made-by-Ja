'use strict';
// Exercise the browser sources or standalone build in Chromium, without native preload.
const {app,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'Lunaria-webcheck-')));
async function exercise(initial){
  const $=s=>document.querySelector(s);
  const api=window.lunariaDesktop;
  if(!api?.localWeb)throw Error('adapter');
  const wait=async pred=>{
    for(let i=0;i<120;i++){
      if(pred())return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Timeout '+$('#loginError').textContent+' '+$('#toastStack').textContent);
  };
  if(initial){
    $('#loginName').value='   ';$('#loginForm').requestSubmit();
    await wait(()=>$('#loginError').textContent);
    if(!$('#appShell').hidden)throw Error('login bypass');
    $('#loginName').value='晴天';$('#loginForm').requestSubmit();
  }
  await wait(()=>!$('#appShell').hidden && $('#folderPathLabel').textContent.includes('浏览器'));
  if(initial){
    let prompted=0,opened=0;
    const ask=window.confirm,open=window.open;
    window.confirm=()=>{prompted++;return false;};
    window.open=()=>{opened++;};
    $('#songQuery').value='offline test';
    $('#across').requestSubmit();
    window.confirm=ask;window.open=open;
    if(prompted!==1||opened!==0)throw Error('Search cancellation failed');
    // Simulate a file picker returning our own 250ms WAV with PCM silence.
    const bytes=new Uint8Array(4044),v=new DataView(bytes.buffer);
    function str(i,s){for(const c of s)bytes[i++]=c.charCodeAt(0);}
    str(0,'RIFF');v.setUint32(4,4036,true);str(8,'WAVEfmt ');v.setUint32(16,16,true);
    v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);
    v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,4000,true);
    const original=HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click=function(){
      if(this.type!=='file')return original.call(this);
      const transfer=new DataTransfer();
      transfer.items.add(new File([bytes],'海风 #1.wav',{type:'audio/wav'}));
      this.files=transfer.files;this.dispatchEvent(new Event('change'));
    };
    $('#importAudioBtn').click();
    await wait(()=>$('#libraryList .track-row'));
    HTMLInputElement.prototype.click=original;
    $('#libraryList [data-action="playlist"]').click();
    $('#addPlaylistForm').requestSubmit();
    await wait(()=>$('#modalBackdrop').hidden);
  }
  await wait(()=>$('#libraryList .track-row'));
  const record=await api.invoke('library');
  if(record.tracks.length!==1 || !record.playlists[0].trackIds.includes(record.tracks[0].id))throw Error('library roundtrip');
  $('#libraryList .track-row').click();
  const audio=$('#audioElement');await wait(()=>audio.duration>0);
  audio.pause();
  const image=new Image();
  image.src=getComputedStyle($('.hero-image')).backgroundImage.slice(5,-2);
  await image.decode();
  if(image.naturalWidth<1500)throw Error('art missing');
  for(const button of document.querySelectorAll('.nav-item[data-view]'))button.click();
  if(document.querySelector('#appShell').scrollWidth>innerWidth+1)throw Error('overflow');
  $('[data-view="downloads"]').click();
  if(getComputedStyle($('.candidates-panel')).display!=='none')throw Error('offline layout');
  return {width:innerWidth,seconds:audio.duration,playlist:record.playlists[0].name,count:record.tracks.length,reloaded:!initial};
}
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1280,height:860,show:false,webPreferences:{sandbox:true,backgroundThrottling:false}});
 const errors=[];
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
 const file=path.resolve(__dirname,process.argv.includes('--source')?'../index.html':'../dist/Lunaria-1.3.0.html');
 for(const first of [true,false]){
   if(!first)win.setContentSize(780,780);
   await win.loadFile(file);
   console.log(await win.webContents.executeJavaScript('('+exercise.toString()+')('+first+')'));
 }
 if(errors.length)throw Error(errors.join(',').slice(0,350));
 app.quit();
}).catch(e=>{console.error(e);app.exit(1);});
