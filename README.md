# Transact

A local offline payment prototype. The React wallet signs receipts with ECDSA P-256 and the original FastAPI clearinghouse reconciles them in SQLite. All balances are fictional; no real UPI or bank integration.

## Run locally

Prerequisites: Python 3.10+ and Node.js 20+ (22 recommended).

Open two PowerShell terminals in the repository root.

**Terminal 1 — backend**

```powershell
cd backend
python -m pip install -r requirements.txt
$env:DATABASE_URL = "sqlite:///./wallet.db"
$env:TRANSACT_KEY_PATH = "wallet-key.pem"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — React**

```powershell
cd web
npm install
npm run dev
```

Open http://127.0.0.1:5173. OpenAPI: http://127.0.0.1:8000/docs.

## Use the wallet

1. Open the existing wallet ID `akshansh@transact` (or enter your own fictional ID). A browser key is registered with the backend.
2. Choose **Load funds** and load ₹5,000 while online.
3. Use the network toggle to simulate offline operation. On **Pay**, enter `merchant@transact` and ₹100. Click **Sign & save payment**. The local available amount becomes ₹4,900 and the pending receipt is visible under Activity.
4. Toggle online, then **Sync payments**. The backend verifies the receipt and credits the recipient; inspect SETTLED in server history. The default recipient is auto-created by the existing mock onboarding logic if absent.
5. Click **Merchant account** in the header to open a separate tab (http://127.0.0.1:5173/?view=merchant). Select the recipient wallet ID; optionally create the merchant before the payment. Newly registered wallets start with the existing fictional ₹10,000 balance. The merchant tab shows pending receipts from the same browser, followed by real ledger entries and the updated backend balance after payer synchronization. It refreshes the backend every three seconds.

The browser retains a non-exportable software signing key in IndexedDB and payment state in localStorage. Use one tab per wallet. Do not clear browser storage while pending payments exist. There is no separate walkthrough, no real BLE/NFC exchange or independent offline merchant confirmation. The merchant tab mirrors the payer's local pending queue via same-origin browser storage, not a real payment transport or independent signature verification. It counts only SETTLED incoming ledger rows as money received. A read-only account view is not authentication. Offline signing is local; a payment is not complete until server settlement. Initial page load and backend connection must be online; the network switch simulates disconnection.

## Manual verification in the wallet

Use a fresh fictional wallet with a ₹5,000 voucher (new vouchers support ₹2,000 per payment; older ones retain their issued cap). Sign and sync a ₹100 receipt, then open Activity → Receipt → Inspect / test a receipt copy.

- Show my public key → Verify signature: VALID. Change a hex character or use a different key: invalid key or INVALID. Restore the original key.
- Change amount from 100 to 150 without signing: Submit JSON to backend → REJECTED, signature verification failed. The amount is covered by the signature.
- Restore original JSON and submit it again: DUPLICATE, no additional merchant credit.
- Try ₹2,001 in Pay: client rejects. To exercise the server, edit a copy to amount 2001 and the next unused sequence (2 for this example), Sign edited copy, then Submit JSON to backend: REJECTED, offline risk limit. Keep remaining voucher balance above ₹2,001 to isolate this rule.
- Change the recipient of the original settled receipt, keep sequence 1, Sign edited copy, then Submit JSON to backend: CONFLICT and the voucher is deactivated. Do this last.

The editable key is only used for local verification. The server always reads the registered wallet key. Synchronize pending payments before submitting test copies. JSON submission uses the actual /api/sync route and can change the fictional ledger; the original saved copy is never overwritten. Do not run these operations against real payment systems. No automated test suite is tracked now; the original tests are recoverable from commit 13a092a.

## Structure

```
backend/app/         Original FastAPI routes, SQLite models, signing, reconciliation
web/src/            React wallet, API client, browser signing, CSS
docs/design.md      Original design background
```

The Flutter folder and previous interview-specific browser demo were removed from the current tree; Git history still contains them. The original backend was restored with small compatibility and validation fixes for the React wallet. New vouchers have an internal ₹2,000 per-payment cap and up to ₹5,000 in offline funds. This is not a production payment system: authentication, robust concurrent settlement, durable database constraints, trusted offline transport and real escrow remain future work. Do not expose the backend publicly or use actual financial information.
