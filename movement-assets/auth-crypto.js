'use strict';
// A password-equivalent credential exists only transiently in this document's memory.
// A slow browser-side KDF avoids the hosted Worker's PBKDF2 iteration cap. The
// Worker additionally verifies an independently peppered HMAC, not this credential.
window.StockEditCrypto=Object.freeze({
 newSalt:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join(''),
 randomPassword:()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join(''),
 async derive(password,salt,rounds=600000){
  if(typeof password!=='string'||password.length<6||password.length>128)throw Error('编辑密码须为6–128个字符');
  if(!/^[a-f0-9]{32}$/.test(salt)||rounds!==600000)throw Error('密码设置或验证参数不正确');
  const bytes=new TextEncoder().encode(password),key=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveBits']);
  bytes.fill(0);
  const proof=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(salt.match(/../g),x=>parseInt(x,16)),iterations:rounds},key,256);
  return Array.from(new Uint8Array(proof),x=>x.toString(16).padStart(2,'0')).join('');
 }
});
