const KEY='rbxdl:resources:loaded:v1';
async function command(op){
 const raw=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
 if(!raw||!token)return null;
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!url.hostname.endsWith('.upstash.io'))throw Error('Invalid counter database configuration');
 const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify([op,KEY]),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(1800)});
 if(!response.ok)throw Error('Counter storage unavailable');
 const j=await response.json();
 if(j.error)throw Error('Counter command failed');
 if(j.result===null&&op==='GET')return 0;
 const n=Number(j.result);
 if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid counter response');
 return n;
}
export async function incrementResourceCount(){
 try{return await command('INCR');}catch{console.warn('resource_counter_increment_failed');return null;}
}
export async function getResourceCount(){
 try{return await command('GET');}catch{return null;}
}
