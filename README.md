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
2. Choose **Load funds** and load ₹1,000 while online.
3. Use the network toggle to simulate offline operation. On **Pay**, enter `merchant@transact` and ₹100. Click **Sign & save payment**. The local available amount becomes ₹900 and the pending receipt is visible under Activity.
4. Toggle online, then **Sync payments**. The backend verifies the receipt and credits the recipient; inspect SETTLED in server history. The default recipient is auto-created by the existing mock onboarding logic if absent.
5. To see incoming payments, open a different fictional wallet ID in a separate browser profile before payment, then open or refresh that wallet after settlement.

The browser retains a non-exportable software signing key in IndexedDB and payment state in localStorage. Use one tab per wallet. Do not clear browser storage while pending payments exist. There is no separate walkthrough or attack generator, no real BLE/NFC exchange or independent offline merchant confirmation. Offline signing is local; a payment is not complete until server settlement. Initial page load and backend connection must be online; the network switch simulates disconnection.

## Existing tests

Run from backend (no running API needed):

```powershell
python -m pytest tests/test_reconciliation.py -v
```

The original six tests cover wallet storage, voucher signature, successful reconciliation, conflicting receipts, rollback and insufficient balance. No new test cases were added. To run just one, use `python -m pytest tests/test_reconciliation.py -k sequence_rollback -v`.

## Structure

```
backend/app/         Original FastAPI routes, SQLite models, signing, reconciliation
backend/tests/       Original six reconciliation tests
web/src/            React wallet, API client, browser signing, CSS
docs/design.md      Original design background
```

The Flutter folder and previous interview-specific browser demo were removed from the current tree; Git history still contains them. The original backend was restored with small compatibility and validation fixes for the React wallet. This is not a production payment system: authentication, robust concurrent settlement, durable database constraints, trusted offline transport and real escrow remain future work. Do not expose the backend publicly or use actual financial information.
