// Optional offline experiment. Run from the project root with a local Transformers.js installation.
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const base=process.argv[2];
const cli=(...args)=>JSON.parse(execFileSync('./target/release/uth',['--json',...args],{encoding:'utf8'}));
const cases=JSON.parse(readFileSync(process.env.CASES || 'experiments/queries.json','utf8'));
const docs=cli('list');
const lists=cases.map(([raw,translated])=>[raw,translated].map(s=>cli('search',s,'--limit','10').map(x=>x.id)));
const score=(label,results)=>{
 const positive=cases.flatMap((c,i)=>c[2]==='NONE'?[]:[i]);
 const missed=k=>positive.filter(i=>!results[i].slice(0,k).includes(cases[i][2]));
 console.log(label,'n',positive.length,'@1',positive.length-missed(1).length,'@3',positive.length-missed(3).length,'misses',missed(3).map(i=>cases[i][0]));
 for(const [i,c] of cases.entries())if(c[2]==='NONE')console.log('No dedicated skill expected:',c[0],results[i].slice(0,3));
}
console.log(docs.length,'catalog entries');
score('Raw',lists.map(x=>x[0]));
score('Rephrased',lists.map(x=>x[1]));
if(!base)process.exit(0);
const local=createRequire(resolve(base,'package.json'));
const {env,pipeline}=await import(local.resolve('@huggingface/transformers'));
env.allowRemoteModels=false;
env.localModelPath=resolve(base,'node_modules/@huggingface/transformers/.cache')+'/';
env.useFSCache=false;
const start=performance.now();
const encode=await pipeline('feature-extraction','Xenova/multilingual-e5-small',{dtype:'q8',local_files_only:true,session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
const embed=async s=>(await encode(s,{pooling:'mean',normalize:true})).tolist()[0];
const load=performance.now();
const vectors=[];
for(const doc of docs)vectors.push(await embed('passage: '+doc.id+' '+doc.description));
const indexed=performance.now();
const semantic=[];
for(const [q] of cases){
 const v=await embed('query: '+q);
 semantic.push(vectors.map((a,i)=>[docs[i].id,a.reduce((s,x,j)=>s+x*v[j],0)]).sort((a,b)=>b[1]-a[1]).slice(0,10).map(x=>x[0]));
}
console.log('ms load/index/mean query',load-start,indexed-load,(performance.now()-indexed)/cases.length);
score('E5',semantic);
function fuse(...rows){
 const scores=new Map();
 for(const row of rows)row.forEach((id,i)=>scores.set(id,(scores.get(id)||0)+1/(61+i)));
 return [...scores].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
}
score('Raw + E5',semantic.map((r,i)=>fuse(lists[i][0],r)));
score('Rephrased + E5',semantic.map((r,i)=>fuse(lists[i][1],r)));
