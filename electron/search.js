'use strict';
// Public search results only. Never use a search URL as a playable media URL.
const providers = {
  qq: {
    label:'QQ 音乐',
    page:q=>'https://y.qq.com/n/ryqq/search?w='+q,
    api:q=>['https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key='+q,
            'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=12&w='+q],
    rows:j=>j.data?.song?.itemlist || j.data?.song?.list,
    read:r=>[r.mid || r.songmid,r.name || r.songname,r.singer],
    link:id=>/^[\da-zA-Z]{6,32}$/.test(id) && 'https://y.qq.com/n/ryqq/songDetail/'+id
  },
  bili: {
    label:'哔哩哔哩',
    page:q=>'https://search.bilibili.com/all?keyword='+q,
    api:q=>['https://api.bilibili.com/x/web-interface/search/all/v2?keyword='+q,
            'https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword='+q],
    rows:j=>j.data?.result?.find(r=>r.result_type==='video')?.data || j.data?.result,
    read:r=>[r.bvid,r.title,r.author,r.typename],
    link:id=>/^BV[a-zA-Z0-9]{10}$/.test(id) && 'https://www.bilibili.com/video/'+id
  },
  netease: {
    label:'网易云音乐',
    page:q=>'https://music.163.com/#/search/m/?s='+q+'&type=1',
    api:q=>['https://music.163.com/api/search/get?s='+q+'&type=1&offset=0&limit=12'],
    rows:j=>j.result?.songs,
    read:r=>[r.id,r.name,r.artists || r.ar],
    link:id=>/^[1-9]\d{0,17}$/.test(id) && 'https://music.163.com/song?id='+id
  },
  douyin: {
    label:'抖音',
    page:q=>'https://www.douyin.com/search/'+q+'?type=video',
    api:q=>['https://www.douyin.com/aweme/v1/web/general/search/single/?search_channel=aweme_general&keyword='+q+'&count=10'],
    rows:j=>j.data?.map(r=>r.aweme_info).filter(Boolean),
    read:r=>[r.aweme_id,r.desc,r.author?.nickname],
    link:id=>/^\d{12,22}$/.test(id) && 'https://www.douyin.com/video/'+id
  }
};
const clean=s=>String(s??'').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/\s+/g,' ').trim().slice(0,180);
const norm=s=>clean(s).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function rank(key,query,rows) {
  const source=providers[key], needle=norm(query), matches=new Map();
  if(!needle) return [];
  const words=query.split(/[\s·—-]+/).map(norm).filter(Boolean);
  for(const [id,name,artist,category] of rows.slice(0,60)){
    const url=id && source.link(String(id));
    const title=clean(name), author=clean(Array.isArray(artist)?artist.map(a=>a.name).join(' / '):artist);
    if(!title || !url) continue;
    const t=norm(title),a=norm(author),both=t+a;
    const count=words.filter(w=>both.includes(w)).length;
    if(!both.includes(needle) && !(a+t).includes(needle) && (!count || count/words.length<0.65)) continue;
    // A short Latin name must match a whole word. Prefer music over reposts or streams.
    if(/^[a-z0-9]+$/.test(needle) && ![t,a,both,a+t].includes(needle) &&
       !(title+' '+author).toLowerCase().split(/[^a-z0-9]+/).includes(needle)) continue;
    if(/录屏|直播回放|游戏实况|美食测评|弹幕版|解说|教程/.test(title) && !/录屏|直播|游戏|弹幕|教程/.test(query)) continue;
    let score=(t===needle?100:t.includes(needle)?65:both===needle || a+t===needle?95:35)+count*10;
    if(a===needle)score+=19;
    if(key==='bili' && category){
      if(/音乐|演奏|翻唱|原创|MV|VOCALOID|电台/.test(category))score+=25;
      else if(!/音乐|演奏|歌曲|现场|翻唱|主题曲|片尾曲|OST|\bMV\b/i.test(title))continue;
    }
    if(/官方|完整版|original|\bmv\b/i.test(title)) score+=6;
    for(const tag of ['翻唱','伴奏','加速','教学','铃声','剪辑','remix','cover','合集','歌单','循环','现场']){
      if(t.includes(tag) && !needle.includes(tag)) score-=12;
    }
    if(!matches.has(url)||score>matches.get(url).score) matches.set(url,{key,title,author,url,score});
  }
  return [...matches.values()].sort((a,b)=>b.score-a.score).slice(0,2);
}
function provider(key,query) {
  if(!Object.hasOwn(providers,key)||typeof query!=='string'||!query.trim()||query.length>100) throw Error('请填写简短的歌名或歌手');
  return providers[key];
}
async function search(key, query, fetcher, signal) {
  const p=provider(key,query), q=encodeURIComponent(query.trim());
  let responded=false;
  for(const url of p.api(q)){
    if(signal.aborted) break;
    try{
      const res=await fetcher(url,{credentials:'omit',signal:AbortSignal.any([signal,AbortSignal.timeout(5500)]),redirect:'error',headers:{Accept:'application/json'}});
      if(!res.ok) continue;
      const body=await res.text();
      if(body.length>5e6) continue;
      // Keep long decimal video IDs intact when a server emits a JSON number.
      const data=JSON.parse(body.replace(/("aweme_id"\s*:\s*)(\d{16,22})\b/g,'$1"$2"'));
      const raw=p.rows(data);
      if(!Array.isArray(raw)) continue;
      responded=true;
      const items=rank(key,query,raw.filter(Boolean).map(p.read));
      if(items.length) return {items};
    } catch { /* Other providers can still finish. */ }
  }
  return {items:[],message:responded?'未找到匹配项':'暂不可用或需验证'};
}
module.exports={providers,provider,rank,search};
