
const $ = id => document.getElementById(id);
const enc = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
const unhex = s => Uint8Array.from(s.match(/../g) || [], x => parseInt(x,16));
const rupees = n => n == null ? '—' : new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n);
const state = {step:0, online:true, busy:false, payer:null, merchant:null, keys:null, serverKey:null, voucher:null, pending:[], last:null, seq:0, localRemaining:null, payerBalance:null, merchantBalance:null, ledger:[], message:'', error:false};
const notes = [
 ['Online escrow','The server registers our demo public key, deducts fictional funds and signs a voucher. Its amount, owner, identifier and expiry are bound by the server signature.'],
 ['Local signing','The browser signs a canonical receipt with a non-exportable P-256 software private key. The sequence advances locally. There is no API call during this simulated offline stage.'],
 ['Merchant acceptance','Verify the server voucher signature and the payer receipt signature locally using cached public keys. Acceptance is provisional: a disconnected merchant cannot know global spending state.'],
 ['Atomic clearing','The real FastAPI endpoint checks signature, ownership, expiry, sequence and limits. SQLite serializes writes and a partial unique index prevents duplicate settlement.'],
 ['Integrity checks','Retry the same receipt, submit a separately signed conflicting receipt, a sequence gap or an oversized amount. The results are returned by the real backend, not scripted UI messages.']
];
// Web Crypto ECDSA signatures are raw r||s; Python cryptography expects ASN.1 DER.
function rawToDer(raw) {
 const integer = bytes => {let a=Array.from(bytes);while(a.length>1 && a[0]===0)a.shift();if(a[0]&128)a.unshift(0);return [2,a.length,...a];};
 const r=integer(raw.slice(0,32)),s=integer(raw.slice(32,64));
 return Uint8Array.from([48,r.length+s.length,...r,...s]);
}
function derToRaw(der) {
 if(der[0]!==48 || der[1]!==der.length-2) throw Error('Invalid DER signature');
 let i=2;const out=new Uint8Array(64);
 for(let part=0;part<2;part++){
  if(der[i++]!==2)throw Error('Invalid DER integer');
  const len=der[i++];let a=der.slice(i,i+len);i+=len;
  if(a.length===33 && a[0]===0)a=a.slice(1);
  if(!a.length||a.length>32)throw Error('Invalid signature length');
  out.set(a,part*32+32-a.length);
 }
 if(i!==der.length)throw Error('Invalid DER signature length');
 return out;
}
async function api(path,body){
 if(!state.online)throw Error('Simulated offline mode: network calls are blocked.');
 const response=await fetch(path,{...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000),cache:'no-store'});
 if(!response.ok){let e;try{e=await response.json()}catch{}throw Error(typeof e?.detail==='string'?e.detail:'API request failed ('+response.status+')');}
 return response.json();
}
function log(msg){
 const li=document.createElement('li'),time=document.createElement('time');time.textContent=new Date().toLocaleTimeString();li.append(time,document.createTextNode(msg));$('events').prepend(li);
}
function status(msg,error=false){state.message=msg;state.error=error;$('message').textContent=msg;$('message').classList.toggle('error',error);}
function signedPayload(tx){return [tx.voucher_id,tx.sender_wallet_id,tx.receiver_wallet_id,tx.amount.toFixed(2),tx.sequence_number,tx.timestamp].join(':');}
async function makeReceipt(amount,sequence,receiver=state.merchant){
 const tx={voucher_id:state.voucher.id,sender_wallet_id:state.payer,receiver_wallet_id:receiver,amount,sequence_number:sequence,timestamp:new Date().toISOString()};
 tx.signature=hex(rawToDer(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},state.keys.privateKey,enc.encode(signedPayload(tx))))));return tx;
}
async function verifyVoucher(){
 const v=state.voucher;
 const payload=[v.id,v.wallet_id,v.amount.toFixed(2),Math.floor(Date.parse(v.expiry)/1000)].join(':');
 return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},state.serverKey,derToRaw(unhex(v.signature)),enc.encode(payload));
}
async function refresh(){
 if(!state.payer)return;
 const [payer,merchant,ledger,vouchers]=await Promise.all([
  api('/api/wallets/'+encodeURIComponent(state.payer)),api('/api/wallets/'+encodeURIComponent(state.merchant)),
  api('/api/transactions/wallet/'+encodeURIComponent(state.payer)),api('/api/vouchers/active/'+encodeURIComponent(state.payer))
 ]);
 state.payerBalance=payer.balance;state.merchantBalance=merchant.balance;state.ledger=ledger;
 if(state.voucher){const current=vouchers.find(v=>v.id===state.voucher.id);if(current){state.voucher=current;if(!state.pending.length)state.localRemaining=current.remaining_balance;}else state.voucher.is_active=false;}
 renderMetrics();renderLedger();
}
function renderMetrics(){
 $('payerBalance').textContent=rupees(state.payerBalance);$('merchantBalance').textContent=rupees(state.merchantBalance);
 $('voucherBalance').textContent=rupees(state.localRemaining);$('pendingCount').textContent=state.pending.length;
 $('voucherStatus').textContent=state.voucher?(state.voucher.is_active?'Seq #'+state.seq+' · local estimate':'Inactive / expired'):'Not issued';
 $('connection').textContent=state.online?'● ONLINE':'● OFFLINE (SIMULATED)';$('connection').classList.toggle('offline',!state.online);
}
function renderLedger(){
 $('ledger').replaceChildren();
 if(!state.ledger.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='No server ledger entries for this walkthrough yet.';tr.append(td);$('ledger').append(tr);return;}
 for(const row of state.ledger){const tr=document.createElement('tr');for(const value of ['#'+row.sequence_number,rupees(row.amount),row.receiver_wallet_id,row.status]){const td=document.createElement('td');td.textContent=value;tr.append(td);}tr.lastChild.className=row.status==='SETTLED'?'good':row.status==='DUPLICATE'?'pending':'bad';$('ledger').append(tr);}
}
function showResult(result){const pre=$('result');if(pre)pre.textContent=JSON.stringify({status:result.status,reconciled:result.reconciled_count,failed:result.failed_count,details:result.details.map(d=>({sequence:d.sequence_number,status:d.status,reason:d.error_message,retryable:d.retryable}))},null,2);}
function render(){
 renderMetrics();renderLedger();
 document.querySelectorAll('[data-step]').forEach(b=>{const i=Number(b.dataset.step);b.classList.toggle('active',i===state.step);b.classList.toggle('done',i<state.step);b.disabled=state.busy||(i>0&&!state.voucher)||(i===4&&(!state.lastSettled||state.pending.length>0));});
 $('newSession').disabled=state.busy;$('refresh').disabled=state.busy||!state.online||!state.payer;
 $('noteTitle').textContent=notes[state.step][0];$('note').textContent=notes[state.step][1];
 const stage=$('stage');const actions=(...args)=>'<div class="action-row">'+args.map(([id,label,disabled,secondary])=>'<button id="'+id+'" '+(disabled||state.busy?'disabled':'')+' '+(secondary?'class="secondary"':'')+'>'+label+'</button>').join('')+'</div>';
 if(state.step===0)stage.innerHTML='<div class="eyebrow">PHASE 01 / CONNECTED</div><h2>Mint a signed voucher</h2><p>Generate browser keys, register a fresh fictional payer and merchant, and lock funds in the server ledger. Every walkthrough has a unique identity.</p><label class="field" for="issueAmount">Amount to reserve (₹)</label><input id="issueAmount" type="number" min="1" max="1000" step="0.01" value="1000">'+actions(['issue','Initialize & issue voucher',!!state.voucher],['goOffline','Continue to offline payment',!state.voucher,true])+'<pre id="result"></pre>';
 if(state.step===1)stage.innerHTML='<div class="eyebrow">PHASE 02 / DISCONNECTED</div><h2>Sign an offline payment</h2><p>Switch the simulated network off. Create a receipt and reserve its amount in local voucher state. The server balance will not change yet.</p><label class="field" for="payAmount">Payment amount (₹)</label><input id="payAmount" type="number" min="0.01" max="200" step="0.01" value="100">'+actions(['goOffline','Switch offline',!state.online,true],['pay','Sign payment',state.online||!state.voucher?.is_active||state.pending.some(x=>!x.accepted)],['goVerify','Inspect receipt',!state.last,true])+'<pre id="result"></pre>';
 if(state.step===2)stage.innerHTML='<div class="eyebrow">PHASE 02 / MERCHANT</div><h2>Verify locally before acceptance</h2><p>Validate the voucher and receipt signatures using cached public keys. The payment is provisional until the clearinghouse settles it.</p>'+actions(['verify','Verify & accept receipt',!state.last||!state.pending.some(x=>!x.accepted)||state.online],['goOnline','Reconnect for settlement',!state.pending.length||state.pending.some(x=>!x.accepted),true])+'<pre id="result"></pre>';
 if(state.step===3)stage.innerHTML='<div class="eyebrow">PHASE 03 / CLEARINGHOUSE</div><h2>Reconcile queued receipts</h2><p>Reconnect, upload accepted receipts, and compare the new server ledger and merchant balance. The actual API performs the checks and commits the settlement.</p>'+actions(['goOnline','Reconnect',state.online||state.pending.some(x=>!x.accepted),true],['sync','Reconcile with server',!state.online||!state.pending.some(x=>x.accepted)],['goLab','Open integrity lab',!state.lastSettled||!!state.pending.length,true])+'<pre id="result"></pre>';
 if(state.step===4)stage.innerHTML='<div class="eyebrow">PHASE 04 / VALIDATION</div><h2>Inspect integrity safeguards</h2><p>Use a settled receipt to demonstrate duplicate handling, gap rejection and the per-payment limit. A conflicting signed receipt deliberately deactivates the demo voucher; run that check last.</p>'+actions(['retry','Retry same receipt',!state.lastSettled||!state.online],['gap','Test sequence gap',!state.voucher?.is_active||!state.online||!!state.pending.length],['limit','Test ₹201 limit',!state.voucher?.is_active||!state.online||!!state.pending.length],['conflict','Test conflicting receipt',!state.lastSettled||!state.voucher?.is_active||!state.online,true])+'<pre id="result"></pre>';
 if(state.step===0&&state.voucher)$('result').textContent=JSON.stringify({id:state.voucher.id,amount:state.voucher.amount,expiry:state.voucher.expiry,signature:state.voucher.signature},null,2);
 if((state.step===1||state.step===2)&&state.last)$('result').textContent=JSON.stringify(state.last,null,2);
 if((state.step===3||state.step===4)&&state.lastResult)showResult(state.lastResult);
 status(state.message,state.error);
}
function readAmount(id,max){const n=Number($(id).value);if(!Number.isFinite(n)||n<=0||n>max||Math.abs(n*100-Math.round(n*100))>1e-6)throw Error('Enter a valid amount up to ₹'+max+' with at most two decimal places.');return n;}
async function run(action){
 if(state.busy)return;state.busy=true;
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{await action();}catch(e){status(e.message||String(e),true);log('Stopped: '+(e.message||String(e)));}finally{state.busy=false;render();}
}
async function issue(amount){
 if(!crypto.subtle)throw Error('Web Crypto requires a secure context. Open http://127.0.0.1:8000/demo in Chrome or Edge.');
 const id=crypto.randomUUID().slice(0,8);state.payer='demo-payer-'+id;state.merchant='demo-merchant-'+id;
 state.keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
 const publicKey=hex(await crypto.subtle.exportKey('raw',state.keys.publicKey));
 const merchantKeys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
 await api('/api/wallets/register',{id:state.payer,public_key:publicKey});
 await api('/api/wallets/register',{id:state.merchant,public_key:hex(await crypto.subtle.exportKey('raw',merchantKeys.publicKey))});
 const server=await api('/api/public-key');state.serverKey=await crypto.subtle.importKey('raw',unhex(server.public_key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 state.voucher=await api('/api/vouchers/issue',{wallet_id:state.payer,amount});
 state.localRemaining=state.voucher.remaining_balance;
 const valid=await verifyVoucher();if(!valid){state.voucher=null;state.localRemaining=null;throw Error('Voucher signature did not verify. Start a new walkthrough.');}
 await refresh();log('Voucher signature verified; escrow reserved on server.');status('Voucher issued and verified. Continue to offline payment.');
}
async function sync(receipts,normal=false){
 const result=await api('/api/sync',{transactions:receipts});state.lastResult=result;
 if(normal){for(const d of result.details){if(d.status==='SETTLED'||d.status==='DUPLICATE')state.lastSettled=receipts.find(t=>t.signature===d.signature)||state.lastSettled;}
 state.pending=state.pending.filter(x=>!result.details.some(d=>d.signature===x.tx.signature&&!d.retryable));}
 log('Server: '+result.details.map(d=>d.status).join(', '));status('Actual server result: '+result.details.map(d=>d.status).join(', '));await refresh();
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 if(b.dataset.step!==undefined){state.step=Number(b.dataset.step);state.message='';render();return;}
 if(b.id==='newSession'){if(state.pending.length&&!confirm('Discard unsynced demo receipts from this browser?'))return;location.reload();return;}
 if(b.id==='goOffline'){state.online=false;state.step=1;log('Network disabled in demo; no API calls permitted.');status('Offline simulation active.');render();return;}
 if(b.id==='goOnline'){if(state.pending.some(x=>!x.accepted)){status('Verify all pending receipts before reconnecting.',true);return;}state.online=true;state.step=3;log('Network restored.');status('Ready to submit accepted receipts.');render();return;}
 if(b.id==='goVerify'||b.id==='goLab'){state.step=b.id==='goVerify'?2:4;render();return;}
 if(b.id==='issue'){let amount;try{amount=readAmount('issueAmount',1000)}catch(e){status(e.message,true);return;}run(()=>issue(amount));return;}
 if(b.id==='pay'){let amount;try{amount=readAmount('payAmount',Math.min(state.voucher.max_offline_transaction,state.localRemaining));}catch(e){status(e.message,true);return;}run(async()=>{
  if(state.online)throw Error('Switch offline first.');
  if(Date.now()>=Date.parse(state.voucher.expiry)||state.seq>=state.voucher.max_transactions_count||state.voucher.amount-state.localRemaining+amount>state.voucher.max_cumulative_spending+1e-8)throw Error('Voucher policy limit reached.');
  const tx=await makeReceipt(amount,state.seq+1);state.seq++;state.localRemaining=Math.round((state.localRemaining-amount)*100)/100;state.last=tx;state.pending.push({tx,accepted:false});state.step=2;log('Receipt #'+tx.sequence_number+' signed locally; no server request.');status('Signed receipt created. Verify it in merchant view.');
 });return;}
 if(b.id==='verify'){run(async()=>{
  if(state.online)throw Error('Use offline mode for local verification.');
  const entry=state.pending.find(x=>!x.accepted);if(!entry)throw Error('No pending receipt.');
  const tx=entry.tx,v=state.voucher;
  const policy=v.id===tx.voucher_id&&v.wallet_id===tx.sender_wallet_id&&v.is_active&&Date.now()<Date.parse(v.expiry)&&tx.amount>0&&tx.amount<=v.max_offline_transaction&&tx.sequence_number<=v.max_transactions_count;
  const valid=policy&&await verifyVoucher()&&await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},state.keys.publicKey,derToRaw(unhex(tx.signature)),enc.encode(signedPayload(tx)));
  if(!valid)throw Error('Local signature or voucher policy verification failed.');
  entry.accepted=true;log('Merchant simulator verified both ECDSA signatures.');status('Verified locally; provisional acceptance. Reconnect to settle.');
 });return;}
 if(b.id==='sync'){run(()=>sync(state.pending.filter(x=>x.accepted).map(x=>x.tx),true));return;}
 if(b.id==='refresh'){run(async()=>{await refresh();status('Server ledger refreshed.');});return;}
 if(b.id==='retry'){run(()=>sync([state.lastSettled]));return;}
 if(b.id==='gap'){run(async()=>sync([await makeReceipt(50,state.voucher.last_settled_seq+2)]));return;}
 if(b.id==='limit'){run(async()=>sync([await makeReceipt(201,state.voucher.last_settled_seq+1)]));return;}
 if(b.id==='conflict'){run(async()=>sync([await makeReceipt(state.lastSettled.amount,state.lastSettled.sequence_number,state.merchant+'-alternate')]));return;}
});
render();
