const e=new TextDecoder;var t=class{data=/* @__PURE__ */ new Uint32Array(64);length=0;push(e){if(this.length===this.data.length){let e=new Uint32Array(this.data.length*2);e.set(this.data),this.data=e}this.data[this.length++]=e}done(){return this.data.slice(0,this.length)}};function n(e){return e.length>=12&&e[0]===87&&e[1]===80&&e[2]===73&&e[3]===76&&e[4]===79&&e[5]===71}function r(r){let i=new Uint8Array(r),a=new DataView(r);if(!n(i))throw Error(`This file is not a WPILOG recording.`);let o=a.getUint16(6,!0);if(o!==256)throw Error(`Unsupported WPILOG version ${o>>8}.${o&255}. Studio reads version 1.0.`);let s=a.getUint32(8,!0);if(12+s>i.length)throw Error(`The file's header is cut off.`);let c=e.decode(i.subarray(12,12+s)),l=/* @__PURE__ */ new Map,u=/* @__PURE__ */ new Map,d=[],f={},p=/* @__PURE__ */ new Set,m=1/0,h=-1/0,g,_=12+s,v=i.length,y=(t,n)=>{if(t+4>n)throw Error(`bad string`);let r=a.getUint32(t,!0);if(t+4+r>n)throw Error(`bad string`);return[e.decode(i.subarray(t+4,t+4+r)),t+4+r]};for(;_<v;){let n=_,r=i[_],o=(r&3)+1,s=(r>>2&3)+1,c=(r>>4&7)+1,b=_+1+o+s+c;if(r&128||b>v){g=`The log ends in the middle of a record; everything before it was read.`;break}let x=_+1,S=0;for(let e=0;e<o;e++)S+=i[x++]*2**(8*e);let C=0;for(let e=0;e<s;e++)C+=i[x++]*2**(8*e);let w=0;for(let e=0;e<c;e++)w+=i[x++]*2**(8*e);let T=x+C;if(T>v){g=`The log ends in the middle of a record; everything before it was read.`;break}if(_=T,S===0){if(C<5)continue;let e=i[x],n=a.getUint32(x+1,!0);try{if(e===0){let[e,r]=y(x+5,T),[i,a]=y(r,T),[o]=y(a,T),s=u.get(e);s===void 0&&u.set(e,i);let c=s===void 0||s===i?e:`${e}\u0000${i}`,f=l.get(c);f?o&&(f.info.metadata=o):(f={info:{key:c,name:e,type:i,metadata:o},records:new t},l.set(c,f),i===`structschema`&&e.startsWith(`/.schema/struct:`)&&p.add(f)),d[n]=f}else if(e===1)d[n]=void 0;else if(e===2){let[e]=y(x+5,T),t=d[n];t&&(t.info.metadata=e)}}catch{}continue}let E=d[S];if(!E)continue;let D=w/1e6;D<m&&(m=D),D>h&&(h=D),E.records.push(n),p.has(E)&&(f[E.info.name.slice(16)]=e.decode(i.subarray(x,T)))}m===1/0&&(m=h=0);let b=[];for(let e of l.values()){let t=e.records.done();b.push({...e.info,records:t,count:t.length})}return b.sort((e,t)=>e.name<t.name?-1:+(e.name>t.name)),{entries:b,schemas:f,header:c,start:m,end:h,...g?{truncated:g}:{}}}const i=new TextEncoder,a=2**32;var o=class{buf;view;length=0;entries=/* @__PURE__ */ new Map;firstType=/* @__PURE__ */ new Map;nextId=1;constructor(e,t=1<<20){this.buf=new Uint8Array(Math.max(65536,t)),this.view=new DataView(this.buf.buffer);let n=i.encode(e);this.reserve(12+n.length),this.buf.set(i.encode(`WPILOG`),0),this.view.setUint16(6,256,!0),this.view.setUint32(8,n.length,!0),this.buf.set(n,12),this.length=12+n.length}reserve(e){if(this.length+e<=this.buf.length)return;let t=this.buf.length;for(;t<this.length+e;)t*=2;let n=new Uint8Array(t);n.set(this.buf.subarray(0,this.length)),this.buf=n,this.view=new DataView(n.buffer)}begin(e,t,n){this.reserve(17+n);let r=this.length,i=this.view,o=t>0?Math.round(t):0;return this.buf[r]=127,i.setUint32(r+1,e,!0),i.setUint32(r+5,n,!0),i.setUint32(r+9,o%a,!0),i.setUint32(r+13,Math.floor(o/a),!0),this.length=r+17+n,r+17}entry(e,t,n=``){let r=this.firstType.get(e);r===void 0&&this.firstType.set(e,t);let a=r===void 0||r===t?e:`${e}\u0000${t}`,o=this.entries.get(a);if(o)return o;let s=this.nextId++,c=i.encode(e),l=i.encode(t),u=i.encode(n),d=this.begin(0,0,17+c.length+l.length+u.length),f=this.view;this.buf[d]=0,f.setUint32(d+1,s,!0);let p=d+5;for(let e of[c,l,u])f.setUint32(p,e.length,!0),this.buf.set(e,p+4),p+=4+e.length;let m={id:s,type:t,lastAt:-1,lastSize:0};return this.entries.set(a,m),m}settle(e,t,n,r){if(r&&e.lastAt>=0&&e.lastSize===n){let r=this.buf,i=!0;for(let a=0;a<n;a++)if(r[e.lastAt+a]!==r[t+a]){i=!1;break}if(i){this.length=t-17;return}}e.lastAt=t,e.lastSize=n}double(e,t,n,r=!0){let i=this.begin(e.id,t,8);this.view.setFloat64(i,n,!0),this.settle(e,i,8,r)}boolean(e,t,n,r=!0){let i=this.begin(e.id,t,1);this.buf[i]=+!!n,this.settle(e,i,1,r)}doubles(e,t,n,r=!0){let i=this.begin(e.id,t,n.length*8);for(let e=0;e<n.length;e++)this.view.setFloat64(i+e*8,n[e],!0);this.settle(e,i,n.length*8,r)}string(e,t,n,r=!0){this.bytes(e,t,i.encode(n),r)}bytes(e,t,n,r=!0){let i=this.begin(e.id,t,n.length);this.buf.set(n,i),this.settle(e,i,n.length,r)}finish(){return this.buf.buffer.slice(0,this.length)}};const s=e=>e.length>=4?new DataView(e.buffer,e.byteOffset,e.byteLength).getInt32(0):-1;function c(e,t){return Number(e.getBigInt64(t))-2082844800+e.getUint32(t+8)/2**32+e.getUint32(t+12)/2**64}function l(e,t){let n=s(e);if(e.length<20)throw Error(`This ${t} file is too short to be a Driver Station log.`);if(n!==4)throw Error(`This ${t} file is version ${n}; Studio reads Driver Station logs of version 4 (2016 and later).`)}function u(e,t){let n=e??t,r=c(new DataView(n.buffer,n.byteOffset,n.byteLength),4);return`Driver Station log (${e&&t?`.dslog + .dsevents`:e?`.dslog`:`.dsevents`})${Number.isFinite(r)&&r>0?`, started ${(/* @__PURE__ */ new Date(r*1e3)).toISOString()}`:``}`}function d(e,t){let n=new DataView(t.buffer,t.byteOffset,t.byteLength),r=t,i=t.length,a=e.entry(`/DSLog/TripTimeMS`,`double`),o=e.entry(`/DSLog/PacketLoss`,`double`),s=e.entry(`/DSLog/BatteryVoltage`,`double`),c=e.entry(`/DSLog/CPUUtilization`,`double`),l=e.entry(`/DSLog/Status/Brownout`,`boolean`),u=e.entry(`/DSLog/Status/Watchdog`,`boolean`),d=e.entry(`/DSLog/Status/DSTeleop`,`boolean`),f=e.entry(`/DSLog/Status/DSDisabled`,`boolean`),p=e.entry(`/DSLog/Status/RobotTeleop`,`boolean`),m=e.entry(`/DSLog/Status/RobotAuto`,`boolean`),h=e.entry(`/DSLog/Status/RobotDisabled`,`boolean`),g=e.entry(`/DSLog/CANUtilization`,`double`),_=e.entry(`/DSLog/PowerDistributionCurrents`,`double[]`),v=/* @__PURE__ */ new Float64Array(24),y=/* @__PURE__ */ new Float64Array(16),b=/* @__PURE__ */ new Float64Array,x=0,S=20;for(let t=0;S+14<=i;t++){let C=r[S+13];if(S+14+(C===33?33:C===25?25:0)>i)break;let w=t*2e4,T=r[S+5],E=n.getUint16(S+2)/256;if(E>20?E=x:x=E,e.double(a,w,r[S]*.5),e.double(o,w,Math.min(Math.max(n.getInt8(S+1)*.04,0),1)),e.double(s,w,E),e.double(c,w,r[S+4]*.005),e.boolean(l,w,!(T&128)),e.boolean(u,w,!(T&64)),e.boolean(d,w,!(T&32)),e.boolean(f,w,!(T&8)),e.boolean(p,w,!(T&4)),e.boolean(m,w,!(T&2)),e.boolean(h,w,!(T&1)),e.double(g,w,r[S+6]*.005),S+=14,C===33){let t=S+1;for(let e=0;e<20;e++){let n=Math.floor(e/3)*32+e%3*10,i=t+(n>>3),a=r[i]|r[i+1]<<8|r[i+2]<<16;v[e]=(a>>(n&7)&1023)/8}for(let e=0;e<4;e++)v[20+e]=r[t+27+e]/16;e.doubles(_,w,v),S+=33}else if(C===25){let t=S+1;for(let e=0;e<16;e++){let n=Math.floor(e/6)*64+e%6*10,i=t+(n>>3),a=r[i]|r[i+1]<<8;y[e]=(a>>(n&7)&255)/8}e.doubles(_,w,y),S+=25}else e.doubles(_,w,b)}}const f=[`<TagVersion>`,`<time>`,`<count>`,`<flags>`,`<Code>`,`<location>`,`<stack>`];function p(e){let t=e;for(let e of f){let n=t.indexOf(e);for(;n>=0;){let r=t.indexOf(`<`,n+1);t=r<0?t.slice(0,n):t.slice(0,n)+t.slice(r),n=t.indexOf(e)}}return t.replaceAll(`<message> `,``).replaceAll(`<details> `,``).trim()}function m(e,t){let n=new DataView(t.buffer,t.byteOffset,t.byteLength),r=new TextDecoder,i=e.entry(`/DSEvents`,`string`),a=c(n,4),o=20;for(;o+20<=t.length;){let s=c(n,o),l=n.getInt32(o+16);if(o+=20,l<0||o+l>t.length)break;let u=p(r.decode(t.subarray(o,o+l)));o+=l,e.string(i,(s-a)*1e6,u,!1)}}function h(e,t){if(!e&&!t)throw Error(`No Driver Station log to open.`);e&&l(e,`.dslog`),t&&l(t,`.dsevents`);let n=new o(u(e,t),(e?.length??0)*4+(t?.length??0)*2);return e&&d(n,e),t&&m(n,t),n.finish()}new TextDecoder,new TextDecoder;const g=new TextEncoder;new TextDecoder;function _(e,t){let n=(e,n)=>{if(!Array.isArray(t))return null;let r=new Uint8Array(t.length*e),i=new DataView(r.buffer);return t.forEach((t,r)=>n(i,r*e,Number(t))),r};switch(e){case`double`:{if(typeof t!=`number`)return null;let e=/* @__PURE__ */ new Uint8Array(8);return new DataView(e.buffer).setFloat64(0,t,!0),e}case`float`:{if(typeof t!=`number`)return null;let e=/* @__PURE__ */ new Uint8Array(4);return new DataView(e.buffer).setFloat32(0,t,!0),e}case`int`:case`int64`:{if(typeof t!=`number`)return null;let e=/* @__PURE__ */ new Uint8Array(8);return new DataView(e.buffer).setBigInt64(0,BigInt(Math.trunc(t)),!0),e}case`boolean`:return typeof t==`boolean`?Uint8Array.of(+!!t):null;case`string`:case`json`:return typeof t==`string`?g.encode(t):null;case`double[]`:return n(8,(e,t,n)=>e.setFloat64(t,n,!0));case`float[]`:return n(4,(e,t,n)=>e.setFloat32(t,n,!0));case`int[]`:case`int64[]`:return n(8,(e,t,n)=>e.setBigInt64(t,BigInt(Math.trunc(n)),!0));case`boolean[]`:return Array.isArray(t)?Uint8Array.from(t,e=>+!!e):null;case`string[]`:{if(!Array.isArray(t))return null;let e=t.map(e=>g.encode(String(e))),n=new Uint8Array(4+e.reduce((e,t)=>e+4+t.length,0)),r=new DataView(n.buffer);r.setUint32(0,e.length,!0);let i=4;for(let t of e)r.setUint32(i,t.length,!0),n.set(t,i+4),i+=4+t.length;return n}}return t instanceof Uint8Array?t:typeof t==`string`?g.encode(t):null}const v=/^([0-9a-f]{2}-)+[0-9a-f]{2}(-\.\.\.)?$/,y=/^[0-9a-f]{2}$/;function b(e,t=0){let n=e.split(`,`);if(!e.includes(`"`)||n.length===t)return n;let r=[],i=``,a=!1;for(let t=0;t<e.length;t++){let n=e[t];a?n===`"`&&e[t+1]===`"`?(i+=`"`,t++):n===`"`?a=!1:i+=n:n===`"`&&i===``?a=!0:n===`,`?(r.push(i),i=``):i+=n}return r.push(i),r}const x=e=>Uint8Array.from(e.split(`-`).filter(e=>e!==`...`),e=>parseInt(e,16));var S=class{arrayType=/* @__PURE__ */ new Map;w;constructor(e){this.w=e}put(e,t,n){let r=n.trim();if(r===``)return;let i=r.charCodeAt(0);if(i>=48&&i<=57||i===45){let n=Number(r);if(!Number.isNaN(n))return this.w.double(this.w.entry(e,`double`),t,n)}else if(r===`true`||r===`false`)return this.w.boolean(this.w.entry(e,`boolean`),t,r===`true`);else if(i===34&&r.length>1&&r.endsWith(`"`)&&!r.includes(`\\`)&&r.indexOf(`"`,1)===r.length-1)return this.w.string(this.w.entry(e,`string`),t,r.slice(1,-1));if(r===`(empty)`)return this.w.bytes(this.w.entry(e,`raw`),t,/* @__PURE__ */ new Uint8Array);if(v.test(r))return this.w.bytes(this.w.entry(e,`raw`),t,x(r));if(r.startsWith(`[`)&&r.endsWith(`]`)){let n=r.slice(1,-1),i=n.length===0?[]:n.split(/;\s*/);i.at(-1)===`...`&&i.pop();try{return this.value(e,t,i.map(e=>JSON.parse(e)))}catch{}}let a;try{a=JSON.parse(r)}catch{if(y.test(r))return this.w.bytes(this.w.entry(e,`raw`),t,Uint8Array.of(parseInt(r,16)));a=r}this.value(e,t,a)}value(e,t,n){let r=this.w;if(n!=null){if(typeof n==`number`)return r.double(r.entry(e,`double`),t,n);if(typeof n==`boolean`)return r.boolean(r.entry(e,`boolean`),t,n);if(typeof n==`string`)return r.string(r.entry(e,`string`),t,n);if(Array.isArray(n)){let i=e=>n.every(t=>typeof t===e),a=n.length===0?this.arrayType.get(e)??`double[]`:i(`number`)?`double[]`:i(`boolean`)?`boolean[]`:i(`string`)?`string[]`:null;if(a)return this.arrayType.set(e,a),r.bytes(r.entry(e,a),t,_(a,n));r.double(r.entry(`${e}/length`,`double`),t,n.length),n.forEach((n,r)=>this.value(`${e}/${r}`,t,n));return}if(typeof n==`object`)for(let[r,i]of Object.entries(n))this.value(`${e}/${r}`,t,i)}}};function C(e){let t=new TextDecoder().decode(e).replace(/^﻿/,``).split(/\r?\n/),n=b(t[0]??``).map(e=>e.trim());if(n[0]?.toLowerCase()!==`timestamp`||n.length<2)throw Error(`This CSV file is not a log Studio can read. Its first row must be "Timestamp,Key,Value" (one value per row) or "Timestamp,<signal>,<signal>,…" (a column per signal), as AdvantageScope exports.`);let r=n.length===3&&n[1].toLowerCase()===`key`&&n[2].toLowerCase()===`value`,i=e=>{if(t[e].trim()===``)return null;let i=b(t[e],n.length);if(r&&i.length>3&&(i=[i[0],i[1],i.slice(2).join(`,`)]),i.length!==n.length)throw Error(`Row ${e+1} of the CSV file has ${i.length} columns; the header has ${n.length}.`);let a=Number.parseFloat(i[0]);if(!Number.isFinite(a))throw Error(`Row ${e+1} of the CSV file has no timestamp ("${i[0]}").`);return[a,i]},a=t=>{let a=new o(`Converted from CSV`,e.length*2),s=new S(a),c=-1/0;for(let e of t){let t=i(e);if(!t)continue;let[a,o]=t;if(a<c)return null;c=a;let l=a*1e6;if(r)s.put(o[1],l,o[2]);else for(let e=1;e<o.length;e++)s.put(n[e],l,o[e])}return a.finish()},s=Array.from({length:t.length-1},(e,t)=>t+1),c=a(s);if(c)return c;let l=s.map(e=>i(e)?.[0]??0);return a(s.sort((e,t)=>l[e-1]-l[t-1]||e-t))}const w=new TextDecoder,T=/* @__PURE__ */ new Set([`boolean`,`int64`,`float`,`double`,`string`,`json`,`boolean[]`,`int64[]`,`float[]`,`double[]`,`string[]`]),E=e=>e.length>=10&&(e[0]===1||e[0]===2)&&e[1]===0;function D(e,t){let n=new Uint8Array(e.length-e.length%t);for(let r=0;r<n.length;r+=t)for(let i=0;i<t;i++)n[r+i]=e[r+t-1-i];return n}var O=class extends Error{};function k(e){let t=e[0];if(t!==1&&t!==2)throw Error(`This RLOG file is revision ${t}; Studio reads RLOG revisions 1 and 2.`);let n=new DataView(e.buffer,e.byteOffset,e.byteLength),r=e.length,i=new o(`Converted from AdvantageKit RLOG (revision ${t})`,r*2),a=/* @__PURE__ */ new Map,s=/* @__PURE__ */ new Map,c=/* @__PURE__ */ new Map,l=2,u=null,d=e=>{if(l+e>r)throw new O},f=()=>(d(1),e[l++]),p=()=>(d(2),l+=2,n.getInt16(l-2)),m=()=>(d(2),l+=2,n.getUint16(l-2)),h=t=>(d(t),l+=t,e.subarray(l-t,l)),g=(e,t,n,r)=>{c.set(e,t),i.bytes(i.entry(e,t),n,r,T.has(t))},_=(e,t,n,r)=>{switch(t){case`int`:case`int64`:r.length===8&&g(e,`int64`,n,D(r,8));return;case`float`:r.length===4&&g(e,`float`,n,D(r,4));return;case`double`:r.length===8&&g(e,`double`,n,D(r,8));return;case`boolean`:r.length===1&&g(e,`boolean`,n,r);return;case`int[]`:case`int64[]`:return g(e,`int64[]`,n,D(r,8));case`float[]`:return g(e,`float[]`,n,D(r,4));case`double[]`:return g(e,`double[]`,n,D(r,8));case`string[]`:{let t=new DataView(r.buffer,r.byteOffset,r.byteLength);if(r.length<4)return;let i=t.getUint32(0),a=new Uint8Array(r.length),o=new DataView(a.buffer);o.setUint32(0,i,!0);let s=4;for(let e=0;e<i&&s+4<=r.length;e++){let e=Math.min(t.getUint32(s),r.length-s-4);o.setUint32(s,e,!0),a.set(r.subarray(s+4,s+4+e),s+4),s+=4+e}return g(e,`string[]`,n,a.subarray(0,s))}default:return g(e,t,n,r.slice())}},v=(e,t)=>{let r=f();switch(r){case 0:{let n=c.get(e);return n?g(e,n,t,n===`double`?/* @__PURE__ */ new Uint8Array(8):n===`boolean`?/* @__PURE__ */ new Uint8Array(1):n===`string[]`?/* @__PURE__ */ new Uint8Array(4):/* @__PURE__ */ new Uint8Array):void 0}case 1:return g(e,`boolean`,t,Uint8Array.of(+!!f()));case 9:return g(e,`raw`,t,Uint8Array.of(f()));case 3:{d(4);let r=/* @__PURE__ */ new Uint8Array(8);return new DataView(r.buffer).setFloat64(0,n.getInt32(l),!0),l+=4,g(e,`double`,t,r)}case 5:return g(e,`double`,t,D(h(8),8));case 7:return g(e,`string`,t,h(m()).slice());case 2:return g(e,`boolean[]`,t,h(m()).map(e=>+!!e));case 10:return g(e,`raw`,t,h(m()).slice());case 4:{let n=m(),r=h(n*4),i=new DataView(r.buffer,r.byteOffset,r.byteLength),a=new Uint8Array(n*8),o=new DataView(a.buffer);for(let e=0;e<n;e++)o.setFloat64(e*8,i.getInt32(e*4),!0);return g(e,`double[]`,t,a)}case 6:{let n=m();return g(e,`double[]`,t,D(h(n*8),8))}case 8:{let n=m(),r=[];for(let e=0;e<n;e++)r.push(h(m()));let i=new Uint8Array(4+r.reduce((e,t)=>e+4+t.length,0)),a=new DataView(i.buffer);a.setUint32(0,n,!0);let o=4;for(let e of r)a.setUint32(o,e.length,!0),i.set(e,o+4),o+=4+e.length;return g(e,`string[]`,t,i)}default:throw Error(`This RLOG file has an unknown value type (${r}) at byte ${l-1}.`)}};try{cycles:for(;l+8<=r;){let i=n.getFloat64(l);if(l+=8,i<0&&(i=0),u!==null&&(Number.isNaN(i)||i<u+1e-4||i>u+60)){l-=7;continue}u=i;let o=i*1e6;for(;l<r;){let n=e[l++];if(n===0)continue cycles;if(n===1){let e=p(),n=w.decode(h(m()));a.set(e,n),t===2&&s.set(e,w.decode(h(m())))}else if(n===2){let e=p(),n=a.get(e)??`/Unknown/${e}`;t===2?_(n,s.get(e)??`raw`,o,h(m())):v(n,o)}}break}}catch(e){if(!(e instanceof O))throw e}return i.finish()}function A(e){let t=[],n=/* @__PURE__ */ new Map,r=null,i=/^BO_\s+(\d+)\s+(\w+):\s*(\d+)\s+(\w+)/,a=/^\s*SG_\s+(\w+)\s*:\s*(\d+)\|(\d+)@([01])([+-])\s*\(\s*([\d.eE-]+)\s*,\s*([\d.eE-]+)\s*\)\s*\[\s*([\d.eE-]+)\s*\|\s*([\d.eE-]+)\s*\]\s*"(.*?)"/,o=/^\s*SIG_VALTYPE_\s+(\d+)\s+(\w+)\s*:\s*(\d+)\s*;/,s=/^\s*CM_\s+SG_\s+(\d+)\s+(\w+)\s*"(.*)";/;for(let c of e.split(/\r?\n/)){let e=i.exec(c);if(e){r={id:Number(e[1]),name:e[2],dlc:Number(e[3]),signals:[]},t.push(r),n.set(r.id,r);continue}if(e=a.exec(c),e&&r){r.signals.push({name:e[1],startBit:Number(e[2]),length:Number(e[3]),littleEndian:e[4]===`1`,signed:e[5]===`-`,factor:parseFloat(e[6]),offset:parseFloat(e[7]),min:parseFloat(e[8]),max:parseFloat(e[9]),unit:e[10],dataType:`int`});continue}if(e=o.exec(c),e){let t=n.get(Number(e[1]))?.signals.find(t=>t.name===e[2]);t&&e[3]===`1`&&(t.dataType=`float`),t&&e[3]===`2`&&(t.dataType=`double`);continue}if(e=s.exec(c),e){let t=n.get(Number(e[1]))?.signals.find(t=>t.name===e[2]);t&&(t.description=e[3])}}return t}function j(e){return e.length===1?`boolean`:e.dataType===`float`||e.dataType===`double`||e.factor!==1&&e.factor!==0?e.length===32&&e.dataType===`float`?`float`:`double`:`int64`}function M(e,t,n){let r;if(e.dataType===`float`||e.dataType===`double`){let i=e.startBit>>3,a=e.dataType===`double`||e.length===64;r=i+(a?8:4)<=t.length?a?n.getFloat64(i,!0):n.getFloat32(i,!0):0}else{let n;if(e.littleEndian){let r=e.startBit>>3,i=e.startBit&7;if(i+e.length<=48){let a=0;for(let e=0,n=1;e<6&&r+e<t.length;e++,n*=256)a+=t[r+e]*n;n=Math.floor(a/2**i)%2**e.length,e.signed&&n>=2**(e.length-1)&&(n-=2**e.length)}else{let a=0n;for(let e=0;e<8&&r+e<t.length;e++)a|=BigInt(t[r+e])<<BigInt(e*8);a=a>>BigInt(i)&(1n<<BigInt(e.length))-1n,e.signed&&a&1n<<BigInt(e.length-1)&&(a-=1n<<BigInt(e.length)),n=a>=BigInt(-(2**53-1))&&a<=BigInt(2**53-1)?Number(a):a}}else{let r=0n,i=e.startBit;for(let n=0;n<e.length;n++){let e=i>>3,n=i&7;r=r<<1n|(e<t.length?BigInt(t[e]>>n&1):0n),i=n===0?i+15:i-1}n=r<=BigInt(2**53-1)?Number(r):r}r=e.factor===1&&e.offset===0?n:Number(n)*e.factor+e.offset}return typeof r==`number`&&(e.min!==0||e.max!==0)&&(r=Math.min(Math.max(r,e.min),e.max)),r}const N={1:`started`,2:`capturing`,3:`stopped`,4:`resumed`,5:`usb-removed`,6:`directory-changed`},P=[`unknown`,`autonomous`,`teleoperated`,`utility`],F=e=>e.length<4?`0.0.0`:`${e[0]}.${e[1]}.${e[2]<<8|e[3]}`;let I=null;const L=(e,t)=>e<<8|t;function R(){if(I)return I;let e=(e,t)=>new Map(A(e).filter(e=>e.name.startsWith(t)).map(e=>[e.id>>6&15,e]));return I=/* @__PURE__ */ new Map([[L(5,2),{name:`Spark`,v1Prefix:`REV/Spark-`,frames:e(`BO_ 2181412864 STATUS_0: 8 Vector__XXX
 SG_ APPLIED_OUTPUT : 0|16@1- (0.00003082369457075716,0) [-1|1] "" Vector__XXX
 SG_ VOLTAGE : 16|12@1+ (0.0073260073260073,0) [0|0] "V" Vector__XXX
 SG_ CURRENT : 28|12@1+ (0.0366300366300366,0) [0|0] "A" Vector__XXX
 SG_ MOTOR_TEMPERATURE : 40|8@1+ (1,0) [0|0] "degC" Vector__XXX
 SG_ HARD_FORWARD_LIMIT_REACHED : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HARD_REVERSE_LIMIT_REACHED : 49|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SOFT_FORWARD_LIMIT_REACHED : 50|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SOFT_REVERSE_LIMIT_REACHED : 51|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ INVERTED : 52|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ PRIMARY_HEARTBEAT_LOCK : 53|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 54|10@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2181412928 STATUS_1: 8 Vector__XXX
 SG_ OTHER_FAULT : 0|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_TYPE_FAULT : 1|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_FAULT : 2|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_FAULT : 3|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ TEMPERATURE_FAULT : 4|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ DRV_FAULT : 5|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_FAULT : 6|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ FIRMWARE_FAULT : 7|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED_ACTIVES : 8|8@1+ (1,0) [0|0] "" Vector__XXX
 SG_ BROWNOUT_WARNING : 16|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERCURRENT_WARNING : 17|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_WARNING : 18|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ EXT_EEPROM_WARNING : 19|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_WARNING : 20|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STALL_WARNING : 21|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET_WARNING : 22|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_WARNING : 23|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_STICKY_FAULT : 24|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_TYPE_STICKY_FAULT : 25|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_STICKY_FAULT : 26|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_STICKY_FAULT : 27|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ TEMPERATURE_STICKY_FAULT : 28|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ DRV_STICKY_FAULT : 29|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_STICKY_FAULT : 30|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ FIRMWARE_STICKY_FAULT : 31|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED_STICKIES : 32|8@1+ (1,0) [0|0] "" Vector__XXX
 SG_ BROWNOUT_STICKY_WARNING : 40|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERCURRENT_STICKY_WARNING : 41|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_STICKY_WARNING : 42|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ EXT_EEPROM_STICKY_WARNING : 43|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_STICKY_WARNING : 44|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STALL_STICKY_WARNING : 45|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET_STICKY_WARNING : 46|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_STICKY_WARNING : 47|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ IS_FOLLOWER : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 49|15@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2181412992 STATUS_2: 8 Vector__XXX
 SG_ PRIMARY_ENCODER_VELOCITY : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ PRIMARY_ENCODER_POSITION : 32|32@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413056 STATUS_3: 8 Vector__XXX
 SG_ ANALOG_VOLTAGE : 0|10@1+ (0.0048973607038123,0) [0|5] "V" Vector__XXX
 SG_ ANALOG_VELOCITY : 10|22@1- (0.007812026887906498,0) [0|0] "" Vector__XXX
 SG_ ANALOG_POSITION : 32|32@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413120 STATUS_4: 8 Vector__XXX
 SG_ EXTERNAL_OR_ALT_ENCODER_VELOCITY : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ EXTERNAL_OR_ALT_ENCODER_POSITION : 32|32@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413184 STATUS_5: 8 Vector__XXX
 SG_ DUTY_CYCLE_ENCODER_VELOCITY : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ DUTY_CYCLE_ENCODER_POSITION : 32|32@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413248 STATUS_6: 8 Vector__XXX
 SG_ UNADJUSTED_DUTY_CYCLE : 0|16@1+ (0.00001541161211566339,0) [0|1] "" Vector__XXX
 SG_ DUTY_CYCLE_PERIOD : 16|16@1+ (1,0) [0|0] "us" Vector__XXX
 SG_ DUTY_CYCLE_NO_SIGNAL : 32|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ DUTY_CYCLE_RESERVED : 33|31@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413312 STATUS_7: 8 Vector__XXX
 SG_ I_ACCUMULATION : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 32|32@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413376 STATUS_8: 8 Vector__XXX
 SG_ SETPOINT : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ IS_AT_SETPOINT : 32|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SELECTED_PID_SLOT : 33|4@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 37|27@1- (1,0) [0|0] "" Vector__XXX

BO_ 2181413440 STATUS_9: 8 Vector__XXX
 SG_ MAXMOTION_POSITION_SETPOINT : 0|32@1- (1,0) [0|0] "" Vector__XXX
 SG_ MAXMOTION_VELOCITY_SETPOINT : 32|32@1- (1,0) [0|0] "" Vector__XXX
CM_ SG_ 2181412864 HARD_FORWARD_LIMIT_REACHED "Whether the forward physical limit switch has been reached";
CM_ SG_ 2181412864 HARD_REVERSE_LIMIT_REACHED "Whether the reverse physical limit switch has been reached";
CM_ SG_ 2181412864 SOFT_FORWARD_LIMIT_REACHED "Whether the forward software-defined position limit has been reached";
CM_ SG_ 2181412864 SOFT_REVERSE_LIMIT_REACHED "Whether the reverse software-defined position limit has been reached";
CM_ SG_ 2181412864 PRIMARY_HEARTBEAT_LOCK "Indicates that the SPARK is in competition mode and will ignore the Secondary Heartbeat until it is power cycled";
CM_ SG_ 2181412928 RESERVED_ACTIVES "Reserved space for future active (non-sticky) faults and warnings";
CM_ SG_ 2181412928 RESERVED_STICKIES "Reserved space for future sticky faults and warnings";
CM_ SG_ 2181412992 PRIMARY_ENCODER_VELOCITY "By default, the unit is RPM, but it can be changed implicitly using the Velocity Conversion Factor parameter";
CM_ SG_ 2181412992 PRIMARY_ENCODER_POSITION "By default, the unit is rotations, but it can be changed implicitly using the Position Conversion Factor parameter";
SIG_VALTYPE_ 2181412992 PRIMARY_ENCODER_VELOCITY : 1;
SIG_VALTYPE_ 2181412992 PRIMARY_ENCODER_POSITION : 1;
CM_ SG_ 2181413056 ANALOG_VELOCITY "By default, the unit is RPM, but it can be changed implicitly using the Analog Velocity Conversion Factor parameter";
CM_ SG_ 2181413056 ANALOG_POSITION "By default, the unit is rotations, but it can be changed implicitly using the Analog Position Conversion Factor parameter";
SIG_VALTYPE_ 2181413056 ANALOG_POSITION : 1;
CM_ SG_ 2181413120 EXTERNAL_OR_ALT_ENCODER_VELOCITY "By default, the unit is RPM, but it can be changed implicitly using the External/Alternate Encoder Velocity Conversion Factor parameter";
CM_ SG_ 2181413120 EXTERNAL_OR_ALT_ENCODER_POSITION "By default, the unit is rotations, but it can be changed implicitly using the External/Alternate Encoder Position Conversion Factor parameter";
SIG_VALTYPE_ 2181413120 EXTERNAL_OR_ALT_ENCODER_VELOCITY : 1;
SIG_VALTYPE_ 2181413120 EXTERNAL_OR_ALT_ENCODER_POSITION : 1;
CM_ SG_ 2181413184 DUTY_CYCLE_ENCODER_VELOCITY "By default, the unit is RPM, but it can be changed implicitly using the Duty Cycle Velocity Conversion Factor parameter";
CM_ SG_ 2181413184 DUTY_CYCLE_ENCODER_POSITION "By default, the unit is rotations, but it can be changed implicitly using the Duty Cycle Position Conversion Factor parameter";
SIG_VALTYPE_ 2181413184 DUTY_CYCLE_ENCODER_VELOCITY : 1;
SIG_VALTYPE_ 2181413184 DUTY_CYCLE_ENCODER_POSITION : 1;
CM_ SG_ 2181413248 UNADJUSTED_DUTY_CYCLE "The duty cycle from 0 to 1, with no inversion or conversion factor applied";
SIG_VALTYPE_ 2181413312 I_ACCUMULATION : 1;
SIG_VALTYPE_ 2181413376 SETPOINT : 1;
CM_ SG_ 2181413440 MAXMOTION_POSITION_SETPOINT "The internal, intermediate position target used by MAXMotion";
CM_ SG_ 2181413440 MAXMOTION_VELOCITY_SETPOINT "The internal, intermediate velocity target used by MAXMotion";
SIG_VALTYPE_ 2181413440 MAXMOTION_POSITION_SETPOINT : 1;
SIG_VALTYPE_ 2181413440 MAXMOTION_VELOCITY_SETPOINT : 1;
`,`STATUS_`),firmware:F}],[L(5,12),{name:`ServoHub`,v1Prefix:`REV/ServoHub-`,frames:e(`BO_ 2349185024 STATUS_0: 5 Vector__XXX
 SG_ VOLTAGE : 0|10@1+ (0.025,0) [0|0] "V" Vector__XXX
 SG_ SERVO_VOLTAGE : 10|10@1+ (0.025,0) [0|0] "V" Vector__XXX
 SG_ DEVICE_CURRENT : 20|10@1+ (0.02,0) [0|0] "A" Vector__XXX
 SG_ PRIMARY_HEARTBEAT_LOCK : 30|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SYSTEM_ENABLED : 31|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ COMMUNICATION_MODE : 32|3@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 35|5@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2349185088 STATUS_1: 8 Vector__XXX
 SG_ REGULATOR_PGOOD_FAULT : 0|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ BROWNOUT : 1|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_WARNING : 2|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_BUS_OFF : 3|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HARDWARE_FAULT : 4|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ FIRMWARE_FAULT : 5|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET : 6|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_0_OVERCURRENT : 7|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_1_OVERCURRENT : 8|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_2_OVERCURRENT : 9|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_3_OVERCURRENT : 10|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_4_OVERCURRENT : 11|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_5_OVERCURRENT : 12|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ LOW_BATTERY_FAULT : 13|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 14|18@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_REGULATOR_PGOOD_FAULT : 32|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_BROWNOUT : 33|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CAN_WARNING : 34|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CAN_BUS_OFF : 35|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_HARDWARE_FAULT : 36|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_FIRMWARE_FAULT : 37|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_HAS_RESET : 38|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_0_OVERCURRENT : 39|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_1_OVERCURRENT : 40|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_2_OVERCURRENT : 41|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_3_OVERCURRENT : 42|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_4_OVERCURRENT : 43|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CHANNEL_5_OVERCURRENT : 44|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_LOW_BATTERY_FAULT : 45|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED_2 : 46|18@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2349185152 STATUS_2: 7 Vector__XXX
 SG_ CHANNEL_0_PULSE_WIDTH : 0|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_1_PULSE_WIDTH : 16|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_2_PULSE_WIDTH : 32|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_0_ENABLED : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_1_ENABLED : 49|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_2_ENABLED : 50|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_0_OUT_OF_RANGE : 51|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_1_OUT_OF_RANGE : 52|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_2_OUT_OF_RANGE : 53|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 54|2@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2349185216 STATUS_3: 7 Vector__XXX
 SG_ CHANNEL_3_PULSE_WIDTH : 0|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_4_PULSE_WIDTH : 16|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_5_PULSE_WIDTH : 32|16@1+ (1,0) [0|0] "uS" Vector__XXX
 SG_ CHANNEL_3_ENABLED : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_4_ENABLED : 49|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_5_ENABLED : 50|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_3_OUT_OF_RANGE : 51|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_4_OUT_OF_RANGE : 52|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CHANNEL_5_OUT_OF_RANGE : 53|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 54|2@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2349185280 STATUS_4: 8 Vector__XXX
 SG_ CHANNEL_0_CURRENT : 0|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ CHANNEL_1_CURRENT : 10|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ CHANNEL_2_CURRENT : 20|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ CHANNEL_3_CURRENT : 30|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ CHANNEL_4_CURRENT : 40|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ CHANNEL_5_CURRENT : 50|10@1+ (0.01,0) [0|0] "A" Vector__XXX
 SG_ RESERVED : 60|4@1+ (1,0) [0|0] "" Vector__XXX
CM_ SG_ 2349185024 COMMUNICATION_MODE "0: None, 1: CAN, 2: RS-485";
`,`STATUS_`),firmware:e=>e.length<3?`0.0.0`:`${e[2]}.${e[1]}.${e[0]}`}],[L(5,7),{name:`Encoder`,v1Prefix:`REV/Encoder-`,frames:e(`BO_ 2265298944 PERIODIC_FRAME_0: 1 Vector__XXX
 SG_ DEVICE_MODEL : 0|8@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2265299008 PERIODIC_FRAME_1: 2 Vector__XXX
 SG_ UNEXPECTED : 0|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET : 1|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_TX : 2|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_RX : 3|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ EEPROM : 4|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RSVD1 : 5|3@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_UNEXPECTED : 8|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_HAS_RESET : 9|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CAN_TX : 10|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_CAN_RX : 11|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_EEPROM : 12|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STICKY_RSVD1 : 13|3@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2265299072 PERIODIC_FRAME_2: 8 Vector__XXX
 SG_ RAWANGLE : 0|32@1- (1,0) [0|0] "Rotations" Vector__XXX
 SG_ ANGLE : 32|32@1- (1,0) [0|0] "Rotations" Vector__XXX

BO_ 2265299136 PERIODIC_FRAME_3: 8 Vector__XXX
 SG_ TIMESTAMP : 0|32@1+ (1,0) [0|0] "ms" Vector__XXX
 SG_ POSITION : 32|32@1- (1,0) [0|0] "Rotations" Vector__XXX

BO_ 2265299200 PERIODIC_FRAME_4: 8 Vector__XXX
 SG_ TIMESTAMP : 0|32@1+ (1,0) [0|0] "ms" Vector__XXX
 SG_ VELOCITY : 32|32@1- (1,0) [0|0] "RPM" Vector__XXX
SIG_VALTYPE_ 2265299072 RAWANGLE : 1;
SIG_VALTYPE_ 2265299072 ANGLE : 1;
SIG_VALTYPE_ 2265299136 POSITION : 1;
SIG_VALTYPE_ 2265299200 VELOCITY : 1;
`,`PERIODIC_FRAME_`),firmware:e=>e.length<6?`0.0.0`:`${e[5]}.${e[4]}.${e[3]}`}],[L(3,2),{name:`A301`,v1Prefix:`REV/A301-`,frames:e(`BO_ 2181281792 STATUS_0: 8 Vector__XXX
 SG_ APPLIED_OUTPUT : 0|16@1- (0.00003082369457075716,0) [-1|1] "" Vector__XXX
 SG_ VOLTAGE : 16|12@1+ (0.0073260073260073,0) [0|0] "V" Vector__XXX
 SG_ CURRENT : 28|12@1+ (0.0366300366300366,0) [0|0] "A" Vector__XXX
 SG_ MOTOR_TEMPERATURE : 40|8@1+ (1,0) [0|0] "degC" Vector__XXX
 SG_ PRIMARY_HEARTBEAT_LOCK : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ GEARBOX_RPM : 49|4@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 53|11@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2181281856 STATUS_1: 8 Vector__XXX
 SG_ OTHER_FAULT : 0|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_TYPE_FAULT : 1|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_FAULT : 2|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_FAULT : 3|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ TEMPERATURE_FAULT : 4|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ DRV_FAULT : 5|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_FAULT : 6|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ FIRMWARE_FAULT : 7|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_STARTUP_FAULT : 8|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED_ACTIVES : 9|5@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERVOLTAGE_WARNING : 14|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_LOOP_SPEED_WARNING : 15|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ BROWNOUT_WARNING : 16|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERCURRENT_WARNING : 17|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_WARNING : 18|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ EXT_EEPROM_WARNING : 19|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_WARNING : 20|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STALL_WARNING : 21|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET_WARNING : 22|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_WARNING : 23|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_STICKY_FAULT : 24|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_TYPE_STICKY_FAULT : 25|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_STICKY_FAULT : 26|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ CAN_STICKY_FAULT : 27|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ TEMPERATURE_STICKY_FAULT : 28|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ DRV_STICKY_FAULT : 29|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_STICKY_FAULT : 30|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ FIRMWARE_STICKY_FAULT : 31|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_STARTUP_STICKY_FAULT : 32|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED_STICKIES : 33|5@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERVOLTAGE_STICKY_WARNING : 38|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ MOTOR_LOOP_SPEED_STICKY_WARNING : 39|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ BROWNOUT_STICKY_WARNING : 40|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OVERCURRENT_STICKY_WARNING : 41|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ESC_EEPROM_STICKY_WARNING : 42|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ EXT_EEPROM_STICKY_WARNING : 43|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ SENSOR_STICKY_WARNING : 44|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ STALL_STICKY_WARNING : 45|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ HAS_RESET_STICKY_WARNING : 46|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ OTHER_STICKY_WARNING : 47|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ IS_FOLLOWER : 48|1@1+ (1,0) [0|0] "" Vector__XXX
 SG_ RESERVED : 49|15@1+ (1,0) [0|0] "" Vector__XXX

BO_ 2181281920 STATUS_2: 8 Vector__XXX
 SG_ ENCODER_VELOCITY : 0|32@1- (1,0) [0|0] "RPM" Vector__XXX
 SG_ RELATIVE_ENCODER_POSITION : 32|32@1- (1,0) [0|0] "rotations" Vector__XXX

BO_ 2181281984 STATUS_3: 8 Vector__XXX
 SG_ RESERVED : 0|32@1+ (1,0) [0|0] "" Vector__XXX
 SG_ ABSOLUTE_ENCODER_POSITION : 32|32@1- (1,0) [0|0] "rotations" Vector__XXX
CM_ SG_ 2181281792 PRIMARY_HEARTBEAT_LOCK "Indicates that the A301 is in competition mode and will ignore the Secondary Heartbeat until it is power cycled";
CM_ SG_ 2181281792 GEARBOX_RPM "0: unknown/disconnected, 1: 215, 2: 500";
CM_ SG_ 2181281856 RESERVED_ACTIVES "Reserved space for future active (non-sticky) faults and warnings";
CM_ SG_ 2181281856 RESERVED_STICKIES "Reserved space for future sticky faults and warnings";
SIG_VALTYPE_ 2181281920 ENCODER_VELOCITY : 1;
SIG_VALTYPE_ 2181281920 RELATIVE_ENCODER_POSITION : 1;
CM_ SG_ 2181281984 RESERVED "Reserved";
SIG_VALTYPE_ 2181281984 ABSOLUTE_ENCODER_POSITION : 1;
`,`STATUS_`),firmware:F}]]),I}function z(e){if(e.length<9)return!1;let t=e[0],n=1+(t&3)+1+(t>>2&3)+1;return String.fromCharCode(...e.subarray(n,n+6))===`REVLOG`}function B(e){let t=R(),n=new DataView(e.buffer,e.byteOffset,e.byteLength),r=new TextDecoder,i=new o(`Converted from REVLOG`,e.length*4),a=0,s=!1,c=0,l=/* @__PURE__ */ new Map,u=/* @__PURE__ */ new Map,d=/* @__PURE__ */ new Map,f=e=>l.get(e)??`CAN_${e}`,p=e=>t.get(L(e>>>16&255,e>>>24&31)),m=(e,t,n)=>a>=2?`REV/${f(t)}/${e.name}-${n}`:`${e.v1Prefix}${n}`,h=e=>n.getUint32(e,!0)+n.getUint32(e+4,!0)*2**32,g=t=>{let n=e[t]??0;return[r.decode(e.subarray(t+1,t+1+n)),t+1+n]},_=(e,t,n,r,a=!0)=>{let o=i.entry(e,t);if(t===`string`)i.string(o,r,String(n),a);else if(t===`boolean`)i.boolean(o,r,!!n,a);else if(t===`double`)i.double(o,r,Number(n),a);else{let e=new Uint8Array(t===`float`?4:8),s=new DataView(e.buffer);t===`float`?s.setFloat32(0,Number(n),!0):s.setBigInt64(0,typeof n==`bigint`?BigInt.asIntN(64,n):BigInt(Math.round(Number(n))||0),!0),i.bytes(o,r,e,a)}},v=(e,t,n)=>{let r=p(t);r&&_(`${m(r,e,t&63)}/FIRMWARE`,`string`,r.firmware(n),a>=2?c:0)},y=/* @__PURE__ */ new Uint8Array(64),b=new DataView(y.buffer),x=(e,t,n,r)=>{let a=p(t),o=a?.frames.get(t>>>6&15);if(!a||!o)return;let s=Math.max(o.dlc,8,n.length),c=s<=y.length?y:new Uint8Array(s);c.fill(0,0,s),c.set(n);let l=c.subarray(0,s),u=c===y?b:new DataView(c.buffer),f=e*2**32+t,h=d.get(f);h||(h=o.signals.map(n=>{let r=n.name.endsWith(`FAULT`)?`/FAULT/`:n.name.endsWith(`WARNING`)?`/WARNING/`:`/`;return i.entry(`${m(a,e,t&63)}${r}${n.name}`,j(n),n.description??n.unit??``)}),d.set(f,h)),o.signals.forEach((e,t)=>{let n=h[t],a=M(e,l,u);if(n.type===`boolean`)i.boolean(n,r,a!==0&&a!==0n);else if(n.type===`double`)i.double(n,r,Number(a));else if(n.type===`float`){let e=/* @__PURE__ */ new Uint8Array(4);new DataView(e.buffer).setFloat32(0,Number(a),!0),i.bytes(n,r,e)}else{let e=/* @__PURE__ */ new Uint8Array(8);new DataView(e.buffer).setBigInt64(0,typeof a==`bigint`?BigInt.asIntN(64,a):BigInt(Math.round(a)),!0),i.bytes(n,r,e)}})},S=(e,t)=>{if(e.length<8||String.fromCharCode(...e.subarray(0,6))!==`REVLOG`)throw Error(`This REVLOG file is damaged: its header is not a REVLOG header.`);let n=e[6],r=e[7];if(n>2)throw Error(`This REVLOG uses format version ${n}.${r}; Studio reads REVLOG formats up to 2.x.`);a=n,e.length>=16&&(c=h(t+8))},C=(t,r,i)=>{let o=e.subarray(r,r+i);if(a===0&&(a=t===3?2:1),a===1){if(t===1){s=!0;for(let e=0;e+10<=i;e+=10)v(0,n.getUint32(r+e,!0),o.subarray(e+4,e+10))}else if(t===2){s=!0;for(let e=0;e+16<=i;e+=16)x(0,n.getUint32(r+e+4,!0),o.subarray(e+8,e+16),n.getUint32(r+e,!0)*1e3)}return}switch(s=!0,t){case 3:return S(o,r);case 4:{let e=0;for(;e+2<=i;){let t=o[e],[n,i]=g(r+e+1);l.set(t,n),e=i-r}return}case 5:{let e=0;for(;e+6<=i;){let t=o[e+5];if(e+6+t>i)break;v(o[e],n.getUint32(r+e+1,!0),o.subarray(e+6,e+6+t)),e+=6+t}return}case 6:{if(i<9)return;let e=h(r),t=o[8],a=9;for(;a+7<=i;){let s=e+n.getUint16(r+a,!0),l=o[a+6];if(a+7+l>i)break;x(t,n.getUint32(r+a+2,!0),o.subarray(a+7,a+7+l),s),s>c&&(c=s),a+=7+l}return}case 7:{if(i<16)return;let e=h(r),t=n.getUint32(r+12,!0);c=e,_(`DS:controlWord/enabled`,`boolean`,(t>>>26&1)==1,e),_(`DS:controlWord/robotMode`,`string`,P[t>>>24&3],e);return}case 8:{if(i<13)return;let e=h(r);_(`DS:matchInfo/eventName`,`string`,g(r+12)[0],e),_(`DS:matchInfo/matchType`,`int64`,o[8],e),_(`DS:matchInfo/matchNumber`,`int64`,n.getUint16(r+9,!0),e);return}case 9:{if(i<10)return;let e=h(r),t=o[8],[n]=g(r+9),a=N[t]??`event-${t}`;_(`REV/StatusLogger/Event`,`string`,n?`${a}: ${n}`:a,e,!1);return}case 10:{if(i<8)return;let e=h(r);for(let t=8;t+6<=i;t+=6){let i=o[t];if(o[t+1]!==1)continue;let a=(u.get(i)??0)+n.getUint32(r+t+2,!0);u.set(i,a),_(`REV/StatusLogger/${f(i)}/DroppedFrames`,`int64`,a,e,!1)}return}}},w=0;for(;w<e.length;){let t=e[w],n=(t&3)+1,r=(t>>2&3)+1,i=w+1;if(i+n+r>e.length)break;let a=0,o=0;for(let t=0;t<n;t++)a+=e[i++]*2**(8*t);for(let t=0;t<r;t++)o+=e[i++]*2**(8*t);if(o>5242880||i+o>e.length)break;C(a,i,o),w=i+o}if(!s)throw Error(`This REVLOG file has no records Studio can read.`);return i.finish()}const V=e=>e.toLowerCase().replace(/\.gz$/,``),H=e=>{let t=V(e),n=t.lastIndexOf(`.`);return n<0?``:t.slice(n+1)},U=e=>e.length>=2&&e[0]===31&&e[1]===139;function W(e,t){if(n(t))return`wpilog`;if(t.length>=6&&t[0]===253&&t[1]===55&&t[2]===122&&t[3]===88&&t[4]===90&&t[5]===0)return`wpilogxz`;switch(H(e)){case`wpilog`:return`wpilog`;case`dslog`:return`dslog`;case`dsevents`:return`dsevents`;case`csv`:return`csv`;case`rlog`:return`rlog`;case`revlog`:return`revlog`;case`hoot`:return`hoot`;case`wpilogxz`:return`wpilogxz`;case`log`:return`roadrunner`}return E(t)?`rlog`:z(t)?`revlog`:s(t)===4?new TextDecoder().decode(t.subarray(40,52))===`<TagVersion>`?`dsevents`:`dslog`:/^﻿?timestamp,/i.test(new TextDecoder().decode(t.subarray(0,16)))?`csv`:`unknown`}function G(e,t){switch(e){case`hoot`:return`${t} is a CTRE Hoot log. Hoot logs can only be read with CTRE's owlet converter: export it to WPILOG (owlet "${t}" out.wpilog -f wpilog, or Tuner X → Log Extractor) and open the .wpilog.`;case`wpilogxz`:return`${t} is an xz-compressed WPILOG. Decompress it first (xz -d, or 7-Zip) and open the .wpilog inside.`;case`roadrunner`:return`${t} looks like a Road Runner (FTC) log, which Studio does not read. Studio opens WPILOG, Driver Station (.dslog/.dsevents), CSV, RLOG and REVLOG files.`;default:return`Studio can't tell what kind of log ${t} is. It opens WPILOG (.wpilog, .wpilog.gz), Driver Station (.dslog, .dsevents), CSV, AdvantageKit RLOG and REVLOG files.`}}function K(e){if(!e.length)throw Error(`No log to open.`);let t=e.map(e=>({...e,format:W(e.name,e.bytes)})),n=t.find(e=>e.format===`dslog`),r=t.find(e=>e.format===`dsevents`),i=t[0];if(i.format===`dslog`||i.format===`dsevents`)return{buffer:h(n?.bytes??null,r?.bytes??null),format:i.format};let{bytes:a,name:o,format:s}=i;switch(s){case`wpilog`:{let e=a.buffer;return{buffer:a.byteOffset===0&&a.byteLength===e.byteLength?e:e.slice(a.byteOffset,a.byteOffset+a.byteLength),format:s}}case`csv`:return{buffer:C(a),format:s};case`rlog`:return{buffer:k(a),format:s};case`revlog`:return{buffer:B(a),format:s};default:throw Error(G(s,o))}}const q=async e=>new Response(new Blob([e]).stream().pipeThrough(new DecompressionStream(`gzip`))).arrayBuffer();async function J(e,t){let n=new Uint8Array(t);return{name:e,bytes:U(n)?new Uint8Array(await q(t)):n}}self.onmessage=async e=>{let{id:t,name:n=`log.wpilog`,extra:i=[]}=e.data;try{let a=await Promise.all([J(n,e.data.buffer),...i.map(e=>J(e.name,e.buffer))]),o=performance.now(),{buffer:s,format:c}=K(a),l=r(s),u=performance.now()-o;self.postMessage({id:t,index:l,buffer:s,ms:u,format:c},[s,...l.entries.map(e=>e.records.buffer)])}catch(e){self.postMessage({id:t,error:e instanceof Error?e.message:String(e)})}};