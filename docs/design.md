# Protocol design

## State and trust boundaries

The clearinghouse maintains Wallet, Voucher and TransactionLedger records. Voucher issuance deducts fictional online funds and signs the voucher ID, owner, amount and expiry. The payer holds a software or Android Keystore P-256 key and signs each receipt: voucher ID, sender, receiver, amount (two decimals), sequence number and timestamp. The browser converts Web Crypto raw ECDSA signatures to DER for Python cryptography compatibility.

Offline merchant acceptance is provisional: cached public keys verify signatures but cannot observe competing spends elsewhere. The server verifies receipts on reconnection against its authoritative voucher state.

## Atomic clearing

SQLite reserves a write transaction before validation. Successful receipt processing advances the per-voucher sequence, decreases remaining escrow, credits the merchant and inserts a settled ledger row together. The partial unique index on voucher ID and sequence applies only to successful settlements, allowing failed audit entries.

| Case | Result |
| --- | --- |
| First valid receipt | SETTLED |
| Same signed transaction fields | DUPLICATE (no further credit) |
| Different signed receipt for settled sequence | CONFLICT, voucher deactivated |
| Missing sequence | Retryable REJECTED |
| Inactive/expired/wrong owner/over limit | REJECTED |

Risk limits are demo constraints, not verified compliance with any financial regulation. The application does not implement real payments.

## Future production boundaries

Authentication, tenant/wallet authorization, true escrow, dispute and refund workflows, durable offline queues, hardware attestation, real short-range transport, a fixed-point database schema, and audited production key management remain future work. The current mobile software fallback stores keys in preferences, not an encrypted hardware store. PostgreSQL concurrency has not been certified.
