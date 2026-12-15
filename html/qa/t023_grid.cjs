const fs=require('fs');const d=process.argv[2];
let n=0;const list=[];
for(let a=10;a<=110;a+=10)for(let L=20;L<=260;L+=20){const b=a+L;if(b>580)continue;
 const f=d+'/g_'+a+'_'+b+'.jsonl';
 fs.writeFileSync(f,[{tick:0,type:'keydown',code:'KeyW'},{tick:a,type:'keydown',code:'KeyS'},{tick:b,type:'keyup',code:'KeyS'}].map(e=>JSON.stringify(e)).join('\n')+'\n');list.push(f);}
fs.writeFileSync(d+'/list.txt',list.join('\n')+'\n');console.log(list.length);
