# Sales OS — read-only AI analytics
This integration exposes **only aggregated management data**. The public GitHub repository is readable without a collaborator invitation. Do not grant write access to AI systems. Never supply a GitHub PAT with write permissions, Supabase service_role/secret key, database credentials or a manager's session to an AI assistant.

## Access procedure
1. Confirm the recipient's AI platform and business authorization for the aggregate data scope.
2. Create a separate Supabase Auth account. Its Sales profile must remain inactive and it must have no active CSM membership. Do not reuse or promote a manager account.
3. An administrator explicitly inserts a grant in sales_v4_private.ai_reader_grants for the verified user ID with a short expiration (maximum 90 days). No grants are provisioned by this migration.
4. The integration obtains its own Supabase Auth access token using the supported authenticated flow. Keep credentials and session tokens in the integration's secure secret storage, never in the repository or a chat message.
5. Call POST /rest/v1/rpc/sales_ai_read_summary with JSON body {"p_month":"2026-12-01"}, the project's publishable/anon API key and Authorization: Bearer <dedicated user access token>. Only the approved inactive account with an unexpired enabled grant receives data. No arbitrary SQL or direct table access is provided by this endpoint.
6. Disable or remove the grant to revoke access immediately; revoke the account's sessions too if compromised.

## Scope
Month/year plan and fact; aggregate activity; recorded receipts, charges, estimated debt and count of debtors; monthly receipts by product; current aggregate client counts. Dates are Moscow time and money is RUB. Estimated debt follows existing FIFO by contract and product. Historical data completeness is not guaranteed. No contact data, individual salary, client names, contract IDs, notes, CRM links or credentials are returned.

## Operational notes
This is a REST RPC endpoint, not an installed AI connector. The appropriate read-only tool wrapper and authentication configuration depend on the receiving AI platform. Do not give the recipient access to the Supabase project itself. The integration must not store business data in public files, and should use an approved processing environment. Revocation prevents future requests but cannot recall copies already obtained.

## ChatGPT Plus browser workflow
Use the separate `ai-reader/` page on the existing GitHub Pages deployment, not the manager dashboard. The authorized human signs in to the dedicated reader account via the browser (never paste a password or token into ChatGPT), selects a month and requests analysis of the visible report. ChatGPT Work browser support and account access must be verified by the recipient. This is not a custom MCP connection. No account is granted by publishing the page. The page uses the existing public anon key, calls only Auth sign-in/logout and the fixed reporting RPC, retains an access token in memory only, and does not store data in localStorage. Sign out after use. Actual authorization remains server-side and expires independently of the page.
