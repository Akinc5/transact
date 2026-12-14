import React, {useState} from 'react';
import {walletKeys,publicKey,verifyReceipt,signReceiptCopy} from './signing';

const fields = ['voucher_id','sender_wallet_id','receiver_wallet_id','amount','sequence_number','timestamp','signature'];
const clean = r => Object.fromEntries(fields.map(k=>[k,r[k]]));
const stringify = r => JSON.stringify(clean(r),null,2);

export default function ReceiptInspector({receipt,walletId,online,busy,hasPending,onClose,onSubmit}) {
  const [json,setJson]=useState(stringify(receipt));
  const [key,setKey]=useState('');
  const [result,setResult]=useState(null);
  const [working,setWorking]=useState(false);
  const own=receipt.sender_wallet_id===walletId;
  function parse(){
    const r=JSON.parse(json);
    if (!r || Array.isArray(r) || typeof r!=='object') throw Error('Enter one receipt JSON object.');
    for(const f of fields) if(r[f]===undefined)throw Error('Missing field: '+f);
    if(typeof r.amount!=='number'||!Number.isFinite(r.amount)||typeof r.sequence_number!=='number'||!Number.isInteger(r.sequence_number))throw Error('Amount must be a number and sequence must be an integer.');
    return clean(r);
  }
  async function perform(action){
    if(working||busy)return;
    setWorking(true);setResult(null);
    try{await action();}catch(e){setResult({kind:'Error',message:e.message});}finally{setWorking(false);}
  }
  function originalWallet(r){
    if(!own||r.sender_wallet_id!==walletId||r.voucher_id!==receipt.voucher_id)throw Error('Only your own original fictional wallet and voucher can be used here.');
  }
  async function useKey(){
    setKey(await publicKey(await walletKeys(walletId)));
  }
  async function verify(){
    const r=parse();
    const value=key.trim()||(own?await publicKey(await walletKeys(walletId)):'');
    if(!value)throw Error('Enter the sender public key.');
    const valid=await verifyReceipt(r,value);
    setResult({kind:'Local signature check',message:valid?'VALID: signature matches the supplied public key and signed fields.':'INVALID: signature does not match the public key or receipt.'});
  }
  async function resign(){
    const r=parse();originalWallet(r);
    const signed=await signReceiptCopy(await walletKeys(walletId),r);
    setJson(stringify(signed));
    setResult({kind:'Local signing',message:'New signature created for this edited copy. This does not bypass backend payment rules.'});
  }
  async function submit(){
    const r=parse();originalWallet(r);
    const response=await onSubmit(r);
    setResult({kind:'Actual backend response',data:response});
  }
  const disabled=busy||working;
  return <section className="panel receipt">
    <div className="section-head"><h2>Payment receipt</h2><button className="secondary" disabled={disabled} onClick={onClose}>Close</button></div>
    <p>{receipt.sender_wallet_id} → {receipt.receiver_wallet_id}</p>
    <strong>₹{Number(receipt.amount).toFixed(2)}</strong>
    <details>
      <summary>Inspect / test a receipt copy</summary>
      <p className="test-note">Local fictional wallet only. Editing this copy does not change the saved receipt. Submitting it can change your local test ledger or deactivate the voucher. No real money is involved.</p>
      <label htmlFor="receipt-json">Receipt JSON</label>
      <textarea id="receipt-json" rows={12} spellCheck={false} value={json} disabled={disabled} onChange={e=>{setJson(e.target.value);setResult(null);}}/>
      <div className="test-actions">
        <button className="secondary" disabled={disabled} onClick={()=>{setJson(stringify(receipt));setResult(null);}}>Restore original JSON</button>
        {own&&<button className="secondary" disabled={disabled} onClick={()=>perform(resign)}>Sign edited copy</button>}
      </div>
      <label htmlFor="verify-key">Public key for local verification (hex)</label>
      <textarea id="verify-key" rows={3} spellCheck={false} value={key} disabled={disabled} placeholder={own?'Blank uses your wallet public key':'Enter sender public key'} onChange={e=>{setKey(e.target.value);setResult(null);}}/>
      <div className="test-actions">
        {own&&<button className="secondary" disabled={disabled} onClick={()=>perform(useKey)}>Show my public key</button>}
        <button className="secondary" disabled={disabled} onClick={()=>perform(verify)}>Verify signature</button>
        {own&&<button disabled={disabled||!online||hasPending} onClick={()=>perform(submit)}>Submit JSON to backend</button>}
      </div>
      {result&&<div className="test-result" role="status"><strong>{result.kind}</strong>{result.message&&<p>{result.message}</p>}{result.data&&<pre>{JSON.stringify(result.data,null,2)}</pre>}</div>}
      {hasPending&&<small>Sync your original pending payments before submitting a test copy. Local signature verification is still available.</small>}
      <small>Verification with an edited key is local only. The backend always uses the registered public key, not this editable field.</small>
    </details>
  </section>;
}
