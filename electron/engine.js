'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const readline=require('node:readline');
const fs=require('node:fs');

class Engine {
  seq=0;
  pending=new Map();
  constructor(resources,data,folder,dev){
    const win=process.platform==='win32';
    const runtime=path.join(resources,'runtime');
    const vendor=dev?path.join(resources,'.cache','vendor'):path.join(runtime,'vendor');
    const python=dev?process.env.LUNARIA_PYTHON:path.join(runtime,win?'python/python.exe':'python/bin/python3.12');
    const ffmpeg=dev?process.env.LUNARIA_FFMPEG:path.join(runtime,win?'bin/ffmpeg.exe':'bin/ffmpeg');
    const script=path.join(resources,'media_backend/mediagrab/bridge.py');
    for(const file of [python,script,ffmpeg,path.join(vendor,'certifi/cacert.pem')]){
      if(!file || !fs.existsSync(file)) throw Error('未配置可选组件，仍可导入并播放本地音乐。');
    }
    const env={...process.env,MEDIAGRAB_DATA_DIR:data,MEDIAGRAB_DOWNLOAD_DIR:path.join(folder,'Downloads'),
      LUNARIA_NO_THUMBNAILS:"1",LUNARIA_VENDOR:vendor,LUNARIA_FFMPEG:ffmpeg,SSL_CERT_FILE:path.join(vendor,'certifi/cacert.pem'),
      PATH:path.dirname(ffmpeg)+path.delimiter+(win?process.env.PATH:'/usr/bin:/bin:/usr/sbin:/sbin')};
    delete env.PYTHONHOME;
    delete env.PYTHONPATH;
    this.child=spawn(python,['-IBSu','-X','utf8',script],{env,cwd:folder,windowsHide:true,stdio:['pipe','pipe','pipe']});
    let reason='';
    this.child.stderr.on('data',data=>{ reason=(reason+data).slice(-600); });
    const fail=error=>{
      this.closed=true;
      for(const req of this.pending.values())req.reject(Error('MediaGrab 启动或运行中断。'+(error?.message||reason)));
      this.pending.clear();
    };
    this.child.once('exit',()=>fail());
    this.child.once('error',fail);
    this.child.stdin.on('error',fail);
    readline.createInterface({input:this.child.stdout}).on('line',line=>{
      let msg;
      try{msg=JSON.parse(line);}catch{return;}
      const req=this.pending.get(msg.id);
      if(!req)return;
      this.pending.delete(msg.id);
      if(msg.error)req.reject(Error(msg.error));else req.resolve(msg.result);
    });
  }
  send(msg){
    if(this.closed)throw Error('MediaGrab 已关闭');
    this.child.stdin.write(JSON.stringify(msg)+'\n');
  }
  call(op,args){
    const id=++this.seq;
    let timer;
    return new Promise((resolve,reject)=>{
      this.pending.set(id,{op,resolve,reject});
      timer=setTimeout(()=>reject(Error('等待超时，请重试或使用其他来源。')),op==='analyze'?145000:30000);
      this.send({id,op,args});
    }).finally(()=>{clearTimeout(timer);this.pending.delete(id);});
  }
  discard(){
    for(const req of this.pending.values())if(req.op==='analyze')req.reject(Error('已停止识别'));
    if(!this.closed)this.send({op:'discard'});
  }
  stop(){
    if(this.closed)return;
    this.send({op:'stop'});
    this.closed=true;
    this.child.stdin.end();
    setTimeout(()=>{if(this.child.exitCode===null)this.child.kill();},1300).unref();
  }
}
module.exports=Engine;
