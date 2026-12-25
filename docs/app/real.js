/* =====================================================================
   아카이브 · 실제 앱 동작 (저장 · 링크 읽기 · 재고 확인 · 백업 · 뒤로가기)
   index.html의 화면 코드 위에 얹혀서 동작해요.
   ===================================================================== */
(function(){
"use strict";
const CAP=window.Capacitor;
const NATIVE=!!(CAP&&CAP.isNativePlatform&&CAP.isNativePlatform());
const plug=n=>{try{return CAP&&CAP.registerPlugin?CAP.registerPlugin(n):(CAP&&CAP.Plugins&&CAP.Plugins[n])}catch(e){return null}};
const Http=NATIVE?plug("CapacitorHttp"):null;
const FS=NATIVE?plug("Filesystem"):null;
const Share=NATIVE?plug("Share"):null;
const AppP=NATIVE?plug("App"):null;
window.ARCHIVE_NATIVE=NATIVE;

/* ---------- 1) 저장: IndexedDB ---------- */
const DBN="archive",VER=1;let db=null;
function openDB(){return new Promise((ok,no)=>{const r=indexedDB.open(DBN,VER);
  r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains("items"))d.createObjectStore("items",{keyPath:"id"});if(!d.objectStoreNames.contains("photos"))d.createObjectStore("photos");if(!d.objectStoreNames.contains("meta"))d.createObjectStore("meta")};
  r.onsuccess=()=>{const d=r.result;d.onclose=()=>{if(db===d)db=null};ok(d)};r.onerror=()=>no(r.error)})}
const tx=(st,mode)=>db.transaction(st,mode);
const reqP=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const dbReady=async()=>{if(!db)db=await openDB()};
const getAll=async st=>{await dbReady();return reqP(tx(st,"readonly").objectStore(st).getAll())};
const getKeys=async st=>{await dbReady();return reqP(tx(st,"readonly").objectStore(st).getAllKeys())};
const getOne=async(st,k)=>{await dbReady();return reqP(tx(st,"readonly").objectStore(st).get(k))};

/* all=true: 글자를 하나도 빼지 않고 봐요 (동기화에서 바뀐 게 있나 볼 때) · 기본은 사진 번호용이라 긴 글은 띄엄띄엄 봐요 */
function hashStr(s,all){let h1=0xdeadbeef,h2=0x41c6ce57;const step=all?1:Math.max(1,Math.floor(s.length/4000));
  for(let i=0;i<s.length;i+=step){const c=s.charCodeAt(i);h1=Math.imul(h1^c,2654435761);h2=Math.imul(h2^c,1597334677)}
  h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
  return "p"+s.length.toString(36)+"_"+(4294967296*(2097151&h2)+(h1>>>0)).toString(36)}
const photoKey=new Map();            /* dataURL → 저장 키 */
const knownPhotos=new Set();         /* DB에 이미 있는 사진 키 */
const savedJson=new Map();           /* 아이템 id → 마지막 저장 JSON */
const PF=["photo","chartImg","cut","receipt"];
function toRef(u){if(typeof u!=="string"||!u.startsWith("data:"))return u;let k=photoKey.get(u);if(!k){k=hashStr(u);photoKey.set(u,k)}return "idb:"+k}
function packItem(it){const o=JSON.parse(JSON.stringify(it,(k,v)=>k==="photo"||k==="chartImg"?undefined:k==="photos"?undefined:v));
  PF.forEach(f=>{if(it[f])o[f]=toRef(it[f])});if(Array.isArray(it.photos))o.photos=it.photos.map(toRef);return o}
let saving=null,again=false;
/* 저장된 기록을 다 읽기 전에는 저장하지 않아요: 덜 읽은 목록으로 저장하면 아직 안 읽은 옷이 '지운 옷'으로 처리돼요 */
let loaded=false,loadBad=false,loadedOk;const loadedP=new Promise(ok=>{loadedOk=ok});const setLoaded=()=>{loaded=true;loadedOk()};
let reopened=0;
async function persist(){if(!loaded){if(loadBad&&typeof toast==="function")toast("기록을 읽지 못해서 저장도 멈췄어요 · 앱을 완전히 닫았다가 다시 열어 주세요");return}if(saving){again=true;return saving}
  /* 먼저 한 박자 쉬어요: 저장이 바로 실패하면 'saving' 표시가 영영 안 지워져서 그 뒤 저장이 모두 멈췄어요 */
  saving=(async()=>{await null;try{
    await dbReady();
    const t=tx(["items","photos"],"readwrite"),IS=t.objectStore("items"),PS=t.objectStore("photos");
    /* '저장됨' 표시는 저장이 실제로 끝난 뒤에만 남겨요 (저장 공간이 꽉 차서 실패하면 다음에 다시 저장) */
    const ids=new Set(),doneJ=[],doneK=new Set(),gone=[];
    for(const it of ITEMS){ids.add(it.id);const o=packItem(it);const j=JSON.stringify(o);if(savedJson.get(it.id)!==j){IS.put(o);doneJ.push([it.id,j])}
      const urls=[...PF.map(f=>it[f]),...(it.photos||[])].filter(u=>typeof u==="string"&&u.startsWith("data:"));
      for(const u of urls){const k=photoKey.get(u)||hashStr(u);photoKey.set(u,k);if(!knownPhotos.has(k)&&!doneK.has(k)){PS.put(u,k);doneK.add(k)}}}
    for(const id of [...savedJson.keys()])if(!ids.has(id)){IS.delete(id);gone.push(id)}
    await new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=()=>no(t.error);t.onabort=()=>no(t.error)});
    doneJ.forEach(([id,j])=>savedJson.set(id,j));doneK.forEach(k=>knownPhotos.add(k));gone.forEach(id=>savedJson.delete(id));reopened=0;
  }catch(e){console.warn("save failed",e);
    /* 저장소 연결이 끊긴 경우: 다시 열어서 한 번 더 저장해요 */
    if(e&&e.name==="InvalidStateError"&&!reopened){reopened=1;db=null;again=true}
    else if(typeof toast==="function")toast("저장 중 문제가 생겼어요 · 저장 공간을 확인해 주세요")}
  finally{saving=null;if(again){again=false;persist()}}})();return saving}
let tmr=0;
window.archivePersist=persist;

async function cleanupPhotos(){try{const keys=await getKeys("photos");
  /* 번호(idb:)만 남은 사진은 이번에 못 읽었을 뿐 쓰는 사진이에요 → 지우지 않아요 */
  const used=new Set();for(const it of ITEMS){[...PF.map(f=>it[f]),...(it.photos||[])].forEach(u=>{if(typeof u!=="string")return;if(u.startsWith("data:"))used.add(photoKey.get(u)||hashStr(u));else if(u.startsWith("idb:"))used.add(u.slice(4))})}
  const t=tx("photos","readwrite");keys.forEach(k=>{if(!used.has(k)){t.objectStore("photos").delete(k);knownPhotos.delete(k)}})}catch(e){}}

async function load(){
  try{db=await openDB()}catch(e){console.warn(e);loadBad=true;toast("기록 저장소를 열지 못했어요");return}
  /* 한 번 못 읽으면 저장소를 다시 열어서 한 번 더 */
  const twice=async f=>{try{return await f()}catch(e){console.warn(e);await new Promise(r=>setTimeout(r,300));try{db=await openDB()}catch(x){}return await f()}};
  let seeded,rows,keys;
  try{seeded=await twice(()=>getOne("meta","seeded"));if(seeded){rows=await twice(()=>getAll("items"));keys=await twice(()=>getKeys("photos"))}}
  catch(e){loadBad=true;toast("기록을 읽지 못했어요 · 앱을 완전히 닫았다가 다시 열어 주세요");throw e}
  if(!seeded){setLoaded();await persist();await reqP(tx("meta","readwrite").objectStore("meta").put(Date.now(),"seeded"));return}
  keys.forEach(k=>knownPhotos.add(k));
  const cache=new Map();const res=async v=>{if(typeof v!=="string"||!v.startsWith("idb:"))return v;const k=v.slice(4);if(!cache.has(k)){let d=null;try{d=await twice(()=>getOne("photos",k))}catch(e){/* 사진 하나를 못 읽어도 옷 기록은 모두 보여요 */}cache.set(k,d||v);if(d)photoKey.set(d,k)}return cache.get(k)}; /* 이 기기에 아직 없는 사진은 번호(idb:)를 그대로 둬요 → 동기화 때 드라이브에서 받아요 */
  const out=[];
  for(const r of rows){savedJson.set(r.id,JSON.stringify(r));const it={...r};for(const f of PF)if(it[f])it[f]=await res(it[f]);if(Array.isArray(it.photos))it.photos=(await Promise.all(it.photos.map(res))).filter(Boolean);out.push(it)}
  const order=(await getOne("meta","order").catch(()=>null))||[];const pos=new Map(order.map((id,i)=>[id,i]));
  out.sort((a,b)=>(pos.has(a.id)?pos.get(a.id):-1)-(pos.has(b.id)?pos.get(b.id):-1));
  ITEMS.splice(0,ITEMS.length,...out);setLoaded();
  if(typeof renderPins==="function")renderPins();if(typeof updateCounts==="function")updateCounts();
  cleanupPhotos();
}
/* 순서도 저장 */
const _persist=persist;
async function persistAll(){await _persist();if(!loaded)return;try{await reqP(tx("meta","readwrite").objectStore("meta").put(ITEMS.map(x=>x.id),"order"))}catch(e){}}
function hook(name){const f=window[name];if(typeof f!=="function")return;window[name]=function(){const r=f.apply(this,arguments);clearTimeout(tmr);tmr=setTimeout(persistAll,250);return r}}
["renderPins","updateCounts","openDetail","closeEd","closeRec","closeDetail"].forEach(hook);
document.addEventListener("visibilitychange",()=>{if(document.hidden)persistAll()});
window.addEventListener("pagehide",()=>persistAll());

/* ---------- 2) 링크 읽기 (앱에서만) ---------- */
/* 정체를 숨기지 않아요: 브라우저 정보 뒤에 '아카이브 앱 · 개인 기록용 · 안내 페이지'를 붙여서 쇼핑몰이 누가 읽는지 알 수 있게 */
const UA_ID=" ArchiveApp/1.0 (personal record app; +https://saw94738617-sys.github.io/archive-app/)";
const UA="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36"+UA_ID;
const UA_PC="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"+UA_ID;
const uaFor=u=>/musinsa\.com|onelink\.me|page\.link|app\.link/i.test(u)?UA_PC:UA;
getText.last={};
/* 쇼핑몰이 '요청이 너무 많다'(429)고 하면 그 쇼핑몰은 정해 준 시간(없으면 1시간) 동안 쉬어요 */
function pauseStore(){try{return JSON.parse(localStorage.getItem("archive-hostpause")||"{}")}catch(e){return {}}}
function pauseHost(h,ms){if(!h)return;const o=pauseStore();o[h.replace(/^www\./,"")]=Date.now()+ms;try{localStorage.setItem("archive-hostpause",JSON.stringify(o))}catch(e){}}
function hostPaused(h){const t=pauseStore()[String(h||"").replace(/^www\./,"")]||0;return t>Date.now()?t-Date.now():0}
window.archivePause={pauseHost,hostPaused};window.archiveGetText=(u)=>getText(u);
/* 폰은 암호화 안 된 http:// 접속을 막아요 → 같은 주소를 https://로 읽어요 */
/* 단, https를 아예 안 받는 쇼핑몰(https로 가면 http로 돌려보냄)은 기억해 두고 http로 읽어요 (읽기만 · 로그인 · 개인정보는 안 보냄) */
function httpOnlySet(){try{return new Set(JSON.parse(localStorage.getItem("archive-httponly")||"[]"))}catch(e){return new Set()}}
function markHttpOnly(h){if(!h)return;const s=httpOnlySet();if(s.has(h))return;s.add(h);try{localStorage.setItem("archive-httponly",JSON.stringify([...s].slice(-200)))}catch(e){}}
const hostOf=u=>{try{return new URL(u).hostname}catch(e){return ""}};
const toHttps=u=>{u=String(u||"");const h=hostOf(u);if(h&&httpOnlySet().has(h))return u.replace(/^https:\/\//i,"http://");return /^http:\/\//i.test(u)?"https://"+u.slice(7):u};
/* https 주소가 같은 쇼핑몰의 http 주소로 돌려보내면 → 그 쇼핑몰은 http만 쓰는 곳 */
function httpBounce(url,r){if(!/^https:/i.test(url)||!r||r.status<300||r.status>=400)return "";const loc=hdrOf(r,"location");if(!loc)return "";const to=absUrl(loc,url);
  if(/^http:\/\//i.test(to)&&hostOf(to).replace(/^www\.|^m\./,"")===hostOf(url).replace(/^www\.|^m\./,"")){markHttpOnly(hostOf(url));markHttpOnly(hostOf(to));return to}return ""}
/* https 보안 인증서가 쇼핑몰 주소와 다르면(호스팅 업체 이름으로 된 인증서 등) → 그 쇼핑몰은 https를 제대로 안 받는 곳 → http로 */
const CERT_ERR=/not verified|certificate|SSLHandshake|SSLPeerUnverified|CertPathValidator|Trust anchor|hostname.*mismatch|ERR_CERT/i;
function certFallback(url,e){if(!/^https:/i.test(url)||!CERT_ERR.test(String(e&&e.message||e)))return "";const h=hostOf(url);if(!h||httpOnlySet().has(h))return "";markHttpOnly(h);return "http://"+String(url).slice(8)}
window.archiveHttpOnly={httpOnlySet,markHttpOnly,toHttps,httpBounce:(u,r)=>httpBounce(u,r),certFallback:(u,e)=>certFallback(u,e)};
/* 앱이 쓰는 공개 서비스(업데이트 · 환율 · 드라이브)는 쇼핑몰이 아니라서 쇼핑몰 규칙을 묻지 않아요 */
const SERVICE=/(^|\.)(github\.com|githubusercontent\.com|frankfurter\.app|frankfurter\.dev|googleapis\.com|jsdelivr\.net)$/i;
const ruleErr=(m,k)=>{const e=new Error(m);e[k||"noFetch"]=true;return e};
/* 같은 쇼핑몰에는 정해진 시간에 한 번만 (옷이 많아져도 쇼핑몰에 부담 · 차단 안 되게) */
async function turn(k,ms){const now=Date.now(),next=Math.max(now,(getText.last[k]||0)+ms);getText.last[k]=next;if(next>now)await new Promise(r=>setTimeout(r,next-now))}
function pausedCheck(h){const pz=hostPaused(h);if(pz)throw ruleErr("쇼핑몰이 잠깐 쉬어 달래요 · "+Math.ceil(pz/60000)+"분 뒤 다시","paused")}
/* '요청이 너무 많다'고 하면 정해 준 시간만큼 쉬어요 */
function tooBusy(r,h){if(r.status===429||r.status===503&&hdrOf(r,"retry-after")){const ra=parseInt(hdrOf(r,"retry-after"),10);pauseHost(h,(ra>0&&ra<86400?ra:3600)*1000);throw ruleErr("쇼핑몰이 잠깐 쉬어 달래요(HTTP "+r.status+") · 나중에 다시","paused")}}
/* 쇼핑몰에 접속하기 전에 꼭 여기서 물어봐요: 큰 플랫폼 · 구글 · 쉬는 중 · robots.txt · 약관 (안 되면 이유와 함께 멈춤)
   how: page 보통 페이지(약관까지) · home 첫 화면(금지로 아는 곳은 안 열어요) · rule 약관을 확인하는 중(약관은 건너뜀) · robots robots.txt 자체 · img 사진 */
async function askRules(u,how){
  if(noFetch(u.href)||GSEARCH.test(u.hostname))throw ruleErr("이 쇼핑몰은 앱이 읽지 않는 곳이에요");
  if(SHORT.test(u.hostname))throw ruleErr("공유 링크는 진짜 주소로 바꾼 뒤 읽어요");
  pausedCheck(u.hostname);if(how==="robots")return null;
  const rr=await robotsRules(u.origin);if(!robotsOk(rr,u.pathname+u.search))throw ruleErr("robots.txt로 프로그램 접근을 막아 둔 주소예요");
  if(how==="rule")return rr;
  const t=how==="page"&&Http?await termsOf(u.origin):termsNow(u.origin);
  if(t&&t.result==="ban")throw ruleErr("약관에서 앱이 자동으로 읽는 걸 막아 둔 쇼핑몰이에요");
  return rr}
async function getText(url,ua,rule){
  url=toHttps(url);
  if(window.__testPages&&url in window.__testPages){const v=window.__testPages[url];if(v===null)throw new Error("404");return v}
  /* 모든 쇼핑몰 주소는 규칙이 허용할 때만 읽어요 (검색 · 첫 화면 · 사이트맵 · 상품 페이지 모두) */
  let u0=null;try{u0=new URL(url)}catch(e){throw new Error("주소가 올바르지 않아요")}
  const host=u0.hostname,shop=!SERVICE.test(host),how=/^\/robots\.txt$/i.test(u0.pathname)?"robots":rule?"rule":u0.pathname==="/"&&!u0.search?"home":"page";let gap=1200;
  if(shop){const rr=await askRules(u0,how);if(rr&&rr.delay)gap=Math.max(gap,rr.delay*1000)}
  await turn(host,gap);if(shop)pausedCheck(host);
  if(Http){let r;try{r=await Http.get({url,headers:{"User-Agent":ua||uaFor(url),"Accept":"text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8","Accept-Language":"ko-KR,ko;q=0.9,ja;q=0.7,en;q=0.6"},responseType:"text",connectTimeout:15000,readTimeout:20000})}
      catch(e){const to=certFallback(url,e);if(to)return await getText(to,ua,rule);throw e}
    tooBusy(r,host);
    if(r.status>=400){const e=new Error("HTTP "+r.status);e.status=r.status;throw e}
    {const to=httpBounce(url,r);if(to)return await getText(to,ua,rule)}
    /* 주소가 다른 곳으로 넘어갔으면 도착한 곳도 같은 규칙으로 확인 · 안 되면 받은 내용은 버려요 */
    if(shop&&r.url&&r.url!==url){let f=null;try{f=new URL(r.url)}catch(e){}if(f&&/^https?:$/.test(f.protocol))await askRules(f,how)}
    {const txt=typeof r.data==="string"?r.data:JSON.stringify(r.data);const cs=legacyCharset(hdrOf(r,"content-type"),txt);
      /* 오래된 국내 · 일본 쇼핑몰(EUC-KR · Shift_JIS 등)은 글자가 깨져 들어와요 → 같은 페이지를 바이트로 다시 받아 그 문자셋으로 읽어요 */
      if(cs){try{await turn(host,gap);const r2=await Http.get({url:r.url||url,headers:{"User-Agent":ua||uaFor(url)},responseType:"blob",connectTimeout:15000,readTimeout:20000});const b64=typeof r2.data==="string"?r2.data.replace(/^data:[^,]+,/,""):"";if(b64){const bin=atob(b64);const a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new TextDecoder(cs).decode(a)}}catch(e){}}
      return txt}}
  const r=await fetch(url);if(!r.ok)throw new Error("HTTP "+r.status);const buf=await r.arrayBuffer();const u8=new TextDecoder("utf-8").decode(buf);const cs=legacyCharset(r.headers.get("content-type"),u8);if(cs){try{return new TextDecoder(cs).decode(buf)}catch(e){}}return u8}
/* 페이지 문자셋 알아내기: 헤더 · <meta charset> 에 EUC-KR · CP949 · Shift_JIS · EUC-JP 가 있으면 그 이름 (UTF-8이면 "") */
function legacyCharset(ct,txt){const m=String(ct||"").match(/charset=["']?([\w-]+)/i)||String(txt||"").slice(0,6000).match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i);if(!m)return "";const c=m[1].toLowerCase();
  if(/^(euc-kr|ks_c_5601-1987|cp949|x-windows-949|ksc5601|windows-949)$/.test(c))return "euc-kr";if(/^(shift_jis|shift-jis|sjis|x-sjis|ms_kanji|cp932|windows-31j)$/.test(c))return "shift_jis";if(/^euc-jp$/.test(c))return "euc-jp";if(/^(big5|gb2312|gbk|gb18030)$/.test(c))return c;return ""}
window.archiveLegacyCharset=legacyCharset;
/* 사진도 같은 규칙으로 받아요: 큰 플랫폼 · 약관 금지 · robots.txt가 막은 곳의 사진은 안 받고, 같은 곳에는 0.3초에 한 장씩
   '어느 화면에서 왔는지'(Referer)에는 그 사진이 있던 상품 페이지 주소를 그대로 적고, 모르면 비워요 */
const IMG_FROM=new Map();function imgFrom(list,page){if(IMG_FROM.size>3000)IMG_FROM.clear();for(const u of list||[])if(typeof u==="string")IMG_FROM.set(toHttps(u),page)}
async function getImageBlob(url,page){
  url=toHttps(url);
  if(Http){let u0=null;try{u0=new URL(url)}catch(e){}if(!u0||!/^https?:$/.test(u0.protocol))throw new Error("사진 주소가 아니에요");
    await askRules(u0,"img");await turn("img "+u0.hostname,300);pausedCheck(u0.hostname);
    page=page||IMG_FROM.get(url)||"";const headers={"User-Agent":UA};if(page)headers.Referer=page;
    let r;try{r=await Http.get({url,headers,responseType:"blob",connectTimeout:15000,readTimeout:25000})}catch(e){const to=certFallback(url,e);if(to)return await getImageBlob(to,page);throw e}
    tooBusy(r,u0.hostname);if(r.status>=400)throw new Error("HTTP "+r.status);{const to=httpBounce(url,r);if(to)return await getImageBlob(to,page)}
    if(r.url&&r.url!==url){let f=null;try{f=new URL(r.url)}catch(e){}if(f&&/^https?:$/.test(f.protocol))await askRules(f,"img")}
    const b64=typeof r.data==="string"?r.data:"";const bin=atob(b64.replace(/^data:[^,]+,/,""));const a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);
    return new Blob([a],{type:(r.headers&&(r.headers["Content-Type"]||r.headers["content-type"]))||"image/jpeg"})}
  const r=await fetch(url);return await r.blob()}
const blobToDataURL=b=>new Promise(ok=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.readAsDataURL(b)});
async function imageAsDataURL(url,max){const b=await getImageBlob(url);let s=b;try{if(typeof shrink==="function")s=await shrink(b,max||1600)}catch(e){}return await blobToDataURL(s)}

const absUrl=(u,base)=>{try{return new URL(u,base).href}catch(e){return ""}};
/* 보이지 않는 제어 문자(백스페이스 등) · 폭 없는 공백은 빈칸으로 봐요 */
const clean=s=>String(s||"").replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u2060\uFEFF]/g," ").replace(/\s+/g," ").trim();
const CUR={KRW:"₩",JPY:"¥",USD:"$",EUR:"€",GBP:"£"};
function sizeKey(s){s=clean(s).toUpperCase().replace(/(\d{1,2})\s*1\/2/,"$1.5");if(/^(X{1,3}-?)?(SMALL|LARGE)$|^MEDIUM$/.test(s.trim()))s=s.trim().replace(/^(X{1,3})-?/,"$1").replace("SMALL","S").replace("MEDIUM","M").replace("LARGE","L");s=s.replace(/^(?:SIZE|사이즈)\s*[:.]?\s*(\d{1,2})(?!\d)/,"$1 ").replace(/^(\d{1,2})\s*(?:SIZE|사이즈)/,"$1 ");{const cm=s.match(/\((\d{2}(?:\.\d)?)\s*CM\)/);if(cm)return String(Math.round(+cm[1]*10))}const m=s.match(/(?:^|[\s/·\-_(])((?:XX?S|XX?L|XXXL|[SML]|FREE|F|ONE ?SIZE|\d{2,3}(?:\.\d)?|\d{1,2}(?:\.5)?))(?=$|[\s/·\-_)])/);return m?m[1]:s}
function availOf(v){v=String(v||"").toLowerCase();if(/instock|in_stock|limitedavailability|presale|preorder/.test(v))return "in";if(/outofstock|out_of_stock|soldout|discontinued/.test(v))return "out";return "unk"}

function parseLD(doc){const out=[];doc.querySelectorAll('script[type="application/ld+json"]').forEach(s=>{try{const j=JSON.parse(s.textContent.trim());const walk=x=>{if(!x)return;if(Array.isArray(x))return x.forEach(walk);if(typeof x!=="object")return;if(x["@graph"])walk(x["@graph"]);const t=x["@type"];if(t==="Product"||(Array.isArray(t)&&t.includes("Product"))||t==="ProductGroup")out.push(x);if(x.hasVariant)walk(x.hasVariant)};walk(j)}catch(e){}});return out}
function meta(doc,...names){for(const n of names){const el=doc.querySelector(`meta[property="${n}"],meta[name="${n}"],meta[itemprop="${n}"]`);if(el&&el.content)return clean(el.content)}return ""}

/* 글자 기호 표: 'SIZE | A | B | C …' 칸 + 'A 어깨 / B 가슴 둘레 / C 밑단 …' 안내 → 기호를 치수 이름으로 바꿔 읽어요
   (A부터 이어진 기호 3개 이상 · 그중 2개 이상이 치수 이름일 때만 · S · M · L · F는 사이즈와 헷갈려서 안 바꿔요) */
function legendFromText(text){const LBN=/(총장|기장|어깨|가슴|소매|화장|허리|엉덩이|힙|허벅지|밑위|밑단|인심|길이|너비|폭|높이|둘레|width|length|chest|shoulder|sleeve|waist|hip|thigh|rise|hem|inseam)/i;
  const map={};/* 줄바꿈으로 잘린 이름 붙이기("F 소매 부" + "리 / G 총장") */text=String(text||"").replace(/([가-힣])[ \t]*\n[ \t]*([가-힣]{1,3})[ \t]*\//g,"$1$2 /");for(const ln of String(text||"").split("\n"))for(const pt of ln.split(/\s*[\/|,·]\s*|\s{2,}/)){const m=pt.trim().match(/^([A-Z])\s*[.:)\-]?\s+([^\d\/|,]{1,12})$/);
    if(m&&!map[m[1]]&&LBN.test(m[2]))map[m[1]]=m[2].replace(/\s+/g," ").trim()}
  let n=0;while(map[String.fromCharCode(65+n)])n++;if(n<3)return null;const out={};for(let i=0;i<n;i++){const k=String.fromCharCode(65+i);out[k]=map[k]}return out}
/* S · M · L · F는 사이즈와 헷갈려서, 같은 표의 줄 이름 자리에 기호가 3개 이상 있을 때 그 줄 이름 자리에서만 바꿔요 */
const LG_AMB=/^[SMLF]$/;
function letterLegend(doc){return legendFromText(docText(doc))}
function withLegend(doc){let lg=null;try{lg=letterLegend(doc)}catch(e){}if(!lg||!doc.body)return doc;const d=doc.cloneNode(true);let hit=0;
  const firstCell=el=>{const c=el.closest("td,th,li,dt");return !!c&&!c.previousElementSibling&&clean(c.textContent)===clean(el.textContent)};
  const tblOf=el=>el.closest("table,ul,ol,dl")||d.body;const nFirst=new Map();
  d.body.querySelectorAll("td,th,li,dt").forEach(c=>{if(c.previousElementSibling||c.children.length)return;const t=clean(c.textContent);if(lg[t]){const k=tblOf(c);nFirst.set(k,(nFirst.get(k)||0)+1)}});
  /* 머리줄이 'SIZE | A | B … F | G'면: 같은 줄에 헷갈리지 않는 기호가 3개 이상 있을 때 F도 이름으로 */
  const headRow=new Set();d.body.querySelectorAll("tr").forEach(r=>{if([...r.children].filter(c=>{const t=clean(c.textContent);return lg[t]&&!LG_AMB.test(t)}).length>=3)headRow.add(r)});
  d.body.querySelectorAll("td,th,li,span,div,p,dt,dd").forEach(el=>{if(el.children.length)return;const t=clean(el.textContent);if(!lg[t])return;
    if(LG_AMB.test(t)&&!(firstCell(el)&&(nFirst.get(tblOf(el))||0)>=3)&&!headRow.has(el.closest("tr")))return;el.textContent=lg[t];hit++});return hit>=2?d:doc}
/* 캡처 · 사진에서 읽은 표에도 기호 안내 적용 (줄 이름이 기호면 치수 이름으로, 기호가 위 칸에 있으면 표를 돌려서) */
function legendChart(c,text){const lg=legendFromText(text);if(!c||!lg)return c;const isL=t=>!!lg[String(t||"").trim()];
  if(c.cols.filter(isL).length>=3&&c.rows.filter(r=>!isL(r[0])).length>=1){const cols=c.rows.map(r=>r[0]);c={cols,rows:c.cols.map((k,j)=>[k,...c.rows.map(r=>r[j+1])])}}
  const n=c.rows.filter(r=>isL(r[0])).length;if(n<2)return c;
  return {...c,rows:c.rows.map(r=>{const t=String(r[0]||"").trim();if(!lg[t]||(LG_AMB.test(t)&&n<3))return r;return [lg[t],...r.slice(1)]})}}
window.archiveLegendChart=legendChart;
/* 사진 글자 → 줄 단위 글 (위치로 묶은 줄 + 읽은 글 그대로) */
function ocrLines(r){let a="";try{a=wordsToRows((r&&r.words)||[]).map(x=>x.join(" ")).join("\n")}catch(e){}return a+"\n"+((r&&r.text)||"")}
window.archiveLetterLegend=letterLegend;
/* 표 대신 목록(ul · ol)으로 만든 사이즈표: 나란히 놓인 목록이 칸 수가 같고, 둘째 줄부터 첫 칸 뒤가 모두 숫자면 표로 바꿔서 읽어요
   (링크 · 사진 · 버튼이 든 메뉴 목록은 빼요 · 목록이 li나 div에 하나씩 싸여 있어도 돼요) */
function listTables(doc){if(!doc.body)return null;const d=doc.cloneNode(true),num=t=>/^\d+(?:[.,]\d+)?\s*(?:cm|mm)?$/i.test(t);
  const unit=u=>{while(u.parentElement&&u.parentElement!==d.body&&u.parentElement.children.length===1)u=u.parentElement;return u};
  const groups=[];let g=null;
  for(const u of d.body.querySelectorAll("ul,ol")){const cells=[...u.children].map(c=>clean(c.textContent));
    if(cells.length<3||cells.length>16||cells.some(t=>t.length>20)||u.querySelector("ul,ol,table,a,img,button,input,select"))continue;
    const el=unit(u);if(g&&g.n===cells.length&&g.last.nextElementSibling===el){g.rows.push(cells);g.els.push(el);g.last=el}else groups.push(g={n:cells.length,rows:[cells],els:[el],last:el})}
  let made=0;for(const x of groups){if(x.rows.length<2||x.rows[0].slice(1).some(num)||!x.rows.slice(1).every(r=>!!r[0]&&r.slice(1).every(t=>!t||num(t))&&r.slice(1).some(num)))continue;
    const t=d.createElement("table");for(const r of x.rows){const tr=d.createElement("tr");for(const c of r){const td=d.createElement("td");td.textContent=c;tr.append(td)}t.append(tr)}
    x.els[0].before(t);x.els.forEach(e=>e.remove());made++}
  return made?d:null}
/* 진짜 표와 글을 먼저 보고, 없을 때만 목록 모양을 봐요 */
function findChart(doc){const c=findChart0(doc);if(c)return c;const d=listTables(doc);return d?findChart0(d):null}
function findChart0(doc){doc=withLegend(doc);
  const SZ=/^(XX?S|XX?L|XXXL|[SML]|FREE|F|\d{1,3}(\.\d)?|[0-9]{2}\/[0-9]{2}|US ?\d+(\.5)?|EU ?\d+|JP ?\d+)$/i,LB=/(총장|기장|어깨|가슴|소매|허리|엉덩이|힙|허벅지|밑위|밑단|발|길이|너비|폭|높이|width|length|chest|shoulder|sleeve|waist|hip|thigh|rise|hem|inseam|着丈|総丈|肩幅|身幅|袖丈|ウエスト|ウェスト|ヒップ|股上|股下|ワタリ|わたり|裾幅|足長)/i;
  /* 사이즈마다 표가 따로 있는 쇼핑몰: '5' 글자 + [가슴 단면|59][총장|71] 표, '6' + 표 … → 하나로 합쳐요 */
  {const kv=[];const near=t=>{const c=t.querySelector("caption");if(c&&SZ.test(clean(c.textContent)))return clean(c.textContent);
      let el=t;for(let up=0;up<3&&el;up++){let p=el.previousElementSibling;for(let i=0;i<4&&p;i++,p=p.previousElementSibling){const x=clean(p.textContent);if(x&&x.length<=12){const m=x.match(/^(?:SIZE|사이즈)?\s*[:.]?\s*(\S+)$/i);if(m&&SZ.test(m[1]))return m[1]}if(x)break}el=el.parentElement}return ""};
    for(const t of doc.querySelectorAll("table")){const rows=[...t.querySelectorAll("tr")].map(tr=>[...tr.children].map(td=>clean(td.textContent)).filter(Boolean));
      let sz="";const body=[];for(const r of rows){if(r.length===1&&SZ.test(r[0])&&!sz){sz=r[0];continue}if(r.length===2&&!SZ.test(r[0])&&/\d/.test(r[1]))body.push(r)}
      if(body.length>=2&&body.some(r=>LB.test(r[0])&&!/\d{2,}/.test(r[0]))){sz=sz||near(t);if(sz)kv.push({sz:sz.toUpperCase(),body})}}
    if(kv.length>=2){const labels=[];kv.forEach(k=>k.body.forEach(r=>{const l=r[0].replace(/\(cm\)/i,"").trim();if(!labels.includes(l))labels.push(l)}));
      const cols=kv.map(k=>k.sz);return {cols,rows:labels.map(l=>[l,...kv.map(k=>{const r=k.body.find(r=>r[0].replace(/\(cm\)/i,"").trim()===l);return r?r[1].replace(/cm/i,"").trim():""})])}}}
  for(const t of doc.querySelectorAll("table")){
    const rows=[...t.querySelectorAll("tr")].map(tr=>[...tr.children].map(td=>clean(td.textContent).replace(/^\[\s*(.*?)\s*\]$/,"$1").replace(/^\(\s*(.*?)\s*\)$/,"$1")));if(rows.length<2)continue;
    /* 사이즈별 블록형: '5' 한 칸 줄 다음에 '가슴 단면 | 59' 줄들 */
    {let cur=null;const by={},labels=[];for(const r of rows){const cells=r.filter(Boolean);
      if(cells.length===1&&SZ.test(cells[0])){cur=cells[0].toUpperCase();by[cur]=by[cur]||{};continue}
      const last=cells[cells.length-1],head=cells.slice(0,-1);
      if(cur&&cells.length>=2&&/^[\d.,]+(cm)?$/i.test(last)&&head.every(x=>!/^[\d.,]+$/.test(x))&&!SZ.test(head[0])){const l=head.join(" ").replace(/\(cm\)/i,"").trim();if(!labels.includes(l))labels.push(l);by[cur][l]=last.replace(/cm/i,"").trim()}}
      const cols=Object.keys(by).filter(k=>Object.keys(by[k]).length);
      if(cols.length>=1&&labels.length&&labels.some(l=>LB.test(l)))return {cols,rows:labels.map(l=>[l,...cols.map(c=>by[c][l]||"")])}}
    /* 가로형: 첫 줄이 사이즈 */
    const h=rows[0];const cols=h.slice(1).filter(Boolean).map(c=>c.replace(/\s*[\(\[][^)\]]{1,16}[\)\]]\s*/g,"").trim()||c);
    if(cols.length>=1&&!(LB.test(h[0]||"")&&cols.length<2)&&cols.every(c=>SZ.test(c))&&rows.slice(1).some(r=>LB.test(r[0]||""))){
      const body=rows.slice(1).filter(r=>r[0]&&r.slice(1).some(v=>/\d/.test(v))).map(r=>[r[0].replace(/\(cm\)/i,"").trim(),...cols.map((_,i)=>(r[i+1]||"").replace(/cm/i,"").trim())]);
      if(body.length)return {cols:cols.map(c=>c.toUpperCase()),rows:body}}
    /* 세로형: 첫 칸이 사이즈 */
    const szc=c=>String(c||"").replace(/\s*[\(\[][^)\]]{1,16}[\)\]]\s*/g,"").trim();
    const sizesCol=rows.slice(1).map(r=>szc(r[0]));
    if(sizesCol.length&&sizesCol.every(c=>SZ.test(c))&&h.slice(1).some(x=>LB.test(x))){
      const labels=h.slice(1);return {cols:sizesCol.map(c=>c.toUpperCase()),rows:labels.map((l,li)=>[l.replace(/\(cm\)/i,"").trim(),...rows.slice(1).map(r=>(r[li+1]||"").replace(/cm/i,"").trim())])}}
  }return genericChart(doc,SZ,LB)||chartFromLines(docText(doc),SZ,LB)}
/* 넓은 기준: 어떤 표든 '치수 이름(총장 · 허리 …) + 숫자'가 모여 있으면 사이즈표로 봐요.
   사이즈 이름의 괄호 · 대괄호 · '사이즈' · 'inch' 같은 군더더기는 떼고 읽어요 */
function szNorm(c){let t=String(c||"").replace(/\s+/g," ").trim();const o=t;
  t=t.replace(/[\(\[][^)\]]{0,16}[\)\]]/g," ").replace(/\b(size|사이즈|inch|인치)\b/gi," ").replace(/사이즈|인치|SIZE/gi," ").replace(/[\[\]()]/g," ").replace(/\s+/g," ").trim();
  if(!t){const m=o.match(/[\(\[]\s*([^)\]]{1,8})\s*[\)\]]/);t=m?m[1].trim():o}return t.toUpperCase()}
function genericChart(doc,SZ,LB){const isSz=c=>{const n=szNorm(c);return !!n&&(SZ.test(n)||/^[A-Z0-9][A-Z0-9.\-\/]{0,5}$/.test(n))&&!LB.test(c)};
  const num=v=>/^[\d.,]+\s*(cm|mm)?$/i.test(String(v||"").trim());const lab=c=>String(c||"").replace(/\(cm\)|\(mm\)|cm$/i,"").trim();
  for(const t of doc.querySelectorAll("table")){const rows=[...t.querySelectorAll("tr")].map(tr=>[...tr.children].map(td=>clean(td.textContent)));if(rows.length<2)continue;
    /* A: 치수 이름이 첫 칸 (세로로 나열) · 사이즈는 그 위 줄 */
    {const li=rows.map((r,i)=>LB.test(r[0]||"")&&r.slice(1).some(num)?i:-1).filter(i=>i>=0);
      if(li.length>=2){const hi=li[0]-1;const head=hi>=0?rows[hi]:null;if(head){const cols=head.slice(1).map(szNorm).filter(Boolean);
        if(cols.length&&head.slice(1).filter(Boolean).every(isSz))return {cols,rows:li.map(i=>[lab(rows[i][0]),...cols.map((_,k)=>(rows[i][k+1]||"").replace(/cm|mm/i,"").trim())])}}}}
    /* B: 치수 이름이 맨 위 줄 · 사이즈는 각 줄 첫 칸 */
    {const hi=rows.findIndex(r=>r.slice(1).filter(c=>LB.test(c)).length>=2);
      if(hi>=0){const head=rows[hi];const body=rows.slice(hi+1).filter(r=>isSz(r[0])&&r.slice(1).some(num));
        if(body.length>=1){const cols=body.map(r=>szNorm(r[0]));return {cols,rows:head.slice(1).map((l,k)=>[lab(l),...body.map(r=>(r[k+1]||"").replace(/cm|mm/i,"").trim())]).filter(r=>r[0])}}}}}
  return null}
/* 글로 쓴 사이즈: '-1사이즈 : 허리 37.5cm / 밑위 33.5cm / …', 'S - 어깨 50 / 가슴 60' (줄바꿈이 사이에 끼어도 읽어요) */
function chartFromLines(txt,SZ,LB){
  /* 사이즈가 하나뿐인 소품: '치수: UNISEX FREE (109X3cm)' → FREE · 길이 109 · 폭 3 */
  {const m=String(txt).match(/(?:치수|크기|사이즈|size)\s*[:：]\s*([^\n(]{0,24}?)\s*\(?\s*(\d+(?:\.\d+)?)\s*[x×X*]\s*(\d+(?:\.\d+)?)(?:\s*[x×X*]\s*(\d+(?:\.\d+)?))?\s*(cm|mm)/i);
    if(m){const col=szNorm(m[1]||"")||"FREE";const L=["길이","폭","높이"];const v=[m[2],m[3],m[4]].filter(Boolean);return {cols:[/FREE|ONE/.test(col)?"FREE":col],rows:v.map((x,i)=>[L[i]+(m[5].toLowerCase()==="mm"?"(mm)":""),x])}}}
  const by={},labels=[],cols=[];const ls=[];
  for(const l of String(txt).replace(/\r/g,"").split("\n")){const t=l.replace(/\s+/g," ").trim();if(!t)continue;if(ls.length&&/^[\d.]+\s*(cm|mm)?$/i.test(t))ls[ls.length-1]+=" "+t;else ls.push(t)}
  for(const ln of ls){const m=ln.match(/^[-•·*]?\s*(?:SIZE\s*)?([\w.]{1,6}?)\s*(?:사이즈|SIZE)?\s*[:：]\s*(.+)$/i);if(!m)continue;
    const sz=m[1].toUpperCase();if(!SZ.test(sz))continue;const got={};
    for(const pt of m[2].split(/\s*[\/|,]\s*/)){const q=pt.match(/^([^\d]{1,12}?)\s*:?\s*([\d.]+)\s*(cm|mm)?$/i);if(q&&LB.test(q[1]))got[q[1].trim()]=q[2]}
    if(Object.keys(got).length<2||by[sz])continue;by[sz]=got;cols.push(sz);Object.keys(got).forEach(l=>{if(!labels.includes(l))labels.push(l)})}
  if(cols.length>=2)return {cols,rows:labels.map(l=>[l,...cols.map(c=>by[c][l]||"")])};
  return chartFromSizeLines(ls)}
/* 한 줄에 사이즈 하나: '30(S) ウエスト79cm 股上26cm わたり幅35.3cm 股下80cm' · 'SMALL 허리 39 / 기장 103 / 밑위 31'
   줄 맨 앞이 사이즈이고 뒤에 '치수 이름 숫자'가 둘 이상이면 사이즈표로 모아요 · 일본어 · 영어 치수 이름은 한국어로 */
const LB_KO=[[/ウエスト|ウェスト|waist/i,"허리"],[/股上|\brise\b/i,"밑위"],[/わたり|ワタリ|渡り|thigh/i,"허벅지"],[/股下|inseam/i,"인심"],[/裾幅|\bhem\b|leg ?opening/i,"밑단"],[/着丈|総丈|body ?length|^length$|^total ?length$/i,"총장"],[/身幅|chest|bust|pit ?to ?pit/i,"가슴"],[/肩幅|shoulder/i,"어깨"],[/袖丈|sleeve/i,"소매"],[/ヒップ|\bhips?\b/i,"엉덩이"]];
function lbKo(l){l=String(l||"").replace(/[\s:：]+$/,"").trim();if(/[가-힣]/.test(l))return l;for(const [re,ko] of LB_KO)if(re.test(l))return ko;return l}
/* ---------- 사이즈표 통일: 어디서 가져오든 같은 모양으로 ----------
   항목 이름은 한국어 하나로 · 카테고리별 순서 고정 · 숫자는 cm 숫자만(인치는 cm로) · 숫자가 아닌 칸은 빈칸 · 사이즈는 작은 것부터 */
const NORM_LB=[[/화장|裄丈|ゆき丈|sleeve\s*length\s*\(?\s*화장|from\s*neck|cb\s*sleeve|뒷\s*목|목\s*뒤|중심\s*~?\s*소매|소매\s*끝까지/i,"화장"],[/총\s*장|총\s*길이|기장|^길이$|着丈|総丈|全長|^length$|total\s*length|body\s*length|^back\s*length|^length\b(?!.*sleeve)/i,"총장"],
  [/어깨|肩幅|shoulder/i,"어깨"],[/가슴|身幅|胸囲|バスト|chest|bust|pit\s*to\s*pit/i,"가슴"],[/소매|袖丈|袖|sleeve/i,"소매"],[/허리|ウエスト|ウェスト|waist/i,"허리"],
  [/엉덩이|힙|ヒップ|\bhips?\b/i,"엉덩이"],[/허벅지|わたり|ワタリ|渡り|thigh/i,"허벅지"],[/밑\s*위|股上|\brise\b/i,"밑위"],[/밑\s*단|裾幅|裾|\bhem\b|leg\s*opening/i,"밑단"],[/인심|股下|inseam/i,"인심"]];
const ORDER_TOP=["총장","어깨","가슴","소매","화장","허리","엉덩이","밑단"],ORDER_BOT=["허리","엉덩이","허벅지","밑위","밑단","총장","인심"];
/* '단면'(반 둘레)은 둘레와 숫자가 2배 차이라 구분해서 남겨요: 가슴 단면 → 가슴단면 */
function normLabel(l){l=String(l||"").replace(/\(?\s*(cm|센치|inch|in)\s*\)?/ig,"").replace(/[:：\s]+$/,"").trim();for(const [re,ko] of NORM_LB)if(re.test(l))return ko+(/단면|half|flat|身幅/i.test(l)&&ko!=="어깨"&&!/身幅/.test(l)?"단면":"");return l}
const baseLb=l=>String(l).replace(/단면$/,"");
function normNum(v,inch){const m=String(v==null?"":v).replace(/,/g,".").match(/\d{1,3}(?:\.\d{1,2})?/);if(!m)return "";let n=+m[0];if(inch)n=n*2.54;if(!(n>0&&n<400))return "";return String(Math.round(n*10)/10)}
const SZ_ORD=["XXS","XS","S","M","L","XL","XXL","XXXL","2XL","3XL","4XL"];
function sizeRank(c){const t=String(c).toUpperCase().replace(/\s+/g,"");const n=t.match(/^(\d{1,3}(?:\.\d)?)/);if(n)return +n[1];const k=t.replace(/[()]/g,"");const i=SZ_ORD.indexOf(k);return i>=0?1000+i:2000}
function normChart(ch,cat){if(!ch||!Array.isArray(ch.rows)||!Array.isArray(ch.cols))return ch;
  if(ch.unit==="US"||cat==="shoes"||ch.rows.some(r=>/\(mm\)|^JP|^US|^EU|^UK|^KR/i.test(String(r[0]))))return ch; /* 신발 환산표는 그대로 */
  const inch=/inch|인치|\bin\b/i.test(JSON.stringify(ch.rows.map(r=>r[0]))+String(ch.unit||""));
  const cols=ch.cols.map(c=>String(c).replace(/\s+/g,"").replace(/^SIZE/i,"")||String(c));
  const by={};const extra=[];
  for(const r of ch.rows){const lb=normLabel(r[0]);if(!lb)continue;const vals=cols.map((_,i)=>normNum(r[i+1],inch));if(!vals.some(Boolean))continue;
    let key=lb;if(by[key]&&by[key].some((v,i)=>v&&vals[i]&&v!==vals[i])){key=String(r[0]).replace(/\s+/g," ").trim();if(by[key])continue}
    if(by[key]){by[key]=by[key].map((v,i)=>v||vals[i])}else{by[key]=vals;if(!NORM_LB.some(([,ko])=>ko===baseLb(key)))extra.push(key)}}
  const bot=/^(bottom|pants|bt)$/i.test(String(cat||""))||(!cat&&by["밑위"]&&by["허벅지"]);const order=bot?ORDER_BOT:ORDER_TOP;
  const known=Object.keys(by).filter(l=>!extra.includes(l));known.sort((a,b)=>{const ia=order.indexOf(baseLb(a)),ib=order.indexOf(baseLb(b));return (ia<0?99:ia)-(ib<0?99:ib)});
  const labels=[...known,...extra];
  /* 사이즈는 작은 것부터 · 값이 하나도 없는 사이즈 칸은 빼요 */
  const idx=cols.map((c,i)=>i).filter(i=>labels.some(l=>by[l][i]));idx.sort((a,b)=>sizeRank(cols[a])-sizeRank(cols[b])||a-b);
  if(!labels.length||!idx.length)return ch;
  const out={cols:idx.map(i=>cols[i]),rows:labels.map(l=>[l,...idx.map(i=>by[l][i])])};for(const k in ch)if(!(k in out)&&k!=="unit"&&k!=="norm")out[k]=ch[k];return out}
window.archiveNormChart=normChart;window.archiveNormLabel=normLabel;
function chartFromSizeLines(ls){const LBL=/(총장|기장|어깨|가슴|소매|허리|엉덩이|힙|허벅지|밑위|밑단|인심|길이|너비|폭|높이|width|length|chest|shoulder|sleeve|waist|hip|thigh|rise|hem|inseam|着丈|総丈|肩幅|身幅|袖丈|ウエスト|ウェスト|ヒップ|股上|股下|わたり|ワタリ|渡り|裾幅)/i;
  const SZW={"XXSMALL":"XXS","XSMALL":"XS","X-SMALL":"XS","SMALL":"S","MEDIUM":"M","LARGE":"L","XLARGE":"XL","X-LARGE":"XL","XXLARGE":"XXL","XX-LARGE":"XXL"};
  const by={},cols=[],labels=[];
  for(const ln of ls){const m=ln.match(/^[-•·*]?\s*(?:SIZE\s*)?((?:XX?-?)?(?:SMALL|LARGE)|MEDIUM|XX?S|XX?L|XXXL|[2-4]XL|[SML]|FREE|F|\d{1,3}(?:\.\d)?)(\s*[\(（][A-Z0-9]{1,4}[\)）])?(?:\s*(?:사이즈|SIZE))?\s*[:：]?\s+(.+)$/i);if(!m)continue;
    let sz=m[1].toUpperCase();sz=SZW[sz]||sz;if(m[2])sz+=m[2].replace(/\s+/g,"").replace("（","(").replace("）",")").toUpperCase();
    const got={};let n=0;const re=/([^\d\/|,:：;]{1,14}?)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:cm|mm|センチ)?/gi;let q;
    while((q=re.exec(m[3]))){const lab=q[1].replace(/^[\s\-·•/|,]+|[\s\-]+$/g,"").trim();if(!lab||!LBL.test(lab))continue;const k=lbKo(lab);if(!(k in got)){got[k]=q[2];n++}}
    if(n<2||by[sz])continue;by[sz]=got;cols.push(sz);Object.keys(got).forEach(l=>{if(!labels.includes(l))labels.push(l)})}
  if(cols.length<2)return null;return {cols,rows:labels.map(l=>[l,...cols.map(c=>by[c][l]||"")])}}
window.archiveSizeLines=t=>chartFromSizeLines(String(t).split("\n").map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean));
function docText(doc){const b=doc.body;if(!b)return "";const c=b.cloneNode(true);c.querySelectorAll("script,style,noscript").forEach(x=>x.remove());
  c.querySelectorAll("br,p,div,li,tr,h1,h2,h3,h4,h5,h6").forEach(x=>x.after(doc.createTextNode("\n")));return c.textContent}

/* 상품 페이지에 보이는 사이즈 옵션의 '(품절)' 표시로 재고 읽기 (식스샵 등 · 누구나 보는 페이지 글자만 사용) */
const OPT_RE=/^(XX?S|XX?L|XXXL|[SML]|FREE|F|ONE ?SIZE|\d{2,3}(?:\.5)?|\d{1,2}(?:\s*1\/2|\.5)?|US ?\d{1,2}(?:\s*1\/2|\.5)?)\s*(?:[\[(]\s*(품절|일시 ?품절|sold ?out|out of stock)\s*[\])]|[-·:]\s*(품절|sold ?out))?$/i;
/* '관련 상품 · 추천 상품' 칸인지 보기 — 페이지 전체를 감싼 칸 이름에 related 같은 말이 섞인 곳도 있어서, 이 상품 이름이 그 안에 있으면 관련 상품이 아니에요 */
function relatedBox(doc){const REL='[class*=related],[class*=relation],[id*=related],[class*=together],[class*=recommend],[class*=add_goods]';
  const T=clean(meta(doc,"og:title")+" "+(doc.title||"")).toLowerCase(),first=doc.querySelector('h1,[itemprop="name"]'),memo=new Map();
  return el=>{const b=el.closest(REL);if(!b)return false;
    if(!memo.has(b))memo.set(b,!((first&&b.contains(first))||[...b.querySelectorAll('h1,h2,h3,[itemprop="name"]')].some(x=>{const t=clean(x.textContent).toLowerCase();return t.length>3&&T.includes(t)})));return memo.get(b)}}
const soldAttr=el=>/^(true|1|y|yes|t)$/i.test((el&&(el.getAttribute("data-soldout")||el.getAttribute("data-sold-out")))||"");
function optionStock(doc){const groups=new Map(),related=relatedBox(doc);
  doc.querySelectorAll("option, li, button, label, span, a, div, p").forEach(el=>{if(el.closest("table"))return;if(el.children.length&&el.tagName!=="OPTION")return;
    /* 함께 사면 좋은 상품 · 관련 상품의 옵션 칸은 빼요 (메이크샵 optionlist0[] 같은 칸) */
    if(related(el))return;if(el.tagName==="OPTION"&&/^optionlist\d+/i.test((el.parentElement&&el.parentElement.name)||""))return;
    const t=clean(el.textContent);if(!t||t.length>24)return;const m=t.match(OPT_RE);if(!m)return;
    const par=el.tagName==="OPTION"?el.parentElement:(el.parentElement&&el.parentElement.parentElement)||el.parentElement;if(!par)return;
    if(!groups.has(par))groups.set(par,[]);groups.get(par).push({k:sizeKey(m[1]),out:!!(m[2]||m[3])||soldAttr(el)||soldAttr(el.parentElement)||/disabled|soldout|sold-out|품절/i.test((el.className||"")+" "+(el.getAttribute("disabled")!=null?"disabled":""))})});
  let best=null;for(const [par,list] of groups){const ks=new Set(list.map(x=>x.k));if(ks.size<2)continue;
    const anyOut=list.some(x=>x.out);const isSel=par.tagName==="SELECT";if(!anyOut&&!isSel)continue;
    if(!best||ks.size>best.size||(anyOut&&!best.anyOut))best={list,size:ks.size,anyOut}}
  if(!best)return null;const st={};best.list.forEach(x=>{st[x.k]=st[x.k]==="in"?"in":(x.out?"out":"in")});return st}
/* 카페24 옵션 'BLACK-M' · '블랙/M' → 색상별 재고 */
/* 페이지 안에 함께 들어 있는 상품 데이터(스크립트 속 옵션 목록)에서 사이즈별 품절 읽기 — 식스샵 등. 페이지 자체에 있는 것만 써요 */
function scriptStock(html){const st={};let n=0;const SZQ='(XX?S|XX?L|XXXL|[SML]|FREE|F|\\d{2,3}(?:\\.5)?|US ?\\d{1,2}(?:\\.5)?)';
  const scripts=[...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]).filter(t=>t.length>200);
  const put=(k,out)=>{k=sizeKey(k);st[k]=st[k]==="in"?"in":(out?"out":"in");n++};
  const val=(f,v)=>{f=f.toLowerCase();v=String(v).toLowerCase();if(/sold|품절/.test(f))return v==="true"||v==="1"||v==='"y"'||v==='"t"';if(/avail|selling|onsale/.test(f))return v==="false"||v==="0";if(/stock|quantity|qty|inventory/.test(f))return /^-?\d+$/.test(v)&&+v===0;return null};
  for(const t of scripts){const re1=new RegExp('"(?:name|title|value|optionValue|optionName|label|option_value)"\\s*:\\s*"'+SZQ+'"([^{}\\[\\]]{0,400}?)"(soldOut|isSoldOut|soldout|is_soldout|sold_out|available|isAvailable|selling|stockQuantity|stockCount|stock|quantity|inventoryQuantity|qty)"\\s*:\\s*("?[\\w-]+"?)','gi');
    let m;while((m=re1.exec(t))){const o=val(m[3],m[4]);if(o!==null)put(m[1],o)}
    if(n<2){const re2=new RegExp('"(soldOut|isSoldOut|soldout|is_soldout|sold_out|available|isAvailable|stockQuantity|stock|quantity|qty)"\\s*:\\s*("?[\\w-]+"?)([^{}\\[\\]]{0,400}?)"(?:name|title|value|optionValue|optionName|label|option_value)"\\s*:\\s*"'+SZQ+'"','gi');
      while((m=re2.exec(t))){const o=val(m[1],m[2]);if(o!==null)put(m[4],o)}}}
  return Object.keys(st).length>=2?st:null}
/* 카페24 옵션 값 나누기: '8 1/2-가죽제품 교환/환불 불가' → 사이즈 8.5, 안내 문구는 빼요 */
const OPT_NOTE=/환불|교환|불가|가죽\s*제품|안내|주의|notice|refund|final\s*sale|품절/i;
const OPT_SZ=/^(XX?S|XX?L|XXXL|[SML]|FREE|F|ONE ?SIZE|\d{2,3}(\.5)?|\d{1,2}(\.5)?|US ?\d{1,2}(\.5)?)$|\(\d{2}(\.\d)?\s*cm\)/i;
function splitOpt(val){const v=clean(String(val||"")).replace(/(\d{1,2})\s*1\/2/g,"$1.5");const parts=v.split(/\s*[-/,]\s*/).map(clean).filter(Boolean).filter(x=>!OPT_NOTE.test(x));
  if(!parts.length)return null;let si=parts.findIndex(x=>OPT_SZ.test(x));if(si<0)si=parts.length-1;
  return {size:sizeKey(parts[si]),color:parts.filter((_,i)=>i!==si).join(" ")}}
/* 페이지 속 '...' 글자를 코드로 실행하지 않고 글자로만 풀어요 (\' \" \\ \n \uXXXX \xXX) */
function jsStrLit(t){return String(t).replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g,(_,e)=>e.length>1?String.fromCharCode(parseInt(e.slice(1),16)):({n:"\n",t:"\t",r:"\r",b:"\b",f:"\f",v:"\v","0":"\0"}[e]??e))}
window.archiveJsStr=jsStrLit;
function cafe24By(html){const m=html.match(/option_stock_data\s*=\s*'((?:[^'\\]|\\.)*)'/);if(!m)return null;
  try{const j=JSON.parse(jsStrLit(m[1]));const by={};
    Object.values(j).forEach(o=>{const sp=splitOpt(o.option_value_orginal||o.option_value||o.option_name||"");if(!sp||!sp.color)return;
      const k=sp.size;const col=sp.color;
      const selling=(o.is_selling||"T")==="T"&&(o.is_display||"T")!=="F";const useSt=o.use_stock===true||o.use_stock==="T";const n=+o.stock_number;
      const noAuto=o.is_auto_soldout==="F"||o.use_soldout==="F";const unknownN=o.stock_number==null||o.stock_number==="";
      const v=!selling?"out":(!useSt||noAuto||unknownN)?"in":(n>0?"in":"out");(by[col]=by[col]||{})[k]=by[col][k]==="in"?"in":v});
    return Object.keys(by).length>=2?by:null}catch(e){return null}}
/* 재고는 모르지만 색상 옵션 이름만 보일 때 (select 안 색상 목록) */
function optionColors(doc){for(const sel of doc.querySelectorAll("select")){const lab=clean(((sel.closest("tr,li,div,dl")||{}).textContent||"").slice(0,60))+" "+(sel.getAttribute("name")||"")+" "+(sel.id||"");
    if(!/색상|컬러|colou?r/i.test(lab))continue;const cs=[...sel.options].map(o=>clean(o.textContent).replace(/\s*[\[(](품절|sold ?out)[\])]\s*$/i,"")).filter(t=>t&&!/선택|choose|select|-{2,}|옵션/i.test(t)&&t.length<=30);
    if(cs.length>=2)return [...new Set(cs)]}return null}
const colorN=c=>clean(c).toUpperCase().replace(/\s+/g," ");
function colorKeyIn(by,color){if(!by||!color)return null;const w=colorN(color);const ks=Object.keys(by);return ks.find(k=>colorN(k)===w)||ks.find(k=>colorN(k).includes(w)||w.includes(colorN(k)))||null}
function stockFor(x,color){const k=colorKeyIn(x&&x.stockBy,color);return k?x.stockBy[k]:(x?x.stock:null)}
window.archiveStockFor=stockFor;
/* 브랜드 공식몰 판매처 알아보기: 등록된 공식몰 주소 · 쇼핑몰 이름이 브랜드와 같음 · 주소에 브랜드 영문 이름 */
function isOfficialSeller(it,s){if(!it||!s||!s.url)return false;if(s.official)return true;const b=brKey(it.brand||"");if(!b)return false;
  let host="";try{host=new URL(s.url).hostname.replace(/^www\.|^m\./,"")}catch(e){return false}
  const base=h=>{const p=h.split(".");return p.slice(/\.(co|or|ne|go)\.[a-z]{2}$/.test(h)?-3:-2).join(".")};
  try{const o=officialFromBR({ko:it.brand,en:it.brand},true);if(o&&base(new URL(o).hostname)===base(host))return true}catch(e){}
  const rec=typeof BR!=="undefined"?brFind(BR.brands,it.brand||""):null;const names=[it.brand,...((rec&&[rec.name,...(rec.aka||[])])||[])].filter(Boolean).map(brKey);
  if(names.includes(brKey(s.shop||"")))return true;const hb=host.split(".")[0].replace(/[^a-z0-9]/g,"");return b.length>=3&&/^[a-z0-9]+$/.test(b)&&(hb===b||hb===b+"official"||hb==="the"+b)}
window.archiveIsOfficial=isOfficialSeller;window.archiveRefresh=(it,q)=>refreshItem(it,q);window.__robotsOk=(t,p)=>robotsOk(parseRobots(t),p);
function cafe24Stock(html){const m=html.match(/option_stock_data\s*=\s*'((?:[^'\\]|\\.)*)'/);if(!m)return null;
  try{const lit=jsStrLit(m[1]);const j=JSON.parse(lit);const st={};Object.values(j).forEach(o=>{const sp=splitOpt(o.option_value_orginal||o.option_value||o.option_name||"");if(!sp)return;const k=sp.size;
      const selling=(o.is_selling||"T")==="T"&&(o.is_display||"T")!=="F";const useSt=o.use_stock===true||o.use_stock==="T";const n=+o.stock_number;
      const noAuto=o.is_auto_soldout==="F"||o.use_soldout==="F";const unknownN=o.stock_number==null||o.stock_number==="";
      const v=!selling?"out":(!useSt||noAuto||unknownN)?"in":(n>0?"in":"out");st[k]=st[k]==="in"?"in":v});
    return Object.keys(st).length?st:null}catch(e){return null}}

/* 쇼피파이 옵션 중 사이즈 고르기: 'US 8 1/2 (26.5cm)' 같은 신발 사이즈 포함, '환불 불가' 같은 안내 옵션은 빼요 */
function pickSzOpt(opts){const isSz=o=>/^(XX?S|XX?L|XXXL|[SML]|FREE|F|\d{1,3}(\.\d)?|US ?\d+(\.5)?)$/i.test(clean(o))||/\(\d{2}(\.\d)?\s*cm\)|^US ?\d{1,2}(\s*1\/2|\.5)?\b/i.test(o);
  const note=o=>/환불|교환|불가|안내|notice|refund|final sale/i.test(o);const col=o=>/^(black|white|navy|brown|grey|gray|beige|olive|khaki|ivory|cream|indigo|blue|red|green|블랙|화이트|네이비|브라운|그레이|베이지|올리브|카키)/i.test(clean(o));
  return opts.find(isSz)||opts.find(o=>!note(o)&&!col(o))||null}
function brandTail(b){b=clean(b||"");let t=b;for(let i=0;i<3;i++)t=t.replace(/\s*[-|·–]?\s*(official\s*)?(online\s*)?(web\s*)?(shop|store|mall|boutique)\s*$/i,"").replace(/\s*(公式)?(オンライン)?(ストア|ショップ|通販)\s*$/,"").replace(/\s*(공식\s*)?(온라인\s*)?(스토어|쇼핑몰|몰|샵)\s*$/,"").replace(/\s*(official|online|公式|공식)\s*$/i,"").trim();return t.length>=2?t:b}
/* 할인 전 가격(정가): 상품 데이터에 적힌 값 → 이름이 뚜렷한 '할인 전 가격' 칸. 파는 가격보다 비쌀 때만 믿어요 */
function listPrice(doc,P,offers,sh){if(P.price==null)return null;const num=v=>+String(v==null?"":v).replace(/[^\d.]/g,"")||0;
  const ok=n=>n>P.price&&n<=P.price*10?n:null;
  for(const o of offers)for(const q of [].concat(o.priceSpecification||[]))if(q&&/ListPrice|StrikethroughPrice|\bMSRP\b|SRP$/i.test(String(q.priceType||""))&&ok(num(q.price)))return num(q.price);
  if(sh&&sh.price===P.price&&ok(sh.list||0))return sh.list;
  const a=ok(num(meta(doc,"product:original_price:amount")));if(a)return a;
  for(const el of doc.querySelectorAll("#span_product_price_custom,.consumer,.org_price,.origin_price,.original_price,.before_price")){if(el.closest('[class*=relat],[class*=recommend],[class*=list],li'))continue;const m=clean(el.textContent).match(/\d{1,3}(?:,\d{3})+|\d{4,}/);const n=m&&ok(num(m[0]));if(n)return n}
  return null}
async function shopifyData(url,html){if(!/cdn\.shopify\.com|Shopify\.theme|shopify-section/i.test(html))return null;
  try{const u=new URL(url);const m=u.pathname.match(/\/products\/[^/?#]+/);if(!m)return null;const j=JSON.parse(await getText(u.origin+m[0]+".js"));
    const cur=(html.match(/Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/)||[])[1]||meta(new DOMParser().parseFromString(html,"text/html"),"og:price:currency","product:price:currency")||"";
    const st={};(j.variants||[]).forEach(v=>{const opts=[v.option1,v.option2,v.option3].filter(Boolean);const sz=pickSzOpt(opts)||v.title;const k=sizeKey(sz);st[k]=st[k]==="in"?"in":(v.available?"in":"out")});
    const dec=100; /* 쇼피파이 .js 가격은 엔화 · 원화도 100배로 와요 (¥104,500 → 10450000) */
    const by={};const isSz=o=>/^(XX?S|XX?L|XXXL|[SML]|FREE|F|\d{1,3}(\.\d)?|US ?\d+(\.5)?)$/i.test(clean(o))||/\(\d{2}(\.\d)?cm\)/i.test(o);
    (j.variants||[]).forEach(v=>{const opts=[v.option1,v.option2,v.option3].filter(Boolean);const sz=opts.find(isSz);const col=opts.filter(o=>o!==sz).join(" / ");if(!sz||!col)return;const k=sizeKey(sz);(by[col]=by[col]||{})[k]=by[col][k]==="in"?"in":(v.available?"in":"out")});
    return {name:j.title,brand:j.vendor,price:j.price!=null?j.price/dec:null,list:j.compare_at_price?j.compare_at_price/dec:null,currency:cur,images:(j.images||[]).map(s=>absUrl(s,url)),stock:Object.keys(st).length?st:null,by:Object.keys(by).length>=2?by:null}}catch(e){return null}}

/* 옵션 이름이 사이즈가 아니라 상품 이름 · 모델명인 재고(가방 등) → 전체 재고 "in"/"out" · 사이즈 재고면 null
   (폰 배경 재고 확인도 같은 기준 · 가방처럼 상품 이름이 사이즈 자리에 들어가지 않게) */
/* 고도몰 쇼핑몰: 옵션 칸(optionSnoInput) 값이 '번호||가격||…||재고수^|^옵션이름' 모양 → 재고수 0 · 품절 글자 · 선택 막힘이면 품절 */
function godoStock(doc){const sel=doc.querySelector('select[name="optionSnoInput"]');
  /* 모바일 페이지는 드롭다운 대신 목록 버튼: <li data-option-name data-params="번호||…||재고^|^이름"> */
  const lis=[...doc.querySelectorAll('[data-params*="^|^"]')];if(!sel&&!lis.length)return null;const st={};
  const items=sel?[...sel.querySelectorAll("option")].map(o=>({v:o.getAttribute("value")||"",t:o.textContent,dis:o.disabled})):lis.map(e=>({v:e.getAttribute("data-params")||"",t:e.getAttribute("data-option-name")||e.textContent,dis:/sold|disabled|품절/i.test(e.className||"")}));
  for(const o of items){const v=o.v;if(!v||!v.includes("^|^"))continue;const [left,nm0]=v.split("^|^");const nm=clean(nm0||o.t).replace(/\s*\[?(품절|sold\s*out)\]?\s*/ig,"").trim();if(!nm)continue;
    const f=left.split("||");const cnt=f.length>=4?f[f.length-1]:"";const soldTxt=/품절|sold\s*out/i.test(o.t+" "+nm0);
    st[nm]=(o.dis||soldTxt||(cnt!==""&&/^\d+$/.test(cnt)&&+cnt<=0))?"out":"in"}
  return Object.keys(st).length?st:null}
window.archiveGodoStock=godoStock;
function sizelessWhole(stock){const ks=Object.keys(stock||{});if(!ks.length)return null;const sizeLike=k=>!(String(k).trim().length>12||/\s.*\s/.test(String(k).trim()))&&/^(XX?S|XX?L|XXXL|[2-4]XL|[SML]|FREE|F|ONE ?SIZE|O\/S|\d{1,3}(\.\d)?|US ?\d+(\.5)?|EU ?\d+|UK ?\d+(\.5)?|JP ?\d+)$/i.test(sizeKey(k));
  if(ks.every(k=>!sizeLike(k))&&ks.some(k=>k.length>8||/\s.*\s/.test(k)))return ks.some(k=>stock[k]==="in")?"in":"out";return null}
/* 사이즈 사이에 상품 이름 같은 긴 옵션이 섞인 경우(가방 · 소품): 사이즈처럼 생긴 것만 남겨요 → 바뀌었으면 새 재고, 아니면 null */
function dropNameKeys(stock){const ks=Object.keys(stock||{});if(ks.length<2)return null;const sizeLike=k=>!(String(k).trim().length>12||/\s.*\s/.test(String(k).trim()))&&/^(XX?S|XX?L|XXXL|[2-4]XL|[SML]|FREE|F|ONE ?SIZE|O\/S|\d{1,3}(\.\d)?|US ?\d+(\.5)?|EU ?\d+|UK ?\d+(\.5)?|JP ?\d+)$/i.test(sizeKey(k));
  const good=ks.filter(sizeLike),bad=ks.filter(k=>!sizeLike(k)&&(k.length>8||/\s.*\s/.test(k)));if(!good.length||!bad.length)return null;
  const o={};for(const k of ks)if(!bad.includes(k))o[k]=stock[k];return o}
window.archiveDropNameKeys=dropNameKeys;
async function readProduct(url){
  const html=await getText(url);const doc=new DOMParser().parseFromString(html,"text/html");
  const P={url,name:"",brand:"",price:null,currency:"",images:[],stock:null,chart:null,shop:"",src:[]};
  const lds=parseLD(doc);const ld=lds[0]||{};if(lds.length)P.src.push("JSON-LD");if(meta(doc,"og:title"))P.src.push("og 태그");
  P.name=clean(ld.name)||meta(doc,"og:title","twitter:title")||clean(doc.title);
  const br=ld.brand||([].concat(ld.hasVariant||[])[0]||{}).brand;P.brand=clean(typeof br==="string"?br:br&&br.name)||meta(doc,"product:brand","og:brand");
  P.shop=meta(doc,"og:site_name");
  const imgs=[];const addI=v=>{if(!v)return;if(Array.isArray(v))return v.forEach(addI);if(typeof v==="object")return addI(v.url||v.contentUrl);const a=absUrl(v,url);if(a&&!imgs.includes(a))imgs.push(a)};
  lds.forEach(x=>{addI(x.image);[].concat(x.hasVariant||[]).forEach(v=>v&&addI(v.image))});doc.querySelectorAll('meta[property="og:image"],meta[property="og:image:secure_url"],meta[name="twitter:image"]').forEach(m=>addI(m.content));
  /* 상세 이미지 후보(상품 영역 큰 사진) */
  /* 카페24는 대표 사진(xans-product-image)과 추가 사진(xans-product-addimage)이 따로 있어요 · 추가 사진까지 먼저 담고, 상세 설명 이미지는 그다음 */
  doc.querySelectorAll(".xans-product-image img, .xans-product-addimage img, [class*=addimage] img, [class*=AddImage] img, .product-image img, .product__media img, [class*=gallery] img, [class*=Gallery] img").forEach(im=>{if(imgs.length<14)addI(im.getAttribute("ec-data-src")||im.getAttribute("data-src")||im.getAttribute("src"))});
  doc.querySelectorAll("#prdDetail img").forEach(im=>{if(imgs.length<14)addI(im.getAttribute("ec-data-src")||im.getAttribute("data-src")||im.getAttribute("src"))});
  /* 카페24 추가 사진은 작은 사진 → 큰 사진 주소로 · 대표 사진의 작은 사진은 큰 사진과 파일 이름이 달라서(주소를 바꾸면 깨진 사진) 큰 사진이 이미 있으면 빼고, 없으면 그대로 */
  {const c24=u=>/cafe24|poxo\.com|\/web\/product\//.test(u);const okI=imgs.filter(u=>/^https?:/.test(u)&&!/(logo|icon|sprite|blank|spacer)\b/i.test(u));
    const hasBig=okI.some(u=>c24(u)&&/\/product\/big\//.test(u));
    P.images=[...new Set(okI.filter(u=>!(hasBig&&c24(u)&&/\/product\/(small|medium|tiny)\//.test(u))).map(u=>c24(u)?u.replace(/\/product\/extra\/(small|medium|tiny)\//,"/product/extra/big/"):u))]}
  let offers=[];lds.forEach(x=>{const o=x.offers;if(o)offers=offers.concat(Array.isArray(o)?o:[o]);if(x.hasVariant)[].concat(x.hasVariant).forEach(v=>{if(v.offers)offers=offers.concat([].concat(v.offers).map(o=>({...o,name:o.name||v.name,size:v.size,color:v.color||(v.additionalProperty&&[].concat(v.additionalProperty).filter(a=>/colou?r|색/i.test(a.name||"")).map(a=>a.value)[0])||""})))})});
  const o0=offers.find(o=>o.price!=null||o.lowPrice!=null)||{};
  const pr=o0.price!=null?o0.price:o0.lowPrice;P.price=pr!=null?+String(pr).replace(/[^\d.]/g,""):null;P.currency=o0.priceCurrency||"";
  if(P.price==null){const a=meta(doc,"product:price:amount","og:price:amount","product:sale_price:amount");if(a)P.price=+a.replace(/[^\d.]/g,"");P.currency=P.currency||meta(doc,"product:price:currency","og:price:currency")}
  /* 쇼핑몰이 원화 금액에 USD 같은 다른 화폐 표시를 붙여 둔 경우(예: 199000 USD): 국내 쇼핑몰이고 금액이 3만 이상 · 100원 단위면 원화로 봐요 */
  if(P.price!=null&&P.currency&&!/^KRW$/i.test(P.currency)&&P.price>=30000&&P.price%100===0){let hh="";try{hh=new URL(url).hostname}catch(e){}if(/\.(kr|co\.kr)$|imweb\.me$|cafe24|godomall/i.test(hh)||/[가-힣]{2}/.test(P.name||"")){P.currency="KRW";P.src.push("원화로 보정")}}
  /* 사이즈별 재고 */
  const st={};offers.forEach(o=>{const nm=o.size||o.name||o.sku||"";if(!nm||!o.availability)return;const k=sizeKey(nm);st[k]=st[k]==="in"?"in":availOf(o.availability)});
  if(Object.keys(st).length>1)P.stock=st;
  const c24=cafe24Stock(html);if(c24){if(!(P.stock&&Object.keys(P.stock).length>1))P.stock=c24;P.src.push("카페24 재고")}
  const sh=await shopifyData(url,html);if(sh){P.src.push("Shopify");
    /* 페이지 제목이 색상 이름만(#색상 이름) 같은 일부면 쇼피파이의 전체 상품 이름으로 */
    if(sh.name&&(!P.name||(sh.name.length>P.name.length&&sh.name.toLowerCase().includes(clean(P.name).replace(/\s*[|–-].*$/,"").toLowerCase()))))P.name=sh.name;
    P.brand=P.brand||sh.brand;
    const sus=P.price!=null&&(!P.currency||/KRW/i.test(P.currency))&&P.price<1000;
    if((P.price==null||sus)&&sh.price!=null){P.price=sh.price;P.currency=sh.currency}sh.images.forEach(u=>{if(!P.images.includes(u))P.images.push(u)});if(sh.stock)P.stock=sh.stock}
  if(!P.stock){const gs=godoStock(doc);if(gs){P.stock=gs;P.src.push("고도몰 옵션 재고")}}
  /* 고도몰 모바일 페이지는 사이즈 정보를 화면을 연 뒤에 따로 불러와요 → 같은 쇼핑몰의 PC용 공개 페이지에서 재고를 읽어요 */
  if(!P.stock&&Http&&/\/goods\/goods_view\.php/i.test(url)&&!doc.querySelector('select[name="optionSnoInput"]')){try{const alt=url.replace(/\/\/m\./i,"//");const h2=await getText(alt,UA_PC);const gs=godoStock(new DOMParser().parseFromString(h2,"text/html"));if(gs){P.stock=gs;P.src.push("PC 페이지 재고")}}catch(e){}}
  if(!P.stock){const os=optionStock(doc);if(os){P.stock=os;P.src.push("옵션 품절 표시")}}
  if(!P.stock){const ss=scriptStock(html);if(ss){P.stock=ss;P.src.push("페이지 상품 데이터")}}
  /* 옵션이 사이즈가 아니라 상품 이름 · 모델명인 경우(가방 등): 사이즈 재고 대신 '전체 재고'로 */
  if(P.stock){const sw=sizelessWhole(P.stock);if(sw){P.whole=sw;delete P.stock;P.src.push("사이즈 없는 상품")}else{const d=dropNameKeys(P.stock);if(d)P.stock=d}}
  /* 주문 제작(커스텀 · 오더메이드): 재고 개념이 없는 상품 */
  try{const d2=doc.cloneNode(true);d2.querySelectorAll("script,style,noscript,footer,header,nav").forEach(n=>n.remove());
    /* 문의 게시판 · 후기 · 교환/반품/배송 안내 칸은 빼고 봐요 (쇼핑몰 기본 안내문의 '개별 주문제작상품' 같은 문장에 안 걸리게) */
    d2.querySelectorAll('[class*=qna],[id*=qna],[class*=review],[id*=review],[class*=board],[id*=board],[class*=exchange],[class*=refund],[class*=return_],[class*=delivery],[class*=guide_],[id*=guide]').forEach(n=>{if(!n.querySelector('select,[class*=option]'))n.remove()});
    const bt=clean(d2.body?d2.body.textContent:"").split(/(?<=[.。!?])\s+|\s+-\s+|\s*[·•]\s+/).filter(x=>!/교환|반품|환불|청약\s*철회|취소|배송비|불가능\s*합니다|불가합니다|A\/S|답변\s*완료/.test(x)).join(" ");
    if(!P.stock&&/주문\s*(과|후|시|즉시|하시면|이\s*들어오면)?\s*(동시에|바로)?\s*제작(?!\s*(은|이)?\s*(불가|안\s*돼|안\s*됩|하지\s*않))|주문\s*제작(?!\s*(은|이)?\s*(불가|안\s*돼|안\s*됩|하지\s*않))|제작(이|에)?\s*(되며|됩니다|들어가|기간|소요)|\d+\s*(주|일|영업일)\s*(정도|가량|이상)?\s*(소요|걸립)|커스텀\s*(오더|제작|부츠|슈즈)?|오더\s*메이드|수\s*제작|비스포크|made[\s-]*to[\s-]*order|bespoke|custom\s*order|\bMTO\b/i.test(bt+" "+P.name)){P.mto=true;P.src.push("주문 제작")}
    if(P.mto)P.closed=/(주문|오더|접수)\s*(이\s*)?(마감|종료|중단)|판매\s*(중지|종료)/.test(bt)}catch(e){}
  if(!P.stock){try{const i=html.search(/"(?:soldOut|isSoldOut|sold_out|stockQuantity|inventory)"/i);if(i>=0)devLog({k:"info",host:new URL(url).hostname,msg:"재고 데이터 모양: "+html.slice(Math.max(0,i-160),i+160).replace(/\s+/g," ")})}catch(e){}}
  /* 색상별 재고 */
  try{let by=null;
    const ldBy={};offers.forEach(o=>{const c=clean(o.color||"");const nm=o.size||"";if(!c||!nm||!o.availability)return;const k=sizeKey(nm);(ldBy[c]=ldBy[c]||{})[k]=(ldBy[c][k]==="in")?"in":availOf(o.availability)});
    if(Object.keys(ldBy).length>=2)by=ldBy;
    if(!by){const c=cafe24By(html);if(c)by=c}
    if(!by&&sh&&sh.by)by=sh.by;
    if(!by){const d=optionColors(doc);if(d)P.colorsOnly=d}
    if(by){P.stockBy=by;P.colors=Object.keys(by)}else if(P.colorsOnly)P.colors=P.colorsOnly}catch(e){}
  if(P.price==null){const pe=doc.querySelector('[itemprop=price][content],meta[itemprop=price]');if(pe)P.price=+String(pe.getAttribute("content")).replace(/[^\d.]/g,"")||null}
  /* 가격 글자: '326,000원' · '326,000 KRW' · '₩326,000' 모두 · 아임웹(real_price) 등 · 마지막엔 class에 price가 든 칸 (취소선 가격은 건너뜀) */
  if(P.price==null){const RX=/(?:₩|KRW)\s*([\d]{1,3}(?:,\d{3})+|\d{4,})|([\d]{1,3}(?:,\d{3})+|\d{4,})\s*(?:원|KRW)/i;
    const pick=sel=>{for(const el of doc.querySelectorAll(sel)){if(el.closest("del,s,strike,.consumer,.org_price,.origin_price,.original_price,.before_price"))continue;const m=clean(el.textContent).match(RX);if(m){P.price=+(m[1]||m[2]).replace(/,/g,"");P.currency=P.currency||"KRW";P.src.push("가격 글자");return true}}return false};
    pick('#span_product_price_text,.item_price,.prd_price,.price_info .price,.prdPrice,.price strong,strong.price,.sale_price,.real_price,.price')||pick('[class*="price" i]')}
  if(!P.stock&&offers.length===1&&offers[0].availability)P.whole=availOf(offers[0].availability);
  P.chart=normChart(findChart(doc));if(P.chart)P.src.push("실측표");P.htmlLen=html.length;
  /* 모바일 화면에 상세 설명이 안 들어 있는 쇼핑몰(카페24 일부): 같은 페이지의 PC 화면으로 한 번 더 */
  if(!P.chart&&Http&&/cafe24|EC_SDE|ec-base|\/product\/detail\.html|\/product\/[^/]+\/\d+\//i.test(html+" "+url)){try{const h2=await getText(url,UA_PC);const c2=findChart(new DOMParser().parseFromString(h2,"text/html"));if(c2){P.chart=c2;P.src.push("실측표(PC)")}}catch(e){}}
  try{P.sizePairs=sizePairsFrom((doc.body&&doc.body.textContent||"").replace(/\s+/g," "))}catch(e){}
  /* 상세 설명 이미지 (사이즈표가 사진으로 들어간 쇼핑몰이 많아요) */
  {const seen=new Set(P.images);P.detail=[...new Set([...doc.querySelectorAll("#prdDetail img, .cont img, .detail img, .detailArea img, .prd-detail img, [class*=detail] img, [class*=Detail] img, .product-description img, .product__description img, .rte img")]
    .map(im=>absUrl(im.getAttribute("ec-data-src")||im.getAttribute("data-src")||im.getAttribute("src"),url)).filter(u=>u&&/^https?:/.test(u)&&!/\.gif(\?|$)|(logo|icon|sprite|blank|spacer|btn_|ico_)/i.test(u)))].slice(0,12)}
  if(!P.brand){try{P.brand=guessBrand(doc,html,P,ld)}catch(e){}}
  /* 'OO Online Shop' → 'OO' (사이트 · 판매자 이름 꼬리 떼기) */
  P.brand=brandTail(P.brand);P.shop=brandTail(P.shop);
  if(P.brand){const bl=P.brand.toLowerCase();P.name=P.name.replace(new RegExp("^\\s*\\[\\s*"+P.brand.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\s*\\]\\s*","i"),"");if(P.name.toLowerCase().startsWith(bl+" "))P.name=P.name.slice(P.brand.length+1)}
  if(P.brand&&P.name.toLowerCase().startsWith(P.brand.toLowerCase()+" "))P.name=P.name.slice(P.brand.length+1);
  P.name=P.name.replace(/\s*[|·\-–]\s*[^|·\-–]{2,30}$/,m=>P.shop&&m.includes(P.shop)?"":m).trim();
  /* 주문 제작 상품이 품절(SOLDOUT)로 닫혀 있으면 '주문 마감' — 페이지 제목 · 상품 전체 품절 · 구매 버튼 자리의 '품절' 글자 */
  if(P.mto&&!P.closed){try{const t=clean(doc.title||"")+" "+clean((doc.querySelector('meta[property="og:title"]')||{}).content||"");
    const btn=[...doc.querySelectorAll('button,a[class*="buy" i],a[class*="btn" i],[class*="buy" i],[class*="purchase" i],[class*="soldout" i],[class*="sold_out" i]')].some(e=>e.children.length<=1&&/^(품절|일시\s*품절|sold\s*-?\s*out|구매\s*불가|주문\s*불가)$/i.test(clean(e.textContent)));
    if(/sold\s*-?\s*out|품절/i.test(t)||P.whole==="out"||btn){P.closed=true;P.src.push("주문 마감(품절)")}}catch(e){}}
  P.list=listPrice(doc,P,offers,sh);
  /* 할인 전 가격과 할인가를 따로 적어 두는 쇼핑몰: 할인가가 더 싸면 그게 실제로 내는 가격이에요 */
  {const v=+String(meta(doc,"product:sale_price:amount")||"").replace(/[^\d.]/g,"");if(v&&v<P.price&&v*10>=P.price)P.sale=v}
  if(!P.currency){const host=new URL(url).hostname;P.currency=/\.jp$/.test(host)?"JPY":/\.kr$|\.co\.kr$/.test(host)?"KRW":""}
  return P;
}
/* 개발자 기록 */
const LOGK="archive-devlog";
function devLog(e){if(e&&/잠깐 쉬어 달래요/.test(String(e.msg||"")))return;if((e.k==="fail"||e.k==="err")&&/Unable to resolve host|Failed to connect|timed? ?out|timeout|Network ?Error|ENOTFOUND|connection (abort|reset|refused)|인터넷/i.test(String(e.msg||"")))e={...e,k:"net"};try{const L=JSON.parse(localStorage.getItem(LOGK)||"[]");L.unshift({t:Date.now(),...e});localStorage.setItem(LOGK,JSON.stringify(L.slice(0,150)))}catch(x){}
  /* 문제 기록은 따로 모아요: '잘 읽었음' 기록이 많이 쌓여도 문제는 밀려서 지워지지 않게 · 같은 문제는 하나로 묶고 횟수만 · 최대 300개 */
  if(/^(fail|err|warn|user)$/.test(e.k))try{const t=Date.now(),x={t,...e},k=issueKey(x);let Q=JSON.parse(localStorage.getItem(ISSK)||"[]");const o=Q.find(q=>q.key===k);
    if(o){o.count=(o.count||1)+1;o.last=t;o.msg=String(e.msg||"").slice(0,200)}else Q.unshift({key:k,kind:e.k,host:e.host||"",url:e.url||"",msg:String(e.msg||"").slice(0,200),count:1,first:t,last:t});
    Q.sort((a,b)=>b.last-a.last);localStorage.setItem(ISSK,JSON.stringify(Q.slice(0,300)))}catch(x){}}
const ISSK="archive-issuelog";
const _readProduct=readProduct;
readProduct=async function(url){const t0=Date.now();let host="";try{host=new URL(url).hostname.replace(/^www\.|^m\./,"")}catch(e){}
  try{const P=await _readProduct(url);devLog({k:"ok",host,url,ms:Date.now()-t0,msg:[P.src.join("+")||"정보 없음",P.stock?"재고 "+Object.keys(P.stock).length+"개":"",P.images.length?"사진 "+P.images.length:"",P.chart?"실측표":""].filter(Boolean).join(" · ")});return P}
  catch(e){devLog({k:"fail",host,url,ms:Date.now()-t0,msg:String(e&&e.message||e)});throw e}};
window.addEventListener("error",e=>devLog({k:"err",msg:String(e.message||e.error)+(e.filename?" @"+e.filename.split("/").pop()+":"+e.lineno:"")}));
window.addEventListener("unhandledrejection",e=>devLog({k:"err",msg:"Promise: "+String(e.reason&&e.reason.message||e.reason)}));
window.archiveReadProduct=readProduct;window.__archiveRealFetch=()=>realFetch();
function fmtPrice(p,c){if(p==null||isNaN(p))return "";const sym=CUR[c]||(c?c+" ":"₩");return sym+(c==="USD"||c==="EUR"||c==="GBP"?p.toLocaleString("en-US",{minimumFractionDigits:p%1?2:0}):Math.round(p).toLocaleString("ko-KR"))}
function stamp(){const d=new Date();return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`}

/* 기록 화면: 가져오기 */
/* 이름 칸이 비었거나 PC가 임시로 넣은 "링크로 담음 · 쇼핑몰"이면 빈 칸으로 봐요 */
function nameBlank(){const v=($("fName").value||"").trim();return !v||/^링크로 담음/.test(v)}
async function realFetch(){
  let v=pickUrl($("fLink").value);
  if(!okUrl(v)){$("fetchStatus").textContent="https:// 로 시작하는 쇼핑몰 링크를 붙여넣어 주세요.";return}
  if(window.ARCHIVE_WEB){const raw=$("fLink").value;addSeller(v);const nm=nameFromShare(raw);if(nm&&nameBlank())$("fName").value=nm;
    {const nb=noFetchBrand(v);if(nb&&!$("fBrand").value)$("fBrand").value=nb}
    if(nameBlank()){let h="";try{h=new URL(v).hostname.replace(/^www\.|^m\./,"")}catch(e){}$("fName").value="링크로 담음 · "+h}
    window.__fillPending=v;$("fLink").value="";
    $("fetchStatus").innerHTML=noFetch(v)?"이 쇼핑몰은 앱이 읽지 않는 곳이라 링크만 넣었어요 · 이름은 직접 적거나 캡처를 붙여넣어 주세요":"PC 홈페이지는 쇼핑몰을 직접 못 읽어요 · 저장하면 <b>폰 아카이브</b>가 다음 동기화 때 사진 · 가격 · 재고 · 사이즈표를 채워요";
    if(noFetch(v))window.__fillPending=null;return}
  $("fetchStatus").innerHTML='<span class="spin"></span>상품 페이지 읽는 중…';$("fetchBtn").disabled=true;
  try{
    const raw=$("fLink").value;try{v=await resolveLink(v)}catch(e){}
    {let hv="";try{hv=new URL(v).hostname}catch(e){}if(SHORT.test(hv)&&/share\.google|goo\.gl|g\.co|search\.app/.test(hv)){addSeller(v);$("fLink").value="";
      $("fetchStatus").innerHTML=`구글 공유 링크라 앱이 읽지 못해요 · <button type="button" class="altshop" data-sfopen2="${escH(v)}">🌐 브라우저로 열기</button> → 열린 쇼핑몰 주소를 복사해서 링크 칸에 다시 붙여넣어 주세요`;return}}
    let termsNote="";
    if(!noFetch(v)&&NATIVE){const o=originOf(v);let t=termsNow(o);
      if(!termsFresh(t)){$("fetchStatus").innerHTML='<span class="spin"></span>처음 보는 쇼핑몰이에요 · 약관 확인 중…';t=await termsOf(o);$("fetchStatus").innerHTML='<span class="spin"></span>상품 페이지 읽는 중…'}
      if(t&&t.result==="ban"){addSeller(v);const nm=nameFromShare(raw);if(nm&&nameBlank()){$("fName").value=nm;$("fName").classList.add("flash")}
        $("fetchStatus").innerHTML=`이 쇼핑몰은 약관에서 자동 수집을 금지해서 링크${nm?"와 이름":""}만 넣었어요 · ${nm?"공식몰에서 사진 · 재고 · 사이즈표 찾는 중…":"이름을 넣으면 공식몰을 찾아요"} <button type="button" class="altshop" data-why="${escH(o)}">이유 보기</button>`;$("fLink").value="";
        if(nm){setTimeout(()=>toOfficial(raw,nm),0)}return}
      termsNote=t&&t.result==="clear"?"약관 확인됨 · ":t&&t.result==="unknown"?"약관 페이지는 못 찾았어요 · ":""}
    if(noFetch(v)){addSeller(v);const s0=recSellers.find(x=>x.url===v);if(s0){s0.shop=noFetchShop(v)||s0.shop;renderSellers()}
      {const nb=noFetchBrand(v);if(nb&&!$("fBrand").value)$("fBrand").value=nb}
      const nm=nameFromShare(raw);if(nm&&nameBlank()){$("fName").value=nm;$("fName").classList.add("flash")}
      $("fetchStatus").textContent=nm&&NATIVE?`${noFetchShop(v)||"이 쇼핑몰"} 링크와 이름을 넣었어요 · 공식몰에서 사진 · 재고 · 사이즈표 찾는 중…`:(nm?`${noFetchShop(v)||"이 쇼핑몰"} 약관에서 앱이 자동으로 정보를 가져가는 걸 금지해서, 링크와 이름만 넣었어요 · 사진은 캡처해서 직접 추가해 주세요`:`${noFetchShop(v)||"이 쇼핑몰"}은 앱이 읽을 수 없어서 링크만으로는 상품 이름을 몰라요 · 아래 📷 로 <b>상품 화면 캡처</b>를 넣거나, <b>이름을 적으면</b> 공식몰에서 찾아요`);
      if(!nm){$("fetchStatus").innerHTML=$("fetchStatus").textContent.replace("📷 로 상품 화면 캡처","📷 로 <b>상품 화면 캡처</b>").replace("이름을 적으면","<b>이름을 적으면</b>");const sp=$("shotPick");if(sp){sp.classList.add("flash");setTimeout(()=>sp.classList.remove("flash"),2400)}}
      $("fLink").value="";
      if(nm&&NATIVE){setTimeout(()=>toOfficial(raw,nm),0)}
      else if($("fName").value.trim()){$("fetchStatus").textContent=`✓ ${noFetchShop(v)||"판매처"} 상품 링크를 이 기록에 붙였어요`}
      else{askOfficial()}
      return}
    const P=await readProduct(v);
    /* 사이즈표: 상세의 '다시 가져오기'와 같은 함수 (chartForItem) — 이미 읽은 페이지를 넘겨서 다시 안 읽어요 */
    if(!P.chart||P.chartGen){try{const tmp={c:recCat,name:P.name||$("fName").value,brand:P.brand||$("fBrand").value,size:$("fSize").value,sellers:[{url:v,shop:P.shop||""}],chartImg:typeof recChartImg!=="undefined"?recChartImg:""};
      const r=await chartForItem(tmp,m=>{$("fetchStatus").innerHTML='<span class="spin"></span>'+m},[],{[v]:P});if(tmp.__readOk||!tmp.__readFail)window.__chartTried=true;window.__chartFail=!!tmp.__chartMiss;if(r){P.chart=r.chart;if(r.img)P.chartImg=r.img;P.chartGen=!!r.gen}}catch(e){}}
    addSeller(v);const s=recSellers.find(x=>x.url===v);
    if(s){s.shop=P.shop&&P.shop.length<20?P.shop:s.shop;s.price=fmtPrice(P.price,P.currency);if(P.stockBy)s.stockBy=P.stockBy;if(P.colors)setRecColors(P.colors);if(P.mto){s.mto=true;s.closed=!!P.closed}if(P.stock||P.stockBy){s.stock=stockFor(P,recOptColor)||P.stock;s.checked=stamp();s.ckAt=Date.now()}if(P.whole)s.warn=P.whole==="out"?"품절로 표시돼요":"";renderSellers()}
    const fill=[];
    if(P.name&&nameBlank()){$("fName").value=P.name;$("fName").classList.add("flash");fill.push("이름")}
    if(P.brand&&!$("fBrand").value){$("fBrand").value=P.brand;fill.push("브랜드")}
    if(P.price!=null&&!$("fPrice").value){const code=String(P.currency||"").toUpperCase(),sym=CUR[code]||(/^[A-Z]{3}$/.test(code)?code:"₩");const lp=recKind==="arc"&&(recBasis==="list"?P.list:P.sale);setCur(sym);$("fPrice").value=numText(lp||P.price,sym);fill.push(lp?basisName(recBasis):"가격")}
    if(P.chart&&(!recChart||!recChart.rows.some(r=>r.slice(1).some(Boolean)))){recChart=P.chart;if(P.chartImg)recChartImg=P.chartImg;renderChart();const ex=$("sztEx");if(ex)ex.hidden=true;fill.push(P.chartGen?"사이즈(나라별 환산)":P.chartImg?"사이즈표(상세 이미지)":"사이즈표")}
    $("fetchStatus").innerHTML='<span class="spin"></span>사진 가져오는 중…';
    const urls=P.images.slice(0,9);const got=[];let shut=0;
    await Promise.all(urls.map(async(u,i)=>{try{got[i]=await imageAsDataURL(u,1600)}catch(e){if(e&&e.noFetch)shut++}}));
    recCands=got.filter(Boolean);
    if(recCands.length){const _shotPh=window.__shotPhoto&&recPhotoUrl===window.__shotPhoto;if(_shotPh||(!recPhotoUrl&&!$("photo").classList.contains("has"))){recSel=[0];applyPick();window.__shotPhoto=null}else recSel=[];renderPicker();fill.push("사진 "+recCands.length+"장")}
    if(P.stock)fill.push("재고");
    $("fetchStatus").textContent=(fill.length?"✓ "+termsNote+fill.join(" · ")+" 가져왔어요":"페이지에서 읽을 수 있는 정보가 없었어요 · 직접 적어주세요")+(shut&&!recCands.length?" · 사진은 쇼핑몰이 앱에 막아 둬서 못 받았어요(캡처로 넣어 주세요)":"");
    $("fLink").value="";
  }catch(e){console.warn(e);addSeller(v);$("fetchStatus").textContent="이 쇼핑몰은 페이지를 읽지 못했어요 · 판매처만 추가했어요"+(e&&e.message?" ("+String(e.message).slice(0,40)+")":"");const nm=nameFromUrl(v);if(nm&&nameBlank())$("fName").value=nm}
  finally{$("fetchBtn").disabled=false}
}

/* 판매처 사진 다시 고르기: 저장된 판매처 링크(공식몰 먼저)에서 사진을 다시 읽어 와 고르게 해요
   · 아무것도 안 고르면 원래 사진 그대로 · 홈페이지(PC)는 쇼핑몰을 못 읽어서 폰 · 설치판만 */
document.addEventListener("click",async e=>{
  const b=e.target.closest("#repickBtn");if(!b)return;e.preventDefault();
  const form={name:$("fName").value,brand:$("fBrand").value};
  const ok=recSellers.filter(x=>x.url&&!noFetch(x.url)&&!/\(검색\)$/.test(x.shop||""));if(!ok.length)return;
  ok.sort((a,c)=>{const oa=(()=>{try{return isOfficialSeller(form,a)?0:1}catch(_){return 1}})(),oc=(()=>{try{return isOfficialSeller(form,c)?0:1}catch(_){return 1}})();return oa-oc});
  b.disabled=true;const st=$("fetchStatus");
  const cur=$("photo").querySelector("img");
  if(!window.__pickOrig)window.__pickOrig={url:recPhotoUrl||"",extra:recExtra.slice(),prev:cur?cur.src:""};
  let P=null,from=null;
  for(const s of ok){st.innerHTML='<span class="spin"></span>'+escH(s.shop||"판매처")+" 사진 읽는 중…";try{const Q=await readProduct(s.url);if(Q&&Q.images&&Q.images.length){P=Q;from=s;break}}catch(_){}}
  if(!P){st.textContent="판매처 페이지에서 사진을 찾지 못했어요 · 직접 올려 주세요";b.disabled=false;return}
  st.innerHTML='<span class="spin"></span>사진 가져오는 중…';
  const urls=P.images.slice(0,12);const got=[];
  await Promise.all(urls.map(async(u,i)=>{try{got[i]=await imageAsDataURL(u,1600)}catch(_){}}));
  recCands=got.filter(Boolean);recSel=[];renderPicker();b.disabled=false;
  st.textContent=recCands.length?"✓ "+(from.shop||"판매처")+" 사진 "+recCands.length+"장 · 누른 순서대로 ①이 대표 사진 · 안 고르면 지금 사진 그대로":"사진을 받지 못했어요 · 잠시 뒤 다시 해 주세요";
  const pg=$("pgal");if(pg&&!pg.hidden)pg.scrollIntoView({behavior:"smooth",block:"center"});
},true);

/* 재고 다시 확인 */
/* 빈 칸 채우기 (PC에서 담은 옷 · 반쯤 채워진 옷): '지금 확인' · 폰 자동 채우기가 같이 써요
   이름(비었거나 '링크로 담음') · 브랜드 · 대표 사진 · 가격 · 사이즈표 · 카테고리 추정 · '채울 것' 표시 */
/* 이름이 비었거나 '링크로 담음' · 쇼핑몰 주소(예: shop.com)로 저장된 경우는 빈 이름으로 봐요 */
function nameIsBlank(nm){nm=String(nm||"").trim();return !nm||/^링크로 담음/.test(nm)||/^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i.test(nm)}
window.archiveNameBlank=nameIsBlank;
function fillBlanks(it,P,s){let ch=false;if(it.offMiss&&s&&s.url){delete it.offMiss;ch=true}
  if(P.name&&nameIsBlank(it.name)&&!nameIsBlank(P.name)){it.name=clean(P.name);ch=true}
  if(P.brand&&!String(it.brand||"").trim()){it.brand=brandTail(P.brand);ch=true}
  if(!it.photo&&P.images&&P.images[0]){it.photo=P.images[0];ch=true}
  if(!String(it.price||"").trim()&&P.price!=null){const fp=fmtPrice(it.kind==="arc"&&(it.priceBasis==="list"?P.list:it.priceBasis==="paid"&&P.sale)||P.price,P.currency);if(fp){it.price=fp;ch=true}}
  if(!it.chart&&P.chart&&P.chart.rows&&P.chart.rows.length){it.chart=normChart(P.chart,it.c);ch=true}
  if(it.catGuess&&typeof CAT_GUESS!=="undefined"&&it.name&&!nameIsBlank(it.name)){const g=CAT_GUESS.find(([id,re])=>CATS.some(c=>c.id===id)&&re.test(it.name));if(g){it.c=g[0];const sb=g[2].find(([sid,re])=>re.test(it.name));it.s=sb?sb[0]:""}delete it.catGuess;ch=true}
  if(s&&!s.shop&&P.shop){s.shop=P.shop;ch=true}
  if(it.fillPending&&P.name){it.fillPending=false;ch=true}
  if(ch)it.upd=Date.now();return ch}
async function refreshItem(it,quiet){
  try{await fixShortSellers(it)}catch(e){}
  /* PC에서 담고 아직 안 채워진 옷은 '지금 확인'도 자동 채우기와 똑같이: 사진 전부 · 사이즈표까지 */
  const pcPend=!!(it.fillPending||it.fillFail);let moreDone=false;
  const res=[];for(const s of (it.sellers||[])){{let h0="";try{h0=new URL(s.url).hostname}catch(e){}if(SHORT.test(h0)||GSEARCH.test(h0)){res.push({s,ok:false});continue}}try{const P=await readProduct(s.url);
      if(!P.stock&&!P.whole&&!P.stockBy&&!P.mto){let h="";try{h=new URL(s.url).hostname}catch(e){}devLog({k:"fail",host:h,url:s.url,msg:"재고 사이즈 못 읽음 · "+String(it.name||"").slice(0,30)})}
      /* 공식몰이 기준: 위시 가격 · 사이즈표를 공식몰 값으로 맞춰요 */
      /* ₩ · ¥ · $ 가 아닌 화폐(SGD · EUR 등)는 원화로 바꿔서 보여요 */
      if(P.price!=null&&P.currency&&!/^(KRW|JPY|USD)$/i.test(P.currency)){try{const fx=await fxRates();const code=String(P.currency).toUpperCase();if(fx.r[code]){P.price=window.archiveFx.conv(+P.price,code,"KRW",fx.r);P.currency="KRW"}}catch(e){}}
      {const m=String(it.price||"").match(/^([A-Z]{3})\s*[\d,.]+$/);if(m&&!/^(KRW|JPY|USD)$/.test(m[1])&&P.price!=null){const fp=fmtPrice(P.price,P.currency);if(fp){it.price=fp;it.upd=Date.now()}}}
      /* 예전에 잘려 들어간 이름 · 브랜드 · 이상한 가격 바로잡기 */
      if(P.name&&it.name&&P.name.length>it.name.length&&P.name.toLowerCase().includes(String(it.name).toLowerCase().trim())){it.name=clean(P.name);it.upd=Date.now()}
      if(it.brand){const nb=brandTail(it.brand);if(nb!==it.brand){it.brand=nb;it.upd=Date.now()}}
      fillBlanks(it,P,s);
      if(pcPend&&!moreDone&&!noFetch(s.url)){moreDone=true;try{await fillMore(it,P,s.url)}catch(e){}it.fillPending=false;fillOk(it);it.upd=Date.now()}
      {const m=String(it.price||"").match(/^₩\s*([\d,]+)$/);if(m&&+m[1].replace(/,/g,"")<1000&&P.price!=null){const fp=fmtPrice(P.price,P.currency);if(fp){it.price=fp;it.upd=Date.now()}}}
      /* 브랜드 줄이 이름으로 들어간 경우(예: '영문 이름 한글 이름 0 21만') → 읽은 상품 이름으로 */
      if(P.name){const nm=String(it.name||"");let hostW="";try{hostW=new URL(s.url).hostname.replace(/^www\.|^m\./,"").split(".")[0]}catch(e){}
        const rec=typeof BR!=="undefined"?brFind(BR.brands,it.brand||""):null;const bn=[it.brand,s.shop,hostW,hostW.replace(/-?official$/,""),...((rec&&[rec.name,...(rec.aka||[])])||[])].filter(Boolean).map(brKey);
        const left=nm.replace(/\d+(?:\.\d)?\s*[만천]/g," ").replace(/[ⓘ①\d]/g," ").split(/\s+/).filter(w=>w&&!bn.includes(brKey(w))).join("");
        const junk=left.length<3||/\d(?:\.\d)?\s*[만천]\s*$/.test(nm);
        if(junk&&(isOfficialSeller(it,s)||/\d(?:\.\d)?\s*[만천]\s*$/.test(nm))){it.name=clean(P.name);it.upd=Date.now()}}
      if(isOfficialSeller(it,s)&&P.currency&&!/KRW/i.test(P.currency)&&/[가-힣]/.test(it.brand||"")){
        try{const u2=new URL(s.url);const h2=u2.hostname.replace(/^(international|global|intl|en|us|www-en)\./i,"");if(h2!==u2.hostname){u2.hostname=h2;const Q=await readProduct(u2.href);if(Q&&Q.price!=null&&(!Q.currency||/KRW/i.test(Q.currency))){P.price=Q.price;P.currency="KRW";if(Q.stock)P.stock=Q.stock;s.url=u2.href}}}catch(e){}
        if(P.currency&&!/KRW/i.test(P.currency)&&P.price!=null){try{const fx=await fxRates();const code=String(P.currency).toUpperCase();if(fx.r[code]){P.price=window.archiveFx.conv(+P.price,code,"KRW",fx.r);P.currency="KRW";s.note="해외 공식몰 가격을 원화로 바꿨어요"}}catch(e){}}}
      if(isOfficialSeller(it,s)){const fp=fmtPrice(P.price,P.currency);if(fp&&it.kind==="wish"&&it.price!==fp){it.price=fp;it.upd=Date.now()}
        if(P.chart&&P.chart.rows&&P.chart.rows.length&&(!it.chart||it.chartGen||it.chartSrc!=="official")){it.chart=normChart(P.chart,it.c);it.chartGen=false;it.chartSrc="official";it.upd=Date.now()}}const before={...(s.stock||{})},bp=s.price;
      const wasClosed=s.closed;if(P.mto){s.mto=true;s.closed=!!P.closed}
      /* 예전에 자동으로 붙은 '주문 제작' 표시: 재고를 제대로 읽었고 페이지에 주문 제작 표시가 없으면 떼요 (직접 바꾼 건 그대로) */
      else if(s.mto&&!s.mtoManual&&(P.stock||P.stockBy||P.whole)){s.mto=false;delete s.closed;it.upd=Date.now()}if(s.mto&&!quiet&&wasClosed!==undefined&&wasClosed!==s.closed)toast(`${s.shop}: ${s.closed?"주문이 마감됐어요":"주문이 다시 열렸어요"}`);s.price=fmtPrice(P.price,P.currency)||s.price;if(P.stockBy){s.stockBy=P.stockBy;if(P.colors&&!it.optColors)it.optColors=P.colors}if(P.stock||P.stockBy){s.stock=stockFor(P,it.optColor)||P.stock;const d=dropNameKeys(s.stock);if(d)s.stock=d}else if(P.whole){delete s.stock;delete s.stockBy}if(P.whole)s.whole=P.whole;s.checked=stamp();s.ckAt=Date.now();s.warn=P.whole==="out"?"품절로 표시돼요":"";res.push({s,before,bp,ok:true})}
    catch(e){res.push({s,ok:false,why:e&&(e.noFetch||e.paused)?e.message:""})}}
  if(!quiet){const ok=res.filter(r=>r.ok).length;toast(ok?`${ok}곳 확인했어요 · ${stamp()}`:(res.find(r=>r.why)||{}).why||"판매처 페이지를 읽지 못했어요")}
  return res}
document.addEventListener("click",async e=>{
  /* PC 홈페이지: 쇼핑몰을 못 읽으니 '폰이 다시 확인할 것'으로 표시만 → 폰 앱이 열리면 채워요 */
  if(!NATIVE&&window.ARCHIVE_WEB&&e.target.closest("#stRefresh")){e.stopImmediatePropagation();e.preventDefault();const it=ITEMS.find(x=>x.id===dtId);if(!it)return;
    it.fillPending=true;it.upd=Date.now();await persistAll();if(typeof renderPins==="function")renderPins();toast("폰 아카이브를 열면 이 옷을 다시 확인해서 빈 칸을 채워요");if(G.on)try{await syncNow(false)}catch(_){}return}
  if(!NATIVE)return;
  if(e.target.closest("#stRefresh")){e.stopImmediatePropagation();e.preventDefault();const it=ITEMS.find(x=>x.id===dtId);if(!it)return;
    const b=e.target.closest("#stRefresh");b.disabled=true;b.textContent="확인 중…";await refreshItem(it);openDetail(it.id);persistAll();if(typeof renderPins==="function")renderPins();return}
},true);

/* 앱 열 때: 알림 켠 위시 확인 */
async function checkAlerts(force){
  if(!force){let ev="open";try{ev=localStorage.getItem("archive-check")||"open"}catch(e){}const last=+(localStorage.getItem("archive-lastcheck")||0),gap={open:0,"1h":36e5,"1d":864e5}[ev]||0;if(Date.now()-last<gap)return}
  try{localStorage.setItem("archive-lastcheck",String(Date.now()))}catch(e){}
  const L=ITEMS.filter(x=>x.kind==="wish"&&x.alert&&(x.alert.restock||x.alert.price));const news=[];
  for(const it of L){const my=(typeof myCols==="function"?myCols(it).names[0]:"")||"";
    const res=await refreshItem(it,true);
    for(const r of res){if(!r.ok)continue;
      if(it.alert.restock&&my&&r.s.stock&&r.s.stock[my]==="in"&&r.before[my]&&r.before[my]!=="in")news.push([`${my} 재입고`,`${(it.brand?it.brand+" ":"")+it.name} · ${r.s.shop} ${r.s.price||""}`,it.id]);
      if(it.alert.price&&priceDrop(r.bp,r.s.price,it.alert.target))news.push(["가격 내려감",`${(it.brand?it.brand+" ":"")+it.name} · ${r.bp} → ${r.s.price}`,it.id])}}
  if(L.length){persistAll();if(typeof renderPins==="function")renderPins()}
  news.forEach((n,i)=>setTimeout(()=>showNotif(n[0],n[1],n[2]),1500+i*5500));
}

/* ---------- 3) 백업 ---------- */
async function buildBackup(){await persistAll();
  let prefs={};try{prefs=JSON.parse(localStorage.getItem("archive-prefs")||"{}")}catch(e){}
  return JSON.stringify({app:"archive",v:1,at:new Date().toISOString(),items:ITEMS,prefs})}
/* 백업 파일 암호: 암호 글자는 저장하지 않고, 암호로 만든 열쇠(꺼내 볼 수 없는 형태)만 이 기기에 둬요 */
const KDF_N=600000;
const toB64=a=>{let s="";for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode.apply(null,a.subarray(i,i+32768));return btoa(s)};
const fromB64=t=>{const s=atob(t),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a};
async function pwKey(pw,salt,n){const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(pw.normalize("NFC")),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:n},k,{name:"AES-GCM",length:256},false,["encrypt","decrypt"])}
async function putMeta(k,v){await dbReady();const t=tx("meta","readwrite");v===undefined?t.objectStore("meta").delete(k):t.objectStore("meta").put(v,k);return new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=t.onabort=()=>no(t.error)})}
async function lockFile(json){const K=await getOne("meta","bkkey");if(!K||!K.key)throw new Error("nokey");const iv=crypto.getRandomValues(new Uint8Array(12));
  const d=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},K.key,new TextEncoder().encode(json)));
  return JSON.stringify({app:"archive",locked:1,kdf:"PBKDF2-SHA256",n:K.n,salt:toB64(K.salt),iv:toB64(iv),data:toB64(d)})}
/* 잠긴 백업 파일 열기: 이 기기의 열쇠로 먼저 열어 보고, 안 되면 암호를 물어봐요 · 취소하면 null */
async function openLocked(j){const salt=fromB64(j.salt),iv=fromB64(j.iv),data=fromB64(j.data),n=+j.n;if(!(n>0&&n<=5e6))throw new Error("bad");
  const open=async k=>JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv},k,data)));let out=null;
  try{const K=await getOne("meta","bkkey");if(K&&K.key&&toB64(K.salt)===j.salt)out=await open(K.key)}catch(e){}
  if(!out)await askSecret({title:"잠긴 백업 파일이에요",note:"이 파일을 만들 때 정한 암호를 적어 주세요.",check:async pw=>{try{out=await open(await pwKey(pw,salt,n));return ""}catch(e){return "암호가 다르거나 파일이 깨졌어요"}}});
  return out}
window.archiveBkLock=async on=>{
  if(!on){setOpt("bkLock",false);try{await putMeta("bkkey")}catch(e){}toast("이제 만드는 백업 파일은 잠기지 않아요");return}
  if(!(window.crypto&&crypto.subtle)){toast("이 기기에서는 백업 파일을 잠글 수 없어요");return}
  const ok=await askSecret({title:"백업 파일 암호 정하기",note:"8자 이상으로 정해 주세요. 앱은 암호를 따로 보관하지 않아서, 잊으면 잠긴 백업 파일을 열 수 없어요.",twice:true,check:async pw=>{const salt=crypto.getRandomValues(new Uint8Array(16));await putMeta("bkkey",{key:await pwKey(pw,salt,KDF_N),salt,n:KDF_N});return ""}});
  if(ok){setOpt("bkLock",true);toast("이제 만드는 백업 파일은 암호로 잠겨요")}};
async function exportBackup(){
  try{let json=await buildBackup();
    /* 잠그지 못하면 안 잠긴 파일을 만들지 않고 멈춰요 */
    if(opts.bkLock)try{json=await lockFile(json)}catch(e){console.warn(e);toast("백업 파일을 잠그지 못해서 만들지 않았어요 · 설정 › 보안에서 암호를 다시 정해 주세요");return}
    const d=new Date(),name=`archive-backup-${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}-${String(d.getHours()).padStart(2,"0")}${String(d.getMinutes()).padStart(2,"0")}.json`;
    if(FS){let saved="";try{await FS.writeFile({path:"Archive/"+name,data:json,directory:"DOCUMENTS",encoding:"utf8",recursive:true});saved="문서 › Archive 폴더"}catch(e){}
      const c=await FS.writeFile({path:name,data:json,directory:"CACHE",encoding:"utf8"});
      try{localStorage.setItem("archive-lastbackup",stamp())}catch(e){}
      if(Share){try{await Share.share({title:"아카이브 백업",text:"아카이브 기록 백업 파일",files:[c.uri],dialogTitle:"백업 파일 보관할 곳"});}catch(e){}}
      toast(saved?`백업했어요 · ${saved}에도 저장했어요`:"백업 파일을 만들었어요 · 드라이브나 파일 앱에 보관해 주세요")}
    else{const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([json],{type:"application/json"}));a.download=name;a.click();toast("백업 파일을 내려받았어요")}
    if(typeof renderAcct==="function")renderAcct();
  }catch(e){console.warn(e);toast("백업을 만들지 못했어요")}}
function importBackup(){const inp=document.createElement("input");inp.type="file";inp.accept="*/*";
  inp.onchange=async()=>{const f=inp.files&&inp.files[0];if(!f)return;toast("불러오는 중…");try{const txt=await f.text();let j;try{j=JSON.parse(txt.replace(/^\uFEFF/,""))}catch(e){devLog({k:"err",msg:"백업 파일 읽기: "+f.name+" "+f.size+"B"});throw e}if(j.app==="archive"&&j.locked){j=await openLocked(j);if(!j){toast("불러오지 않았어요");return}}if(j.app!=="archive"||!Array.isArray(j.items))throw 0;
      const cur=new Map(ITEMS.map(x=>[x.id,x]));let add=0,upd=0;j.items.forEach(x=>{if(cur.has(x.id)){const {upd:_u,fu:_f,...rest}=x;Object.assign(cur.get(x.id),rest);upd++}
        /* 지웠던 옷을 되살릴 때는 '지금 고친 것'으로 (안 그러면 다음 동기화가 다시 지워요) */
        else{if(DELS[x.id]&&DELS[x.id]>=(+x.upd||0))x.upd=Date.now();ITEMS.push(x);add++}});
      if(j.prefs&&confirm("설정(내 사이즈 · 테마 등)도 백업 때 것으로 바꿀까요?")){localStorage.setItem("archive-prefs",JSON.stringify(j.prefs))}
      try{restoreBR(j.brands)}catch(e){}
      await persistAll();renderPins();updateCounts();toast(`불러왔어요 · 새 기록 ${add}개, 겹친 기록 ${upd}개 갱신`);if(typeof G!=="undefined"&&G.on)setTimeout(()=>uploadBackup(true).then(()=>{toast("드라이브에도 백업했어요");if($("acctCard"))renderAcct()}).catch(()=>{}),1500);if(j.prefs)setTimeout(()=>location.reload(),1200)}
    catch(e){toast("아카이브 백업 파일이 아니에요")}};inp.click()}
window.archiveExport=exportBackup;window.archiveImport=importBackup;

/* 최근 앱 화면에서 가리기 (폰 앱에서만) */
{const SC=NATIVE?plug("ArchiveScreen"):null;window.archiveRecents=on=>{if(SC)Promise.resolve(SC.hideRecents({on})).catch(()=>{})};
  if(SC)window.archiveRecents(opts.recents);else{document.querySelector('[data-opt="recents"]').disabled=true;$("recentsSub").textContent="폰 앱에서만 작동해요"}}

/* ---------- 4) 뒤로가기 버튼 ---------- */
function onBack(){
  const on=id=>{const el=$(id);return el&&el.classList.contains("on")};const click=id=>{const b=$(id);if(b)b.click()};
  if(window.archiveZoom&&window.archiveZoom.isOpen())return window.archiveZoom.close();
  const pw=$("pwBox");if(pw)return pw.cancel();
  const ob=$("ob");if(ob&&!ob.hidden){if(typeof obStep!=="undefined"&&obStep>0){obStep--;obRender()}return}
  const lk=$("lock");if(lk&&!lk.hidden)return;
  if(on("ed"))return click("edBack");
  if(on("dev"))return click("devBack");
  if(on("searchPanel"))return click("srBack");
  if(on("brandsPanel"))return click("brBack");
  if(on("statsPanel"))return click("stBack");
  if(on("detail"))return click("dtBack");
  if(on("rec"))return click("recClose");
  if(on("settings"))return click("setBack");
  if(document.querySelector(".drawer.on,.drawer.open,#app.menu-open")||($("menuBtn")&&$("menuBtn").getAttribute("aria-expanded")==="true"))return setMenu(false);
  if(!$("catView").hidden)return goHome();
  if(AppP&&AppP.minimizeApp&&!window.__noExit)AppP.minimizeApp();
}
if(AppP)AppP.addListener("backButton",onBack);
/* PC(홈페이지 · 설치 프로그램): 브라우저 뒤로가기(Alt+←, 마우스 뒤로 버튼, 스와이프)는 아카이브 안에서 한 단계 뒤로 · 첫 화면에서는 나가지 않아요 */
if(window.ARCHIVE_WEB||window.archiveDesktop){window.__noExit=true;
  try{history.replaceState({archive:0},"");history.pushState({archive:1},"")}catch(e){}
  addEventListener("popstate",()=>{try{onBack()}catch(e){}try{history.pushState({archive:1},"")}catch(e){}})}
window.archiveBack=onBack;

/* ---------- 5) 시안 문구 → 실제 앱 문구 ---------- */
document.title="아카이브";
const ver=$("verTap");if(ver)ver.innerHTML="ARCHIVE v"+(window.ARCHIVE_VERSION||"0.1")+(window.ARCHIVE_DEV?" · DEV":"")+"<br>EST. 2026";
document.querySelectorAll('[data-later="시안이라 지울 기록이 없어요"]').forEach(b=>{b.removeAttribute("data-later");b.onclick=async()=>{if(!confirm("모든 옷 기록을 지울까요? 되돌릴 수 없어요. 먼저 백업을 권해요."))return;ITEMS.splice(0);await persistAll();renderPins();updateCounts();toast("모든 기록을 지웠어요")}});
const _toast=window.toast;window.toast=function(t){t=String(t).replace(/ · 시안이라 새로고침하면 사라져요/,"");return _toast(t)};
/* PC 홈페이지도 시안 예시(가짜 사진 · 예시 사이즈표) 대신 "링크만 담고 폰이 채움"으로 */
if(NATIVE||window.ARCHIVE_WEB){
  $("fetchBtn").onclick=realFetch;
  /* 상품 사진 예시 타일 대신 실제 사진만 */
  window.showPhotoPicker=function(){};
  window.fillExampleChart=function(){};
}





/* 저장 공간을 브라우저가 임의로 비우지 않게 요청 */
try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist()}catch(e){}

/* ---------- 6) 개발자 화면 (개발자 빌드에만) ---------- */
if(window.ARCHIVE_DEV){
  const ago=t=>{const s=(Date.now()-t)/1000;return s<60?"방금":s<3600?Math.floor(s/60)+"분 전":s<86400?Math.floor(s/3600)+"시간 전":Math.floor(s/86400)+"일 전"};
  const kb=n=>n>1048576?(n/1048576).toFixed(1)+"MB":Math.round(n/1024)+"KB";
  let lastTest=null;
  let ibBox=null,ibTab="open",ibErr="";
  const ibHTML=()=>{if(ibErr)return `<p class="sub" style="margin:10px 0 0">${escH(ibErr)}</p>`;if(!ibBox)return '<p class="sub" style="margin:10px 0 0">\'열기\'를 누르면 드라이브의 문제함을 읽어 와요.</p>';
    const all=ibBox.issues||[],L=all.filter(x=>ibTab==="all"||(ibTab==="fixed"?x.status==="fixed":x.status!=="fixed"));
    const nOpen=all.filter(x=>x.status!=="fixed").length;
    const kindL={fail:"실패",warn:"확인",odd:"이상",user:"직접 신고",ok:"정보"};
    return `<p class="sub" style="margin:10px 0 6px">고칠 문제 ${nOpen}개 · 고친 문제 ${all.length-nOpen}개${ibBox.updated?" · 마지막 보냄 "+ago(Date.parse(ibBox.updated)):""}</p>`+
      (L.length?L.map(x=>`<div class="ibi${x.status==="fixed"?" ibfix":""}"><div class="ibh"><span class="ibk">${x.status==="fixed"?"✓ 고침":escH(kindL[x.kind]||x.kind||"문제")}</span><b>${escH(x.host||"?")}</b>${x.count>1?`<span class="ibn">×${x.count}</span>`:""}${x.reopened?'<span class="ibn">다시 생김</span>':""}</div>
        <div class="ibm">${escH(x.msg||"")}</div>
        ${x.url?`<a class="ibu" href="${escH(/^https?:\/\//i.test(x.url)?x.url:"#")}" target="_blank" rel="noopener">${escH(x.url.replace(/^https?:\/\//,"").slice(0,60))}</a>`:""}
        <div class="ibt">${x.last?ago(x.last):""}${x.ver?" · v"+escH(x.ver):""}${x.status==="fixed"&&x.why?" · 고친 내용: "+escH(x.why):""}</div></div>`).join(""):'<p class="sub" style="margin:6px 0 0">없어요 👍</p>')};
  const ibLoad=async()=>{ibErr="";$("ibOut").innerHTML='<p class="sub" style="margin:10px 0 0">읽는 중…</p>';
    try{ibBox=await loadIssueBox();if(!ibBox)ibErr="아직 문제함이 없어요 · 문제 보내기를 먼저 눌러 주세요"}catch(e){ibErr="문제함을 못 읽었어요 · 구글 동기화가 켜져 있는지 확인해 주세요"}renderDev()};
  window.renderDev=async function(){
    let L=[];try{L=JSON.parse(localStorage.getItem(LOGK)||"[]")}catch(e){}
    const today=new Date().toDateString(),reads=L.filter(x=>(x.k==="ok"||x.k==="fail")&&new Date(x.t).toDateString()===today);
    const by={};L.filter(x=>x.k==="ok"||x.k==="fail").forEach(x=>{const b=by[x.host]||(by[x.host]={ok:0,fail:0,last:0,lastK:""});b[x.k]++;if(x.t>b.last){b.last=x.t;b.lastK=x.k}});
    let ev="open";try{ev=localStorage.getItem("archive-check")||"open"}catch(e){}
    let est={};try{est=navigator.storage&&navigator.storage.estimate?await navigator.storage.estimate():{}}catch(e){}
    let pers=false;try{pers=navigator.storage&&navigator.storage.persisted?await navigator.storage.persisted():false}catch(e){}
    const photos=ITEMS.reduce((n,x)=>n+(x.photo?1:0)+((x.photos||[]).length),0);
    const lc=+(localStorage.getItem("archive-lastcheck")||0);
    $("devBody").innerHTML=`
    <div class="dv"><h3>링크 읽기 테스트</h3>
      <div class="dvin"><input id="dvUrl" type="url" placeholder="https:// 상품 링크" inputmode="url"><button type="button" id="dvRun">읽기</button></div>
      <div id="dvOut">${lastTest||'<p class="sub" style="margin:8px 0 0">링크를 넣으면 앱이 그 페이지에서 무엇을 읽었는지 그대로 보여줘요. 저장은 안 해요.</p>'}</div></div>
    <div class="dv"><h3>문제함</h3><div class="sub">문제 보내기로 모은 문제를 그대로 보여줘요 · Claude가 고친 건 '고침'으로 바뀌어요</div>
      <div class="chips" id="ibChips" style="margin-top:10px">${[["open","고칠 문제"],["fixed","고친 문제"],["all","전부"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${ibTab===v}">${l}</button>`).join("")}<button type="button" id="ibLoad">${ibBox?"새로고침":"열기"}</button></div>
      <div id="ibOut">${ibHTML()}</div></div>
    <div class="dv"><h3>오늘 쇼핑몰 확인</h3><div class="big">${reads.length}<small> 번 · 실패 ${reads.filter(x=>x.k==="fail").length}</small></div>
      <div class="sub" style="margin-top:8px">링크 가져오기 · 지금 확인 · 알림 확인을 모두 센 횟수예요 · 마지막 알림 확인 ${lc?ago(lc):"없음"}</div></div>
    <div class="dv"><h3>재고 · 가격 자동 확인 간격</h3><div class="sub">너무 자주 확인하면 쇼핑몰이 차단할 수 있어요</div>
      <div class="chips" id="ckChips">${[["open","앱 열 때마다"],["1h","1시간에 한 번"],["1d","하루에 한 번"]].map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${ev===v}">${l}</button>`).join("")}</div></div>
    <div class="dv"><h3>쇼핑몰별 결과</h3><div class="rows">${Object.keys(by).length?Object.entries(by).sort((a,b)=>b[1].last-a[1].last).slice(0,12).map(([h,b])=>`<div><span>${escH(h)}<small>${ago(b.last)} · ${b.lastK==="ok"?"성공":"실패"}</small></span><b>${b.ok} / <span style="color:${b.fail?"#ff8a73":"inherit"}">${b.fail}</span></b></div>`).join(""):`<div><span>아직 기록 없어요</span><b></b></div>`}</div>
      <p class="sub" style="margin:8px 0 0">성공 / 실패 횟수</p></div>
    <div class="dv"><h3>최근 기록</h3><div class="dlog">${L.slice(0,25).map(x=>`<div class="${x.k}"><i>${new Date(x.t).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit",hour12:false})}</i><b>${x.k==="ok"?"성공":x.k==="fail"?"실패":"오류"}</b><span>${escH(x.host?x.host+" · ":"")}${escH(x.msg||"")}${x.ms?" · "+x.ms+"ms":""}</span></div>`).join("")||'<p class="sub" style="margin:0">아직 없어요</p>'}</div>
      <div class="dvbtns"><button type="button" id="dvLogCopy">기록 복사</button><button type="button" id="dvLogClear">기록 지우기</button></div></div>
    <div class="dv"><h3>저장소</h3><div class="rows">
      <div><span>옷 기록</span><b>${ITEMS.length}개 · 위시 ${ITEMS.filter(x=>x.kind==="wish").length}</b></div>
      <div><span>사진</span><b>${photos}장</b></div>
      <div><span>사용 중</span><b>${est.usage!=null?kb(est.usage):"알 수 없음"}${est.quota?" / "+kb(est.quota):""}</b></div>
      <div><span>영구 저장<small>폰이 공간 부족해도 안 지움</small></span><b style="color:${pers?"#7fc79a":"#f0a35e"}">${pers?"켜짐":"꺼짐"}</b></div></div></div>
    <div class="dv"><h3>도구</h3><div class="dvbtns col">
      <button type="button" id="dvAlert">알림 켠 위시 지금 확인</button>
      <button type="button" id="dvNotif">테스트 알림 띄우기</button>
      <button type="button" id="dvClean">안 쓰는 사진 정리</button>
      <button type="button" id="dvJson">기록 JSON 복사 (사진 빼고)</button>
      <button type="button" id="dvOb">처음 시작 화면 다시 보기</button></div></div>
    <div class="dv"><h3>앱 정보</h3><div class="rows">
      <div><span>버전</span><b>v${escH(window.ARCHIVE_VERSION||"0.1")} · DEV</b></div>
      <div><span>실행 환경</span><b>${NATIVE?"안드로이드 앱":"브라우저"}</b></div>
      <div><span>WebView</span><b>${escH((navigator.userAgent.match(/Chrome\/[\d.]+/)||[""])[0])}</b></div>
      <div><span>외부 API</span><b>없음 · 0원</b></div></div></div>
    <p class="sub" style="margin:18px 4px 0;line-height:1.6">이 화면은 내 폰용 개발자 빌드에만 있어요. 일반 빌드에는 메뉴가 없어요.</p>`;
    const cp=async t=>{try{await navigator.clipboard.writeText(t);toast("복사했어요")}catch(e){const a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();document.execCommand("copy");a.remove();toast("복사했어요")}};
    $("ibLoad").onclick=ibLoad;
    $("ibChips").onclick=e=>{const b=e.target.closest("button[data-v]");if(!b)return;ibTab=b.dataset.v;renderDev()};
    $("ckChips").onclick=e=>{const b=e.target.closest("button");if(!b)return;try{localStorage.setItem("archive-check",b.dataset.v)}catch(x){}renderDev();toast(b.textContent+" 확인하도록 바꿨어요")};
    $("dvRun").onclick=async()=>{const u=$("dvUrl").value.trim();if(!okUrl(u)){toast("https:// 링크를 넣어주세요");return}
      $("dvOut").innerHTML='<p class="sub" style="margin:8px 0 0">읽는 중…</p>';const t0=Date.now();
      try{const P=await readProduct(u);const ms=Date.now()-t0;
        lastTest=`<div class="rows dvres">
          <div><span>읽은 방식</span><b>${escH(P.src.join(" + ")||"없음")}</b></div>
          <div><span>이름</span><b>${escH(P.name||"–")}</b></div><div><span>브랜드</span><b>${escH(P.brand||"–")}</b></div>
          <div><span>가격</span><b>${escH(fmtPrice(P.price,P.currency)||"–")}</b></div><div><span>사진</span><b>${P.images.length}장</b></div>
          <div><span>재고</span><b>${P.stock?escH(Object.entries(P.stock).map(([k,v])=>k+(v==="in"?"✓":v==="out"?"✕":"?")).join(" ")):escH(P.whole||"–")}</b></div>
          <div><span>실측표</span><b>${P.chart?P.chart.cols.length+"사이즈 × "+P.chart.rows.length+"항목":"–"}</b></div>
          <div><span>페이지 크기 · 시간</span><b>${kb(P.htmlLen||0)} · ${ms}ms</b></div></div>
          <div class="dvbtns"><button type="button" id="dvCopyRes">결과 JSON 복사</button></div>`;
        $("dvOut").innerHTML=lastTest;window.__lastDev=P;$("dvCopyRes").onclick=()=>cp(JSON.stringify(window.__lastDev,null,2))}
      catch(e){lastTest=`<p class="sub" style="margin:8px 0 0;color:#ff8a73">실패: ${escH(String(e.message||e))} · ${Date.now()-t0}ms</p>`;$("dvOut").innerHTML=lastTest}};
    $("dvLogCopy").onclick=()=>cp(localStorage.getItem(LOGK)||"[]");
    $("dvLogClear").onclick=()=>{localStorage.removeItem(LOGK);renderDev();toast("기록을 지웠어요")};
    $("dvAlert").onclick=async()=>{toast("확인 중…");await checkAlerts(true);renderDev();toast("확인했어요")};
    $("dvNotif").onclick=()=>{const it=ITEMS.find(x=>x.kind==="wish")||ITEMS[0];if(it)showNotif("테스트 알림",(it.brand?it.brand+" ":"")+it.name,it.id)};
    $("dvClean").onclick=async()=>{await persistAll();await cleanupPhotos();renderDev();toast("정리했어요")};
    $("dvJson").onclick=()=>cp(JSON.stringify(ITEMS.map(x=>({...x,photo:x.photo?"(사진)":"",photos:(x.photos||[]).length,chartImg:x.chartImg?"(사진)":""})),null,2));
    $("dvOb").onclick=()=>{closeDev();setTimeout(()=>{if(typeof openOnboarding==="function")openOnboarding()},200)};
  };
}

/* ---------- 8) Google 로그인 · 드라이브 자동 백업 ---------- */
const GCLIENT=window.ARCHIVE_GOOGLE_CLIENT||"";
const SL=NATIVE?plug("SocialLogin"):(window.ARCHIVE_WEB?webSL():null);
/* PC 홈페이지: 구글 로그인 (Google Identity Services · 이 브라우저에서만) */
function webSL(){const load=()=>new Promise((ok,no)=>{if(window.google&&google.accounts&&google.accounts.oauth2)return ok();const sc=document.createElement("script");sc.src="https://accounts.google.com/gsi/client";sc.async=true;sc.onload=()=>ok();sc.onerror=()=>no(new Error("구글 로그인 창을 불러오지 못했어요"));document.head.appendChild(sc)});
  const ask=prompt=>new Promise((ok,no)=>{load().then(()=>{const c=google.accounts.oauth2.initTokenClient({client_id:GCLIENT,scope:SCOPES.join(" "),prompt,callback:r=>r&&r.access_token?ok(r):no(new Error((r&&r.error)||"로그인 실패")),error_callback:e=>no(new Error((e&&e.type)||"로그인 취소"))});c.requestAccessToken()}).catch(no)});
  const wrap=async r=>{let p={};try{p=await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo",{headers:{Authorization:"Bearer "+r.access_token}})).json()}catch(e){}return {result:{accessToken:{token:r.access_token},profile:{email:p.email||"",name:p.name||"",imageUrl:p.picture||""}}}};
  return {initialize:async()=>{await load()},login:async()=>wrap(await ask("consent")),refresh:async()=>wrap(await ask("")),logout:async()=>({})}}
const SCOPES=["email","profile","https://www.googleapis.com/auth/drive.appdata","https://www.googleapis.com/auth/drive.file"];
const WF=(window.CapacitorWebFetch||window.fetch).bind(window);
const BKNAME="archive-backup.json";
let G={};try{G=JSON.parse(localStorage.getItem("archive-google")||"{}")}catch(e){}
function saveG(){try{localStorage.setItem("archive-google",JSON.stringify(G))}catch(e){}}
let slReady=null;
function slInit(){if(!SL||!GCLIENT)return Promise.reject(new Error("Google 로그인 준비 안 됨"));if(!slReady)slReady=SL.initialize({google:{webClientId:GCLIENT}});return slReady}
const gAvailable=()=>!!(SL&&GCLIENT);
function takeLogin(res){const r=(res&&res.result)||res||{};const at=r.accessToken;const tok=typeof at==="string"?at:(at&&(at.token||at.accessToken));
  if(!tok)throw new Error("드라이브 권한을 받지 못했어요");const p=r.profile||{};
  G={on:true,email:p.email||G.email||"",name:p.name||p.givenName||G.name||"",img:p.imageUrl||G.img||"",token:tok,at:Date.now(),auto:G.auto!==false,last:G.last||"",lastHash:G.lastHash||"",need:false};saveG();return G}
async function gLogin(){await slInit();const res=await SL.login({provider:"google",options:{scopes:SCOPES}});return takeLogin(res)}
async function gToken(interactive){
  if(G.on&&G.token&&Date.now()-(G.at||0)<50*60*1000)return G.token;
  if(!G.on)throw new Error("로그인 필요");
  /* 화면 없이 새 출입증 받기 (이미 허락한 계정이면 창이 안 떠요) */
  try{const GA=NATIVE?plug("ArchiveGAuth"):null;if(GA){const r=await GA.silent();if(r&&r.token){G.token=r.token;G.at=Date.now();G.need=false;saveG();return G.token}}}catch(e){}
  try{await slInit();if(SL.refresh){const r=await SL.refresh({provider:"google",options:{scopes:SCOPES}});if(r){try{takeLogin(r);return G.token}catch(e){}}}}catch(e){}
  if(!interactive){G.need=true;saveG();throw new Error("다시 연결 필요")}
  await slInit();const res=await SL.login({provider:"google",options:{scopes:SCOPES,filterByAuthorizedAccounts:true,autoSelectEnabled:true}});takeLogin(res);return G.token}
async function drive(path,opt={},interactive){
  const call=async tok=>{const url="https://www.googleapis.com/"+path,headers={...(opt.headers||{}),Authorization:"Bearer "+tok};
    if(Http){const r=await Http.request({url,method:opt.method||"GET",headers,data:opt.data,responseType:opt.raw?"text":"json",connectTimeout:20000,readTimeout:120000});
      return {status:r.status,ok:r.status>=200&&r.status<300,json:async()=>typeof r.data==="string"?(r.data?JSON.parse(r.data):{}):r.data,text:async()=>typeof r.data==="string"?r.data:JSON.stringify(r.data)}}
    const body=opt.data==null?undefined:typeof opt.data==="string"?opt.data:JSON.stringify(opt.data);
    const r=await WF(url,{method:opt.method||"GET",headers,body});return r};
  let r=await call(await gToken(interactive));
  if(r.status===401){G.at=0;saveG();if(interactive){r=await call(await gToken(true))}else{G.need=true;saveG();throw new Error("다시 연결 필요")}}
  /* 새 권한(문제함 drive.file)이 아직 없으면 한 번 다시 로그인해서 허용받기 */
  if(r.status===403&&interactive&&!opt._re){let t="";try{t=await r.text()}catch(e){}if(/insufficient|scope|PERMISSION/i.test(t)){G.at=0;G.token="";saveG();try{await gLogin()}catch(e){}r=await call(await gToken(true))}}
  if(!r.ok){let msg="";try{msg=(await r.text()).slice(0,140)}catch(e){}throw new Error("드라이브 "+r.status+(msg?" "+msg:""))}
  return r}
async function findBackup(interactive){const r=await drive(`drive/v3/files?spaces=appDataFolder&q=${encodeURIComponent(`name='${BKNAME}'`)}&fields=files(id,modifiedTime,size)&orderBy=modifiedTime desc`,{},interactive);const j=await r.json();return (j.files||[])[0]||null}
async function uploadBackup(interactive){inBk=true;let json;try{json=await buildBackup()}finally{inBk=false}const h=hashStr(json);if(h===G.lastHash&&!interactive)return "same";
  let f=await findBackup(interactive);
  if(!f){const r=await drive("drive/v3/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},data:{name:BKNAME,parents:["appDataFolder"],mimeType:"application/json"}},interactive);f=await r.json();if(!f||!f.id)throw new Error("드라이브에 파일을 만들지 못했어요")}
  await drive(`upload/drive/v3/files/${f.id}?uploadType=media&fields=id,size`,{method:"PATCH",headers:{"Content-Type":"application/json"},data:json},interactive);
  G.last=stamp();G.lastHash=h;G.need=false;saveG();devLog({k:"ok",host:"드라이브 백업",msg:`${ITEMS.length}개 · ${Math.round(json.length/1024)}KB`});return "ok"}
async function restoreFromDrive(f){const r=await drive(`drive/v3/files/${f.id}?alt=media`,{},true);const j=await r.json();if(j.app!=="archive"||!Array.isArray(j.items))throw new Error("백업 파일이 아니에요");
  ITEMS.splice(0,ITEMS.length,...j.items);if(j.prefs){try{const cur=JSON.parse(localStorage.getItem("archive-prefs")||"{}");localStorage.setItem("archive-prefs",JSON.stringify({...j.prefs,onboarded:cur.onboarded||j.prefs.onboarded}))}catch(e){}}
  await persistAll();return j}
let autoT=0;function autoBackupSoon(){if(!G.on||G.auto===false||!gAvailable())return;clearTimeout(autoT);autoT=setTimeout(async()=>{try{await uploadBackup(false);G.err="";saveG()}catch(e){G.err=String(e.message||e).slice(0,120);saveG();devLog({k:"fail",host:"드라이브 백업",msg:G.err})}if(typeof renderAcct==="function"&&$("acctCard"))renderAcct()},20000)}
let inBk=false;const _pa=persistAll;persistAll=async function(){const r=await _pa();if(!inBk)autoBackupSoon();return r};
window.archiveGoogle={login:gLogin,upload:()=>uploadBackup(true),find:()=>findBackup(true)};
async function askRestore(after){try{const f=await findBackup(true);if(!f){after&&after(false);return}
  const when=new Date(f.modifiedTime).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false});
  if(confirm(`드라이브에 ${when} 백업이 있어요 (${Math.round((+f.size||0)/1024)}KB).\n불러올까요? 지금 폰에 있는 기록과 합쳐져요.`)){const j=await restoreFromDrive(f);toast(`불러왔어요 · 옷 ${j.items.length}개`);after&&after(true)}else after&&after(false)}
  catch(e){toast("백업을 확인하지 못했어요 · "+(e.message||e));after&&after(false)}}

/* 설정 › 계정·백업 */
window.renderAcct=function(){const c=$("acctCard");if(!c)return;let last="";try{last=localStorage.getItem("archive-lastbackup")||""}catch(e){}
  const localRows=`<button class="row" type="button" id="bkExport"><span class="lb">백업 파일 만들기<small>${last?"마지막 "+escH(last):"폰 · 카톡 · 드라이브에 직접 보관"} · 사진까지 한 파일로</small></span><span class="val"></span></button>
    <button class="row" type="button" id="bkImport"><span class="lb">백업 파일 불러오기<small>파일로 옮길 때</small></span><span class="val"></span></button>`;
  if(!G.on){c.innerHTML=`<div class="acct0"><b>기록이 사라지지 않게 지켜요</b><p>Google 계정으로 로그인하면 기록과 사진이 내 Google 드라이브의 앱 전용 공간에 자동으로 백업돼요. 폰을 바꾸거나 앱을 다시 깔아도 그대로 돌아와요.</p>
      ${gAvailable()?`<button type="button" class="gbtn" id="gLogin2"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17z"/><path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.2-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Google로 로그인</button><p class="sm">회원가입 없이 Google 계정 하나로 끝나요</p>`:`<p class="sm">Google 로그인은 앱에서만 돼요</p>`}</div>${localRows}`;
    $("acctNote").textContent=`지금은 이 폰 안에만 있어요 · 옷 ${ITEMS.length}개`}
  else{c.innerHTML=`<div class="row"><span class="lb acctme">${G.img?`<img src="${escH(G.img)}" alt="" style="width:36px;height:36px;border-radius:50%">`:`<i>${escH((G.name||G.email||"G")[0].toUpperCase())}</i>`}<span>${escH(G.email||G.name)}<small class="${G.need?"":"ok"}">${G.need?"● 다시 연결이 필요해요":"● 자동 백업 켜짐"} · 마지막 ${escH(G.last||"아직 없음")}</small></span></span></div>${G.err&&!G.need?`<div class="row"><span class="lb" style="color:#c0392b">백업 실패<small style="color:#c0392b">${escH(G.err)}</small></span></div>`:""}
      ${G.need?`<button class="row" type="button" id="gRe"><span class="lb" style="color:var(--orange);font-weight:700">다시 연결하기<small>로그인이 만료됐어요 · 한 번 눌러주세요</small></span><span class="val"></span></button>`:""}
      <div class="row"><span class="lb">자동 백업<small>기록을 바꾸면 잠시 뒤 드라이브에 올려요</small></span><button class="sw" type="button" role="switch" id="gAuto" aria-checked="${G.auto!==false}" aria-label="자동 백업"></button></div>
      <button class="row" type="button" id="gNow"><span class="lb">지금 백업하기<small>옷 ${ITEMS.length}개 · 사진 ${ITEMS.filter(x=>x.photo).length}장</small></span><span class="val"></span></button>
      <button class="row" type="button" id="gRestore"><span class="lb">드라이브에서 불러오기<small>새 폰이나 다시 깔았을 때</small></span><span class="val"></span></button>
      ${localRows}
      <button class="row" type="button" id="gOut"><span class="lb">로그아웃<small>폰 안 기록은 그대로 남아요</small></span><span class="val"></span></button>`;
    $("acctNote").textContent="백업은 내 Google 드라이브의 앱 전용 공간에 저장돼요. 나만 볼 수 있고 드라이브 목록에는 안 보여요."}
  $("bkExport").onclick=exportBackup;$("bkImport").onclick=importBackup;
  const L=$("gLogin2");if(L)L.onclick=async()=>{L.disabled=true;try{await gLogin();toast("로그인했어요");renderAcct();askRestore(ok=>{if(ok)location.reload();else uploadBackup(true).then(()=>{toast("드라이브에 백업했어요");renderAcct()}).catch(e=>toast("백업 실패 · "+(e.message||e)))})}catch(e){toast("로그인하지 못했어요 · "+(e.message||e))}finally{L.disabled=false}};
  const re=$("gRe");if(re)re.onclick=async()=>{try{await gToken(true);G.need=false;saveG();await uploadBackup(true);toast("다시 연결했어요");renderAcct()}catch(e){toast("연결하지 못했어요")}};
  const au=$("gAuto");if(au)au.onclick=()=>{G.auto=!(G.auto!==false);saveG();renderAcct()};
  const nw=$("gNow");if(nw)nw.onclick=async()=>{nw.disabled=true;toast("동기화 중…");try{await uploadBackup(true);G.err="";saveG();toast("동기화했어요")}catch(e){G.err=String(e.message||e).slice(0,120);saveG();devLog({k:"fail",host:"드라이브 백업",msg:G.err});toast("백업하지 못했어요 · "+G.err)}finally{nw.disabled=false;renderAcct()}};
  const rs=$("gRestore");if(rs)rs.onclick=()=>askRestore(ok=>{if(ok)setTimeout(()=>location.reload(),800);else toast("불러오지 않았어요")});
  const out=$("gOut");if(out)out.onclick=async()=>{if(!confirm("로그아웃할까요? 폰 안 기록은 그대로 남아요."))return;try{await slInit();await SL.logout({provider:"google"})}catch(e){}G={};saveG();renderAcct();toast("로그아웃했어요")};
};
/* 앱 열 때: 하루 넘게 백업 안 됐으면 조용히 시도 */
if(NATIVE&&G.on)setTimeout(()=>{uploadBackup(false).then(()=>{G.err="";saveG();if($("acctCard"))renderAcct()}).catch(e=>{G.err=String(e.message||e).slice(0,120);saveG();devLog({k:"fail",host:"드라이브 백업",msg:G.err});if($("acctCard"))renderAcct()})},6000);

/* ---------- 9) 스와이프로 카테고리 메뉴 열고 닫기 ---------- */
(function(){const A=$("app")||document.querySelector(".app");if(!A)return;
  const isOpen=()=>A.classList.contains("open");
  const blocked=()=>["detail","settings","rec","statsPanel","brandsPanel","searchPanel","dev","ed"].some(id=>{const e=$(id);return e&&e.classList.contains("on")})||[["ob"],["updModal"],["lock"]].some(([id])=>{const e=$(id);return e&&!e.hidden&&e.offsetParent!==null});
  const inHScroll=el=>{for(let n=el;n&&n!==A;n=n.parentElement){if(n.scrollWidth>n.clientWidth+4){const o=getComputedStyle(n).overflowX;if(o==="auto"||o==="scroll")return true}}return false};
  let x0=0,y0=0,t0=0,track=false;
  A.addEventListener("touchstart",e=>{if(e.touches.length!==1){track=false;return}const t=e.touches[0];x0=t.clientX;y0=t.clientY;t0=Date.now();
    track=!blocked()&&!(isOpen()?false:inHScroll(e.target))&&!(!isOpen()&&x0<24)},{passive:true});
  A.addEventListener("touchend",e=>{if(!track)return;track=false;const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0,dt=Date.now()-t0;
    if(Math.abs(dx)<60||Math.abs(dy)>Math.abs(dx)*0.6||dt>700)return;
    if(dx>0&&!isOpen())setMenu(true);else if(dx<0&&isOpen())setMenu(false)},{passive:true});
})();

/* ---------- 10) 다른 판매처 찾기 (내가 쓰는 몰 안에서 검색) ---------- */
const SHOPK="archive-shops";
/* 규칙(robots.txt · 약관)을 더 정확히 읽게 바뀌어서 예전 결과를 한 번만 비우고 다시 확인해요 · 금지로 알던 곳은 새로 확인될 때까지 금지 그대로 */
try{if(!localStorage.getItem("archive-rules3")){const v=JSON.parse(localStorage.getItem("archive-shops")||"null");if(v){v.robots={};for(const k of Object.keys(v.terms||{})){if((v.terms[k]||{}).result==="ban")v.terms[k].old=true;else delete v.terms[k]}localStorage.setItem("archive-shops",JSON.stringify(v))}localStorage.setItem("archive-rules3","1")}}catch(e){}
const BIG=/(^|\.)(naver\.com|coupang\.com|musinsa\.com|29cm\.co\.kr|wconcept\.co\.kr|kream\.co\.kr|ssfshop\.com|zozo\.jp|amazon\.|rakuten\.co\.jp|google\.)/;
function shopStore(){let v;try{v=JSON.parse(localStorage.getItem(SHOPK)||"null")}catch(e){}v=v||{};v.add=v.add||[];v.off=v.off||[];v.ok=v.ok||[];v.terms=v.terms||{};return v}
function shopSave(v){try{localStorage.setItem(SHOPK,JSON.stringify(v))}catch(e){}}
const originOf=u=>{try{const x=new URL(u);return x.origin}catch(e){return ""}};
/* 후보: 내 옷의 판매처 + 직접 추가한 쇼핑몰 (큰 플랫폼 · 약관 금지 사이트 제외) */
function shopCands(excl){const st=shopStore(),set=new Set();
  ITEMS.forEach(it=>(it.sellers||[]).forEach(sl=>{const o=originOf(sl.url);if(o)set.add(o)}));
  st.add.forEach(o=>set.add(o));
  const ex=new Set((excl||[]).map(originOf));
  return [...set].filter(o=>{if(ex.has(o))return false;let h="";try{h=new URL(o).hostname}catch(e){return false}return !BIG.test(h)&&!(typeof NOFETCH!=="undefined"&&NOFETCH.test(h))})}
/* 실제로 검색하는 곳: 약관 확인 후 허용된 쇼핑몰만 */
function shopOrigins(excl){const st=shopStore();return shopCands(excl).filter(o=>shopAllowed(o,st))}
/* 저장 직전에 다시 읽어서 고쳐요: 여러 쇼핑몰을 동시에 확인해도 서로의 결과를 덮어쓰지 않게 */
function shopUpdate(fn){const st=shopStore();fn(st);shopSave(st);return st}
/* ---- robots.txt: 쇼핑몰이 프로그램 접근을 막아 둔 주소면 읽지 않아요 ----
   이어진 User-agent 줄은 한 묶음 · 모두(*) 규칙과 이 앱(ArchiveApp) 규칙을 둘 다 지켜요 · Crawl-delay(천천히 오라는 시간)는 최대 10초까지 */
function parseRobots(t){const r={dis:[],allow:[]};let on=false,names=false;
  for(const raw of String(t||"").replace(/^\uFEFF/,"").split(/\r\n|\r|\n/)){const m=raw.replace(/#.*/,"").trim().match(/^([A-Za-z-]+)\s*:\s*(.*)$/);if(!m)continue;const k=m[1].toLowerCase(),v=m[2].trim();
    if(k==="sitemap"){if(/^https?:/.test(v))(r.maps=r.maps||[]).push(v);continue}
    if(k==="user-agent"){const me=v==="*"||/^archiveapp/i.test(v);on=names?on||me:me;names=true;continue}
    if(!/^(allow|disallow|crawl-delay)$/.test(k))continue;names=false;if(!on)continue;
    if(k==="crawl-delay"){if(+v>0)r.delay=Math.max(r.delay||0,Math.min(+v,10))}else if(v)(k==="allow"?r.allow:r.dis).push(v)}
  return r}
/* 한글 주소는 풀어서 비교해요 (%EC%83%81 = 상) */
const plainPath=s=>{try{s=decodeURI(s)}catch(e){}return s.replace(/%[0-9a-f]{2}/gi,x=>x.toUpperCase())};
function robotsOk(r,path){const P=plainPath(path);const hit=L=>(L||[]).reduce((a,p0)=>{let p=plainPath(p0);if(!/^[\/*]/.test(p))p="/"+p;
    return new RegExp("^"+p.replace(/[.+?^${}()|[\]\\]/g,"\\$&").replace(/\*+/g,".*").replace(/\\\$$/,"$")).test(P)?Math.max(a,p.length):a},-1);
  const d=hit(r.dis),a=hit(r.allow);return d<0||a>=d}
/* 7일 동안 기억 · robots.txt가 없는 곳(404 등)은 모두 허용
   못 읽었으면(인터넷 · 서버 오류) '모름'이에요: 예전에 읽어 둔 규칙이 있으면 그걸 쓰고, 없으면 이번에는 그 쇼핑몰을 읽지 않아요 */
const robMem=new Map(),robBusy=new Map(),robFail=new Map();
async function robotsRules(o){const c=robMem.get(o)||(shopStore().robots||{})[o];if(c&&Date.now()-c.at<7*864e5)return c;
  if(robBusy.has(o))return await robBusy.get(o);
  const p=(async()=>{let r;const dunno=()=>new Error("쇼핑몰 규칙(robots.txt)을 지금 확인하지 못했어요 · 나중에 다시");
    if(Date.now()-(robFail.get(o)||0)<30e3){if(c)return c;throw dunno()}
    try{r=parseRobots(await getText(o+"/robots.txt"))}
    catch(e){if(e&&e.status>=400&&e.status<500)r={dis:[],allow:[]};else{if(!(e&&(e.noFetch||e.paused)))robFail.set(o,Date.now());if(c)return c;throw e&&(e.noFetch||e.paused)?e:dunno()}}
    r.at=Date.now();robMem.set(o,r);shopUpdate(st=>{(st.robots=st.robots||{})[o]=r});return r})();
  robBusy.set(o,p);try{return await p}finally{robBusy.delete(o)}}
/* ---- 이용약관: 자동 수집 금지 문구가 있는 쇼핑몰은 읽지 않아요 ----
   첫 화면의 '이용약관' 링크부터 열어 보고, 없으면 쇼핑몰 프로그램마다 정해진 약관 주소를 차례로 열어 봐요 (첫 화면까지 최대 8번 · 찾으면 바로 멈춤) */
const BAN_RE=/(크롤러|크롤링|스크래핑|스파이더|로봇|매크로|자동화된\s*(수단|프로그램|방법|도구|시스템)|자동화\s*프로그램|데이터\s*마이닝|무단\s*(으로\s*)?수집|\bcrawl\w*|\bscrap(e|es|ed|er|ers|ing)\b|\bspiders?\b|\brobots?\b|\bbots?\b|data[\s-]*mining|automated\s*(means|access|tools?|systems?|scripts?)|クローラ|クローリング|スクレイピング|スパイダー|ロボット|自動化(された)?(手段|プログラム|ツール|方法))/i;
/* 같은 말이 들어가지만 '앱으로 읽지 마세요'가 아닌 문장 (이메일 무단수집 거부 · 다른 회원의 개인정보 무단 수집 · 로봇이 아닙니다) */
const NOT_BAN=/(이메일|e-?mail|메일|개인\s*정보|연락처)[^.。]{0,14}?무단\s*(으로\s*)?수집|로봇이\s*아닙니다|not a robot/gi;
/* 진짜 약관 글인지: 조항(제1조 · 第1条)이나 영어 약관에 꼭 나오는 말이 있어야 해요 (메뉴에 '이용약관' 글자만 있는 '페이지 없음' 화면은 약관이 아니에요) */
function isTermsText(t){const n=re=>new Set([...t.matchAll(re)].map(m=>m[0].replace(/\s/g,""))).size;
  if(n(/제\s*\d{1,2}\s*조/g)>=2||n(/第\s*[0-9０-９一二三四五六七八九十]{1,3}\s*条/g)>=2)return true;
  return [/terms (of|and|&) (service|use|sale|conditions?)/i,/governing law|jurisdiction/i,/limitation of liability|not (be )?liable/i,/by (accessing|using|visiting)/i,/intellectual property|copyright/i,/you agree/i,/warrant(y|ies)/i].filter(r=>r.test(t)).length>=3}
/* 약관 글만 뽑기 (약관이 아니면 "") · 메뉴와 맨 아래 칸은 빼고 봐요 · linked: 첫 화면의 '이용약관' 링크로 연 페이지 */
function termsText(html,linked){const doc=new DOMParser().parseFromString(html,"text/html");doc.querySelectorAll("script,style,noscript,template").forEach(n=>n.remove());
  const words=()=>{const out=[];if(doc.body){const w=doc.createTreeWalker(doc.body,4);while(w.nextNode())out.push(w.currentNode.nodeValue)}return clean(out.join(" "))};
  const full=words();doc.querySelectorAll('header,footer,nav,[id*="header" i],[id*="footer" i],[class*="footer" i],[id*="gnb" i],[class*="gnb" i]').forEach(n=>n.remove());const main=words();
  if(main.length>=300&&(isTermsText(main)||linked&&(main.match(/약관|이용자|회원|서비스|구매|책임|規約|会員|terms|service|liab/gi)||[]).length>=8))return main;
  return isTermsText(full)?full:""}
/* 첫 화면에서 '이용약관' 링크 찾기 (가장 약관다운 이름부터) */
function termsLinks(html,base){const doc=new DOMParser().parseFromString(html||"","text/html"),out=new Map();
  doc.querySelectorAll("a[href]").forEach(a=>{const h=a.getAttribute("href")||"",t=clean(a.textContent+" "+(a.getAttribute("title")||"")+" "+((a.querySelector("img[alt]")||{}).alt||""));
    if(/개인\s*정보|privacy|cookie|쿠키|배송|환불|교환|반품|shipping|refund|return|e-?mail|이메일|입점|채용/i.test(t))return;
    const s=/이용\s*약관|利用規約|terms\s*(of|&|and)\s*(service|use|sale|conditions?)/i.test(t)?3:/약관|規約|^terms$|^t\s*&\s*c/i.test(t)?2:/agreement|terms|tos\b/i.test(h)?1:0;if(!s)return;
    const u=absUrl(h,base).split("#")[0];if(!/^https?:/.test(u)||u===base||noFetch(u))return;out.set(u,Math.max(out.get(u)||0,s))});
  return [...out].sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>x[0])}
/* 링크가 없을 때 열어 볼 약관 주소: 쇼핑몰 프로그램을 알면 그 주소부터 */
function termsCands(o,html){const known=[[/cafe24|ec-base|EC_ROOT/i,["/member/agreement.html"]],[/cdn\.shopify\.com|Shopify\./,["/policies/terms-of-service","/pages/terms-of-service"]],[/godomall|godo\.co\.kr|\/goods\/goods_view\.php/i,["/service/agreement.php"]],[/makeshop/i,["/html/info.html?type=agreement","/shop/agreement.html"]],[/imweb/i,["/?mode=policy"]]].filter(x=>x[0].test(html||"")).flatMap(x=>x[1]);
  return [...new Set([...known,...(known.length?["/terms","/agreement"]:["/member/agreement.html","/service/agreement.php","/shop/agreement.html","/policies/terms-of-service","/pages/terms-of-service","/terms","/agreement","/?mode=policy"])])].map(x=>o+x)}
/* 같은 쇼핑몰의 다른 주소(www · m · http)는 약관이 같아요 */
const shopName=o=>{try{return new URL(o).hostname.replace(/^(www|m)\./,"")}catch(e){return String(o||"")}};
function termsNow(o,st){st=st||shopStore();const nm=shopName(o);let best=null;for(const k in st.terms){if(k!==o&&shopName(k)!==nm)continue;const t=st.terms[k];if(!t)continue;if(t.result==="ban")return t;if(!best||(t.at||0)>(best.at||0))best=t}return best}
/* 다시 확인하는 때: 못 찾음 7일 · 금지 문구 없음 90일 · 금지는 그대로 (쇼핑몰 관리의 '다시 확인'으로) */
const termsFresh=t=>!!t&&(t.result==="ban"?!t.old:Date.now()-(t.at||0)<(t.result==="clear"?90:7)*864e5);
const shopAllowed=(o,st)=>{const t=termsNow(o,st);return !st.off.includes(o)&&!(t&&t.result==="ban")&&(st.ok.includes(o)||!!t&&t.result==="clear")};
const termsBusy=new Map(),termsSkip=new Map();
async function termsOf(o){const t=termsNow(o);if(termsFresh(t))return t;const k=shopName(o),none=t||{result:"unknown",url:"",snip:"",at:0};
  if(Date.now()-(termsSkip.get(k)||0)<60e3)return none;
  if(!termsBusy.has(k))termsBusy.set(k,checkTerms(o).catch(()=>none).finally(()=>termsBusy.delete(k)));
  return await termsBusy.get(k)}
async function checkTerms(o){let res={result:"unknown",url:"",snip:"",at:Date.now()},down=0,hit=null;const t0=Date.now(),tried=new Set();
  /* down: 인터넷 문제로 못 연 횟수 (없는 주소 · robots.txt로 막힌 주소는 문제가 아니에요) */
  const read=async u=>{tried.add(u);try{const h=await getText(u,"",true);down=0;return h}catch(e){if(e&&e.paused)down=9;else if(!(e&&(e.status||e.noFetch)))down++;return ""}};
  const home=await read(o+"/");const links=termsLinks(home,o+"/");
  for(const [u,linked] of [...links.map(u=>[u,true]),...termsCands(o,home).map(u=>[u,false])]){if(tried.has(u))continue;if(tried.size>=8||down>=2||Date.now()-t0>25000)break;
    const txt=termsText(await read(u),linked);if(txt){hit={u,txt};break}}
  if(hit){const T=hit.txt.replace(NOT_BAN," "),m=T.match(BAN_RE);res=m?{result:"ban",url:hit.u,snip:T.slice(Math.max(0,m.index-40),Math.max(0,m.index-40)+120),at:Date.now()}:{result:"clear",url:hit.u,snip:"",at:Date.now()}}
  else{if(links[0])res.url=links[0];
    /* 인터넷 문제로 못 본 거면 '못 찾음'으로 남기지 않고 1분 뒤에 다시 */
    if(down){termsSkip.set(shopName(o),Date.now());return termsNow(o)||res}}
  shopUpdate(st=>{const old=termsNow(o,st),same=x=>shopName(x)===shopName(o);
    /* 금지로 알던 곳은 이번에 약관을 못 찾았다고 풀어 주지 않아요 */
    if(res.result==="unknown"&&old&&old.result==="ban"){res={...old,at:Date.now()};delete res.old}
    for(const k of Object.keys(st.terms))if(same(k))delete st.terms[k];st.terms[o]=res;
    if(res.result==="ban")st.ok=st.ok.filter(x=>!same(x));else if(res.result==="clear"&&!st.off.includes(o)&&!st.ok.includes(o))st.ok.push(o)});
  devLog({k:res.result==="ban"?"fail":"ok",host:new URL(o).hostname,msg:"약관 확인: "+({ban:"자동 수집 금지 문구 있음",clear:"금지 문구 없음",unknown:"약관을 못 찾음"})[res.result]});return res}
window.archiveRules={parseRobots,robotsOk,robotsRules,isTermsText,termsText,termsLinks,termsNow,termsOf,getImageBlob};
/* 약관 확인은 쇼핑몰마다 따로라 4곳씩 동시에 (예전엔 한 곳씩 차례로 → 오래 걸렸어요) */
async function prepShops(excl,onProg){const st=shopStore();const todo=shopCands(excl).filter(o=>!termsFresh(termsNow(o,st)));let d=0;const q=[...todo];
  await Promise.all([0,1,2,3].map(async()=>{while(q.length){const o=q.shift();try{await termsOf(o)}catch(e){}onProg&&onProg(++d,todo.length)}}))}
const withTimeout=(p,ms)=>Promise.race([p,new Promise(r=>setTimeout(()=>r(null),ms))]);
const normN=t=>String(t||"").toLowerCase().replace(/[^0-9a-z가-힣]+/g," ").trim();
const toks=t=>normN(t).split(" ").filter(w=>w.length>=2);
function simName(a,b){const A=toks(a),B=new Set(toks(b));if(!A.length)return 0;return A.filter(w=>B.has(w)).length/A.length}
function shortQuery(name,brand){let n=String(name||"").replace(/\(.*?\)|\[.*?\]/g," ");const bt=new Set(toks(brand));const w=toks(n).filter(x=>!bt.has(x));return w.slice(0,3).join(" ")}
/* ---------- 사이트맵으로 상품 찾기 ----------
   쇼핑몰이 검색엔진에게 공개하는 '상품 주소 목록'(sitemap.xml)에서 이름이 맞는 상품을 찾아요
   robots.txt가 허용할 때만 · 쇼핑몰마다 7일에 한 번만 받아 기억 · 최대 파일 4개 · 상품 3000개 */
const SMK="archive-sitemaps";
function smStore(){try{return JSON.parse(localStorage.getItem(SMK)||"{}")}catch(e){return {}}}
function smSave(v){try{const ks=Object.keys(v);if(ks.length>40){ks.sort((a,b)=>(v[a].at||0)-(v[b].at||0)).slice(0,ks.length-40).forEach(k=>delete v[k])}localStorage.setItem(SMK,JSON.stringify(v))}catch(e){}}
const PROD_PATH=/\/products?\/|\/goods\/|\/item\/|\/shop_view\/|\/shop\/item|product_no=|\/p\/|\/store\/|\/shop\/[^/]+\/\d+/i;
async function sitemapItems(origin){const st=smStore();const c=st[origin];if(c&&Date.now()-c.at<7*864e5)return c.items;
  const rules=await robotsRules(origin);const items=[];const seen=new Set();
  const okPath=u=>{try{return robotsOk(rules,new URL(u).pathname)}catch(e){return false}};
  let queue=[...new Set([...(rules.maps||[]).filter(u=>originOf(u)===origin),origin+"/sitemap.xml",origin+"/sitemap_products_1.xml"])].filter(okPath);let files=0;
  while(queue.length&&files<4&&items.length<3000){const u=queue.shift();if(seen.has(u))continue;seen.add(u);files++;
    let x="";try{x=await getText(u)}catch(e){continue}
    const locs=[...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m=>m[1].replace(/&amp;/g,"&"));
    if(/<sitemapindex/i.test(x)){const subs=locs.filter(l=>originOf(l)===origin&&okPath(l));subs.sort((a,b)=>(/product|goods|item/i.test(b)?1:0)-(/product|goods|item/i.test(a)?1:0));queue.push(...subs);continue}
    const titles=[...x.matchAll(/<url>([\s\S]*?)<\/url>/gi)].map(m=>{const l=(m[1].match(/<loc>\s*([^<\s]+)/i)||[])[1]||"";const t=(m[1].match(/<image:title>\s*(?:<!\[CDATA\[)?([^<\]]+)/i)||[])[1]||"";return [l.replace(/&amp;/g,"&"),t]});
    for(const [l,t] of titles){if(!l||originOf(l)!==origin||!PROD_PATH.test(l))continue;items.push({u:l,t:clean(t)});if(items.length>=3000)break}}
  st[origin]={at:Date.now(),items};smSave(st);return items}
/* 주소 · 사진 제목에서 이름 글자 뽑기 (my-black-boots-275 → my black boots 275) */
function slugWords(u){try{const x=new URL(u);let p=decodeURIComponent(x.pathname).replace(/\.(html?|php)$/i,"");return p.split("/").filter(s=>s&&!/^(product|products|goods|item|shop|shop_view|p|store|detail|view)$/i.test(s)&&!/^\d+$/.test(s)).join(" ").replace(/[-_+]+/g," ")}catch(e){return ""}}
async function searchSitemap(origin,q){let items=[];try{items=await sitemapItems(origin)}catch(e){}if(!items.length)return [];
  const out=[];for(const it of items){const nm=it.t||slugWords(it.u);if(!nm)continue;const sc=simName(q,nm);if(sc>=0.5)out.push({name:nm,url:it.u,score:sc})}
  return out.sort((a,b)=>b.score-a.score).slice(0,8)}
/* 쇼핑몰 검색: 여러 단어로 못 찾는 몰(카페24 일부)은 핵심 단어 하나로도 한 번 더 찾아 합쳐요 */
async function searchShop(origin,q){const a=await searchShop0(origin,q);const w=String(q||"").replace(/\[.*?\]|\(.*?\)/g," ").split(/\s+/).filter(x=>x.length>=2&&!/^(셔츠|팬츠|자켓|재킷|코트|니트|바지|티셔츠|shirt|pants|jacket|coat)$/i.test(x));
  if(w.length<2)return a;const seen=new Set(a.map(x=>x.url));let out=a.slice();
  const keys=[...new Set(w.filter(x=>x.length>=3||/[가-힣]{2}/.test(x)))].slice(0,3);
  for(const k of keys){const b=await searchShop0(origin,k);b.forEach(x=>{if(!seen.has(x.url)){seen.add(x.url);out.push(x)}});if(b.length)break}
  return out}
async function searchShop0(origin,q){const enc=encodeURIComponent(q);
  try{const t=await getText(`${origin}/search/suggest.json?q=${enc}&resources[type]=product&resources[limit]=6`);const j=JSON.parse(t);
    const ps=(((j||{}).resources||{}).results||{}).products||[];if(Array.isArray(ps))return ps.map(p=>({name:p.title,url:absUrl(String(p.url||"").split("?")[0],origin)})).filter(p=>p.url)}catch(e){}
  try{const html=await getText(`${origin}/product/search.html?keyword=${enc}`);const doc=new DOMParser().parseFromString(html,"text/html");const seen=new Set(),out=[];
    doc.querySelectorAll('a[href*="product_no="],a[href*="/product/"]').forEach(a=>{const href=a.getAttribute("href")||"";const m=href.match(/product_no=(\d+)/)||href.match(/\/product\/[^/]+\/(\d+)\//);if(!m||seen.has(m[1]))return;
      const box=a.closest("li")||a.parentElement;let nm=(box&&box.querySelector(".name,.prdName,.item_name,[class*=name]"))?box.querySelector(".name,.prdName,.item_name,[class*=name]").textContent:"";nm=clean(nm.replace(/상품명\s*:/,""))||clean(a.textContent)||((a.querySelector("img")||{}).alt||"");
      if(!nm)return;seen.add(m[1]);out.push({name:nm,url:absUrl(href,origin)})});
    if(out.length)return out.slice(0,24)}catch(e){}
  /* 카페24 · 쇼피파이 검색이 안 되는 쇼핑몰(아임웹 · 고도몰 · 메이크샵 · 식스샵 등): 사이트맵에서 */
  try{return await searchSitemap(origin,q)}catch(e){}
  return []}
/* 쇼핑몰마다 따로라 6곳씩 동시에 · 한 곳이 느리면 10초에서 끊고 다음으로 · 상품 정보는 6초까지만 */
async function findOthers(name,brand,exclUrls,onProg){const origins=shopOrigins(exclUrls).slice(0,15);const q=shortQuery(name,brand)||normN(name);const found=[];let done=0;
  const work=async o=>{try{const list=(await withTimeout(searchShop(o,q),10000))||[];let best=null;for(const c of list){const sc=simName(name,c.name);if(sc>=0.5&&(!best||sc>best.score))best={...c,score:sc}}
      if(best){let P=null;try{P=await withTimeout(readProduct(best.url),6000)}catch(e){}
        found.push({url:best.url,shop:(P&&P.shop&&P.shop.length<20?P.shop:shopOf(best.url)),name:(P&&P.name)||best.name,price:P?fmtPrice(P.price,P.currency):"",stock:P?P.stock:null,score:best.score})}}
    catch(e){}finally{done++;onProg&&onProg(done,origins.length,found)}};
  const queue=[...origins];await Promise.all([0,1,2,3,4,5].map(async()=>{while(queue.length)await work(queue.shift())}));
  devLog({k:"ok",host:"다른 판매처 찾기",msg:`"${q}" · ${origins.length}곳 검색 · ${found.length}곳 찾음`});
  const st=shopStore(),cs=shopCands(exclUrls);
  return {origins,found:found.sort((a,b)=>b.score-a.score),q,pending:cs.filter(o=>!st.off.includes(o)&&!shopAllowed(o,st)&&(termsNow(o,st)||{}).result!=="ban").length,banned:cs.filter(o=>(termsNow(o,st)||{}).result==="ban").length}}
function stockLine(st){return st?Object.entries(st).map(([k,v])=>k+(v==="in"?"✓":v==="out"?"✕":"?")).join(" "):""}
function altHTML(res,addedUrls){const names=res.origins.map(o=>new URL(o).hostname.replace(/^www\./,""));
  return `${res.found.length?res.found.map((f,i)=>`<div class="altr"><div class="altn"><b>${escH(f.shop)}</b><small>${escH(f.name)}</small>${f.stock?`<small class="alts">${escH(stockLine(f.stock))}</small>`:""}</div><span class="altp">${escH(f.price||"")}</span>${addedUrls.includes(f.url)?`<span class="altok">추가됨</span>`:`<button type="button" class="altadd" data-alt="${i}">＋ 추가</button>`}</div>`).join(""):`<p class="altnone">${res.origins.length?"내 몰들에서 같은 상품을 못 찾았어요":"아직 찾아볼 몰이 없어요"}</p>`}
    <p class="altfoot">찾아본 쇼핑몰 ${res.origins.length}곳${names.length?" · "+escH(names.slice(0,4).join(", "))+(names.length>4?" 외":""):""} · 검색어 "${escH(res.q)}"${res.pending?` · <b>약관 확인 필요 ${res.pending}곳</b>`:""}${res.banned?` · 약관상 제외 ${res.banned}곳`:""} <button type="button" class="altshop" data-altshop>쇼핑몰 관리</button></p>`}
function askShop(){const u=prompt("쇼핑몰 주소를 넣어주세요 (예: https://myshop.co.kr)");if(!u)return false;const o=originOf(/^https?:/.test(u)?u:"https://"+u);if(!o){toast("주소를 확인해 주세요");return false}
  const st=shopStore();if(!st.add.includes(o))st.add.push(o);st.off=(st.off||[]).filter(x=>x!==o);shopSave(st);toast("쇼핑몰을 추가했어요 · 약관 확인 뒤 검색에 써요");return true}
window.archiveFindOthers=findOthers;

/* 다른 판매처 찾기: 버튼을 눌렀을 때만, 약관 확인된 내 쇼핑몰에서만 */
function naverShopUrl(q){return "https://search.shopping.naver.com/search/all?query="+encodeURIComponent(q)}
function termsBadge(o){const st=shopStore(),t=termsNow(o,st);if(t&&t.result==="ban")return '<span class="tb ban">약관상 금지</span>';if(st.off.includes(o))return '<span class="tb off">안 씀</span>';if(shopAllowed(o,st))return '<span class="tb ok">검색에 씀</span>';return '<span class="tb q">확인 필요</span>'}
function openShopMgr(after){openEd("쇼핑몰 관리",()=>{const paint=()=>{const st=shopStore(),cs=shopCands([]);
    $("edBody").innerHTML=`<p class="note">다른 판매처 찾기는 <b>약관에서 자동 수집을 금지하지 않은 쇼핑몰</b>에서만 해요. 약관을 읽어서 금지 문구(크롤링 · 로봇 · 매크로 · 자동화된 수단 등)가 있으면 빼요.</p>
      ${cs.length?cs.map(o=>{const t=termsNow(o,st),h=new URL(o).hostname.replace(/^www\./,"");return `<div class="smr"><div class="smn"><b>${escH(h)}</b> ${termsBadge(o)}${t&&t.snip?`<small>"…${escH(t.snip)}…"</small>`:t&&t.result==="unknown"?`<small>약관 페이지를 찾지 못했어요 · 직접 확인한 뒤 허용해 주세요</small>`:""}</div>
        <div class="smb"><button type="button" data-tv="${o}">약관 보기 ↗</button><button type="button" data-tc="${o}">다시 확인</button>${t&&t.result==="ban"?"":shopAllowed(o,st)?`<button type="button" data-toff="${o}">빼기</button>`:`<button type="button" class="p" data-ton="${o}">허용</button>`}</div></div>`}).join(""):'<p class="note">아직 쇼핑몰이 없어요. 링크로 옷을 추가하면 그 쇼핑몰이 여기 생겨요.</p>'}
      <button type="button" class="altgo" data-altshop2>＋ 쇼핑몰 주소로 추가</button>
      <p class="note" style="margin-top:12px">무신사 · 29CM · 쿠팡 · 네이버 같은 큰 곳은 약관상 처음부터 빠져 있어요.</p>`};
    paint();
    $("edBody").onclick=async ev=>{const g=k=>{const b=ev.target.closest(`[${k}]`);return b?b.getAttribute(k):""};let o;
      if((o=g("data-tv"))){const t=termsNow(o);window.open((t&&t.url)||o,"_blank","noopener");return}
      if((o=g("data-tc"))){ev.target.textContent="확인 중…";await checkTerms(o);paint();return}
      if((o=g("data-ton"))){const st=shopStore();st.off=st.off.filter(x=>x!==o);if(!st.ok.includes(o))st.ok.push(o);shopSave(st);paint();return}
      if((o=g("data-toff"))){const st=shopStore();st.ok=st.ok.filter(x=>x!==o);if(!st.off.includes(o))st.off.push(o);shopSave(st);paint();return}
      if(ev.target.closest("[data-altshop2]")){if(askShop()){const st=shopStore();const o2=st.add[st.add.length-1];await checkTerms(o2);paint()}}}},()=>{after&&after()})}
async function runFind(name,brand,urls,out){if(!NATIVE){toast("다른 판매처 찾기는 앱에서 돼요");return null}if(!name){toast("이름이 있어야 찾을 수 있어요");return null}
  out.innerHTML='<p class="altnone"><span class="spin"></span>쇼핑몰 약관 확인 중…</p>';
  await prepShops(urls,(d,t)=>{const p=out.querySelector(".altnone");if(p)p.innerHTML=`<span class="spin"></span>쇼핑몰 약관 확인 중… ${d}/${t}`});
  out.innerHTML='<p class="altnone"><span class="spin"></span>다른 판매처 찾는 중…</p>';
  return await findOthers(name,brand,urls,(d,t,found)=>{const prog=`<p class="altnone"><span class="spin"></span>다른 판매처 찾는 중… ${d}/${t}${found&&found.length?` · ${found.length}곳 찾음`:""}</p>`;
    if(found&&found.length){out.innerHTML=found.slice().sort((a,b)=>b.score-a.score).map(f=>`<div class="altr"><div class="altn"><b>${escH(f.shop)}</b><small>${escH(f.name)}</small></div><span class="altp">${escH(f.price||"")}</span></div>`).join("")+prog}
    else out.innerHTML=prog})}
/* 기록 화면 */
let altRes=null;
function ensureAltBox(){if($("altBox"))return;const nv=$("naverBtn");if(!nv)return;const d=document.createElement("div");d.id="altBox";d.className="altbox";
  d.innerHTML='<button type="button" class="altgo" id="altGo">🔎 내 쇼핑몰에서 다른 판매처 찾기</button><div id="altOut"></div>';nv.parentElement.insertBefore(d,nv)}
async function runAltRec(){ensureAltBox();const r=await runFind($("fName").value.trim(),$("fBrand").value.trim(),recSellers.map(x=>x.url),$("altOut"));if(!r)return;altRes=r;$("altOut").innerHTML=altHTML(altRes,recSellers.map(x=>x.url))}
document.addEventListener("click",e=>{
  if(e.target.closest("#altGo")){runAltRec();return}
  const ad=e.target.closest("#altOut [data-alt]");if(ad&&altRes){const f=altRes.found[+ad.dataset.alt];if(f&&addSeller(f.url)){const sl=recSellers.find(x=>x.url===f.url);if(sl){sl.shop=f.shop;sl.price=f.price;if(f.stock){sl.stock=f.stock;sl.checked=stamp()}}renderSellers()}$("altOut").innerHTML=altHTML(altRes,recSellers.map(x=>x.url));return}
  if(e.target.closest("#altOut [data-altshop]")){openShopMgr();return}
});
const _rs4=renderSellers;renderSellers=function(){_rs4();ensureAltBox()};
/* 상세 화면 */
document.addEventListener("click",e=>{const nb=e.target.closest("#dtNaver");if(nb){const it=ITEMS.find(x=>x.id===dtId);if(it)window.open(naverShopUrl([it.brand,it.name].filter(Boolean).join(" ")),"_blank","noopener");return}
  const b=e.target.closest("#dtAlt");if(!b)return;const it=ITEMS.find(x=>x.id===dtId);if(!it)return;if(!NATIVE){toast("다른 판매처 찾기는 앱에서 돼요");return}
  let res=null;
  openEd("다른 판매처 찾기",()=>{$("edBody").innerHTML=`<p class="note">${escH((it.brand?it.brand+" ":"")+it.name)}</p><div id="altOut2"></div>`;
    const paint=()=>{$("altOut2").innerHTML=altHTML(res,(it.sellers||[]).map(x=>x.url))};
    const run=async()=>{res=await runFind(it.name,it.brand,(it.sellers||[]).map(x=>x.url),$("altOut2"));if(res)paint()};
    $("altOut2").onclick=ev=>{const ad=ev.target.closest("[data-alt]");if(ad&&res){const f=res.found[+ad.dataset.alt];it.sellers=it.sellers||[];if(!it.sellers.some(x=>x.url===f.url)){it.sellers.push({url:f.url,shop:f.shop,price:f.price,stock:f.stock||null,checked:f.stock?stamp():""});persistAll();toast(f.shop+" 추가했어요")}paint();return}
      if(ev.target.closest("[data-altshop]")){openShopMgr(()=>{const it2=ITEMS.find(x=>x.id===dtId);if(it2)openDetail(it2.id)})}};
    run()},()=>{reDetail()})},true);
const _od2=openDetail;openDetail=function(id){_od2(id);try{const h=$("dtBody").querySelector(".st-h");if(h&&!$("dtAlt")){const b=document.createElement("button");b.type="button";b.className="st-ref";b.id="dtAlt";b.textContent="＋ 판매처 찾기";h.appendChild(b);const n=document.createElement("button");n.type="button";n.className="st-ref";n.id="dtNaver";n.textContent="네이버 ↗";h.appendChild(n)}}catch(e){}};
window.archiveShopMgr=openShopMgr;window.archiveCheckTerms=checkTerms;
document.addEventListener("click",e=>{if(e.target.closest("[data-why]"))openShopMgr()});

/* ---------- 11) 세부 카테고리 바로 추가 · 위시 순위 기본값 ---------- */
function paintSubAdd(){const sc=$("subcats");if(!sc||sc.hidden||sc.querySelector(".subadd"))return;const b=document.createElement("button");b.type="button";b.className="subadd";b.textContent="＋ 직접 추가";sc.appendChild(b)}
new MutationObserver(paintSubAdd).observe($("subcats"),{childList:true,attributes:true,attributeFilter:["hidden"]});
$("subcats").addEventListener("click",e=>{const b=e.target.closest(".subadd");if(!b)return;e.stopImmediatePropagation();const c=CATS.find(x=>x.id===recCat);if(!c)return;
  const nm=(prompt(`${c.name}에 넣을 세부 카테고리 이름`)||"").trim();if(!nm)return;let sid=c.subs.find(([,n])=>n===nm);
  if(!sid){sid=["u"+Date.now().toString(36),nm];c.subs.push(sid);savePrefs();if(typeof buildTree==="function")buildTree()}
  const sc=$("subcats");sc.innerHTML=c.subs.map(([id,n])=>`<button type="button" data-s="${escH(id)}" aria-pressed="false">${escH(n)}</button>`).join("");sc.hidden=false;
  const nb=sc.querySelector(`[data-s="${sid[0]}"]`);if(nb)nb.click();toast(`'${nm}' 추가했어요`)},true);
function agoTxt(t){const m=Math.round((Date.now()-t)/60000);return m<60?(m<2?"방금 확인":m+"분 전 확인"):m<1440?Math.round(m/60)+"시간 전 확인":Math.round(m/1440)+"일 전 확인"}
function rankMode(){const m=$("masonry");if(!m)return;m.classList.add("ranked");m.querySelectorAll(".prio-h").forEach(x=>x.remove());
  {const pd=document.querySelector(".priodir-wrap");if(pd){const anyWish=[...m.querySelectorAll(".pin[data-id]")].some(p=>!p.hidden&&(ITEMS.find(x=>x.id===p.dataset.id)||{}).kind==="wish");pd.hidden=!anyWish}}
  let last=null;m.querySelectorAll(".pin[data-id]").forEach(p=>{const it=ITEMS.find(x=>x.id===p.dataset.id);if(!it)return;
    const ck=Math.max(0,...(it.sellers||[]).map(x=>x.ckAt||0));const tx=p.querySelector(".tx");if(tx){const old=tx.querySelector(".ago");if(old)old.remove();if(ck&&it.kind==="wish")tx.insertAdjacentHTML("beforeend",`<span class="ago">${agoTxt(ck)}</span>`)}
    if(p.hidden||it.kind!=="wish"){if(!p.hidden)last=null;return}const pr=prioNum(it.priority);
    if(pr!==last){p.insertAdjacentHTML("beforebegin",`<div class="prio-h">${pr}순위</div>`);last=pr}})}
["renderPins","showCat","goHome"].forEach(n=>{const f=window[n];if(typeof f==="function")window[n]=function(){const r=f.apply(this,arguments);try{rankMode()}catch(e){}return r}});
document.addEventListener("click",e=>{if(e.target.closest(".drawer .mi, #wishBtn"))setTimeout(rankMode,0)});
const _or=openRec;openRec=function(){const r=_or.apply(this,arguments);if(!editingId)document.querySelectorAll("#fPrio button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.p==="3"));return r};

/* ---------- 7) 앱 업데이트 확인 ---------- */
const REPO="saw94738617-sys/archive-app";
const BUILD=+(window.ARCHIVE_BUILD||0);
const Opener=NATIVE?plug("FileOpener"):null;
let pendingUpd=null;
async function latestRelease(){
  const url=`https://api.github.com/repos/${REPO}/releases/latest`;
  if(Http){const r=await Http.get({url,headers:{"Accept":"application/vnd.github+json","User-Agent":"archive-app"},responseType:"json"});if(r.status>=400)throw new Error("HTTP "+r.status);return typeof r.data==="string"?JSON.parse(r.data):r.data}
  const r=await fetch(url,{headers:{"Accept":"application/vnd.github+json"}});if(!r.ok)throw new Error("HTTP "+r.status);return await r.json()}
async function checkUpdate(manual){
  if(!NATIVE&&!manual)return;
  try{const R=await latestRelease();const n=+((R.tag_name||"").match(/(\d+)$/)||[0,0])[1];
    const want=window.archiveDesktop?/^Archive-Setup-.*\.exe$/:window.ARCHIVE_DEV?/^archive-dev-.*\.apk$/:/^archive-\d.*\.apk$/;
    const asset=(R.assets||[]).find(a=>want.test(a.name));
    if(n>BUILD&&asset){pendingUpd={ver:(R.tag_name||"").replace(/^v/,""),notes:R.body||"",url:asset.browser_download_url,size:asset.size,name:asset.name};showUpdate();return true}
    if(manual)toast(`최신 버전이에요 · v${window.ARCHIVE_VERSION}`);return false}
  catch(e){devLog({k:"fail",host:"업데이트 확인",msg:String(e.message||e)});if(manual)toast("업데이트를 확인하지 못했어요 · 인터넷 연결을 확인해 주세요");return false}}
function showUpdate(){if(!pendingUpd)return;let m=$("updModal");if(!m){m=document.createElement("div");m.id="updModal";m.className="updm";$("app").appendChild(m)}
  const U=pendingUpd,notes=String(U.notes).split("\n").map(x=>x.trim()).filter(x=>x&&!/^-\s*archive/.test(x)&&!/APK를 눌러|덮어 설치하면/.test(x)).slice(0,6);
  m.innerHTML=`<div class="updc" role="dialog" aria-label="업데이트"><img class="updi" src="img/icon.png" alt="">
    <b>새 버전이 있어요</b><p class="updv">v${escH(window.ARCHIVE_VERSION)} → <strong>v${escH(U.ver)}</strong>${U.size?" · "+(U.size/1048576).toFixed(1)+"MB":""}</p>
    ${notes.length?`<ul>${notes.map(x=>`<li>${escH(x.replace(/^[-*]\s*/,""))}</li>`).join("")}</ul>`:""}
    <p class="upds" id="updState">기록은 그대로 남아요</p>
    <button type="button" class="updgo" id="updGo">업데이트</button><button type="button" class="updlater" id="updLater">나중에</button></div>`;
  m.hidden=false;requestAnimationFrame(()=>m.classList.add("on"));
  $("updLater").onclick=()=>{m.classList.remove("on");setTimeout(()=>m.hidden=true,250)};
  $("updGo").onclick=installUpdate}
async function installUpdate(){const U=pendingUpd;if(!U)return;const st=$("updState"),b=$("updGo");b.disabled=true;$("updLater").disabled=true;
  try{st.textContent="받는 중… 잠깐만 기다려 주세요";await persistAll();
    if(!Http||!FS||!Opener){window.open(U.url,"_system");st.textContent="브라우저에서 받은 파일을 눌러 설치해 주세요";return}
    const r=await Http.get({url:U.url,responseType:"blob",headers:{"User-Agent":"archive-app","Accept":"application/octet-stream"},connectTimeout:20000,readTimeout:120000});
    if(r.status>=400)throw new Error("HTTP "+r.status);
    const data=String(r.data||"").replace(/^data:[^,]+,/,"");if(data.length<100000)throw new Error("파일이 너무 작아요");
    const w=await FS.writeFile({path:"update.apk",data,directory:"CACHE"});
    st.textContent="설치 화면을 여는 중…";
    await Opener.openFile({path:w.uri,mimeType:"application/vnd.android.package-archive"});
    st.textContent="설치 화면에서 '업데이트'를 눌러주세요. 처음이면 '이 출처 허용'을 켜야 해요";
  }catch(e){devLog({k:"fail",host:"업데이트 설치",msg:String(e.message||e)});st.textContent="받지 못했어요 · 다시 눌러주세요";b.disabled=false;$("updLater").disabled=false}
  finally{b.disabled=false;$("updLater").disabled=false}}
window.archiveCheckUpdate=checkUpdate;
/* 백그라운드 확인(앱이 꺼져 있어도 새 버전 나오면 폰 알림) */
const NTP=NATIVE?plug("ArchiveNotify"):null;
async function bgSetup(){if(!NTP)return;try{await NTP.status()}catch(e){devLog({k:"err",msg:"폰 알림 설정: "+(e.message||e)})}}
async function notifPerm(ask,openSettings){if(!NTP)return "unknown";try{const r=ask?await NTP.ask({openSettings:!!openSettings}):await NTP.status();return (r&&r.notifications)||"unknown"}catch(e){devLog({k:"err",msg:"알림 권한: "+(e.message||e)});return "unknown"}}
window.archiveNotifPerm=notifPerm;
document.addEventListener("click",e=>{if(e.target.closest('#ob [data-ob="notifyOn"]'))notifPerm(true)},true);
if(NATIVE){setTimeout(async()=>{await bgSetup();let asked=false;try{asked=localStorage.getItem("archive-notifask")==="1"}catch(e){}
  if(!asked&&onboarded){try{localStorage.setItem("archive-notifask","1")}catch(e){}notifPerm(true)}},3000)}
function addNotifRow(){const card=$("alTest")&&$("alTest").parentElement;if(!card||$("alPush"))return;
  const mk=(id,lb,sub)=>{const r=document.createElement("button");r.type="button";r.className="row";r.id=id;r.innerHTML=`<span class="lb">${lb}<small id="${id}Sub">${sub}</small></span><span class="val" id="${id}Val"></span>`;card.insertBefore(r,$("alTest"));return r};
  if(!NTP)return; /* PC 홈페이지에선 폰 알림이 안 되니 줄을 아예 안 보여줘요 */
  const row=mk("alPush","폰 알림","새 버전이 나오면 폰 알림바로 알려줘요 · 1시간마다 확인");
  const rTest=mk("alPushTest","폰 알림 테스트","지금 알림바로 테스트 알림을 보내요");
  const rNow=mk("alPushNow","지금 새 버전 확인","마지막 확인 기록을 불러오는 중…");
  const rBat=mk("alPushBat","배터리 최적화 제외","폰이 알림 확인을 미루지 않게 해요");const rHelp=mk("alPushBatHelp","그래도 앱을 켜야 알림이 오면","갤럭시 절전 예외 앱에 넣는 방법");
  const when=t=>{if(!t)return "아직 확인 기록이 없어요";const d=new Date(t);const p=n=>String(n).padStart(2,"0");return `${d.getMonth()+1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`};
  const paint=async(ask,os)=>{let r;try{r=ask?await NTP.ask({openSettings:!!os}):await NTP.status()}catch(e){r={}}
    const v=r.notifications;$("alPushVal").textContent=v==="granted"?"켜짐":"허용하기";
    $("alPushNowSub").textContent=r.lastAt?`마지막 확인 ${when(r.lastAt)} · ${r.lastMsg||""}`:"아직 확인 기록이 없어요 · 눌러서 확인";
    $("alPushBatVal").textContent=r.battery?"제외됨":"설정하기";$("alPushBatVal").classList.toggle("warn",!r.battery);$("alPushBatSub").innerHTML=r.battery?"앱을 꺼도 알림이 와요":"<b style=\"color:#c8622d\">지금은 앱을 켜야 알림이 와요</b> · 눌러서 허용";return r};
  row.onclick=()=>paint(true,true);
  rTest.onclick=async()=>{let r={};try{r=await NTP.test()}catch(e){}if(r.sent)toast("알림바를 내려서 확인해 보세요");else{toast("알림 권한이 꺼져 있어요 · 허용해 주세요");paint(true,true)}};
  rNow.onclick=async()=>{$("alPushNowSub").textContent="확인하는 중…";try{await NTP.checkNow()}catch(e){}setTimeout(()=>paint(false),5000)};
  rBat.onclick=async()=>{try{await NTP.askBattery()}catch(e){}setTimeout(()=>paint(false),1500)};
  if(AppP)AppP.addListener("resume",()=>paint(false));
  paint(false)}
const _rs3=renderSettings;renderSettings=function(){_rs3();addNotifRow()};addNotifRow();
/* 설정 맨 아래 버전을 누르면 업데이트 확인 */
if(ver){ver.title="눌러서 업데이트 확인";ver.addEventListener("click",()=>checkUpdate(true))}
if(NATIVE&&AppP)AppP.addListener("resume",()=>{const t=+(window.__lastUpdCheck||0);if(Date.now()-t>6*36e5){window.__lastUpdCheck=Date.now();checkUpdate(false)}});

/* 첫 실행: Google로 시작하기(앱) · 로그인 없이 · 백업 불러오기 */
const _obRender=window.obRender;if(typeof _obRender==="function"){window.obRender=function(){_obRender();
  const g=document.querySelector('#ob [data-ob="google"]');
  if(g&&!gAvailable()){const n=g.nextElementSibling;g.remove();if(n&&n.classList.contains("obsm"))n.remove();const l=document.querySelector('#ob [data-ob="local"]');if(l){l.textContent="시작하기";l.className="gbtn"}}
  else if(g){g.setAttribute("data-ob","google-real");g.onclick=async ev=>{ev.stopPropagation();g.disabled=true;try{await gLogin();toast("로그인했어요");askRestore(ok=>{if(ok){onboarded=true;savePrefs();setTimeout(()=>location.reload(),800)}else{obStep=1;obRender();uploadBackup(true).catch(()=>{})}})}catch(e){toast("로그인하지 못했어요 · "+(e.message||e))}finally{g.disabled=false}}}
  const r=document.querySelector('#ob [data-ob="restore"]');if(r){r.textContent=gAvailable()?"예전에 쓰던 기록이 있어요 · 백업 파일 불러오기":r.textContent;r.onclick=ev=>{ev.stopPropagation();importBackup()}}}}
if($("ob")&&!$("ob").hidden&&typeof obRender==="function")obRender();
renderAcct();
/* 시작 */
load().then(()=>{window.__archLoaded=true;budgetTick();window.archiveFx.warm();if(typeof renderAcct==="function")renderAcct();if(NATIVE){window.__lastUpdCheck=Date.now();setTimeout(()=>checkUpdate(false),1800);setTimeout(checkAlerts,4000)}});

/* ---------- 12) 기본 사용 가이드 (시작 화면 다음에 한 번, 설정에서 다시 보기) ---------- */
const GA=(inner)=>`<svg viewBox="0 0 280 150" aria-hidden="true" font-family="Noto Sans KR,sans-serif">${inner}</svg>`;
const GUIDE=[
 {t:"링크 하나로 옷을 기록해요",art:GA(`<rect x="8" y="10" width="264" height="36" rx="10" fill="#1f2a44"/><rect x="18" y="18" width="180" height="20" rx="6" fill="#fff"/><text x="26" y="32" font-size="10" fill="#6b6a63">https://shop.com/products/…</text><rect x="206" y="18" width="56" height="20" rx="6" fill="#f0a35e"/><text x="234" y="32" font-size="10" font-weight="700" fill="#1f2a44" text-anchor="middle">가져오기</text><path d="M140 52v12" stroke="#c8622d" stroke-width="2" stroke-dasharray="3 3"/><rect x="40" y="70" width="70" height="72" rx="10" fill="#4a4f47"/><text x="75" y="111" font-size="10" fill="#e5dfcf" text-anchor="middle">사진</text><rect x="122" y="72" width="120" height="10" rx="4" fill="#1f2a44"/><rect x="122" y="90" width="70" height="8" rx="4" fill="#c8622d"/><rect x="122" y="106" width="118" height="30" rx="6" fill="#f3efe4"/><text x="181" y="125" font-size="9" fill="#6b6a63" text-anchor="middle">사이즈표 · 재고</text>`),
  li:["오른쪽 위 <b>＋</b>를 누르고 쇼핑몰 링크를 붙여넣어요","사진 · 이름 · 가격 · <b>사이즈표 · 재고 · 색상 옵션</b>을 알아서 가져와요","무신사 · 29CM처럼 약관상 못 읽는 곳은 <b>브랜드 공식몰</b>에서 찾아 가져와요","다른 판매처는 <b>내 쇼핑몰에서 찾기</b>나 <b>네이버 쇼핑</b>으로 찾아 추가해요 · 판매처를 꾹 누르면 링크 복사","산 옷은 <b>아카이브</b>, 갖고 싶은 옷은 <b>위시</b>로 골라서 저장해요"]},
 {t:"다른 앱에서 공유로 바로 담아요",art:GA(`<rect x="10" y="12" width="110" height="126" rx="14" fill="#1f2a44"/><rect x="20" y="22" width="90" height="62" rx="8" fill="#4a4f47"/><rect x="20" y="92" width="70" height="8" rx="4" fill="#e5dfcf"/><rect x="20" y="106" width="44" height="8" rx="4" fill="#f0a35e"/><path d="M130 75h26" stroke="#c8622d" stroke-width="2.5" stroke-dasharray="4 4"/><path d="M152 69l8 6-8 6" fill="none" stroke="#c8622d" stroke-width="2.5"/><rect x="166" y="22" width="104" height="106" rx="14" fill="#fff" stroke="#ddd5c1"/><rect x="176" y="32" width="60" height="16" rx="8" fill="#c8622d"/><text x="206" y="44" font-size="9" font-weight="700" fill="#fff" text-anchor="middle">위시에 담기</text><rect x="176" y="56" width="84" height="8" rx="4" fill="#1f2a44"/><rect x="176" y="70" width="60" height="8" rx="4" fill="#bdb6a4"/><rect x="176" y="84" width="72" height="8" rx="4" fill="#bdb6a4"/><text x="218" y="118" font-size="9" fill="#6b6a63" text-anchor="middle">공유 → 아카이브</text>`),
  li:["쇼핑 앱에서 <b>공유 → 아카이브</b>를 누르면 위시 기록 화면이 바로 열려요","링크만 넘겨주는 앱(무신사 등)은 상품 화면을 <b>캡처해서 공유</b>하면 브랜드 · 이름 · 가격을 읽어요","캡처한 앱(무신사 · KREAM · ZARA …)의 <b>검색 링크</b>도 판매처에 남겨요","링크 공유 뒤 캡처를 이어서 보내면 <b>한 기록에 합쳐져요</b>"]},
 {t:"위시는 순위로 정리돼요",art:GA(`${[1,3,5].map((n,i)=>`<g transform="translate(${14+i*88} 12)"><rect width="78" height="104" rx="12" fill="${i?"#4a4f47":"#2c302b"}"/><rect x="6" y="6" width="58" height="16" rx="8" fill="#c8622d"/><text x="35" y="18" font-size="9" font-weight="700" fill="#fff" text-anchor="middle">WISH · ${n}순위</text><rect x="4" y="112" width="50" height="8" rx="4" fill="#1f2a44"/></g>`).join("")}<text x="140" y="146" font-size="10" fill="#6b6a63" text-anchor="middle">1순위부터 차례대로 보여요</text>`),
  li:["위시를 기록할 때 <b>1~3순위</b>를 골라요 · 1순위가 제일 갖고 싶은 거예요 · 더 필요하면 <b>＋</b>로 칸을 늘려요","위시리스트는 <b>1순위부터</b> 정렬돼서 보여요","순위는 옷을 열고 <b>편집</b>에서 언제든 바꿔요","위시 옷을 사면 <b>샀어요</b>를 눌러 아카이브로 옮겨요"]},
 {t:"메뉴는 밀어서 열고 닫아요",art:GA(`<rect x="0" y="0" width="280" height="150" rx="12" fill="#f3efe4"/><rect x="0" y="0" width="150" height="150" rx="12" fill="#1f2a44"/><text x="16" y="26" font-size="11" font-weight="700" fill="#f0a35e">아카이브</text><text x="26" y="46" font-size="10" fill="#e5dfcf">상의</text><text x="26" y="64" font-size="10" fill="#e5dfcf">하의</text><text x="40" y="80" font-size="9" fill="#aab0bd">데님 · 치노 · 슬랙스</text><text x="16" y="104" font-size="11" font-weight="700" fill="#f0a35e">위시리스트</text><text x="26" y="124" font-size="10" fill="#e5dfcf">신발</text><path d="M180 75h70" stroke="#c8622d" stroke-width="2.5" marker-end="url(#ga)"/><defs><marker id="ga" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#c8622d"/></marker></defs><text x="215" y="66" font-size="10" fill="#1f2a44" text-anchor="middle">밀어서 열기</text>`),
  li:["화면을 <b>오른쪽으로 밀면</b> 메뉴가 열리고, <b>왼쪽으로 밀면</b> 닫혀요 · 왼쪽 위 ☰도 돼요","<b>아카이브</b> · <b>위시리스트</b> 아래에 카테고리가 있어요 · 큰 묶음을 닫으면 안쪽도 같이 닫혀요","기록할 때 큰 카테고리를 누르면 <b>세부</b>(데님 · 치노…)를 고를 수 있어요","원하는 세부가 없으면 <b>＋ 직접 추가</b>로 만들어요"]},
 {t:"사이즈표에 내 사이즈가 칠해져요",art:GA(`<rect x="8" y="8" width="264" height="134" rx="10" fill="#fff" stroke="#ddd5c1"/><rect x="8" y="8" width="264" height="26" rx="10" fill="#efe9da"/>${["","S","M","L"].map((s,i)=>`<text x="${40+i*64}" y="26" font-size="10" font-weight="700" fill="${i===2?"#fff":"#1f2a44"}" text-anchor="middle">${s}</text>`).join("")}<rect x="138" y="8" width="60" height="134" fill="#fdeedd"/><rect x="138" y="8" width="60" height="26" fill="#c8622d"/><text x="168" y="26" font-size="10" font-weight="700" fill="#fff" text-anchor="middle">M</text>${[["총장",68,70,72],["가슴",54,56,58],["어깨",46,48,50],["소매",60,61,62]].map((r,j)=>`<text x="40" y="${56+j*24}" font-size="10" fill="#6b6a63" text-anchor="middle">${r[0]}</text>${r.slice(1).map((v,i)=>`<text x="${104+i*64}" y="${56+j*24}" font-size="10" fill="#1f2a44" text-anchor="middle" font-family="IBM Plex Mono,monospace">${v}</text>`).join("")}`).join("")}`),
  li:["<b>설정 › 내 사이즈</b>를 바꾸면 모든 옷의 표에 같이 반영돼요","옷마다 S · M · L이 달라서 <b>옷 안에서 내 사이즈를 따로</b> 고를 수 있어요","사이즈표의 <b>내 옷 실측과 비교하기</b>로 가진 옷과 몇 cm 차이 나는지 봐요","쇼핑몰에서 못 읽은 표는 <b>사이즈표 화면을 캡처해 공유</b>하거나 <b>📷 사진으로 표 채우기</b>로 채워요 · 옷 화면의 <b>사이즈표 다시 가져오기</b>도 있어요","신발은 사이즈표가 없어도 <b>한국 · 일본 · 미국 · 영국 · 유럽</b> 사이즈를 나란히 보여줘요"]},
 {t:"재입고 · 가격 알림",art:GA(`<rect x="14" y="14" width="252" height="58" rx="16" fill="#fff" stroke="#ddd5c1"/><rect x="26" y="26" width="14" height="14" rx="4" fill="#1f2a44"/><text x="33" y="37" font-size="8" font-weight="700" fill="#f3efe4" text-anchor="middle">A</text><text x="48" y="37" font-size="9" fill="#6b6a63">아카이브 · 지금</text><text x="26" y="58" font-size="12" font-weight="700" fill="#1f2a44">M 재입고 · 데님 팬츠</text><rect x="14" y="82" width="252" height="58" rx="16" fill="#fff" stroke="#ddd5c1"/><rect x="26" y="94" width="14" height="14" rx="4" fill="#1f2a44"/><text x="33" y="105" font-size="8" font-weight="700" fill="#f3efe4" text-anchor="middle">A</text><text x="48" y="105" font-size="9" fill="#6b6a63">아카이브 · 지금</text><text x="26" y="126" font-size="12" font-weight="700" fill="#1f2a44">가격이 내려갔어요 ↓</text>`),
  li:["위시 옷을 열고 <b>재입고 알림</b>을 켜면 내 사이즈 재입고 · 가격 인하를 알려줘요 · <b>앱이 꺼져 있어도</b> 와요","색이 여러 개면 <b>색상 옵션</b>을 고르면 그 색 재고로 보고 알려줘요","커스텀 · 주문 제작 상품은 재고 대신 <b>주문 제작</b>으로 보여요","알림은 <b>직접 켠 옷만</b> 와요","<b>관리 기록</b>에 세탁 · 수선 내역도 남길 수 있어요"]},
 {t:"백업과 업데이트는 알아서",art:GA(`<rect x="20" y="30" width="96" height="90" rx="14" fill="#1f2a44"/><path d="M68 58l-14 24h28z" fill="none" stroke="#f0a35e" stroke-width="3" stroke-linejoin="round"/><text x="68" y="106" font-size="9" fill="#e5dfcf" text-anchor="middle">Google 드라이브</text><path d="M124 75h32" stroke="#c8622d" stroke-width="2.5" stroke-dasharray="4 4"/><rect x="164" y="30" width="96" height="90" rx="14" fill="#fff" stroke="#ddd5c1"/><text x="212" y="62" font-size="10" font-weight="700" fill="#1f2a44" text-anchor="middle">새 버전</text><rect x="180" y="76" width="64" height="22" rx="8" fill="#1f2a44"/><text x="212" y="91" font-size="10" font-weight="700" fill="#f3efe4" text-anchor="middle">업데이트</text>`),
  li:["Google로 로그인하면 기록이 <b>드라이브에 자동 백업</b>돼요 · 폰을 바꿔도 그대로","<b>설정 › 계정 · 백업</b>에서 지금 백업하기 · 파일로 내보내기도 돼요","새 버전이 나오면 <b>폰 알림바</b>로 알려줘요 · 알림을 누르면 업데이트 창이 떠요 · <b>업데이트</b>만 누르면 끝","이 가이드는 <b>설정 › 사용 가이드</b>에서 다시 볼 수 있어요"]}
];
function guideSeen(){try{return localStorage.getItem("archive-guide")==="1"}catch(e){return true}}
function openGuide(){let g=$("gd");if(!g){g=document.createElement("section");g.id="gd";g.className="gd";g.setAttribute("aria-label","사용 가이드");$("app").appendChild(g)}
  g.innerHTML=`<div class="gdwrap"><div class="gdhead"><span class="k">GUIDE</span><button type="button" class="obskip" data-g="close">닫기</button></div>
    <div class="gdtrack">${GUIDE.map((p,i)=>`<article class="gdp" data-i="${i}"><div class="gdart">${p.art}</div><h2>${p.t}</h2><ul>${p.li.map(x=>`<li>${x}</li>`).join("")}</ul></article>`).join("")}</div>
    <div class="gdbot"><div class="obdots">${GUIDE.map((_,i)=>`<i class="${i?"":"on"}"></i>`).join("")}</div><button type="button" class="obmain" data-g="next">다음</button></div></div>`;
  const tr=g.querySelector(".gdtrack"),nb=g.querySelector('[data-g="next"]');let cur=0;
  const paint=()=>{g.querySelectorAll(".gdbot .obdots i").forEach((d,i)=>d.classList.toggle("on",i===cur));nb.textContent=cur===GUIDE.length-1?"시작하기":"다음"};
  tr.addEventListener("scroll",()=>{const i=Math.round(tr.scrollLeft/Math.max(1,tr.clientWidth));if(i!==cur){cur=i;paint()}},{passive:true});
  const close=()=>{try{localStorage.setItem("archive-guide","1")}catch(e){}g.classList.add("bye");setTimeout(()=>{g.hidden=true;g.classList.remove("bye")},300)};
  g.onclick=e=>{const b=e.target.closest("[data-g]");if(!b)return;if(b.dataset.g==="close")return close();
    if(cur>=GUIDE.length-1)return close();cur++;tr.scrollTo({left:cur*tr.clientWidth,behavior:"smooth"});paint()};
  /* 가이드 안에서 밀기는 페이지 넘김이에요 · 메뉴 열기 제스처로 번지지 않게 */
  ["touchstart","touchmove","touchend"].forEach(t=>g.addEventListener(t,e=>e.stopPropagation(),{passive:true}));
  g.hidden=false;paint()}
window.archiveOpenGuide=openGuide;
$("gdAgain").onclick=()=>{if(typeof setPanel==="function")setPanel(false);setTimeout(openGuide,200)};
const _obf=obFinish;obFinish=function(){const r=_obf.apply(this,arguments);setTimeout(openGuide,380);return r};
if(onboarded&&!guideSeen())setTimeout(()=>{const ob=$("ob");if(!ob||ob.hidden)openGuide()},2600);

/* ---------- 13) 옷 상세에서 바로 카테고리 · 세부 · 갖고 싶은 순위 고르기 ---------- */
function dtPickers(it){const body=$("dtBody");if(!body)return;const dl=body.querySelector(".dsec .dlist");if(!dl)return;
  const rowOf=name=>[...dl.children].find(d=>{const t=d.querySelector("dt");return t&&t.textContent===name});
  const big=CATS.find(x=>x.id===it.c);
  const catHTML=`<dt>카테고리</dt><div class="pk big">${CATS.map(c=>`<button type="button" data-pc="${escH(c.id)}" aria-pressed="${c.id===it.c}">${escH(c.name)}</button>`).join("")}</div>
    ${big?`<span class="lbl">세부</span><div class="pk sub">${big.subs.map(([id,n])=>`<button type="button" data-ps="${escH(id)}" aria-pressed="${id===it.s}">${escH(n)}</button>`).join("")}<button type="button" class="subadd2" data-ps-add="1">＋ 직접 추가</button></div>`:""}`;
  let cr=rowOf("카테고리");if(!cr){cr=document.createElement("div");dl.insertBefore(cr,dl.firstChild)}
  cr.className="dpick";cr.innerHTML=catHTML;
  let kr=dl.querySelector(".dpick.kind");if(!kr){kr=document.createElement("div");dl.insertBefore(kr,cr)}
  kr.className="dpick kind";kr.innerHTML=`<dt>어디에 둘까요</dt><div class="pk big">${[["arc","아카이브 · 산 옷"],["wish","위시 · 갖고 싶은 옷"]].map(([k,n])=>`<button type="button" data-pk="${k}" aria-pressed="${(it.kind==="wish"?"wish":"arc")===k}">${n}</button>`).join("")}</div>`;
  if(it.kind==="wish"){let pr=rowOf("갖고 싶은 순위");if(!pr){pr=document.createElement("div");cr.after(pr)}const pn=prioNum(it.priority);
    pr.className="dpick";pr.innerHTML=`<dt>갖고 싶은 순위</dt><div class="pk prio">${prioList(pn).map(n=>`<button type="button" data-pp="${n}" aria-pressed="${n===pn}">${n}</button>`).join("")}<button type="button" data-pp-add aria-label="순위 칸 더하기">＋</button>${prioMaxSet()>3?`<button type="button" data-pp-del aria-label="순위 칸 줄이기">−</button>`:""}</div><small>1순위가 제일 갖고 싶은 거예요 · 위시리스트에서 1순위부터 보여요</small>`}
}
function dtSave(it,msg){const y=($("dtBody")||{}).scrollTop||0;persistAll();if(typeof renderPins==="function")renderPins();if(typeof buildTree==="function")buildTree();
  openDetail(it.id);const b=$("dtBody");if(b)b.scrollTop=y;if(msg)toast(msg)}
$("dtBody").addEventListener("click",e=>{const it=ITEMS.find(x=>x.id===dtId);if(!it)return;
  const c=e.target.closest("[data-pc]"),s=e.target.closest("[data-ps]"),a=e.target.closest("[data-ps-add]"),p=e.target.closest("[data-pp]");
  if(c){if(c.dataset.pc===it.c)return;it.c=c.dataset.pc;it.s="";dtSave(it,"카테고리를 바꿨어요 · 세부도 골라 주세요");return}
  if(s){it.s=s.dataset.ps===it.s?"":s.dataset.ps;dtSave(it,it.s?`'${catLabel(it.c,it.s)}'(으)로 정했어요`:"세부를 뺐어요");return}
  if(a){const big=CATS.find(x=>x.id===it.c);if(!big)return;const nm=(prompt(`${big.name}에 넣을 세부 카테고리 이름`)||"").trim();if(!nm)return;
    let sid=big.subs.find(([,n])=>n===nm);if(!sid){sid=["u"+Date.now().toString(36),nm];big.subs.push(sid);savePrefs()}it.s=sid[0];dtSave(it,`'${nm}' 추가했어요`);return}
  const k=e.target.closest("[data-pk]");
  if(k){const nk=k.dataset.pk;if((it.kind==="wish"?"wish":"arc")===nk)return;it.kind=nk;if(nk==="arc")it.priceBasis=opts.basis;if(nk==="wish"&&!it.priority)it.priority=3;dtSave(it,nk==="wish"?"위시로 옮겼어요 · 순위를 골라 주세요":"아카이브로 옮겼어요");return}
  if(p){const n=+p.dataset.pp;if(prioNum(it.priority)===n)return;it.priority=n;dtSave(it,`${n}순위로 바꿨어요`);return}
});
const _od=openDetail;openDetail=function(){const r=_od.apply(this,arguments);try{const it=ITEMS.find(x=>x.id===dtId);if(it)dtPickers(it)}catch(e){devLog&&devLog({k:"err",msg:"상세 고르기: "+(e.message||e)})}return r};

/* ---------- 14) 새 버전이 있으면 주황색 표시 (메뉴 · 설정 · 버전) ---------- */
function markUpdate(){const on=!!pendingUpd;const mb=$("menuBtn");
  if(mb){let d=mb.querySelector(".udot");if(on&&!d){d=document.createElement("i");d.className="udot";mb.appendChild(d)}if(!on&&d)d.remove()}
  const os=$("openSet");if(os){let d=os.querySelector(".udot2");if(on&&!d){d=document.createElement("i");d.className="udot2";os.firstChild.after(d)}if(!on&&d)d.remove()}
  const sb=document.querySelector("#settings .sbody");if(sb){let c=$("updCard");
    if(on){if(!c){c=document.createElement("button");c.type="button";c.id="updCard";c.className="updcard";sb.prepend(c);c.onclick=()=>showUpdate()}
      c.innerHTML=`<i class="dot"></i><span><b>새 버전 v${escH(pendingUpd.ver)}이 있어요</b><small>지금 v${escH(window.ARCHIVE_VERSION)} · 눌러서 업데이트</small></span><span class="go">업데이트</span>`}
    else if(c)c.remove()}
  const v=$("verTap");if(v){v.classList.toggle("verold",on);v.innerHTML="ARCHIVE v"+escH(window.ARCHIVE_VERSION||"0.1")+(window.ARCHIVE_DEV?" · DEV":"")+(on?` · 새 버전 v${escH(pendingUpd.ver)} 있어요`:" · 최신")+"<br>EST. 2026"}}
const _cu=checkUpdate;checkUpdate=async function(manual){let quiet=false;if(manual==="quiet"){quiet=true;manual=false}
  if(quiet){const keep=showUpdate;showUpdate=function(){};try{return await _cu(false)}finally{showUpdate=keep;markUpdate()}}
  try{return await _cu(manual)}finally{markUpdate()}};
/* 앱으로 돌아올 때마다(30분 간격) 조용히 다시 확인해서 표시만 새로 고쳐요 */
if(NATIVE&&AppP)AppP.addListener("resume",()=>{const t=+(window.__lastQuiet||0);if(Date.now()-t>30*6e4){window.__lastQuiet=Date.now();checkUpdate("quiet")}});
setTimeout(markUpdate,500);

/* ---------- 15) 앱을 꺼도 알림이 오게: 갤럭시 절전 풀기 안내 ---------- */
async function batteryNudge(force){if(!NTP)return;let r={};try{r=await NTP.status()}catch(e){return}
  if(r.battery&&!force)return;if(!force){try{if(localStorage.getItem("archive-batnudge")==="1")return}catch(e){}}
  if(r.notifications!=="granted"&&!force)return;
  let s=$("batSheet");if(s)s.remove();s=document.createElement("div");s.id="batSheet";s.className="batsheet";
  s.innerHTML=`<div role="dialog" aria-label="알림 설정"><h2>앱을 꺼도 알림이 오게 할게요</h2>
    <p>갤럭시는 배터리를 아끼려고 잘 안 여는 앱을 재워서, 앱을 켤 때만 알림이 와요.</p>
    <ol><li><b>허용하기</b>를 누르고 뜨는 창에서 <b>허용</b>을 눌러요</li><li>그래도 늦게 오면: 폰 설정 › 배터리 › 백그라운드 사용 제한 › <b>절전 예외 앱</b>에 '아카이브' 추가</li></ol>
    <div class="bb"><button type="button" class="s" data-b="later">나중에</button><button type="button" class="p" data-b="ok">${r.battery?"이미 허용됐어요":"허용하기"}</button></div></div>`;
  $("app").appendChild(s);
  s.onclick=async e=>{const b=e.target.closest("[data-b]");if(!b&&e.target!==s)return;try{localStorage.setItem("archive-batnudge","1")}catch(x){}
    if(b&&b.dataset.b==="ok"&&!r.battery){try{await NTP.askBattery()}catch(x){}}s.remove()}}
setTimeout(()=>{const ob=$("ob"),gd=$("gd");if((!ob||ob.hidden)&&(!gd||gd.hidden))batteryNudge(false)},4000);
const _bat=$("alPushBat");if(_bat){}
document.addEventListener("click",e=>{if(e.target.closest("#alPushBatHelp"))batteryNudge(true)});

/* ---------- 16) 링크로 추가한 옷의 브랜드 · 편집샵을 '브랜드 · 편집샵'에 자동으로 넣기 ---------- */
const MARKET=/(^|\.)(coupang|gmarket|11st|auction|amazon|aliexpress|ebay|temu|tmon|wemakeprice|interpark|lotteon|ssg)\./i;
function siteOf(it){const ss=it.sellers||[];const s=ss.find(x=>x.star)||ss[0];if(!s||!/^https?:/.test(s.url||""))return null;
  let u;try{u=new URL(s.url)}catch(e){return null}const host=u.hostname.replace(/^(www|m|shop|store)\./,"");
  const nm=(s.shop&&s.shop.length<30?s.shop:"")||host.split(".")[0];return{host,origin:u.origin+"/",name:nm.trim()}}
function brFind(list,name){const k=brKey(name);return list.find(x=>[x.name,(x.sub||"").split("·")[0],...(x.aka||[])].some(n=>n&&brKey(n)===k))}
function syncBR(it,say){const site=siteOf(it);if(!site)return[];const added=[];const brand=(it.brand||"").trim();
  const latin=s=>brKey(s).replace(/[^a-z0-9]/g,"");
  const official=!!brand&&(latin(brand).length>2&&(site.host.replace(/[^a-z0-9]/g,"").includes(latin(brand))||latin(site.name)===latin(brand))||brKey(site.name)===brKey(brand));
  let b=null;
  if(brand){b=brFind(BR.brands,brand);if(!b){b={id:"b"+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name:brand,sub:"",links:[],shops:[]};BR.brands.push(b);added.push(brand)}
    b.links=b.links||[];b.shops=b.shops||[];
    if(official&&!b.links.some(l=>l.url.replace(/\/$/,"")===site.origin.replace(/\/$/,"")))b.links.unshift({label:"공식몰",url:site.origin})}
  if(!official&&site.name&&!MARKET.test(site.host)){let s=brFind(BR.shops,site.name);
    if(!s){s={id:"s"+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name:site.name,sub:"",links:[{label:"홈페이지",url:site.origin}],brands:[]};BR.shops.push(s);added.push(site.name)}
    s.brands=s.brands||[];if(brand&&!s.brands.some(x=>brKey(x)===brKey(brand)))s.brands.push(brand);
    if(b&&!b.shops.some(x=>brKey(x)===brKey(s.name)))b.shops.push(s.name)}
  return added}
function syncAllBR(say){let added=[];for(const it of ITEMS){if(it.brSeen)continue;try{added=added.concat(syncBR(it))}catch(e){}if(siteOf(it))it.brSeen=1}
  if(added.length){saveBR();if(say)toast(`브랜드 · 편집샵에 ${added.slice(0,2).join(", ")}${added.length>2?` 외 ${added.length-2}곳`:""} 추가했어요`)}
  return added}
{const _rp=renderPins;renderPins=function(){const r=_rp.apply(this,arguments);try{if(syncAllBR(true).length)persistAll()}catch(e){}return r}}
setTimeout(()=>{try{if(syncAllBR(false).length)persistAll()}catch(e){}},1500);

/* ---------- 17) 지문으로 잠금 풀기 ---------- */
const BIO=NATIVE?plug("ArchiveBio"):null;let bioOK=false;
async function bioCheck(){if(!BIO)return false;try{const r=await BIO.available();bioOK=!!(r&&r.ok);return r}catch(e){bioOK=false;return null}}
function bioKey(){const k=document.querySelector('#lkPad [data-k="bio"]');if(k)k.style.visibility=(bioOK&&sec.bio&&lk.mode==="verify")?"visible":"hidden"}
let bioBusy=false;
async function bioUnlock(){if(!BIO||!bioOK||!sec.bio||bioBusy||lk.mode!=="verify"||$("lock").hidden)return;bioBusy=true;
  try{const r=await BIO.verify({title:"아카이브 잠금 해제",subtitle:"지문으로 열어요"});
    if(r&&r.ok){$("lock").hidden=true;const cb=lk.cb;lk.cb=null;cb&&cb()}}catch(e){devLog({k:"err",msg:"지문: "+(e.message||e)})}finally{bioBusy=false}}
{const _ap=askPin;askPin=function(mode){const r=_ap.apply(this,arguments);bioKey();if(mode==="verify")setTimeout(bioUnlock,250);return r}}
$("lkPad").addEventListener("click",e=>{const b=e.target.closest('[data-k="bio"]');if(!b)return;e.stopImmediatePropagation();bioUnlock()},true);
/* 설정 › 보안 › 지문으로 열기 */
function bioRow(){if($("swBio"))return;const al=$("swAppLock");if(!al)return;const row=al.closest(".row");
  const r=document.createElement("div");r.className="row";r.id="bioRow";
  r.innerHTML=`<span class="lb">지문으로 열기<small id="bioSub">잠금을 풀 때 비밀번호 대신 지문</small></span><button class="sw" type="button" role="switch" aria-checked="${!!sec.bio}" id="swBio" aria-label="지문으로 열기"></button>`;
  row.after(r);
  $("swBio").onclick=async e=>{e.stopPropagation();
    if(sec.bio){sec.bio=false;saveSec();$("swBio").setAttribute("aria-checked","false");bioKey();toast("지문 잠금 해제를 껐어요");return}
    if(!BIO){toast("지문은 폰 앱에서만 돼요");return}
    const a=await bioCheck();if(!bioOK){toast(a&&a.enrolled===false?"폰 설정에서 지문을 먼저 등록해 주세요":"이 폰에서는 지문을 쓸 수 없어요");return}
    const go=async()=>{const v=await BIO.verify({title:"지문 등록 확인",subtitle:"지금 지문을 한 번 대 주세요"});
      if(v&&v.ok){sec.bio=true;if(!sec.appLock)sec.appLock=true;saveSec();renderSec();$("swBio").setAttribute("aria-checked","true");toast("이제 지문으로 열 수 있어요")}else toast("지문 확인을 못 했어요")};
    if(!sec.pin){toast("지문이 안 될 때 쓸 비밀번호 4자리를 먼저 정해요");setPinThen(go)}else go()};
  if(!BIO){$("bioSub").textContent="폰 앱에서만 쓸 수 있어요"}}
bioRow();
bioCheck().then(()=>{bioKey();if(!$("lock").hidden&&lk.mode==="verify")bioUnlock()});
/* 앱을 1분 넘게 나갔다 오면 다시 잠그기 */
let _bgAt=0;
if(NATIVE&&AppP){AppP.addListener("pause",()=>{_bgAt=Date.now()});
  AppP.addListener("resume",()=>{if(sec.appLock&&sec.pin&&_bgAt&&Date.now()-_bgAt>60000&&$("lock").hidden)askPin("verify","비밀번호를 입력하세요",null,false);_bgAt=0})}

/* ---------- 18) 여러 폰 동기화 (옷마다 고친 시간 비교해서 합치기) ---------- */
const FP=new Map();let DELS={};try{DELS=JSON.parse(localStorage.getItem("archive-dels")||"{}")||{}}catch(e){}
const saveDels=()=>{try{localStorage.setItem("archive-dels",JSON.stringify(DELS))}catch(e){}};
/* 칸별 시각(fu)은 빼고 비교해요: 넣으면 한 번 고칠 때마다 동기화가 한 번씩 더 올라가요 */
function fpOf(it){const o=packItem(it);delete o.upd;delete o.fu;delete o.brSeen;return JSON.stringify(o)}
function idTime(id){const m=/^i([0-9a-z]{6,})$/.exec(id||"");if(!m)return 1;const t=parseInt(m[1],36);return t>1e12&&t<=Date.now()+864e5?t:1}
function prefsStr(){try{return localStorage.getItem("archive-prefs")||"{}"}catch(e){return "{}"}}
function prefsUpd(){return +(localStorage.getItem("archive-prefs-upd")||0)}
/* 칸별 고친 시각(it.fu): 폰과 PC가 같은 옷의 다른 칸을 고쳐도 둘 다 살아남게 */
const FPF=new Map(),FU_SKIP=new Set(["id","upd","fu","brSeen","cut","cutOf"]);
/* 사진 칸도 칸별 시각으로 봐요 (예전엔 옷 전체 시각만 봐서, 폰에서 사진을 바꾼 뒤 PC에서 메모만 고쳐도 사진이 예전 것으로 돌아갔어요) */
const PHF=["photo","photos","chartImg","receipt"];
const refOf=v=>Array.isArray(v)?JSON.stringify(v.map(toRef)):(toRef(v)||"");const hasPh=v=>Array.isArray(v)?v.length>0:!!v;
function fieldsOf(it){const o=packItem(it),m={};for(const k of Object.keys(o))if(!FU_SKIP.has(k))m[k]=JSON.stringify(o[k]);return m}
window.archiveFields=fieldsOf;
function stampChanges(){const now=Date.now(),seen=new Set();
  for(const it of ITEMS){seen.add(it.id);const f=fpOf(it),old=FP.get(it.id);
    if(old===undefined){if(!it.upd)it.upd=(now-idTime(it.id)<6e4)?now:idTime(it.id)}
    else if(old!==f){it.upd=now;const a=FPF.get(it.id)||{},b=fieldsOf(it);it.fu=it.fu||{};for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(a[k]!==b[k])it.fu[k]=now}
    FP.set(it.id,f);FPF.set(it.id,fieldsOf(it));if(DELS[it.id]&&DELS[it.id]<it.upd){delete DELS[it.id];saveDels()}}
  for(const id of [...FP.keys()])if(!seen.has(id)){FP.delete(id);DELS[id]=now;saveDels()}
  try{const p=prefsStr(),last=localStorage.getItem("archive-prefs-last");
    if(last===null){localStorage.setItem("archive-prefs-last",p);if(!prefsUpd())localStorage.setItem("archive-prefs-upd","1")}
    else if(last!==p){localStorage.setItem("archive-prefs-last",p);localStorage.setItem("archive-prefs-upd",String(now))}}catch(e){}}
{const _pa3=persistAll;persistAll=async function(){try{stampChanges()}catch(e){}return _pa3.apply(this,arguments)}}
/* 드라이브에 올리는 내용 (v2: 고친 시간 · 지운 기록 · 브랜드 포함) */
buildBackup=async function(){await persistAll();let prefs={};try{prefs=JSON.parse(prefsStr())}catch(e){}
  return JSON.stringify({app:"archive",v:2,at:new Date().toISOString(),items:ITEMS,dels:DELS,prefs,prefsUpd:prefsUpd(),brands:(typeof BR!=="undefined"?{brands:BR.brands,shops:BR.shops,dels:BR.dels||{},adds:BR.adds||{}}:null)})};
/* 브랜드 · 편집샵 · 링크를 지운 시각(BR.dels)과 다시 넣은 시각(BR.adds)을 같이 맞춰요 (예전엔 지워도 동기화하면 되살아났어요) */
const brId=(kind,x,url)=>kind+"|"+brKey(x&&x.name)+(url?"|"+url:"");
function brAll(){const s=new Set();for(const kind of ["brands","shops"])for(const x of BR[kind]||[]){s.add(brId(kind,x));for(const l of x.links||[])if(l&&l.url)s.add(brId(kind,x,l.url))}return s}
let BRS=typeof BR!=="undefined"?brAll():new Set();
function stampBR(){const cur=brAll(),now=Date.now();BR.dels=BR.dels||{};BR.adds=BR.adds||{};for(const k of BRS)if(!cur.has(k))BR.dels[k]=now;for(const k of cur)if(!BRS.has(k)&&BR.dels[k])BR.adds[k]=now;BRS=cur}
const brGone=k=>!!((BR.dels||{})[k]&&!((+(BR.adds||{})[k]||0)>+BR.dels[k]));
/* 지운 · 다시 넣은 시각이 저쪽보다 새로우면 올릴 게 있는 거예요 */
const brNewer=R=>["dels","adds"].some(f=>Object.keys(BR[f]||{}).some(k=>!((+((R&&R[f])||{})[k]||0)>=+BR[f][k])));
/* 백업 파일에서 되살릴 때는 지웠던 브랜드도 다시 넣어요 */
function restoreBR(rb){if(!rb||typeof BR==="undefined")return;const now=Date.now();for(const kind of ["brands","shops"])for(const x of rb[kind]||[])for(const k of [brId(kind,x),...(x.links||[]).map(l=>brId(kind,x,l.url))])if(brGone(k))(BR.adds=BR.adds||{})[k]=now;mergeBR({brands:rb.brands,shops:rb.shops})}
function mergeBR(rb){if(!rb||typeof BR==="undefined")return false;let ch=false;
  for(const f of ["dels","adds"])for(const [k,t] of Object.entries(rb[f]||{}))if(!((+(BR[f]||{})[k]||0)>=+t)){(BR[f]=BR[f]||{})[k]=+t;ch=true}
  for(const kind of ["brands","shops"]){const keep=(BR[kind]||[]).filter(x=>!brGone(brId(kind,x)));if(keep.length!==(BR[kind]||[]).length){BR[kind]=keep;ch=true}
    for(const x of BR[kind]||[]){const L=(x.links||[]).filter(l=>!brGone(brId(kind,x,l.url)));if(L.length!==(x.links||[]).length){x.links=L;ch=true}}}
  for(const kind of ["brands","shops"])for(const x0 of (rb[kind]||[])){if(!x0||brGone(brId(kind,x0)))continue;const x={...x0,links:(x0.links||[]).filter(l=>l&&!brGone(brId(kind,x0,l.url)))};const mine=brFind(BR[kind],x.name);
    if(!mine){BR[kind].push(JSON.parse(JSON.stringify(x)));ch=true;continue}
    for(const l of (x.links||[]))if(!(mine.links=mine.links||[]).some(y=>y.url===l.url)){mine.links.push(l);ch=true}
    const tk=kind==="brands"?"shops":"brands";for(const t of (x[tk]||[]))if(!(mine[tk]=mine[tk]||[]).some(y=>brKey(y)===brKey(t))){mine[tk].push(t);ch=true}}
  if(ch){BRS=brAll();saveBR();if($("brandsPanel")&&$("brandsPanel").classList.contains("on"))renderBR()}return ch}
function mergeRemote(R){const out={added:0,changed:0,removed:0,prefs:false};if(!R||R.app!=="archive"||!Array.isArray(R.items))return out;
  stampChanges();
  for(const [id,t] of Object.entries(R.dels||{}))if(!DELS[id]||DELS[id]<t)DELS[id]=t;
  const loc=new Map(ITEMS.map(x=>[x.id,x]));const fresh=[];
  for(const r of R.items){const ru=+r.upd||0,l=loc.get(r.id);
    if(DELS[r.id]&&DELS[r.id]>=ru)continue;
    if(!l){fresh.push(r);continue}
    if(ru>(+l.upd||0)||(r.fu&&Object.keys(r.fu).some(k=>(+r.fu[k]||0)>(l.fu?(+l.fu[k]||0):(+l.upd||0))))){
      /* 칸별로 더 나중에 고친 쪽을 써요 (칸별 시각이 없으면 옷 전체 시각) · 사진은 한쪽에만 있으면 지켜요 */
      const lu=+l.upd||0,before=JSON.stringify(packItem(l));const fu={...(l.fu||{})};let newPhoto=false;
      for(const k of new Set([...Object.keys(l),...Object.keys(r)])){if(k==="id"||k==="upd"||k==="fu"||k==="cut"||k==="cutOf")continue;
        if(PHF.includes(k)){const tl=+((l.fu||{})[k]||0),tr=+((r.fu||{})[k]||0);
          /* 고친 시각이 있으면 나중 것(지운 것도 포함) · 둘 다 없으면 예전 방식: 한쪽에만 있으면 지키고, 둘 다 있으면 나중에 고친 옷 */
          if(!(tl||tr?tr>tl:hasPh(r[k])&&(!hasPh(l[k])||ru>lu)))continue;if(tr)fu[k]=tr;
          if(refOf(l[k])!==refOf(r[k])){if(k in r)l[k]=r[k];else delete l[k];if(k==="photo")newPhoto=true}continue}
        const tl=l.fu?(+l.fu[k]||0):lu,tr=r.fu?(+r.fu[k]||0):ru;/* 칸별 시각을 쓰는 옷은 안 고친 칸을 '오래된 값'으로 봐요 */
        if(tr>tl){if(k in r)l[k]=r[k];else delete l[k];if(r.fu&&r.fu[k])fu[k]=r.fu[k]}}
      /* 배경 지운 그림은 그 사진과 한 쌍으로만 옮겨요 */
      if(r.cut&&refOf(l.photo)===refOf(r.photo)&&(newPhoto||!l.cut||ru>lu)){l.cut=r.cut;if(r.cutOf)l.cutOf=r.cutOf}else if(newPhoto){delete l.cut;delete l.cutOf}
      l.fu=fu;l.upd=Math.max(lu,ru);if(JSON.stringify(packItem(l))!==before||ru>lu)out.changed++}
    /* 우리가 더 나중에 고친 옷: 빈 사진 칸만 채워요 (우리가 일부러 지운 칸은 그대로) */
    else{let fill=false;for(const f of PHF)if(!hasPh(l[f])&&hasPh(r[f])&&!(l.fu&&l.fu[f])){l[f]=r[f];fill=true}
      if(!l.cut&&r.cut&&refOf(l.photo)===refOf(r.photo)){l.cut=r.cut;if(r.cutOf)l.cutOf=r.cutOf;fill=true}if(fill)out.changed++}}
  fresh.sort((a,b)=>(b.upd||0)-(a.upd||0));if(fresh.length){ITEMS.unshift(...fresh);out.added=fresh.length}
  for(let i=ITEMS.length-1;i>=0;i--){const it=ITEMS[i];if(DELS[it.id]&&DELS[it.id]>=(+it.upd||0)){ITEMS.splice(i,1);out.removed++}}
  for(const id of Object.keys(DELS))if(!ITEMS.some(x=>x.id===id)&&!FP.has(id)){}
  saveDels();FP.clear();FPF.clear();ITEMS.forEach(it=>{FP.set(it.id,fpOf(it));FPF.set(it.id,fieldsOf(it))});
  if((+R.prefsUpd||0)>prefsUpd()&&R.prefs){try{const cur=JSON.parse(prefsStr());const np=JSON.stringify({...R.prefs,onboarded:cur.onboarded||R.prefs.onboarded});
    if(np!==prefsStr()){localStorage.setItem("archive-prefs",np);localStorage.setItem("archive-prefs-last",np);localStorage.setItem("archive-prefs-upd",String(R.prefsUpd));out.prefs=true}}catch(e){}}
  mergeBR(R.brands);
  /* 드라이브 목록에 없는 우리 것(옷 · 더 나중에 고친 칸 · 지운 기록 · 설정 · 브랜드)이 있으면 꼭 올려요 */
  const rm=new Map(R.items.map(x=>[x.id,x])),brN=o=>["brands","shops"].reduce((n,k)=>n+((o&&o[k])||[]).reduce((m,x)=>m+1+(x.links||[]).length+(x.shops||[]).length+(x.brands||[]).length,0),0);
  out.push=ITEMS.some(it=>{const r=rm.get(it.id);return !r||(+it.upd||0)>(+r.upd||0)||Object.keys(it.fu||{}).some(k=>(+it.fu[k]||0)>(+((r.fu||{})[k])||0))})
    ||Object.keys(DELS).some(id=>!((+((R.dels||{})[id])||0)>=DELS[id]))||prefsUpd()>(+R.prefsUpd||0)||(typeof BR!=="undefined"&&(brN(BR)>brN(R.brands)||brNewer(R.brands)));
  return out}
/* 드라이브 목록 읽기: 덜 받았거나 깨져 있으면 멈춰요 (모르는 채로 올리면 다른 기기 기록을 덮어써요) */
async function readList(f,interactive){const t=(await (await drive(`drive/v3/files/${f.id}?alt=media`,{},interactive)).text()).trim();
  const cut=()=>new Error("드라이브 기록을 다 받지 못했어요 · 잠시 뒤 다시 맞출게요");
  if(!t||t==="{}"){if(+f.size>2)throw cut();return null} /* 막 만들어진 빈 목록 (파일에 내용이 있는데 빈 채로 받았으면 끊긴 거예요) */
  let R=null;try{R=JSON.parse(t)}catch(e){}
  if(!R||R.app!=="archive"||!Array.isArray(R.items))throw cut();return R}
let syncing=null;
async function syncNow(interactive){if(syncing)return syncing;syncing=(async()=>{
  let f=await findBackup(interactive);let res={added:0,changed:0,removed:0,prefs:false};
  if(f&&f.modifiedTime!==G.syncMod){const r=await drive(`drive/v3/files/${f.id}?alt=media`,{},interactive);let R=null;try{R=await r.json()}catch(e){}
    if(R){res=mergeRemote(R);if(res.added||res.changed||res.removed){if(typeof renderPins==="function")renderPins();if(typeof updateCounts==="function")updateCounts();if(typeof buildTree==="function")buildTree()}}}
  inBk=true;let json;try{json=await buildBackup()}finally{inBk=false}
  const h=hashStr(json);
  if(h!==G.lastHash||!f){
    if(!f){const r=await drive("drive/v3/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},data:{name:BKNAME,parents:["appDataFolder"],mimeType:"application/json"}},interactive);f=await r.json();if(!f||!f.id)throw new Error("드라이브에 파일을 만들지 못했어요")}
    const u=await drive(`upload/drive/v3/files/${f.id}?uploadType=media&fields=id,size,modifiedTime`,{method:"PATCH",headers:{"Content-Type":"application/json"},data:json},interactive);
    let uj={};try{uj=await u.json()}catch(e){}G.syncMod=uj.modifiedTime||"";G.lastHash=h}
  else G.syncMod=f.modifiedTime;
  G.last=stamp();G.need=false;G.err="";saveG();
  devLog({k:"ok",host:"동기화",msg:`옷 ${ITEMS.length}개 · 받음 +${res.added} ~${res.changed} -${res.removed}`});
  if(res.added||res.changed||res.removed)toast(`다른 폰 기록을 합쳤어요 · ${[res.added&&`새 옷 ${res.added}`,res.changed&&`바뀐 옷 ${res.changed}`,res.removed&&`지운 옷 ${res.removed}`].filter(Boolean).join(" · ")}`);
  if(res.prefs)toast("다른 폰에서 바꾼 설정은 앱을 다시 열면 적용돼요");
  /* PC에서 링크로 담은 옷이 방금 들어왔으면 기다리지 않고 바로 채워요 */
  if(NATIVE&&(res.added||res.changed)&&ITEMS.some(x=>x.fillPending))setTimeout(()=>fillPendingItems(),400);
  if(NATIVE&&(res.added||res.changed)&&ITEMS.some(x=>x.findOff))setTimeout(()=>fillFindOfficial().catch(()=>{}),900);
  if(typeof renderAcct==="function"&&$("acctCard"))renderAcct();return "ok"})();
  try{return await syncing}finally{syncing=null}}
uploadBackup=syncNow;
/* 드라이브에서 불러오기도 '바꾸기' 대신 '합치기'로 (지금 폰 기록이 사라지지 않게) */
restoreFromDrive=async function(f){const r=await drive(`drive/v3/files/${f.id}?alt=media`,{},true);const R=await r.json();if(R.app!=="archive"||!Array.isArray(R.items))throw new Error("백업 파일이 아니에요");
  mergeRemote(R);G.syncMod="";saveG();if(typeof renderPins==="function")renderPins();await persistAll();return {items:ITEMS}};
window.archiveSync=syncNow;
/* 앱을 열 때 · 돌아올 때(2분 간격) 동기화 */
let lastSyncTry=0;function syncSoon(){if(!window.__archLoaded){setTimeout(syncSoon,1000);return}if(!G.on||G.auto===false||!gAvailable())return;if(Date.now()-lastSyncTry<12e4)return;lastSyncTry=Date.now();
  syncNow(false).catch(e=>{G.err=String(e.message||e).slice(0,120);saveG();devLog({k:"fail",host:"동기화",msg:G.err})})}
setTimeout(syncSoon,3500);
if(NATIVE&&AppP)AppP.addListener("resume",()=>setTimeout(syncSoon,800));
/* 계정 카드 글자: 백업 → 동기화 */
{const _ra=window.renderAcct;window.renderAcct=function(){const r=_ra.apply(this,arguments);try{const c=$("acctCard");if(c&&G.on){
  const sw=c.querySelector("#gAuto");if(sw){const lb=sw.closest(".row").querySelector(".lb");lb.innerHTML="자동 동기화<small>기록을 바꾸면 잠시 뒤 드라이브와 맞춰요 · 다른 폰도 같은 계정이면 합쳐져요</small>"}
  const nw=$("gNow");if(nw)nw.querySelector(".lb").innerHTML=`지금 동기화<small>옷 ${ITEMS.length}개 · 마지막 ${escH(G.last||"아직 없음")}</small>`;
  const st=c.querySelector(".acctme small");if(st&&!G.need)st.textContent=`● 동기화 켜짐 · 마지막 ${G.last||"아직 없음"}`;
  const n=$("acctNote");if(n)n.textContent="기록은 내 Google 드라이브의 앱 전용 공간에서 동기화돼요. 안드로이드 · 아이폰 어디서든 같은 Google 계정으로 로그인하면 옷마다 가장 최근에 고친 내용으로 합쳐져요."}}catch(e){}return r}}

/* ---------- 19) 공유 문구 · 짧은 링크 · 무신사 ---------- */
function pickUrl(t){t=String(t||"").trim();const m=t.match(/https?:\/\/[^\s<>"'`)\]]+/i);if(m)return m[0].replace(/[.,!?。]+$/,"");if(/^(www\.|m\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/\S*/i.test(t))return "https://"+t;return t}
const SHORT=/(^|\.)(onelink\.me|page\.link|app\.link|naver\.me|bit\.ly|han\.gl|me2\.kr|url\.kr|vo\.la|t\.co|lnk\.to|abr\.ge|link\.musinsa\.com|musinsa\.link|kko\.to|share\.google|goo\.gl|g\.co|search\.app)$/i;
function musinsaId(u){const m=String(u).match(/musinsa\.com\/(?:[a-z]{2}\/)?(?:products|app\/goods|goods)\/(\d+)/i);return m?m[1]:""}
function canon(u){const id=musinsaId(u);if(id)return "https://www.musinsa.com/products/"+id;return u}
/* 짧은 링크 · 공유 링크(share.google 등): 주소 이동(리다이렉트)만 한 칸씩 따라가요.
   도착 주소가 앱이 읽지 않는 큰 플랫폼 · 검색 화면이면 그 페이지 내용은 읽지 않고 주소만 써요 */
const GSEARCH=/(^|\.)google\.[a-z.]+$/i;
function hdrOf(r,k){const h=(r&&r.headers)||{};for(const x in h)if(x.toLowerCase()===k)return h[x];return ""}
function unwrapGoogle(u){try{const x=new URL(u);if(!GSEARCH.test(x.hostname))return u;for(const k of ["url","q","u","link"]){const v=x.searchParams.get(k);if(v&&/^https?:\/\//i.test(v))return v}}catch(e){}return u}
/* 큰 플랫폼 · 구글의 짧은 링크는 넘어가는 주소만 보고, 화면 내용은 받아도 안 봐요 */
const ADDR_ONLY=/(^|\.)(musinsa\.link|kko\.to|share\.google|goo\.gl|g\.co|search\.app)$/i;
async function hopResolve(u){let cur=u,body="";
  for(let i=0;i<6;i++){let h="";try{h=new URL(cur).hostname}catch(e){break}
    if(i>0){cur=unwrapGoogle(cur);try{h=new URL(cur).hostname}catch(e){break}
      if(noFetch(cur)||GSEARCH.test(h)||!SHORT.test(h))return {url:cur,body:""}}
    if(window.__testPages&&cur in window.__testPages){const v=window.__testPages[cur];if(v&&typeof v==="object"&&v.location){cur=absUrl(v.location,cur);continue}return {url:cur,body:typeof v==="string"?v:""}}
    let r=null;
    if(Http)r=await Http.get({url:cur,headers:{"User-Agent":UA_PC},responseType:"text",disableRedirects:true,connectTimeout:15000,readTimeout:20000});
    else{const f=await fetch(cur);r={status:f.status,url:f.url,data:await f.text(),headers:{}}}
    const loc=hdrOf(r,"location");
    if(r.status>=300&&r.status<400&&loc){cur=absUrl(loc,cur);continue}
    /* 기기에서 주소 이동을 이미 따라간 경우: 도착 주소만 확인하고, 큰 플랫폼이면 받은 내용은 버려요 */
    const fin=r.url&&/^https?:/.test(r.url)?r.url:cur;
    if(fin!==cur&&(noFetch(fin)||!SHORT.test((()=>{try{return new URL(fin).hostname}catch(e){return ""}})())))return {url:unwrapGoogle(fin),body:""};
    if(noFetch(cur)||ADDR_ONLY.test(h))return {url:cur,body:""};
    body=typeof r.data==="string"?r.data:"";return {url:fin,body}}
  return {url:cur,body}}
async function resolveLink(u){u=canon(u);let host="";try{host=new URL(u).hostname}catch(e){return u}
  if(!SHORT.test(host))return u;
  let finalUrl="",body="";
  try{const r=await hopResolve(u);finalUrl=r.url||"";body=r.body||""}catch(e){devLog({k:"fail",host,url:u,msg:"짧은 링크 풀기: "+(e.message||e)})}
  const hay=[finalUrl,body,(()=>{try{return decodeURIComponent(body)}catch(e){return ""}})()].join(" ");
  const id=musinsaId(hay);if(id)return "https://www.musinsa.com/products/"+id;
  const dp=hay.match(/af_web_dp=([^&"'\s]+)/);if(dp){try{return canon(decodeURIComponent(dp[1]))}catch(e){}}
  if(finalUrl&&/^https?:/.test(finalUrl)&&GSEARCH.test(new URL(finalUrl).hostname))return u;/* 구글 자체 화면으로 가는 공유 링크: 읽지 않고 그대로 (직접 주소 바꾸기 안내) */
  if(finalUrl&&/^https?:/.test(finalUrl)&&!SHORT.test(new URL(finalUrl).hostname))return canon(finalUrl);
  const og=body.match(/property=["']og:url["'][^>]*content=["']([^"']+)/i);if(og)return canon(og[1]);
  return u}
window.archiveResolve=resolveLink;
/* 저장된 판매처 중 짧은 링크 · 공유 링크를 진짜 주소로 바꿔요 (폰에서 · 옷마다 한 번) */
async function fixShortSellers(it){let ch=false;for(const s of (it.sellers||[])){let h="";try{h=new URL(s.url).hostname}catch(e){continue}
    {const g=String(s.url).match(/^https?:\/\/(?:www\.)?google\.[a-z.]+\/share\.google\?q=([A-Za-z0-9_-]+)/);if(g){s.url="https://share.google/"+g[1];h="share.google";ch=true}}if(!SHORT.test(h))continue;
    let v="";try{v=await resolveLink(s.url)}catch(e){}if(v&&v!==s.url){let h2="";try{h2=new URL(v).hostname}catch(e){}if(h2&&!SHORT.test(h2)){s.url=v;if(!s.shop||SHORT.test(String(s.shop).replace(/^www\./,""))||/google/i.test(s.shop))s.shop=noFetchShop(v)||h2.replace(/^www\.|^m\./,"");ch=true}}}
  if(ch)it.upd=Date.now();return ch}
/* 약관에서 자동 수집을 금지한 사이트: 앱이 페이지에 접속하지 않아요 (링크 · 공유 문구의 이름만 저장) */
/* 약관 · robots로 자동 접근을 막는 큰 쇼핑 앱 · 플랫폼: 앱이 접속하지 않고 링크 · 공유 문구 · 캡처만 써요 */
const NOFETCH=/(^|\.)(kakao\.com|musinsa\.com|29cm\.co\.kr|msscdn\.net|kream\.co\.kr|fruitsfamily\.com|ssfshop\.com|shein\.com|shein\.co\.kr|naver\.com|naver\.me|daangn\.com|pinterest\.com|pinterest\.co\.kr|pin\.it|cosmos\.so|nike\.com|adidas\.co\.kr|adidas\.com|zara\.com|uniqlo\.com|goodwearmall\.com|theshopyohjiyamamoto\.com|theshopyohjiyamamoto\.jp|croket\.co\.kr|a-bly\.com|zigzag\.kr|queenit\.kr|4910\.kr|wconcept\.co\.kr|brandi\.co\.kr|posty\.kr|sivillage\.com|thehandsome\.com|lfmall\.co\.kr|kolonmall\.com|hm\.com|cos\.com|mango\.com|spao\.com|oliveyoung\.co\.kr|hwahae\.co\.kr|kurly\.com|chicor\.com|amoremall\.com|innisfree\.com|daisomall\.co\.kr)$/i;
const NOFETCH_NAME={"kakao.com":"카카오쇼핑","musinsa.com":"무신사","29cm.co.kr":"29CM","kream.co.kr":"KREAM","fruitsfamily.com":"FruitsFamily","ssfshop.com":"SSF SHOP","shein.com":"SHEIN","shein.co.kr":"SHEIN","naver.com":"네이버","naver.me":"네이버","daangn.com":"당근","pinterest.com":"Pinterest","pinterest.co.kr":"Pinterest","pin.it":"Pinterest","cosmos.so":"Cosmos","nike.com":"Nike","adidas.co.kr":"adidas","adidas.com":"adidas","zara.com":"ZARA","uniqlo.com":"UNIQLO","goodwearmall.com":"탑텐","theshopyohjiyamamoto.com":"THE SHOP","theshopyohjiyamamoto.jp":"THE SHOP","croket.co.kr":"크로켓","a-bly.com":"에이블리","zigzag.kr":"지그재그","queenit.kr":"퀸잇","4910.kr":"4910","wconcept.co.kr":"W컨셉","brandi.co.kr":"브랜디","posty.kr":"포스티","sivillage.com":"SI빌리지","thehandsome.com":"더한섬닷컴","lfmall.co.kr":"LF몰","kolonmall.com":"코오롱몰","hm.com":"H&M","cos.com":"COS","mango.com":"MANGO","spao.com":"SPAO","oliveyoung.co.kr":"올리브영","hwahae.co.kr":"화해","kurly.com":"컬리","chicor.com":"시코르","amoremall.com":"아모레몰","innisfree.com":"이니스프리","daisomall.co.kr":"다이소몰"};
/* 브랜드 자체 앱 · 공식몰이면 브랜드를 바로 채워요 */
const NOFETCH_BRAND={"innisfree.com":"innisfree","hm.com":"H&M","cos.com":"COS","mango.com":"MANGO","spao.com":"SPAO","nike.com":"Nike","adidas.co.kr":"adidas","adidas.com":"adidas","zara.com":"ZARA","uniqlo.com":"UNIQLO","goodwearmall.com":"TOPTEN10"};
/* 플랫폼 안의 브랜드 스토어(카카오 스토어 · 스마트스토어 · 브랜드스토어)는 주소의 스토어 이름을 브랜드 힌트로 */
function storeSlugBrand(u){try{const x=new URL(u),h=x.hostname.replace(/^m\./,"");if(!/^(store\.kakao\.com|smartstore\.naver\.com|brand\.naver\.com)$/.test(h))return "";const seg=(x.pathname.split("/")[1]||"").trim();return /^[a-z0-9][a-z0-9_-]{1,40}$/i.test(seg)&&!/^(products?|search|category|main|home)$/i.test(seg)?seg:""}catch(e){return ""}}
function noFetchBrand(u){{const sb=storeSlugBrand(u);if(sb)return sb}try{const h=new URL(u).hostname;for(const k in NOFETCH_BRAND)if(h===k||h.endsWith("."+k))return NOFETCH_BRAND[k]}catch(e){}return ""}
function noFetch(u){try{return NOFETCH.test(new URL(u).hostname)}catch(e){return false}}window.archiveNoFetch=noFetch;
function noFetchShop(u){try{const h=new URL(u).hostname;for(const k in NOFETCH_NAME)if(h===k||h.endsWith("."+k))return NOFETCH_NAME[k]}catch(e){}return ""}
function nameFromShare(t){t=String(t||"");
  const clean=x=>x.replace(/^\s*\[[^\]]{1,15}\]\s*/,"").replace(/\s+/g," ").trim();
  const boiler=/^(무신사|musinsa|29cm|무신사 ?스토어)$|확인해 ?보세요|확인하세요|공유|추천|구경|앱에서|다운로드|자세히 보기|지금 바로/i;
  const ok=x=>x.length>=2&&x.length<=120&&!boiler.test(x)&&/[가-힣A-Za-z]/.test(x);
  const i=t.search(/https?:\/\//i);const pre=clean(i>0?t.slice(0,i):"");if(ok(pre))return pre;
  const parts=t.replace(/https?:\/\/\S+/gi,"\n").split(/\n+/).map(clean).filter(ok);
  return parts.sort((a,b)=>b.length-a.length)[0]||""}
/* 상품 읽기: robots.txt · 약관은 getText가 접속 직전에 확인해요 · 여기서는 금지로 아는 곳을 먼저 거르고, 사진이 어느 페이지 것인지 기억해 둬요 */
{const _rp2=readProduct;readProduct=async function(url){url=canon(url);const t=termsNow(originOf(url));if(noFetch(url)||t&&t.result==="ban"&&!t.old)throw ruleErr("이 쇼핑몰은 약관상 앱이 자동으로 읽을 수 없어요");
  const P=await _rp2(url);imgFrom([...(P.images||[]),...(P.detail||[])],url);return P};window.archiveReadProduct=readProduct}
window.__pickUrl=pickUrl;window.__resolveLink=resolveLink;

/* ---------- 20) 동기화 v3: 사진은 드라이브에 따로 (목록 파일은 가볍게) ---------- */
const PHOTO_PREFIX="p_";
function buildSync(){let prefs={};try{prefs=JSON.parse(prefsStr())}catch(e){}
  return JSON.stringify({app:"archive",v:3,at:new Date().toISOString(),items:ITEMS.map(packItem),dels:DELS,prefs,prefsUpd:prefsUpd(),brands:(typeof BR!=="undefined"?{brands:BR.brands,shops:BR.shops}:null)})}
/* 올리다 끊겨서 내용이 빈 사진 파일은 '없는 사진'으로 봐요 → 다음 동기화 때 그 자리에 다시 올려요 */
async function listPhotos(interactive){const out=new Map();out.empty=new Map();let tok="";
  for(let i=0;i<20;i++){const q=encodeURIComponent(`name contains '${PHOTO_PREFIX}'`);
    const r=await drive(`drive/v3/files?spaces=appDataFolder&q=${q}&fields=nextPageToken,files(id,name,size)&pageSize=1000${tok?"&pageToken="+encodeURIComponent(tok):""}`,{},interactive);const j=await r.json();
    (j.files||[]).forEach(f=>{const m=/^p_(.+)\.txt$/.exec(f.name||"");if(m)(f.size!=null&&!(+f.size>0)?out.empty:out).set(m[1],f.id)});if(!j.nextPageToken)break;tok=j.nextPageToken}
  return out}
async function putPhotoLocal(key,data){try{const t=tx("photos","readwrite");t.objectStore("photos").put(data,key);await new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=()=>no(t.error)});knownPhotos.add(key);photoKey.set(data,key)}catch(e){}}
function refsIn(it){const r=[];PF.forEach(f=>{if(typeof it[f]==="string")r.push([f,null,it[f]])});(it.photos||[]).forEach((u,i)=>{if(typeof u==="string")r.push(["photos",i,u])});return r}
/* 목록에 사진 번호(idb:키)로만 있는 사진을 채워 넣기: 폰에 있으면 폰에서, 없으면 드라이브에서 */
async function resolvePhotos(remote,interactive){let got=0,miss=0,fixed=0;const cache=new Map();
  for(const it of ITEMS)for(const [f,i,v] of refsIn(it)){if(!v.startsWith("idb:"))continue;const k=v.slice(4);
    let d=cache.get(k);if(d===undefined){d=await getOne("photos",k).catch(()=>null);
      if(!d&&remote&&remote.has(k)){try{const r=await drive(`drive/v3/files/${remote.get(k)}?alt=media`,{raw:true},interactive);d=await r.text();if(d&&d.startsWith("data:")){await putPhotoLocal(k,d);got++}else d=null}catch(e){d=null}}
      cache.set(k,d||null)}
    if(d){photoKey.set(d,k);if(i==null)it[f]=d;else it.photos[i]=d;fixed++}else miss++}
  return {got,miss,fixed}}
/* 드라이브의 안 쓰는 사진 파일 정리 (배경을 다시 만들거나 사진을 바꾸면 예전 파일이 남아요)
   폰에서만 · 하루 한 번 · 만든 지 3일 넘었고 어떤 기록도 안 쓰는 파일만 · 한 번에 최대 60개 */
function usedPhotoKeys(){const used=new Set();for(const it of ITEMS)for(const [,,v] of refsIn(it)){if(v.startsWith("idb:"))used.add(v.slice(4));else if(v.startsWith("data:"))used.add(photoKey.get(v)||hashStr(v))}return used}
let syncOkRun=false; /* 이번 실행에서 동기화가 한 번이라도 끝까지 성공했나 */
async function cleanupDrivePhotos(){if(!NATIVE||!G.on||!syncOkRun)return 0;let last=0;try{last=+localStorage.getItem("archive-photo-gc")||0}catch(e){}if(Date.now()-last<864e5)return 0;
  try{localStorage.setItem("archive-photo-gc",String(Date.now()))}catch(e){}
  const used=usedPhotoKeys();if(!used.size)return 0;let del=0,tok="";const old=Date.now()-3*864e5;
  for(let pg=0;pg<20&&del<60;pg++){const q=encodeURIComponent(`name contains '${PHOTO_PREFIX}'`);
    const r=await drive(`drive/v3/files?spaces=appDataFolder&q=${q}&fields=nextPageToken,files(id,name,createdTime)&pageSize=1000${tok?"&pageToken="+encodeURIComponent(tok):""}`,{},false);const j=await r.json();
    for(const f of (j.files||[])){const m=/^p_(.+)\.txt$/.exec(f.name||"");if(!m||used.has(m[1]))continue;if(!(Date.parse(f.createdTime||"")<old))continue;
      try{await drive(`drive/v3/files/${f.id}`,{method:"DELETE"},false);del++}catch(e){}if(del>=60)break}
    if(!j.nextPageToken)break;tok=j.nextPageToken}
  if(del)devLog({k:"ok",host:"동기화",msg:`안 쓰는 사진 파일 ${del}개 정리`});return del}
async function uploadPhotos(remote,interactive){let up=0;const seen=new Set();
  for(const it of ITEMS)for(const [,,v0] of refsIn(it)){let v=v0;
    if(v.startsWith("idb:")){const k0=v.slice(4);if(remote.has(k0)||seen.has(k0))continue;const d=await getOne("photos",k0).catch(()=>null);if(!d||!d.startsWith("data:"))continue;v=d;photoKey.set(d,k0)}
    if(!v.startsWith("data:"))continue;let k=photoKey.get(v);if(!k){k=hashStr(v);photoKey.set(v,k)}
    if(seen.has(k)||remote.has(k))continue;seen.add(k);
    let fid=remote.empty&&remote.empty.get(k);
    if(!fid){const r=await drive("drive/v3/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},data:{name:PHOTO_PREFIX+k+".txt",parents:["appDataFolder"],mimeType:"text/plain"}},interactive);const f=await r.json();fid=f&&f.id}
    if(!fid)continue;await drive(`upload/drive/v3/files/${fid}?uploadType=media`,{method:"PATCH",headers:{"Content-Type":"text/plain"},data:v},interactive);remote.set(k,fid);up++}
  return up}
syncNow=async function(interactive){if(syncing)return syncing;syncing=(async()=>{
  /* 저장된 기록을 다 읽은 뒤에만 맞춰요 */
  if(!loaded)await Promise.race([loadedP,new Promise(r=>setTimeout(r,30000))]);if(!loaded)throw new Error("기록을 아직 다 읽지 못했어요 · 앱을 껐다 켜 주세요");
  let f=await findBackup(interactive);let res={added:0,changed:0,removed:0,prefs:false};let remote=null;
  if(f&&f.modifiedTime!==G.syncMod){const R=await readList(f,interactive);
    if(R){res=mergeRemote(R);
      if(ITEMS.some(it=>refsIn(it).some(([,,v])=>v.startsWith("idb:")))){remote=await listPhotos(interactive);const pr=await resolvePhotos(remote,interactive);if(pr.got)devLog({k:"ok",host:"동기화",msg:`사진 ${pr.got}장 받음${pr.miss?" · 못 받은 사진 "+pr.miss:""}`});if(pr.fixed)res.photos=pr.fixed}
      /* 사진만 새로 받아도 화면을 다시 그려요 (예전엔 옷 기록이 바뀔 때만 → 사진 칸이 빈 채로 남았어요) */
      if(res.added||res.changed||res.removed||res.photos){if(typeof renderPins==="function")renderPins();if(typeof updateCounts==="function")updateCounts();if(typeof buildTree==="function")buildTree()}}
    else res.push=true} /* 드라이브 목록이 비어 있으면 내 기록을 꼭 올려요 */
  if(ITEMS.some(it=>refsIn(it).some(([,,v])=>v.startsWith("idb:")))){if(!remote)remote=await listPhotos(interactive);const pr=await resolvePhotos(remote,interactive);
    if(pr.fixed&&typeof renderPins==="function")renderPins();if(pr.miss)devLog({k:"warn",host:"동기화",msg:`사진 ${pr.miss}장을 드라이브에서 못 찾음 (${NATIVE?"폰":window.ARCHIVE_WEB?"PC 홈페이지":"PC"} · 드라이브 사진 ${remote.size}장)`})}
  inBk=true;try{await persistAll()}finally{inBk=false}
  if(!remote)remote=await listPhotos(interactive);
  const up=await uploadPhotos(remote,interactive);
  /* 받은 뒤 그새 다른 기기가 올렸으면 한 번 더 받아 합친 뒤 올려요 (두 기기가 동시에 동기화해도 서로 덮어쓰지 않게) */
  if(f){const f2=await findBackup(interactive);if(f2&&f2.modifiedTime!==f.modifiedTime){const R2=await readList(f2,interactive);
    if(R2){const m2=mergeRemote(R2);res.added+=m2.added;res.changed+=m2.changed;res.removed+=m2.removed;res.push=m2.push;if((m2.added||m2.changed||m2.removed)&&typeof renderPins==="function")renderPins()}else res.push=true;f=f2}}
  /* 바뀐 게 있을 때만 올려요 (만든 시각은 빼고, 나머지 글자는 하나도 빠짐없이 비교) */
  const json=buildSync();const h=hashStr(json.replace(/"at":"[^"]*",/,""),true);
  if(h!==G.lastHash||!f||up||res.push){
    if(!f){const r=await drive("drive/v3/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},data:{name:BKNAME,parents:["appDataFolder"],mimeType:"application/json"}},interactive);f=await r.json();if(!f||!f.id)throw new Error("드라이브에 파일을 만들지 못했어요")}
    const u=await drive(`upload/drive/v3/files/${f.id}?uploadType=media&fields=id,size,modifiedTime`,{method:"PATCH",headers:{"Content-Type":"application/json"},data:json},interactive);
    let uj={};try{uj=await u.json()}catch(e){}G.syncMod=uj.modifiedTime||"";G.lastHash=h}
  else G.syncMod=f.modifiedTime;
  G.last=stamp();G.need=false;G.err="";saveG();
  /* 이번 실행에서 다른 기기 기록을 다 받은 뒤에만 드라이브의 안 쓰는 사진을 정리해요 */
  if(!syncOkRun){syncOkRun=true;setTimeout(()=>{cleanupDrivePhotos().catch(()=>{})},5000)}
  devLog({k:"ok",host:"동기화",msg:`옷 ${ITEMS.length}개 · 목록 ${Math.round(json.length/1024)}KB · 사진 올림 ${up} · 받음 +${res.added} ~${res.changed} -${res.removed}`});
  if(res.added||res.changed||res.removed)toast(`다른 폰 기록을 합쳤어요 · ${[res.added&&`새 옷 ${res.added}`,res.changed&&`바뀐 옷 ${res.changed}`,res.removed&&`지운 옷 ${res.removed}`].filter(Boolean).join(" · ")}`);
  if(res.prefs)toast("다른 폰에서 바꾼 설정은 앱을 다시 열면 적용돼요");
  /* PC에서 링크로 담은 옷이 방금 들어왔으면 기다리지 않고 바로 채워요 */
  if(NATIVE&&(res.added||res.changed)&&ITEMS.some(x=>x.fillPending))setTimeout(()=>fillPendingItems(),400);
  if(NATIVE&&(res.added||res.changed)&&ITEMS.some(x=>x.findOff))setTimeout(()=>fillFindOfficial().catch(()=>{}),900);
  if(typeof renderAcct==="function"&&$("acctCard"))renderAcct();return "ok"})();
  try{return await syncing}finally{syncing=null}};
uploadBackup=syncNow;window.archiveSync=syncNow;
/* 드라이브에서 불러오기도 사진 따로 받기 */
restoreFromDrive=async function(f){const r=await drive(`drive/v3/files/${f.id}?alt=media`,{},true);const R=await r.json();if(R.app!=="archive"||!Array.isArray(R.items))throw new Error("백업 파일이 아니에요");
  mergeRemote(R);if(ITEMS.some(it=>refsIn(it).some(([,,v])=>v.startsWith("idb:")))){const rm=await listPhotos(true);await resolvePhotos(rm,true)}
  G.syncMod="";saveG();if(typeof renderPins==="function")renderPins();await persistAll();return {items:ITEMS}};

/* ---------- 21) 재입고 · 가격 알림 백그라운드 (앱이 꺼져 있어도 6시간마다) ---------- */
/* 폰이 혼자 확인할 때도 규칙을 지키게: 약관을 확인한(금지 아님) 쇼핑몰만 넘겨요 · robots.txt와 쉬는 시간은 폰 쪽(ShopRules)이 그때그때 다시 확인해요 */
const wantsAlert=x=>x.kind==="wish"&&x.alert&&(x.alert.restock||x.alert.price);
function watchList(){const st=shopStore();return ITEMS.filter(wantsAlert).map(it=>{
    const my=(typeof myCols==="function"?myCols(it).names[0]:"")||"";
    const sellers=(it.sellers||[]).filter(s=>{if(!/^https?:/.test(s.url||"")||noFetch(s.url)||SHORT.test(hostOf(s.url)))return false;const o=originOf(s.url);const t=termsNow(o,st);if(!t||t.result==="ban")return false;const rb=(st.robots||{})[o];if(rb){try{const u=new URL(s.url);if(!robotsOk(rb,u.pathname+u.search))return false}catch(e){}}return true})
      .map(s=>({url:s.url,shop:s.shop||"",price:s.price||"",stock:s.stock||null,target:window.archiveFx.inCur(+(it.alert.target||0),curOf(s.price))}));
    return {id:it.id,title:(it.brand?it.brand+" ":"")+it.name+(it.optColor?" ("+it.optColor+")":""),color:it.optColor||"",my,restock:!!it.alert.restock&&!(it.sellers||[]).every(s=>s.mto),price:!!it.alert.price,target:+(it.alert.target||0),sellers}}).filter(w=>w.sellers.length)}
/* 아직 약관을 확인하지 않은 쇼핑몰은 먼저 확인해요 (쇼핑몰마다 한 번) */
let prepping=false;
async function prepWatch(){if(!Http||prepping)return;const st=shopStore(),todo=new Set();
  for(const it of ITEMS)if(wantsAlert(it))for(const s of (it.sellers||[]))if(/^https?:/.test(s.url||"")&&!noFetch(s.url)&&!SHORT.test(hostOf(s.url))){const o=originOf(s.url);if(o&&!termsFresh(termsNow(o,st)))todo.add(o)}
  if(!todo.size)return;prepping=true;try{for(const o of todo){try{await termsOf(o)}catch(e){}}}finally{prepping=false}}
let lastWatch="";
async function pushWatch(){if(!NTP||!NTP.setWatch||window.archiveDesktop)return;await prepWatch();try{const j=JSON.stringify(watchList());if(j===lastWatch)return;lastWatch=j;const fr=(typeof alertCfg!=="undefined"&&+alertCfg.freq)||3;await NTP.setWatch({json:j,hours:Math.round(24/fr)})}catch(e){devLog({k:"err",msg:"알림 목록 넘기기: "+(e.message||e)})}}
async function pullWatch(){if(!NTP||!NTP.pullAlerts)return;let r;try{r=await NTP.pullAlerts()}catch(e){return}
  let ups=[];try{ups=JSON.parse(r.updates||"[]")}catch(e){}let changed=false;
  for(const u of ups){const it=ITEMS.find(x=>x.id===u.id);if(!it)continue;const s=(it.sellers||[]).find(x=>x.url===u.url);if(!s)continue;
    if(u.stock){const sw=sizelessWhole(u.stock);if(sw){delete s.stock;delete s.stockBy;s.whole=sw;s.warn=sw==="out"?"품절로 표시돼요":""}else s.stock=u.stock;changed=true}if(u.price){s.price=u.price;changed=true}s.checked=stamp();s.ckAt=Date.now()}
  if(changed){persistAll();if(typeof renderPins==="function")renderPins()}
  if(r.open){const it=ITEMS.find(x=>x.id===r.open);if(it)setTimeout(()=>openDetail(it.id),300)}
  if(r.openUpdate)setTimeout(async()=>{window.__lastUpdCheck=Date.now();const ok=await checkUpdate(false);if(!ok)toast(`최신 버전이에요 · v${window.ARCHIVE_VERSION}`)},300);
  if(r.share)setTimeout(()=>fromShare(r.share,r.shareSub||""),350);
  if(r.shareImg)setTimeout(async()=>{if(!r.share&&await chartFromSharedShot(r.shareImg))return;fromShot(r.shareImg)},r.share?1500:350);
  if(r.lastAt){try{localStorage.setItem("archive-bgalert",JSON.stringify({at:r.lastAt,msg:r.lastMsg||""}))}catch(e){}}}
{const _pa4=persistAll;persistAll=async function(){const r=await _pa4.apply(this,arguments);pushWatch();return r}}
if(NATIVE){const go=()=>{if(!window.__archLoaded){setTimeout(go,500);return}pullWatch().then(pushWatch)};setTimeout(go,800);
  if(AppP)AppP.addListener("resume",()=>setTimeout(()=>pullWatch(),300))}
document.addEventListener("click",e=>{if(e.target.closest("#alFreq button"))setTimeout(()=>{lastWatch="";pushWatch()},100)});
/* 다른 앱에서 '공유 → 아카이브': 위시로 기록 화면을 열고 공유받은 제목 · 링크로 채워요 (공식몰이 있으면 거기서 가져와요) */
async function fromShare(text,sub){text=String(text||"");sub=String(sub||"").trim();
  const raw=sub&&!text.includes(sub)&&/https?:\/\//i.test(text)&&!nameFromShare(text)?sub+" "+text:text;
  {const pk=window.__pickFor;if(pk&&Date.now()-pk.at<15*60*1000&&!rec.classList.contains("on")){window.__pickFor=null;const it=ITEMS.find(x=>x.id===pk.id);
    if(it&&typeof dtId!=="undefined"&&dtId===it.id&&$("dtEdit")){$("dtEdit").click();await new Promise(r=>setTimeout(r,250))}}}
  if(!rec.classList.contains("on")){openRec();setKind("wish")}
  const u=pickUrl(raw);
  try{localStorage.setItem("archive-lastshare",JSON.stringify({text,sub,at:Date.now()}))}catch(e){}
  devLog({k:"share",msg:(sub?"제목: "+sub+" / ":"")+text.slice(0,300)});
  if(!okUrl(u)){const nm=raw.replace(/\s+/g," ").trim().slice(0,120);if(nm)$("fName").value=nm;$("fetchStatus").textContent="공유받은 글에 링크가 없어서 이름만 넣었어요";return}
  $("fLink").value=raw;await realFetch();
  if(!nameFromShare(raw)){const st=$("fetchStatus");const p=document.createElement("small");p.className="sharegot";
    p.textContent="공유로 받은 글: "+(sub?sub+" · ":"")+text.replace(/\s+/g," ").slice(0,160);st.appendChild(p)}}
window.archiveShare=fromShare;

/* 캡처 공유: 폰 안에서 글자를 읽어 브랜드 · 이름 · 가격을 채우고 공식몰에서 찾아요 (쇼핑몰 서버에는 접속하지 않아요) */
function shotLines(words,H){const W=(words||[]).map(w=>({t:String(w.t||"").trim(),x:+w.x,y:+w.y,w:+w.w,h:+w.h})).filter(w=>w.t);
  W.forEach(w=>w.cy=w.y+w.h/2);W.sort((a,b)=>a.cy-b.cy);const L=[];
  for(const w of W){const l=L[L.length-1];if(l&&Math.abs(w.cy-l.cy)<Math.min(w.h,l.ws[0].h)*0.55){l.ws.push(w);l.cy=(l.cy*(l.ws.length-1)+w.cy)/l.ws.length}else L.push({cy:w.cy,ws:[w]})}
  return L.map(l=>{l.ws.sort((a,b)=>a.x-b.x);const hs=l.ws.map(w=>w.h).sort((a,b)=>a-b);
    return {t:l.ws.map(w=>w.t).join(" ").replace(/\s+/g," ").trim(),y:Math.min(...l.ws.map(w=>w.y)),b:Math.max(...l.ws.map(w=>w.y+w.h)),h:hs[Math.floor(hs.length/2)],x:l.ws[0].x}}).filter(l=>l.y>H*0.035)}
const SHOT_NOISE=/원|%|후기|쿠폰|적립|구매|장바구니|주차|D-\d|종료|할인|LV\.|스페셜|배송|무료|리뷰|좋아요|^\s*AI\b|\d+\s*\/\s*\d+|^[\d\s.,:]+$|\d(?:\.\d)?\s*[만천]\s*$|[ⓘ①]/i;
function readShot(words,Wd,H){const L=shotLines(words,H);const out={brand:"",title:"",name:"",price:null,crop:null,lines:L.map(l=>l.t)};
  const pr=L.map(l=>{const m=l.t.replace(/\s/g,"").match(/(\d{1,3}(?:,\d{3})+)원/);return m?{l,v:+m[1].replace(/,/g,"")}:null}).filter(Boolean);
  if(pr.length){pr.sort((a,b)=>b.l.h-a.l.h||a.l.y-b.l.y);out.price=pr[0].v}
  const crumb=L.find(l=>/[>›〉]/.test(l.t)&&/\(([^()]{1,20})\)\s*$/.test(l.t));
  const cand=L.filter(l=>!SHOT_NOISE.test(l.t)&&!/[>›〉]/.test(l.t)&&/[가-힣A-Za-z]{2}/.test(l.t)&&l.t.length>=3&&l.y>H*0.12);
  const sc=l=>l.h*(/\[|\]/.test(l.t)?1.25:1)*(/[A-Z]{3}/.test(l.t)?1.1:1);
  const title=cand.slice().sort((a,b)=>sc(b)-sc(a))[0];
  if(title){out.title=title.t;out.name=title.t.replace(/^\s*\[[^\]]{1,30}\]\s*/,"").trim()||title.t}
  let bl=null;
  if(typeof BR!=="undefined"){for(const l of L){const k=brKey(l.t.replace(/[ⓘ①ⓒ©]|\(i\)/g,""));const r=BR.brands.find(r=>[r.name,...(r.aka||[])].some(n=>n&&brKey(n)===k));if(r){out.brand=r.name;bl=l;break}}}
  if(!out.brand&&crumb)out.brand=crumb.t.match(/\(([^()]{1,20})\)\s*$/)[1].trim();
  if(!out.brand&&out.title){const m=out.title.match(/^\s*\[([^\]]{1,30})\]/);if(m){const parts=m[1].split(/\s*[x×X]\s*/);out.brand=parts[parts.length-1].trim()}}
  if(out.brand&&!bl)bl=L.find(l=>l!==title&&brKey(l.t.replace(/[ⓘ①]|\(i\)/g,"")).startsWith(brKey(out.brand))&&l.t.length<=out.brand.length+12&&(!title||l.y<title.y));
  const titleWords=new Set((out.title||"").toLowerCase().split(/[^a-z0-9_]+/));
  const ens=[];const pushEn=x=>{x=String(x||"").trim();if(x&&/[A-Za-z]{3}/.test(x)&&!ens.some(e=>brKey(e)===brKey(x)))ens.push(x)};
  for(const l of L){const m=l.t.match(/\(([A-Za-z][A-Za-z0-9 ._&'\-]{2,24})\)/);if(m&&bl&&Math.abs(l.y-bl.y)<H*0.03)pushEn(m[1])}
  const ascii=(words||[]).filter(w=>/^[A-Za-z][A-Za-z0-9._\-]{2,24}$/.test(String(w.t||"").trim())).map(w=>({t:String(w.t).trim(),y:+w.y,h:+w.h}))
    .filter(w=>!titleWords.has(w.t.toLowerCase())&&!/^(ai|new|best|sale|black|white|lv|kr|us|eu|jp)$/i.test(w.t));
  ascii.sort((a,b)=>(bl?Math.abs(a.y-bl.y)-Math.abs(b.y-bl.y):0));
  for(const w of ascii.slice(0,4))pushEn(w.t);
  /* 숫자가 붙은 브랜드: 로고의 'ABC 2.0.2'와 한글 '가나202' → abc202 */
  {const dig=(String(out.brand||"").match(/(\d{2,4})\s*$/)||[])[1];const near=bl?L.filter(l=>Math.abs(l.y-bl.y)<H*0.04):L;
    const joined=near.concat(L).map(l=>l.t).filter(t=>/^[A-Za-z][A-Za-z0-9 ._\-]{1,24}\d[\d .]*$/.test(t)).map(t=>t.replace(/[^A-Za-z0-9]/g,"")).filter(t=>t.length>=4);
    const lead=[...new Set(joined)];if(dig)ens.forEach(e=>{const a=e.replace(/[^A-Za-z]/g,"");if(a.length>=3&&!a.endsWith(dig))lead.push(a+dig)});
    for(const c of lead.reverse()){if(!ens.some(e=>brKey(e)===brKey(c)))ens.unshift(c)}}
  out.ens=ens;
  const bottom=(bl||title)?((bl&&title?Math.min(bl.y,title.y):(bl||title).y)-H*0.012):0;
  const nav=L.filter(l=>l.y<H*0.12);const top=nav.length?Math.max(...nav.map(l=>l.b))+H*0.015:H*0.08;
  if(bottom-top>H*0.2)out.crop={x:0,y:Math.round(top),w:Wd,h:Math.round(bottom-top)};
  return out}
function cropData(url,c){return new Promise(ok=>{const im=new Image();im.onload=()=>{try{const cv=document.createElement("canvas");const k=Math.min(1,1600/c.w);cv.width=Math.round(c.w*k);cv.height=Math.round(c.h*k);
  cv.getContext("2d").drawImage(im,c.x,c.y,c.w,c.h,0,0,cv.width,cv.height);ok(cv.toDataURL("image/jpeg",0.9))}catch(e){ok(url)}};im.onerror=()=>ok(url);im.src=url})}
/* 캡처한 쇼핑 앱 알아보기 + 그 앱 검색 링크 */
const gSite=(site,q)=>"https://www.google.com/search?q="+encodeURIComponent("site:"+site+" "+q);
const SRC_APPS=[
  {id:"musinsa",name:"무신사",re:/무신사|musinsa|무진장|나의 ?할인가/i,url:q=>"https://www.musinsa.com/search/goods?keyword="+encodeURIComponent(q)},
  {id:"29cm",name:"29CM",re:/29cm/i,url:q=>"https://www.29cm.co.kr/search?keyword="+encodeURIComponent(q)},
  {id:"kream",name:"KREAM",re:/kream|즉시 ?구매가|즉시 ?판매가|최근 ?거래가/i,url:q=>"https://kream.co.kr/search?keyword="+encodeURIComponent(q)},
  {id:"fruits",name:"FruitsFamily",re:/fruits ?family|후르츠/i,url:q=>gSite("fruitsfamily.com",q)},
  {id:"ssf",name:"SSF SHOP",re:/ssf ?shop|\bSSF\b|삼성물산/i,url:q=>gSite("ssfshop.com",q)},
  {id:"shein",name:"SHEIN",re:/shein|쉬인/i,url:q=>gSite("shein.com",q)},
  {id:"adidas",name:"adidas",brand:"adidas",re:/adidas|아디다스/i,url:q=>gSite("adidas.co.kr",q)},
  {id:"nike",name:"Nike",brand:"Nike",re:/\bnike\b|나이키/i,url:q=>"https://www.nike.com/kr/w?q="+encodeURIComponent(q)},
  {id:"naver",name:"N+스토어",re:/플러스 ?스토어|N\+ ?스토어|스마트 ?스토어|네이버 ?페이|네이버/i,url:q=>"https://search.shopping.naver.com/search/all?query="+encodeURIComponent(q)},
  {id:"theshop",name:"THE SHOP",re:/the ?shop|yohji|요지 ?야마모토/i,url:q=>gSite("theshopyohjiyamamoto.com",q)},
  {id:"topten",name:"탑텐",brand:"TOPTEN10",re:/탑텐|topten/i,url:q=>gSite("topten10.goodwearmall.com",q)},
  {id:"uniqlo",name:"UNIQLO",brand:"UNIQLO",re:/uniqlo|유니클로/i,url:q=>"https://www.uniqlo.com/kr/ko/search?q="+encodeURIComponent(q)},
  {id:"zara",name:"ZARA",brand:"ZARA",re:/\bzara\b|자라/i,url:q=>"https://www.zara.com/kr/ko/search?searchTerm="+encodeURIComponent(q)},
  {id:"croquet",name:"크로켓",re:/크로켓|croket/i,url:q=>gSite("croket.co.kr",q)},
  {id:"daangn",name:"당근",re:/당근|채팅하기|끌올|daangn/i,url:q=>gSite("daangn.com",q)},
  {id:"pinterest",name:"Pinterest",re:/pinterest|핀터레스트/i,url:q=>"https://www.pinterest.com/search/pins/?q="+encodeURIComponent(q)},
  {id:"ably",name:"에이블리",re:/에이블리|\bably\b/i,url:q=>gSite("a-bly.com",q)},
  {id:"zigzag",name:"지그재그",re:/지그재그|zigzag/i,url:q=>gSite("zigzag.kr",q)},
  {id:"queenit",name:"퀸잇",re:/퀸잇|queenit/i,url:q=>gSite("queenit.kr",q)},
  {id:"4910",name:"4910",re:/사구일공|\b4910\b(?![,.]?\d)/i,url:q=>gSite("4910.kr",q)},
  {id:"wconcept",name:"W컨셉",re:/W ?컨셉|w ?concept/i,url:q=>gSite("wconcept.co.kr",q)},
  {id:"brandi",name:"브랜디",re:/브랜디|brandi/i,url:q=>gSite("brandi.co.kr",q)},
  {id:"posty",name:"포스티",re:/포스티|posty/i,url:q=>gSite("posty.kr",q)},
  {id:"sivillage",name:"SI빌리지",re:/SI ?빌리지|S\.?I\.? ?VILLAGE/i,url:q=>gSite("sivillage.com",q)},
  {id:"handsome",name:"더한섬닷컴",re:/한섬|handsome/i,url:q=>gSite("thehandsome.com",q)},
  {id:"lfmall",name:"LF몰",re:/LF ?몰|lf ?mall/i,url:q=>gSite("lfmall.co.kr",q)},
  {id:"kolon",name:"코오롱몰",re:/코오롱|kolon/i,url:q=>gSite("kolonmall.com",q)},
  {id:"hm",name:"H&M",brand:"H&M",re:/H ?& ?M\b|에이치앤엠/i,url:q=>gSite("hm.com",q)},
  {id:"cos",name:"COS",brand:"COS",re:/\bCOS\b(?! ?\d)/,url:q=>gSite("cos.com",q)},
  {id:"mango",name:"MANGO",brand:"MANGO",re:/\bMANGO\b|망고/,url:q=>gSite("mango.com",q)},
  {id:"spao",name:"SPAO",brand:"SPAO",re:/스파오|\bSPAO\b/i,url:q=>gSite("spao.com",q)},
  {id:"oliveyoung",name:"올리브영",re:/올리브 ?영|olive ?young/i,url:q=>gSite("oliveyoung.co.kr",q)},
  {id:"hwahae",name:"화해",re:/화해|hwahae/i,url:q=>gSite("hwahae.co.kr",q)},
  {id:"kurly",name:"컬리",re:/뷰티 ?컬리|마켓 ?컬리|컬리|kurly/i,url:q=>gSite("kurly.com",q)},
  {id:"chicor",name:"시코르",re:/시코르|chicor/i,url:q=>gSite("chicor.com",q)},
  {id:"amore",name:"아모레몰",re:/아모레 ?몰|아모레퍼시픽|amore ?mall/i,url:q=>gSite("amoremall.com",q)},
  {id:"innisfree",name:"이니스프리",brand:"innisfree",re:/이니스프리|innisfree/i,url:q=>gSite("innisfree.com",q)},
  {id:"daiso",name:"다이소몰",re:/다이소|daiso/i,url:q=>gSite("daisomall.co.kr",q)},
  {id:"cosmos",name:"Cosmos",re:/cosmos\.so|\bcosmos\b/i,url:q=>gSite("cosmos.so",q)}];
/* ---------- 주문 내역 캡처 → 산 옷 기록 ----------
   주문일 · 주문번호 · 결제 금액 · 옵션(색 · 사이즈) · 상품 이름만 읽어요
   이름 · 주소 · 전화번호 · 이메일 줄은 아예 안 읽어요 (캡처 사진은 증거로 내 기록에만 보관) */
const ORDER_KEY=/주문\s*번호|주문\s*일(자|시)?|주문\s*상세|주문\s*내역|결제\s*(금액|수단|완료|정보)|구매\s*확정|배송\s*(완료|중|준비)|주문\s*완료|order\s*(no|number|date|details?)/ig;
/* 전화번호 모양은 앞에 다른 숫자가 없을 때만 (주문번호 202401011234… 속의 010을 전화번호로 착각하지 않게) */
const PII_LINE=/받는\s*(분|사람)|수령인|수취인|주문자|구매자|주소|우편\s*번호|연락처|휴대\s*폰|핸드폰|전화|(^|\D)010[-\s.]?\d{3,4}|\+82|(^|\D)\d{2,3}-\d{3,4}-\d{4}(?!\d)|배송지|배송\s*메모|요청\s*사항|이메일|@|공동\s*현관|카드\s*번호|\*{3,}|님$/;
function readOrder(lines){const L0=(lines||[]).map(x=>String(x||"").trim()).filter(Boolean);const all=L0.join("\n");
  const hits=new Set((all.match(ORDER_KEY)||[]).map(x=>x.replace(/\s/g,"").slice(0,4)));
  /* 구매(결제) 화면: 주문 글자는 없어도 '사이즈/옵션:' + '수량' + 가격이 같이 있으면 산 옷으로 봐요 */
  const buy=/수량\s*[:：]?\s*\d/.test(all)&&/(^|\n|\s)(size|사이즈|옵션|색상|컬러|color)\s*[:：]/i.test(all)&&/[₩￦]\s*\d|\d[\d,]*\s*원/.test(all);
  if(hits.size<2&&!buy)return null;
  const L=L0.filter(t=>!PII_LINE.test(t));const o={date:"",no:"",paid:null,option:"",size:"",color:"",title:""};
  const dm=t=>{const m=t.match(/(20\d\d)\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);return m?`${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`:""};
  {const dl=L.find(t=>/주문|결제|order/i.test(t)&&dm(t))||L.find(t=>dm(t));if(dl)o.date=dm(dl)}
  {const i=L.findIndex(t=>/주문\s*번호|order\s*(no|number)/i.test(t));if(i>=0){const m=(L[i].replace(/주문\s*번호|order\s*(no|number)\.?/ig," ")+" "+(L[i+1]||"")).match(/([A-Z0-9][A-Z0-9\-]{5,})/i);if(m)o.no=m[1]}}
  const amt=t=>{const x=t.replace(/\s/g,"");const m=x.match(/(\d{1,3}(?:,\d{3})+|\d{4,})원/)||x.match(/[₩￦](\d{1,3}(?:,\d{3})+|\d{4,})/);return m?+m[1].replace(/,/g,""):null};
  {const keys=[/최종\s*결제/,/총\s*결제/,/결제\s*금액/,/실\s*결제/,/결제\s*완료/,/상품\s*금액/,/판매\s*가/];
    for(const re of keys){const i=L.findIndex(t=>re.test(t));if(i>=0){const v=amt(L[i])??amt(L[i+1]||"");if(v){o.paid=v;break}}}
    if(o.paid==null){const vs=L.map(amt).filter(v=>v!=null);if(vs.length)o.paid=Math.max(...vs)}}
  {const oi=L.findIndex(t=>/^(옵션|선택\s*옵션|사이즈|size|색상|컬러|color)\s*[:：]?/i.test(t)||/[가-힣A-Za-z0-9]\s*\/\s*[A-Za-z0-9가-힣]/.test(t)&&t.length<40&&!amt(t)&&!dm(t));
    if(oi>=0){o.option=L[oi].replace(/^(선택\s*)?옵션\s*[:：]?\s*/,"").replace(/\s*수량\s*[:：]?.*$/,"").trim();
      const parts=o.option.split(/\s*[\/,|]\s*/).map(x=>x.replace(/^(사이즈|size|색상|컬러|color)\s*[:：]?\s*/i,"").trim()).filter(Boolean);
      const SZ=/^(XXS|XS|S|M|L|XL|XXL|XXXL|[2-4]XL|FREE|F|ONE\s*SIZE|OS|\d{2,3}(\.\d)?|[0-9]|\d{2}\s*(inch|인치)?)$/i;
      const sz=parts.find(x=>SZ.test(x));if(sz)o.size=sz.toUpperCase().replace(/\s+/g," ");const cl=parts.find(x=>x!==sz&&/[가-힣A-Za-z]/.test(x)&&!/수량|개$/.test(x));if(cl)o.color=cl;
      /* 상품 이름: 옵션 바로 위에서 가격 · 날짜 · 주문 글자가 아닌 줄 */
      for(let j=oi-1;j>=Math.max(0,oi-3);j--){const t0=L[j];const t=amt(t0)?t0.replace(/[₩￦]\s*[\d,]+|[\d,]+\s*원/g,"").trim():t0;ORDER_KEY.lastIndex=0;if(t.length>=3&&/[가-힣A-Za-z]{2}/.test(t)&&!amt(t)&&!dm(t)&&!ORDER_KEY.test(t)&&!/배송|교환|반품|리뷰|후기|문의|취소|장바구니|^(총|합계|상품\s*금액|결제)/.test(t)){o.title=t;break}ORDER_KEY.lastIndex=0}}}
  ORDER_KEY.lastIndex=0;return o}
window.archiveOrder={read:readOrder};
function detectSrc(text){return SRC_APPS.find(a=>a.re.test(text||""))||null}
let shotQ="",shotPrice=null,shotSrc=null;
function setShotSrc(app){const i=recSellers.findIndex(x=>x.fromShot);if(i>=0)recSellers.splice(i,1);shotSrc=app;
  if(app&&shotQ){recSellers.push({url:app.url(shotQ),shop:app.name+" (검색)",price:shotPrice?"₩"+Number(shotPrice).toLocaleString("ko-KR"):"",star:false,fromShot:true})}
  renderSellers();$("sellersBox").hidden=!recSellers.length}
function srcPicker(){const st=$("fetchStatus");if(!st||!shotQ)return;const old=$("shotSrcBox");if(old)old.remove();const d=document.createElement("div");d.id="shotSrcBox";d.className="srcbox";
  d.innerHTML=`<span>캡처한 앱</span><select id="shotSrc" aria-label="캡처한 앱"><option value="">고르지 않음</option>${SRC_APPS.map(a=>`<option value="${a.id}"${shotSrc&&shotSrc.id===a.id?" selected":""}>${escH(a.name)}</option>`).join("")}</select>`;st.appendChild(d)}
document.addEventListener("change",e=>{if(e.target.id!=="shotSrc")return;const app=SRC_APPS.find(a=>a.id===e.target.value)||null;setShotSrc(app);
  if(app&&app.brand&&!$("fBrand").value)$("fBrand").value=app.brand;toast(app?`${app.name} 검색 링크를 남겼어요`:"검색 링크를 뺐어요")});
/* 캡처가 사이즈표면: 지금 열린 옷(기록 화면 · 상세 화면)의 사이즈표를 채워요 */
const LB_SHOT=/(총장|기장|어깨|가슴|소매|화장|허리|엉덩이|힙|허벅지|밑위|밑단|발볼|발길이|굽|length|chest|shoulder|sleeve|waist|hip|thigh|rise|hem|inseam|着丈|肩幅|身幅|袖丈)/i;
/* 캡처 표 뒤에 붙은 설명 줄(숫자가 칸 수보다 적은 줄) 빼기 */
function shotRowsClean(c){if(!c||!c.cols||c.cols.length<2)return c;const num=t=>/^\d+(\.\d+)?$/.test(String(t||"").trim());
  const rows=c.rows.filter(r=>!num(r[0])&&String(r[0]||"").length<=16&&r.slice(1).filter(num).length>=c.cols.length);return rows.length?{...c,rows}:c}
/* 보관할 캡처: 세로로 긴 캡처도 글자가 보이게 줄여요 (small = 상품 사진으로 쓸 때는 긴 쪽 기준) · 못 줄이면 그대로 */
const dataBlob=d=>{const i=d.indexOf(","),s=atob(d.slice(i+1)),u=new Uint8Array(s.length);for(let k=0;k<s.length;k++)u[k]=s.charCodeAt(k);return new Blob([u],{type:(d.match(/^data:([^;,]+)/)||[])[1]||"image/jpeg"})};
async function keepShot(d,small){try{return await blobToDataURL(await shrink(dataBlob(d),2600,!small))}catch(e){return d}}
/* 세로로 아주 긴 캡처는 조각으로 나눠 읽고 하나로 합쳐요 (한 번에 읽으면 작은 글씨를 놓쳐요) */
async function ocrShot(d){const im=await new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>ok(null);i.src=d});const W=im?im.naturalWidth:0,H=im?im.naturalHeight:0;
  if(!im||H<=4000||H<=W*3)return OCR.read({data:d});const step=2400,over=240,words=[],text=[];
  for(let y=0;y<H;y+=step){const last=y+step+over>=H;const r=await OCR.read({data:await cropData(d,{x:0,y,w:W,h:Math.min(step+over,H-y)})});const k=r.w?W/r.w:1;text.push(r.text||"");
    for(const w of r.words||[]){const cy=(w.y+w.h/2)*k;if((y&&cy<over/2)||(!last&&cy>=step+over/2))continue;words.push({...w,x:w.x*k,y:w.y*k+y,w:w.w*k,h:w.h*k})}
    if(last)break}
  return {words,text:text.join("\n"),w:W,h:H}}
/* 캡처를 그 옷에 넣기: 캡처 사진은 사이즈표 사진으로 저장하고, 표를 읽었으면 표도 채워요 (상품 사진은 그대로) */
async function putShot(it,dataUrl,chart){const img=await keepShot(dataUrl);it=ITEMS.find(x=>x.id===it.id)||it;it.chartImg=img;it.upd=Date.now();
  if(chart){it.chart=normChart(chart,it.c);it.chartGen=false;it.chartSrc="shot";delete it.chartFail}
  dtSave(it,chart?`캡처에서 사이즈표를 읽었어요 · ${it.chart.cols.join(" · ")} · 사진도 저장했어요`:"캡처 사진을 이 옷에 저장했어요"+(OCR?" · 표로는 못 읽었어요(표 부분만 캡처하면 표도 채워요)":""))}
async function chartFromShot(dataUrl){const st=OCR?await ocrShot(dataUrl):null;if(!st)return null;
  const text=(st.text||"")+" "+(st.words||[]).map(w=>w.t).join(" ");const hit=text.match(new RegExp(LB_SHOT.source,"gi"))||[],labs=new Set(hit.map(x=>x.toLowerCase())).size;/* labs = 서로 다른 치수 이름 수 */
  if(hit.length<2)return {r:st,labs};let c=chartFromRows(wordsToRows(st.words));c=shotRowsClean(c);try{c=legendChart(c,ocrLines(st))}catch(e){}return {r:st,labs,chart:c&&c.rows.length&&c.cols.length?c:null}}
async function fromShot(dataUrl){
  if(OCR){const dtOpen=typeof dt!=="undefined"&&dt.classList.contains("on");const recOpen=rec.classList.contains("on");
    if(dtOpen||recOpen){let res=null;try{res=await chartFromShot(dataUrl)}catch(e){}
      if(res&&res.chart){
        if(recOpen){recChart=res.chart;recChartImg=await keepShot(dataUrl);renderChart();const ex=$("sztEx");if(ex)ex.hidden=true;toast(`캡처에서 사이즈표를 읽었어요 · ${res.chart.cols.join(" · ")} · 저장하면 사진도 같이 들어가요`);return}
        const it=ITEMS.find(x=>x.id===dtId);if(it){await putShot(it,dataUrl,res.chart);return}}
      /* 치수 이름이 2개 이상 보이면 사이즈표 캡처예요: 표로 못 읽어도 사진은 저장 (이미 넣어 둔 사진은 안 바꿔요) */
      if(res&&!res.chart&&res.labs>=2&&dtOpen){if(recOpen){recChartImg=await keepShot(dataUrl);renderChart();toast("사이즈표 사진을 넣었어요 · 표로는 못 읽었어요(표 부분만 캡처하면 표도 채워요)");return}
        const it=ITEMS.find(x=>x.id===dtId);if(it&&!it.chartImg)await putShot(it,dataUrl,null);else toast("표로는 못 읽었어요 · 이미 넣어 둔 사이즈표 사진은 그대로 뒀어요(바꾸려면 사진을 빼고 다시 공유해 주세요)",6000);return}}}
  if(!rec.classList.contains("on")){openRec();setKind("wish")}
  const st=$("fetchStatus");
  if(!OCR){if(!recCands.length&&!$("photo").classList.contains("has")){recCands=[dataUrl];recSel=[0];applyPick();renderPicker()}st.textContent="사진을 넣었어요 · 캡처 글자 읽기는 폰 앱 · PC 홈페이지에서 돼요";return}
  st.innerHTML='<span class="spin"></span>캡처에서 글자 읽는 중…';
  let r;try{r=await ocrShot(dataUrl)}catch(e){st.textContent="캡처의 글자를 읽지 못했어요 · 직접 적어 주세요";return}
  const im=await new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>ok(null);i.src=dataUrl});
  const S=readShot(r.words,r.w||(im&&im.naturalWidth)||1080,r.h||(im&&im.naturalHeight)||2400);
  /* 캡처 글자 안에 미리 넣어 둔 브랜드가 있으면 그걸 브랜드로 (한글만 적힌 캡처도 영문 · 공식몰을 알아요) */
  {const sb=seedBrandIn((S.lines||[]).join(" "));if(sb&&(!S.brand||(!officialFromBR({ko:S.brand})&&!seedFind({ko:S.brand}))||brKey(S.brand)===brKey(sb.ko)||brKey(S.brand)===brKey(sb.en))){S.brand=sb.ko||sb.en;S.ens=[sb.en,...(S.ens||[])].filter(Boolean)}}
  const SRC=detectSrc((S.lines||[]).join(" ")+" "+(r.text||""));if(!S.brand&&SRC&&SRC.brand)S.brand=SRC.brand;
  devLog({k:"share",msg:"캡처: "+JSON.stringify({brand:S.brand,title:S.title,price:S.price})});
  const O=readOrder(S.lines);
  if(O){/* 주문 내역 캡처: 산 옷(아카이브)으로 · 주문일 · 결제 금액 · 사이즈 · 주문번호 · 캡처는 증거로 보관 */
    setKind("arc");const og=[];
    if(O.title&&nameBlank()){$("fName").value=O.title;$("fName").classList.add("flash");og.push("이름")}
    if(S.brand&&!$("fBrand").value){$("fBrand").value=S.brand;og.push("브랜드")}
    if(O.date){$("fDate").value=O.date;og.push("주문일")}
    if(O.paid){$("fPrice").value=O.paid.toLocaleString("ko-KR");setCur("₩");setRecBasis("paid");og.push("결제 금액")}
    if(O.size&&!$("fSize").value.trim()){$("fSize").value=O.size;og.push("사이즈")}
    if(SRC&&!$("fShop").value.trim())$("fShop").value=SRC.name;
    {const add=[O.no?"주문번호 "+O.no:"",O.option?"옵션 "+O.option:"",SRC?SRC.name+"에서 주문":""].filter(Boolean).join(" · ");if(add&&!$("fMemo").value.includes(O.no||add))$("fMemo").value=($("fMemo").value?$("fMemo").value+"\n":"")+add}
    window.__receipt=await keepShot(dataUrl);
    st.textContent=(og.length?"주문 내역에서 "+og.join(" · ")+" 읽었어요":"주문 내역 캡처예요 · 이름을 직접 적어 주세요")+" · 산 옷으로 저장하고 주문 캡처는 증거로 같이 보관해요";
    const q=(O.title||S.title||"").trim();if(q&&(S.brand||$("fBrand").value)&&window.ARCHIVE_WEB){window.__findOff={ko:S.brand||$("fBrand").value,en:(S.ens||[])[0]||"",ens:S.ens||[],name:q};st.textContent+=" · 공식몰 사진 · 사이즈표는 폰 아카이브를 열면 채워져요";return}
    if(q&&(S.brand||$("fBrand").value)){try{await toOfficial(q,null,{ko:S.brand||$("fBrand").value,en:(S.ens||[])[0]||"",ens:S.ens||[],name:q})}catch(e){}
      const after=$("fetchStatus").textContent;if(/^공식몰\(/.test(after))st.textContent="주문 내역에서 "+og.join(" · ")+" 읽었어요 · "+after+" · 주문 캡처도 같이 보관해요"}
    return}
  const got=[];
  if(S.brand&&!$("fBrand").value){$("fBrand").value=S.brand;got.push("브랜드")}
  if(S.title&&nameBlank()){$("fName").value=S.title;$("fName").classList.add("flash");got.push("이름")}
  if(S.price&&!$("fPrice").value){$("fPrice").value=S.price.toLocaleString("ko-KR");setCur("₩");got.push("가격")}
  const shot=S.crop?await cropData(dataUrl,S.crop):await keepShot(dataUrl,true);
  const head=got.length?"캡처에서 "+got.join(" · ")+" 읽었어요":"캡처에서 상품 이름을 못 찾았어요 · 직접 적어 주세요";
  if(S.brand&&S.name){const kno=(typeof BR!=="undefined")?BR.brands.find(x=>[x.name,...(x.aka||[])].some(n=>n&&brKey(n)===brKey(S.brand))):null;
    const en=/^[A-Za-z0-9 .&'’\-_]+$/.test(S.brand)?S.brand:(kno?[kno.name,...(kno.aka||[])].find(n=>/^[A-Za-z0-9 .&'’\-_]+$/.test(n||""))||"":"");
    if(window.ARCHIVE_WEB)window.__findOff={ko:S.brand,en:en||(S.ens||[])[0]||"",ens:S.ens||[],name:S.name};
    else try{await toOfficial(S.title,null,{ko:S.brand,en:en||(S.ens||[])[0]||"",ens:S.ens||[],name:S.name})}catch(e){}}
  /* 캡처한 앱에서 다시 찾을 수 있게 그 앱의 검색 링크를 판매처에 남겨요 (링크만 만들고 앱이 접속하지는 않아요) */
  shotQ=[S.brand,S.name].filter(Boolean).join(" ").trim();shotPrice=S.price;setShotSrc(SRC);
  window.__shotImg=shot;if(!recCands.length&&!$("photo").classList.contains("has")){recCands=[shot];recSel=[0];applyPick();renderPicker();window.__shotPhoto=recPhotoUrl}
  const after=st.textContent;const okOff=/^공식몰\(/.test(after);
  if(window.ARCHIVE_WEB&&window.__findOff){st.textContent=head+" · 캡처 사진을 넣었어요 · 공식몰 사진 · 사이즈표 · 재고는 폰 아카이브를 열면 채워져요";srcPicker();return}
  st.textContent=head+(okOff?" · "+after:S.brand&&S.name?" · 공식몰에서는 못 가져와서 캡처 사진을 넣었어요"+(after&&!/찾는 중|확인 중/.test(after)?" ("+after.replace(/^(무신사는 )?링크와 이름만 넣었어요 · /,"").replace(/ · 사진은 캡처해서 추가해 주세요/,"").replace(/ · 링크와 이름만 저장했어요/,"")+")":""):" · 캡처 사진을 넣었어요");
  srcPicker();
  if(!okOff&&shot&&NTP&&NTP.lens){const b=document.createElement("button");b.type="button";b.className="altgo";b.id="lensShotBtn";b.style.marginTop="8px";b.textContent="🔍 Google 렌즈로 공식몰 찾기";
    const tip=document.createElement("small");tip.className="sharegot";tip.textContent="렌즈 결과에서 공식몰을 누르고 공유 → 아카이브를 하면 이 기록에 공식몰 사진 · 재고 · 사이즈표가 채워져요";st.appendChild(b);st.appendChild(tip)}}
window.archiveShot={read:readShot,from:fromShot,ocr:ocrShot,keep:keepShot,ens:(w,W,H)=>readShot(w,W,H).ens,detect:t=>{const a=detectSrc(t);return a?a.id:null},apps:()=>SRC_APPS.map(a=>[a.id,a.name])};
/* ---------- 27) 사이즈표 자동 채우기: 상세 이미지 글자 읽기 · 신발은 옵션 사이즈로 나라별 표 ---------- */
const SHOE_RE=/부츠|부트|boots?\b|shoes?\b|sneakers?|스니커|로퍼|loafer|구두|더비|derby|옥스퍼드|oxford|샌들|sandal|슬리퍼|뮬|워커|engineer|엔지니어|chukka|처커|モンキー|ブーツ|シューズ|vaudeville/i;
/* 신발 사이즈 옵션(mm · cm · US) → 나라별 표. pairs: 쇼핑몰이 적어 둔 'US 8 : 260' 같은 브랜드 기준 */
function shoeChart(keys,isShoe,pairs){const R=typeof SIZE!=="undefined"?SIZE.shoes.rows:null;if(!R)return null;
  const P=pairs||{};const usLabel={};
  const toMM=k=>{const t=String(k).trim().toUpperCase().replace(/(\d{1,2})\s*1\/2/,"$1.5");let m;
    if(P[t])return P[t];
    if((m=t.match(/(\d{2}(?:\.\d)?)\s*CM/)))return Math.round(+m[1]*10);
    if(/^\d{3}$/.test(t)&&+t>=200&&+t<=320)return +t;
    if(!isShoe)return null;
    if((m=t.match(/^(?:US\s*)?(\d{1,2}(?:\.5)?)$/))&&+m[1]>=4&&+m[1]<=15){const p=parseSize("shoes","US "+m[1]);return p?+R.KR[p.idx]:null}
    if((m=t.match(/^(?:EU\s*)?(\d{2}(?:\.5)?)$/))&&+m[1]>=35&&+m[1]<=50){const p=parseSize("shoes","EU "+m[1]);return p?+R.KR[p.idx]:null}
    return null};
  const mm=[];(keys||[]).forEach(k=>{const v=toMM(k);if(v&&!mm.includes(v)){mm.push(v);const t=String(k).trim().replace(/(\d{1,2})\s*1\/2/,"$1.5");if(/^(US\s*)?\d{1,2}(\.5)?$/i.test(t)||P[t.toUpperCase()])usLabel[v]=t.replace(/^US\s*/i,"")}});
  mm.sort((a,b)=>a-b);if(mm.length<2)return null;const ks=mm.map(String);
  const at=(sys,k)=>{const p=parseSize("shoes",k+"mm");return p&&p.idx>=0?R[sys][p.idx]:""};
  return {cols:ks,rows:[["발 길이(mm)",...ks],["JP(cm)",...ks.map(k=>(+k/10).toString())],["US",...ks.map(k=>usLabel[k]||at("US",k))],["UK",...ks.map(k=>at("UK",k))],["EU",...ks.map(k=>at("EU",k))]]}}
/* 상품 설명 글의 '8 : 260  8 1/2 : 265' 같은 사이즈 대응 */
function sizePairsFrom(text){const t=String(text||"").replace(/(\d{1,2})\s*1\/2/g,"$1.5");const P={};let n=0;
  const re=/(?:US\s*)?(\d{1,2}(?:\.5)?)\s*[:=→\-]\s*(\d{3})(?:\s*mm)?/gi;let m;
  while((m=re.exec(t))){const a=+m[1],b=+m[2];if(a>=4&&a<=15&&b>=200&&b<=320){P[m[1]]=b;P["US "+m[1]]=b;n++}}
  return n>=2?P:null}
const SZ_WORD=/사이즈|SIZE|실측|총장|어깨|가슴|허리|발볼|발길이|굽|소매|기장|width|length/i;
async function slicesOf(url){const b=await getImageBlob(url);const bm=await createImageBitmap(b);const W=bm.width,H=bm.height;if(W<200||H<150)return [];
  const k=Math.min(1,1200/W),sw=Math.round(W*k),step=1600,out=[];const total=Math.round(H*k);
  /* 긴 이미지 한 장도 전체를 조각으로 나눠요 · 너무 길면 위쪽 4조각 + 아래쪽 8조각 (사이즈표는 맨 아래에 있는 경우가 많아요) */
  const ys=[];for(let y=0;y<total;y+=step-200)ys.push(y);const pick=ys.length<=12?ys:[...ys.slice(0,4),...ys.slice(-8)];
  for(const y of pick){const h=Math.min(step,total-y);if(h<80)continue;const c=document.createElement("canvas");c.width=sw;c.height=h;
    c.getContext("2d").drawImage(bm,0,y/k,W,h/k,0,0,sw,h);out.push(c.toDataURL("image/jpeg",0.88))}
  return out}
window.archiveSlicePick=(H,W)=>{const k=Math.min(1,1200/W),total=Math.round(H*k),ys=[];for(let y=0;y<total;y+=1400)ys.push(y);return ys.length<=12?ys:[...ys.slice(0,4),...ys.slice(-8)]};
/* 이미지 사이즈표를 '한 줄씩' 읽기: 제목 줄(Length · Chest …) 순서대로, 사이즈로 시작하는 줄의 숫자를 짝지어요
   (글자 위치로 칸을 맞추는 방법이 장식 글씨 · 좁은 칸에서 밀릴 때 대신 써요) */
const OCR_LB=/(sleeve\s*length|body\s*length|total\s*length|back\s*length|length|shoulder|chest|bust|waist|hips?|thigh|rise|hem|inseam|sleeve|총\s*장|총\s*길이|기장|어깨|가슴|소매|화장|허리|엉덩이|허벅지|밑\s*위|밑\s*단|인심|着丈|肩幅|身幅|袖丈|裄丈|ウエスト|ヒップ|股上|股下|わたり|裾幅)/ig;
function chartFromOcrLines(lines){let labels=null;const by={},cols=[];
  for(const ln0 of lines){const ln=String(ln0||"").replace(/\s+/g," ").trim();if(!ln)continue;
    const hits=[...ln.matchAll(OCR_LB)];
    if(hits.length>=2&&!/\d{2,3}(?:\.\d)?\s*(cm)?\s+\d/.test(ln.replace(OCR_LB,""))){const ls=[];for(const h of hits){let k=normLabel(h[0]);if(k==="화장"&&ls.length&&ls[ls.length-1]==="소매"&&/sleeve/i.test(ln.slice(Math.max(0,h.index-25),h.index))){ls[ls.length-1]="화장";continue}ls.push(k)}labels=ls.filter((l,i)=>ls.indexOf(l)===i);continue}
    if(!labels)continue;
    const m=ln.match(/^[-•·*]?\s*((?:XX?-?)?(?:SMALL|LARGE)|MEDIUM|\d{2,3}\s*[(（][^)）]{1,3}[)）]?|XX?S|XX?L|XXXL|[2-4]XL|[SML]|FREE|F|\d{1,3})\b\s*(.*)$/i);if(!m)continue;
    let sz=fixSizeTok(m[1].replace(/\s+/g,"")).toUpperCase();if(!/\)$/.test(sz)&&/\(/.test(sz))sz+=")";sz=fixSizeTok(sz);
    const nums=(m[2].match(/\d{1,3}(?:[.,]\d{1,2})?/g)||[]).map(x=>x.replace(",","."));if(nums.length<2||by[sz])continue;
    by[sz]=nums.slice(0,labels.length);cols.push(sz)}
  if(!labels||cols.length<2)return null;return {cols,rows:labels.map((l,i)=>[l,...cols.map(c=>by[c][i]||"")])}}
window.archiveOcrLines=chartFromOcrLines;
/* 표가 얼마나 깨끗한지: 숫자로 채워진 칸의 비율 */
function chartClean(c){if(!c)return 0;let t=0,g=0;for(const r of c.rows)for(const v of r.slice(1)){t++;if(/^\d{1,3}(\.\d{1,2})?$/.test(String(v).trim()))g++}return t?g/t:0}
function bestChart(a,b){if(!a)return b;if(!b)return a;const sa=chartClean(a)*Math.min(a.cols.length,8),sb=chartClean(b)*Math.min(b.cols.length,8);return sb>sa?b:a}
/* 조각 이미지를 2배로 키워요 (작은 글씨 · 장식 글씨 사이즈표 다시 읽기용) */
function upscale2(dataUrl){return new Promise(ok=>{const im=new Image();im.onload=()=>{const c=document.createElement("canvas");c.width=im.naturalWidth*2;c.height=im.naturalHeight*2;const x=c.getContext("2d");x.imageSmoothingQuality="high";x.drawImage(im,0,0,c.width,c.height);ok(c.toDataURL("image/jpeg",0.92))};im.onerror=()=>ok(null);im.src=dataUrl})}
async function chartFromDetail(urls,want){let n=0;want=want||0;
  /* 사이즈표는 상세 이미지 아래쪽에 있는 경우가 많아서: 뒤쪽 이미지부터 보고, 그다음 앞쪽 (최대 14장 · 조각 40개) */
  const tail=urls.slice(-7).reverse(),head=urls.slice(0,Math.max(0,urls.length-7));const order=[...new Set([...tail,...head])].slice(0,14);
  for(const u of order){let sl=[];try{sl=await slicesOf(u)}catch(e){continue}
    for(const d of (u===order[0]||tail.includes(u)?sl.slice().reverse():sl)){if(++n>40)return null;let r;try{r=await OCR.read({data:d})}catch(e){continue}
      if(!SZ_WORD.test(r.text||""))continue;let c;{const rows=wordsToRows(r.words);c=bestChart(chartFromRows(rows),chartFromOcrLines(rows.map(x=>x.join(" "))))}
      /* 표가 덜 읽혔으면(판매처 사이즈 수보다 적거나 2개 이하) 2배로 키워서 한 번 더 · 더 많이 읽힌 쪽을 써요 */
      if(!c||c.cols.length<Math.max(3,Math.min(want,8))||chartClean(c)<0.9){try{const big=await upscale2(d);if(big){const r2=await OCR.read({data:big});const rows2=wordsToRows(r2.words);const c2=bestChart(chartFromRows(rows2),chartFromOcrLines(rows2.map(x=>x.join(" "))));if(c2&&c2.rows.length)c=bestChart(c,c2)}}catch(e){}}
      if(c){try{c=legendChart(c,ocrLines(r))}catch(e){}c=normChart(c)}
      if(c&&c.rows.length&&c.cols.length){devLog({k:"ok",host:"상세 이미지 사이즈표",msg:`${c.cols.join("/")} · ${c.rows.map(x=>x[0]).join("/")}`});return {chart:c,img:d}}}}
  return null}
window.archiveChart={shoeChart,chartFromDetail,sizePairsFrom,sizeKey,findChart};
/* 이미 저장한 옷도 사이즈표 채우기: 상세 화면 버튼 · 설정에서 한꺼번에 */
const isGenChart=c=>!!(c&&c.rows&&c.rows[0]&&c.rows[0][0]==="발 길이(mm)"&&c.rows.some(r=>r[0]==="JP(cm)"));
const hasChart=it=>!!(it.chart&&it.chart.rows&&it.chart.rows.some(r=>r.slice(1).some(Boolean)));
/* 사이즈표 찾기는 이 함수 하나로: 폰에서 링크 넣기 · PC에서 담은 옷 채우기 · 상세의 '다시 가져오기'가 모두 같은 순서
   (페이지 글자 → 상세 이미지 속 표 → 저장된 사이즈표 사진 → 사이즈 옵션 환산 → 신발 기본 환산) · pre = 이미 읽은 페이지 {주소: 내용} */
async function chartForItem(it,say,why,pre){say=say||(()=>{});why=why||[];pre=pre||{};const st=shopStore();const tried=new Set();it.__readOk=false;it.__readFail=false;
  /* 가방 · 액세서리처럼 사이즈 없는 종류는 사이즈표를 찾지 않아요 */
  if(sizelessCat(it)){it.__readOk=true;why.push("사이즈 없는 종류예요");return null}
  const okUrl2=u=>/^https?:/.test(u||"")&&!noFetch(u)&&!((termsNow(originOf(u),st)||{}).result==="ban");
  const urls=(it.sellers||[]).slice().sort((a,b)=>(isOfficialSeller(it,b)?1:0)-(isOfficialSeller(it,a)?1:0)).map(x=>x.url).filter(okUrl2);
  /* 무신사 링크뿐이면: 등록된 공식몰에서 같은 상품 찾기 */
  const all=(it.sellers||[]).map(x=>x.url).filter(Boolean);if(!all.length)why.push("판매처 링크가 없어요");else if(!urls.length)why.push("판매처가 무신사처럼 앱이 읽을 수 없는 곳뿐이에요");
  if(!urls.length&&it.brand&&it.name){const o=officialFromBR({ko:it.brand,en:it.brand});if(!o)why.push(`${it.brand} 공식몰이 아직 등록되지 않았어요`);
    if(o&&okUrl2(o)){say("공식몰에서 같은 상품 찾는 중…");let best=null;const q=shortQuery(it.name,it.brand)||it.name;
      try{for(const c of await searchShop(o,q)){const sc=Math.max(simName(it.name,c.name),simName(q,c.name));if(sc>=0.45&&(!best||sc>best.score))best={...c,score:sc}}}catch(e){}
      if(!best)why.push("공식몰에서 같은 상품을 못 찾았어요");
      if(best){urls.push(best.url);if(!(it.sellers||[]).some(x=>x.url===best.url)){it.sellers=it.sellers||[];it.sellers.push({url:best.url,shop:new URL(o).hostname.replace(/^www\./,""),price:"",stock:null})}}}}
  let gen=null,pairs=null,stockKeys=new Set();(it.sellers||[]).forEach(x=>x.stock&&Object.keys(x.stock).forEach(k=>stockKeys.add(k)));
  for(const u of urls){if(tried.has(u))continue;tried.add(u);let P=pre[u];if(!P){say("쇼핑몰 페이지 읽는 중…");try{P=await readProduct(u)}catch(e){if(e&&(e.paused||!e.noFetch))it.__readFail=true;why.push(`${originOf(u).replace(/^https?:\/\/(www\.)?/,"")} 페이지를 못 읽었어요`);continue}}
    it.__readOk=true;
    if(P.stock)Object.keys(P.stock).forEach(k=>stockKeys.add(k));
    if(P.sizePairs){pairs=pairs||P.sizePairs;Object.keys(P.sizePairs).forEach(k=>stockKeys.add(k))}
    if(P.chart)return {chart:P.chart,how:(isOfficialSeller(it,(it.sellers||[]).find(x=>x.url===u)||{})?"공식몰":"쇼핑몰")+" 사이즈표",official:isOfficialSeller(it,(it.sellers||[]).find(x=>x.url===u)||{})};
    if(P.detail&&P.detail.length&&OCR){say("상세 이미지에서 사이즈표 찾는 중…");try{const r=await chartFromDetail(P.detail,Object.keys(P.stock||{}).length||stockKeys.size);if(r)return {chart:r.chart,img:r.img,how:"상세 이미지"}}catch(e){}}}
  /* 판매처에서 못 찾았고 공식몰이 판매처에 없으면: 등록된 공식몰에서 같은 상품 페이지도 봐요 */
  if(urls.length&&it.brand&&it.name&&!(it.sellers||[]).some(x=>isOfficialSeller(it,x))){const o=officialFromBR({ko:it.brand,en:it.brand});
    if(o&&okUrl2(o)){say("공식몰에서 같은 상품 찾는 중…");let best=null;const q=shortQuery(it.name,it.brand)||it.name;
      try{for(const c of await searchShop(o,q)){const sc=Math.max(simName(it.name,c.name),simName(q,c.name));if(sc>=0.45&&(!best||sc>best.score))best={...c,score:sc}}}catch(e){}
      if(best&&!tried.has(best.url)){tried.add(best.url);let P=null;try{P=await readProduct(best.url);it.__readOk=true}catch(e){}
        if(P){if(P.chart)return {chart:P.chart,how:"공식몰 사이즈표",official:true};if(P.detail&&P.detail.length&&OCR){say("공식몰 상세 이미지에서 사이즈표 찾는 중…");try{const r=await chartFromDetail(P.detail);if(r)return {chart:r.chart,img:r.img,how:"공식몰 상세 이미지"}}catch(e){}}}}}}
  if(it.chartImg&&OCR){say("저장된 사이즈표 사진 읽는 중…");try{const r=await OCR.read({data:it.chartImg});let c=chartFromRows(wordsToRows(r.words));try{c=legendChart(c,ocrLines(r))}catch(e){}if(c&&c.rows.length)return {chart:c,how:"사이즈표 사진"}}catch(e){}}
  /* 옷 카테고리(아우터 · 상의 · 하의 등)면 신발 환산표는 절대 안 넣어요 */
  const clothCat=!!it.c&&it.c!=="shoes"&&it.c!=="acc"&&it.c!=="ex";
  const isShoe=!clothCat&&(it.c==="shoes"||SHOE_RE.test(it.name||"")||!!pairs);
  gen=clothCat?null:shoeChart([...stockKeys],isShoe,pairs);if(gen)return {chart:gen,how:pairs?"쇼핑몰 사이즈 대응(나라별 환산)":"사이즈 옵션(나라별 환산)",gen:true};
  /* 신발: 쇼핑몰을 못 읽어도 일반 나라별 환산표 (내 사이즈 주변) */
  const shoeLike=!clothCat&&(it.c==="shoes"||SHOE_RE.test(it.name||"")||/^\d{3}$/.test(String(it.size||"").trim()));
  if(shoeLike&&typeof SIZE!=="undefined"){const K=SIZE.shoes.rows.KR;let i=K.indexOf(String(parseInt(it.size)||""));const a=i>=0?Math.max(0,i-3):2,b=Math.min(K.length,a+7);
    gen=shoeChart(K.slice(a,b));if(gen)return {chart:gen,how:"일반 신발 환산표"+(why.length?" ("+why[0]+")":""),gen:true}}
  /* 주문 제작 상품인데 사이즈 옵션도 없으면(기장 맞춤 등) 사이즈표가 원래 없는 거라 문제로 안 남겨요 */
  if((it.sellers||[]).some(x=>x.mto)&&![...stockKeys].length)return null;
  if(!it.__readOk&&it.__readFail)return null;/* 페이지를 못 읽었으면(인터넷 · 잠깐 쉬기) 실패로 안 남기고 나중에 다시 */
  it.__chartMiss=true;
  {const ls=(it.sellers||[]).map(x=>x.url).filter(u=>/^https?:/.test(u||""));const u=ls.find(x=>!noFetch(x))||ls[0]||"";let h="";try{h=new URL(u).hostname}catch(e){}
    devLog({k:"fail",host:h,url:u,msg:"사이즈표 못 가져옴"+(why.length?": "+why.join(" / "):"")+" · "+String(it.name||"").slice(0,30)})}
  return null}
window.archiveChartForItem=(it,w)=>chartForItem(it,null,w);
/* 사이즈표는 처음 한 번만 자동으로 찾아요 · 페이지를 제대로 읽었을 때만 '찾아봤음'(chartTried) · 그 뒤는 '다시 가져오기'를 누를 때만 */
function sizelessCat(it){const c=String(it.c||"");return /^(bag|bags|acc|accessory|accessories|jewelry|etc|goods|hat|cap)$/i.test(c)||/(가방|백팩|지갑|팔찌|반지|목걸이|귀걸이|키링|모자|캡|벨트|머플러|스카프|양말)/.test(typeof catLabel==="function"?String(catLabel(it.c,it.s)||""):"")}
function chartDue(it){return !it.chartTried&&!hasChart(it)}
async function fillChart(it,say,why,pre){const r=await chartForItem(it,say,why,pre);
  const tried=it.__readOk||!it.__readFail,miss=it.__chartMiss;delete it.__readOk;delete it.__readFail;delete it.__chartMiss;if(tried&&!it.chartTried){it.chartTried=true;it.upd=Date.now()}
  if(!r){if(miss&&!it.chartFail){it.chartFail=true;it.upd=Date.now()}return false}
  delete it.chartFail;it.chart=r.gen?r.chart:normChart(r.chart,it.c);it.chartSrc=r.official?"official":"";if(r.img&&!it.chartImg)it.chartImg=r.img;it.chartGen=!!r.gen;it.upd=Date.now();return r.how}
if(typeof chartHTML==="function"){const _ch=chartHTML;chartHTML=function(it){let h=_ch(it);const need=!hasChart(it)||it.chartGen||isGenChart(it.chart);
  const shot=hasChart(it)||!it.chartFail?"":shotBtnHTML();/* 📷는 자동 찾기가 실제로 실패한 뒤에만 */
  if(!need)return h.replace(/<\/div>$/,`<button type="button" class="altshop" id="dtChart" style="margin-top:8px">📏 사이즈표 다시 가져오기</button>${shot}<p class="note" id="dtChartSt" hidden></p></div>`);const btn=`<button type="button" class="altgo" id="dtChart" style="margin-top:8px">📏 사이즈표 ${hasChart(it)?"실측으로 다시 ":""}가져오기</button>${shot}<p class="note" id="dtChartSt" hidden></p>`;
  if(!h)return `<div class="dsec"><h3>사이즈표</h3>${btn}</div>`;return h.replace(/<\/div>$/,btn+"</div>")};window.chartHTML=chartHTML}
document.addEventListener("click",async e=>{const b=e.target.closest("#dtChart");if(!b)return;const it=ITEMS.find(x=>x.id===dtId);if(!it)return;
  if(!NATIVE){toast("사이즈표 가져오기는 폰 앱에서 돼요");return}
  const st=$("dtChartSt");b.disabled=true;const say=t=>{if(st){st.hidden=false;st.innerHTML='<span class="spin"></span>'+escH(t)}};
  const why=[];const how=await fillChart(it,say,why);b.disabled=false;
  if(how){dtSave(it,"✓ 사이즈표를 채웠어요 · "+how)}else if(st){const hasOff=(it.sellers||[]).some(x=>isOfficialSeller(it,x));const o=!hasOff&&it.brand&&officialFromBR({ko:it.brand,en:it.brand});if(hasOff&&!why.length)why.push("공식몰 페이지에서 표를 못 알아봤어요 · 아래 📷 버튼으로 사이즈표를 캡처해서 공유해 주세요");
    st.innerHTML=escH("사이즈표를 못 찾았어요 · "+(why.length?why.join(" · "):""))+(o?"<br>"+offPickBtn(o,it.name,it.brand).replace("data-offpick=",`data-pickid="${escH(it.id)}" data-offpick=`):"<br><small>판매처 링크를 넣거나 📷 캡처로 사이즈표 넣기를 해 보세요</small>");
    if(!$("dtChartShot"))st.insertAdjacentHTML("beforebegin",shotBtnHTML());
  }});
/* 📷 캡처로 사이즈표 넣기 — 공식몰 링크가 있으면 그 페이지를 브라우저로 열고, 캡처를 공유 → 아카이브로 받으면 이 옷 사이즈표로 넣어요(15분 동안 기다림) · 링크가 없거나 PC면 갤러리에서 고르기 */
function shotBtnHTML(){return `<button type="button" class="altshop" id="dtChartShot" style="margin-top:8px;display:block;width:100%;text-align:center">📷 캡처로 사이즈표 넣기</button><input type="file" id="dtChartFile" accept="image/*" hidden>`}
function chartPageUrl(it){const ls=(it.sellers||[]).filter(x=>/^https?:/.test(x.url||""));const off=ls.find(x=>typeof isOfficialSeller==="function"&&isOfficialSeller(it,x));return ((off||ls.find(x=>x.star)||ls[0])||{}).url||""}
const CHARTWAIT_K="archive-chartwait",CHARTWAIT_MS=15*60*1000;
function chartWait(){try{const w=JSON.parse(localStorage.getItem(CHARTWAIT_K)||"null");if(w&&w.id&&Date.now()<w.until&&ITEMS.some(x=>x.id===w.id))return w}catch(e){}return null}
function chartWaitEnd(){try{localStorage.removeItem(CHARTWAIT_K)}catch(e){}}
document.addEventListener("click",e=>{const b=e.target.closest("#dtChartShot");if(!b)return;e.preventDefault();const it=ITEMS.find(x=>x.id===dtId);if(!it)return;const u=chartPageUrl(it);
  if(NATIVE&&u){try{localStorage.setItem(CHARTWAIT_K,JSON.stringify({id:it.id,until:Date.now()+CHARTWAIT_MS}))}catch(_){}window.open(u,"_system");
    toast("사이즈표 부분을 캡처해서 공유 → 아카이브를 눌러 주세요 · 이 옷의 사이즈표로 들어가요",6000);return}
  const f=$("dtChartFile");if(f)f.click()});
/* 공유로 들어온 사진: 사이즈표를 기다리는 옷이 있으면 그 옷 사이즈표로 (새 옷 만들지 않음 · 표를 못 읽어도 사진은 저장) */
async function chartFromSharedShot(dataUrl){const w=chartWait();if(!w)return false;const it=ITEMS.find(x=>x.id===w.id);if(!it)return false;
  try{openDetail(it.id)}catch(e){}await new Promise(r=>setTimeout(r,250));const st=$("dtChartSt");if(st){st.hidden=false;st.innerHTML='<span class="spin"></span>공유한 캡처에서 사이즈표 읽는 중…'}
  let res=null;try{res=await chartFromShot(dataUrl)}catch(e){}
  const chart=res&&res.chart;
  /* 한 장을 이미 저장했으면, 그다음 사진은 사이즈표로 보일 때만 이 옷에 넣어요 (다른 옷 캡처가 덮어쓰지 않게) */
  if(!chart&&w.saved&&!(res&&res.labs)){if(st)st.hidden=true;return false}
  if(chart)chartWaitEnd();else try{localStorage.setItem(CHARTWAIT_K,JSON.stringify({...w,saved:true}))}catch(e){}
  await putShot(it,dataUrl,chart);
  if(!chart)try{devLog({k:"fail",host:"공유 캡처 사이즈표",msg:((res&&res.r&&res.r.text)||"").slice(0,120)})}catch(_){}return true}
window.archiveChartShared=chartFromSharedShot;
/* 📷 갤러리에서 고른 캡처: 사진은 그 옷의 사이즈표 사진으로 저장 · 표를 읽었으면 다른 옷과 같은 모양의 표로도 */
document.addEventListener("change",async e=>{if(e.target.id!=="dtChartFile")return;const f=e.target.files&&e.target.files[0];e.target.value="";if(!f)return;
  const it=ITEMS.find(x=>x.id===dtId);if(!it)return;
  const st=$("dtChartSt");if(st){st.hidden=false;st.innerHTML='<span class="spin"></span>캡처에서 사이즈표 읽는 중…'}
  let d="",res=null;try{d=await blobToDataURL(await shrink(f,2600,true))}catch(err){if(st)st.textContent="사진을 열지 못했어요 · 다른 사진으로 해 주세요";return}
  try{res=await chartFromShot(d)}catch(err){}
  await putShot(it,d,res&&res.chart);
  if(!(res&&res.chart))try{devLog({k:"fail",host:"캡처 사이즈표",msg:((res&&res.r&&res.r.text)||"").slice(0,120)})}catch(_){}});
/* 설정: 사이즈표 없는 옷 한꺼번에 채우기 */
function chartAllRow(){const g=$("gdAgain");if(!g||$("chartAll"))return;const r=document.createElement("button");r.type="button";r.className="row";r.id="chartAll";
  r.innerHTML='<span class="lb">사이즈표 없는 옷 채우기<small>이미 저장한 옷도 쇼핑몰 · 상세 이미지에서 사이즈표를 찾아 채워요</small></span><span class="val"></span>';g.after(r)}
chartAllRow();
let chartAllBusy=false;
document.addEventListener("click",async e=>{if(!e.target.closest("#chartAll")||chartAllBusy)return;if(!NATIVE){toast("폰 앱에서 돼요");return}
  const list=ITEMS.filter(it=>!hasChart(it)||it.chartGen||isGenChart(it.chart));const v=$("chartAll").querySelector(".val");
  if(!list.length){toast("모든 옷에 사이즈표가 있어요");return}
  chartAllBusy=true;let ok=0;
  for(let i=0;i<list.length;i++){const it=list[i];if(v)v.textContent=`${i+1}/${list.length}`;try{if(await fillChart(it))ok++}catch(e){}}
  chartAllBusy=false;if(v)v.textContent=`${ok}개 채움`;persistAll();if(typeof renderPins==="function")renderPins();toast(`사이즈표 ${ok}개를 채웠어요 (${list.length}개 중)`)});


window.archiveWatch={list:watchList,push:pushWatch,pull:pullWatch,now:()=>NTP&&NTP.alertsNow&&NTP.alertsNow()};

/* ---------- 22) 사이즈표 사진 글자 읽기 (폰 안에서) ---------- */
const OCR=NATIVE?plug("ArchiveOcr"):(window.ARCHIVE_WEB?webOcr():null);
/* PC 홈페이지: 캡처 글자를 브라우저 안에서 읽어요 (밖으로 안 보내요) */
function webOcr(){let lib=null;const load=()=>lib||(lib=new Promise((ok,no)=>{if(window.Tesseract)return ok(window.Tesseract);const sc=document.createElement("script");sc.src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";sc.onload=()=>ok(window.Tesseract);sc.onerror=()=>{lib=null;no(new Error("글자 읽기 도구를 불러오지 못했어요"))};document.head.appendChild(sc)}));
  return {read:async o=>{const T=await load();const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error("그림을 열지 못했어요"));i.src=o.data});
    toast("캡처 글자 읽는 중… (처음엔 10초쯤 걸려요)");const {data}=await T.recognize(o.data,"kor+eng");
    const words=(data.words||[]).filter(w=>w.text&&w.text.trim()).map(w=>({t:w.text.trim(),x:w.bbox.x0,y:w.bbox.y0,w:w.bbox.x1-w.bbox.x0,h:w.bbox.y1-w.bbox.y0}));
    return {text:data.text||"",words,w:img.naturalWidth,h:img.naturalHeight}}}}
/* 글자 읽기(OCR)가 사이즈 이름에서 자주 헷갈리는 글자 바로잡기: 46(5)→46(S) · 50(l)→50(L) · 52(Xl)→52(XL) */
function fixSizeTok(t){return String(t).replace(/^(\d{2,3})\s*[(（]\s*([0-9A-Za-z]{1,3})\s*[)）]?$/,(m,n,z)=>{let u=z.replace(/5/g,"S").replace(/[l1I|]/g,"L").replace(/0/g,"O").toUpperCase();if(/^(XX?S|XX?L|XXXL|[SML]|F)$/.test(u))return n+"("+u+")";return m})}
window.archiveFixSizeTok=fixSizeTok;
function wordsToRows(words){const W=(words||[]).map(w=>({t:(()=>{const f=fixSizeTok(clean(w.t));return /^\d{2,3}\([A-Z]{1,4}\)$/.test(f)?f:f.replace(/^[\[\](){}|]+|[\[\](){}|]+$/g,"").trim()})(),x:+w.x,y:+w.y,w:+w.w,h:+w.h})).filter(w=>w.t);if(!W.length)return [];
  const hs=W.map(w=>w.h).sort((a,b)=>a-b),mh=hs[Math.floor(hs.length/2)]||10;
  W.forEach(w=>w.cy=w.y+w.h/2);W.sort((a,b)=>a.cy-b.cy);
  const rows=[];for(const w of W){const r=rows[rows.length-1];if(r&&Math.abs(w.cy-r.cy)<mh*0.6){r.ws.push(w);r.cy=(r.cy*(r.ws.length-1)+w.cy)/r.ws.length}else rows.push({cy:w.cy,ws:[w]})}
  return rows.map(r=>{r.ws.sort((a,b)=>a.x-b.x);const cells=[];let cur=null;
    for(const w of r.ws){const isNum=/^[\d.,]+$/.test(w.t);if(cur&&!isNum&&!cur.num&&w.x-(cur.x+cur.w)<mh*0.9){cur.t+=" "+w.t;cur.w=w.x+w.w-cur.x}else{cur={t:w.t,x:w.x,w:w.w,num:isNum};cells.push(cur)}}
    return cells.map(c=>c.t.replace(/^[|:·]+|[|:·]+$/g,"").trim()).filter(Boolean)})}
function chartFromRows(rows){for(let k=0;k<Math.min(6,rows.length-1);k++){const c=chartFromRows0(rows.slice(k));if(c&&c.rows.length&&c.cols.length)return c}
  /* 캡처 위쪽에 버튼 · 메뉴가 많아 표가 아래에서 시작하면: 사이즈 머리줄(SIZE · 사이즈 · S/M/L…)처럼 보이는 줄부터 다시 찾기 */
  const SZ=/^(xxs|xs|s|m|l|xl|xxl|xxxl|[2-4]xl|free|f|os|one\s*size|[0-9]{1,3}(\.5)?|[0-9]{2,3}\/[0-9]{2,3})$/i;
  for(let k=6;k<rows.length-1;k++){const r=rows[k]||[];const head=/^(size|사이즈|치수|cm)$/i.test(String(r[0]||"").trim());const nsz=r.filter(t=>SZ.test(String(t).trim())).length;
    if(!(head&&nsz>=1)&&nsz<2)continue;const c=chartFromRows0(rows.slice(k));if(c&&c.rows.length&&c.cols.length)return c}return null}
function chartFromRows0(rows){if(rows.length<2)return null;const esc=t=>String(t).replace(/[&<>]/g,"");
  const html="<table>"+rows.map(r=>"<tr>"+r.map(c=>"<td>"+esc(c)+"</td>").join("")+"</tr>").join("")+"</table>";
  try{return findChart(new DOMParser().parseFromString(html,"text/html"))}catch(e){return null}}
async function ocrChart(dataUrl){if(!OCR){toast("사진 글자 읽기는 폰 앱에서 돼요");return}
  const st=$("ocrSt");if(st){st.hidden=false;st.innerHTML='<span class="spin"></span>사진에서 글자 읽는 중…'}
  try{const r=await OCR.read({data:dataUrl});const rows=wordsToRows(r.words);let c=chartFromRows(rows);try{c=legendChart(c,ocrLines(r))}catch(e){}
    if(c&&c.rows.length){recChart=c;renderChart();const ex=$("sztEx");if(ex)ex.hidden=true;if(st)st.textContent=`✓ 사진에서 표를 읽었어요 · 사이즈 ${c.cols.length}개 · 항목 ${c.rows.length}개 · 틀린 칸은 눌러서 고쳐 주세요`;devLog({k:"ok",host:"사진 글자 읽기",msg:`${c.cols.join("/")} · ${c.rows.map(x=>x[0]).join("/")}`})}
    else{if(st)st.textContent="사진에서 사이즈표 모양을 찾지 못했어요 · 표 부분만 잘라서 다시 해 보거나 직접 적어 주세요";devLog({k:"fail",host:"사진 글자 읽기",msg:(r.text||"").slice(0,120)})}}
  catch(e){if(st)st.textContent="글자를 읽지 못했어요 · "+(e.message||e)}}
function ocrBtn(){const acts=document.querySelector(".szt-acts");if(!acts||$("ocrBtn"))return;
  const b=document.createElement("button");b.type="button";b.id="ocrBtn";b.textContent="📷 사진 글자로 표 채우기";acts.appendChild(b);
  const s=document.createElement("p");s.id="ocrSt";s.className="note";s.hidden=true;s.style.margin="8px 0 0";acts.after(s);
  b.onclick=()=>{if(recChartImg){ocrChart(recChartImg);return}const inp=document.createElement("input");inp.type="file";inp.accept="image/*";
    inp.onchange=async()=>{const f0=inp.files&&inp.files[0];if(!f0)return;let f=f0;try{if(typeof shrink==="function")f=await shrink(f0,2000,true)}catch(e){}
      const fr=new FileReader();fr.onload=()=>{recChartImg=fr.result;renderChart();ocrChart(recChartImg)};fr.readAsDataURL(f)};inp.click()}}
/* 사진 저장 버튼이 글자 읽기까지 해요 (따로 버튼 없음) */
{const acts=document.querySelector(".szt-acts");if(acts&&!$("ocrSt")){const p=document.createElement("p");p.id="ocrSt";p.className="note";p.hidden=true;p.style.margin="8px 0 0";acts.after(p)}}
/* 사이즈표 사진을 저장하면, 표가 비어 있을 때 바로 읽어서 채워요 */
$("sztImg").addEventListener("change",()=>setTimeout(()=>{if(recChartImg)ocrChart(recChartImg)},700));
{const lb=document.querySelector("label.szimg");if(lb&&lb.firstChild&&lb.firstChild.nodeType===3)lb.firstChild.textContent="📷 사진으로 표 채우기"}
window.archiveOcr={wordsToRows,chartFromRows};

/* ---------- 23) 사진 원본 화질로 저장 ---------- */
const hqOn=()=>{try{return localStorage.getItem("archive-hq")==="1"}catch(e){return false}};
{const _sh=shrink;shrink=async function(file,max){if(hqOn())return file;return _sh.apply(this,arguments)}}
function paintCut(){const s=$("swCut");if(!s)return;const on=typeof cutOn==="function"&&cutOn();s.setAttribute("aria-checked",on);$("cutSub").textContent=on?"옷만 남기고 배경을 지워서 보여줘요 · 사진에 따라 옷이 같이 지워질 수 있어요":"끄면 쇼핑몰 원래 사진 그대로 보여요"}
if($("swCut")){paintCut();$("swCut").addEventListener("click",e=>{e.stopPropagation();const on=!(typeof cutOn==="function"&&cutOn());try{localStorage.setItem("archive-cut",on?"on":"off")}catch(x){}paintCut();if(typeof renderPins==="function")renderPins();toast(on?"배경 지우기를 켰어요 · 사진을 차례로 만들어요":"배경 지우기를 껐어요 · 원래 사진으로 보여요");if(on)setTimeout(()=>makeCutouts().catch(()=>{}),500)})}
function paintHQ(){const s=$("swHQ");if(!s)return;s.setAttribute("aria-checked",hqOn());$("hqSub").textContent=hqOn()?"새로 넣는 사진은 줄이지 않고 원래 화질로 저장해요 · 용량을 더 써요":"끄면 줄여서 저장해요 (용량 절약)"}
$("swHQ").addEventListener("click",e=>{e.stopPropagation();try{localStorage.setItem("archive-hq",hqOn()?"0":"1")}catch(x){}paintHQ();toast(hqOn()?"이제 사진을 원본 화질로 저장해요":"사진을 줄여서 저장해요")});
paintHQ();

/* ---------- 24) 사이즈: 어느 나라 규격으로 적어도 다른 나라 규격이 같이 (일본 포함) ---------- */
const SYS5=["KR","JP","US","UK","EU"];
function sizeKind(c){return c==="shoes"?"shoes":c==="bottom"?"bottom":(c==="top"||c==="outer")?"top":""}
const numOf=s=>{const m=String(s).match(/\d+(?:\.\d+)?/);return m?+m[0]:NaN};
function nearest(arr,v){let bi=-1,bd=1e9;arr.forEach((x,i)=>{const d=Math.abs(numOf(x)-v);if(d<bd){bd=d;bi=i}});return bd<=Math.max(2.6,v*0.012)?bi:-1}
function parseSize(kind,text){const t=String(text||"").trim().toUpperCase().replace(/\s+/g," ");if(!t||!SIZE[kind])return null;const R=SIZE[kind].rows;
  const pre=(t.match(/^(KR|JP|JPN|US|UK|EU|EUR|W)\s*/)||[])[1];const n=numOf(t);
  const pick=(sys,i)=>i>=0?{sys,idx:i}:null;
  if(kind==="shoes"){
    if(/MM/.test(t)||(!pre&&n>=200&&n<=320))return pick("KR",nearest(R.KR,n>320?n/10:n));
    if(/CM/.test(t)||pre==="JP"||pre==="JPN"||(!pre&&n>=21&&n<=32&&/\./.test(t)))return pick("JP",nearest(R.JP,n));
    if(pre==="UK")return pick("UK",nearest(R.UK,n));
    if(pre==="EU"||pre==="EUR"||(!pre&&n>=35&&n<=50))return pick("EU",nearest(R.EU,n));
    if(pre==="US"||(!pre&&n>=4&&n<=15))return pick("US",nearest(R.US,n));
    if(!pre&&n>=21&&n<=32)return pick("JP",nearest(R.JP,n));return null}
  if(kind==="top"){
    const L=t.replace(/^(US|UK|JP|JPN)\s*/,"").match(/^(3XL|XXXL|XXL|2XL|XL|XS|S|M|L)\b/);
    if(L){const v=L[1].replace("XXXL","3XL").replace("2XL","XXL");if(pre==="JP"||pre==="JPN"){const i=R.JP.findIndex(x=>x.startsWith(v+" "));return pick("JP",i)}const i=R.US.indexOf(v==="3XL"?"XXL":v);return pick(pre==="UK"?"UK":"US",i>=0?i:(v==="3XL"?5:-1))}
    if((pre==="JP"||pre==="JPN")&&n>=1&&n<=6)return pick("JP",n-1);
    if(pre==="EU"||pre==="EUR"||(!pre&&n>=42&&n<=56&&n%2===0))return pick("EU",nearest(R.EU,n));
    if(!pre&&n>=85&&n<=120)return pick("KR",nearest(R.KR,n));
    if(!pre&&n>=1&&n<=6&&/^\d$/.test(t))return pick("JP",n-1);return null}
  if(kind==="bottom"){
    if(pre==="EU"||pre==="EUR")return pick("EU",nearest(R.EU,n));
    if((pre==="JP"||pre==="JPN")&&n>=1&&n<=5){const i=R.JP.findIndex(x=>x.startsWith(n+" "));return pick("JP",i)}
    if(/^(XS|S|M|L|XL|XXL)$/.test(t)){const map={XS:0,S:1,M:2,L:4,XL:6,XXL:7};return pick("US",map[t])}
    if(n>=24&&n<=42)return pick("KR",nearest(R.KR,n));
    if(n>=60&&n<=110)return pick("KR",nearest(R.KR,n/2.54));return null}
  return null}
function convLine(kind,p){if(!p||!SIZE[kind])return "";const t=SIZE[kind];return SYS5.filter(s=>t.rows[s]).map(s=>`${CC[s]} ${t.fmt[s](t.rows[s][p.idx])}`).join(" · ")}
function sizeConvText(c,size){const k=sizeKind(c);const p=parseSize(k,size);return p?convLine(k,p):""}
/* 기록 화면: 사이즈 칸 아래에 환산 + 표에서 고르기 */
function sizeHelp(){const f=$("fSize");if(!f)return;let h=$("szConv");if(!h){h=document.createElement("div");h.id="szConv";h.className="szconv";f.closest(".fld").appendChild(h)}
  const k=sizeKind(recCat);if(!k){h.innerHTML="";return}const p=parseSize(k,f.value);
  h.innerHTML=`${p?`<p class="szline">≈ ${escH(convLine(k,p))}</p>`:f.value.trim()?`<p class="szline dim">이 사이즈는 자동 환산을 못 했어요 · 그대로 저장돼요</p>`:""}<button type="button" class="szpick" id="szPick">나라별 표에서 고르기</button>`}
function openSizePick(){const k=sizeKind(recCat);if(!k){toast("카테고리를 먼저 골라 주세요");return}const t=SIZE[k];const cur=parseSize(k,$("fSize").value);
  openEd(t.title+" · 고르기",()=>{$("edBody").innerHTML=`<p class="note" style="margin:14px 2px 0">아무 칸이나 누르면 그 줄로 골라져요. 저장은 누른 나라 규격으로 해요.</p>
    <div class="szmat"><table><tbody>${SYS5.map(s=>`<tr><th><span class="szmain">${CC[s]}</span></th>${t.rows[s].map((v,i)=>`<td><button type="button" data-s="${s}" data-i="${i}" aria-pressed="${!!cur&&cur.idx===i}">${escH(v)}</button></td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="note">대략적인 환산이에요. 브랜드마다 달라서 실제로 산 사이즈를 고르는 게 정확해요.</p>`;
    $("edBody").querySelector(".szmat").onclick=e=>{const b=e.target.closest("button[data-i]");if(!b)return;$("fSize").value=t.fmt[b.dataset.s](t.rows[b.dataset.s][+b.dataset.i]);sizeHelp();closeEd()}},null)}
document.addEventListener("click",e=>{if(e.target.closest("#szPick"))openSizePick()});
$("fSize").addEventListener("input",sizeHelp);
$("cats").addEventListener("click",()=>setTimeout(sizeHelp,50));
{const _or3=openRec;openRec=function(){const r=_or3.apply(this,arguments);setTimeout(sizeHelp,60);return r}}
/* 상세 화면: 사이즈 옆에 다른 나라 규격 */
{const _od4=openDetail;openDetail=function(){const r=_od4.apply(this,arguments);try{const it=ITEMS.find(x=>x.id===dtId);if(it&&it.size){const line=sizeConvText(it.c,it.size);
  if(line){const dl=$("dtBody").querySelector(".dsec .dlist");const row=dl&&[...dl.children].find(d=>{const t=d.querySelector("dt");return t&&t.textContent==="사이즈"});
    if(row&&!row.querySelector(".szline")){const p=document.createElement("small");p.className="szline";p.textContent="≈ "+line;row.querySelector("dd").appendChild(p)}}}}catch(e){}return r}}
window.archiveSize={parseSize,convLine,sizeConvText};

/* ---------- 25) 브랜드 자동 찾기 (페이지에 브랜드 칸이 없을 때) ---------- */
function guessBrand(doc,html,P,ld){
  const known=(typeof BR!=="undefined"?BR.brands:[]).flatMap(b=>[b.name,...(b.aka||[])]).filter(Boolean).sort((a,b)=>b.length-a.length);
  const hay=[P.name,meta(doc,"og:title"),doc.title].join(" ").toLowerCase();
  for(const k of known)if(k.length>1&&hay.includes(k.toLowerCase()))return k;
  const mf=ld&&(ld.manufacturer||ld.seller);if(mf){const v=clean(typeof mf==="string"?mf:mf.name);if(v)return v}
  const desc=meta(doc,"og:description","description");const m1=desc.match(/브랜드\s*[:：]\s*([^\n,|·]{2,30}?)(?:\s{2,}|\s*제품|\s*상품|$)/);if(m1)return clean(m1[1]);
  for(const th of doc.querySelectorAll("th,dt,td,li span,strong")){const lab=clean(th.textContent);if(/^(브랜드|Brand|BRAND|제조사|제조사\/수입사)\s*[:：]?$/.test(lab)){const nx=th.nextElementSibling;const v=nx&&clean(nx.textContent);if(v&&v.length<=30&&!/정보|상세/.test(v))return v}}
  const body=clean(doc.body?doc.body.textContent:"").slice(0,60000);const m2=body.match(/(?:브랜드|Brand|BRAND|제조사)\s*[:：]?\s*([A-Za-z가-힣0-9&.'’ \-]{2,30}?)(?=\s{2,}|\s(?:원산지|제조|모델|상품|가격|소재|사이즈)|$)/);if(m2&&!/정보|소개|스토리|더보기/.test(m2[1]))return clean(m2[1]);
  const bx=doc.querySelector('[class*="brand"] a,[class*="Brand"] a,.brand,.brandName,.brand_name,.prd_brand,[itemprop="brand"]');if(bx){const v=clean(bx.textContent);if(v&&v.length<=30)return v}
  const t=meta(doc,"og:title")||doc.title;const m3=t.match(/^\s*\[([^\]]{2,25})\]/)||t.match(/^([^()\[\]|]{2,25})\(([A-Za-z0-9 .&'\-]{2,30})\)\s/);if(m3)return clean(m3[1]);
  return ""}

/* ---------- 26) 무신사 · 29CM 링크 → 브랜드 공식몰에서 대신 가져오기 ---------- */
function splitBrand(nm){nm=String(nm||"").replace(/\s*-\s*사이즈\s*&\s*후기.*$/,"").replace(/\s*\|\s*(무신사|29CM).*$/i,"").trim();
  let m=nm.match(/^([^()\[\]]{1,25}?)\s*\(([A-Za-z0-9 .&'’\-]{2,30})\)\s+(.+)$/);if(m)return {ko:clean(m[1]),en:clean(m[2]),name:clean(m[3])};
  m=nm.match(/^\[([^\]]{1,25})\]\s*(.+)$/);if(m)return {ko:clean(m[1]),en:/^[A-Za-z0-9 .&'’\-]+$/.test(m[1])?clean(m[1]):"",name:clean(m[2])};
  const known=(typeof BR!=="undefined"?BR.brands:[]).flatMap(b=>[b.name,...(b.aka||[])]).filter(Boolean).sort((a,b)=>b.length-a.length);
  for(const k of known)if(nm.toLowerCase().startsWith(k.toLowerCase()+" "))return {ko:k,en:/^[A-Za-z0-9 .&'’\-]+$/.test(k)?k:"",name:clean(nm.slice(k.length))};
  return {ko:"",en:"",name:nm}}
function officialFromBR(b,confirmed){if(typeof BR==="undefined")return "";const keys=[b.ko,b.en].filter(Boolean);const x=BR.brands.find(r=>[r.name,...(r.aka||[])].some(n=>n&&keys.some(k=>brKey(k)===brKey(n))));
  if(!x)return "";const ls=(x.links||[]).filter(l=>!confirmed||!l.auto);const l=ls.find(l=>/공식/.test(l.label||""))||ls[0];return l?originOf(l.url):""}
const OFF_EV={};
/* ---------- 미리 넣어 둔 브랜드 목록(brands-seed.js) ----------
   한글 · 영문 · 다른 이름 → 공식몰 주소. 처음 쓸 때 그 주소가 정말 그 브랜드 쇼핑몰인지 첫 화면을 한 번 열어 확인하고,
   맞으면 내 브랜드 목록에 '공식몰'로 기억해요 (틀리면 안 써요) */
function seedFind(b){const S=window.BRAND_SEED||[];const keys=[b.ko,b.en,...(b.ens||[])].filter(Boolean).map(brKey);if(!keys.length)return null;
  for(const r of S){const names=[r[0],r[1],...(r[3]||[])].filter(Boolean).map(brKey);if(names.some(n=>keys.includes(n)))return {ko:r[0],en:r[1],url:r[2],aka:r[3]||[]}}return null}
/* 캡처 글자 안에서 아는 브랜드 찾기 (긴 이름부터 · 2글자 이하 영문은 오인이 많아 빼요) */
function seedBrandIn(text){const S=window.BRAND_SEED||[];const T=" "+String(text||"").toLowerCase().replace(/\s+/g," ")+" ";const TK=T.replace(/\s/g,"");let best=null;
  for(const r of S)for(const n of [r[0],r[1],...(r[3]||[])].filter(Boolean)){const k=String(n).toLowerCase();if(/^[a-z0-9 .&'-]+$/.test(k)&&k.replace(/[^a-z0-9]/g,"").length<3)continue;
    const kk=k.replace(/\s/g,"");if(/[가-힣]/.test(k)&&kk.length<2)continue;
    const hit=/[가-힣]/.test(k)?(kk.length<=2?new RegExp("(^|[^가-힣])"+kk+"([^가-힣]|$)").test(T):TK.includes(kk)):new RegExp("(^|[^a-z0-9])"+k.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"([^a-z0-9]|$)").test(T);
    if(hit&&(!best||k.length>best.len))best={ko:r[0],en:r[1],url:r[2],len:k.length}}return best}
async function seedOfficial(b){const e=seedFind(b);if(!e||!e.url)return "";const o=originOf(e.url);if(!o||noFetch(o))return "";
  let ok={};try{ok=JSON.parse(localStorage.getItem("archive-seedok")||"{}")}catch(x){}
  if(ok[o]===false)return "";
  if(ok[o]!==true){let good=false;try{const html=await getText(o+"/");const d=new DOMParser().parseFromString(html,"text/html");
      const t=(meta(d,"og:site_name","og:title")+" "+(d.title||"")+" "+((d.querySelector('meta[name="description"]')||{}).content||"")).toLowerCase().replace(/[^a-z0-9가-힣]/g,"");
      good=[e.en,e.ko,...(e.aka||[])].filter(Boolean).some(n=>{const k=String(n).toLowerCase().replace(/[^a-z0-9가-힣]/g,"");return k.length>=2&&t.includes(k)})}catch(x){good=null}
    if(good===null)return o; /* 잠깐 안 열리면 이번엔 후보로만 */
    try{ok=JSON.parse(localStorage.getItem("archive-seedok")||"{}")}catch(x){}ok[o]=good;try{localStorage.setItem("archive-seedok",JSON.stringify(ok))}catch(x){}if(!good){devLog({k:"warn",host:new URL(o).hostname,msg:"브랜드 목록 주소가 맞지 않음 · "+(e.en||e.ko)});return ""}}
  OFF_EV[o]="미리 넣어 둔 브랜드 목록 · 첫 화면 확인";rememberOfficial({ko:b.ko||e.ko,en:b.en||e.en},o,false);return o}
window.archiveSeed={seedFind,seedBrandIn,seedOfficial};
async function guessOfficial(b,strict){if(!b.en)return "";const slug=b.en.toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]/g,"");if(slug.length<(strict?5:3))return "";
  const cands=[`https://${slug}.co.kr`,`https://www.${slug}.co.kr`,`https://${slug}.com`,`https://www.${slug}.com`,`https://${slug}.kr`,`https://${slug}official.com`,`https://${slug}-official.com`,`https://www.${slug}-official.com`,`https://www.${slug}.co.uk`,`https://${slug}.jp`,`https://www.${slug}.net`];
  /* strict: 캡처에서 주운 영어 조각(예: ack)이면 한글 브랜드 이름까지 사이트에 있어야 인정 */
  const want=(strict&&b.ko?[b.ko]:[b.en,b.ko]).filter(Boolean).map(x=>x.toLowerCase().replace(/\s+/g,""));
  const one=async u=>{const html=await getText(u+"/");const d=new DOMParser().parseFromString(html,"text/html");const nm=clean(meta(d,"og:site_name","og:title")||d.title||"");const t=(meta(d,"og:site_name","og:title")+" "+(d.title||"")).toLowerCase().replace(/\s+/g,"");
    if(!want.some(w=>t.includes(w)))throw new Error("다른 사이트");
    /* 물건을 파는 쇼핑몰인지 (장바구니 · 상품 목록 흔적) */
    if(!/cafe24|shopify|imweb|sixshop|godomall|makeshop|smartstore|장바구니|add[ _-]?to[ _-]?cart|\/cart\b|\/basket|\/product[s]?\/|\/goods\//i.test(html))throw new Error("쇼핑몰 아님");
    OFF_EV[u]="사이트 이름: "+(nm.slice(0,40)||"?")+" · 쇼핑몰 확인";return u};
  return await Promise.race([Promise.any(cands.map(one)).catch(()=>""),new Promise(r=>setTimeout(()=>r(""),6000))])}
/* 공식몰을 못 찾았을 때: 화면 안에서 주소를 받아요 (한 번 넣으면 그 브랜드는 다음부터 기억) */
function askOfficialUrl(b){const st=$("fetchStatus");const nm=b.ko||b.en;
  return new Promise(done=>{
    st.innerHTML=`<b>${escH(nm)}</b> 공식몰 주소를 자동으로 못 찾았어요. 주소를 한 번만 넣어 주면 다음부터는 이 브랜드는 바로 찾아요.
      <div class="offask"><input id="offUrl" type="url" inputmode="url" placeholder="예: brand.example.com" aria-label="공식몰 주소"><button type="button" id="offUrlGo">찾기</button></div>
      <button type="button" class="altshop" id="offWeb">🌐 웹에서 '${escH(nm)} 공식몰' 검색하기</button> · <button type="button" class="altshop" id="offSkip">건너뛰기</button>`;
    const fin=v=>{document.removeEventListener("click",h,true);done(v)};
    const h=e=>{const t=e.target;
      if(t.closest("#offWeb")){window.open("https://www.google.com/search?q="+encodeURIComponent(nm+" 공식몰"),"_blank","noopener");return}
      if(t.closest("#offSkip")){fin("");return}
      if(t.closest("#offUrlGo")){const u=($("offUrl").value||"").trim();if(!u){$("offUrl").focus();return}const o=originOf(/^https?:/.test(u)?u:"https://"+u);if(!o){toast("주소를 다시 확인해 주세요");return}fin(o)}};
    document.addEventListener("click",h,true);setTimeout(()=>{const i=$("offUrl");if(i)i.focus()},150)})}
function rememberOfficial(b,o,auto){if(typeof BR==="undefined"||!o)return;const nm=b.ko||b.en;let x=brFind(BR.brands,nm)||(b.en&&brFind(BR.brands,b.en));
  if(!x){x={id:"b"+Date.now().toString(36),name:nm,sub:"",links:[],shops:[],aka:[]};BR.brands.push(x)}x.aka=x.aka||[];if(b.en&&brKey(b.en)!==brKey(x.name)&&!x.aka.some(a=>brKey(a)===brKey(b.en)))x.aka.push(b.en);
  x.links=x.links||[];if(!x.links.some(l=>originOf(l.url)===o))x.links.unshift(auto?{label:"공식몰",url:o+"/",auto:true,ev:OFF_EV[o]||""}:{label:"공식몰",url:o+"/"});saveBR();return x}
/* 후보 근거 더하기: 그 사이트에서 이 상품이 검색되면 */
function offEvAdd(o,txt){try{for(const x of BR.brands)for(const l of (x.links||[]))if(l.auto&&originOf(l.url)===o&&!(l.ev||"").includes(txt)){l.ev=(l.ev?l.ev+" · ":"")+txt}saveBR()}catch(e){}}
async function verifyCand(x,o){try{const it=ITEMS.find(i=>brKey(i.brand||"")===brKey(x.name)||(x.aka||[]).some(a=>brKey(a)===brKey(i.brand||"")));if(!it||!it.name)return;
  const q=shortQuery(it.name,it.brand)||it.name;for(const c of await searchShop(o,q)){if(Math.max(simName(it.name,c.name),simName(q,c.name))>=0.45){offEvAdd(o,"이 상품도 있어요: "+clean(c.name).slice(0,30));return}}}catch(e){}}
async function toOfficial(raw,nm,preset){const st=$("fetchStatus");const b=preset||splitBrand(nm);
  if(b.ko&&!$("fBrand").value)$("fBrand").value=b.ko;
  if(b.name&&b.name!==nm&&$("fName").value===nm)$("fName").value=b.name;
  if(!b.ko&&!b.en)return;
  st.innerHTML=`<span class="spin"></span>${escH(b.ko||b.en)} 공식몰 찾는 중…`;
  let o=officialFromBR(b);if(!o)o=await seedOfficial(b);if(!o)o=await guessOfficial(b);
  for(const en of (b.ens||[])){if(o)break;if(!en||brKey(en)===brKey(b.en||""))continue;o=officialFromBR({en})||await guessOfficial({en,ko:b.ko},true)}
  if(o&&noFetch(o)){st.textContent=`${b.ko||b.en} 공식몰도 약관상 앱이 읽을 수 없어요 · 상품 화면을 캡처해서 공유하면 이름 · 가격 · 사진을 넣어요`;return}
  let typed=false;if(!o){o=await askOfficialUrl(b);typed=!!o}
  if(!o||noFetch(o)){st.textContent=`링크와 이름만 넣었어요 · ${b.ko||b.en} 공식몰을 못 찾았어요 · 사진은 캡처해서 추가해 주세요`;return}
  const _fromBR=officialFromBR(b)===o;const _conf=typed||officialFromBR(b,true)===o;if(!_fromBR||typed)rememberOfficial(b,o,!typed);const OFFW=_conf?"공식몰":"공식몰 후보";
  st.innerHTML=`<span class="spin"></span>${escH(b.ko||b.en)} 공식몰 약관 확인 중…`;const t=await termsOf(o);
  if(t&&t.result==="ban"){st.textContent=`${b.ko||b.en} 공식몰은 약관에서 자동 수집을 금지해서 가져오지 않았어요 · 링크와 이름만 저장했어요`;return}
  st.innerHTML=`<span class="spin"></span>${escH(b.ko||b.en)} 공식몰에서 같은 상품 찾는 중…`;
  const base=String(b.name||"").replace(/\[.*?\]|\(.*?\)/g," ").replace(/\s+/g," ").trim();const tk=toks(base).filter(w=>!toks(b.ko||"").includes(w));
  const qs=[...new Set([shortQuery(b.name,b.ko)||normN(b.name),base,tk.slice(0,2).join(" "),tk.join(""),...(raw.match(/[A-Za-z][A-Za-z0-9 \-]{6,}/g)||[]).map(x=>x.trim())].filter(x=>x&&x.length>=2))];let best=null;const tried=[];
  for(const q of qs){let list=[];try{list=await searchShop(o,q)}catch(e){}tried.push(q+":"+list.length);for(const c of list){const sc=Math.max(simName(b.name,c.name),simName(q,c.name));if(sc>=0.45&&(!best||sc>best.score))best={...c,score:sc}}if(best)break}
  if(!best){devLog({k:"fail",host:new URL(o).hostname,msg:"공식몰 검색: "+tried.join(" / ")});
    st.innerHTML=`${escH(b.ko||b.en)} 공식몰에서 같은 상품을 자동으로 못 찾았어요.<br>`+offPickBtn(o,b.name||nm,b.ko||b.en);return}
  if(!_conf)offEvAdd(o,"이 상품도 있어요: "+clean(best.name||"").slice(0,30));
  $("fLink").value=best.url;await realFetch();
  const cur=$("fetchStatus").textContent;$("fetchStatus").textContent=`${OFFW}(${new URL(o).hostname.replace(/^www\./,"")})에서 가져왔어요${_conf?"":" · 브랜드 관리에서 맞는지 확인해 주세요"} · `+cur.replace(/^✓\s*/,"")}
/* 화면 없이 공식몰에서 같은 상품 찾기 (PC에서 캡처로 담은 옷을 폰이 채울 때) — {url,conf} 또는 null · 묻는 창 없음 */
async function findOfficialUrl(b){if(!b.ko&&!b.en)return null;
  /* 후보 공식몰을 차례로: 내가 넣은 브랜드 → 미리 넣은 브랜드 목록 → 주소 추측 → 캡처의 다른 영어 이름
     한 곳에서 상품을 못 찾으면(0개) 다음 후보로 · 끝까지 없으면 null(공식몰 못 찾음) */
  const tried=new Set();
  const base=String(b.name||"").replace(/\[.*?\]|\(.*?\)/g," ").replace(/\s+/g," ").trim();const tk=toks(base).filter(w=>!toks(b.ko||"").includes(w));
  const qs=[...new Set([shortQuery(b.name,b.ko)||normN(b.name),base,tk.slice(0,2).join(" "),tk.join("")].filter(x=>x&&x.length>=2))];
  const tryHome=async o=>{if(!o||noFetch(o)||tried.has(o))return null;tried.add(o);
    const t=await termsOf(o);if(t&&t.result==="ban")return null;
    let best=null;for(const q of qs){let list=[];try{list=await searchShop(o,q)}catch(e){}for(const c of list){const sc=Math.max(simName(b.name,c.name),simName(q,c.name));if(sc>=0.45&&(!best||sc>best.score))best={...c,score:sc}}if(best)break}
    return best?{url:best.url,conf:officialFromBR(b,true)===o,home:o}:null};
  const steps=[()=>officialFromBR(b),()=>seedOfficial(b),()=>guessOfficial(b),...(b.ens||[]).filter(en=>en&&brKey(en)!==brKey(b.en||"")).map(en=>async()=>officialFromBR({en})||await guessOfficial({en,ko:b.ko},true))];
  for(const st of steps){let o="";try{o=await st()}catch(e){}const r=await tryHome(o);if(r)return r}
  return null}
window.archiveOfficial={splitBrand,guessOfficial,toOfficial,searchShop,simName,findOfficialUrl};
/* 큰 플랫폼 링크만 있고 이름이 없던 기록: 이름(브랜드)을 적고 칸을 벗어나면 공식몰을 찾아요 (같은 이름은 한 번만) */
{let lastQ="";document.addEventListener("focusout",e=>{if(!NATIVE||!/^(fName|fBrand)$/.test(e.target.id||""))return;if(!rec.classList.contains("on"))return;
  const nm=($("fName").value||"").trim(),br=($("fBrand").value||"").trim();if(!nm||nameBlank()||nm.length<3)return;
  if(!recSellers.length||!recSellers.every(x=>noFetch(x.url||"")))return;const q=br+"|"+nm;if(q===lastQ)return;lastQ=q;
  setTimeout(()=>toOfficial(nm,nm,{...splitBrand(nm),...(br?{ko:br}:{}),name:nm}).catch(()=>{}),50)})}

/* 자동으로 못 찾으면: 공식몰 안에서 검색한 화면(구글 site: 검색)을 열고, 사용자가 상품을 골라 공유 → 아카이브 */
function offPickUrl(o,name,brand){let host=o;try{host=new URL(o).hostname.replace(/^www\./,"")}catch(e){}const q=(shortQuery(name||"",brand||"")||String(name||"")).trim();
  return "https://www.google.com/search?q="+encodeURIComponent("site:"+host+" "+q)}
function offPickBtn(o,name,brand){const host=(()=>{try{return new URL(o).hostname.replace(/^www\./,"")}catch(e){return o}})();
  return `<button type="button" class="altgo offpick" data-offpick="${escH(offPickUrl(o,name,brand))}" style="margin-top:8px">🔎 ${escH(host)}에서 직접 고르기</button><br><small>상품을 열고 <b>공유 → 아카이브</b>를 누르면 이 기록에 공식몰 사진 · 가격 · 재고 · 사이즈표가 채워져요</small>`}
document.addEventListener("click",e=>{const b=e.target.closest("[data-offpick]");if(!b)return;e.preventDefault();const id=b.dataset.pickid;if(id)window.__pickFor={id,at:Date.now()};window.open(safeHref(b.dataset.offpick),"_blank","noopener")});
/* 무신사 링크만 붙여넣었을 때: 브랜드 · 이름을 적으면 공식몰에서 찾기 */
function askOfficial(){const st=$("fetchStatus");
  const _sn=noFetchShop(($("fLink")||{}).value||"")||(recSellers.map(x=>noFetchShop(x.url)).filter(Boolean).pop())||"이 쇼핑몰";st.innerHTML=`<b>${_sn}가 링크만 보내서 상품 이름을 몰라요.</b><br>이 화면 그대로 두고 ${_sn}에서 상품 화면을 <b>캡처 → 공유 → 아카이브</b>하면 이 기록에 합쳐서 공식몰을 찾아요.<br><small>브랜드와 이름을 직접 적고 아래 버튼을 눌러도 돼요.</small><br><button type="button" class="altgo" id="offGo" style="margin-top:8px">🔎 공식몰에서 찾기</button>`;
  setTimeout(()=>{if(!$("fBrand").value)$("fBrand").focus();else if(nameBlank())$("fName").focus()},100)}
document.addEventListener("click",e=>{if(!e.target.closest("#offGo"))return;const br=$("fBrand").value.trim(),nm=$("fName").value.trim();
  if(!br||!nm){toast("브랜드와 이름을 먼저 적어 주세요");(!br?$("fBrand"):$("fName")).focus();return}
  if(!NATIVE){toast("공식몰 찾기는 폰 앱에서 돼요");return}
  const en=/^[A-Za-z0-9 .&'’\-]+$/.test(br)?br:"";const kno=(typeof BR!=="undefined")?BR.brands.find(r=>[r.name,...(r.aka||[])].some(n=>n&&brKey(n)===brKey(br))):null;
  const alias=kno?[kno.name,...(kno.aka||[])].find(n=>/^[A-Za-z0-9 .&'’\-]+$/.test(n||"")):"";
  toOfficial(nm,`${br}${(en||alias)&&(en||alias)!==br?"("+(en||alias)+")":(en?"":"")} ${nm}`,{ko:br,en:en||alias||"",name:nm})});
/* 갖고 싶은 순위: 기본 1~3순위, ＋로 칸을 늘려요 (최대 10) */
function prioMaxSet(){return Math.min(10,Math.max(3,+(localStorage.getItem("archive-prio-max")||3)))}
function prioList(sel){const m=Math.max(prioMaxSet(),sel||0);return Array.from({length:m},(_,i)=>i+1)}
function setPrioMax(n){localStorage.setItem("archive-prio-max",String(Math.min(10,Math.max(3,n))))}
function renderFormPrio(sel){const box=$("fPrio");if(!box)return;const cur=sel||+((box.querySelector("[aria-pressed=true]")||{dataset:{p:0}}).dataset.p)||3;
  box.innerHTML=prioList(cur).map(n=>`<button type="button" data-p="${n}" aria-pressed="${n===cur}">${n}</button>`).join("")+`<button type="button" data-p-add aria-label="순위 칸 더하기">＋</button>`+(prioMaxSet()>3?`<button type="button" data-p-del aria-label="순위 칸 줄이기">−</button>`:"")}
document.addEventListener("click",e=>{const b=e.target.closest("#fPrio [data-p-add],#fPrio [data-p-del]");if(b){e.stopImmediatePropagation();const sel=+((document.querySelector("#fPrio [data-p][aria-pressed=true]")||{dataset:{p:0}}).dataset.p);
    if(b.hasAttribute("data-p-add")){if(prioMaxSet()>=10){toast("순위는 10순위까지 만들 수 있어요");return}setPrioMax(prioMaxSet()+1)}else{const m=prioMaxSet();if(ITEMS.some(x=>x.kind==="wish"&&prioNum(x.priority)===m)){toast(`${m}순위인 옷이 있어서 줄일 수 없어요`);return}setPrioMax(m-1)}
    renderFormPrio(Math.min(sel,prioMaxSet())||0);return}
  const d=e.target.closest("[data-pp-add],[data-pp-del]");if(!d)return;e.stopImmediatePropagation();const it=ITEMS.find(x=>x.id===dtId);
  if(d.hasAttribute("data-pp-add")){if(prioMaxSet()>=10){toast("순위는 10순위까지 만들 수 있어요");return}setPrioMax(prioMaxSet()+1);if(it)dtSave(it,`${prioMaxSet()}순위 칸을 만들었어요`)}
  else{const m=prioMaxSet();if(ITEMS.some(x=>x.kind==="wish"&&prioNum(x.priority)===m)){toast(`${m}순위인 옷이 있어서 줄일 수 없어요`);return}setPrioMax(m-1);if(it)dtSave(it,"순위 칸을 줄였어요")}},true);
if(typeof openRec==="function"){const _or2=openRec;openRec=function(){const r=_or2.apply(this,arguments);renderFormPrio(3);return r};window.openRec=openRec}
document.addEventListener("click",e=>{if(!e.target.closest("#dtEdit"))return;const id=dtId;setTimeout(()=>{const it=ITEMS.find(x=>x.id===id);if(it&&it.kind==="wish")renderFormPrio(prioNum(it.priority))},0)});
setTimeout(()=>renderFormPrio(3),0);
/* 목록 제목(위시리스트 등)이 줄바꿈되지 않게 칸에 맞춰 글자 크기를 줄여요 */
function fitTitle(){const n=$("catName");if(!n)return;n.style.fontSize="";let fs=parseFloat(getComputedStyle(n).fontSize)||32;let k=0;
  while(n.scrollWidth>n.clientWidth+1&&fs>18&&k++<20){fs-=1.5;n.style.fontSize=fs+"px"}}
{const n=$("catName");if(n){new MutationObserver(()=>requestAnimationFrame(fitTitle)).observe(n,{childList:true,characterData:true,subtree:true});window.addEventListener("resize",()=>requestAnimationFrame(fitTitle));setTimeout(fitTitle,500)}}
/* 기록 화면에서 직접 올린 사진도 캡처처럼 글자를 읽을 수 있게 */
document.addEventListener("change",e=>{if(e.target.id!=="recPhoto")return;setTimeout(()=>{if(!OCR||!/^data:image/.test(recPhotoUrl||""))return;const st=$("fetchStatus");if(!st)return;
  const old=$("readShotBtn");if(old)old.remove();const b=document.createElement("button");b.type="button";b.id="readShotBtn";b.className="altgo";b.style.marginTop="8px";
  b.textContent="📷 이 사진에서 글자 읽기 (쇼핑 앱 캡처라면)";st.appendChild(b)},700)});
document.addEventListener("click",e=>{const b=e.target.closest("#readShotBtn");if(!b)return;const img=recPhotoUrl;b.remove();if(img)fromShot(img)});
/* 브랜드 · 편집샵: 링크 없는 브랜드의 공식몰 찾기 (누를 때만 · 브랜드 첫 화면만 열어 이름이 맞는지 확인) */
if(typeof renderBR==="function"){const _rb=renderBR;renderBR=function(){const r=_rb.apply(this,arguments);try{if(BR.tab!=="brand")return r;
    const none=BR.brands.filter(x=>!(x.links||[]).length);
    document.querySelectorAll("#brBody .brcard").forEach(c=>{const x=BR.brands.find(b=>b.id===c.dataset.id);if(!x||(x.links||[]).length)return;const nl=c.querySelector(".nolink");
      if(nl&&!c.querySelector("[data-brfind]"))nl.insertAdjacentHTML("afterend",`<div class="brfind"><button type="button" class="altgo" data-brfind>🔎 공식몰 자동 찾기</button><button type="button" class="altshop" data-brweb>🌐 웹에서 찾기</button></div>`)});
    document.querySelectorAll("#brBody .brcard").forEach(c=>{const x=BR.brands.find(b=>b.id===c.dataset.id);if(!x)return;const rows=c.querySelectorAll(".brl");
      (x.links||[]).forEach((l,li)=>{if(!l.auto||!rows[li])return;const sp=rows[li].querySelector("a span");if(sp)sp.textContent="공식몰 후보 ↗";rows[li].classList.add("cand");
        rows[li].insertAdjacentHTML("afterend",`<div class="brcand"><small>앱이 자동으로 찾은 주소예요${l.ev?" · "+escH(l.ev):""}</small><div><button type="button" class="ok" data-brlok="${li}">✓ 맞아요</button><button type="button" data-brldel="${li}">✕ 아니에요</button></div></div>`)})});
    const tabs=document.querySelector("#brBody .brtabs");if(tabs&&none.length>1&&!$("brFindAll"))tabs.insertAdjacentHTML("afterend",`<button type="button" class="altgo" id="brFindAll" style="margin:8px 0 4px">🔎 링크 없는 브랜드 ${none.length}개 공식몰 한 번에 찾기</button>`)}catch(e){}return r};window.renderBR=renderBR}
/* 홈 '확인 필요' 한 줄: 확인 안 한 공식몰 후보 · 공식몰 없는 브랜드(내 옷이 있는 것만) */
function renderNeed(){try{const home=$("home");if(!home||typeof BR==="undefined")return;let el=$("needBar");
  const cand=BR.brands.filter(x=>(x.links||[]).some(l=>l.auto)).length;
  const used=new Set(ITEMS.map(i=>brKey(i.brand||"")).filter(Boolean));
  const none=BR.brands.filter(x=>!(x.links||[]).length&&[x.name,...(x.aka||[])].some(n=>used.has(brKey(n||"")))).length;
  if(!cand&&!none){if(el)el.remove();return}
  if(!el){el=document.createElement("button");el.type="button";el.id="needBar";el.className="needbar";const hero=home.querySelector(".hero");if(hero)hero.after(el);else home.prepend(el);el.onclick=()=>{BR.tab="brand";openBR()}}
  el.innerHTML=`<b>확인 필요</b> ${[cand?`공식몰 후보 ${cand}곳 맞는지 확인`:"",none?`공식몰 없는 브랜드 ${none}곳`:""].filter(Boolean).join(" · ")} <span>›</span>`}catch(e){}}
window.renderNeed=renderNeed;
/* 옷만 보기: 단색 배경(흰색 · 회색 촬영)을 지워서 테마 색 위에 옷만 보여요.
   - 모델 사진처럼 배경이 고르지 않으면 원래 사진 그대로
   - 폰이 만들어서(쇼핑몰 사진도 읽을 수 있어서) 동기화로 PC에도 보내요 · PC는 자기 사진만 직접 만들어요 */
function cutoutFrom(img){const MAX=640;let w=img.naturalWidth,h=img.naturalHeight;if(!w||!h)return null;const sc=Math.min(1,MAX/Math.max(w,h));w=Math.round(w*sc);h=Math.round(h*sc);
  const cv=document.createElement("canvas");cv.width=w;cv.height=h;const cx=cv.getContext("2d",{willReadFrequently:true});cx.drawImage(img,0,0,w,h);
  let id;try{id=cx.getImageData(0,0,w,h)}catch(e){return null}const d=id.data,N=w*h;
  const border=[];for(let x=0;x<w;x++){border.push(x,(h-1)*w+x)}for(let y=0;y<h;y++){border.push(y*w,y*w+w-1)}
  const med=k=>{const a=border.map(i=>d[i*4+k]).sort((p,q)=>p-q);return a[a.length>>1]};const bg=[med(0),med(1),med(2)];
  const dist=i=>Math.abs(d[i*4]-bg[0])+Math.abs(d[i*4+1]-bg[1])+Math.abs(d[i*4+2]-bg[2]);
  /* 결(텍스처) 검사: 스튜디오 배경은 매끈하고, 흰 털 · 니트 · 흰 원단은 결이 있어요 → 결이 있는 흰색은 옷으로 남겨요
     사진 압축 잡티(점 하나하나)는 결로 안 봐요: 주변 5×5 평균으로 봐요 */
  const TM=(()=>{const Y=new Float32Array(N);for(let i=0;i<N;i++)Y[i]=(d[i*4]+d[i*4+1]+d[i*4+2])/3;
    const box=(A,r)=>{const H=new Float32Array(N),O=new Float32Array(N);for(let y=0;y<h;y++){let acc=0;for(let x=-r;x<=r;x++)acc+=A[y*w+Math.min(w-1,Math.max(0,x))];for(let x=0;x<w;x++){H[y*w+x]=acc/(2*r+1);acc+=A[y*w+Math.min(w-1,x+r+1)]-A[y*w+Math.max(0,x-r)]}}
      for(let x=0;x<w;x++){let acc=0;for(let y=-r;y<=r;y++)acc+=H[Math.min(h-1,Math.max(0,y))*w+x];for(let y=0;y<h;y++){O[y*w+x]=acc/(2*r+1);acc+=H[Math.min(h-1,y+r+1)*w+x]-H[Math.max(0,y-r)*w+x]}}return O};
    const M=box(Y,1),A=new Float32Array(N);for(let i=0;i<N;i++)A[i]=Math.abs(Y[i]-M[i]);return {T:box(A,2),M}})();
  const T=TM.T,MY=TM.M;const smooth=i=>T[i]<3.6;
  const chromaClose=j=>{const r=d[j*4],g=d[j*4+1],b=d[j*4+2];return Math.abs((r-g)-(bg[0]-bg[1]))+Math.abs((g-b)-(bg[1]-bg[2]))<14};
  const isBg=i=>{const dd=dist(i);return dd<18||(dd<48&&smooth(i)&&chromaClose(i))};
  /* 조명 때문에 배경이 위아래로 조금씩 어두워져도(그라데이션) 옆 칸과 거의 같고 매끈하면 배경으로 이어가요 */
  const near2=(i,j)=>Math.abs(MY[i]-MY[j])*3; /* 잡티를 고른 밝기로 비교 */
  const lowC=i=>Math.max(d[i*4],d[i*4+1],d[i*4+2])-Math.min(d[i*4],d[i*4+1],d[i*4+2])<28;
  /* 그라데이션으로 이어 갈 때는 배경과 '색 기운'이 같아야 해요 (회색 배경 → 회색만) · 크림 · 베이지처럼 따뜻한 밝은 옷은 배경으로 안 먹어요 */
  const grow=(i,j)=>isBg(j)||(smooth(j)&&lowC(j)&&chromaClose(j)&&dist(j)<110&&near2(i,j)<12);
  const TOL=48;let near=0;for(const i of border)if(dist(i)<TOL||(smooth(i)&&lowC(i)&&dist(i)<110))near++;if(near/border.length<0.88){window.__cutWhy="border "+(near/border.length).toFixed(2);return null} /* 배경이 고르지 않으면 그대로 */
  const mask=new Uint8Array(N),st=new Int32Array(N);let sp=0;for(const i of border)if(!mask[i]&&(isBg(i)||(smooth(i)&&lowC(i)&&dist(i)<110))){mask[i]=1;st[sp++]=i}
  while(sp){const i=st[--sp],x=i%w;const nb=[x>0?i-1:-1,x<w-1?i+1:-1,i-w,i+w];for(const j of nb)if(j>=0&&j<N&&!mask[j]&&grow(i,j)){mask[j]=1;st[sp++]=j}}
  /* 바닥 그림자(배경보다 조금 어두운 회색)도 배경에 붙어 있으면 지워요 · 색이 있거나 진한 부분(옷)은 남겨요 */
  {const bl=(bg[0]+bg[1]+bg[2])/3;if(bl>150){const sh=i=>{const r=d[i*4],g=d[i*4+1],b=d[i*4+2];const l=(r+g+b)/3;return Math.max(r,g,b)-Math.min(r,g,b)<20&&l>bl-75&&l<=bl+10&&smooth(i)};/* 그림자는 매끈해요 · 결이 있는 회색 · 흰색은 옷 */
    for(let i=0;i<N;i++)if(mask[i])st[sp++]=i;
    while(sp){const i=st[--sp],x=i%w;const nb=[x>0?i-1:-1,x<w-1?i+1:-1,i-w,i+w];for(const j of nb)if(j>=0&&j<N&&!mask[j]&&sh(j)){mask[j]=1;st[sp++]=j}}}}
  /* 품질 검사: 옷 조각이 자잘하게 흩어지면(흰 털 · 흰 원단이 먹힌 경우) 원래 사진 그대로, 몇 개 안 되는 점은 지워요 */
  {const lab=new Int32Array(N).fill(-1),sizes=[];let big=0;
    for(let i=0;i<N;i++)if(!mask[i]&&lab[i]<0){const id=sizes.length;let n=0;lab[i]=id;st[sp++]=i;while(sp){const k=st[--sp];n++;const x=k%w;const nb=[x>0?k-1:-1,x<w-1?k+1:-1,k-w,k+w];for(const j of nb)if(j>=0&&j<N&&!mask[j]&&lab[j]<0){lab[j]=id;st[sp++]=j}}sizes.push(n);if(n>big)big=n}
    const tiny=sizes.map((n,id)=>[n,id]).filter(([n])=>n<big*0.02);const tinyArea=tiny.reduce((a,[n])=>a+n,0);
    if(tinyArea>big*0.08){window.__cutWhy="frag "+tiny.length+" "+tinyArea+" "+big;return null} /* 옷이 여러 조각으로 크게 갈라졌을 때만 포기 · 잡티 점은 아래에서 지워요 */
    if(tiny.length){const kill=new Set(tiny.map(([,id])=>id));for(let i=0;i<N;i++)if(!mask[i]&&kill.has(lab[i]))mask[i]=1}}
  let fg=0,x0=w,y0=h,x1=0,y1=0;for(let i=0;i<N;i++)if(!mask[i]){fg++;const x=i%w,y=(i/w)|0;if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
  if(fg<N*0.04||fg>N*0.96){window.__cutWhy="fg "+fg/N;return null}
  for(let i=0;i<N;i++){if(mask[i]){d[i*4+3]=0;continue}const x=i%w;const edge=(x>0&&mask[i-1])||(x<w-1&&mask[i+1])||(i>=w&&mask[i-w])||(i<N-w&&mask[i+w]);if(edge)d[i*4+3]=150}
  cx.putImageData(id,0,0);const m=Math.round(Math.max(x1-x0,y1-y0)*0.04);x0=Math.max(0,x0-m);y0=Math.max(0,y0-m);x1=Math.min(w-1,x1+m);y1=Math.min(h-1,y1+m);
  const out=document.createElement("canvas");out.width=x1-x0+1;out.height=y1-y0+1;out.getContext("2d").drawImage(cv,x0,y0,out.width,out.height,0,0,out.width,out.height);
  return out.toDataURL("image/png")}
async function photoData(u){if(!u)return null;if(u.startsWith("data:"))return u;if(u.startsWith("idb:"))return null;if(!NATIVE)return null;try{return await blobToDataURL(await getImageBlob(u))}catch(e){return null}}
let cutBusy=false;
async function makeCutouts(){if(cutBusy||(typeof cutOn==="function"&&!cutOn()))return;cutBusy=true;let n=0;
  try{for(const it of ITEMS){const src=it.photo;if(!src||String(src).startsWith("idb:"))continue;const sig="c4:"+hashStr(String(src).slice(0,200)+String(src).length);
      if(it.cutOf===sig)continue;if(!NATIVE&&!String(src).startsWith("data:"))continue;
      const data=await photoData(src);if(!data)continue;
      const img=await new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>ok(null);i.src=data});if(!img)continue;
      const c=cutoutFrom(img);it.cutOf=sig;if(c)it.cut=c;else delete it.cut;it.upd=Date.now();n++;await new Promise(r=>setTimeout(r,30))}}
  finally{cutBusy=false}
  if(n){await persistAll();if(typeof renderPins==="function")renderPins();if(G.on)try{await syncNow(false)}catch(e){}}}
window.archiveCutout={cutoutFrom,makeCutouts};
setTimeout(makeCutouts,6000);setInterval(makeCutouts,180000);
if(window.ARCHIVE_WEB){document.addEventListener("click",e=>{if(!e.target.closest("#recSave"))return;const u=window.__fillPending;if(!u)return;window.__fillPending=null;
  setTimeout(async()=>{const it=ITEMS.find(x=>(x.sellers||[]).some(s=>s.url===u));if(!it)return;it.fillPending=true;it.pcAdd=true;it.upd=Date.now();await persistAll();if(G.on)try{await syncNow(false)}catch(e){}},500)},true)}
/* 폰: PC 홈페이지에서 링크로 담은 옷을 채워요 (사진 · 이름 · 가격 · 재고 · 사이즈표) */
let fillBusy=false;
/* PC에서 캡처로 담은 옷: 폰이 공식몰을 찾아 판매처로 붙이고 빈 칸 · 사진을 채워요 (옷마다 한 번만 시도) */
async function fillFindOfficial(){if(!NATIVE)return 0;let n=0;
  for(const it of ITEMS.filter(x=>x.findOff).slice(0,5)){const f=it.findOff;delete it.findOff;it.upd=Date.now();
    let r=null;try{r=await findOfficialUrl({ko:f.ko||it.brand||"",en:f.en||"",ens:f.ens||[],name:f.name||it.name})}catch(e){}
    if(!r){it.offMiss=true;devLog({k:"warn",host:"PC 캡처",msg:"공식몰 못 찾음 · "+String(it.name||"").slice(0,30)});continue}
    let host="";try{host=new URL(r.home).hostname.replace(/^www\./,"")}catch(e){}
    it.sellers=it.sellers||[];if(!it.sellers.some(x=>x.url===r.url))it.sellers.unshift({shop:host,url:r.url,auto:!r.conf});
    const shot=it.photoIsShot?it.photo:null;if(shot){it.photo="";delete it.photoIsShot}
    try{const P2=await readProduct(r.url);fillBlanks(it,P2,it.sellers[0]);await fillMore(it,P2,r.url)}catch(e){}
    try{await refreshItem(it,true)}catch(e){}
    if(shot){if(!it.photo)it.photo=shot;else{it.photos=it.photos||[];if(!it.photos.includes(shot))it.photos.push(shot)}}
    n++}
  if(n){await persistAll();if(typeof renderPins==="function")renderPins();toast(`PC에서 캡처로 담은 옷 ${n}개를 공식몰에서 채웠어요`);if(G.on)try{await syncNow(false)}catch(e){}}return n}
/* 사진 여러 장 · 사이즈표까지: 폰에서 링크로 넣을 때처럼 (PC에서 담은 옷 · 캡처로 담아 공식몰을 찾은 옷)
   사진은 최대 8장을 기기에 저장(쇼핑몰 주소가 바뀌어도 안 깨지게) · 사이즈표는 페이지 → 상세 이미지 → 사이즈 옵션 순서 */
async function fillMore(it,P,url){
  try{const imgs=(P.images||[]).slice(0,9);const urlPhoto=!it.photo||/^https?:/.test(it.photo);
    if(imgs.length&&!(it.photos||[]).length&&(urlPhoto||imgs.length>1)){const src=urlPhoto?imgs:imgs.slice(1);const got=[];for(const u of src){try{const d=await imageAsDataURL(u,1600);if(d)got.push(d)}catch(e){}}
      if(got.length){if(urlPhoto){it.photo=got[0];it.photos=got.slice(1)}else it.photos=got;it.upd=Date.now()}}}catch(e){}
  try{if(chartDue(it)){const pre={};if(url)pre[url]=P;await fillChart(it,()=>{},[],pre)}}catch(e){}}
/* PC에서 담은 옷 채우기: 실패하면 10분 → 1시간 → 6시간 뒤 다시, 3번 실패하면 멈추고 주황 점(채우기 실패) · '지금 확인'으로 다시 */
const FILL_WAIT=[10*60e3,60*60e3,6*60*60e3];
function fillTries(){try{return JSON.parse(localStorage.getItem("archive-filltry")||"{}")}catch(e){return {}}}
function fillTrySave(o){try{localStorage.setItem("archive-filltry",JSON.stringify(o))}catch(e){}}
function fillFailed(it,e){if(e&&e.paused)return false;const o=fillTries(),k=String(it.id),t=o[k]||{n:0};t.n++;t.next=Date.now()+(FILL_WAIT[t.n-1]||FILL_WAIT[2]);o[k]=t;fillTrySave(o);
  if(t.n>=3){it.fillPending=false;it.fillFail=true;it.upd=Date.now();delete o[k];fillTrySave(o);return true}return false}
function fillDue(it){const t=fillTries()[String(it.id)];return !t||Date.now()>=t.next}
function fillOk(it){const o=fillTries();if(o[String(it.id)]){delete o[String(it.id)];fillTrySave(o)}if(it.fillFail){delete it.fillFail;it.upd=Date.now()}}
window.archiveFillTry={fillFailed,fillDue,fillOk};
async function fillPendingItems(){if(!NATIVE||fillBusy)return;const list=ITEMS.filter(x=>x.fillPending&&fillDue(x));if(!list.length)return;fillBusy=true;let n=0,gaveUp=0;
  try{for(const it of list){try{await fixShortSellers(it)}catch(e){}const s=(it.sellers||[]).find(x=>/^https?:/.test(x.url||"")&&!noFetch(x.url));if(!s){it.fillPending=false;continue}
    try{const P=await readProduct(s.url);
      fillBlanks(it,P,s);
      await fillMore(it,P,s.url);
      await refreshItem(it,true);it.fillPending=false;fillOk(it);it.upd=Date.now();n++}catch(e){const first=!fillTries()[String(it.id)];if(fillFailed(it,e))gaveUp++;
        if(first&&!(e&&e.paused))devLog({k:"fail",host:(()=>{try{return new URL(s.url).hostname}catch(_){return ""}})(),url:s.url,msg:"PC에서 담은 옷 채우기 실패: "+String(e&&e.message||e).slice(0,80)})}
    await new Promise(r=>setTimeout(r,1200))}}
  finally{fillBusy=false}
  if(n||gaveUp){await persistAll();if(typeof renderPins==="function")renderPins();if(n)toast(`PC에서 담은 옷 ${n}개를 채웠어요`);if(G.on)try{await syncNow(false)}catch(e){}}}
window.archiveFillPending=fillPendingItems;
if(NATIVE){setTimeout(()=>fillFindOfficial().catch(()=>{}),12000);setInterval(()=>fillFindOfficial().catch(()=>{}),120000);setTimeout(fillPendingItems,9000);setInterval(fillPendingItems,120000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)setTimeout(fillPendingItems,3000)})}
if(window.archiveDesktop||window.ARCHIVE_WEB)document.documentElement.classList.add("pcmode");
/* PC(설치 · 홈페이지): 복사 · 붙여넣기한 링크나 캡처를 '담기' 누르면 뒤에서 채우고 저장까지 (한 번에 하나씩) */
let quickQ=Promise.resolve();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function quickAdd(p,done){
  for(let i=0;i<240&&rec.classList.contains("on");i++)await sleep(500);
  openRec();setKind(p.kind==="arc"?"arc":"wish");
  if(p.type==="url"){if(window.ARCHIVE_WEB){$("fLink").value=p.url;await realFetch()}else await fromShare(p.url)}else if(p.type==="image")await fromShot(p.data);
  {let calm=0;for(let i=0;i<80;i++){await sleep(500);const busy=!!document.querySelector("#fetchStatus .spin");calm=busy?0:calm+1;if(calm>=3)break}}
  if(p.kind!=="arc"&&p.prio){const b=document.querySelector(`#fPrio [data-p="${p.prio}"]`);if(b)b.click()}
  const name=($("fName").value||"").trim();
  if(!name){done({ok:false,msg:"이름을 찾지 못했어요 · 창에서 이어서 적어 주세요"});return}
  /* 카테고리를 못 정했으면 일단 첫 칸에 두고, 나중에 이름이 채워지면 다시 골라요 */
  let guessCat=false;if(!recCat){try{if(typeof autoCat==="function"){catTried="";autoCat()}}catch(e){}if(!recCat){const b=document.querySelector("#cats button[data-c]");if(b){b.click();guessCat=true}}}
  $("recSave").click();await sleep(300);
  const err=($("recErr")&&$("recErr").textContent||"").trim();
  if(guessCat&&!(err&&rec.classList.contains("on"))){const it=ITEMS[ITEMS.length-1]&&ITEMS.find(x=>x.name===name&&!x.catGuess&&Date.now()-(x.upd||x.t||0)<10000)||ITEMS.find(x=>x.name===name);if(it){it.catGuess=true;persistAll()}}
  done(err&&rec.classList.contains("on")?{ok:false,msg:err}:{ok:true,kind:p.kind,name})}
function queueQuick(p,done){quickQ=quickQ.then(()=>quickAdd(p,done)).catch(e=>done({ok:false,msg:String(e&&e.message||e)}))}
window.archiveQuick=queueQuick;
if(window.archiveDesktop)window.archiveDesktop.onQuickAdd(p=>queueQuick(p,r=>window.archiveDesktop.quickDone(r)));
if(window.ARCHIVE_WEB){try{if(!localStorage.getItem("archive-web-hint")){setTimeout(()=>toast("PC 홈페이지 · 쇼핑몰 링크나 캡처를 Ctrl+V로 붙여넣으면 바로 담아요"),2500);localStorage.setItem("archive-web-hint","1")}}catch(e){}}
/* 홈페이지: Ctrl+V로 링크 · 캡처 붙여넣기 → 오른쪽 아래 '담을까요?' */
if(window.ARCHIVE_WEB){
  const bar=document.createElement("div");bar.id="pasteBar";bar.className="pastebar";bar.hidden=true;document.body.appendChild(bar);
  let cur=null,prio=0,timer=null;
  const hide=()=>{bar.hidden=true;cur=null;clearTimeout(timer)};
  const offer=p=>{cur=p;prio=0;clearTimeout(timer);
    bar.innerHTML=`<div class="pb-t">${p.type==="image"?"캡처를 담을까요?":"이 링크를 담을까요?"}</div><div class="pb-u">${p.type==="image"?"캡처에서 브랜드 · 이름 · 가격을 읽어요":escH((()=>{try{const u=new URL(p.url);return u.hostname.replace(/^www\./,"")+u.pathname}catch(e){return p.url}})())}</div>
      <div class="pb-r"><button type="button" class="pb-main" data-pb="wish">위시</button><button type="button" data-pp="1">1</button><button type="button" data-pp="2">2</button><button type="button" data-pp="3">3</button><button type="button" data-pb="arc">샀어요</button><button type="button" class="pb-x" data-pb="no" aria-label="닫기">✕</button></div>`;
    bar.hidden=false;timer=setTimeout(hide,12000)};
  bar.addEventListener("click",e=>{const pp=e.target.closest("[data-pp]");if(pp){prio=+pp.dataset.pp;bar.querySelectorAll("[data-pp]").forEach(x=>x.classList.toggle("on",x===pp));clearTimeout(timer);return}
    const b=e.target.closest("[data-pb]");if(!b||!cur)return;const p=cur;hide();if(b.dataset.pb==="no")return;
    toast(p.type==="image"?"캡처 읽는 중…":"담는 중…");queueQuick({...p,kind:b.dataset.pb,prio},r=>toast(r.ok?(r.kind==="arc"?"아카이브에 담았어요 · ":"위시에 담았어요 · ")+r.name:(r.msg||"담지 못했어요")))});
  const typing=t=>t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable);
  document.addEventListener("paste",e=>{if(typing(e.target))return;const dt=e.clipboardData;if(!dt)return;
    const f=[...dt.items||[]].find(x=>x.type&&x.type.startsWith("image/"));
    if(f){const file=f.getAsFile();if(!file)return;e.preventDefault();const rd=new FileReader();rd.onload=()=>offer({type:"image",data:rd.result});rd.readAsDataURL(file);return}
    const t=(dt.getData("text")||"").trim();if(/^https?:\/\/\S+$/i.test(t)){e.preventDefault();offer({type:"url",url:t})}});
  document.addEventListener("dragover",e=>{if([...(e.dataTransfer&&e.dataTransfer.types||[])].includes("Files"))e.preventDefault()});
  document.addEventListener("drop",e=>{const f=[...(e.dataTransfer&&e.dataTransfer.files||[])].find(x=>x.type.startsWith("image/"));if(!f||typing(e.target))return;e.preventDefault();const rd=new FileReader();rd.onload=()=>offer({type:"image",data:rd.result});rd.readAsDataURL(f)});
}
/* 열 때 자동 확인: 상세는 1시간, 위시 목록은 3시간 지난 옷만 · 한 곳씩 천천히 (큰 플랫폼 제외) */
const readable=it=>(it.sellers||[]).some(x=>/^https?:/.test(x.url||"")&&!noFetch(x.url));
const stale=(it,ms)=>Math.max(0,...(it.sellers||[]).filter(x=>!noFetch(x.url||"")).map(x=>x.ckAt||0))<Date.now()-ms;
let autoBusy=false;
/* 옷이 많아져도: 한 번에 오래 안 본 것부터 최대 20개 · 화면은 5개마다 · 저장은 끝에 한 번 */
async function autoCheckList(){if(!NATIVE||autoBusy)return;const lastOf=it=>Math.max(0,...(it.sellers||[]).map(s=>+s.ckAt||0));const list=ITEMS.filter(it=>it.kind==="wish"&&readable(it)&&stale(it,3*3600*1000)).sort((a,b)=>lastOf(a)-lastOf(b)).slice(0,20);if(!list.length)return;autoBusy=true;
  let bar=$("autoBar");if(!bar){bar=document.createElement("div");bar.id="autoBar";bar.className="autobar";const w=document.querySelector(".priodir-wrap");(w||$("masonry")).before(bar)}
  try{for(let i=0;i<list.length;i++){bar.textContent=`재고 확인 중 ${i+1}/${list.length}`;try{await refreshItem(list[i],true);logOdd(list[i])}catch(e){}if((i+1)%5===0&&typeof renderPins==="function")renderPins();await new Promise(r=>setTimeout(r,1500))}}
  finally{bar.remove();autoBusy=false;persistAll();if(typeof renderPins==="function")renderPins()}}
setTimeout(autoCheckList,4000);document.addEventListener("visibilitychange",()=>{if(!document.hidden)setTimeout(autoCheckList,1500)});
function injectOdd(){const b=$("dtBody");if(b&&!$("dtOdd"))b.insertAdjacentHTML("beforeend",`<div class="dsec oddsec"><button type="button" id="dtOdd" class="oddbtn">⚠ 이 기록 이상해요</button></div>`)}
if(typeof openDetail==="function"){const _od0=openDetail;const _od=function(){const r=_od0.apply(this,arguments);injectOdd();return r};openDetail=function(id){const r=_od.apply(this,arguments);const it=ITEMS.find(x=>x.id===id);
  if(NATIVE&&it&&readable(it)&&stale(it,3600*1000)&&!autoBusy&&!openDetail.busy){openDetail.busy=true;const st=$("stRefresh");if(st)st.textContent="확인 중…";
    refreshItem(it,true).then(()=>{logOdd(it);persistAll();if(dtId===id)_od(id);if(typeof renderPins==="function")renderPins()}).catch(()=>{}).finally(()=>{openDetail.busy=false})}return r};window.openDetail=openDetail}
/* 의심스러운 것 기록 (실패는 아니지만 이상해 보이는 것) */
window.archiveSizeless=sizelessWhole;
/* 예전에 저장된 '상품 이름이 사이즈 자리에' 재고도 열 때 한 번 정리 */
setTimeout(()=>{let n=0;for(const it of ITEMS)for(const x of (it.sellers||[]))if(x.stock){const sw=sizelessWhole(x.stock);if(sw){delete x.stock;delete x.stockBy;x.whole=sw;n++}else{const d=dropNameKeys(x.stock);if(d){x.stock=d;delete x.stockBy;n++}}}if(n){persistAll();if(typeof renderPins==="function")renderPins()}},2500);
function logOdd(it){try{(it.sellers||[]).forEach(x=>{if(x.stock){const sw=sizelessWhole(x.stock);if(sw){delete x.stock;delete x.stockBy;x.whole=sw}else{const d=dropNameKeys(x.stock);if(d){x.stock=d;delete x.stockBy}}}});const host=(()=>{const s=(it.sellers||[]).find(x=>!noFetch(x.url||""));try{return s?new URL(s.url).hostname:""}catch(e){return ""}})();const w=[];
  if(/\d(?:\.\d)?\s*[만천]\s*$/.test(it.name||"")||String(it.name||"").replace(/[^가-힣A-Za-z]/g,"").length<3)w.push("이름이 이상해요: "+it.name);
  if(it.kind==="wish"&&/^[$¥€£]/.test(it.price||"")&&/[가-힣]/.test(it.brand||""))w.push("국내 브랜드인데 가격이 "+it.price);
  for(const x of (it.sellers||[]))for(const k0 of Object.keys(x.stock||{})){const k=sizeKey(k0);if(!/^(XX?S|XX?L|XXXL|[SML]|FREE|F|ONE ?SIZE|\d{1,3}(\.\d)?|US ?\d+(\.5)?)$/i.test(k)){w.push("사이즈 이름이 이상해요: "+k0);break}}
  w.forEach(m=>devLog({k:"warn",host,msg:m}))}catch(e){}}
/* 이 기록 이상해요 → 고르고 바로 보내기 */
document.addEventListener("click",async e=>{const b=e.target.closest("#dtOdd");if(b){const box=$("oddBox");if(box){box.hidden=!box.hidden;return}
    b.insertAdjacentHTML("afterend",`<div id="oddBox" class="oddbox"><div class="oddchips">${["이름","가격","사진","재고","사이즈표","공식몰","기타"].map(t=>`<button type="button" data-odd="${t}" aria-pressed="false">${t}</button>`).join("")}</div><input id="oddMemo" placeholder="한 줄 메모 (선택)"><button type="button" class="altgo" id="oddSend">보내기</button></div>`);return}
  const c=e.target.closest("[data-odd]");if(c){c.setAttribute("aria-pressed",c.getAttribute("aria-pressed")!=="true");return}
  if(e.target.closest("#oddSend")){const it=ITEMS.find(x=>x.id===dtId);if(!it)return;const picks=[...document.querySelectorAll('[data-odd][aria-pressed="true"]')].map(x=>x.dataset.odd);
    const st=(it.sellers||[]).map(x=>{let h="";try{h=new URL(x.url).hostname}catch(_){}return `  · ${x.shop||""} (${h}) ${x.price||""} 재고:${Object.entries(x.stock||{}).map(([k,v])=>k+(v==="in"?"✓":"✗")).join(" ")||"-"}${window.archiveIsOfficial(it,x)?" [공식몰]":""}`}).join("\n");
    const txt=`[아카이브 · 이 기록 이상해요] v${window.ARCHIVE_VERSION||""}\n- 이상한 곳: ${picks.join(", ")||"(안 고름)"}${$("oddMemo").value?"\n- 메모: "+$("oddMemo").value:""}\n- 이름: ${it.name} / 브랜드: ${it.brand||"-"} / 가격: ${it.price||"-"} / 카테고리: ${it.c||"-"}\n- 사이즈표: ${it.chart?(it.chart.cols||[]).join("·")+(it.chartSrc?" ("+it.chartSrc+")":""):"없음"}\n- 판매처:\n${st}`;
    const u0=((it.sellers||[]).find(x=>/^https?:/.test(x.url||""))||{}).url||"";let h0="";try{h0=new URL(u0).hostname}catch(_){}
    it.oddAt=Date.now();it.oddVer=String(window.ARCHIVE_VERSION||"");it.upd=Date.now();persistAll();if(typeof renderPins==="function")renderPins();
    devLog({k:"user",host:h0,url:u0,msg:"이 기록 이상해요: "+(picks.join(",")||"안 고름")+($("oddMemo").value?" · 메모: "+$("oddMemo").value:"")+" · "+txt.split("\n").slice(2).join(" / ").slice(0,600)});$("oddBox").hidden=true;await sendIssues()}});
async function shareOut(txt){try{if(NTP&&NTP.shareText){await NTP.shareText({text:txt});return}}catch(e){}
  try{await navigator.clipboard.writeText(txt)}catch(e){const t=document.createElement("textarea");t.value=txt;document.body.appendChild(t);t.select();try{document.execCommand("copy")}catch(_){}t.remove()}toast("복사했어요 · Claude 채팅에 붙여넣어 주세요")}
/* 가격 화폐(₩ ¥ $)를 바꾸면 금액도 그날 환율로 바꿔요 (공개 환율 · 하루 한 번 받아 저장) */
const CUR_CODE={"₩":"KRW","¥":"JPY","$":"USD","€":"EUR","£":"GBP"},FX_FALLBACK={KRW:1,JPY:0.107,USD:0.00071,EUR:0.00062,GBP:0.00053,SGD:0.00092,CNY:0.0051,HKD:0.0055,TWD:0.023,AUD:0.0011,CAD:0.00099};
async function fxRates(){try{const c=JSON.parse(localStorage.getItem("archive-fx")||"null");if(c&&Date.now()-c.at<12*3600*1000)return c}catch(e){}
  try{const j=JSON.parse(await getText("https://api.frankfurter.app/latest?from=KRW"));if(j&&j.rates&&j.rates.USD&&j.rates.JPY){const c={at:Date.now(),date:j.date,r:{KRW:1,...j.rates}};try{localStorage.setItem("archive-fx",JSON.stringify(c))}catch(e){}return c}}catch(e){}
  return {at:0,date:"",r:FX_FALLBACK,rough:true}}
/* 상세 화면 가격을 누르면 ₩ → ¥ → $ 순서로 바꿔서 저장 (그날 환율) */
document.addEventListener("click",async e=>{if(!e.target.closest("#dtCur"))return;const it=ITEMS.find(x=>x.id===dtId);if(!it||!it.price)return;
  const m=String(it.price).match(/^\s*([₩¥$])\s*([\d,.]+)/);if(!m)return;const order=["₩","¥","$"];const from=m[1],to=order[(order.indexOf(from)+1)%3];
  const v=parseFloat(m[2].replace(/,/g,""));if(!v)return;const fx=await fxRates();const n=window.archiveFx.conv(v,CUR_CODE[from],CUR_CODE[to],fx.r);
  it.price=to+n.toLocaleString("ko-KR");it.upd=Date.now();if(typeof dtSave==="function")dtSave(it,`${from}${m[2]} → ${it.price} · ${fx.rough?"대략 환율":"환율 "+fx.date}`)});
/* 인터넷에 묻지 않고, 저장해 둔 환율(없으면 대략 환율)로 ₩ 금액을 그 통화로 */
function inCur(won,c){if(!won||!c||c==="₩")return won||0;let r=FX_FALLBACK;try{const k=JSON.parse(localStorage.getItem("archive-fx")||"null");if(k&&k.r)r=k.r}catch(e){}const k=r[CUR_CODE[c]||c];return k?Math.round(won*k*100)/100:won}
/* 다른 통화 가격 글자 → 원화 금액 (저장해 둔 환율, 없으면 대략 환율) · 모르는 통화면 null */
function toKrw(p){const m=String(p||"").match(/^\s*([₩¥$€£]|[A-Z]{3})\s*([\d,]+(?:\.\d+)?)/);if(!m)return null;let r=FX_FALLBACK;try{const k=JSON.parse(localStorage.getItem("archive-fx")||"null");if(k&&k.r)r=k.r}catch(e){}
  const c=CUR_CODE[m[1]]||m[1],v=+m[2].replace(/,/g,"");return c==="KRW"?v:r[c]&&v?window.archiveFx.conv(v,c,"KRW",r):null}
/* 원화로 바꿔 볼 옷이 있으면 오늘 환율을 받아 두고 다시 그려요 */
async function fxWarm(){if(!opts.krw||!ITEMS.some(x=>x.price&&!/^\s*₩/.test(x.price)))return;const fx=await fxRates();if(!fx.rough)renderPins()}
window.archiveFx={rates:fxRates,inCur,toKrw,warm:fxWarm,conv:(v,from,to,r)=>{const k=v/r[from]*r[to];return to==="KRW"?Math.round(k/100)*100:Math.round(k)}};
{let prev="₩";const seg=$("cur");if(seg){
  seg.addEventListener("pointerdown",()=>{const p=seg.querySelector('button[aria-pressed="true"]');prev=p?p.textContent:"₩"},true);
  seg.addEventListener("click",async e=>{const b=e.target.closest("button");if(!b)return;const to=b.textContent,from=prev;prev=to;if(from===to)return;
    const inp=$("fPrice");const v=priceNum(inp.value);if(!v)return;
    const fx=await fxRates(),a=CUR_CODE[from]||from,z=CUR_CODE[to]||to;if(!fx.r[a]||!fx.r[z])return;const n=window.archiveFx.conv(v,a,z,fx.r);inp.value=n.toLocaleString("ko-KR");inp.classList.add("flash");setTimeout(()=>inp.classList.remove("flash"),900);
    toast(`${from}${v.toLocaleString("ko-KR")} → ${to}${n.toLocaleString("ko-KR")} · ${fx.rough?"대략 환율(인터넷 연결 확인)":"환율 "+fx.date}`)})}}
/* 문제 보내기: 못 읽은 사이트와 이유만 모아 복사 (개인 기록 · 사진 · 계정 정보 없음) */
/* ---------- 문제 있는 옷: 카드 오른쪽 위 주황 점 (누르면 이유) · 문제가 풀리면 저절로 사라져요 ---------- */
function problemsOf(it){const w=[];if(!it)return w;const ss=(it.sellers||[]).filter(x=>/^https?:/.test(x.url||""));
  if(it.oddAt&&String(it.oddVer||"")===String(window.ARCHIVE_VERSION||""))w.push("문제함에 보냈어요 · 다음 업데이트에서 고쳐요");
  if(it.offMiss)w.push("공식몰을 못 찾았어요");
  if(it.fillFail)w.push("PC에서 담은 옷을 못 채웠어요 · 상세에서 '↻ 지금 확인'");
  if((it.sellers||[]).some(x=>{try{return SHORT.test(new URL(x.url).hostname)||/google\.[a-z.]+\/share\.google/.test(x.url)}catch(e){return false}}))w.push("공유 링크라 못 읽어요 · 상세에서 '브라우저로 열기'");
  if(ss.length&&!it.fillPending&&!it.findOff){if(nameIsBlank(it.name))w.push("이름을 못 채웠어요");if(!String(it.price||"").trim())w.push("가격을 못 채웠어요");if(!it.photo)w.push("사진을 못 채웠어요")}
  const szOk=k=>!(String(k).trim().length>12||/\s.*\s/.test(String(k).trim()))&&/^(XX?S|XX?L|XXXL|[2-4]XL|[SML]|FREE|F|ONE ?SIZE|O\/S|\d{1,3}(\.\d)?|US ?\d+(\.5)?|EU ?\d+|UK ?\d+(\.5)?|JP ?\d+)$/i.test(sizeKey(k));
  if(ss.some(x=>Object.keys(x.stock||{}).some(k=>!szOk(k))))w.push("사이즈 이름이 이상해요");
  return w}
window.archiveProblems=problemsOf;
const shortStuck=it=>(it.sellers||[]).filter(x=>{try{return /^https?:/i.test(x.url||"")&&SHORT.test(new URL(x.url).hostname)||/google\.[a-z.]+\/share\.google/.test(x.url)}catch(e){return false}});
window.archiveShortFixHTML=it=>{const l=shortStuck(it);if(!l.length)return "";const u=l[0].url;
  return `<div class="shortfix" data-sfid="${escH(String(it.id))}" data-sfurl="${escH(u)}"><p><b>공유 링크라 앱이 읽지 못해요.</b><br>브라우저로 열고, 열린 쇼핑몰 페이지 주소를 복사해서 아래에 붙여넣어 주세요.</p><button type="button" data-sfopen>🌐 브라우저로 열기</button><div class="sfrow"><input type="url" inputmode="url" placeholder="쇼핑몰 주소 붙여넣기" aria-label="쇼핑몰 주소" data-sfin><button type="button" data-sfgo>바꾸기</button></div></div>`};
document.addEventListener("click",e=>{const b=e.target.closest("[data-sfopen2]");if(b){e.preventDefault();window.open(b.dataset.sfopen2,"_system")}});
document.addEventListener("click",async e=>{const box=e.target.closest(".shortfix");if(!box)return;const it=ITEMS.find(x=>String(x.id)===box.dataset.sfid);if(!it)return;
  if(e.target.closest("[data-sfopen]")){window.open(box.dataset.sfurl,"_system");return}
  if(e.target.closest("[data-sfgo]")){const v=String(box.querySelector("[data-sfin]").value||"").trim().match(/https?:\/\/\S+/);if(!v){toast("쇼핑몰 주소를 붙여넣어 주세요");return}
    let nu=canon(v[0]),h="";try{h=new URL(nu).hostname}catch(er){toast("주소를 알아보지 못했어요");return}
    if(SHORT.test(h)||GSEARCH.test(h)){toast("아직 공유 링크예요 · 쇼핑몰 페이지가 열린 뒤 주소를 복사해 주세요");return}
    const s=(it.sellers||[]).find(x=>x.url===box.dataset.sfurl);if(!s)return;s.url=nu;s.shop=noFetchShop(nu)||h.replace(/^www\.|^m\./,"");it.upd=Date.now();
    await persistAll();toast("주소를 바꿨어요 · 정보 채우는 중…");if(typeof openDetail==="function")openDetail(it.id);
    if(NATIVE&&!noFetch(nu)){try{await refreshItem(it,true);if(chartDue(it))await fillChart(it,()=>{},[],{});await persistAll();if(typeof renderPins==="function")renderPins();if(dtId===it.id&&typeof openDetail==="function")openDetail(it.id);toast("✓ 채웠어요")}catch(er){}}
    else if(!NATIVE){it.fillPending=true;await persistAll();toast("폰 앱을 열면 채워져요")}}});
document.addEventListener("click",e=>{const d=e.target.closest(".probdot");if(!d)return;e.preventDefault();e.stopImmediatePropagation();const it=ITEMS.find(x=>String(x.id)===String(d.dataset.prob));if(it)toast(problemsOf(it).join(" · ")||"지금은 문제가 없어요")},true);
/* 업데이트 후 한 번: 사이즈표가 없거나 · 이름이 쇼핑몰 주소로 저장됐거나 · 공유 링크인 옷 · 문제함에 보냈던 옷을 다시 읽어요
   (옷마다 한 번만 · 한 번에 6개씩 천천히 · 쇼핑몰 간격 · robots.txt 규칙은 그대로) */
/* 이번 업데이트 전부터 있던 옷은 이미 사이즈표를 찾아본 것으로 쳐요 (자동으로 다시 찾지 않음) */
setTimeout(()=>{try{if(localStorage.getItem("archive-charttried1"))return;let n=0;for(const it of ITEMS)if(!it.chartTried&&!it.fillPending&&!it.findOff){it.chartTried=true;it.upd=Date.now();n++}
  localStorage.setItem("archive-charttried1","1");if(n)persistAll()}catch(e){}},3000);
/* 한 번만(12월): 옷 카테고리에 자동으로 들어간 신발 환산표 지우기 (쇼핑몰 · 직접 넣은 표는 그대로) */
setTimeout(()=>{try{if(localStorage.getItem("archive-shoefix1"))return;let n=0;for(const it of ITEMS){const cloth=!!it.c&&!/^(shoes|acc|ex)$/.test(it.c);
    if(cloth&&it.chartGen&&it.chart&&(it.chart.cols||[]).some(c=>/^\d{3}$/.test(String(c)))){delete it.chart;delete it.chartGen;it.upd=Date.now();n++}}
  localStorage.setItem("archive-shoefix1","1");if(n){persistAll();if(typeof renderPins==="function")renderPins()}}catch(e){}},4000);
/* 한 번만(12월): 판매처 링크가 있는데 사진이 1장뿐인 옷 → 판매처 사진을 더 가져와요 (대표 사진 그대로 · 추가만 · 직접 고른 옷 · 배경 지운 옷 제외) */
const PHOTOFILL_K="archive-photofill1";let photoFillBusy=false;
async function photoBackfill(){if(!NATIVE||photoFillBusy||fillBusy)return;let done=new Set();try{done=new Set(JSON.parse(localStorage.getItem(PHOTOFILL_K)||"[]"))}catch(e){}
  const list=ITEMS.filter(it=>!done.has(String(it.id))&&it.photo&&!(it.photos||[]).length&&!it.photoPicked&&!it.cut&&!it.fillPending&&(it.sellers||[]).some(x=>/^https?:/.test(x.url||"")&&!noFetch(x.url))).slice(0,4);
  if(!list.length)return;photoFillBusy=true;let n=0;
  try{for(const it of list){done.add(String(it.id));try{localStorage.setItem(PHOTOFILL_K,JSON.stringify([...done]))}catch(e){}
      const s=(it.sellers||[]).find(x=>/^https?:/.test(x.url||"")&&!noFetch(x.url));
      try{const P=await readProduct(s.url);const imgs=(P.images||[]).slice(1,9);const got=[];for(const u of imgs){try{const d=await imageAsDataURL(u,1600);if(d)got.push(d)}catch(e){}}
        if(got.length&&!(it.photos||[]).length){it.photos=got;it.upd=Date.now();n++}}catch(e){}
      await new Promise(r=>setTimeout(r,1500))}}
  finally{photoFillBusy=false}
  if(n){await persistAll();if(typeof renderPins==="function")renderPins();toast(`사진이 1장뿐이던 옷 ${n}개에 사진을 더 넣었어요`);if(G.on)try{await syncNow(false)}catch(e){}}}
if(NATIVE){setTimeout(()=>photoBackfill().catch(()=>{}),30000);setInterval(()=>photoBackfill().catch(()=>{}),150000)}
/* 한 번만: 저장된 사이즈표를 모두 같은 모양으로 (숫자는 그대로 · 이름 · 순서 · 단위만 정리) */
setTimeout(()=>{try{if(localStorage.getItem("archive-chartnorm1"))return;let n=0;for(const it of ITEMS){if(!it.chart||it.chartGen)continue;const c=normChart(it.chart,it.c);if(JSON.stringify(c)!==JSON.stringify(it.chart)){it.chart=c;it.upd=Date.now();n++}}
  localStorage.setItem("archive-chartnorm1","1");if(n){persistAll();if(typeof renderPins==="function")renderPins()}}catch(e){}},5000);
const REREAD_K="archive-reread-"+String(window.ARCHIVE_VERSION||"0");let rereadBusy=false;
function rereadDone(){try{return new Set(JSON.parse(localStorage.getItem(REREAD_K)||"[]"))}catch(e){return new Set()}}
async function rereadAfterUpdate(){if(!NATIVE||rereadBusy||fillBusy||autoBusy)return;const done=rereadDone();
  const shortIn=it=>(it.sellers||[]).some(x=>{try{return SHORT.test(new URL(x.url).hostname)}catch(e){return false}});
  const need=it=>!done.has(String(it.id))&&!it.fillPending&&(readable(it)||shortIn(it))&&(shortIn(it)||nameIsBlank(it.name)||chartDue(it)||(it.oddAt&&String(it.oddVer||"")!==String(window.ARCHIVE_VERSION||"")));
  const list=ITEMS.filter(need).slice(0,6);if(!list.length)return;rereadBusy=true;let n=0;
  try{for(const it of list){done.add(String(it.id));try{localStorage.setItem(REREAD_K,JSON.stringify([...done]))}catch(e){}
      try{await refreshItem(it,true);if(chartDue(it)&&!it.fillPending)await fillChart(it,()=>{},[],{});
        if(it.oddAt&&String(it.oddVer||"")!==String(window.ARCHIVE_VERSION||"")){delete it.oddAt;delete it.oddVer}it.upd=Date.now();n++}catch(e){}
      await new Promise(r=>setTimeout(r,1500))}}
  finally{rereadBusy=false}
  if(n){await persistAll();if(typeof renderPins==="function")renderPins();if(G.on)try{await syncNow(false)}catch(e){}}}
window.archiveReread=rereadAfterUpdate;
if(NATIVE){setTimeout(()=>rereadAfterUpdate().catch(()=>{}),20000);setInterval(()=>rereadAfterUpdate().catch(()=>{}),120000)}
(()=>{const dr=$("drawer");const set=$("openSet");if(!dr||!set||$("sendIssues"))return;const b=document.createElement("button");b.className="mi";b.type="button";b.id="sendIssues";b.innerHTML="문제 보내기 <span>↗</span>";set.after(b);
  b.onclick=()=>sendIssues()})();
/* 문제함: 구글 드라이브의 '아카이브 문제함.json' 한 파일에 모아요 (앱이 만든 파일만 보는 drive.file 권한)
   - 같은 문제(종류 · 사이트 · 링크 · 내용)는 한 줄로 합치고 횟수만 늘려요 → 중복 없음
   - 이미 보낸 기록은 다시 보내지 않아요 (마지막으로 보낸 시각 이후만)
   - Claude가 고치면 파일 설명에 fixedAt=시각을 남기고, 그 전까지 생긴 문제는 '고침'으로 바뀌어요 */
const ISSUE_FILE="아카이브 문제함.json";
function issueKey(x){const msg=String(x.msg||"").replace(/\s*·\s*[^·]*$/,m=>/못 (가져옴|읽음|찾음)/.test(String(x.msg||""))&&x.url?"":m).trim();return [x.k==="user"?"user":x.k,x.host||"",x.url||"",msg.slice(0,120)].join("|")}
function issueEntries(){let L=[],Q=[];try{L=JSON.parse(localStorage.getItem(LOGK)||"[]")}catch(e){}try{Q=JSON.parse(localStorage.getItem(ISSK)||"[]")}catch(e){}const since=+(localStorage.getItem("archive-report-at")||0);
  /* 따로 모은 문제 기록(밀리지 않음) + 예전 기록(이번 업데이트 전에 쌓인 것) */
  const by={};for(const q of Q){if((q.last||0)<=since)continue;by[q.key]={key:q.key,kind:q.kind,host:q.host,url:q.url,msg:q.msg,count:q.count||1,first:Math.max(q.first||0,since+1),last:q.last}}
  for(const x of L){if((x.t||0)<=since||!/^(fail|err|warn|user)$/.test(x.k))continue;const k=issueKey(x);if(by[k]&&Q.some(q=>q.key===k))continue;const e=by[k]||(by[k]={key:k,kind:x.k,host:x.host||"",url:x.url||"",msg:String(x.msg||"").slice(0,200),count:0,first:x.t,last:x.t});e.count++;e.first=Math.min(e.first,x.t);e.last=Math.max(e.last,x.t)}
  return Object.values(by)}
/* 사진 진단: 문제 보내기 때마다 이 기기의 사진 상태를 남기고, 빠진 사진을 드라이브에서 한 번 더 받아 봐요 */
function photoStats(){const c={data:0,idb:0,http:0,none:0};for(const it of ITEMS){const v=String(it.photo||"");if(!v)c.none++;else if(v.startsWith("data:"))c.data++;else if(v.startsWith("idb:"))c.idb++;else c.http++}return c}
async function photoDiag(){const dev=NATIVE?"폰":window.ARCHIVE_WEB?"PC 홈페이지":window.archiveDesktop?"PC 프로그램":"브라우저";const b=photoStats();let extra="동기화 꺼짐";
  if(G.on){try{const f=await findBackup(true);let refs=0,fill=0;
      if(f){const R=await (await drive(`drive/v3/files/${f.id}?alt=media`,{},true)).json();const rm=new Map((R.items||[]).map(x=>[x.id,x]));
        for(const x of (R.items||[]))if(x.photo)refs++;
        for(const it of ITEMS){const r=rm.get(it.id);if(r&&r.photo&&(!it.photo&&!(it.fu&&it.fu.photo)||String(it.photo||"").startsWith("idb:"))&&it.photo!==r.photo){it.photo=r.photo;fill++}}}
      const remote=await listPhotos(true);const pr=await resolvePhotos(remote,true);if(pr.got||fill||pr.fixed)await persistAll();if(typeof renderPins==="function")renderPins();
      extra=`드라이브 기록 속 사진 ${refs} · 드라이브 사진 파일 ${remote.size} · 번호 채움 ${fill} · 받음 ${pr.got} · 못 받음 ${pr.miss}`}catch(e){extra="진단 실패: "+String(e&&e.message||e).slice(0,80)}}
  const a=photoStats();devLog({k:(a.idb>0||/못 받음 [1-9]/.test(extra))?"warn":"ok",host:"사진 진단",msg:`${dev} · 기록 ${ITEMS.length} · 사진(전) 파일 ${b.data}/번호 ${b.idb}/주소 ${b.http}/없음 ${b.none} → (후) ${a.data}/${a.idb}/${a.http}/${a.none} · ${extra}`})}
/* 문제함 읽기 (개발자 설정에서 보기) — 없으면 null */
async function loadIssueBox(){if(window.loadIssueBoxTest)return window.loadIssueBoxTest;const q=encodeURIComponent(`name='${ISSUE_FILE}' and trashed=false`);const r=await drive(`drive/v3/files?spaces=drive&q=${q}&fields=files(id)&orderBy=modifiedTime desc`,{},true);const f0=((await r.json()).files||[])[0];
  if(!f0)return null;const t=await (await drive(`drive/v3/files/${f0.id}?alt=media`,{raw:true},true)).text();const j=JSON.parse(t||"{}");return j&&Array.isArray(j.issues)?j:{issues:[]}}
async function sendIssues(){try{await photoDiag()}catch(e){}const fresh=issueEntries();const ver=String(window.ARCHIVE_VERSION||"");
  try{toast("문제함에 보내는 중…");
    const q=encodeURIComponent(`name='${ISSUE_FILE}' and trashed=false`);const r=await drive(`drive/v3/files?spaces=drive&q=${q}&fields=files(id,description)&orderBy=modifiedTime desc`,{},true);const f0=((await r.json()).files||[])[0];
    let box={app:"archive-issues",v:1,issues:[]},fid=f0&&f0.id;
    /* 문제함을 다 받지 못했으면 여기서 멈춰요 (모르는 채로 저장하면 예전 문제와 메모가 지워져요) */
    if(fid){const t=String(await (await drive(`drive/v3/files/${fid}?alt=media`,{raw:true},true)).text()||"").trim();let j=null;try{j=t&&t!=="{}"?JSON.parse(t):box}catch(e){}if(!j||!Array.isArray(j.issues))throw new Error("문제함을 다 받지 못했어요");box=j}
    const fixedAt=Date.parse(((f0&&f0.description)||"").match(/fixedAt=(\S+)/)?.[1]||"")||0;
    const map=new Map(box.issues.map(x=>[x.key,x]));
    /* Claude가 고친 목록(GitHub docs/fixed.json)을 읽어 고침 표시 */
    try{const fx=JSON.parse(await getText("https://raw.githubusercontent.com/saw94738617-sys/archive-app/main/docs/fixed.json?t="+Date.now()));
      for(const r of (fx.fixed||[])){const at=Date.parse(r.fixedAt||"")||0;if(!at)continue;
        for(const x of map.values())if((r.hid?hashStr(String(x.key||""))===r.hid:r.key?x.key===r.key:String(x.msg||"").includes(r.msgHas||"\u0000"))&&x.last<=at&&(x.status!=="fixed"||(x.fixedAt||0)<at)){x.status="fixed";x.fixedAt=at;x.why=r.why||"";x.fixedVer=r.ver||""}}}catch(e){}
    if(fixedAt)for(const x of map.values())if(x.status!=="fixed"&&x.last<=fixedAt){x.status="fixed";x.fixedAt=fixedAt}
    let nNew=0,nAgain=0;
    for(const e of fresh){const o=map.get(e.key);if(!o){map.set(e.key,{...e,ver,status:"open"});nNew++;continue}
      o.count+=e.count;o.last=Math.max(o.last,e.last);o.ver=ver;if(o.status==="fixed"&&e.last>(o.fixedAt||0)){o.status="open";o.reopened=(o.reopened||0)+1;nAgain++}}
    box.issues=[...map.values()].sort((a,b)=>(a.status==="open"?0:1)-(b.status==="open"?0:1)||b.last-a.last).slice(0,400);box.updated=new Date().toISOString();box.ver=ver;
    const open=box.issues.filter(x=>x.status==="open").length;
    if(!fid){const c=await drive("drive/v3/files?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},data:{name:ISSUE_FILE,mimeType:"application/json",description:"아카이브 앱 문제함 · Claude가 읽고 고쳐요"}},true);fid=(await c.json()).id;if(!fid)throw new Error("문제함 파일을 만들지 못했어요")}
    await drive(`upload/drive/v3/files/${fid}?uploadType=media&fields=id`,{method:"PATCH",headers:{"Content-Type":"application/json"},data:JSON.stringify(box,null,1)},true);
    try{localStorage.setItem("archive-report-at",String(Date.now()));localStorage.removeItem(ISSK)}catch(e){}
    toast(fresh.length?`문제함에 보냈어요 · 새 문제 ${nNew}개${nAgain?` · 다시 생긴 문제 ${nAgain}개`:""} · 고칠 문제 총 ${open}개`:`새 문제는 없어요 · 고칠 문제 총 ${open}개`)}
  catch(err){/* 드라이브를 못 쓰면 예전처럼 공유 창으로 */
    const lines=fresh.sort((a,b)=>b.count-a.count).slice(0,30).map(x=>`- ${x.host||"?"} · ${x.msg}${x.count>1?" (×"+x.count+")":""}${x.url?"\n    "+x.url:""}`);
    if(!lines.length){toast("새 문제가 없어요 · 문제함 연결은 실패했어요");return}
    toast("문제함 연결이 안 돼서 공유 창으로 보낼게요");await shareOut(`[아카이브 문제 보고] ${ver}\n`+lines.join("\n"));try{localStorage.setItem("archive-report-at",String(Date.now()));localStorage.removeItem(ISSK)}catch(e){}}}
window.archiveIssues={issueKey,issueEntries,devLog};window.archiveSync={mergeRemote};
/* 한 번만: 예전 버전에서 빠진 사진을 되찾으려고 드라이브 기록을 다시 합쳐요 */
try{if(!localStorage.getItem("archive-photofix1")){G.syncMod="";saveG();localStorage.setItem("archive-photofix1","1")}}catch(e){}
/* 캡처로 넣은 'OO (검색)': 그 앱에서 검색 화면을 열고, 사용자가 상품을 골라 공유하면 진짜 링크로 바뀌어요 */
document.addEventListener("click",e=>{const b=e.target.closest("[data-linkfix]");if(!b)return;e.preventDefault();const s=recSellers[+b.dataset.linkfix];if(!s)return;
  const nm=s.shop.replace(/\s*\(검색\)$/,"");window.open(safeHref(s.url),"_blank","noopener");toast(`${nm}에서 상품을 열고 공유 → 아카이브를 누르면 이 자리에 들어가요`)});
/* 바깥 링크: 앱이 깔려 있으면 앱으로 (무신사 · 29CM 등), 없으면 브라우저 */
if(NTP&&NTP.openLink){const ext=u=>/^https?:\/\//i.test(u||"")&&!u.startsWith(location.origin);
  /* 웹 주소를 앱이 '지원 링크'로 안 받는 쇼핑앱은 앱을 직접 지정해서 열어요 (확인된 패키지만) */
  const PKG={"musinsa.com":"com.musinsa.store"};
  const pkgOf=u=>{try{const h=new URL(u).hostname.replace(/^www\.|^m\./,"");return PKG[h]||""}catch(e){return ""}};
  const go=u=>NTP.openLink({url:u,pkg:pkgOf(u)}).catch(()=>{});
  document.addEventListener("click",e=>{const a=e.target.closest("a[href]");if(!a||e.defaultPrevented)return;const u=a.href;if(!ext(u))return;e.preventDefault();go(u)},false);
  const _wo=window.open.bind(window);window.open=function(u,t,f){if(ext(String(u||""))){go(String(u));return null}return _wo(u,t,f)}}setTimeout(renderNeed,1500);
if(typeof saveBR==="function"){const _sb=saveBR;saveBR=function(){try{stampBR()}catch(e){}const r=_sb.apply(this,arguments);renderNeed();return r};window.saveBR=saveBR}
function brEn(x){const all=[x.name,...(x.aka||[])].filter(Boolean);return all.find(n=>/^[A-Za-z0-9 .&'’\-]+$/.test(n))||""}
async function findBrandOfficial(x){const en=brEn(x);if(!en)return "";const o=await guessOfficial({en,ko:x.name});if(o&&!noFetch(o)){const y=rememberOfficial({ko:x.name,en},o,true);if(y)await verifyCand(y,o);return o}return ""}
document.addEventListener("click",async e=>{
  const ok=e.target.closest("[data-brlok]");if(ok){const c=ok.closest(".brcard");const x=c&&BR.brands.find(b=>b.id===c.dataset.id);const l=x&&(x.links||[])[+ok.dataset.brlok];if(!l)return;delete l.auto;delete l.ev;saveBR();renderBR();renderNeed();toast(`${x.name} 공식몰로 확정했어요`);return}
  const dl=e.target.closest("[data-brldel]");if(dl){const c=dl.closest(".brcard");const x=c&&BR.brands.find(b=>b.id===c.dataset.id);if(!x)return;const l=(x.links||[])[+dl.dataset.brldel];if(!l)return;x.links.splice(+dl.dataset.brldel,1);saveBR();renderBR();renderNeed();toast(`${x.name} 링크를 뺐어요 · ${l.url.replace(/^https?:\/\/(www\.)?/,"").replace(/\/$/,"")}`);return}
  const w=e.target.closest("[data-brweb]");if(w){const c=w.closest(".brcard");const x=c&&BR.brands.find(b=>b.id===c.dataset.id);if(x)window.open("https://www.google.com/search?q="+encodeURIComponent(x.name+" 공식몰 official"),"_blank","noopener");return}
  const f=e.target.closest("[data-brfind]");if(f){if(!NATIVE){toast("공식몰 찾기는 폰 앱에서 돼요");return}const c=f.closest(".brcard");const x=c&&BR.brands.find(b=>b.id===c.dataset.id);if(!x)return;
    if(!brEn(x)){toast(`${x.name}의 영어 이름을 몰라서 못 찾아요 · '웹에서 찾기'로 주소를 넣어 주세요`);return}
    f.disabled=true;f.textContent="찾는 중…";const o=await findBrandOfficial(x);renderBR();toast(o?`${x.name} 공식몰을 찾았어요 · ${o.replace(/^https?:\/\//,"")}`:`${x.name} 공식몰을 자동으로 못 찾았어요 · '웹에서 찾기'로 주소를 넣어 주세요`);return}
  const a=e.target.closest("#brFindAll");if(a){if(!NATIVE){toast("공식몰 찾기는 폰 앱에서 돼요");return}const list=BR.brands.filter(x=>!(x.links||[]).length);a.disabled=true;let ok=0;
    for(let i=0;i<list.length;i++){a.textContent=`찾는 중… ${i+1}/${list.length}`;try{if(await findBrandOfficial(list[i]))ok++}catch(err){}}
    renderBR();toast(`공식몰 ${ok}개를 찾았어요 (${list.length}개 중) · 못 찾은 곳은 '웹에서 찾기'로 넣어 주세요`)}});
document.addEventListener("click",async e=>{if(!e.target.closest("#lensShotBtn"))return;const img=window.__shotImg;if(!img||!NTP||!NTP.lens)return;
  try{const r=await NTP.lens({data:img});if(r&&r.via==="chooser")toast("구글 앱이 없어서 사진 검색 앱을 골라 주세요")}catch(err){toast("렌즈를 열지 못했어요")}});
/* 사이즈표 사진 빼기 (기록 화면 · 상세 화면) */
document.addEventListener("click",e=>{if(e.target.closest("#sztImgDel")){e.preventDefault();recChartImg="";const f=$("sztImg");if(f)f.value="";renderChart();toast("사이즈표 사진을 뺐어요 · 저장하면 반영돼요");return}
  const b=e.target.closest("[data-delchartimg]");if(!b)return;const it=ITEMS.find(x=>x.id===dtId);if(!it)return;it.chartImg="";it.upd=Date.now();dtSave(it,"사이즈표 사진을 뺐어요")});
/* 판매처 '주문 제작으로 표시' · '해제' */
document.addEventListener("click",e=>{const b=e.target.closest("[data-mto]");if(!b)return;const it=ITEMS.find(x=>x.id===dtId);if(!it)return;const s=(it.sellers||[]).find(x=>x.url===b.dataset.mto);if(!s)return;
  s.mto=!s.mto;s.mtoManual=true;if(!s.mto)s.closed=false;it.upd=Date.now();if(typeof pushWatch==="function")pushWatch();dtSave(it,s.mto?"주문 제작으로 표시했어요":"주문 제작 표시를 풀었어요")});
/* ---------- 28) 색상 옵션 고르기 (색마다 재고가 달라요) ---------- */
let recOptColor="",recOptColors=[];
const CNAME_HEX=[[/black|블랙|검정/i,"#1c1c1c"],[/navy|네이비|남색/i,"#1f2a44"],[/white|화이트|흰/i,"#f4f2ec"],[/ivory|아이보리|ecru|에크루|오프 ?화이트|off ?white/i,"#ece4d2"],[/cream|크림/i,"#efe6cf"],[/beige|베이지/i,"#d6c4a3"],[/sand|샌드/i,"#cdb994"],[/brown|브라운|갈색/i,"#6b4a32"],[/camel|카멜/i,"#b5895a"],[/tan|탄/i,"#b08a62"],[/khaki|카키/i,"#7a7451"],[/olive|올리브/i,"#5e6240"],[/green|그린|초록/i,"#3f5e45"],[/indigo|인디고/i,"#2d3a5c"],[/blue|블루|파랑/i,"#3a5a8c"],[/sky|스카이/i,"#8db3d6"],[/grey|gray|그레이|회색|charcoal|차콜/i,"#6f6f6f"],[/red|레드|빨강/i,"#a33a32"],[/burgundy|버건디|wine|와인/i,"#6a2330"],[/pink|핑크/i,"#d9a3ad"],[/yellow|옐로|노랑|mustard|머스타드/i,"#c9a23a"],[/orange|오렌지/i,"#c8622d"],[/purple|퍼플|보라/i,"#6a4c7a"]];
const hexOfName=n=>{for(const [re,h] of CNAME_HEX)if(re.test(n||""))return h;return ""};
function setRecColors(list){recOptColors=[...new Set((list||[]).map(clean).filter(Boolean))];renderRecColors()}
function applyRecColor(){recSellers.forEach(x=>{if(x.stockBy){const st=stockFor(x,recOptColor);if(st)x.stock=st}});if(typeof renderSellers==="function")renderSellers();
  const h=hexOfName(recOptColor);if(h&&$("fHex")){$("fHex").value=h;$("fColor").value=h}}
function renderRecColors(){let box=$("optColorBox");const anchor=$("fHex")&&$("fHex").closest(".fld");if(!anchor)return;
  if(!box){box=document.createElement("div");box.id="optColorBox";box.className="fld optc";anchor.before(box)}
  box.hidden=!recOptColors.length;if(!recOptColors.length){box.innerHTML="";return}
  box.innerHTML=`<label>색상 옵션 <small>고르면 그 색 재고로 보여요</small></label><div class="optcs">${recOptColors.map(c=>`<button type="button" class="optc-b" data-oc="${escH(c)}" aria-pressed="${colorN(c)===colorN(recOptColor)}"><i style="background:${hexOfName(c)||"transparent"}"></i>${escH(c)}</button>`).join("")}</div>`}
document.addEventListener("click",e=>{const b=e.target.closest("#optColorBox [data-oc]");if(!b)return;const c=b.dataset.oc;recOptColor=colorN(c)===colorN(recOptColor)?"":c;renderRecColors();applyRecColor()});
/* 기록 화면 열 때 · 저장할 때 */
if(typeof openRec==="function"){const _or=openRec;openRec=function(){const r=_or.apply(this,arguments);recOptColor="";recOptColors=[];renderRecColors();return r};window.openRec=openRec}
document.addEventListener("click",e=>{if(!e.target.closest("#dtEdit"))return;const id=dtId;setTimeout(()=>{const it=ITEMS.find(x=>x.id===id);if(!it)return;recOptColor=it.optColor||"";
  const cs=new Set(it.optColors||[]);(it.sellers||[]).forEach(x=>x.stockBy&&Object.keys(x.stockBy).forEach(k=>cs.add(k)));recOptColors=[...cs];renderRecColors()},0)});
window.__recOptColor=()=>({c:recOptColor,cs:recOptColors.slice()});
/* 상세 화면: 색상 옵션 줄 */
function itemColors(it){const cs=new Set(it.optColors||[]);(it.sellers||[]).forEach(x=>x.stockBy&&Object.keys(x.stockBy).forEach(k=>cs.add(k)));return [...cs]}
function colorRowHTML(it){const cs=itemColors(it);if(cs.length<2&&!it.optColor)return "";
  return `<div class="dsec dcolor"><h3>색상 옵션</h3><div class="optcs">${cs.map(c=>`<button type="button" class="optc-b" data-dco="${escH(c)}" aria-pressed="${colorN(c)===colorN(it.optColor||"")}"><i style="background:${hexOfName(c)||"transparent"}"></i>${escH(c)}</button>`).join("")}</div><p class="note">고른 색의 사이즈별 재고로 보여 주고, 재입고 알림도 그 색으로 와요</p></div>`}
if(typeof chartHTML==="function"){const _ch2=chartHTML;chartHTML=function(it){return colorRowHTML(it)+_ch2(it)};window.chartHTML=chartHTML}
document.addEventListener("click",e=>{const b=e.target.closest("[data-dco]");if(!b)return;const it=ITEMS.find(x=>x.id===dtId);if(!it)return;const c=b.dataset.dco;
  it.optColor=colorN(c)===colorN(it.optColor||"")?"":c;(it.sellers||[]).forEach(x=>{if(x.stockBy){const st=stockFor(x,it.optColor);if(st)x.stock=st}});
  if(!it.color||it.colorAuto){const h=hexOfName(it.optColor);if(h){it.color=h;it.colorAuto=true}}it.upd=Date.now();if(typeof pushWatch==="function")pushWatch();dtSave(it,it.optColor?`${it.optColor} 재고로 보여요`:"색상 선택을 풀었어요")});

})();

/* 판매처 꾹 누르면 링크 복사 */
(()=>{let tm=null,fired=false,sx=0,sy=0;
  const target=e=>{const a=e.target.closest(".srow2 a[href], .srow a[href], .srow .sn");if(!a)return null;if(a.classList.contains("sn")){const row=a.closest(".srow");const l=row&&row.querySelector("a[href]");return l?l.getAttribute("href"):null}return a.getAttribute("href")};
  const copy=async u=>{try{await navigator.clipboard.writeText(u)}catch(e){const t=document.createElement("textarea");t.value=u;t.style.position="fixed";t.style.opacity="0";document.body.appendChild(t);t.select();try{document.execCommand("copy")}catch(_){}t.remove()}
    if(navigator.vibrate)try{navigator.vibrate(25)}catch(_){}toast("링크를 복사했어요")};
  document.addEventListener("pointerdown",e=>{const u=target(e);if(!u)return;fired=false;sx=e.clientX;sy=e.clientY;clearTimeout(tm);tm=setTimeout(()=>{fired=true;copy(u)},550)},true);
  const stop=()=>{clearTimeout(tm)};document.addEventListener("pointerup",stop,true);document.addEventListener("pointercancel",stop,true);
  document.addEventListener("pointermove",e=>{if(Math.abs(e.clientX-sx)+Math.abs(e.clientY-sy)>12)stop()},true);
  document.addEventListener("click",e=>{if(fired&&target(e)){e.preventDefault();e.stopImmediatePropagation();fired=false}},true);
  document.addEventListener("contextmenu",e=>{if(target(e))e.preventDefault()},true)})();

/* ---------- 사진 크게 보기: 상세 사진을 누르면 전체 화면 · 두 손가락 확대 · 두 번 톡 확대 · 끌어서 이동 · 확대 안 했을 때 좌우로 넘기기 · PC는 휠 확대 · ← → · Esc ---------- */
(()=>{let box=null,imgs=[],idx=0,sc=1,tx=0,ty=0;const pts=new Map();let pinch=null,drag=null,lastTap=0,swipe=null;
  function el(){if(box)return box;box=document.createElement("div");box.id="zoomBox";box.setAttribute("role","dialog");box.setAttribute("aria-label","사진 크게 보기");
    box.innerHTML='<img alt=""><button type="button" class="zclose" aria-label="닫기">✕</button><button type="button" class="znav zprev" aria-label="이전 사진">‹</button><button type="button" class="znav znext" aria-label="다음 사진">›</button><span class="zcount"></span>';
    document.body.appendChild(box);const im=box.querySelector("img");im.draggable=false;
    box.querySelector(".zclose").onclick=close;box.querySelector(".zprev").onclick=e=>{e.stopPropagation();go(-1)};box.querySelector(".znext").onclick=e=>{e.stopPropagation();go(1)};
    box.addEventListener("pointerdown",down);box.addEventListener("pointermove",move);box.addEventListener("pointerup",up);box.addEventListener("pointercancel",up);
    box.addEventListener("wheel",e=>{e.preventDefault();zoomAt(e.clientX,e.clientY,sc*(e.deltaY<0?1.15:1/1.15))},{passive:false});return box}
  const im=()=>el().querySelector("img");
  function apply(){im().style.transform=`translate(${tx}px,${ty}px) scale(${sc})`;box.classList.toggle("zoomed",sc>1.01)}
  function clamp(){const r=im().getBoundingClientRect();const w=r.width/sc,h=r.height/sc;const mx=Math.max(0,(w*sc-innerWidth)/2),my=Math.max(0,(h*sc-innerHeight)/2);tx=Math.min(mx,Math.max(-mx,tx));ty=Math.min(my,Math.max(-my,ty));if(sc<=1){sc=1;tx=0;ty=0}}
  function zoomAt(x,y,ns){ns=Math.min(5,Math.max(1,ns));const cx=x-innerWidth/2,cy=y-innerHeight/2;tx=cx-(cx-tx)*(ns/sc);ty=cy-(cy-ty)*(ns/sc);sc=ns;clamp();apply()}
  function show(){sc=1;tx=0;ty=0;const i=im();i.src=imgs[idx];apply();box.querySelector(".zcount").textContent=imgs.length>1?`${idx+1} / ${imgs.length}`:"";box.classList.toggle("multi",imgs.length>1)}
  function go(d){if(imgs.length<2)return;idx=(idx+d+imgs.length)%imgs.length;show()}
  function open(list,i){imgs=list.filter(Boolean);if(!imgs.length)return;idx=Math.max(0,Math.min(i||0,imgs.length-1));el().classList.add("on");document.documentElement.classList.add("zoom-open");show()}
  function close(){if(!box)return;box.classList.remove("on");document.documentElement.classList.remove("zoom-open")}
  const isOpen=()=>!!(box&&box.classList.contains("on"));
  function down(e){if(e.target.closest("button"))return;box.setPointerCapture&&box.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y),sc,cx:(a.x+b.x)/2,cy:(a.y+b.y)/2};drag=null;swipe=null}
    else if(pts.size===1){drag={x:e.clientX,y:e.clientY,tx,ty,moved:false};swipe=sc<=1.01?{x:e.clientX,y:e.clientY}:null}}
  function move(e){if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch&&pts.size>=2){const [a,b]=[...pts.values()];const d=Math.hypot(a.x-b.x,a.y-b.y);zoomAt(pinch.cx,pinch.cy,pinch.sc*d/pinch.d);return}
    if(drag){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>6)drag.moved=true;if(sc>1.01){tx=drag.tx+dx;ty=drag.ty+dy;clamp();apply()}}}
  function up(e){const p=pts.get(e.pointerId);pts.delete(e.pointerId);if(pts.size<2)pinch=null;if(pts.size)return;
    if(swipe&&p){const dx=p.x-swipe.x,dy=p.y-swipe.y;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5){go(dx<0?1:-1);drag=null;swipe=null;return}}
    if(drag&&!drag.moved){const now=Date.now();if(now-lastTap<300){zoomAt(e.clientX,e.clientY,sc>1.01?1:2.5);lastTap=0}else lastTap=now}
    drag=null;swipe=null}
  document.addEventListener("keydown",e=>{if(!isOpen())return;if(e.key==="Escape"){close();e.preventDefault();e.stopPropagation()}else if(e.key==="ArrowLeft"){go(-1);e.preventDefault();e.stopPropagation()}else if(e.key==="ArrowRight"){go(1);e.preventDefault();e.stopPropagation()}},true);
  /* 상세 사진 누르면 열기 (넘기기 버튼 · 다른 버튼은 제외) */
  document.addEventListener("click",e=>{const img=e.target.closest("#dtBody .dphoto img");if(!img||e.target.closest("button"))return;const ph=img.closest(".dphoto");const list=[...ph.querySelectorAll("img")].map(x=>x.currentSrc||x.src);
    const i=Math.max(0,[...ph.querySelectorAll("img")].indexOf(img));e.preventDefault();open(list,i)});
  window.archiveZoom={open,close,isOpen}})();
