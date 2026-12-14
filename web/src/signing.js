// Browser Web Crypto signs receipts. Keep the private key in IndexedDB.
const bytes = text => new TextEncoder().encode(text);
const hex = value => Array.from(new Uint8Array(value), n => n.toString(16).padStart(2, '0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g) || [], n => parseInt(n, 16));

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('transact-keys-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function walletKeys(id) {
  const db = await database();
  try {
    const existing = await new Promise((resolve, reject) => {
      const request = db.transaction('keys').objectStore('keys').get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (existing) return existing;
    const keys = await crypto.subtle.generateKey({name:'ECDSA', namedCurve:'P-256'}, false, ['sign','verify']);
    await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', 'readwrite');
      tx.objectStore('keys').put(keys, id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    return keys;
  } finally { db.close(); }
}
export async function publicKey(keys) {
  return hex(await crypto.subtle.exportKey('raw', keys.publicKey));
}
// Web Crypto uses fixed-width r||s; Python cryptography uses DER integers.
function toDer(raw) {
  function integer(part) {
    let a = Array.from(part);
    while (a.length > 1 && a[0] === 0) a.shift();
    if (a[0] & 128) a.unshift(0);
    return [2, a.length, ...a];
  }
  const r = integer(raw.slice(0,32)), s = integer(raw.slice(32));
  return Uint8Array.from([48,r.length+s.length,...r,...s]);
}
function fromDer(der) {
  if (der[0] !== 48 || der[1] !== der.length-2) throw Error('Invalid voucher signature');
  const result = new Uint8Array(64);
  let offset = 2;
  for (let i=0;i<2;i++) {
    if (der[offset++] !== 2) throw Error('Invalid signature');
    const n = der[offset++];
    let a = der.slice(offset,offset+n); offset += n;
    if (a.length === 33 && a[0] === 0) a = a.slice(1);
    if (!a.length || a.length > 32) throw Error('Invalid signature');
    result.set(a,i*32+32-a.length);
  }
  if (offset !== der.length) throw Error('Invalid signature');
  return result;
}
export function expiryTime(v) {
  // The original API serializes naive UTC datetimes.
  return Date.parse(/Z$|[+-]\d{2}:\d{2}$/.test(v.expiry) ? v.expiry : v.expiry+'Z');
}
export async function verifyVoucher(v, serverHex) {
  const key = await crypto.subtle.importKey('raw',unhex(serverHex),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const message = [v.id,v.wallet_id,v.amount.toFixed(2),Math.floor(expiryTime(v)/1000)].join(':');
  return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,fromDer(unhex(v.signature)),bytes(message));
}
// Match the Python backend's naive UTC ISO representation.
function timestampForSigning(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/.test(value) || !Number.isFinite(Date.parse(value+'Z'))) {
    throw Error('Use a UTC timestamp without a timezone suffix, as in the original receipt.');
  }
  const [whole, fraction=''] = value.split('.');
  return Number(fraction) ? whole+'.'+fraction.padEnd(6,'0') : whole;
}
function payload(r) {
  return [r.voucher_id,r.sender_wallet_id,r.receiver_wallet_id,Number(r.amount).toFixed(2),r.sequence_number,timestampForSigning(r.timestamp)].join(':');
}
export async function signReceiptCopy(keys, receipt) {
  const normalized = {...receipt,timestamp:timestampForSigning(receipt.timestamp)};
  const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,bytes(payload(normalized)));
  return {...normalized,signature:hex(toDer(new Uint8Array(signature)))};
}
export async function verifyReceipt(receipt, keyHex) {
  if (!/^04[0-9a-fA-F]{128}$/.test(keyHex)) throw Error('Invalid public key: expected a 65-byte uncompressed P-256 point.');
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(receipt.signature)) throw Error('Invalid signature encoding.');
  let key;
  try {key = await crypto.subtle.importKey('raw',unhex(keyHex),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);}
  catch {throw Error('Invalid public key: the edited value is not a valid P-256 curve point.');}
  return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,fromDer(unhex(receipt.signature)),bytes(payload(receipt)));
}
export async function signReceipt(keys, voucher, recipient, amount, sequence) {
  const timestamp = new Date().toISOString().replace(/Z$/, '');
  return signReceiptCopy(keys, {
    voucher_id:voucher.id,sender_wallet_id:voucher.wallet_id,receiver_wallet_id:recipient,
    amount,sequence_number:sequence,timestamp
  });
}
