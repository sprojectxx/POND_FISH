# PondFish website audit handoff

The initial PondFish audit started at 5cfccda. This handoff records the tested fixes and the remaining release checks.

## Dot review follow-up — 20 December 2026

- Linked counter sales now lock the applicable subscription row before calculating coverage in the final transaction. Preview remains non-binding. The simultaneous two-bill fixture started with just 1 kg of remaining allowance and sufficient wallet credit for both bills: one transaction/stock deduction/usage entry completed; the other quote changed and was rejected before recording a sale. Fee and weight policy are unchanged.
- The customer directory passes only the customer ID for lookup plus a restricted worker return path. The capture page resolves it through the authenticated worker endpoint. Both the directory button and bill-review return link restored the correct customer in Chromium without a second search.
- After entering or scanning a receipt, workers can add an optional 10-digit walk-in mobile alongside the optional name. It appears in authorized sale details, not generic bill reads or audit logs. No account creation, contact matching or contact transmission to OCR. A synthetic manual walk-in completed and displayed the contact on its worker transaction detail.
- The homepage sends the real offer count and catalogue in the first page content, rather than replacing speculative offer cards. Catalogue and discount reads remain parallel. Header/hero HTML rendering now waits for the initial catalogue read; monitor that database latency in staging. At 390px and 1440px, zero, one, four and failed offers produced stable catalogue/subscription section positions during observation and no additional browser catalogue fetch. The unrelated subscription-plan and truck widgets used incomplete local fixtures; these checks do not establish their production behavior.
- Production build passed (48 pages). Current website/database regression run: **205 passed, zero failures or skips**. The original homepage timing harness in local development mode returned 176, 91 and 90 ms after excluding a 3,475 ms cold compile (91 ms warm median; previous local medians 147 ms after the initial audit, 1,119 ms at baseline). This is a small synthetic comparison, not a production guarantee. No production services, real receipts, customers or payments were used. The disposable database was stopped.
- The previous broader customer-app run and its ten unrelated failures were not repeated in this follow-up. No additional migration, commit, push or deployment. Staging database permissions/precision and the outstanding client policy questions below still apply.

## Decisions to check before release

- Customer cancellation now returns HTTP 403 with CUSTOMER_CANCELLATION_DISABLED for signed-in customers regardless of payment state. An unauthenticated request still gets 401. Customer-app should remove cancellation actions and handle the shared API response. Staff cancellation and automatic expiry remain separate.
- The existing linked-customer POS applies subscription credit and calculates gateway fees and GST on the balance, even for cash. A synthetic linked cash sale with a printed total of INR 225 showed INR 230.31 due. Walk-ins use the printed INR 225. Confirm the cash fee policy before rollout. No subscription policy was changed.
- Use only the kg that a worker verifies on the receipt. There is no conversion between weights before and after cleaning. Escalate ambiguous weights. Line arithmetic rounds to paise, and the current catalogue price must match. Unresolved differences block confirmation. Special offers, weekly limits, overdue balances, labour and cutting policy remain outside this change.
- The application uses the existing shared inventory and authoritative booking store. This is a single active store setup. The ADMIN role handles manager reassignment and reasoned stock corrections. An assigned worker can hand off to an active worker at the same store. Existing open orders start unassigned and require a claim or assignment, including orders already in preparation.
- New-order notices use the first successful response as a baseline and poll every 10 seconds while the worker shell is mounted. The session remembers seen order IDs. Orders that leave the active queue between polls may be missed.
- The new capture route reads an image in memory using local English Tesseract data. It saves verified receipt details on confirmation. No receipt image retention, external vision provider, provider key or account creation is required. Legacy POS callers must send explicit items, since an OCR draft alone cannot authorize a sale. Online booking QR remains a separate flow.

## Database steps for the release owner

1. After independent review, rehearse on a disposable staging copy with the repository SQL through 0022. Verify both 0020 processed-bill unique indexes, worker UUID keys, active store settings and worker assignments. Check that inventory, ledger and sales kg fields support three decimal places and that the ledger accepts RECEIVING, ADJUSTMENT and SALE. The migration does not widen existing numeric fields. Back up before any controlled rollout.
2. Run the following from the repository root against the intended staging database. Use a schema owner. The migration uses unqualified names, so confirm the target search path first.

~~~powershell
psql "$env:STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f Documentation/database/migrations/0023_counter_operations.sql
~~~

