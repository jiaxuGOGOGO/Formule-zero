const fs=require('fs');
const ev=(t,type,code)=>({tick:t,type,code});
const C={
 A_W:[ev(0,'keydown','KeyW')],
 B_W_S_W:[ev(0,'keydown','KeyW'),ev(100,'keyup','KeyW'),ev(100,'keydown','KeyS'),ev(160,'keyup','KeyS'),ev(160,'keydown','KeyW')],
 C_W_S_W2:[ev(0,'keydown','KeyW'),ev(110,'keyup','KeyW'),ev(110,'keydown','KeyS'),ev(190,'keyup','KeyS'),ev(190,'keydown','KeyW')],
 D_S_early:[ev(0,'keydown','KeyW'),ev(60,'keyup','KeyW'),ev(60,'keydown','KeyS'),ev(120,'keyup','KeyS'),ev(120,'keydown','KeyW')],
 E_Wshift:[ev(0,'keydown','KeyW'),ev(0,'keydown','ShiftLeft')],
};
for(const k of Object.keys(C)) fs.writeFileSync('t023_cand_'+k+'.jsonl',C[k].map(e=>JSON.stringify(e)).join('\n')+'\n');
