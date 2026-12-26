// Official DingTalk H5 authentication is invoked only by the top-level GitHub
// registration page. SDK/environment detection selects the client API only;
// the server independently verifies the code, organization and app visibility.
'use strict';
let dingCfg=null,dingBusy=false,dingSdkPromise=null,dingAttempt=0,dingManualPassword=false;
const dingStatus=$('#dingStatus'),dingLogin=$('#dingLogin');
const dingParams=new URLSearchParams(location.search);
const dingEntry=[...dingParams].find(([k])=>k.toLowerCase()==='corpid')?.[1]??null;
const dingUA=navigator.userAgent;
const dingContext=dingEntry!==null||/DingTalk/i.test(dingUA);
function showDingStatus(message,show=true){dingStatus.hidden=!show;dingStatus.textContent=message;}
function refreshDingButton(){
 const yes=isEditor();
 // One verified session at a time. Password remains a separate visible action
 // even if the first cloud request has not established configuration.
 dingLogin.hidden=!(dingCfg?.configured||(!dingCfg&&dingContext))||yes;
 dingLogin.disabled=dingBusy||saving||pinBusy||unlock.open;
}
function cancelDingAttempt(){dingManualPassword=true;dingAttempt++;if(dingBusy)showDingStatus('已选择密码解锁；钉钉免登可稍后重试。');}
function sdk(){
 const usable=dd=>typeof dd?.requestAuthCode==='function'||typeof dd?.runtime?.permission?.requestAuthCode==='function';
 if(usable(window.dd))return Promise.resolve(window.dd);
 if(dingSdkPromise)return dingSdkPromise;
 dingSdkPromise=new Promise((resolve,reject)=>{
  const tag=document.createElement('script');
  let settled=false;
  const finish=(err)=>{if(settled)return;settled=true;clearTimeout(timer);if(err){tag.remove();dingSdkPromise=null;reject(err);}else resolve(window.dd);};
  const timer=setTimeout(()=>finish(Error('钉钉组件加载超时，请检查网络后点击钉钉免登重试。')),20000);
  tag.src='https://g.alicdn.com/dingding/dingtalk-jsapi/3.1.0/dingtalk.open.js';
  tag.integrity='sha384-uGL58jnfS6O3DaH0SgjO/u8oXoO8i6uY1MnjBRoh/roKYn6uq2EfFW2Odcz0P5aG';
  tag.crossOrigin='anonymous';
  tag.onload=()=>finish(usable(window.dd)?null:Error('钉钉登录组件未就绪，请从工作台重新打开。'));
  tag.onerror=()=>finish(Error('无法加载钉钉组件，请检查手机网络并重试。'));
  document.head.appendChild(tag);
 });
 return dingSdkPromise;
}
function mobileBridge(dd){return /^(android|ios|harmony)$/i.test(String(dd?.env?.platform||''))||/Android|iPhone|iPad|iPod|HarmonyOS/i.test(dingUA);}
function beforeVersion(a,b){
 const parts=v=>String(v||'').match(/^\d+(?:\.\d+){1,3}/)?.[0].split('.').map(Number);
 const x=parts(a),y=parts(b);if(!x||!y)return false;
 for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d<0;}return false;
}
function bridgeReady(dd){
 if(typeof dd.ready!=='function')return Promise.resolve();
 return new Promise((resolve,reject)=>{
  let done=false;
  const finish=err=>{if(done)return;done=true;clearTimeout(timer);err?reject(err):resolve();};
  const timer=setTimeout(()=>finish(Error('手机钉钉容器初始化超时，请退出应用后从工作台重新打开。')),20000);
  try{const r=dd.ready(()=>finish());if(r?.catch)r.catch(()=>finish(Error('手机钉钉容器未准备好，请从工作台重新打开。')));}
  catch{finish(Error('手机钉钉容器未准备好，请从工作台重新打开。'));}
 });
}
function authFailure(raw){
 // Do not return native error messages, auth codes, or user data. Only a
 // short numeric diagnostic code is shown. 4050 is the SDK's explicit
 // unsupported-platform error; 4060 is shared with hook errors, so use
 // the exact SDK message category rather than the number alone.
 const v=raw?.errorCode??raw?.errCode??raw?.code??(typeof raw==='number'?raw:null);
 const n=/^-?\d{1,6}$/.test(String(v??''))?String(v):'';
 const reason=String(raw?.errorMessage||raw?.errMsg||raw?.message||'');
 const unsupported=n==='4050'||(n==='4060'&&/This API method is not configured for the platform/i.test(reason));
 const message=n==='9'?'钉钉授权失败（9）：请核对移动端应用首页地址、当前组织及端内免登域名。':n==='-1'?'已取消钉钉授权，请重新点击免登。':('钉钉获取授权码失败'+(n?'（'+n+'）':'')+'，请从实验室工作台打开并重试。');
 return Object.assign(Error(message),{unsupported});
}
function invokeAuth(call,config,legacy){
 return new Promise((resolve,reject)=>{
  let done=false;
  const finish=(ok,x)=>{if(done)return;done=true;clearTimeout(timer);const code=x?.code||x?.authCode;if(ok&&typeof code==='string'&&code&&code.length<=512)resolve(code);else reject(authFailure(x));};
  const timer=setTimeout(()=>{if(done)return;done=true;reject(Error('获取钉钉授权码超时，请退出应用后重新进入工作台。'));},20000);
  try{
   const common={clientId:config.clientId,corpId:config.corpId};
   const hooks=legacy?{onSuccess:x=>finish(true,x),onFail:x=>finish(false,x),onCancel:()=>finish(false,{errorCode:-1})}:{success:x=>finish(true,x),fail:x=>finish(false,x),cancel:()=>finish(false,{errorCode:-1})};
   const r=call({...common,...hooks});
   if(r?.then)r.then(x=>finish(true,x),x=>finish(false,x));
  }catch(e){finish(false,e);}
 });
}
async function dingCode(config,active=()=>true){
 const ensure=()=>{if(!active())throw Error('已切换为密码解锁');};
 const dd=await sdk(),permission=dd?.runtime?.permission;ensure();
 const modern=typeof dd?.requestAuthCode==='function'?dd.requestAuthCode.bind(dd):null;
 const legacy=typeof permission?.requestAuthCode==='function'?permission.requestAuthCode.bind(permission):null;
 if(!modern&&!legacy)throw Error('当前容器不支持钉钉网页免登，请从正式工作台应用打开。');
 const mobile=mobileBridge(dd);
 if(mobile){showDingStatus('正在连接手机钉钉…');await bridgeReady(dd);ensure();}
 let preferLegacy=!modern;
 if(mobile&&modern&&legacy){
  const version=dd?.env?.version||dingUA.match(/DingTalk\/(\d+(?:\.\d+)+)/i)?.[1];
  preferLegacy=beforeVersion(version,'7.0.45');
  if(!preferLegacy&&typeof dd.checkJsApi==='function'){
   try{const caps=await Promise.race([dd.checkJsApi({jsApiList:['requestAuthCode']}),new Promise(resolve=>setTimeout(()=>resolve(null),2000))]);preferLegacy=caps?.requestAuthCode===false;}catch{}
  }
 }
 ensure();showDingStatus('正在获取钉钉授权码…');
 if(preferLegacy&&legacy)return invokeAuth(legacy,config,true);
 try{return await invokeAuth(modern,config,false);}
 catch(e){
  // Only an explicit unsupported API can trigger legacy. No retry for
  // cancellation, timeout, organization/permission failure, or a code that
  // has already reached the server. The same server checks remain mandatory.
  if(mobile&&legacy&&e.unsupported){ensure();showDingStatus('正在使用手机兼容登录…');return invokeAuth(legacy,config,true);}
  throw e;
 }
}
async function verifyDingtalk(){
 if(dingBusy||saving||pinBusy||unlock.open||isEditor())return;
 if(window.top!==window.self){showDingStatus('请从钉钉工作台直接打开登记页。');return;}
 dingManualPassword=false;const attempt=++dingAttempt;dingBusy=true;refreshDingButton();
 const current=()=>attempt===dingAttempt&&!unlock.open&&!pinBusy&&!isEditor();
 try{
  showDingStatus('正在读取组织登录配置…');
  dingCfg=await api('/api/dingtalk/config');if(!current())return;
  if(!dingCfg.configured){showDingStatus('管理员尚未启用钉钉免登；库存可浏览，修改仍需原编辑密码。');return;}
  if(dingEntry&&dingEntry!=='$CORPID$'&&dingEntry!==dingCfg.corpId){dingManualPassword=true;showDingStatus('当前组织与实验室应用不匹配，请从正确组织的工作台打开，或使用编辑密码解锁。');return;}
  const code=await dingCode(dingCfg,current);if(!current())return;
  showDingStatus('正在验证组织账号和应用权限…');
  const s=await api('/api/dingtalk/session',{corpId:dingCfg.corpId,code});
  if(s.issuer!=='dingtalk'||typeof s.session!=='string'||typeof s.csrf!=='string')throw Error('钉钉登录未获得服务端授权');
  if(!current()){try{await api('/api/logout',{}, {'X-Edit-Session':s.session,'X-Edit-CSRF':s.csrf});}catch{}return;}
  try{await useSession(s);}catch(e){if(isEditor()&&session?.issuer==='dingtalk'){showDingStatus('钉钉账号已验证，但台账刷新失败，请检查网络后重新进入。');return;}throw e;}
  if(!isEditor()||session?.issuer!=='dingtalk')throw Error('钉钉授权会话已失效，请重新验证。');
  showDingStatus(s.person?'钉钉账号已验证：'+s.person+'，可直接登记。':'钉钉账号已验证，请填写登记姓名。');
  note(pending?'已验证，请核对／重试同一单':'已验证钉钉账号，可以直接登记。');
 }catch(e){if(attempt===dingAttempt){dingManualPassword=true;showDingStatus((e.message||'钉钉认证未通过')+(e?.network?'':' 可使用编辑密码解锁。'));}}finally{dingBusy=false;refreshDingButton();}
}
dingLogin.onclick=verifyDingtalk;
api('/api/dingtalk/config').then(c=>{
 dingCfg=c;refreshDingButton();
 if(!c.configured){showDingStatus('管理员尚未启用钉钉免登；库存可浏览，修改仍需原编辑密码。');return;}
 showDingStatus('实验室成员可从钉钉工作台直接免密登记。');
 if(dingContext&&!dingManualPassword)verifyDingtalk(); // chooses UI only; never grants access.
}).catch(e=>{showDingStatus(e?.network?'暂时无法读取组织登录配置；当前网络下验证需要挂 VPN 后重试。':'暂时无法读取组织登录配置；请点击钉钉免登重试。');refreshDingButton();});
setInterval(async()=>{
 if(document.hidden||session?.issuer!=='dingtalk')return;const current=session;
 try{const c=await api('/api/dingtalk/config');if(session===current&&(!c.configured||c.generation!==current.dtGeneration)){dingCfg=c;clearSession();showDingStatus('钉钉授权已更新，请重新验证。');}}catch{}
},30000);
