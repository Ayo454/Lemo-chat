# Luma

Luma is a messaging app with verified email registration, contacts, conversations, statuses, and one-to-one WebRTC voice/video calls. Its frontend is static HTML/CSS/JavaScript; the Express server handles authentication, realtime events, and data access through Supabase's server-side API.

## Run locally

Requirements: Node.js 20 or newer and a Supabase project.

1. In a new Supabase project, run [`supabase-schema.sql`](./supabase-schema.sql). It creates the tables, indexes, and restricted server RPC functions used by the app.
2. Copy `.env.example` to `.env`. Set `SUPABASE_PROJECT_ID` to your project reference and `SUPABASE_SECRET_KEY` to a server-side secret API key from the Supabase dashboard. The project ID is also accepted as a full `SUPABASE_URL` if preferred.
3. Add your Brevo API key and a sender verified in Brevo as `BREVO_API_KEY` and `BREVO_SENDER_EMAIL`. Set `EMAIL_VERIFICATION_SECRET` to a long random value (for example, generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Keep `.env` private.
4. Run `npm install`, then `npm start` (or `npm.cmd install` and `npm.cmd start` in PowerShell).
5. Open <http://127.0.0.1:3000> and create an account.

The server checks for the required Supabase tables and RPC functions before it starts. Its restricted SQL RPC and atomic messaging, registration, and billing functions are executable only by `service_role`. The secret key is only used by the backend and bypasses row-level security, so never put it in browser code or commit it. Existing SQLite data in `data/` is not uploaded or migrated; the Supabase database starts with the data entered after deployment.

### If Supabase reports a missing column

The schema uses `CREATE TABLE IF NOT EXISTS`, which does not alter a table that already exists. Do not drop or recreate an existing table to work around a missing-column error. In Supabase SQL Editor, run this read-only query and inspect the actual table definitions before applying a migration:

```sql
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('users', 'pending_registrations', 'messages', 'conversations', 'conversation_members', 'activity_logs')
ORDER BY table_name, ordinal_position;
```

In particular, the server's `messages` table requires `conversation_id`, `sender_id`, `body`, and `created_at`. An existing table may use a different conversation key; do not add a blank `conversation_id` to historical rows without first deciding how those rows map to conversations.

## Admin access and privacy

The admin page is not linked in the user-facing navigation. Visit `/admin` to sign in or open the dashboard. Configure `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 12 characters in the server environment (Render's Environment settings in production; `.env` locally). These credentials are checked only by the server and are never sent to the browser. The email must match an existing, verified account assigned the `admin` role and not suspended. To set up a dedicated operator account, create and verify it, then run this statement in the Supabase SQL Editor using that account's email:

```sql
UPDATE public.users
SET role = 'admin'
WHERE lower(email) = lower('your-email@example.com');
```

Set `ADMIN_EMAIL` to the same email in Render and `ADMIN_PASSWORD` to a new, strong secret; do not commit real values to Git or reuse a password exposed in chat. Sign in at `/admin` with these environment credentials. Admin accounts cannot use regular user sign-in. The admin APIs independently verify the user's server-side role; hiding the page link is not used as access control. The admin console shows account/site totals, recorded actions, recent statuses, and recent message contents, and can suspend non-admin accounts. Treat the admin account, environment credentials, and Supabase secret API key as highly sensitive. Do not share production access with people who should not read users' messages.

The protected **Billing & numbers** section lets administrators set a 30-day plan price/currency and enter real international numbers they control with monthly rental prices. Never list numbers without permission to assign them. An assigned number remains assigned after its rental expires until it is renewed or an administrator confirms the carrier has released it and manually releases it in inventory.

## Plans, number rentals and payments

- Every account gets 500 outgoing chat messages per UTC calendar month. A successful Paystack payment activates 30 days of Luma Plus with 2,500 outgoing messages per UTC calendar month. Renewals are manual, not automatic.
- The server checks the message quota inside a database transaction on message sends. Status updates and call signaling are not counted as chat messages.
- Users can select a home country matching the country prefix they entered at registration. This selection is not proof of residence or phone ownership. Available phone inventory is grouped by country and excludes the account's selected home country.
- Number rentals last 30 days. Numbers are assigned only after the backend verifies the payment directly with Paystack; the webhook signature is checked and the payment is verified again server-side.
- Add `PAYSTACK_SECRET_KEY` only to the backend secret environment (for local testing, the ignored `.env`; in production, Render environment settings). Configure Paystack's webhook URL as `https://lemo-chat.onrender.com/api/paystack/webhook`, or the matching Netlify proxied `/api/paystack/webhook` URL. The Paystack merchant account must have the selected currency/payment methods enabled. The admin configures the plan price and currency before users can check out.
- Phone-number login and SMS verification are deliberately disabled. Admin-entered inventory can be browsed and rented, but real SMS delivery requires an authorized SMS/number provider integration. Do not promise users they can receive login codes until this is implemented and tested.

## Deploy with Render and Netlify

The repository includes a Render Blueprint in [`render.yaml`](./render.yaml) and Netlify configuration in [`netlify.toml`](./netlify.toml).

1. Create a Supabase project and run `supabase-schema.sql` in its SQL Editor. When the schema changes, run the updated SQL in Supabase again; Render deployments do not apply database migrations.
2. Create a Render Web Service from this repository using the Blueprint. The frontend and backend are served together at `https://lemo-chat.onrender.com`; its relative `/api` and Socket.IO requests use this host automatically. Set `SUPABASE_PROJECT_ID` to your Supabase project reference and `SUPABASE_SECRET_KEY` to a server-side secret API key. Set the Brevo API key and verified sender, plus `PAYSTACK_SECRET_KEY` if enabling payments, in Render's environment settings. Keep all credentials out of Git.
3. Optionally import the same repository into Netlify. The publish directory is the project root; `netlify.toml` proxies `/api/*`, `/socket.io/*`, and `/admin` to `https://lemo-chat.onrender.com`. If using Netlify as the site users visit, change Render's `FRONTEND_ORIGIN` to that exact Netlify site origin so protected requests and payment return URLs match. Clean user-facing routes such as `/app` and `/billing` are rewritten to their static HTML files without changing the address bar.
5. Verify the Netlify site can load, register with email verification, sign in, and exchange messages. Promote the trusted admin account with the SQL statement above.

Render supplies `PORT`. The service binds to `0.0.0.0`, enforces secure cookies in production, and exposes `/api/health` for the Render health check. Socket.IO uses HTTP polling for compatibility with the Netlify proxy. Calls use WebRTC peer-to-peer media; configure a private TURN service in `ICE_SERVERS_JSON` for reliable connections across restrictive networks.

## Pages

- `/` is the public website and `/getstart` is the account registration/sign-in page.
- `/dahbord` is the full messaging experience. `/app` is the independent, installable PWA with its own sign-in and in-app navigation; it does not send users through the public website.
- `/billing` is the signed-in user page for message-plan usage, Paystack checkout and available international number rentals.
- `/admin` is the unlinked, server-authorized administration view.
- Other settings pages use clean routes too, such as `/profile`, `/account`, `/privacy`, `/notifications` and `/help`. Existing `.html` links redirect to their extensionless route.

Install Luma from the browser's install prompt (or choose “Add to Home Screen” from the browser menu). The app shell can open offline, but signing in, live messaging and saving updates require an internet connection to the backend. Email verification codes expire after 10 minutes, can be resent once per minute, and allow five attempts before a new code is required. New verified accounts receive a welcome email through Brevo.
