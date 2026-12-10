# LocaFlow Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Tenant & PII Isolation**: Every document in `agencies`, `apartments`, `dossiers`, `dossiers/{dossierId}/messages`, and `smsLogs` is strictly owned by a single verified Firebase user (`ownerId == request.auth.uid`). Prospect phone numbers and names (PII) can never be read or listed by any other user.
2. **Verified Identity Gate**: Every read and write operation requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate Relational Integrity**:
   - A `ChatMessage` in `/dossiers/{dossierId}/messages/{messageId}` cannot exist or be read unless the parent `/dossiers/{dossierId}` belongs to `request.auth.uid`.
   - An `SmsLog` in `/smsLogs/{logId}` cannot be created unless its referenced `dossierId` exists in `/dossiers/{dossierId}` and belongs to `request.auth.uid`.
4. **Strict Schema & Zero Shadow Fields**: All `create` operations enforce exact `hasAll` and `hasOnly` key allowlists; all `update` operations validate the complete incoming shape via `isValid[Entity](incoming())` and restrict changed keys using named `affectedKeys().hasOnly([...])` actions.
5. **Terminal State Locking**: Once a `Dossier` reaches `status == 'eligible'` or `status == 'non_eligible'`, non-admin users cannot alter `status`, `budget`, `surface`, or `eligibilityReason`; only the explicit SMS dispatch update action (`smsSent`, `smsStatus`, `smsBody`, `smsSentAt`, `updatedAt`) is permitted.
6. **Temporal & Ownership Immutability**: `createdAt == request.time` on creation, `updatedAt == request.time` on updates, and `ownerId` + `createdAt` are strictly immutable after creation.
7. **Audit Immutability**: `smsLogs` and `messages` are append-only (`allow update: if false`).

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Identity Spoofing on Dossier Create**: Authenticated User A creates `/dossiers/dos_evil` with `ownerId: "user_b_uid"`. Expected: `PERMISSION_DENIED`.
2. **PII Blanket Read / Cross-Tenant Get**: Authenticated User B attempts `get` on `/dossiers/dos_user_a`. Expected: `PERMISSION_DENIED`.
3. **Unscoped List Scraping**: Authenticated User B attempts `list` on `/dossiers` without `where('ownerId', '==', uid)` matching User B's docs. Expected: `PERMISSION_DENIED`.
4. **Shadow Field Injection on Create**: User A creates `/apartments/apt_ghost` with valid fields plus `isAdminApproved: true`. Expected: `PERMISSION_DENIED`.
5. **Shadow Update on Dossier**: User A updates `/dossiers/dos_1` adding undeclared field `creditScore: 999`. Expected: `PERMISSION_DENIED`.
6. **Terminal State Bypass**: User A attempts to change a closed dossier (`status: 'non_eligible'`) back to `status: 'eligible'`. Expected: `PERMISSION_DENIED`.
7. **Value Poisoning on Whitelisted Update Field**: User A updates `/dossiers/dos_1` with `smsBody` set to a 2,000-character string exceeding `maxLength: 480`. Expected: `PERMISSION_DENIED`.
8. **ID Poisoning (Path Traversal / Oversized ID)**: User A attempts `create` on `/apartments/` with a 200-char or symbol-injected ID (`../../admin`). Expected: `PERMISSION_DENIED`.
9. **Client Timestamp Spoofing**: User A creates `/dossiers/dos_time` with a backdated client timestamp instead of `request.time`. Expected: `PERMISSION_DENIED`.
10. **Orphaned Subcollection Write**: User A creates `/dossiers/nonexistent_dos/messages/msg_1`. Expected: `PERMISSION_DENIED`.
11. **Unverified Email Spoofing**: Caller with `email: "dockerlite@gmail.com"` and `email_verified: false` attempts admin read/write. Expected: `PERMISSION_DENIED`.
12. **Audit Log Tampering**: User A attempts `update` or `delete` on `/smsLogs/sms_1` to erase an SMS delivery record. Expected: `PERMISSION_DENIED`.
