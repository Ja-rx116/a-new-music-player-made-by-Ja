// Render a small original crescent + eighth note mark directly to macOS icns.
const fs=require('node:fs'),z=require('node:zlib');
function int(n){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;}
const chunk=(type,data)=>{const b=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([int(data.length),b,int(z.crc32(b))]);};
function pixel(x,y){
 const u=Math.max(0,Math.abs(x-50)-24),v=Math.max(0,Math.abs(y-50)-24);
 if(u*u+v*v>18*18)return [0,0,0,0];
 const circle=(a,b,r)=>((x-a)**2+(y-b)**2<r*r);
 let c=[245-y*.43,190+y*.19,188+y*.53,255];
 if(circle(48,50,28)&&!circle(57,41,26))c=[255,249,221,255];
 if(circle(52,54,7)||(x>55&&x<59&&y>=31&&y<=54)||(x>=55&&x<70&&y>=34-(x-55)*.3&&y<42-(x-55)*.3))c=[124,86,110,255];
 for(const [a,b,s] of [[31,26,6],[73,57,5],[42,38,3]]){
   if(Math.sqrt(Math.abs(x-a)/s)+Math.sqrt(Math.abs(y-b)/(s*1.4))<1)c=[255,249,233,255];
 }
 return c;
}
function png(w){
 const hdr=Buffer.concat([int(w),int(w),Buffer.from([8,6,0,0,0])]);
 const buf=Buffer.alloc(w*(w*4+1));
 for(let i=0;i<w;i++)for(let j=0;j<w;j++){
  const p=[0,0,0,0],n=w>256?2:4;
  for(let a=0;a<n;a++)for(let b=0;b<n;b++){
   const c=pixel((j+(a+.5)/n)*100/w,(i+(b+.5)/n)*100/w);
   for(let k=0;k<4;k++)p[k]+=c[k];
  }
  if(p[3])for(let k=0;k<4;k++)buf[i*(4*w+1)+1+j*4+k]=Math.round(k===3?p[k]/(n*n):p[k]*255/p[3]);
 }
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',hdr),chunk('IDAT',z.deflateSync(buf)),chunk('IEND',Buffer.alloc(0))]);
}
function item(name,data){return Buffer.concat([Buffer.from(name),int(8+data.length),data]);}
fs.writeFileSync('assets/Lunaria.icns',item('icns',Buffer.concat(['icp4','icp5','icp6','ic07','ic08','ic09','ic10'].map((t,i)=>item(t,png(16<<i))))));

function ico(){
 const sizes=[16,24,32,48,64,128,256],images=sizes.map(png),header=Buffer.alloc(6+sizes.length*16);
 header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
 let offset=header.length;
 sizes.forEach((w,i)=>{
  const p=6+i*16;header[p]=header[p+1]=w%256;header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);
  header.writeUInt32LE(images[i].length,p+8);header.writeUInt32LE(offset,p+12);offset+=images[i].length;
 });
 return Buffer.concat([header,...images]);
}
fs.writeFileSync('assets/Lunaria.ico',ico());
