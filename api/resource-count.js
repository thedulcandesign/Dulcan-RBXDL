import {getResourceCount} from '../lib/resource-counter.js';
export default async function(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'GET required'});}
 const total=await getResourceCount();
 if(total===null)return res.status(503).json({total:null});
 return res.status(200).json({total});
}
