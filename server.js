/**
 * server.js
 * Zero-dependency Node.js HTTP server + built-in node:sqlite (data.db)
 * Serves static frontend assets and per-user authenticated REST APIs.
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = __dirname;
const DB_PATH = process.env.DB_PATH || path.join(ROOT_DIR, 'data.db');
const SESSION_COOKIE = 'pg_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

// ============================================================================
// Database Setup (Single-file SQLite in data.db)
// ============================================================================

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = DELETE;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    username_lower TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    security_question TEXT NOT NULL DEFAULT '',
    security_answer_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS pg_profiles (
    user_id TEXT PRIMARY KEY,
    pg_name TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    address TEXT NOT NULL,
    contact_number TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    gstin TEXT NOT NULL DEFAULT '',
    logo_data_url TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    receipt_prefix TEXT NOT NULL DEFAULT 'REC',
    next_sequence_number INTEGER NOT NULL DEFAULT 1,
    receipt_design TEXT NOT NULL DEFAULT 'classic',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    room_number TEXT NOT NULL,
    mobile_number TEXT NOT NULL,
    monthly_rent REAL NOT NULL,
    joining_date TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    receipt_number TEXT NOT NULL,
    sequence_number INTEGER NOT NULL,
    tenant_id TEXT,
    is_one_time_tenant INTEGER NOT NULL DEFAULT 0,
    tenant_snapshot_json TEXT NOT NULL,
    pg_snapshot_json TEXT NOT NULL,
    actual_rent REAL NOT NULL DEFAULT 0,
    amount REAL NOT NULL,
    balance_amount REAL NOT NULL DEFAULT 0,
    design TEXT NOT NULL DEFAULT 'classic',
    amount_in_words TEXT NOT NULL,
    payment_date TEXT NOT NULL,
    rent_month TEXT NOT NULL,
    billing_period_label TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    transaction_id TEXT NOT NULL DEFAULT '',
    remarks TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, receipt_number),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tenants_user ON tenants(user_id);
  CREATE INDEX IF NOT EXISTS idx_receipts_user ON receipts(user_id);
  CREATE INDEX IF NOT EXISTS idx_receipts_tenant ON receipts(user_id, tenant_id);
`);

function ensureColumn(tableName, columnName, columnDef) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  const exists = cols.some((c) => c.name === columnName);
  if (!exists) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef};`);
  }
}

// Safe additive migrations for existing data.db files
ensureColumn('users', 'security_question', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'security_answer_hash', "TEXT NOT NULL DEFAULT ''");
ensureColumn('user_settings', 'receipt_design', "TEXT NOT NULL DEFAULT 'classic'");
ensureColumn('receipts', 'actual_rent', 'REAL NOT NULL DEFAULT 0');
ensureColumn('receipts', 'balance_amount', 'REAL NOT NULL DEFAULT 0');
ensureColumn('receipts', 'design', "TEXT NOT NULL DEFAULT 'classic'");

// ============================================================================
// Helpers
// ============================================================================

const VALID_DESIGNS = ['classic', 'voucher', 'invoice'];

function sanitizeDesign(design) {
  const val = String(design || 'classic').trim().toLowerCase();
  return VALID_DESIGNS.includes(val) ? val : 'classic';
}

function normalizeAnswer(answer) {
  return String(answer || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D+/g, '').slice(-10);
}

function generateId(prefix) {
  return (prefix ? prefix + '_' : '') + crypto.randomUUID();
}

function sanitizePrefix(prefix) {
  const cleaned = String(prefix || 'REC')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 10);
  return cleaned || 'REC';
}

function formatReceiptNumber(prefix, seq) {
  const safePrefix = sanitizePrefix(prefix);
  const num = Math.max(1, parseInt(seq, 10) || 1);
  return safePrefix + '-' + String(num).padStart(4, '0');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return salt + ':' + hash;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const salt = parts[0];
  const expectedHex = parts[1];
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = Object.create(null);
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function isHttpsRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req.socket && req.socket.encrypted) || proto === 'https';
}

function buildSessionCookie(req, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function sendJson(res, statusCode, payload, extraHeaders) {
  const body = JSON.stringify(payload);
  const headers = Object.assign(
    {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    },
    extraHeaders || {}
  );
  res.writeHead(statusCode, headers);
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Request payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_err) {
        const err = new Error('Invalid JSON request body');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    token
  };
}

function createSessionForUser(req, res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);

  db.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(token, user.id, now.toISOString(), expires.toISOString());

  return buildSessionCookie(req, token, Math.floor(SESSION_TTL_MS / 1000));
}

// ============================================================================
// Data Access Functions (Per User)
// ============================================================================

function getUserSettings(userId) {
  let row = db
    .prepare('SELECT receipt_prefix, next_sequence_number, receipt_design FROM user_settings WHERE user_id = ?')
    .get(userId);

  if (!row) {
    db.prepare(
      'INSERT OR IGNORE INTO user_settings (user_id, receipt_prefix, next_sequence_number, receipt_design) VALUES (?, ?, ?, ?)'
    ).run(userId, 'REC', 1, 'classic');
    row = { receipt_prefix: 'REC', next_sequence_number: 1, receipt_design: 'classic' };
  }

  return {
    receiptPrefix: sanitizePrefix(row.receipt_prefix),
    nextSequenceNumber: Math.max(1, parseInt(row.next_sequence_number, 10) || 1),
    receiptDesign: sanitizeDesign(row.receipt_design)
  };
}

function findNextAvailableReceipt(userId, prefix, startSeq) {
  let seq = Math.max(1, parseInt(startSeq, 10) || 1);
  const checkStmt = db.prepare(
    'SELECT 1 FROM receipts WHERE user_id = ? AND receipt_number = ?'
  );

  while (true) {
    const candidate = formatReceiptNumber(prefix, seq);
    const exists = checkStmt.get(userId, candidate);
    if (!exists) {
      return { sequenceNumber: seq, receiptNumber: candidate };
    }
    seq += 1;
  }
}

function mapProfileRow(row) {
  if (!row) return null;
  return {
    id: 'main',
    pgName: row.pg_name,
    ownerName: row.owner_name,
    address: row.address,
    contactNumber: row.contact_number,
    email: row.email || '',
    gstin: row.gstin || '',
    logoDataUrl: row.logo_data_url || '',
    updatedAt: row.updated_at
  };
}

function mapTenantRow(row) {
  return {
    id: row.id,
    name: row.name,
    roomNumber: row.room_number,
    mobileNumber: row.mobile_number,
    monthlyRent: Number(row.monthly_rent),
    joiningDate: row.joining_date || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapReceiptRow(row) {
  const tenantSnapshot = JSON.parse(row.tenant_snapshot_json);
  const amount = Number(row.amount);
  const storedActual = Number(row.actual_rent);
  const actualRent = storedActual > 0 ? storedActual : (Number(tenantSnapshot.monthlyRent) || amount);
  const balanceAmount = storedActual > 0
    ? Number(row.balance_amount)
    : Math.max(0, Number((actualRent - amount).toFixed(2)));

  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    sequenceNumber: Number(row.sequence_number),
    tenantId: row.tenant_id || null,
    isOneTimeTenant: Boolean(row.is_one_time_tenant),
    tenantSnapshot,
    pgSnapshot: JSON.parse(row.pg_snapshot_json),
    actualRent,
    amount,
    balanceAmount,
    design: sanitizeDesign(row.design),
    amountInWords: row.amount_in_words,
    paymentDate: row.payment_date,
    rentMonth: row.rent_month,
    billingPeriodLabel: row.billing_period_label,
    paymentMethod: row.payment_method,
    transactionId: row.transaction_id || '',
    remarks: row.remarks || '',
    createdAt: row.created_at
  };
}

function getUserBootstrap(userId) {
  const profileRow = db
    .prepare('SELECT * FROM pg_profiles WHERE user_id = ?')
    .get(userId);
  const settings = getUserSettings(userId);
  const nextReceiptPreview = findNextAvailableReceipt(
    userId,
    settings.receiptPrefix,
    settings.nextSequenceNumber
  );

  const tenantRows = db
    .prepare('SELECT * FROM tenants WHERE user_id = ?')
    .all(userId);
  const tenants = tenantRows.map(mapTenantRow).sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), undefined, {
      sensitivity: 'base',
      numeric: true
    })
  );

  const receiptRows = db
    .prepare(
      'SELECT * FROM receipts WHERE user_id = ? ORDER BY payment_date DESC, sequence_number DESC, created_at DESC'
    )
    .all(userId);
  const receipts = receiptRows.map(mapReceiptRow);

  return {
    profile: mapProfileRow(profileRow),
    settings,
    nextReceiptPreview,
    tenants,
    receipts
  };
}

function restoreUserBundle(userId, bundle) {
  const now = new Date().toISOString();
  const tenants = Array.isArray(bundle.tenants) ? bundle.tenants : [];
  const receipts = Array.isArray(bundle.receipts) ? bundle.receipts : [];
  const profile = bundle.pgProfile && typeof bundle.pgProfile === 'object' ? bundle.pgProfile : null;
  const importedSettings = bundle.settings || {};

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM receipts WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM tenants WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM pg_profiles WHERE user_id = ?').run(userId);

    if (profile) {
      db.prepare(
        `INSERT INTO pg_profiles (user_id, pg_name, owner_name, address, contact_number, email, gstin, logo_data_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        String(profile.pgName || '').trim(),
        String(profile.ownerName || '').trim(),
        String(profile.address || '').trim(),
        String(profile.contactNumber || '').trim(),
        String(profile.email || '').trim(),
        String(profile.gstin || '').trim().toUpperCase(),
        String(profile.logoDataUrl || ''),
        profile.updatedAt || now
      );
    }

    const insertTenant = db.prepare(
      `INSERT INTO tenants (id, user_id, name, room_number, mobile_number, monthly_rent, joining_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const tenantIdMap = Object.create(null);
    tenants.forEach((t) => {
      // Namespace IDs per user or keep unique global PK safely
      const rawId = String(t.id || '').trim() || generateId('tnt');
      const existingOwner = db.prepare('SELECT user_id FROM tenants WHERE id = ?').get(rawId);
      const finalId = existingOwner && existingOwner.user_id !== userId ? generateId('tnt') : rawId;
      tenantIdMap[rawId] = finalId;

      insertTenant.run(
        finalId,
        userId,
        String(t.name || '').trim(),
        String(t.roomNumber || '').trim(),
        String(t.mobileNumber || '').trim(),
        Number(t.monthlyRent),
        String(t.joiningDate || '').trim(),
        t.createdAt || now,
        t.updatedAt || now
      );
    });

    const insertReceipt = db.prepare(
      `INSERT INTO receipts (
         id, user_id, receipt_number, sequence_number, tenant_id, is_one_time_tenant,
         tenant_snapshot_json, pg_snapshot_json, actual_rent, amount, balance_amount, design,
         amount_in_words, payment_date, rent_month, billing_period_label, payment_method,
         transaction_id, remarks, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    let maxSeq = 0;
    receipts.forEach((r) => {
      const seq = Math.max(1, parseInt(r.sequenceNumber, 10) || 1);
      if (seq > maxSeq) maxSeq = seq;

      const rawId = String(r.id || '').trim() || generateId('rcp');
      const existingOwner = db.prepare('SELECT user_id FROM receipts WHERE id = ?').get(rawId);
      const finalReceiptId = existingOwner && existingOwner.user_id !== userId ? generateId('rcp') : rawId;

      const mappedTenantId = r.tenantId ? (tenantIdMap[r.tenantId] || null) : null;
      const amount = Number(r.amount);
      const tSnap = r.tenantSnapshot || {};
      const actualRent = Number(r.actualRent) > 0 ? Number(r.actualRent) : (Number(tSnap.monthlyRent) || amount);
      const balanceAmount = r.balanceAmount !== undefined && Number.isFinite(Number(r.balanceAmount))
        ? Math.max(0, Number(r.balanceAmount))
        : Math.max(0, Number((actualRent - amount).toFixed(2)));

      insertReceipt.run(
        finalReceiptId,
        userId,
        String(r.receiptNumber || '').trim(),
        seq,
        mappedTenantId,
        r.isOneTimeTenant ? 1 : 0,
        JSON.stringify(tSnap),
        JSON.stringify(r.pgSnapshot || {}),
        actualRent,
        amount,
        balanceAmount,
        sanitizeDesign(r.design),
        String(r.amountInWords || '').trim(),
        String(r.paymentDate || '').trim(),
        String(r.rentMonth || '').trim(),
        String(r.billingPeriodLabel || '').trim(),
        String(r.paymentMethod || 'Other').trim(),
        String(r.transactionId || '').trim(),
        String(r.remarks || '').trim(),
        r.createdAt || now
      );
    });

    const safePrefix = sanitizePrefix(importedSettings.receiptPrefix || 'REC');
    const importedNextSeq = parseInt(importedSettings.nextSequenceNumber, 10) || 1;
    const safeNextSeq = Math.max(importedNextSeq, maxSeq + 1, 1);
    const safeDesign = sanitizeDesign(importedSettings.receiptDesign || 'classic');

    db.prepare(
      `INSERT INTO user_settings (user_id, receipt_prefix, next_sequence_number, receipt_design)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         receipt_prefix = excluded.receipt_prefix,
         next_sequence_number = excluded.next_sequence_number,
         receipt_design = excluded.receipt_design`
    ).run(userId, safePrefix, safeNextSeq, safeDesign);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// ============================================================================
// HTTP Routing
// ============================================================================

async function handleApi(req, res, pathname) {
  // Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true });
    return;
  }

  // Auth: current user
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const user = getAuthenticatedUser(req);
    sendJson(res, 200, {
      user: user ? { id: user.id, username: user.username, displayName: user.displayName } : null
    });
    return;
  }

  // Auth: register
  if (req.method === 'POST' && pathname === '/api/auth/register') {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const displayName = String(body.displayName || username).trim();
    const password = String(body.password || '');
    const securityQuestion = String(body.securityQuestion || '').trim();
    const securityAnswer = normalizeAnswer(body.securityAnswer || '');

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
      sendJson(res, 400, {
        error: 'Username must be 3-32 characters (letters, numbers, _, ., or -).'
      });
      return;
    }

    if (password.length < 6) {
      sendJson(res, 400, { error: 'Password must be at least 6 characters long.' });
      return;
    }

    if (!securityQuestion || !securityAnswer) {
      sendJson(res, 400, {
        error: 'Please select a security question and provide an answer for password recovery.'
      });
      return;
    }

    const usernameLower = username.toLowerCase();
    const existing = db
      .prepare('SELECT id FROM users WHERE username_lower = ?')
      .get(usernameLower);
    if (existing) {
      sendJson(res, 409, { error: 'That username is already registered. Please log in.' });
      return;
    }

    const user = {
      id: generateId('usr'),
      username,
      displayName: displayName || username
    };
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);
    const securityAnswerHash = hashPassword(securityAnswer);

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO users (id, username, username_lower, display_name, password_hash, security_question, security_answer_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        user.id,
        user.username,
        usernameLower,
        user.displayName,
        passwordHash,
        securityQuestion,
        securityAnswerHash,
        now
      );

      db.prepare(
        'INSERT INTO user_settings (user_id, receipt_prefix, next_sequence_number, receipt_design) VALUES (?, ?, ?, ?)'
      ).run(user.id, 'REC', 1, 'classic');

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const cookie = createSessionForUser(req, res, user);
    sendJson(res, 201, { user }, { 'Set-Cookie': cookie });
    return;
  }

  // Auth: forgot password lookup
  if (req.method === 'POST' && pathname === '/api/auth/forgot/lookup') {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    if (!username) {
      sendJson(res, 400, { error: 'Please enter your username.' });
      return;
    }

    const row = db
      .prepare('SELECT id, username, security_question, security_answer_hash FROM users WHERE username_lower = ?')
      .get(username.toLowerCase());

    if (!row) {
      sendJson(res, 404, { error: 'No account found with that username.' });
      return;
    }

    if (row.security_question && row.security_answer_hash) {
      sendJson(res, 200, {
        username: row.username,
        method: 'security_question',
        question: row.security_question
      });
      return;
    }

    const profile = db
      .prepare('SELECT contact_number FROM pg_profiles WHERE user_id = ?')
      .get(row.id);

    if (profile && normalizePhoneDigits(profile.contact_number)) {
      sendJson(res, 200, {
        username: row.username,
        method: 'pg_contact',
        question: 'Enter the Contact Number saved in your PG Profile to verify your account'
      });
      return;
    }

    sendJson(res, 400, {
      error: 'This older account does not have a security question or PG Profile contact set for recovery.'
    });
    return;
  }

  // Auth: forgot password reset
  if (req.method === 'POST' && pathname === '/api/auth/forgot/reset') {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const answer = String(body.answer || '');
    const newPassword = String(body.newPassword || '');

    if (!username || !answer || !newPassword) {
      sendJson(res, 400, { error: 'Username, verification answer, and new password are required.' });
      return;
    }

    if (newPassword.length < 6) {
      sendJson(res, 400, { error: 'New password must be at least 6 characters long.' });
      return;
    }

    const row = db
      .prepare('SELECT id, security_question, security_answer_hash FROM users WHERE username_lower = ?')
      .get(username.toLowerCase());

    if (!row) {
      sendJson(res, 404, { error: 'Account not found.' });
      return;
    }

    let verified = false;
    if (row.security_question && row.security_answer_hash) {
      verified = verifyPassword(normalizeAnswer(answer), row.security_answer_hash);
    } else {
      const profile = db
        .prepare('SELECT contact_number FROM pg_profiles WHERE user_id = ?')
        .get(row.id);
      if (profile) {
        const expectedDigits = normalizePhoneDigits(profile.contact_number);
        const givenDigits = normalizePhoneDigits(answer);
        verified = Boolean(expectedDigits && givenDigits && expectedDigits === givenDigits);
      }
    }

    if (!verified) {
      sendJson(res, 401, { error: 'Verification answer did not match our records.' });
      return;
    }

    const newHash = hashPassword(newPassword);
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, row.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    sendJson(res, 200, { ok: true });
    return;
  }

  // Auth: login
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');

    if (!username || !password) {
      sendJson(res, 400, { error: 'Username and password are required.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE username_lower = ?')
      .get(username.toLowerCase());

    if (!row || !verifyPassword(password, row.password_hash)) {
      sendJson(res, 401, { error: 'Invalid username or password.' });
      return;
    }

    const user = {
      id: row.id,
      username: row.username,
      displayName: row.display_name
    };
    const cookie = createSessionForUser(req, res, user);
    sendJson(res, 200, { user }, { 'Set-Cookie': cookie });
    return;
  }

  // Auth: logout
  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    const clearCookie = buildSessionCookie(req, '', 0);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
    return;
  }

  // Require authentication for all remaining /api/* routes
  const user = getAuthenticatedUser(req);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required. Please log in.' });
    return;
  }

  // Bootstrap all user data
  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    sendJson(res, 200, getUserBootstrap(user.id));
    return;
  }

  // Save PG Profile + Receipt Prefix
  if (req.method === 'PUT' && pathname === '/api/profile') {
    const body = await readJsonBody(req);
    const pgName = String(body.pgName || '').trim();
    const ownerName = String(body.ownerName || '').trim();
    const address = String(body.address || '').trim();
    const contactNumber = String(body.contactNumber || '').trim();
    const email = String(body.email || '').trim();
    const gstin = String(body.gstin || '').trim().toUpperCase();
    const logoDataUrl = String(body.logoDataUrl || '');
    const receiptPrefix = sanitizePrefix(body.receiptPrefix || 'REC');

    if (!pgName || !ownerName || !address || !contactNumber) {
      sendJson(res, 400, {
        error: 'PG Name, Owner Name, Address, and Contact Number are required.'
      });
      return;
    }

    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `INSERT INTO pg_profiles (user_id, pg_name, owner_name, address, contact_number, email, gstin, logo_data_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           pg_name = excluded.pg_name,
           owner_name = excluded.owner_name,
           address = excluded.address,
           contact_number = excluded.contact_number,
           email = excluded.email,
           gstin = excluded.gstin,
           logo_data_url = excluded.logo_data_url,
           updated_at = excluded.updated_at`
      ).run(user.id, pgName, ownerName, address, contactNumber, email, gstin, logoDataUrl, now);

      getUserSettings(user.id);
      db.prepare('UPDATE user_settings SET receipt_prefix = ? WHERE user_id = ?').run(
        receiptPrefix,
        user.id
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    sendJson(res, 200, {
      profile: mapProfileRow(db.prepare('SELECT * FROM pg_profiles WHERE user_id = ?').get(user.id)),
      settings: getUserSettings(user.id)
    });
    return;
  }

  // Create Tenant
  if (req.method === 'POST' && pathname === '/api/tenants') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const roomNumber = String(body.roomNumber || '').trim();
    const mobileNumber = String(body.mobileNumber || '').trim();
    const monthlyRent = Number(body.monthlyRent);
    const joiningDate = String(body.joiningDate || '').trim();

    if (!name || !roomNumber || !mobileNumber) {
      sendJson(res, 400, { error: 'Tenant Name, Room Number, and Mobile Number are required.' });
      return;
    }
    if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) {
      sendJson(res, 400, { error: 'Monthly rent must be greater than zero.' });
      return;
    }

    const id = generateId('tnt');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO tenants (id, user_id, name, room_number, mobile_number, monthly_rent, joining_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, user.id, name, roomNumber, mobileNumber, monthlyRent, joiningDate, now, now);

    const row = db.prepare('SELECT * FROM tenants WHERE id = ? AND user_id = ?').get(id, user.id);
    sendJson(res, 201, { tenant: mapTenantRow(row) });
    return;
  }

  // Update / Delete Tenant
  const tenantMatch = /^\/api\/tenants\/([^/]+)$/.exec(pathname);
  if (tenantMatch) {
    const tenantId = decodeURIComponent(tenantMatch[1]);
    const existing = db
      .prepare('SELECT * FROM tenants WHERE id = ? AND user_id = ?')
      .get(tenantId, user.id);

    if (!existing) {
      sendJson(res, 404, { error: 'Tenant not found.' });
      return;
    }

    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const roomNumber = String(body.roomNumber || '').trim();
      const mobileNumber = String(body.mobileNumber || '').trim();
      const monthlyRent = Number(body.monthlyRent);
      const joiningDate = String(body.joiningDate || '').trim();

      if (!name || !roomNumber || !mobileNumber) {
        sendJson(res, 400, { error: 'Tenant Name, Room Number, and Mobile Number are required.' });
        return;
      }
      if (!Number.isFinite(monthlyRent) || monthlyRent <= 0) {
        sendJson(res, 400, { error: 'Monthly rent must be greater than zero.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE tenants
         SET name = ?, room_number = ?, mobile_number = ?, monthly_rent = ?, joining_date = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(name, roomNumber, mobileNumber, monthlyRent, joiningDate, now, tenantId, user.id);

      const updated = db
        .prepare('SELECT * FROM tenants WHERE id = ? AND user_id = ?')
        .get(tenantId, user.id);
      sendJson(res, 200, { tenant: mapTenantRow(updated) });
      return;
    }

    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM tenants WHERE id = ? AND user_id = ?').run(tenantId, user.id);
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  // Save preferred receipt design
  if (req.method === 'PUT' && pathname === '/api/settings/design') {
    const body = await readJsonBody(req);
    const receiptDesign = sanitizeDesign(body.receiptDesign);
    getUserSettings(user.id);
    db.prepare('UPDATE user_settings SET receipt_design = ? WHERE user_id = ?').run(
      receiptDesign,
      user.id
    );
    sendJson(res, 200, { settings: getUserSettings(user.id) });
    return;
  }

  // Create Receipt (Atomic Sequential Numbering)
  if (req.method === 'POST' && pathname === '/api/receipts') {
    const body = await readJsonBody(req);
    const amount = Number(body.amount);
    const actualRentInput = Number(body.actualRent);
    const actualRent = Number.isFinite(actualRentInput) && actualRentInput > 0 ? actualRentInput : amount;
    const balanceAmount = Math.max(0, Number((actualRent - amount).toFixed(2)));
    const design = sanitizeDesign(body.design);
    const tenantSnapshot = body.tenantSnapshot || {};
    const pgSnapshot = body.pgSnapshot || {};
    const paymentDate = String(body.paymentDate || '').trim();
    const rentMonth = String(body.rentMonth || '').trim();
    const paymentMethod = String(body.paymentMethod || '').trim();

    if (!String(tenantSnapshot.name || '').trim() || !String(tenantSnapshot.roomNumber || '').trim()) {
      sendJson(res, 400, { error: 'Tenant Name and Room Number are required.' });
      return;
    }
    if (!Number.isFinite(actualRent) || actualRent <= 0) {
      sendJson(res, 400, { error: 'Actual rent must be greater than zero.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      sendJson(res, 400, { error: 'Current paying amount must be greater than zero.' });
      return;
    }
    if (!paymentDate || !rentMonth || !paymentMethod) {
      sendJson(res, 400, { error: 'Payment date, rent month, and payment method are required.' });
      return;
    }

    const id = generateId('rcp');
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE;');
    try {
      const settings = getUserSettings(user.id);
      const seqInfo = findNextAvailableReceipt(
        user.id,
        settings.receiptPrefix,
        settings.nextSequenceNumber
      );

      db.prepare(
        `INSERT INTO receipts (
           id, user_id, receipt_number, sequence_number, tenant_id, is_one_time_tenant,
           tenant_snapshot_json, pg_snapshot_json, actual_rent, amount, balance_amount, design,
           amount_in_words, payment_date, rent_month, billing_period_label, payment_method,
           transaction_id, remarks, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        user.id,
        seqInfo.receiptNumber,
        seqInfo.sequenceNumber,
        body.tenantId || null,
        body.isOneTimeTenant ? 1 : 0,
        JSON.stringify({
          name: String(tenantSnapshot.name || '').trim(),
          roomNumber: String(tenantSnapshot.roomNumber || '').trim(),
          mobileNumber: String(tenantSnapshot.mobileNumber || '').trim(),
          monthlyRent: Number(tenantSnapshot.monthlyRent || actualRent),
          joiningDate: String(tenantSnapshot.joiningDate || '').trim()
        }),
        JSON.stringify({
          pgName: String(pgSnapshot.pgName || '').trim(),
          ownerName: String(pgSnapshot.ownerName || '').trim(),
          address: String(pgSnapshot.address || '').trim(),
          contactNumber: String(pgSnapshot.contactNumber || '').trim(),
          email: String(pgSnapshot.email || '').trim(),
          gstin: String(pgSnapshot.gstin || '').trim(),
          logoDataUrl: String(pgSnapshot.logoDataUrl || '')
        }),
        actualRent,
        amount,
        balanceAmount,
        design,
        String(body.amountInWords || '').trim(),
        paymentDate,
        rentMonth,
        String(body.billingPeriodLabel || '').trim(),
        paymentMethod,
        String(body.transactionId || '').trim(),
        String(body.remarks || '').trim(),
        now
      );

      db.prepare('UPDATE user_settings SET next_sequence_number = ?, receipt_design = ? WHERE user_id = ?').run(
        seqInfo.sequenceNumber + 1,
        design,
        user.id
      );

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const saved = db
      .prepare('SELECT * FROM receipts WHERE id = ? AND user_id = ?')
      .get(id, user.id);
    sendJson(res, 201, { receipt: mapReceiptRow(saved) });
    return;
  }

  // Delete Receipt
  const receiptMatch = /^\/api\/receipts\/([^/]+)$/.exec(pathname);
  if (receiptMatch && req.method === 'DELETE') {
    const receiptId = decodeURIComponent(receiptMatch[1]);
    const info = db
      .prepare('DELETE FROM receipts WHERE id = ? AND user_id = ?')
      .run(receiptId, user.id);

    if (info.changes === 0) {
      sendJson(res, 404, { error: 'Receipt not found.' });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  // Export Backup
  if (req.method === 'GET' && pathname === '/api/backup/export') {
    const data = getUserBootstrap(user.id);
    sendJson(res, 200, {
      appName: 'PG Rent Receipt Generator',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      pgProfile: data.profile,
      tenants: data.tenants,
      receipts: data.receipts,
      settings: data.settings
    });
    return;
  }

  // Restore Backup (or Clear / Sample Data)
  if (req.method === 'POST' && pathname === '/api/backup/restore') {
    const body = await readJsonBody(req);
    restoreUserBundle(user.id, body);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'API endpoint not found.' });
}

function serveStaticFile(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch (_err) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(ROOT_DIR, normalized);

  // Block path traversal and never expose server.js, package.json, or data.db directly over HTTP
  const basename = path.basename(fullPath).toLowerCase();
  if (
    !fullPath.startsWith(ROOT_DIR) ||
    basename === 'server.js' ||
    basename === 'package.json' ||
    basename === 'data.db' ||
    basename.endsWith('.db')
  ) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
    } else {
      serveStaticFile(req, res, pathname);
    }
  } catch (err) {
    const status = err && err.statusCode ? err.statusCode : 500;
    sendJson(res, status, {
      error: err && err.message ? err.message : 'Internal server error'
    });
  }
});

server.listen(PORT, () => {
  console.log(`PG Rent Receipt Generator running at http://localhost:${PORT}`);
  console.log(`Using local SQLite file: ${DB_PATH}`);
});
