"""Atomic demo clearing, with one committed database transaction per receipt."""
import datetime
from decimal import Decimal
from sqlalchemy import text
from sqlalchemy.orm import Session
from . import models, schemas, crypto


def utc_naive(value):
    """Database timestamps are UTC without tzinfo; normalize aware inputs."""
    if value.tzinfo is not None:
        return value.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    return value


def begin_write(db):
    # SQLite ignores SELECT FOR UPDATE. Acquire its write reservation BEFORE reads.
    # Each receipt (or voucher issuance) uses a fresh transaction.
    if db.get_bind().dialect.name == "sqlite":
        db.execute(text("BEGIN IMMEDIATE"))


def money(value):
    return Decimal(str(value)).quantize(Decimal("0.01"))


def valid_signature(tx, public_key):
    # Dart omits the last three fractional digits when they are zero. Accept
    # equivalent ISO representations without changing the signed fields.
    timestamps = {tx.timestamp.isoformat(), tx.timestamp.isoformat(timespec="microseconds")}
    if tx.timestamp.microsecond % 1000 == 0:
        timestamps.add(tx.timestamp.isoformat(timespec="milliseconds"))
    timestamps |= {t.replace("+00:00", "Z") for t in timestamps if t.endswith("+00:00")}
    return any(crypto.verify_device_signature(
        public_key, f"{tx.voucher_id}:{tx.sender_wallet_id}:{tx.receiver_wallet_id}:{tx.amount:.2f}:{tx.sequence_number}:{ts}", tx.signature
    ) for ts in timestamps)


def settle_one(db: Session, tx: schemas.OfflineTransaction):
    def result(status, error=None, fraud=False, record=False, retryable=False):
        if record:
            db.add(models.TransactionLedger(
                voucher_id=tx.voucher_id, sender_wallet_id=tx.sender_wallet_id,
                receiver_wallet_id=tx.receiver_wallet_id, amount=tx.amount,
                sequence_number=tx.sequence_number, timestamp=utc_naive(tx.timestamp),
                signature=tx.signature, status=status, fraud_flag=fraud))
        return schemas.TransactionDetail(
            voucher_id=tx.voucher_id, signature=tx.signature, retryable=retryable,
            sequence_number=tx.sequence_number, sender=tx.sender_wallet_id,
            receiver=tx.receiver_wallet_id, amount=tx.amount, status=status, error_message=error)

    voucher = db.query(models.Voucher).filter_by(id=tx.voucher_id).with_for_update().first()
    if voucher is None:
        return result("REJECTED", "Invalid Voucher ID")
    if voucher.wallet_id != tx.sender_wallet_id:
        return result("REJECTED", "Voucher does not belong to sender")
    sender = db.get(models.Wallet, tx.sender_wallet_id)
    if sender is None:
        return result("REJECTED", "Sender wallet not registered")
    if not valid_signature(tx, sender.public_key):
        return result("REJECTED", "Cryptographic signature verification failed")

    # Only settled rows consume sequence numbers or limits. Identical receipts
    # can arrive from both parties; retrying one must not freeze a valid voucher.
    existing = db.query(models.TransactionLedger).filter_by(
        voucher_id=tx.voucher_id, sequence_number=tx.sequence_number, status="SETTLED").first()
    if existing is not None:
        same = (existing.sender_wallet_id == tx.sender_wallet_id
                and existing.receiver_wallet_id == tx.receiver_wallet_id
                and money(existing.amount) == money(tx.amount)
                and utc_naive(existing.timestamp) == utc_naive(tx.timestamp))
        if same:
            return result("DUPLICATE", "Receipt already settled; no second credit", record=True)
        voucher.is_active = False
        return result("CONFLICT", "Double spend detected: sequence number already used", True, True)

    if not voucher.is_active:
        return result("REJECTED", "Inactive voucher", record=True)
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if utc_naive(voucher.expiry) <= now or utc_naive(tx.timestamp) >= utc_naive(voucher.expiry):
        return result("REJECTED", "Expired voucher", record=True)
    if tx.sequence_number <= voucher.last_settled_seq:
        voucher.is_active = False
        return result("CONFLICT", "Sequence rollback: below last settled sequence", True, True)
    if tx.sequence_number != voucher.last_settled_seq + 1:
        return result("REJECTED", "Sequence gap: submit missing earlier receipts first", record=True, retryable=True)
    amount = money(tx.amount)
    if amount > money(voucher.remaining_balance):
        return result("REJECTED", "Insufficient voucher balance", True, True)
    if amount > money(voucher.max_offline_transaction):
        return result("REJECTED", "Transaction exceeds offline risk limit", True, True)
    # Use escrow consumption, not rejected audit rows, for cumulative spending.
    spent = money(voucher.amount) - money(voucher.remaining_balance)
    if spent + amount > money(voucher.max_cumulative_spending):
        return result("REJECTED", "Cumulative spending limit exceeded", True, True)
    if voucher.last_settled_seq >= voucher.max_transactions_count:
        return result("REJECTED", "Maximum number of transactions reached", True, True)

    receiver = db.query(models.Wallet).filter_by(id=tx.receiver_wallet_id).with_for_update().first()
    if receiver is None:
        # Preserve mock merchant onboarding; never create wallets for rejected receipts.
        receiver = models.Wallet(id=tx.receiver_wallet_id, public_key="00" * 33, balance=1000.0)
        db.add(receiver)
        db.flush()
    voucher.remaining_balance = float(money(voucher.remaining_balance) - amount)
    voucher.last_settled_seq = tx.sequence_number
    receiver.balance = float(money(receiver.balance) + amount)
    return result("SETTLED", record=True)


def process_sync_transactions(db: Session, sync_req: schemas.SyncRequest) -> schemas.SyncResponse:
    details = []
    for tx in sorted(sync_req.transactions, key=lambda tx: (tx.voucher_id, tx.sequence_number, utc_naive(tx.timestamp))):
        try:
            begin_write(db)
            detail = settle_one(db, tx)
            db.commit()  # voucher, ledger and receiver credit commit together
            details.append(detail)
        except Exception:
            db.rollback()
            raise  # caller can retry the batch; settled receipts are idempotent
    reconciled = sum(d.status == "SETTLED" for d in details)
    failed = len(details) - reconciled
    return schemas.SyncResponse(
        status="SUCCESS" if not failed else "PARTIAL_SUCCESS" if reconciled else "FAILED",
        reconciled_count=reconciled, failed_count=failed, details=details)
