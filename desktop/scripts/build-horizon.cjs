// Original Housekeeper backgrounds. Seeded, offline and generated once at build time.
// No photos, fonts, maps or external inputs. Run with node scripts/build-horizon.cjs.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
async function generate() {
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const page=await browser.newPage();
    const images=await page.evaluate(()=>{
      let seed=26834274;
      const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      const w=2880,h=1800,c=document.createElement('canvas');
      c.width=w;c.height=h;
      const g=c.getContext('2d',{alpha:false});
      const sky=g.createRadialGradient(2120,1560,180,2120,1560,2290);
      sky.addColorStop(0,'#193853');sky.addColorStop(.54,'#10182c');sky.addColorStop(1,'#050610');
      g.fillStyle=sky;g.fillRect(0,0,w,h);
      function disk(x,y,r,ink){g.fillStyle=ink;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()}
      for(let i=0;i<6300;i++){
        const x=rand()*w,y=rand()*h,r=.34+Math.pow(rand(),8)*1.6;
        if(r>1.83)disk(x,y,r*3.2,'#b6d9ff12');
        g.globalAlpha=.18+rand()*.64;
        disk(x,y,r,rand()>.79?'#ffe4bc':'#ccdefc');
      }
      g.globalAlpha=1;
      const snapshot=()=>c.toDataURL('image/webp',.94).split(',')[1];
      const stars=snapshot();
      const n=512,L=new Float32Array(n*n);
      for(let i=0;i<L.length;i++)L[i]=rand();
      function noise(x,y){
        const ix=Math.floor(x),iy=Math.floor(y),a=(iy&511)*512,b=((iy+1)&511)*512,j=ix&511,k=(ix+1)&511;
        let u=x-ix,v=y-iy;u=u*u*(3-2*u);v=v*v*(3-2*v);
        return (L[a+j]*(1-u)+L[a+k]*u)*(1-v)+(L[b+j]*(1-u)+L[b+k]*u)*v;
      }
      const field=(x,y)=>noise(x,y)*.47+noise(x*2.3,y*2.3)*.25+noise(x*5,y*5)*.14+noise(x*12,y*12)*.09+noise(x*29,y*29)*.05;
      const frame=g.getImageData(0,0,w,h),data=frame.data;
      const glow=[];
      for(let x=0;x<w;x++){
        const a=(x-1860)/w;
        const horizon=560+1190*a*a-140*a;
        const sun=Math.exp(-((x-2420)**2)/550000);
        for(let y=0;y<h;y++){
          const i=(y*w+x)*4,d=y-horizon;
          if(d<0){
            const haze=Math.exp(d/96)*(1+.9*sun),rim=Math.exp(d/12);
            data[i]+=10*haze+17*rim;data[i+1]+=27*haze+42*rim;data[i+2]+=51*haze+75*rim;
            continue;
          }
          const b=Math.sqrt((d+7)/h),u=x/(330+100*b)+b*2,v=b*8;
          const p=field(u,v),land=field(u+1.1*p,v+.8*p);
          const swirl=field(u*1.8,v*1.5+3*p);
          const cloud=Math.max(0,swirl-.51)**1.8*290*(.3+sun*.8);
          const sea=land>.47?2:9;
          const dusk=(.25+sun*.45)*Math.exp(-d/800);
          const rim=Math.exp(-d/6),air=Math.exp(-d/95)*(1+.4*sun);
          data[i]=5+land*6+cloud+air*16+rim*65;
          data[i+1]=10+sea+cloud+air*65+dusk*20+rim*85;
          data[i+2]=23+sea+cloud+air*112+dusk*32+rim*95;
          if(land>.465&&land<.56&&d>32&&noise(24*u,24*v)>.6&&rand()<.022&&swirl<.60){
            glow.push([x,y,.3+rand()*b*1.8]);
          }
        }
      }
      g.putImageData(frame,0,0);
      for(const [x,y,r] of glow){
        disk(x,y,6*r,'#ffab4b08');disk(x,y,2.3*r,'#ffa35323');disk(x,y,r,'#ffda91bc');
      }
      return {stars,horizon:snapshot()};
    });
    for(const [name,encoded] of Object.entries(images))fs.writeFileSync(path.resolve(__dirname,'../assets/yu/'+name+'.webp'),Buffer.from(encoded,'base64'));
  } finally { await browser.close() }
}
generate().catch(e=>{console.error(e);process.exitCode=1});

