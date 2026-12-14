# Transact protocol

Online: register a public key, reserve fictional wallet funds and obtain a server-signed voucher. Offline: the browser signs a receipt containing voucher ID, sender, recipient, amount, sequence and timestamp. Online again: FastAPI checks the device signature and voucher state, then records settlement or rejection and credits the mock recipient.

The original reconciliation engine detects reused sequences, conflicting receipts, rollback and per-payment/remaining-balance violations. Identical receipt retries do not credit again. The restored backend does not include the previously added database-level concurrency protections or strict sequence-gap enforcement. Browser local storage is not a trusted ledger. No real bank, hardware key isolation, BLE exchange or regulatory certification is provided. See the README for running the original tests.
