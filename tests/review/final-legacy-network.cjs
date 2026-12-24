'use strict';

// Preload only in the source-only legacy QA copy. Real transports fail closed.
// The sole exception is a loopback socket listening on a dynamically assigned
// port created by this very test process (the realtime security suite).
const net=require('node:net');
const dns=require('node:dns');
const dgram=require('node:dgram');
const owned=new Set();
const loopback=new Set(['127.0.0.1','localhost','::1']);
let denied=0;
function block(label) {
  denied++;
  return Object.assign(new Error('Legacy QA fence refused '+label),{code:'QA_NETWORK_DENIED'});
}
const listen=net.Server.prototype.listen;
net.Server.prototype.listen=function(...args) {
  const a=args[0];
  const port=typeof a==='object'&&a!==null?a.port:a;
  const host=typeof a==='object'&&a!==null?a.host:args[1];
  if(port!==0||host!=='127.0.0.1')throw block('non-owned listener');
  let bound;
  this.once('listening',()=>{bound=this.address()?.port;if(bound)owned.add(bound);});
  this.once('close',()=>{if(bound)owned.delete(bound);});
  return listen.apply(this,args);
};
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args) {
  const a=Array.isArray(args[0])?args[0]:args;
  const opts=a[0]&&typeof a[0]==='object'?a[0]:null;
  const port=opts?Number(opts.port):Number(a[0]);
  const host=opts?(opts.host||'localhost'):(typeof a[1]==='string'?a[1]:'localhost');
  if(!loopback.has(host)||!owned.has(port))throw block('socket outside owned loopback fixture');
  return connect.apply(this,args);
};
const lookup=dns.lookup;
dns.lookup=function(host,...args) {
  if(!loopback.has(host))throw block('external DNS');
  return lookup.call(this,host,...args);
};
for(const obj of [dns,dns.promises]) {
  for(const name of Object.keys(obj))if(/^resolve|^reverse$|^lookupService$/.test(name)&&typeof obj[name]==='function')
    obj[name]=()=>{throw block('external DNS resolver');};
}
dgram.createSocket=()=>{throw block('UDP socket');};
globalThis.fetch=async (input)=>{
  // Product boundary calls must be mocked explicitly, not accidentally
  // succeed against a live gateway/DB. WS uses its own guarded socket.
  let allowed=false;
  try {const url=new URL(typeof input==='string'?input:input.url||input);allowed=loopback.has(url.hostname)&&owned.has(Number(url.port));}catch{}
  if(!allowed)throw block('unmocked HTTP fetch');
  throw block('unexpected fetch in realtime fixture');
};
process.on('exit',()=>{
  if(denied){console.error('QA_NETWORK_FENCE_DENIED='+denied);process.exitCode=1;}
});
