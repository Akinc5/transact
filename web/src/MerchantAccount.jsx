import React, {useEffect, useState} from 'react';
import {api} from './api';
import {walletKeys, publicKey} from './signing';

const format = n => new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'}).format(n ?? 0);
const validId = id => /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(id) && id.length <= 80;

// Shared browser storage is only a simulated local delivery channel.
// It is never treated as proof that money has been credited.
function localReceipts() {
  try {
    const data = JSON.parse(localStorage.getItem('transact-wallet-v1') || '{}');
    return Array.isArray(data.pending) ? data.pending : [];
  } catch {return [];}
}

export default function MerchantAccount() {
  const [id, setId] = useState('merchant@transact');
  const [merchant, setMerchant] = useState('merchant@transact');
  const [account, setAccount] = useState(null);
  const [ledger, setLedger] = useState([]);
  const [pending, setPending] = useState(localReceipts);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [updated, setUpdated] = useState('');
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    const readPending = () => setPending(localReceipts());
    window.addEventListener('storage', readPending);
    readPending();
    return () => window.removeEventListener('storage', readPending);
  }, []);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    async function update() {
      if (inFlight) return;
      inFlight = true;
      try {
        const [wallet, rows] = await Promise.all([
          api('/wallets/' + encodeURIComponent(merchant)),
          api('/transactions/wallet/' + encodeURIComponent(merchant))
        ]);
        if (!active) return;
        setAccount(wallet);
        setLedger(rows.filter(r => r.receiver_wallet_id === merchant));
        setUpdated(new Date().toLocaleTimeString());
        setStatus('ready');
        setError('');
      } catch (e) {
        if (!active) return;
        if (e.status === 404) {
          setAccount(null);
          setLedger([]);
          setUpdated('');
          setStatus('missing');
          setError('');
        } else {
          setStatus('error');
          setError(e.message || 'Backend unavailable');
        }
      } finally {inFlight = false;}
    }
    update();
    const timer = setInterval(update, 3000);
    return () => {active = false; clearInterval(timer);};
  }, [merchant, refresh]);

  function viewAccount() {
    const name = id.trim();
    if (!validId(name)) {setError('Enter a fictional wallet ID such as merchant@transact.'); return;}
    setAccount(null); setLedger([]); setSelected(null); setUpdated(''); setError('');
    setStatus('loading'); setMerchant(name); setRefresh(n => n + 1);
  }

  async function createAccount() {
    setCreating(true); setError('');
    try {
      const keys = await walletKeys(merchant);
      await api('/wallets/register', {id:merchant, public_key:await publicKey(keys)});
      setRefresh(n => n + 1);
    } catch (e) {setError(e.message || 'Account creation failed');}
    finally {setCreating(false);}
  }

  const settled = ledger.filter(r => r.status === 'SETTLED');
  const incoming = pending.filter(r => r.receiver_wallet_id === merchant &&
    !settled.some(s => s.voucher_id === r.voucher_id && s.sequence_number === r.sequence_number && s.signature === r.signature));
  const received = settled.reduce((sum,r) => sum + r.amount, 0);

  return <div className="shell">
    <header>
      <div className="brand"><span className="logo">T</span><div><strong>Transact</strong><small>Merchant account</small></div></div>
      <div className="header-actions"><a className="merchant-link" href="./" target="_blank" rel="noopener">Payer wallet ↗</a><span className={'merchant-status '+(status==='ready'?'ready':'')}>{status==='ready'?'Backend connected':status==='missing'?'Account not created':status==='error'?'Backend unavailable':'Connecting…'}</span></div>
    </header>
    <main>
      <div className="title"><div><p className="eyebrow">MERCHANT WALLET</p><h1>Receive payments.</h1><p>View incoming receipts and confirmed payments from customers.</p></div><span className="notice">Prototype · fictional money</span></div>
      <section className="panel account">
        <label htmlFor="merchant-id">Merchant wallet ID</label>
        <div className="inline"><input id="merchant-id" value={id} onChange={e=>setId(e.target.value)} disabled={creating}/><button disabled={creating} onClick={viewAccount}>View account</button></div>
        <small>Viewing {merchant} · {updated ? 'Last checked '+updated : 'Not yet checked'}</small>
        {status==='missing'&&<div className="merchant-create"><p>No wallet exists yet. Create a fictional merchant account before receiving payment, or let the backend create a mock recipient on settlement.</p><button disabled={creating} onClick={createAccount}>{creating?'Creating…':'Create merchant account'}</button></div>}
      </section>
      {error&&<div className="message error" role="alert">{error}{account?' Showing last confirmed data.':''}</div>}
      <div className="balances">
        <section className="balance primary"><small>Merchant balance</small><strong>{account?format(account.balance):'—'}</strong><span>Last confirmed by clearinghouse</span></section>
        <section className="balance panel"><small>Total received</small><strong>{account?format(received):'—'}</strong><span>{settled.length} settled incoming payments</span></section>
        <section className="balance panel"><small>Awaiting settlement</small><strong>{format(incoming.reduce((sum,r)=>sum+r.amount,0))}</strong><span>{incoming.length} local receipts · not credited</span></section>
      </div>
      <section className="panel activity">
        <h2>Incoming offline receipts</h2>
        <p>Simulated receipt delivery from the payer tab in the same browser. These are not server-confirmed payments.</p>
        {incoming.length?incoming.map(r=><div className="transaction" key={r.signature}>
          <div><strong>{r.sender_wallet_id}</strong><small>Sequence #{r.sequence_number}</small></div>
          <div><strong>{format(r.amount)}</strong><span className="pill pending">Awaiting settlement</span></div>
          <button className="secondary" onClick={()=>setSelected({...r,status:'LOCAL PENDING'})}>Receipt</button>
        </div>):<p className="empty">No incoming local receipts.</p>}
      </section>
      <section className="panel activity">
        <div className="section-head"><div><h2>Received payments</h2><p>Actual clearinghouse ledger · refreshes every 3 seconds.</p></div><button disabled={creating} onClick={()=>setRefresh(n=>n+1)}>Refresh</button></div>
        {ledger.length?ledger.map(r=><div className="transaction" key={r.id}>
          <div><strong>{r.sender_wallet_id}</strong><small>Sequence #{r.sequence_number}</small></div>
          <div><strong>{format(r.amount)}</strong><span className={'pill '+(r.status==='SETTLED'?'settled':'failed')}>{r.status==='SETTLED'?'Received · SETTLED':r.status+' · Not credited'}</span></div>
          <button className="secondary" onClick={()=>setSelected(r)}>Receipt</button>
        </div>):<p className="empty">No incoming ledger entries yet.</p>}
      </section>
      {selected&&<section className="panel receipt"><div className="section-head"><h2>Receipt details</h2><button className="secondary" onClick={()=>setSelected(null)}>Close</button></div><p>{selected.sender_wallet_id} → {selected.receiver_wallet_id}</p><strong>{format(selected.amount)}</strong><p>{selected.status}</p><details><summary>View receipt JSON</summary><pre>{JSON.stringify(selected,null,2)}</pre></details></section>}
    </main>
    <footer>Merchant account · same-browser simulated delivery · only settled ledger entries count as received money.</footer>
  </div>;
}
