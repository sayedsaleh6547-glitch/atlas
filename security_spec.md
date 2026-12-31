# ATLAS AI — Security Specification (Payload-First Security TDD)

## 1. Data Invariants
1. **Default Deny**: No document in any collection may be read or written without matching an explicit allow rule.
2. **Owner Isolation & PII Protection**: All workspace records (`users`, `tasks`, `agents`, `approvals`, `leads`, `customers`, `invoices`, `knowledge`, `files`, `schedules`, `auditLogs`, `serviceOutputs`) are readable and listable ONLY when `resource.data.ownerId == request.auth.uid` (or `userId == request.auth.uid` on `users`), preventing cross-account reads and blanket scraping.
3. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` can never change on update. `createdAt == request.time` on create; `updatedAt == request.time` on update.
5. **Approval Governance Terminal Lock**: Once an `approvals` record transitions from `pending` to `approved` or `rejected`, non-admin updates are permanently rejected.
6. **Immutable Audit Trail**: `auditLogs` supports create and owner-scoped read/list only. `update` and `delete` are unconditionally denied.
7. **Volumetric Bounds & No Shadow Fields**: Every string and array is bounded with `.size()`, every document ID passes `isValidId()` (`^[a-zA-Z0-9_-]+$`, max 128 chars), every `create` enforces `hasAll` + `hasOnly`, and every `update` enforces `affectedKeys().hasOnly(...)`.

## 2. The Dirty Dozen Adversarial Payloads
1. **Identity Spoofing**: Creating a task with `ownerId: "victim-uid"` instead of `request.auth.uid` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection**: Creating a `users` profile with an extra field `isAdmin: true` -> `PERMISSION_DENIED`.
3. **Email Spoofing**: Attempting admin access with `email: "novaai.digital123s@gmail.com"` and `email_verified: false` -> `PERMISSION_DENIED`.
4. **Blanket List Scraping**: Listing `/customers` without `where("ownerId", "==", uid)` -> `PERMISSION_DENIED`.
5. **PII Cross-Read**: User B executing `get /customers/{userACustomerId}` -> `PERMISSION_DENIED`.
6. **Timestamp Forgery**: Creating a task with client-chosen `createdAt` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
7. **Terminal Approval Reopen**: Updating an `approved` record back to `pending` -> `PERMISSION_DENIED`.
8. **Audit Tampering**: Updating or deleting an existing `/auditLogs/{logId}` entry -> `PERMISSION_DENIED`.
9. **ID Poisoning**: Creating `/tasks/` with a 200-char ID or invalid characters (`../etc`) -> `PERMISSION_DENIED`.
10. **Value Poisoning**: Updating `status` on a task to `"superadmin_hacked"` or a 1MB string -> `PERMISSION_DENIED`.
11. **Owner Reassignment**: Updating `ownerId` on an existing lead or invoice -> `PERMISSION_DENIED`.
12. **Array Overflow**: Creating a `knowledge` skill with 50 tags (exceeding max 10) or a non-string first element -> `PERMISSION_DENIED`.
