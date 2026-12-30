const test=require('node:test');
const assert=require('node:assert/strict');
const {search,rank,provider}=require('../electron/search');
const payloads={
 qq:{data:{song:{itemlist:[{mid:'003Test001',name:'浅海',singer:'小风'}]}}},
 netease:{result:{songs:[{id:111,name:'浅海',ar:[{name:'小风'}]}]}},
 bili:{data:{result:[{result_type:'video',data:[{bvid:'BV1234567890',title:'<em>浅海</em> 小风 现场',author:'测试'}]}]}},
 douyin:{data:[{aweme_info:{aweme_id:'7700000000000000001',desc:'浅海 小风',author:{nickname:'小风'}}}]}
};
const key='浅海 小风';
function lookup(k,payload){
 return search(k,key,async()=>({ok:true,text:async()=>JSON.stringify(payload).replace('"7700000000000000001"','7700000000000000001')}),new AbortController().signal);
}
test('4 sources yield canonical detail paths and keep 64 bit IDs',async()=>{
 const data=await Promise.all(Object.keys(payloads).map(k=>lookup(k,payloads[k])));
 assert.deepEqual(data.flatMap(d=>d.items.map(i=>i.url)),['https://y.qq.com/n/ryqq/songDetail/003Test001','https://music.163.com/song?id=111','https://www.bilibili.com/video/BV1234567890','https://www.douyin.com/video/7700000000000000001']);
});
test('title and author, deduplication, limits and rejection of malformed IDs',()=>{
 const rows=[['1','浅海 翻唱','小风'],['2','浅海','小风'],[2,'浅海','小风'],[3,'浅海伴奏','小风'],[4,'风中','小风'],['5&query=1','浅海','小风']];
 const items=rank('netease',key,rows);
 assert.equal(items.length,2);assert.equal(items[0].url,'https://music.163.com/song?id=2');
 assert.notEqual(items[0].url,items[1].url);
 assert.equal(rank('netease','未知歌曲',rows).length,0);
});
test('refusal, invalid payload and aborted requests are independent',async()=>{
 const res=await Promise.all([lookup('bili',{code:-412}),lookup('qq',payloads.qq),lookup('douyin',{data:[]})]);
 assert.deepEqual(res.map(r=>r.items.length),[0,1,0]);
 assert.throws(()=>provider('constructor','example'));
 const stopped=await search('qq','例子',()=>{throw Error('unexpected');},AbortSignal.abort());
 assert.equal(stopped.items.length,0);
});
test('folder isolation, metadata, escaped paths and collision-safe imports',async t=>{
 const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),lib=require('../electron/library');
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'lunaria-spec-'));
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const folder=await lib.prepare(path.join(base,'音乐'));
 const src=path.join(base,'片段 #1.mp3');
 await fs.writeFile(src,'fixture1');await lib.copyMusic([src],folder);
 await fs.writeFile(src,'fixture2');await lib.copyMusic([src],folder);
 assert.equal(await fs.readFile(path.join(folder,'Tracks','片段 #1.mp3'),'utf8'),'fixture1');
 const id='Tracks/片段 #1.mp3';
 await lib.write(path.join(folder,'Lunaria.json'),{playlists:[{name:'甲',trackIds:[id]}],songs:{[id]:{favorite:true}}});
 const result=await lib.library(folder);
 assert.equal(result.tracks.length,2);
 assert.ok(result.tracks.find(t=>t.id===id).favorite);
 assert.ok(result.tracks[0].url.includes('%23'));
 assert.deepEqual(result.playlists[0].trackIds,[id]);
});

test('avoid unrelated substrings, gaming, replay recordings and unrequested variants',()=>{
 const rows=[['BV1234567890','Rain · 直播录屏','电台','日常'],['BV1234567891','Rainbow','奇迹','音乐综合'],['BV1234567892','Rain · 钢琴','音乐','演奏'],['BV1234567893','Rain','演奏','MV']];
 assert.deepEqual(rank('bili','rain',rows).map(i=>i.title),['Rain','Rain · 钢琴']);
});
