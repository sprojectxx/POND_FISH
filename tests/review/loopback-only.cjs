// Only loaded by this temporary Next process. Refuse external TCP (incl. external HTTP/fetch).
const net=require('node:net');
const orig=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args) {
  const a=Array.isArray(args[0])?args[0]:args;
  const opt=(a[0] && typeof a[0]==='object')?a[0]:null;
  const host=opt?opt.host:typeof a[1]==='string'?a[1]:null;
  if(host && !['127.0.0.1','::1','localhost'].includes(host)) throw Error('External connections disabled in the local review');
  return orig.apply(this,args);
};
