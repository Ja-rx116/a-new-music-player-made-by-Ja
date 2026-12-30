'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const extensions=['mp3','m4a','aac','flac','wav','ogg','opus','mp4','m4v','webm','mov'];
const ext=f=>path.extname(f).slice(1).toLowerCase();
async function read(file,fallback){
  try{return JSON.parse(await fs.readFile(file,'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback; throw Error('无法读取 '+file+'，请检查文件权限或 JSON 格式。');}
}
async function write(file,obj){
  const tmp=file+'.'+randomUUID()+'.tmp';
  await fs.writeFile(tmp,JSON.stringify(obj,null,2),{flag:'wx',mode:0o600});
  await fs.rename(tmp,file);
}
async function prepare(folder){
  await fs.mkdir(folder,{recursive:true});
  for(const name of ['Tracks','Downloads']){
    const dir=path.join(folder,name);
    await fs.mkdir(dir,{recursive:true});
    if(!(await fs.lstat(dir)).isDirectory())throw Error(name+' 必须是普通文件夹');
  }
  await fs.access(folder,fs.constants.W_OK);
  return folder;
}
async function copyMusic(paths,folder){
  const target=path.join(folder,'Tracks');
  let count=0,skipped=0;
  async function copy(file){
    const stat=await fs.lstat(file);
    if(stat.isDirectory()){
      if(path.resolve(file)===path.resolve(folder))return;
      for(const child of await fs.readdir(file))if(!child.startsWith('.'))await copy(path.join(file,child));
    }else if(stat.isFile() && extensions.includes(ext(file))){
      const {name,ext:suffix}=path.parse(file);
      let i=1;
      while(true){
        const dest=path.join(target,name+(i===1?'':' ('+i+')')+suffix);
        if(dest===file){skipped++;break;}
        try{await fs.copyFile(file,dest,fs.constants.COPYFILE_EXCL);count++;break;}
        catch(e){if(e.code!=='EEXIST')throw e;i++;}
      }
    }
  }
  for(const file of paths)await copy(file);
  return {count,skipped};
}
async function library(folder,downloaded){
  const meta=await read(path.join(folder,'Lunaria.json'),{});
  const map=new Map((downloaded?.items||[]).map(o=>[o.filename,o]));
  const tracks=[];
  for(const group of ['Tracks','Downloads']){
    const dir=path.join(folder,group);
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      const name=entry.name;
      if(!entry.isFile() || name.startsWith('.') || name.startsWith('mg_tmp_') || !extensions.includes(ext(name)))continue;
      const file=path.join(dir,name),id=group+'/'+name;
      const stat=await fs.stat(file).catch(()=>null);
      if(!stat)continue;
      const record=group==='Downloads'?map.get(name):null;
      const saved=meta.songs?.[id];
      tracks.push({id,url:pathToFileURL(file).href,title:record?.title||path.parse(name).name,
        artist:record?.author||'本地音乐',album:record?.platform_label||ext(name).toUpperCase(),size:stat.size,
        added:stat.mtimeMs,date:new Date(stat.mtimeMs).toLocaleDateString('zh-CN'),
        duration:record?.duration||saved?.duration||0,favorite:!!saved?.favorite,lastPlayed:saved?.lastPlayed||0});
    }
  }
  return {folder,tracks:tracks.sort((a,b)=>b.added-a.added),
    playlists:Array.isArray(meta.playlists)?meta.playlists.filter(p=>p && typeof p.name==='string' && Array.isArray(p.trackIds)):null,current:meta.current};
}
module.exports={read,write,prepare,library,copyMusic,extensions};
