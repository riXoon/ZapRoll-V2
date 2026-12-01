# ZapRoll

ZapRoll is an event attendance, registration, and workspace management platform built with an **Expo / React Native** mobile frontend, an **Express (Node.js)** backend API, and **Supabase (PostgreSQL + Auth)**.

## Repository Structure

```text
ZapRoll/
├── backend/    # Express 5 API server (deployable to Vercel)
├── frontend/   # Expo (SDK 57) / React Native + NativeWind mobile app
└── supabase/   # PostgreSQL schema, migrations, and SQL tests
```

---

## Prerequisites

- **Node.js** `22+` and **npm**
- A **Supabase** project (and optionally the [Supabase CLI](https://supabase.com/docs/guides/cli) to push migrations)
- For mobile development:
  - **Expo Go** on an Android/iOS device (matching Expo SDK 57), **or**
  - An Android Emulator / iOS Simulator

---

## 1. Clone the Repository

```bash
git clone https://github.com/riXoon/ZapRoll-V2.git
cd ZapRoll-V2
```

---

## 2. Set Up the Database (Supabase)

1. Create a new project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. Apply the base schema and migrations in order:
   - **Base schema:** `supabase/schema.sql`
   - **Migrations:** all SQL files in `supabase/migrations/` (in chronological filename order)

   If you use the **Supabase CLI**:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   *(If starting from a completely empty database, run `supabase/schema.sql` in the Supabase SQL Editor first, then apply the migrations.)*

3. From **Project Settings → API** in Supabase, copy:
   - **Project URL**
   - **Publishable / Anon Key** (used by the frontend)
   - **Service Role Key** (used by the backend only — keep this secret)

---

## 3. Set Up the Backend

```bash
cd backend
npm install
```

Create a `backend/.env` file:

```env
# Required
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<your-supabase-service-role-key>

# Optional
PORT=3000
ZAPROLL_WEBFORM_BASE_URL=https://<your-hosted-webform-domain>
CORS_ALLOWED_ORIGINS=http://localhost:8081,http://localhost:19006
ZAPROLL_FORMS_API_KEY=<shared-secret-for-external-forms-integration>
```

### Backend Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `SUPABASE_URL` | Yes | Your Supabase project URL (falls back to `EXPO_PUBLIC_SUPABASE_URL` if set). |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service role key for server-side database/admin operations. |
| `PORT` | No | Local server port (defaults to `3000`). |
| `ZAPROLL_WEBFORM_BASE_URL` | No | Public HTTPS base URL for hosted registration/attendance web forms (also auto-added to CORS origins). |
| `CORS_ALLOWED_ORIGINS` | No | Comma-separated list of allowed CORS origins. |
| `ZAPROLL_FORMS_API_KEY` | No | Shared secret checked against the `X-ZapRoll-Forms-Key` header for form integration endpoints. |

### Run the Backend Locally

```bash
# Development (with auto-reload via nodemon)
npm run dev

# Production mode
npm start
```

Verify the API is running:
- `GET http://localhost:3000/` → `{ "message": "ZapRoll API is running" }`
- `GET http://localhost:3000/api/health`

---

## 4. Set Up the Frontend

Open a new terminal from the repository root:

```bash
cd frontend
npm install
```

Create a `frontend/.env` file:

```env
EXPO_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_KEY=<your-supabase-publishable-or-anon-key>
EXPO_PUBLIC_API_URL=http://localhost:3000

# Optional: set to "true" to point dev builds at EXPO_PUBLIC_API_URL instead of the local backend
EXPO_PUBLIC_USE_PROD_IN_DEV=false
```

### How API Routing Works in Development

By default in development (`__DEV__`), `frontend/src/config/api.ts` automatically resolves your local machine's LAN IP on port `3000` (for Expo Go on a physical phone), or falls back to:
- Android emulator: `http://10.0.2.2:3000`
- iOS simulator / web: `http://localhost:3000`

If you want a local Expo dev build to talk to a deployed backend instead of your local backend, set `EXPO_PUBLIC_API_URL` to the deployed URL and set `EXPO_PUBLIC_USE_PROD_IN_DEV=true`.

### Start the App

```bash
# Start Expo Go dev server
npm start

# Launch directly on a target platform
npm run android
npm run ios
npm run web
```

Scan the QR code in the terminal using **Expo Go** (make sure your phone and computer are on the same Wi-Fi network when using the local backend).

---

## 5. Running Tests & Type Checks

### Backend

```bash
cd backend
npm test
```

### Frontend

```bash
cd frontend
npx tsc --noEmit
npm test -- --watchAll=false
```

---

## 6. Deployment Notes

- **Backend (Vercel):** Configured via `backend/vercel.json`. Set the backend environment variables in your Vercel project settings and deploy from the `backend/` directory.
- **Frontend (EAS Build):** Configured via `frontend/eas.json` (`development`, `staging`, `preview`, and `production` profiles). Update `frontend/app.json` and `frontend/eas.json` with your own Expo account/project ID and environment URLs if deploying your own instance.

---

## Troubleshooting

- **`Port 3000 is already in use`:** Stop the process using port `3000` or set a different `PORT` in `backend/.env`.
- **Phone cannot reach local backend:** Ensure your phone and development machine are on the same Wi-Fi network and that your OS firewall allows incoming connections on port `3000`.
- **Missing Supabase configuration error on backend startup:** Confirm `backend/.env` exists and defines both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
