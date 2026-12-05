# PG Rent Receipt Generator

A lightweight PG (Paying Guest) Rent Receipt Generator with account creation/login and a single-file local SQLite database (`data.db`) stored right inside the project folder — no external database services or npm dependencies required.

---

## Project Structure

- `server.js` — Zero-dependency Node.js HTTP server + built-in `node:sqlite` storing all accounts and records in `data.db`
- `data.db` — Single-file SQLite database created automatically in the same folder when `server.js` starts
- `package.json` — Start script (`npm start`) and Node `>=22.0.0` engine specification
- `index.html` — Sign In / Create Account screen, 6-page application layout, modals, and A4 print container
- `style.css` — Dark/neutral dashboard theme and single-page A4 `@media print` stylesheet
- `database.js` — Client API adapter communicating with `server.js` (`/api/...`)
- `receipt.js` — Indian currency formatting (`₹`), Indian Rupees amount-in-words converter, and A4 receipt renderer
- `backup.js` — JSON backup export, strict schema validation, restore, and sample dataset
- `app.js` — Authentication flow, navigation, forms, filters, confirmation dialogs, and UI state controller
- `assets/pg-icon.svg` — Local SVG application icon

---

## 1. Requirements & How to Run Locally (Windows)

- **Requirement:** [Node.js 22+](https://nodejs.org/) (uses Node's built-in `node:sqlite` and `node:crypto` — no `npm install` needed).

1. Open PowerShell or Command Prompt in the project folder (`PG SLIP`).
2. Start the app:
   ```bash
   npm start
   ```
   *(or `node server.js`)*
3. Open **http://localhost:3000** in Google Chrome or Microsoft Edge.
4. Click **Create Account** to register your username and password, then start adding your PG profile, tenants, and receipts.
5. All accounts and records are saved automatically inside **`data.db`** in the project folder.

---

## 2. Pushing to GitHub & Deploying on a Free Host

1. Push the project files (`server.js`, `package.json`, `index.html`, `style.css`, `database.js`, `receipt.js`, `backup.js`, `assets/`, `README.md`, and optionally your seeded `data.db`) to a GitHub repository.
2. Deploy as a **Node Web Service** (for example on **Render**, **Railway**, or **Replit** — note that static-only hosts like GitHub Pages cannot run `server.js` or write to `data.db`):
   - **Build Command:** *(leave empty or `echo "No build needed"`)*
   - **Start Command:** `npm start`
   - **Node Version:** `22` (declared in `package.json` under `engines`)

> **Important Note About Free Hosting Disks:** On many free cloud tiers (such as Render Free Tier), local files written to `data.db` at runtime live only on the container's temporary disk and can reset when the container sleeps or redeploys. Also, a deployed server does not automatically push user signups back into your GitHub repository. For permanent cloud retention without an external database, attach a persistent disk (if your host provides one) or regularly export JSON backups using **Backup & Restore → Download Backup JSON**.

---

## 3. Account Separation & Multi-User Flow

- Each user creates their own account (**Create Account** tab) with a username and password (hashed using salted `scrypt` in `data.db`).
- Signing out and signing back in (even from another browser or device pointing to your server URL) loads that user's saved PG profile, tenants, and receipt history directly from `data.db`.
- Each user's PG profile, tenants, receipts, and sequential receipt numbers (`REC-0001`, `REC-0002`, ...) are isolated per account.

---

## 4. How to Generate and Save PDF Receipts

1. Sign in and configure **PG Profile** (PG name, owner name, address, contact number, optional email/GSTIN/logo, and receipt prefix).
2. Add residents under **Tenants** (or use **One-Time Tenant** directly on the receipt form).
3. Go to **Generate Receipt** → fill in payment details → click **Preview & Confirm Receipt** → click **Confirm & Save Receipt**.
4. Click **Print / Save as PDF** (or open any saved receipt in **Receipt History** → **View / Print**):
   - **Destination:** `Save as PDF`
   - **Paper size:** `A4`
   - **Headers and footers:** Unchecked

---

## 5. Backup & Restore

- **Export:** Go to **Backup & Restore → Download Backup JSON** to save a portable `.json` backup of your account's PG profile, tenants, receipts, and settings.
- **Restore:** Select a `.json` backup file under **Import Backup (JSON)**, review the validation summary, and confirm to restore.
- **Testing Data:** Click **Load Sample Data** on the **Backup & Restore** page to populate a sample PG profile, 4 tenants, and 4 rent receipts inside your logged-in account.
