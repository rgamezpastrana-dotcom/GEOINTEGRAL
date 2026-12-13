# Security Specification — Marcador de Visitas (Firestore)

## 1. Data Invariants
- Only the singleton document `/site_stats/visits` may be read (`get`), created, or updated.
- Collection listing (`allow list`) on `/site_stats` is strictly forbidden.
- Deleting `/site_stats/visits` is strictly forbidden.
- `count` MUST be an integer (`is int`).
- On `create`, `count` MUST equal `1` and `updatedAt` MUST equal `request.time`.
- On `update`, ONLY `['count', 'updatedAt']` may change, `count` MUST equal `existing().count + 1` (strict monotonic increment of +1), and `updatedAt` MUST equal `request.time`.
- No shadow/extra fields are allowed (`keys().hasOnly(['count', 'updatedAt'])`).
- No PII is stored anywhere in `/site_stats`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Arbitrary Document ID Poisoning**: Create `/site_stats/evil_doc` -> DENIED (`statId == 'visits'` fails).
2. **Oversized/Invalid ID Poisoning**: Create `/site_stats/bad$id!@#` -> DENIED (`isValidId` fails).
3. **Shadow Field Injection on Create**: Create `/site_stats/visits` with `{ count: 1, updatedAt: serverTimestamp(), isAdmin: true }` -> DENIED (`hasOnly` fails).
4. **Shadow Field Injection on Update**: Update `/site_stats/visits` adding `{ ghostField: "x" }` -> DENIED (`affectedKeys().hasOnly` & `isValidVisitStats` fail).
5. **Initial Count Inflation**: Create `/site_stats/visits` with `{ count: 999999, updatedAt: serverTimestamp() }` -> DENIED (`count == 1` fails).
6. **Multi-Step Increment Abuse**: Update `/site_stats/visits` from `count: 10` to `count: 1000` -> DENIED (`count == existing().count + 1` fails).
7. **Counter Reset / Decrement Attack**: Update `/site_stats/visits` from `count: 10` to `count: 0` -> DENIED (`count == existing().count + 1` fails).
8. **Type Poisoning (String/Float)**: Update `/site_stats/visits` with `{ count: "11", updatedAt: serverTimestamp() }` or `{ count: 10.5 }` -> DENIED (`count is int` fails).
9. **Client Timestamp Forgery**: Update `/site_stats/visits` with `{ count: existing + 1, updatedAt: Timestamp.fromDate(new Date(2000,0,1)) }` -> DENIED (`updatedAt == request.time` fails).
10. **Collection Scraping (List)**: `getDocs(collection(db, 'site_stats'))` -> DENIED (`allow list: if false`).
11. **Counter Destruction (Delete)**: `deleteDoc(doc(db, 'site_stats', 'visits'))` -> DENIED (`allow delete: if false`).
12. **Unprotected Collection Write**: Write to `/users/attacker` or `/logs/spam` -> DENIED (global default-deny catch-all).
