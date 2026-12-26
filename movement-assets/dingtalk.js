// Official DingTalk H5 authentication is invoked only by the top-level GitHub
// registration page. The server, not the presence of the SDK, grants access.
'use strict';
let dingCfg=null,dingBusy=false,dingSdkPromise=null;
const dingStatus=$('#dingStatus'),dingLogin=$('#dingLogin');
const dingEntry=new URLSearchParams(location.search).get('corpid');
function showDingStatus(message,show=true){dingStatus.hidden=!show;dingStatus.textContent=message;}
function refreshDingButton(){
 const yes=isEditor()&&session.issuer==='dingtalk';
 dingLogin.hidden=!dingCfg?.configured||yes;
 dingLogin.disabled=dingBusy||saving;
}
function sdk(){
 if(window.dd?.requestAuthCode||window.dd?.runtime?.permission?.requestAuthCode)return Promise.resolve(window.dd);
 if(dingSdkPromise)return dingSdkPromise;
 dingSdkPromise=new Promise((resolve,reject)=>{
  const tag=document.createElement('script');
  tag.src='https://g.alicdn.com/dingding/dingtalk-jsapi/3.1.0/dingtalk.open.js';
  tag.integrity='sha384-uGL58jnfS6O3DaH0SgjO/u8oXoO8i6uY1MnjBRoh/roKYn6uq2EfFW2Odcz0P5aG';
  tag.crossOrigin='anonymous';
  tag.onload=()=>resolve(window.dd);
  tag.onerror=()=>{dingSdkPromise=null;reject(Error('无法加载钉钉组件，请在工作台重试'));};
  document.head.appendChild(tag);
 });
 return dingSdkPromise;
}
async function dingCode(config){
 const dd=await sdk();
 const permission=dd?.runtime?.permission;
 const call=typeof dd?.requestAuthCode==='function'?dd.requestAuthCode.bind(dd):typeof permission?.requestAuthCode==='function'?permission.requestAuthCode.bind(permission):null;
 if(!call)throw Error('当前容器不支持钉钉网页免登，请从正式工作台应用打开');
 return new Promise((resolve,reject)=>{
  let done=false;
  const finish=(ok,x)=>{if(done)return;done=true;clearTimeout(timer);if(ok&&typeof (x?.code||x?.authCode)==='string')resolve(x.code||x.authCode);else reject(Error('钉钉授权未完成，请从正式工作台应用重试'));};
  const timer=setTimeout(()=>finish(false),15000);
  try{
   const r=call({clientId:config.clientId,corpId:config.corpId,onSuccess:x=>finish(true,x),onFail:()=>finish(false),success:x=>finish(true,x),fail:()=>finish(false)});
   if(r?.then)r.then(x=>finish(true,x),()=>finish(false));
  }catch{finish(false);}
 });
}
async function verifyDingtalk(){
 if(dingBusy||saving||isEditor())return;
 if(window.top!==window.self){showDingStatus('请从钉钉工作台直接打开登记页。');return;}
 dingBusy=true;refreshDingButton();
 try{
  dingCfg=await api('/api/dingtalk/config');
  if(!dingCfg.configured){showDingStatus('管理员尚未启用钉钉免登；库存可浏览，修改仍需原编辑密码。');return;}
  if(dingEntry&&dingEntry!=='$CORPID$'&&dingEntry!==dingCfg.corpId){showDingStatus('当前组织与实验室应用不匹配，请从正确组织的工作台打开。');return;}
  showDingStatus('正在验证钉钉账号…');
  const code=await dingCode(dingCfg);
  const s=await api('/api/dingtalk/session',{corpId:dingCfg.corpId,code});
  if(s.issuer!=='dingtalk'||typeof s.session!=='string'||typeof s.csrf!=='string')throw Error('钉钉登录未获得服务端授权');
  await useSession(s);
  showDingStatus(s.person?'钉钉账号已验证：'+s.person+'，可直接登记。':'钉钉账号已验证，请填写登记姓名。');
  note(pending?'已验证，请核对／重试同一单':'已验证钉钉账号，可以直接登记。');
 }catch(e){showDingStatus(e.message||'钉钉认证未通过');}finally{dingBusy=false;refreshDingButton();}
}
dingLogin.onclick=verifyDingtalk;
api('/api/dingtalk/config').then(c=>{
 dingCfg=c;refreshDingButton();
 if(!c.configured){showDingStatus('管理员尚未启用钉钉免登；库存可浏览，修改仍需原编辑密码。');return;}
 showDingStatus('实验室成员可从钉钉工作台直接免密登记。');
 if(dingEntry!==null||/DingTalk/i.test(navigator.userAgent))verifyDingtalk(); // only chooses UI; never grants access.
}).catch(()=>showDingStatus('暂时无法读取钉钉状态；请稍后刷新。'));
setInterval(async()=>{
 if(document.hidden||session?.issuer!=='dingtalk')return;
 try{const c=await api('/api/dingtalk/config');if(!c.configured||c.generation!==session?.dtGeneration){dingCfg=c;clearSession();showDingStatus('钉钉授权已更新，请重新验证。');}}catch{}
},30000);
