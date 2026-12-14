import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import { walletKeys, publicKey, verifyVoucher, signReceipt, expiryTime } from './signing';
import ReceiptInspector from './ReceiptInspector';
import MerchantAccount from './MerchantAccount';
import './style.css';

const format = n => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n ?? 0);
const validId = id => /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(id) && id.length <= 80;
const money = value => Math.round(value*100)/100;
const initial = {id:'',balance:0,voucher:null,pending:[],history:[],serverKey:''};
function load() {
  try {return {...initial,...JSON.parse(localStorage.getItem('transact-wallet-v1') || '{}')};}
  catch {return initial;}
}
function App() {
  const [wallet,setWallet] = useState(load);
  const [id,setId] = useState(wallet.id || 'akshansh@transact');
  const [online,setOnline] = useState(navigator.onLine);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [error,setError] = useState(false);
  const [tab,setTab] = useState('pay');
  const [loadAmount,setLoadAmount] = useState('5000');
  const [recipient,setRecipient] = useState('merchant@transact');
  const [amount,setAmount] = useState('100');
  const [receipt,setReceipt] = useState(null);
  const voucher = wallet.voucher;
  const reserved = wallet.pending.filter(r=>r.voucher_id===voucher?.id).reduce((sum,r)=>sum+r.amount,0);
  const available = voucher && voucher.is_active && expiryTime(voucher)>Date.now() ? money(Math.max(0,voucher.remaining_balance-reserved)) : 0;
  function save(next) {localStorage.setItem('transact-wallet-v1',JSON.stringify(next));setWallet(next);}
  function notify(text,failed=false){setMessage(text);setError(failed);}
  async function run(action) {
    if(busy)return;
    setBusy(true);notify('');
    try {await action();}catch(e){notify(e.message || 'Operation failed',true);}finally{setBusy(false);}
  }
  function requireOnline(){if(!online || !navigator.onLine)throw Error('Switch online to connect to the clearinghouse.');}
  async function refresh(current) {
    requireOnline();
    const [account,vouchers,history,key] = await Promise.all([
      api('/wallets/'+encodeURIComponent(current.id)),api('/vouchers/active/'+encodeURIComponent(current.id)),
      api('/transactions/wallet/'+encodeURIComponent(current.id)),api('/public-key')
    ]);
    const v = vouchers.find(x=>x.id===current.voucher?.id) || vouchers[0] || null;
    if(v && !await verifyVoucher(v,key.public_key))throw Error('Voucher signature could not be verified. Do not use this voucher.');
    const localOnly = (current.history || []).filter(r=>r.local_result && !history.some(h=>h.signature===r.signature && h.status===r.status));
    const next = {...current,balance:account.balance,voucher:v,history:[...localOnly,...history],serverKey:key.public_key};
    save(next); return next;
  }
  async function openWallet() {
    requireOnline();
    const name=id.trim();
    if(!validId(name))throw Error('Enter a wallet ID, such as akshansh@transact.');
    if(wallet.pending.length && name!==wallet.id)throw Error('Synchronize pending payments before switching wallets.');
    const keys=await walletKeys(name);
    const account=await api('/wallets/register',{id:name,public_key:await publicKey(keys)});
    const next=name===wallet.id?{...wallet,balance:account.balance}:{...initial,id:name,balance:account.balance};
    await refresh(next);setReceipt(null);notify('Wallet connected.');
  }
  function number(value,max) {
    const n=Number(value);
    if(!/^\d+(\.\d{1,2})?$/.test(value.trim()) || !Number.isFinite(n) || n<=0 || n>max)throw Error('Enter a positive amount up to '+format(max)+' (at most two decimal places).');
    return n;
  }
  async function loadFunds(){
    requireOnline();
    if(wallet.pending.length)throw Error('Synchronize pending payments first.');
    if(voucher && voucher.is_active && expiryTime(voucher)>Date.now() && voucher.remaining_balance>0)throw Error('Use your current voucher before loading another.');
    const n=number(loadAmount,Math.min(5000,wallet.balance));
    const v=await api('/vouchers/issue',{wallet_id:wallet.id,amount:n});
    if(!await verifyVoucher(v,wallet.serverKey))throw Error('Server signature verification failed. Refresh your wallet.');
    save({...wallet,balance:money(wallet.balance-n),voucher:v});notify('Offline funds loaded.');
  }
  async function pay(){
    if(!voucher || !voucher.is_active || expiryTime(voucher)<=Date.now())throw Error('Load a valid offline voucher first.');
    if(!await verifyVoucher(voucher,wallet.serverKey))throw Error('Invalid voucher signature.');
    const to=recipient.trim();
    if(!validId(to) || to===wallet.id)throw Error('Enter a different recipient wallet ID.');
    const n=number(amount,Math.min(available,voucher.max_offline_transaction));
    const seq=Math.max(voucher.last_settled_seq,...wallet.pending.filter(r=>r.voucher_id===voucher.id).map(r=>r.sequence_number))+1;
    if(seq>voucher.max_transactions_count)throw Error('Voucher payment count limit reached.');
    const signed=await signReceipt(await walletKeys(wallet.id),voucher,to,n,seq);
    save({...wallet,pending:[...wallet.pending,signed]});setReceipt(signed);setTab('activity');
    notify('Payment signed and saved. It will be credited only after synchronization.');
  }
  async function sync(){
    requireOnline();
    if(!wallet.pending.length){await refresh(wallet);notify('Wallet refreshed.');return;}
    const pending=[...wallet.pending].sort((a,b)=>a.sequence_number-b.sequence_number);
    const result=await api('/sync',{transactions:pending});
    // Existing API returns one result per submitted receipt. Retain failed
    // receipts in local activity for inspection, not as a successful payment.
    const remaining=pending.filter((r,i)=>!result.details[i]);
    const localResults=result.details.map((d,i)=>({...pending[i],...d,local_result:true}));
    const next={...wallet,pending:remaining,history:[...localResults,...wallet.history]};
    // Save server acknowledgement before fetching a fresh wallet snapshot.
    // Until refresh succeeds, lock the local voucher against further spending.
    save({...next,voucher:null});
    await refresh(next);
    notify('Synchronization complete: '+result.details.filter(d=>d.status==='SETTLED').length+' settled, '+result.details.filter(d=>d.status==='DUPLICATE').length+' already settled, '+result.details.filter(d=>!['SETTLED','DUPLICATE'].includes(d.status)).length+' rejected or conflicting.');
  }
  async function submitReceiptCopy(copy) {
    requireOnline();
    if(wallet.pending.length)throw Error('Sync your original pending payments before submitting a test copy.');
    if(copy.sender_wallet_id!==wallet.id || copy.voucher_id!==receipt?.voucher_id)throw Error('Use a receipt belonging to your current fictional wallet.');
    setBusy(true);
    try {
      const result=await api('/sync',{transactions:[copy]});
      const next={...wallet,history:[{...copy,...result.details[0],local_result:true},...wallet.history]};
      save({...next,voucher:null});
      try {await refresh(next);}catch(e){notify('Receipt submitted; refresh the wallet before paying again.',true);}
      return result;
    } finally {setBusy(false);}
  }
  React.useEffect(()=>{
    const offline=()=>setOnline(false);
    window.addEventListener('offline',offline);
    return ()=>window.removeEventListener('offline',offline);
  },[]);
  const rows=wallet.history;
  return <div className="shell">
    <header><div className="brand"><span className="logo">T</span><div><strong>Transact</strong><small>Offline wallet</small></div></div><div className="header-actions"><a className="merchant-link" href="?view=merchant" target="_blank" rel="noopener">Merchant account ↗</a><button className={'connection '+(online?'connected':'disconnected')} disabled={busy} onClick={()=>{setOnline(!online);notify(online?'Offline mode: server requests disabled.':'Online mode: sync when ready.');}}><i/>{online?'Online':'Offline (simulated)'} <span>⇄</span></button></div></header>
    <main>
      <div className="title"><div><p className="eyebrow">YOUR WALLET</p><h1>Payments, even offline.</h1><p>Load funds, sign a payment and settle when you reconnect.</p></div><span className="notice">Prototype · fictional money</span></div>
      <section className="account panel"><label htmlFor="wallet">Wallet ID</label><div className="inline"><input id="wallet" value={id} onChange={e=>setId(e.target.value)} disabled={busy}/><button disabled={busy||!online} onClick={()=>run(openWallet)}>{wallet.id===id?'Connect / refresh':'Open wallet'}</button></div>{wallet.id&&<small>Current wallet: {wallet.id}</small>}</section>
      {message&&<div role="status" className={'message '+(error?'error':'')}>{message}</div>}
      {wallet.id?<><div className="balances"><section className="balance primary"><small>Available offline</small><strong>{format(available)}</strong><span>{voucher?'Signed voucher · '+new Date(expiryTime(voucher)).toLocaleDateString():'No active voucher'}</span></section><section className="balance panel"><small>Online balance</small><strong>{format(wallet.balance)}</strong><span>Last confirmed by server</span></section><section className="balance panel"><small>Pending payments</small><strong>{wallet.pending.length}</strong><span>{format(wallet.pending.reduce((s,r)=>s+r.amount,0))} awaiting settlement</span></section></div>
      <nav className="tabs" aria-label="Wallet actions">{[['pay','Pay'],['load','Load funds'],['activity','Activity']].map(([key,label])=><button key={key} className={tab===key?'active':''} onClick={()=>setTab(key)} disabled={busy}>{label}</button>)}</nav>
      {tab==='pay'&&<section className="panel form"><h2>Send a payment</h2><p>Enter a recipient and amount. The receipt is signed on your device and saved locally.</p><label htmlFor="recipient">Recipient wallet</label><input id="recipient" value={recipient} onChange={e=>setRecipient(e.target.value)} disabled={busy}/><label htmlFor="amount">Amount (INR)</label><input id="amount" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} disabled={busy}/><small>Per payment limit: {format(voucher?.max_offline_transaction??2000)}. Funds are not credited until the server settles the receipt.</small><button className="action" disabled={busy||!available} onClick={()=>run(pay)}>Sign & save payment</button>{!available&&<button className="secondary" onClick={()=>setTab('load')}>Load offline funds</button>}</section>}
      {tab==='load'&&<section className="panel form"><h2>Load offline funds</h2><p>Reserve a portion of your online wallet balance in a server-signed voucher.</p><label htmlFor="loadAmount">Amount (INR)</label><input id="loadAmount" value={loadAmount} inputMode="decimal" onChange={e=>setLoadAmount(e.target.value)} disabled={busy}/><div className="presets">{[1000,2000,5000].map(n=><button key={n} className="secondary" onClick={()=>setLoadAmount(String(n))} disabled={busy}>{format(n)}</button>)}</div><small>Online connection required. The app loads up to ₹5,000 at a time; existing voucher funds must be used first.</small><button className="action" disabled={busy||!online} onClick={()=>run(loadFunds)}>Load funds</button></section>}
      {tab==='activity'&&<section className="panel activity"><div className="section-head"><div><h2>Payment activity</h2><p>Local signed receipts and confirmed clearinghouse transactions.</p></div><button disabled={busy||!online} onClick={()=>run(sync)}>{wallet.pending.length?'Sync payments':'Refresh'}</button></div>
        <h3>Pending</h3>{wallet.pending.length?wallet.pending.map(r=><div className="transaction" key={r.signature}><div><strong>{r.receiver_wallet_id}</strong><small>Sequence #{r.sequence_number}</small></div><div><strong>{format(r.amount)}</strong><span className="pill pending">Pending</span></div><button className="secondary" onClick={()=>setReceipt(r)}>Receipt</button></div>):<p className="empty">No pending payments.</p>}
        <h3>Server history</h3>{rows.length?rows.map((r,i)=><div className="transaction" key={r.id??i}><div><strong>{r.sender_wallet_id===wallet.id?r.receiver_wallet_id:r.sender_wallet_id}</strong><small>Sequence #{r.sequence_number} · {r.sender_wallet_id===wallet.id?'Sent':'Received'}</small></div><div><strong>{format(r.amount)}</strong><span className={'pill '+(r.status==='SETTLED'?'settled':r.status==='DUPLICATE'?'pending':'failed')}>{r.status}</span></div><button className="secondary" onClick={()=>setReceipt(r)}>Receipt</button></div>):<p className="empty">No server transactions yet.</p>}</section>}
      {receipt&&<ReceiptInspector key={receipt.signature+':'+(receipt.status||'pending')} receipt={receipt} walletId={wallet.id} online={online} busy={busy} hasPending={wallet.pending.length>0} onClose={()=>setReceipt(null)} onSubmit={submitReceiptCopy}/>}

      </>:<section className="panel empty"><h2>Open your wallet to get started</h2><p>Connect once to register your device key and retrieve your balance.</p></section>}
    </main><footer>Local payment prototype · no real bank transfer or offline merchant transport.</footer>
  </div>;
}
const merchantView = new URLSearchParams(window.location.search).get('view') === 'merchant';
createRoot(document.getElementById('root')).render(merchantView ? <MerchantAccount/> : <App/>);
