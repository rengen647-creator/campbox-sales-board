# Sales Board 4.0 — phase 1 (staging only)
Baseline: 93478e26d83283df28c07d330c40f01b1590ece4. This branch is not production.
## Integration contract
Reuse salary_clients, salary_contracts, salary_client_products, sales_finance_charges and salary_payments. Never create duplicate receipts or change salary motivation formulas. Billing terms must be independent of first_payment_date and credited_date. Use per-contract effective-dated terms, explicit approval, period locks and audit; CRM links belong to salary_clients. No client data or secrets in this public repository.
Core expects integer kopecks, rates in basis points (1% = 100, VAT 22% = 2200), explicit active flags, tariff and billing date. Existing charges are excluded. Partial months, paused/terminated and unclear terms need human review until historical eligibility rules are confirmed. Unknown product usage is not a sales opportunity until verified. Product status is independent of payment/motivation.
## Next gates
- Inspect actual database schema and RLS (repository SQL may lag live DB), take restricted database backup.
- Add effective-dated billing terms, client CRM links, product status metadata, immutable register version and transactional import/approval with server-side authorization and audit; never auto-overwrite closed periods.
- Implement paginated read, draft generation on server schedule for previous month, XLSX round trip with immutable identity fields and correction reasons, review and atomic approval. Existing finance ledger remains canonical.
- Implement product matrix, client 360, dashboard, overdue balances and role checks. Add browser and database tests before merge.
- No automatic charges until billing policy (partial months, historical pauses, VAT contract semantics, due dates) is confirmed. No production changes in phase 1.
## Run
node implementation/sales-v4/core.test.cjs
