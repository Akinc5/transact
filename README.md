# Transact — Offline payment reconciliation prototype

Transact demonstrates a signed-voucher payment protocol for intermittent connectivity. The FastAPI clearinghouse issues vouchers, the client signs offline receipts with ECDSA P-256, and the server reconciles those receipts when connectivity returns. All balances are fictional. There is no real UPI, bank, or merchant integration.

## Browser interview demo

No Flutter, Node.js or external API key is required. Open PowerShell in the repository root.

```powershell
git clone https://github.com/Akinc5/transact.git
cd transact
powershell -ExecutionPolicy Bypass -File .\run-web-demo.ps1
```

If already cloned, use `git pull --ff-only origin main` instead of cloning again. The launcher reuses installed Python 3 (3.11+ recommended), installs only the five runtime dependencies, and uses a separate SQLite database and signing key. Open **http://127.0.0.1:8000/demo**. Leave the server running.

### Walkthrough

1. Issue a ₹1,000 voucher. The server reserves fictional funds and returns a signed voucher.
2. Switch offline and sign a ₹100 payment. Browser Web Crypto creates the receipt with sequence #1, without API requests.
3. Verify and accept locally. Both the voucher signature and receipt signature are checked. Acceptance is provisional.
4. Reconnect and reconcile. The real server updates escrow, credits the merchant and writes the settlement record atomically.
5. In the integrity lab, retry the same receipt (DUPLICATE, no extra credit), test a gap (retryable REJECTED), and a ₹201 payment (REJECTED). Run the conflicting-receipt case last (CONFLICT, deactivates voucher).

The page displays actual API results, per-walkthrough ledger entries, balances, a trace and architecture notes. A new walkthrough creates fresh fictional wallets; it does not reset all existing records.

## Architecture

```mermaid
flowchart LR
 A[Online voucher issuance] --> B[Local signing]
 B --> C[Merchant signature verification]
 C --> D[Online clearinghouse]
 D --> E[SQLite ledger and balance updates]
```

The browser uses a non-exportable software private key. The Flutter client has Android Keystore integration with a software fallback; hardware isolation is not guaranteed on every platform. Offline transport is simulated, and browser receipts are held in memory.

### Reconciliation guarantees

- Signature, ownership, active status, expiry, positive whole-paise amount and consecutive sequence checks.
- ₹200 per-payment cap, ₹1,000 aggregate active offline balance cap and ten transactions per voucher; seven-day expiry. These are internal demo policies, not claims of regulatory approval.
- Each receipt is committed in one database transaction. SQLite uses `BEGIN IMMEDIATE` before reads; a partial unique index permits one successful settlement per voucher and sequence.
- Exact retries do not credit twice. Conflicting signed receipts deactivate the voucher; sequence gaps are retryable. Expired vouchers are rejected at reconciliation time.
- Keys and local databases are ignored by Git. Optional `TRANSACT_KEY_PASSPHRASE` encrypts newly created server keys; existing keys are not silently rotated or converted.

## Manual launch

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:DATABASE_URL = "sqlite:///./interview-demo.db"
$env:TRANSACT_KEY_PATH = "interview-demo-key.pem"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

API reference: http://127.0.0.1:8000/docs. Use only loopback or a trusted local network. Do not expose the unauthenticated API publicly.

## Repository

```
backend/
  app/               FastAPI, models, crypto, reconciliation
  app/demo/          Browser client (HTML, CSS, JS)
  tests/             Backend regression tests
  browser_tests/     Chromium end-to-end test
  requirements.txt
  requirements-dev.txt
mobile/              Flutter client and platform source
docs/design.md       Protocol design and limitations
run-web-demo.ps1     Windows browser launcher
```

## Testing

From `backend/`:

```sh
python -m pip install -r requirements-dev.txt
python -m pytest -q tests
python -m playwright install chromium
python -m pytest -q browser_tests
```

The GitHub Actions workflow checks voucher validation, replay, sequence gaps, concurrent settlement and the browser flow with isolated databases.

## Remaining work

Authentication/authorization, production bank escrow recovery and settlement, secure key management, fixed-point database storage, production PostgreSQL concurrency, real BLE/NFC, durable encrypted client queues, device attestation and real fraud modeling remain future work. The current system detects conflicts on reconnect; it cannot guarantee immediate global double-spend prevention while disconnected. Existing databases with conflicting settled rows must be investigated before adding the unique index; never silently delete financial history.
