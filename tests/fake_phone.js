/* 시험용 가짜 폰 · 가짜 쇼핑몰(window.__shop) · 가짜 구글 드라이브(window.__drive) — 앱에는 안 들어가요. 진짜 인터넷에는 접속하지 않아요 */
(()=>{const T0=Date.now();window.__net=[];window.__shop={};window.__lat=120;
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const D=window.__drive={files:{},seq:0,failUntil:0,deleted:[],log:[],onList:null,uploads:0};
window.__put=(id,name,content,ageDays)=>{const t=new Date(Date.now()-(ageDays||0)*864e5).toISOString();D.files[id]={id,name,content,createdTime:t,modifiedTime:t}};
async function drive(o){await wait(40);const m=o.method||'GET';const u=new URL(o.url);D.log.push([Date.now()-T0,m,u.pathname.replace('/drive/v3/','')+(u.searchParams.get('q')||'')]);
  if(Date.now()<D.failUntil)throw new Error('network down');
  const idm=u.pathname.match(/files\/([^/?]+)$/);const now=()=>new Date(Date.now()+(D.seq++)).toISOString();
  if(m==='GET'&&!idm){const q=u.searchParams.get('q')||'';let fs=Object.values(D.files);const eq=q.match(/name='([^']+)'/),ct=q.match(/name contains '([^']+)'/);
    if(eq)fs=fs.filter(f=>f.name===eq[1]);if(ct){fs=fs.filter(f=>f.name.includes(ct[1]));if(D.onList){const h=D.onList;D.onList=null;h()}}
    fs.sort((a,b)=>a.modifiedTime<b.modifiedTime?1:-1);return {status:200,headers:{},data:{files:fs.map(f=>({id:f.id,name:f.name,createdTime:f.createdTime,modifiedTime:f.modifiedTime,size:String((f.content||'').length)}))}}}
  if(m==='GET'){const f=D.files[idm[1]];if(!f)return {status:404,headers:{},data:'{}'};if(D.blank&&f.name==='archive-backup.json')return {status:200,headers:{},data:''};return {status:200,headers:{},data:o.responseType==='text'?f.content:(()=>{try{return JSON.parse(f.content)}catch(e){return f.content}})()}}
  if(m==='POST'){const id='n'+(++D.seq);D.files[id]={id,name:o.data.name,content:'',createdTime:now(),modifiedTime:now()};return {status:200,headers:{},data:{id}}}
  if(m==='PATCH'){const f=D.files[idm[1]];f.content=typeof o.data==='string'?o.data:JSON.stringify(o.data);f.modifiedTime=now();if(f.name==='archive-backup.json')D.uploads++;return {status:200,headers:{},data:{id:f.id,modifiedTime:f.modifiedTime}}}
  if(m==='DELETE'){D.deleted.push(D.files[idm[1]]?D.files[idm[1]].name:idm[1]);delete D.files[idm[1]];return {status:204,headers:{},data:''}}
  return {status:400,headers:{},data:''}}
async function handle(o){const u=new URL(o.url);if(u.hostname==='www.googleapis.com')return drive(o);
  const rec={t:Date.now()-T0,url:o.url,type:o.responseType||''};window.__net.push(rec);await wait(window.__lat);
  let v=window.__shop[o.url];if(typeof v==='function')v=v();if(v==='DOWN')throw new Error('timeout');
  if(v===undefined){if(o.responseType==='blob')return {status:200,url:o.url,headers:{'content-type':'image/png'},data:PNG};return {status:404,url:o.url,headers:{},data:'not found'}}
  if(typeof v==='number')return {status:v,url:o.url,headers:{},data:''};
  if(typeof v==='string')return {status:200,url:o.url,headers:{'content-type':'text/html; charset=utf-8'},data:v};
  return {url:o.url,headers:{},...v}}
const noop=new Proxy({},{get:(t,k)=>k==='then'?undefined:(k==='addListener'?()=>({remove(){}}):async()=>({}))});
const plugins={CapacitorHttp:{get:o=>handle({...o,method:'GET'}),request:o=>handle(o)},ArchiveGAuth:{silent:async()=>({token:'T'})},ArchiveScreen:{hideRecents:async o=>{(window.__recents=window.__recents||[]).push(o.on)}}};
window.ARCHIVE_GOOGLE_CLIENT='test-client';
window.Capacitor={isNativePlatform:()=>true,registerPlugin:n=>plugins[n]||noop,Plugins:{}};
})();