3. Verify bookings.claimed_by, stock_deliveries, inventory_ledger delivery and actor columns, bills.counter_receipt and nullable bills.image_url, bills.customer_id and transactions.customer_id. Confirm the backend database role can read and insert/update stock_deliveries under RLS. The fixture used the owner role. Keep browser roles restricted. Verify downstream reports and exports tolerate walk-ins. No live schema or role grants were inspected.
4. Install the lockfile dependencies with npm ci, including the English OCR language data. Build using npm run build with staging-only configuration. Run the portal smoke checks below before rollout. Schema changes must precede the new code. If a rollback is necessary, preserve transaction, assignment and receipt history. Restoring NOT NULL constraints after walk-ins exist requires data reconciliation.

## Test results

Test data stayed on PostgreSQL 17 on loopback. The database test creates a random schema, loads tests/fixtures/counter.sql, applies 0023 twice and drops that schema afterwards. It skips without PONDFISH_FIXTURE_URL. For a repeat run use an isolated checkout with only synthetic configuration, a test JWT secret, no production credentials, and an empty disposable PostgreSQL URL on 127.0.0.1 without query parameters.

~~~powershell
$env:NODE_ENV = 'test'
$env:DATABASE_URL = $env:PONDFISH_FIXTURE_URL
$env:DB_POOL_MAX = $null
node --test --test-reporter=tap (Get-ChildItem tests/unit/*.test.js | Where-Object Name -NotLike 'customer-app*' | Select-Object -ExpandProperty FullName) "tests/engines/*.test.js" tests/integration/admin-route-authorization.test.js tests/integration/post-ui-integration-audit.test.js tests/integration/local-counter.test.js
node --test --test-reporter=tap "tests/unit/*.test.js" "tests/engines/*.test.js" tests/integration/admin-route-authorization.test.js tests/integration/post-ui-integration-audit.test.js tests/integration/local-counter.test.js
~~~

| Check | Observed result |
| --- | --- |
| Website, engines and selected integrations | 203 passed, 0 failed, 0 skipped |
| Same run including customer-app unit suites | 467 passed, 10 failed, 0 skipped out of 477 |
| Local database | All four scenarios passed, including two workers claiming one order, cross-store denial, handoff, manager reassignment, duplicate completion, parallel deliveries and retries, invalid corrections, reserved stock, rollback, two receipt submissions and audit counts |
| Receipt unit tests | 4 passed including a tilted synthetic image, field and arithmetic failures, catalogue matching and manual entry without a provider |
| Production build | Next.js 14.2.35 generated 48 pages successfully |
| OCR packaging smoke test | The local OCR thread read Bill No PF-98765 from a synthetic image with module resolution restricted to the worker read route build manifest |
| Tracked whitespace check | git -c core.safecrlf=false diff --check passed |

The broader failures appeared in tests/unit/customer-app-phase3-startup.test.js (5.37 explicit token and callback handling, 7.40 updateProfile cache source assertion) and tests/unit/customer-app-phase3b7-logout-security.test.js (4.1 through 4.7, including a missing usePhoneAlerts mock). The totals are the Node runner's counts. The customer-app suites were left unchanged. No full live-service integration suite was run.

## Browser checks with synthetic fixtures

- Homepage at / in local Next development mode. Four fresh Chromium contexts per build, first run excluded from warm medians, identical six fish, four offers and a local logo as a photo stand-in. A MutationObserver measured the first fish article from navigation. On 5cfccda the three warm results were 1102, 1120 and 1119 ms (median 1119). On this checkout they were 135, 147 and 158 ms (median 147). Originally the catalogue request started roughly 824 to 905 ms after navigation and took 180, 223 and 266 ms. The update streams both sections from the server, fetches fish and discounts concurrently and made no hydration catalogue request on success. Both rows reserve space while loading.
- The original 174,474 byte stand-in took 61, 65 and 92 ms. The 320 px variant was 7,930 bytes and took 40, 34 and 39 ms warm. The first cold resize took 1048 ms. The original was also used in the header. These measurements do not establish production performance, CDN behaviour or real photo timings.
- Customer account opened with a local signed fixture. Unrelated profile, subscription and transaction panels were stubbed. Expanded booking details contained no cancellation control. Direct signed and unsigned cancellation requests returned 403 and 401 respectively.
- Staff login responses returned X-Robots-Tag noindex. The storefront stayed indexable. From worker.localhost root the browser followed the login redirect and signed in with the dashboard and navigation visible without manual reload. Queue loading, empty and simulated 503 followed by successful Retry were exercised.
- The worker claimed and started preparation, handed off, and completed after admin reassignment. Admin Settings Activity Log retained staff and system entries. Worker Receive stock added 1.125 kg Rohu and 0.125 kg Catla, preserving 2 kg reserved. Admin correction was exercised separately.
- New counter sale exercised phone lookup and a linked manual sale. At 390 px viewport width the production build read a tilted synthetic image with bill PF-98765, 20/12/2026 at 10:35, Rohu 1.125 kg at INR 200/kg, INR 225 and matching total kg. A fresh ID was used for confirmation. During payment review the same-store alert appeared while another store also received an order. Dismissal survived the next poll and the draft stayed intact. Confirmation opened the receipt.
- Actual phone hardware, real customer photos, live aliases, hosted OCR runtime and limits, production schema and data, real subscription balances, payment providers and customer-app UI remain unverified. Search Console removals, deployment and live changes were left to the owner.

## Local receipt scan follow-up on 616adf0

The worker camera flow now finds continuous bright regions, fits four edges, corrects perspective and adjusts contrast locally before sending just the cropped JPEG to the app's existing English Tesseract worker. If the outline is unclear or two slips compete, the worker can place the corners, retake the photo or enter the sale manually. Adjust crop also works after a read. The worker can drag the handles or use arrow keys. The parser summarizes unreadable rows. Scanned amounts stay editable, while manual entry calculates live catalogue totals.

### Synthetic comparison

Each row used the same 1500 by 1750 JPEG for both versions on the same Windows machine. Each duration adds Chrome image preparation to local Tesseract worker startup and recognition. One run per sample, excluding HTTP and rendering. The easy case ran first. Times are indicative and include a higher preprocessing cost on the easy case.

| Synthetic slip | Correct fields before | Correct fields after | Before | After |
| --- | ---: | ---: | ---: | ---: |
| Easy tilted slip | 13/13 | 13/13 | 1.25 s | 1.84 s |
| Skewed on patterned granite | 1/13 | 13/13 | 10.30 s | 1.35 s |
| Pattern and glare | 0/13 | 13/13 | 8.32 s | 1.46 s |
| Faded print and glare | 0/13 | 13/13 | 8.22 s | 1.39 s |

The 13 checks cover bill PF-98765, 20 December 2026, 10:35, two fish names, two weights, two rates, two line totals, 1.875 kg overall and INR 375 overall. The only correct field on the original granite run was time. All four cases use one English receipt layout. Tesseract stayed in place because it recovered the legible fields with the bundled language data and existing Node worker. No second engine was benchmarked.

The isolated production build passed. In Chrome at 390 and 1440 px, sign-in and New counter sale led to the actual photo input and local OCR route. Both runs checked the four populated drafts, corner dragging, keyboard adjustment, re-reading, cancelling a crop, a blank slip, a featureless frame, an obscured line, a simulated partial low-confidence response and manual live totals. Changing the printed total to INR 370 blocked payment review. Restoring INR 375 opened a preview. There were zero commit requests. The disposable database contained zero bills, transactions and inventory ledger entries before removal.

All 26 tests passed with the following command.

~~~powershell
node --test --test-reporter=tap tests/unit/counter-receipt.test.js tests/unit/ocr-mutation-boundary.test.js
~~~

When a whole row was obscured, OCR still reported 95% confidence. The visible line added up to INR 150 against INR 375 printed. The UI asks the worker to check for missing lines and blocks review. Missing text cannot be reconstructed from the photo. The original camera photo was unavailable. Physical camera capture, other receipt formats, hosted performance and device memory use remain unverified.

## Later verification and release notes

- Online website and Android carts now cap each fish at 10 kg, not the whole order. The persistent cart blocks racing adds atomically. A saved oversized line remains visible so the customer can correct it, and new checkout cannot proceed until corrected. Previously issued payment intents can still reconcile. Website history distinguishes request failure from an empty history, retries that request only, and returns to sign-in for expired sessions.
- Worker manual entry calculates catalogue prices, individual paise-rounded line totals, weight and bill total. Scanned fields stay editable, and discrepancies block review. After a successful sale, the worker sees the reference before returning to an allowed worker page; review, failure and pending states do not redirect. Desktop and mobile browser checks used synthetic receipts or intercepted commits; real OCR on glare and patterned counters still needs improvement.
- Development writes to .next-dev; production builds still write to .next. On the homepage, the first four images start early with one preload; lower catalogue images remain lazy when offers are shown. Controlled local cold requests overlapped at 390 px and 1440 px, though cold resizing still varied.
- Before deploying the updated worker and admin portals, verify 0023 has been applied on the intended database. Admin and Worker Online Bookings both read bookings.claimed_by. The isolated demo verified both queues after migration; it is not a substitute for checking production permissions, precision, and rollback readiness.
- Android source compiled and the native suites repeated the same ten baseline failures. No connected device/emulator was available, and the checkout was missing its installed AsyncStorage dependency for a full Metro bundle. Test both the release app and its matching backend on an Android device before release.
