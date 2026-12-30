'use strict';
// Local browser transport. Expose the generated page and opaque media handles only.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {randomBytes}=require('node:crypto');
const types={mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',flac:'audio/flac',oga:'audio/ogg',ogg:'audio/ogg',opus:'audio/ogg',webm:'video/webm',mp4:'video/mp4',mov:'video/quicktime',m4v:'video/mp4',aac:'audio/aac',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp'};
const api=new Set(['profile','login','wall','search','openSite','resetSearch','folder','import','reveal','save','library','analyze','health','state','download','clear','cancel']);
const key=()=>randomBytes(32).toString('hex');
function serveFile(req,res,file){
  const stats=fs.lstatSync(file);
  if(!stats.isFile() || !stats.size)return res.writeHead(404).end();
  let start=0,end=stats.size-1,code=200;
  const head={'Content-Type':types[path.extname(file).slice(1).toLowerCase()]||'application/octet-stream','Accept-Ranges':'bytes'};
  if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    const invalid=()=>res.writeHead(416,{'Content-Range':'bytes */'+stats.size}).end();
    if(!m||!(m[1]||m[2]))return invalid();
    if(m[1]){
      start=Number(m[1]);
      if(m[2])end=Math.min(end,Number(m[2]));
    }else start=Math.max(0,stats.size-Number(m[2]));
    if(start>end || !Number.isSafeInteger(start))return invalid();
    code=206;head['Content-Range']='bytes '+start+'-'+end+'/'+stats.size;
  }
  head['Content-Length']=end-start+1;
  res.writeHead(code,head);
  if(req.method==='HEAD')return res.end();
  const stream=fs.createReadStream(file,{start,end});
  res.on('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy()).pipe(res);
}
async function listen({html,rpc,port=4189}){
  const session=key(),files=new Map(),paths=new Map();
  let host;
  function media(url){
    if(!url)return null;
    const file=fileURLToPath(url);
    if(!paths.has(file)){
      const handle='/media/'+key();files.set(handle,file);paths.set(file,handle);
    }
    return paths.get(file);
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Referrer-Policy','no-referrer');
    const deny=()=>res.writeHead(403).end('Forbidden');
    const json=object=>{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(object));};
    if(req.headers.host!==host)return deny();
    try{
      if(['GET','HEAD'].includes(req.method)){
        if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(req.method==='GET'?html:undefined);
        if(req.url==='/favicon.ico')return res.writeHead(204).end();
        if(files.has(req.url) && !['cross-site','same-site'].includes(req.headers['sec-fetch-site']))return serveFile(req,res,files.get(req.url));
        return res.writeHead(404).end();
      }
      if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!=='http://'+host||
          req.headers['x-lunaria']!==session||req.headers['content-type']!=='application/json')return deny();
      let size=0,body=[];
      for await(const b of req){
        size+=b.length;if(size>8*1024*1024)return res.writeHead(413).end();
        body.push(b);
      }
      const {op,args}=JSON.parse(Buffer.concat(body).toString('utf8'));
      if(!api.has(op))return deny();
      let data=await rpc(op,args);
      if(op==='profile')data={...data,wall:media(data.wall)};
      if(op==='wall'&&data){const file=fileURLToPath(data);paths.delete(file);data=media(data);}
      if(op==='library')data={...data,tracks:data.tracks.map(t=>({...t,url:media(t.url)}))};
      if(op==='folder'&&data){
        for(const [id,file] of files)if(!/\.(?:jpg|png|webp|gif|jpeg)$/i.test(file)){paths.delete(file);files.delete(id);}
      }
      json({ok:true,data});
    }catch(err){
      if(res.headersSent)res.destroy();
      else if(req.method==='POST')json({ok:false,error:err.message});
      else res.writeHead(404).end();
    }
  });
  await new Promise((resolve,reject)=>{
    function onError(e){
      if(e.code==='EADDRINUSE'&&port){port=0;server.listen(0,'127.0.0.1');}else reject(e);
    }
    server.on('error',onError);
    server.once('listening',()=>{server.off('error',onError);resolve();});
    server.listen(port,'127.0.0.1');
  });
  host='127.0.0.1:'+server.address().port;
  return {url:'http://'+host+'/#session='+session,close(){server.close();server.closeAllConnections();files.clear();paths.clear();}};
}
module.exports={listen};
