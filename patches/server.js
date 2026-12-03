'use strict';
const express = require('express');
const { Pool, types } = require('pg');
types.setTypeParser(1082, value => value); // PostgreSQL DATE stays YYYY-MM-DD
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('web-push');
const { spawnSync } = require('child_process');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = String(process.env.JWT_SECRET || '');
const BIOMETRIC_ENCRYPTION_KEY = String(process.env.BIOMETRIC_ENCRYPTION_KEY || '');
const DATABASE_URL = String(process.env.DATABASE_URL || '');
const DATABASE_SSL_CA = String(process.env.DATABASE_SSL_CA || '').replace(/\\n/g, '\n').trim();
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const STORAGE_BUCKET = String(process.env.STORAGE_BUCKET || 'cobano-private');
const EXPORT_DIR = process.env.EXPORT_DIR || '/tmp/cobano-exports';
const COOKIE_SECURE = String(process.env.COOKIE_SECURE || 'true') === 'true';
let webPushPublicKey = '';
let webPushReady = false;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const missing = [];
if (JWT_SECRET.length < 32) missing.push('JWT_SECRET (mínimo 32 caracteres)');
if (BIOMETRIC_ENCRYPTION_KEY.length < 32) missing.push('BIOMETRIC_ENCRYPTION_KEY (mínimo 32 caracteres)');
if (!DATABASE_URL) missing.push('DATABASE_URL (conexión PostgreSQL de Supabase)');
if (!DATABASE_SSL_CA.includes('-----BEGIN CERTIFICATE-----')) missing.push('DATABASE_SSL_CA (certificado raíz PEM descargado desde Supabase > Database > Settings > SSL Configuration)');
if (!SUPABASE_URL.startsWith('https://')) missing.push('SUPABASE_URL (https://tu-proyecto.supabase.co)');
if (!SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY (secreto; nunca publicarlo)');
if (missing.length) {
  console.error('Faltan variables obligatorias: ' + missing.join(', '));
  process.exit(1);
}

fs.mkdirSync(EXPORT_DIR, { recursive: true });
// Supabase entrega el certificado raíz para validar el servidor TLS.
// Quitamos los parámetros SSL de la URL para evitar que pg reemplace el objeto ssl.
function databaseUrlWithoutSslParams(raw) {
  const url = new URL(raw);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(key);
  return url.toString();
}
const pool = new Pool({
  connectionString: databaseUrlWithoutSslParams(DATABASE_URL),
  ssl: { ca: DATABASE_SSL_CA, rejectUnauthorized: true },
  max: 3,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 15000,
  statement_timeout: 20000
});
pool.on('error', err => console.error('Error inesperado en PostgreSQL:', err.message));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: 0,
  etag: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html') || filePath.endsWith('service-worker.js') || filePath.endsWith('manifest.json')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  }
}));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|png|webp)$/.test(file.mimetype) || file.mimetype === 'application/pdf';
    cb(ok ? null : new Error('Solo se permiten imágenes JPG, PNG, WEBP o archivos PDF.'), ok);
  }
});

const STATUSES = ['ASISTENCIA', 'FALTA', 'RETARDO', 'PERMISO', 'INCAPACIDAD', 'DESCANSO', 'VACACIONES'];
const ROLES = ['admin', 'personal_admin', 'responsable', 'consulta', 'checador'];
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isAdmin = u => u.role === 'admin';
const canViewAllExpenses = u => isAdmin(u) || u.can_view_all_expenses === true;
const canDownloadReceipts = u => isAdmin(u) || u.can_download_receipts === true || u.role === 'responsable';
const cleanUser = u => ({
  id: Number(u.id), name: u.name, email: u.email, role: u.role,
  can_view_all_expenses: !!u.can_view_all_expenses,
  can_download_receipts: !!u.can_download_receipts,
  can_approve_expenses: !!u.can_approve_expenses,
  can_register_expenses: !!u.can_register_expenses,
  checker_owner_id: u.checker_owner_id == null ? null : Number(u.checker_owner_id),

  active: !!u.active, deleted_at: u.deleted_at || null
});

function pushEncryptionKey() {
  return crypto.createHash('sha256').update(`${JWT_SECRET}:PERSONAL_COBANO_PUSH_V1`, 'utf8').digest();
}
function encryptPushPrivateKey(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', pushEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}
function decryptPushPrivateKey(value) {
  const [, ivText, tagText, encryptedText] = String(value || '').split('.');
  if (!ivText || !tagText || !encryptedText) throw new Error('La clave privada push guardada no tiene un formato válido.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', pushEncryptionKey(), Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64url')), decipher.final()]).toString('utf8');
}
async function initializeWebPush() {
  let result = await pool.query('SELECT public_key, private_key_encrypted, subject FROM push_settings WHERE id=1');
  if (!result.rows[0]) {
    const keys = webpush.generateVAPIDKeys();
    const subject = String(process.env.VAPID_SUBJECT || 'https://personal-cobano.onrender.com').trim();
    const parsed = new URL(subject);
    if (!['https:', 'mailto:'].includes(parsed.protocol)) throw new Error('VAPID_SUBJECT debe ser una URL HTTPS o un correo mailto válido.');
    await pool.query(`INSERT INTO push_settings(id,public_key,private_key_encrypted,subject)
      VALUES(1,$1,$2,$3) ON CONFLICT(id) DO NOTHING`,
      [keys.publicKey, encryptPushPrivateKey(keys.privateKey), subject]);
    result = await pool.query('SELECT public_key, private_key_encrypted, subject FROM push_settings WHERE id=1');
  }
  const config = result.rows[0];
  if (!config) throw new Error('No se pudo crear la configuración de notificaciones push.');
  webpush.setVapidDetails(config.subject, config.public_key, decryptPushPrivateKey(config.private_key_encrypted));
  webPushPublicKey = config.public_key;
  webPushReady = true;
}
async function sendPushToUser(userId) {
  if (!webPushReady) return;
  const result = await pool.query(`SELECT s.id,s.subscription
    FROM push_subscriptions s JOIN users u ON u.id=s.user_id
    WHERE s.user_id=$1 AND u.role IN ('admin','personal_admin') AND u.active=TRUE AND u.deleted_at IS NULL`, [Number(userId)]);
  const payload = JSON.stringify({
    title: 'PERSONAL CÓBANO',
    body: 'Tienes un nuevo aviso administrativo. Abre la aplicación para consultar los detalles.',
    url: '/?view=dashboard'
  });
  for (const item of result.rows) {
    try {
      await webpush.sendNotification(item.subscription, payload, { TTL: 3600, urgency: 'normal' });
    } catch (error) {
      const status = Number(error.statusCode || error.status || 0);
      if (status === 404 || status === 410) {
        await pool.query('DELETE FROM push_subscriptions WHERE id=$1', [item.id]).catch(() => {});
      } else {
        console.error('No se pudo enviar una notificación push:', status, error.message);
      }
    }
  }
}

function encryptDescriptor(descriptor) {
  const key = crypto.createHash('sha256').update(BIOMETRIC_ENCRYPTION_KEY, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(descriptor), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}
function decryptDescriptor(value) {
  if (!value || !String(value).startsWith('v1.')) throw new Error('La plantilla facial no está cifrada o no tiene un formato válido.');
  const [, ivText, tagText, cipherText] = String(value).split('.');
  const key = crypto.createHash('sha256').update(BIOMETRIC_ENCRYPTION_KEY, 'utf8').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(cipherText, 'base64url')), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
}
function sign(user) {
  return jwt.sign({ id: Number(user.id) }, JWT_SECRET, { expiresIn: '12h', issuer: 'personal-cobano' });
}
const auth = asyncRoute(async (req, res, next) => {
  const token = req.cookies.cobano_session;
  if (!token) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { issuer: 'personal-cobano' });
  } catch {
    return res.status(401).json({ error: 'La sesión expiró. Inicia sesión nuevamente.' });
  }
  const result = await pool.query('SELECT * FROM users WHERE id=$1 AND active=TRUE', [payload.id]);
  const user = result.rows[0];
  if (!user) return res.status(401).json({ error: 'La cuenta está desactivada.' });
  req.user = user;
  next();
});
const only = (...roles) => (req, res, next) => roles.includes(req.user.role)
  ? next() : res.status(403).json({ error: 'No tienes permiso para realizar esta acción.' });

async function audit(userId, action, entity, entityId, detail = '') {
  try {
    await pool.query(
      'INSERT INTO audit_log(user_id,action,entity,entity_id,detail) VALUES($1,$2,$3,$4,$5)',
      [userId, action, entity, entityId || null, detail]
    );
  } catch (err) { console.error('No fue posible guardar auditoría:', err.message); }
}

async function createNotification(userId, type, title, message, entity = null, entityId = null, dedupeKey = null) {
 const previous=dedupeKey?(await pool.query('SELECT resolved_at,resolved_by FROM notifications WHERE dedupe_key=$1',[dedupeKey])).rows[0]:null;
 await pool.query(
  'INSERT INTO notifications(user_id,type,title,message,entity,entity_id,dedupe_key) VALUES($1,$2,$3,$4,$5,$6,$7) '+
  'ON CONFLICT(dedupe_key) DO UPDATE SET title=EXCLUDED.title,message=EXCLUDED.message,entity=EXCLUDED.entity,entity_id=EXCLUDED.entity_id,'+
  'created_at=CASE WHEN notifications.resolved_at IS NOT NULL AND notifications.resolved_by IS NULL THEN NOW() ELSE notifications.created_at END,'+
  'read_at=CASE WHEN notifications.resolved_by IS NOT NULL THEN notifications.read_at WHEN notifications.resolved_at IS NOT NULL THEN NULL ELSE notifications.read_at END,'+
  'resolved_at=CASE WHEN notifications.resolved_by IS NOT NULL THEN notifications.resolved_at ELSE NULL END',
  [userId,type,title,message,entity,entityId,dedupeKey]
 );
 if(!previous||(!previous.resolved_at&&!previous.resolved_by))await sendPushToUser(Number(userId));
}
async function notifyAdmins(type, title, message, entity = null, entityId = null, dedupeBase = null) {
  const admins = (await pool.query("SELECT id FROM users WHERE role IN ('admin','personal_admin') AND active=TRUE AND deleted_at IS NULL")).rows;
  for (const admin of admins) {
    const suffix = dedupeBase ? `${dedupeBase}:admin:${admin.id}` : null;
    await createNotification(Number(admin.id), type, title, message, entity, entityId, suffix);
  }
}
async function syncNegativeBalanceNotifications(responsibleId = null) {
  const filter=responsibleId?' AND u.id=$1':'';
  const sql='SELECT u.id,u.name,(COALESCE(e.net,0)-COALESCE(t.sent,0))::numeric AS balance FROM users u '+
    'LEFT JOIN (SELECT responsible_user_id,SUM(CASE WHEN movement_type=\'INGRESO\' THEN amount WHEN movement_type=\'EGRESO\' AND checker_user_id IS NULL THEN -amount ELSE 0 END) AS net FROM expenses WHERE deleted_at IS NULL GROUP BY responsible_user_id) e ON e.responsible_user_id=u.id '+
    'LEFT JOIN (SELECT responsible_user_id,SUM(amount) AS sent FROM checker_fund_transfers GROUP BY responsible_user_id) t ON t.responsible_user_id=u.id '+
    'WHERE u.role=\'responsable\' AND u.active=TRUE'+filter+' ORDER BY u.name';
  const balances=(await pool.query(sql,responsibleId?[responsibleId]:[])).rows;
  for(const item of balances){
    const balance=Number(item.balance);
    if(balance < -0.009){
      const admins=(await pool.query("SELECT id FROM users WHERE role IN ('admin','personal_admin') AND active=TRUE AND deleted_at IS NULL")).rows;
      for(const admin of admins){
        const amount=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Math.abs(balance));
        await createNotification(Number(admin.id),'SALDO_NEGATIVO','Se necesita enviar fondos a un responsable',
          item.name+' tiene un saldo negativo de '+amount+'. Revisa sus movimientos y fondos entregados a checadores.',
          'users',Number(item.id),'saldo-negativo:'+item.id+':usuario:'+admin.id);
      }
    }else{
      await pool.query("UPDATE notifications SET resolved_at=NOW(),read_at=COALESCE(read_at,NOW()),resolved_by=NULL WHERE dedupe_key LIKE $1 AND (resolved_at IS NULL OR resolved_by IS NOT NULL)",['saldo-negativo:'+item.id+':usuario:%']);
    }
  }
  return balances.filter(x=>Number(x.balance)<-0.009).map(x=>({responsible_user_id:Number(x.id),responsible_name:x.name,balance:Number(x.balance)}));
}
function validISODate(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === text;
}

function supabaseHeaders(extra = {}) {
  return { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, ...extra };
}
async function ensureStorageBucket() {
  const response = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: 'POST',
    headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      id: STORAGE_BUCKET, name: STORAGE_BUCKET, public: false,
      file_size_limit: MAX_UPLOAD_BYTES,
      allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
    })
  });
  if (response.ok) return;
  const detail = await response.text().catch(() => '');
  if (response.status === 409 || (response.status === 400 && /already exists|duplicate/i.test(detail))) {
    const current = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${encodeURIComponent(STORAGE_BUCKET)}`, { headers: supabaseHeaders() });
    if (!current.ok) throw new Error(`No se pudo verificar el bucket privado (${current.status}).`);
    const bucket = await current.json();
    if (bucket.public === true) {
      const updated = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${encodeURIComponent(STORAGE_BUCKET)}`, {
        method: 'PUT',
        headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ public: false, file_size_limit: MAX_UPLOAD_BYTES, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] })
      });
      if (!updated.ok) throw new Error('El bucket existente era público y no se pudo convertir a privado.');
    }
    return;
  }
  throw new Error(`No se pudo crear/verificar el bucket privado de Supabase (${response.status}): ${detail.slice(0, 300)}`);
}
function storageObjectUrl(key) {
  const safe = String(key).split('/').map(encodeURIComponent).join('/');
  return `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(STORAGE_BUCKET)}/${safe}`;
}
async function uploadObject(file, prefix) {
  if (!file || !file.buffer) throw new Error('No se recibió el archivo.');
  const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  const key = `${prefix}-${Date.now()}-${crypto.randomBytes(12).toString('hex')}${ext}`;
  const response = await fetch(storageObjectUrl(key), {
    method: 'POST',
    headers: supabaseHeaders({
      'Content-Type': file.mimetype,
      'x-upsert': 'false',
      'cache-control': '3600'
    }),
    body: file.buffer
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`No se pudo guardar el archivo en almacenamiento privado (${response.status}): ${detail.slice(0, 250)}`);
  }
  return key;
}
async function deleteObject(key) {
  if (!key) return;
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(STORAGE_BUCKET)}`, {
    method: 'DELETE',
    headers: supabaseHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: [key] })
  });
  if (!response.ok && response.status !== 404) console.error('No se pudo eliminar el archivo remoto:', await response.text().catch(() => ''));
}
async function getObject(key) {
  const safe = String(key).split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${encodeURIComponent(STORAGE_BUCKET)}/${safe}`, {
    headers: supabaseHeaders()
  });
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`No se pudo recuperar el archivo privado (${response.status}).`);
  }
  return { buffer: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') || 'application/octet-stream' };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','personal_admin','responsable','consulta','checador')),
 can_view_all_expenses BOOLEAN NOT NULL DEFAULT FALSE,
 can_download_receipts BOOLEAN NOT NULL DEFAULT FALSE,
 can_approve_expenses BOOLEAN NOT NULL DEFAULT FALSE,
 can_register_expenses BOOLEAN NOT NULL DEFAULT FALSE,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 deleted_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS checker_owner_id INTEGER REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_register_expenses BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS user_project_assignments (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 responsible_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 project_name TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(user_id, project_name)
);
CREATE INDEX IF NOT EXISTS idx_user_project_assignments_owner ON user_project_assignments(responsible_user_id, project_name);
CREATE TABLE IF NOT EXISTS personnel (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 name TEXT NOT NULL,
 curp TEXT,
 phone TEXT,
 position TEXT,
 project TEXT,
 responsible_user_id INTEGER NOT NULL REFERENCES users(id),
 photo_path TEXT,
 face_descriptor TEXT,
 face_consent_at TIMESTAMPTZ,
 face_consent_by INTEGER REFERENCES users(id),
 active BOOLEAN NOT NULL DEFAULT TRUE,
 hired_on DATE,
 terminated_on DATE,
 termination_note TEXT,
 deleted_at TIMESTAMPTZ,
 deleted_by INTEGER,
 delete_reason TEXT,
 deleted_previous_active BOOLEAN,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS terminated_on DATE;
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS termination_note TEXT;
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS deleted_by INTEGER;
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS delete_reason TEXT;
ALTER TABLE personnel ADD COLUMN IF NOT EXISTS deleted_previous_active BOOLEAN;
-- Projects are created and assigned when a responsible account is created.
-- Existing project names are backfilled from historical personnel and checker assignments.
CREATE TABLE IF NOT EXISTS responsible_projects (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 responsible_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 project_name TEXT NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(responsible_user_id, project_name)
);
INSERT INTO responsible_projects(responsible_user_id,project_name)
 SELECT DISTINCT responsible_user_id,TRIM(project)
 FROM personnel
 WHERE COALESCE(TRIM(project),'')<>''
 ON CONFLICT(responsible_user_id,project_name) DO NOTHING;
INSERT INTO responsible_projects(responsible_user_id,project_name)
 SELECT DISTINCT responsible_user_id,TRIM(project_name)
 FROM user_project_assignments
 WHERE COALESCE(TRIM(project_name),'')<>''
 ON CONFLICT(responsible_user_id,project_name) DO NOTHING;
CREATE INDEX IF NOT EXISTS idx_responsible_projects_owner ON responsible_projects(responsible_user_id,active,project_name);
CREATE TABLE IF NOT EXISTS personnel_status_periods (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 personnel_id INTEGER NOT NULL REFERENCES personnel(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('DESCANSO','VACACIONES','INCAPACIDAD')),
 start_date DATE NOT NULL,
 end_date DATE NOT NULL,
 note TEXT,
 created_by INTEGER NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 CHECK(end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_personnel_status_periods_dates ON personnel_status_periods(personnel_id,start_date,end_date);
CREATE TABLE IF NOT EXISTS personnel_transfers (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 personnel_id INTEGER NOT NULL REFERENCES personnel(id),
 from_responsible_id INTEGER REFERENCES users(id),
 to_responsible_id INTEGER NOT NULL REFERENCES users(id),
 from_project TEXT,
 to_project TEXT NOT NULL,
 effective_date DATE NOT NULL,
 transferred_by INTEGER NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS notifications (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 type TEXT NOT NULL,
 title TEXT NOT NULL,
 message TEXT NOT NULL,
 entity TEXT,
 entity_id INTEGER,
 dedupe_key TEXT UNIQUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 read_at TIMESTAMPTZ,
 resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id,created_at DESC);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS resolved_by INTEGER REFERENCES users(id);

CREATE TABLE IF NOT EXISTS push_subscriptions (
 id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 endpoint TEXT NOT NULL UNIQUE,
 subscription JSONB NOT NULL,
 user_agent TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
CREATE TABLE IF NOT EXISTS push_settings (
 id SMALLINT PRIMARY KEY CHECK(id=1),
 public_key TEXT NOT NULL,
 private_key_encrypted TEXT NOT NULL,
 subject TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS attendance (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 personnel_id INTEGER NOT NULL REFERENCES personnel(id),
 attendance_date DATE NOT NULL,
 entry_time TIME,
 status TEXT NOT NULL CHECK(status IN ('ASISTENCIA','FALTA','RETARDO','PERMISO','INCAPACIDAD','DESCANSO','VACACIONES')),
 responsible_user_id INTEGER NOT NULL REFERENCES users(id),
 project TEXT,
 note TEXT,
 created_by INTEGER NOT NULL REFERENCES users(id),
 deleted_at TIMESTAMPTZ,
 deleted_by INTEGER,
 delete_reason TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(personnel_id, attendance_date)
);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS deleted_by INTEGER;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS delete_reason TEXT;
ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_personnel_id_attendance_date_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_active_personnel_day ON attendance(personnel_id, attendance_date) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_deleted_at ON attendance(deleted_at);
CREATE TABLE IF NOT EXISTS expenses (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 responsible_user_id INTEGER NOT NULL REFERENCES users(id),
 project TEXT,
 expense_date DATE NOT NULL,
 category TEXT NOT NULL,
 description TEXT NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount > 0),
 payment_method TEXT,
 notes TEXT,
 receipt_path TEXT,
 movement_type TEXT NOT NULL DEFAULT 'EGRESO',
 approval_status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(approval_status IN ('PENDIENTE','APROBADO','RECHAZADO')),
 deleted_at TIMESTAMPTZ,
 deleted_by INTEGER,
 delete_reason TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Upgrade existing installations without deleting their historic expense rows.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS movement_type TEXT NOT NULL DEFAULT 'EGRESO';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_by INTEGER;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS delete_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_personnel_deleted_at ON personnel(deleted_at);
CREATE INDEX IF NOT EXISTS idx_expenses_deleted_at ON expenses(deleted_at);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='expenses_movement_type_check') THEN
    ALTER TABLE expenses ADD CONSTRAINT expenses_movement_type_check CHECK (movement_type IN ('INGRESO','EGRESO'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_expenses_movement_type ON expenses(movement_type);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS checker_user_id INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_expenses_checker_user ON expenses(checker_user_id,expense_date DESC) WHERE checker_user_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS checker_fund_transfers (
 id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 responsible_user_id INTEGER NOT NULL REFERENCES users(id),
 checker_user_id INTEGER NOT NULL REFERENCES users(id),
 project TEXT NOT NULL,
 transfer_date DATE NOT NULL,
 amount NUMERIC(12,2) NOT NULL CHECK(amount>0),
 description TEXT NOT NULL DEFAULT '',
 created_by_user_id INTEGER NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_checker_fund_transfers_owner ON checker_fund_transfers(responsible_user_id,transfer_date DESC);
CREATE INDEX IF NOT EXISTS idx_checker_fund_transfers_checker ON checker_fund_transfers(checker_user_id,transfer_date DESC);

CREATE TABLE IF NOT EXISTS audit_log (
 id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 user_id INTEGER NOT NULL REFERENCES users(id),
 action TEXT NOT NULL,
 entity TEXT,
 entity_id INTEGER,
 detail TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(attendance_date);
CREATE INDEX IF NOT EXISTS idx_personnel_responsible ON personnel(responsible_user_id);
CREATE INDEX IF NOT EXISTS idx_expenses_responsible ON expenses(responsible_user_id);
-- The browser must never query these tables directly. The Node API performs
-- authorization and accesses PostgreSQL with a server-only connection string.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_project_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE responsible_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE personnel ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE checker_fund_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_settings ENABLE ROW LEVEL SECURITY;
`;

const TRASH_RETENTION_DAYS = 7;
let trashPurgeRunning = false;
async function purgeExpiredTrash() {
  if (trashPurgeRunning) return { personnel:0, attendance:0, expenses:0 };
  trashPurgeRunning = true;
  const totals = { personnel:0, attendance:0, expenses:0 };
  try {
    const expiredExpenses = (await pool.query(`SELECT id FROM expenses
      WHERE deleted_at IS NOT NULL AND deleted_at <= NOW() - INTERVAL '7 days'`)).rows;
    if (expiredExpenses.length) {
      const ids=expiredExpenses.map(x=>Number(x.id));
      const removed=await pool.query("DELETE FROM expenses WHERE id=ANY($1::int[]) AND deleted_at IS NOT NULL AND deleted_at <= NOW() - INTERVAL '7 days' RETURNING receipt_path", [ids]);
      totals.expenses=removed.rowCount;
      for (const row of removed.rows) if (row.receipt_path) await deleteObject(row.receipt_path);
    }

    const expiredAttendance = (await pool.query(`DELETE FROM attendance
      WHERE deleted_at IS NOT NULL AND deleted_at <= NOW() - INTERVAL '7 days' RETURNING id`)).rowCount;
    totals.attendance=expiredAttendance;

    const expiredPeople = (await pool.query(`SELECT id FROM personnel
      WHERE deleted_at IS NOT NULL AND deleted_at <= NOW() - INTERVAL '7 days'`)).rows;
    for (const person of expiredPeople) {
      const client=await pool.connect();
      let removedPhoto=null;
      try {
        await client.query('BEGIN');
        // Remove dependent history only when the parent worker expires permanently.
        await client.query('DELETE FROM attendance WHERE personnel_id=$1',[person.id]);
        await client.query('DELETE FROM personnel_status_periods WHERE personnel_id=$1',[person.id]);
        await client.query('DELETE FROM personnel_transfers WHERE personnel_id=$1',[person.id]);
        const gone=await client.query(`DELETE FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL
          AND deleted_at <= NOW() - INTERVAL '7 days' RETURNING id,photo_path`,[person.id]);
        removedPhoto=gone.rows[0]?.photo_path||null;
        await client.query('COMMIT');
        totals.personnel += gone.rowCount;
      } catch (err) { await client.query('ROLLBACK').catch(()=>{}); throw err; }
      finally { client.release(); }
      if (removedPhoto) await deleteObject(removedPhoto);
    }
    const count=totals.personnel+totals.attendance+totals.expenses;
    if(count) {
      console.log(`Papelera: eliminación automática tras 7 días — personal=${totals.personnel}, asistencias=${totals.attendance}, movimientos=${totals.expenses}.`);
      try { await notifyAdmins('PAPELERA_VACIADA','Elementos eliminados definitivamente',`La limpieza automática eliminó ${count} elemento(s) que superaron 7 días en Eliminados.`,'trash',null,`trash-purge:${mexicoTodayISO()}`); } catch(e) { console.error('No se pudo notificar la limpieza de papelera:',e.message); }
    }
    return totals;
  } finally { trashPurgeRunning=false; }
}

// Health endpoint is public and does not expose service secrets.
app.get('/health', (req, res) => res.json({ ok: true, service: 'PERSONAL CÓBANO' }));

// Login throttling: a simple per-instance safety limit for the free single-instance deployment.
const loginAttempts = new Map();
function loginRateLimit(req, res, next) {
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(key) || { count: 0, reset: now + 10 * 60 * 1000 };
  if (entry.reset < now) { entry.count = 0; entry.reset = now + 10 * 60 * 1000; }
  entry.count += 1;
  loginAttempts.set(key, entry);
  if (loginAttempts.size > 2000) {
    for (const [k, v] of loginAttempts) if (v.reset < now) loginAttempts.delete(k);
  }
  if (entry.count > 20) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.' });
  next();
}

app.post('/api/auth/login', loginRateLimit, asyncRoute(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const result = await pool.query('SELECT * FROM users WHERE email=$1 AND active=TRUE', [email]);
  const user = result.rows[0];
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  const token = sign(user);
  res.cookie('cobano_session', token, { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, maxAge: 12 * 60 * 60 * 1000, path: '/' });
  await audit(user.id, 'INICIO_SESION', 'users', user.id);
  res.json({ user: cleanUser(user) });
}));
app.post('/api/auth/logout', auth, asyncRoute(async (req, res) => {
  await audit(req.user.id, 'CIERRE_SESION', 'users', req.user.id);
  res.clearCookie('cobano_session', { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, path: '/' });
  res.json({ ok: true });
}));
app.get('/api/auth/me', auth, (req, res) => res.json({ user: cleanUser(req.user) }));

// Project options are defined at account creation and scoped to each responsible.
app.get('/api/projects', auth, asyncRoute(async (req,res)=>{
  let rows=[];
  if(req.user.role==='responsable'){
    rows=(await pool.query(`SELECT project_name AS project,$1::integer AS owner_id
      FROM responsible_projects WHERE responsible_user_id=$1 AND active=TRUE ORDER BY project_name`,[req.user.id])).rows;
  } else if(req.user.role==='checador'){
    rows=(await pool.query(`SELECT a.project_name AS project,a.responsible_user_id AS owner_id
      FROM user_project_assignments a
      JOIN responsible_projects rp ON rp.responsible_user_id=a.responsible_user_id AND rp.project_name=a.project_name AND rp.active=TRUE
      WHERE a.user_id=$1 ORDER BY a.project_name`,[req.user.id])).rows;
  } else if(['admin','personal_admin'].includes(req.user.role)){
    const ownerId=Number(req.query.responsible_id||0);
    if(ownerId){
      const owner=(await pool.query("SELECT id FROM users WHERE id=$1 AND role='responsable' AND active=TRUE",[ownerId])).rows[0];
      if(!owner)return res.status(404).json({error:'Responsable no encontrado o inactivo.'});
      rows=(await pool.query(`SELECT project_name AS project,$1::integer AS owner_id
        FROM responsible_projects WHERE responsible_user_id=$1 AND active=TRUE ORDER BY project_name`,[ownerId])).rows;
    }else{
      rows=(await pool.query(`SELECT rp.project_name AS project,rp.responsible_user_id AS owner_id,u.name AS responsible_name
        FROM responsible_projects rp JOIN users u ON u.id=rp.responsible_user_id
        WHERE rp.active=TRUE AND u.active=TRUE ORDER BY rp.project_name,u.name`)).rows;
    }
  }else return res.status(403).json({error:'No tienes permiso para consultar proyectos.'});
  res.json({projects:rows.map(x=>({project:x.project,owner_id:Number(x.owner_id),responsible_name:x.responsible_name||null}))});
}));

app.post('/api/projects', auth, only('admin','responsable'), asyncRoute(async(req,res)=>{
  const project=String(req.body.project_name||'').trim();
  const ownerId=req.user.role==='responsable'?Number(req.user.id):Number(req.body.responsible_user_id||0);
  if(!project||project.length>120)return res.status(400).json({error:'Escribe un nombre de proyecto de 1 a 120 caracteres.'});
  if(!ownerId)return res.status(400).json({error:'Selecciona un responsable.'});
  const owner=(await pool.query("SELECT id FROM users WHERE id=$1 AND role='responsable' AND active=TRUE",[ownerId])).rows[0];
  if(!owner)return res.status(400).json({error:'El responsable no existe o está inactivo.'});
  if(req.user.role==='responsable'&&ownerId!==Number(req.user.id))return res.status(403).json({error:'Solo puedes registrar proyectos para tu propia cuenta.'});
  try{
    const row=(await pool.query(`INSERT INTO responsible_projects(responsible_user_id,project_name) VALUES($1,$2)
      ON CONFLICT(responsible_user_id,project_name) DO UPDATE SET active=TRUE RETURNING id,project_name`,[ownerId,project])).rows[0];
    await audit(req.user.id,'CREAR','responsible_projects',row.id,`responsable=${ownerId}; proyecto=${project}`);
    res.status(201).json({id:Number(row.id),project:row.project_name,responsible_user_id:ownerId});
  }catch(e){throw e;}
}));

// User administration: only the administrator can create, edit, suspend or delete accounts.
app.get('/api/users', auth, only('admin'), asyncRoute(async (req, res) => {
  let result;
  if(req.user.role==='admin'){
    result=await pool.query(`SELECT u.id,u.name,u.email,u.role,u.can_view_all_expenses,u.can_download_receipts,
      u.can_approve_expenses,u.can_register_expenses,u.active,u.deleted_at,u.created_at,u.checker_owner_id,
      owner.name AS checker_owner_name,
      COALESCE((SELECT json_agg(a.project_name ORDER BY a.project_name) FROM user_project_assignments a WHERE a.user_id=u.id),'[]'::json) AS checker_projects,
      COALESCE((SELECT json_agg(rp.project_name ORDER BY rp.project_name) FROM responsible_projects rp WHERE rp.responsible_user_id=u.id AND rp.active=TRUE),'[]'::json) AS responsible_projects
      FROM users u LEFT JOIN users owner ON owner.id=u.checker_owner_id ORDER BY u.name`);
  }
  res.json(result.rows.map(x=>({...cleanUser(x),checker_owner_name:x.checker_owner_name||null,
    checker_projects:Array.isArray(x.checker_projects)?x.checker_projects:[],
    responsible_projects:Array.isArray(x.responsible_projects)?x.responsible_projects:[]})));
}));

app.post('/api/users', auth, only('admin'), asyncRoute(async (req, res) => {
  const b=req.body||{};
  const name=String(b.name||'').trim(),email=String(b.email||'').trim().toLowerCase(),password=String(b.password||''),role=String(b.role||'');
  if(!name||!email||password.length<8||!ROLES.includes(role))return res.status(400).json({error:'Completa nombre, correo, contraseña (mínimo 8 caracteres) y rol válido.'});
  if(req.user.role!=='admin')return res.status(403).json({error:'Solo el administrador puede crear cuentas de usuario, incluso las de checador.'});

  let ownerId=null,projectNames=[];
  if(role==='responsable'){
    projectNames=[...new Set((Array.isArray(b.project_names)?b.project_names:[]).map(x=>String(x||'').trim()).filter(Boolean))];
    if(!projectNames.length)return res.status(400).json({error:'Agrega al menos un proyecto para este responsable antes de crear su cuenta.'});
    if(projectNames.some(x=>x.length>120))return res.status(400).json({error:'Cada proyecto debe tener máximo 120 caracteres.'});
  }else if(role==='checador'){
    ownerId=req.user.role==='responsable'?Number(req.user.id):Number(b.checker_owner_id||0);
    if(!ownerId)return res.status(400).json({error:'Selecciona el responsable al que pertenecerá este checador.'});
    const owner=(await pool.query("SELECT id FROM users WHERE id=$1 AND role='responsable' AND active=TRUE",[ownerId])).rows[0];
    if(!owner)return res.status(400).json({error:'El responsable seleccionado no está activo.'});
    if(req.user.role==='responsable'&&ownerId!==Number(req.user.id))return res.status(403).json({error:'Solo puedes asignar checadores a tus propios proyectos.'});
    projectNames=[...new Set((Array.isArray(b.project_names)?b.project_names:[]).map(x=>String(x||'').trim()).filter(Boolean))];
    if(!projectNames.length)return res.status(400).json({error:'Selecciona al menos un proyecto para el checador.'});
    const available=(await pool.query(`SELECT project_name FROM responsible_projects WHERE responsible_user_id=$1 AND active=TRUE`,[ownerId])).rows.map(x=>x.project_name);
    const invalid=projectNames.filter(x=>!available.includes(x));
    if(invalid.length)return res.status(400).json({error:`Proyecto no asignado al responsable: ${invalid.join(', ')}.`});
  }

  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const created=(await client.query(`INSERT INTO users(name,email,password_hash,role,can_view_all_expenses,can_download_receipts,can_approve_expenses,checker_owner_id,can_register_expenses)
      VALUES($1,$2,$3,$4,$5,$6,FALSE,$7,$8) RETURNING *`,[
      name,email,bcrypt.hashSync(password,12),role,
      role==='admin'||(req.user.role==='admin'&&!!b.can_view_all_expenses),
      role==='admin'||(req.user.role==='admin'&&!!b.can_download_receipts),ownerId,
      role==='checador' && req.user.role==='admin' && !!b.can_register_expenses
    ])).rows[0];
    if(role==='responsable'){
      for(const projectName of projectNames){
        await client.query('INSERT INTO responsible_projects(responsible_user_id,project_name) VALUES($1,$2)',[created.id,projectName]);
      }
    }
    if(role==='checador'){
      for(const projectName of projectNames){
        await client.query('INSERT INTO user_project_assignments(user_id,responsible_user_id,project_name) VALUES($1,$2,$3)',[created.id,ownerId,projectName]);
      }
    }
    await client.query('COMMIT');
    await audit(req.user.id,'CREAR','users',created.id,role+(projectNames.length?`; proyectos=${projectNames.join('|')}`:''));
    if(role==='responsable'){
      const admins=(await pool.query("SELECT id FROM users WHERE role IN ('admin','personal_admin') AND active=TRUE AND deleted_at IS NULL")).rows;
      for(const admin of admins) await createNotification(Number(admin.id),'PROYECTOS_RESPONSABLE',`Nuevo responsable: ${name}`,`Se creó la cuenta de ${name} con proyectos: ${projectNames.join(', ')}.`,'users',Number(created.id),`responsible-projects:${created.id}`);
    }
    res.status(201).json({...cleanUser(created),checker_projects:role==='checador'?projectNames:[],responsible_projects:role==='responsable'?projectNames:[],checker_owner_id:ownerId});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.code==='23505')return res.status(409).json({error:'Ese correo ya está registrado.'});throw e;}
  finally{client.release();}
}));

app.patch('/api/users/:id', auth, only('admin'), asyncRoute(async (req, res) => {
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Identificador de usuario inválido.'});
  const old=(await pool.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
  if(!old)return res.status(404).json({error:'Usuario no encontrado.'});
  if(old.deleted_at)return res.status(410).json({error:'Esta cuenta ya fue eliminada. No se puede editar.'});
  if(req.user.role!=='admin')return res.status(403).json({error:'Solo el administrador puede editar usuarios.'});
  if(id===Number(req.user.id)&&req.body.active===false)return res.status(400).json({error:'No puedes desactivar tu propia cuenta.'});
  const b=req.body||{};
  if(b.role && b.role!==old.role)return res.status(400).json({error:'El rol no se cambia desde edición porque puede tener historial asociado. Crea una cuenta nueva con el rol correcto.'});
  if(req.user.role==='responsable'&&(b.can_view_all_expenses!==undefined||b.can_download_receipts!==undefined||b.can_approve_expenses!==undefined))return res.status(403).json({error:'Un responsable no puede modificar permisos financieros de una cuenta.'});
  const name=String(b.name??old.name).trim();
  const email=String(b.email??old.email).trim().toLowerCase();
  if(!name||name.length>160)return res.status(400).json({error:'El nombre debe contener entre 1 y 160 caracteres.'});
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:'Escribe un correo electrónico válido.'});
  if(b.password!==undefined && String(b.password).length>0 && String(b.password).length<8)return res.status(400).json({error:'La nueva contraseña debe tener al menos 8 caracteres.'});

  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    if(email!==old.email){
      const duplicate=(await client.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1) AND id<>$2',[email,id])).rows[0];
      if(duplicate)throw Object.assign(new Error('Ese correo ya está registrado por otra cuenta.'),{status:409});
    }

    let checkerOwnerId=old.checker_owner_id==null?null:Number(old.checker_owner_id);
    if(old.role==='checador'){
      if(req.user.role==='admin' && b.checker_owner_id!==undefined) checkerOwnerId=Number(b.checker_owner_id)||null;
      if(!checkerOwnerId)throw Object.assign(new Error('Selecciona un responsable propietario para el checador.'),{status:400});
      const owner=(await client.query("SELECT id FROM users WHERE id=$1 AND role='responsable' AND active=TRUE AND deleted_at IS NULL",[checkerOwnerId])).rows[0];
      if(!owner)throw Object.assign(new Error('El responsable seleccionado no está activo.'),{status:400});
      if(req.user.role==='responsable'&&checkerOwnerId!==Number(req.user.id))throw Object.assign(new Error('Solo puedes asignar tus propios proyectos a tus checadores.'),{status:403});
      if(Array.isArray(b.project_names)){
        const names=[...new Set(b.project_names.map(x=>String(x||'').trim()).filter(Boolean))];
        if(!names.length)throw Object.assign(new Error('Asigna al menos un proyecto al checador.'),{status:400});
        const available=(await client.query('SELECT project_name FROM responsible_projects WHERE responsible_user_id=$1 AND active=TRUE',[checkerOwnerId])).rows.map(x=>x.project_name);
        const invalid=names.filter(x=>!available.includes(x));
        if(invalid.length)throw Object.assign(new Error(`Estos proyectos no pertenecen al responsable seleccionado: ${invalid.join(', ')}.`),{status:400});
        await client.query('DELETE FROM user_project_assignments WHERE user_id=$1',[id]);
        for(const projectName of names)await client.query('INSERT INTO user_project_assignments(user_id,responsible_user_id,project_name) VALUES($1,$2,$3)',[id,checkerOwnerId,projectName]);
      }else if(checkerOwnerId!==Number(old.checker_owner_id)){
        throw Object.assign(new Error('Al cambiar el responsable del checador debes seleccionar también sus proyectos.'),{status:400});
      }
    }

    if(old.role==='responsable' && Array.isArray(b.responsible_project_names)){
      if(req.user.role!=='admin')throw Object.assign(new Error('Solo el administrador puede modificar los proyectos base de un responsable.'),{status:403});
      const names=[...new Set(b.responsible_project_names.map(x=>String(x||'').trim()).filter(Boolean))];
      if(!names.length)throw Object.assign(new Error('Un responsable debe conservar al menos un proyecto.'),{status:400});
      if(names.some(x=>x.length>120))throw Object.assign(new Error('Cada proyecto debe tener máximo 120 caracteres.'),{status:400});
      const existing=(await client.query('SELECT project_name FROM responsible_projects WHERE responsible_user_id=$1 AND active=TRUE',[id])).rows.map(x=>x.project_name);
      const removed=existing.filter(x=>!names.includes(x));
      for(const projectName of removed){
        const people=(await client.query('SELECT 1 FROM personnel WHERE responsible_user_id=$1 AND project=$2 LIMIT 1',[id,projectName])).rows[0];
        const checkers=(await client.query('SELECT 1 FROM user_project_assignments WHERE responsible_user_id=$1 AND project_name=$2 LIMIT 1',[id,projectName])).rows[0];
        if(people||checkers)throw Object.assign(new Error(`No puedes quitar “${projectName}” porque tiene trabajadores o checadores asignados. Transfiere primero esos registros.`),{status:409});
      }
      if(removed.length)await client.query('UPDATE responsible_projects SET active=FALSE WHERE responsible_user_id=$1 AND project_name=ANY($2::text[])',[id,removed]);
      for(const projectName of names)await client.query(`INSERT INTO responsible_projects(responsible_user_id,project_name,active) VALUES($1,$2,TRUE) ON CONFLICT(responsible_user_id,project_name) DO UPDATE SET active=TRUE`,[id,projectName]);
    }

    const canView=b.can_view_all_expenses===undefined?old.can_view_all_expenses:!!b.can_view_all_expenses;
    const canDownload=b.can_download_receipts===undefined?old.can_download_receipts:!!b.can_download_receipts;
    const canApprove=b.can_approve_expenses===undefined?old.can_approve_expenses:!!b.can_approve_expenses;
    const canRegisterExpenses=old.role==='checador'?(b.can_register_expenses===undefined?!!old.can_register_expenses:!!b.can_register_expenses):false;
    if(b.can_register_expenses!==undefined && old.role!=='checador')throw Object.assign(new Error('El permiso de registrar gastos solo aplica a cuentas de checador.'),{status:400});
    if(old.role==='checador' && checkerOwnerId!==Number(old.checker_owner_id)){
      const pending=Number((await client.query('SELECT COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE checker_user_id=$1),0)-COALESCE((SELECT SUM(amount) FROM expenses WHERE checker_user_id=$1 AND deleted_at IS NULL),0) AS remaining',[id])).rows[0].remaining);
      if(pending>0.009)throw Object.assign(new Error('No puedes cambiar el responsable mientras el checador conserve fondos pendientes. Primero debe comprobarlos.'),{status:409});
    }
    const active=b.active===undefined?old.active:!!b.active;
    await client.query('UPDATE users SET name=$1,email=$2,can_view_all_expenses=$3,can_download_receipts=$4,can_approve_expenses=$5,active=$6,checker_owner_id=$7,can_register_expenses=$8 WHERE id=$9',[name,email,canView,canDownload,canApprove,active,checkerOwnerId,canRegisterExpenses,id]);
    if(b.password)await client.query('UPDATE users SET password_hash=$1 WHERE id=$2',[bcrypt.hashSync(String(b.password),12),id]);
    await client.query('COMMIT');
    await audit(req.user.id,'ACTUALIZAR','users',id,`nombre=${name}; correo=${email}`);
    const updated=(await pool.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
    res.json(cleanUser(updated));
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    if(e.code==='23505')return res.status(409).json({error:'Ese correo o asignación ya existe.'});
    if(e.status)return res.status(e.status).json({error:e.message});
    throw e;
  }finally{client.release();}
}));

// Safe deletion: archive and block login while preserving attendance, expenses and audit history.
app.delete('/api/users/:id', auth, only('admin'), asyncRoute(async (req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Identificador de usuario inválido.'});
  if(id===Number(req.user.id))return res.status(400).json({error:'No puedes eliminar la cuenta con la que tienes iniciada la sesión.'});
  if(req.user.role!=='admin')return res.status(403).json({error:'Solo el administrador puede eliminar usuarios.'});
  const old=(await pool.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
  if(!old)return res.status(404).json({error:'Usuario no encontrado.'});
  if(old.deleted_at)return res.status(410).json({error:'Esta cuenta ya está eliminada.'});
  if(old.role==='admin')return res.status(400).json({error:'No se permite eliminar cuentas de administrador principal.'});

  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query(`UPDATE users SET active=FALSE,deleted_at=NOW(),email=$1 WHERE id=$2`,[`eliminado+${id}@personal-cobano.invalid`,id]);
    if(old.role==='checador')await client.query('DELETE FROM user_project_assignments WHERE user_id=$1',[id]);
    if(old.role==='responsable'){
      await client.query('UPDATE responsible_projects SET active=FALSE WHERE responsible_user_id=$1',[id]);
      const children=(await client.query("SELECT id FROM users WHERE role='checador' AND checker_owner_id=$1 AND active=TRUE",[id])).rows;
      for(const child of children){
        await client.query('UPDATE users SET active=FALSE,deleted_at=NOW(),email=$1 WHERE id=$2',[`eliminado+${child.id}@personal-cobano.invalid`,child.id]);
        await client.query('DELETE FROM user_project_assignments WHERE user_id=$1',[child.id]);
      }
      await client.query('DELETE FROM user_project_assignments WHERE responsible_user_id=$1',[id]);
    }
    await client.query('COMMIT');
    await audit(req.user.id,'ELIMINAR','users',id,`Cuenta archivada: ${old.name} <${old.email}>; historial conservado.`);
    res.json({ok:true,archived:true,message:'Cuenta eliminada: se bloqueó el acceso y se conservó el historial.'});
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
  finally{client.release();}
}));

// Personnel.
app.get('/api/personnel', auth, asyncRoute(async (req, res) => {
  if (req.user.role === 'checador' || req.user.role === 'consulta') return res.status(403).json({ error: 'No tienes acceso al directorio de personal.' });
  const asOf=validISODate(String(req.query.date||''))?String(req.query.date):mexicoTodayISO();
  let sql = `SELECT p.id,p.name,p.curp,p.phone,p.position,p.project,p.responsible_user_id,p.photo_path,p.active,p.hired_on,p.terminated_on,p.termination_note,u.name AS responsible_name, CASE WHEN p.face_descriptor IS NULL THEN 0 ELSE 1 END AS has_face,
    CASE WHEN p.terminated_on IS NOT NULL THEN 'BAJA'
      WHEN sp.status IS NOT NULL THEN sp.status
      WHEN p.active=TRUE THEN 'ACTIVO' ELSE 'INACTIVO' END AS current_status
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id
    LEFT JOIN LATERAL (SELECT status FROM personnel_status_periods x WHERE x.personnel_id=p.id AND x.start_date<=$1::date AND x.end_date>=$1::date ORDER BY x.id DESC LIMIT 1) sp ON TRUE`;
  const args = [asOf];
  sql += ' WHERE p.deleted_at IS NULL';
  if (req.user.role === 'responsable') { sql += ' AND p.responsible_user_id=$2'; args.push(req.user.id); }
  sql += ' ORDER BY p.name';
  const r = await pool.query(sql, args);
  res.json(r.rows.map(p => ({ ...p, id: Number(p.id), responsible_user_id: Number(p.responsible_user_id), photo_url: p.photo_path ? `/api/files/${encodeURIComponent(p.photo_path)}` : null })));
}));
app.post('/api/personnel', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const b = req.body;
  if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'El nombre del trabajador es obligatorio.' });
  const responsibleId = req.user.role === 'responsable' ? req.user.id : Number(b.responsible_user_id || req.user.id);
  const owner = (await pool.query('SELECT id,role FROM users WHERE id=$1 AND active=TRUE', [responsibleId])).rows[0];
  if (!owner || owner.role !== 'responsable') return res.status(400).json({ error: 'Selecciona un responsable válido.' });
  const project=String(b.project||'').trim();
  if(!project)return res.status(400).json({error:'Selecciona uno de los proyectos asignados al responsable.'});
  const assigned=(await pool.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[responsibleId,project])).rows[0];
  if(!assigned)return res.status(400).json({error:'Ese proyecto no está asignado a la cuenta del responsable. Agrégalo desde Usuarios y permisos.'});
  const r = await pool.query(
    'INSERT INTO personnel(name,curp,phone,position,project,responsible_user_id,hired_on) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',
    [String(b.name).trim(), b.curp || '', b.phone || '', b.position || '', b.project || '', responsibleId, b.hired_on || null]
  );
  await audit(req.user.id, 'CREAR', 'personnel', r.rows[0].id);
  res.status(201).json(r.rows[0]);
}));
app.patch('/api/personnel/:id', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const p = (await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'Trabajador no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este trabajador no pertenece a tu equipo.' });
  const b = req.body;
  if (b.responsible_user_id !== undefined && Number(b.responsible_user_id) !== Number(p.responsible_user_id)) {
    return res.status(400).json({ error: 'Para cambiar de responsable utiliza la función Cambio de proyecto, que conserva el historial y notifica al nuevo responsable.' });
  }
  if (b.project !== undefined && String(b.project || '') !== String(p.project || '')) {
    return res.status(400).json({ error: 'Para cambiar de proyecto utiliza la función Cambio de proyecto.' });
  }
  const responsibleId = req.user.role === 'responsable' ? req.user.id : Number(p.responsible_user_id);
  const owner = (await pool.query('SELECT id,role FROM users WHERE id=$1 AND active=TRUE', [responsibleId])).rows[0];
  if (!owner || !['responsable', 'admin', 'personal_admin'].includes(owner.role)) return res.status(400).json({ error: 'Selecciona un responsable válido.' });
  await pool.query(
    'UPDATE personnel SET name=$1,curp=$2,phone=$3,position=$4,project=$5,responsible_user_id=$6,active=$7,hired_on=$8 WHERE id=$9',
    [b.name ?? p.name, b.curp ?? p.curp, b.phone ?? p.phone, b.position ?? p.position, b.project ?? p.project, responsibleId, b.active === undefined ? p.active : !!b.active, b.hired_on ?? p.hired_on, id]
  );
  await audit(req.user.id, 'ACTUALIZAR', 'personnel', id);
  res.json({ ok: true });
}));

app.delete('/api/personnel/:id', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id),reason=String(req.body?.reason||'').trim();
  const p=(await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!p)return res.status(404).json({error:'Trabajador no encontrado o ya está en Eliminados.'});
  if(req.user.role==='responsable'&&Number(p.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
  await pool.query(`UPDATE personnel SET deleted_previous_active=active,active=FALSE,deleted_at=NOW(),deleted_by=$1,delete_reason=$2 WHERE id=$3`,[req.user.id,reason||'Eliminado desde Personal',id]);
  await audit(req.user.id,'ENVIAR_A_PAPELERA','personnel',id,reason);
  await notifyAdmins('PERSONAL_A_PAPELERA','Trabajador enviado a Eliminados',`${req.user.name} envió a ${p.name} a Eliminados. Se conservará durante 7 días. ${reason?`Motivo: ${reason}`:''}`,'personnel',id,`trash-personnel:${id}:${Date.now()}`);
  res.json({ok:true,expires_in_days:7});
}));

// Active responsible/project options for controlled personnel transfers.
app.get('/api/personnel/transfer-options', auth, only('admin','personal_admin','responsable'), asyncRoute(async (req,res)=>{
  const responsibles=(await pool.query("SELECT id,name FROM users WHERE role='responsable' AND active=TRUE ORDER BY name")).rows.map(x=>({id:Number(x.id),name:x.name}));
  const projectRows=(await pool.query(`SELECT responsible_user_id,project_name FROM responsible_projects WHERE active=TRUE ORDER BY project_name`)).rows;
  const projectsByResponsible={};
  for(const row of projectRows){const key=String(row.responsible_user_id);projectsByResponsible[key]??=[];projectsByResponsible[key].push(row.project_name);}
  res.json({responsibles,projects_by_responsible:projectsByResponsible});
}));
app.post('/api/personnel/:id/transfer', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id), b=req.body;
  const effectiveDate=String(b.effective_date||mexicoTodayISO());
  const targetId=Number(b.to_responsible_id);
  const project=String(b.to_project||'').trim();
  if(!validISODate(effectiveDate)||effectiveDate>mexicoTodayISO()||!Number.isInteger(targetId)||targetId<=0||!project) return res.status(400).json({error:'Selecciona responsable y proyecto válidos. La fecha efectiva debe ser hoy o anterior.'});
  const client=await pool.connect();
  let before;
  try{
    await client.query('BEGIN');
    before=(await client.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id])).rows[0];
    if(!before||!before.active) throw Object.assign(new Error('Trabajador activo no encontrado.'),{status:404});
    if(req.user.role==='responsable'&&Number(before.responsible_user_id)!==Number(req.user.id)) throw Object.assign(new Error('Este trabajador no pertenece a tu equipo.'),{status:403});
    const target=(await client.query("SELECT id,name,role FROM users WHERE id=$1 AND active=TRUE",[targetId])).rows[0];
    if(!target||target.role!=='responsable') throw Object.assign(new Error('Selecciona un responsable activo.'),{status:400});
    const projectAllowed=(await client.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[targetId,project])).rows[0];
    if(!projectAllowed) throw Object.assign(new Error('El proyecto no está registrado para el responsable destino. Agrégalo desde Usuarios y permisos antes de transferir.'),{status:400});
    if(Number(before.responsible_user_id)===targetId && String(before.project||'')===project) throw Object.assign(new Error('El trabajador ya pertenece a ese responsable y proyecto.'),{status:400});
    await client.query(`INSERT INTO personnel_transfers(personnel_id,from_responsible_id,to_responsible_id,from_project,to_project,effective_date,transferred_by)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,before.responsible_user_id,targetId,before.project||'',project,effectiveDate,req.user.id]);
    await client.query('UPDATE personnel SET responsible_user_id=$1,project=$2 WHERE id=$3',[targetId,project,id]);
    await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(e.status)return res.status(e.status).json({error:e.message});throw e;}
  finally{client.release();}
  const fromName=(await pool.query('SELECT name FROM users WHERE id=$1',[before.responsible_user_id])).rows[0]?.name||'Responsable anterior';
  const message=`${before.name} fue transferido de ${fromName} a ${req.user.role==='admin'||req.user.role==='personal_admin'?'un nuevo responsable': 'tu equipo'} y asignado al proyecto ${project} desde ${effectiveDate}.`;
  await notifyAdmins('CAMBIO_PROYECTO','Cambio de proyecto registrado',message,'personnel',id,`transfer:${id}:${effectiveDate}`);
  await audit(req.user.id,'TRANSFERIR','personnel',id,`responsable=${before.responsible_user_id}->${targetId}; proyecto=${before.project||''}->${project}; fecha=${effectiveDate}`);
  res.json({ok:true,personnel_id:id,responsible_user_id:targetId,project});
}));
app.post('/api/personnel/:id/terminate', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id), effectiveDate=String(req.body.terminated_on||mexicoTodayISO()), reason=String(req.body.reason||'').trim();
  if(!validISODate(effectiveDate)||effectiveDate>mexicoTodayISO()) return res.status(400).json({error:'La fecha de baja debe ser válida y no puede ser futura.'});
  const p=(await pool.query('SELECT * FROM personnel WHERE id=$1',[id])).rows[0];
  if(!p) return res.status(404).json({error:'Trabajador no encontrado.'});
  if(req.user.role==='responsable'&&Number(p.responsible_user_id)!==Number(req.user.id)) return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
  const wasTerminated=!!p.terminated_on;
  await pool.query('UPDATE personnel SET active=FALSE,terminated_on=$1,termination_note=$2 WHERE id=$3',[effectiveDate,reason,id]);
  await pool.query('DELETE FROM personnel_status_periods WHERE personnel_id=$1 AND start_date>$2',[id,effectiveDate]);
  await pool.query('UPDATE personnel_status_periods SET end_date=$2 WHERE personnel_id=$1 AND start_date<=$2 AND end_date>$2',[id,effectiveDate]);
  const message=`${p.name} ${wasTerminated?'tuvo una corrección de su baja':'fue dado de baja'} del proyecto ${p.project||'Sin proyecto'} con fecha ${effectiveDate}.${reason?` Motivo: ${reason}`:''}`;
  await notifyAdmins(wasTerminated?'CORRECCION_BAJA':'BAJA_PROYECTO',wasTerminated?'Baja de personal corregida':'Baja de personal registrada',message,'personnel',id,`baja:${id}:${effectiveDate}:${Date.now()}`);
  await audit(req.user.id,wasTerminated?'CORREGIR_BAJA':'BAJA_PROYECTO','personnel',id,`${effectiveDate}; ${reason}`);
  res.json({ok:true,terminated_on:effectiveDate,corrected:wasTerminated});
}));
app.post('/api/personnel/:id/reactivate', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id);
  const p=(await pool.query('SELECT * FROM personnel WHERE id=$1',[id])).rows[0];
  if(!p) return res.status(404).json({error:'Trabajador no encontrado.'});
  if(req.user.role==='responsable'&&Number(p.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
  await pool.query('UPDATE personnel SET active=TRUE,terminated_on=NULL,termination_note=NULL WHERE id=$1',[id]);
  await notifyAdmins('REACTIVACION_PERSONAL','Trabajador reactivado',`${p.name} fue reactivado en el proyecto ${p.project||'Sin proyecto'} por ${req.user.name}.`,'personnel',id,`reactivar:${id}:${Date.now()}`);
  await audit(req.user.id,'REACTIVAR','personnel',id,'Reingreso/corrección de baja');
  res.json({ok:true});
}));
app.get('/api/personnel/status-periods', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  let sql=`SELECT sp.id,sp.personnel_id,p.name AS personnel_name,p.project,sp.status,sp.start_date,sp.end_date,sp.note,
    sp.created_at,sp.created_by,u.name AS responsible_name
    FROM personnel_status_periods sp JOIN personnel p ON p.id=sp.personnel_id JOIN users u ON u.id=p.responsible_user_id WHERE 1=1`;
  const args=[];
  if(req.user.role==='responsable'){args.push(req.user.id);sql+=` AND p.responsible_user_id=$${args.length}`;}
  if(req.query.from){args.push(req.query.from);sql+=` AND sp.end_date >= $${args.length}`;}
  if(req.query.to){args.push(req.query.to);sql+=` AND sp.start_date <= $${args.length}`;}
  if(req.query.personnel_id){args.push(Number(req.query.personnel_id));sql+=` AND sp.personnel_id=$${args.length}`;}
  sql+=' ORDER BY sp.start_date DESC,p.name';
  const r=await pool.query(sql,args);
  res.json(r.rows.map(x=>({...x,id:Number(x.id),personnel_id:Number(x.personnel_id),start_date:String(x.start_date).slice(0,10),end_date:String(x.end_date).slice(0,10)})));
}));
app.post('/api/personnel/:id/periods', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id),b=req.body,status=String(b.status||'').toUpperCase();
  const start=String(b.start_date||''),end=String(b.end_date||'');
  if(!['DESCANSO','VACACIONES','INCAPACIDAD'].includes(status))return res.status(400).json({error:'Selecciona descanso, vacaciones o incapacidad.'});
  if(!validISODate(start)||!validISODate(end)||end<start)return res.status(400).json({error:'Indica un periodo válido: la fecha final no puede ser anterior a la inicial.'});
  const person=(await pool.query('SELECT * FROM personnel WHERE id=$1 AND active=TRUE AND deleted_at IS NULL',[id])).rows[0];
  if(!person)return res.status(404).json({error:'Trabajador activo no encontrado.'});
  if(req.user.role==='responsable'&&Number(person.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
  if(person.terminated_on && end>String(person.terminated_on).slice(0,10))return res.status(400).json({error:'El periodo no puede extenderse después de la fecha de baja del proyecto.'});
  const overlap=await pool.query(`SELECT id,status FROM personnel_status_periods WHERE personnel_id=$1 AND start_date<=$3 AND end_date>=$2 LIMIT 1`,[id,start,end]);
  if(overlap.rows[0])return res.status(409).json({error:`El periodo se cruza con otro registro (${overlap.rows[0].status}). Corrige las fechas antes de guardar.`});
  const attendanceConflict=await pool.query(`SELECT COUNT(*)::int AS count FROM attendance WHERE personnel_id=$1 AND attendance_date >= $2 AND attendance_date <= $3 AND deleted_at IS NULL`,[id,start,end]);
  if(Number(attendanceConflict.rows[0].count)>0)return res.status(409).json({error:'Ya existen registros de asistencia dentro de esas fechas. Corrige o elimina primero los registros para evitar marcar como descanso días en los que ya se registró trabajo.'});
  const r=await pool.query(`INSERT INTO personnel_status_periods(personnel_id,status,start_date,end_date,note,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[id,status,start,end,String(b.note||''),req.user.id]);
  const label={DESCANSO:'descanso',VACACIONES:'vacaciones',INCAPACIDAD:'incapacidad'}[status];
  const message=`${person.name} tiene ${label} del ${start} al ${end} en el proyecto ${person.project||'Sin proyecto'}.`;
  await notifyAdmins(status,`Personal en ${label}`,message,'personnel',id,`periodo:${r.rows[0].id}`);
  await audit(req.user.id,'PROGRAMAR_AUSENCIA','personnel',id,`${status}; ${start} a ${end}`);
  res.status(201).json({ok:true,id:Number(r.rows[0].id)});
}));
app.delete('/api/personnel/status-periods/:periodId', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.periodId);
  const period=(await pool.query(`SELECT sp.*,p.responsible_user_id,p.name FROM personnel_status_periods sp JOIN personnel p ON p.id=sp.personnel_id WHERE sp.id=$1`,[id])).rows[0];
  if(!period)return res.status(404).json({error:'Periodo no encontrado.'});
  if(req.user.role==='responsable'&&Number(period.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
  await pool.query('DELETE FROM personnel_status_periods WHERE id=$1',[id]);
  await audit(req.user.id,'CANCELAR_AUSENCIA','personnel',period.personnel_id,`Periodo ${period.status} ${period.start_date} a ${period.end_date}`);
  await notifyAdmins('CANCELACION_AUSENCIA','Periodo de ausencia cancelado',`Se canceló el periodo ${period.status} de ${period.name}, del ${String(period.start_date).slice(0,10)} al ${String(period.end_date).slice(0,10)}. Motivo: ${req.user.name} canceló el registro.`,'personnel',Number(period.personnel_id),`cancel-period:${id}:${Date.now()}`);
  res.json({ok:true});
}));

app.post('/api/personnel/:id/face', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const p = (await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'Trabajador no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este trabajador no pertenece a tu equipo.' });
  const desc = req.body.descriptor;
  if (req.body.consent !== true) return res.status(400).json({ error: 'Confirma que el trabajador otorgó consentimiento informado antes de registrar su plantilla facial.' });
  if (!Array.isArray(desc) || desc.length !== 128 || !desc.every(x => Number.isFinite(x))) return res.status(400).json({ error: 'No se recibió un descriptor facial válido.' });
  const enc = encryptDescriptor(desc);
  await pool.query('UPDATE personnel SET face_descriptor=$1,face_consent_at=NOW(),face_consent_by=$2 WHERE id=$3', [enc, req.user.id, id]);
  await audit(req.user.id, 'REGISTRAR_ROSTRO', 'personnel', id);
  res.json({ ok: true });
}));
app.delete('/api/personnel/:id/face', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const p = (await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'Trabajador no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este trabajador no pertenece a tu equipo.' });
  await pool.query('UPDATE personnel SET face_descriptor=NULL,face_consent_at=NULL,face_consent_by=NULL WHERE id=$1', [id]);
  await audit(req.user.id, 'ELIMINAR_PLANTILLA_FACIAL', 'personnel', id);
  res.json({ ok: true });
}));
app.post('/api/personnel/:id/photo', auth, only('admin', 'personal_admin', 'responsable'), upload.single('file'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const p = (await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
  if (!p) return res.status(404).json({ error: 'Trabajador no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este trabajador no pertenece a tu equipo.' });
  if (!req.file || !req.file.mimetype.startsWith('image/')) return res.status(400).json({ error: 'Selecciona una fotografía JPG, PNG o WEBP.' });
  const key = await uploadObject(req.file, `person-${id}`);
  await pool.query('UPDATE personnel SET photo_path=$1 WHERE id=$2', [key, id]);
  if (p.photo_path) await deleteObject(p.photo_path);
  res.json({ ok: true, photo_url: `/api/files/${encodeURIComponent(key)}` });
}));

// Daily personnel overview combines attendance, scheduled leave, project assignment and same-day termination.
app.get('/api/checker/roster', auth, only('admin','personal_admin','responsable','checador'), asyncRoute(async(req,res)=>{
  const project=String(req.query.project||'').trim();
  const date=String(req.query.date||mexicoTodayISO());
  if(!project)return res.status(400).json({error:'Selecciona un proyecto.'});
  if(!validISODate(date))return res.status(400).json({error:'Fecha inválida.'});
  let ownerId=Number(req.query.responsible_user_id||0);
  if(req.user.role==='checador'){
    const assigned=(await pool.query('SELECT responsible_user_id FROM user_project_assignments WHERE user_id=$1 AND project_name=$2',[req.user.id,project])).rows[0];
    if(!assigned)return res.status(403).json({error:'Este proyecto no está autorizado para esta cuenta de checador.'});
    ownerId=Number(assigned.responsible_user_id);
  }else if(req.user.role==='responsable'){
    ownerId=Number(req.user.id);
    const assigned=(await pool.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[ownerId,project])).rows[0];
    if(!assigned)return res.status(403).json({error:'El proyecto no pertenece a tu cuenta.'});
  }else if(ownerId){
    const assigned=(await pool.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[ownerId,project])).rows[0];
    if(!assigned)return res.status(403).json({error:'El proyecto no pertenece al responsable seleccionado.'});
  }
  const args=[date,project];
  let sql=`SELECT p.id,p.name,p.position,p.project,p.responsible_user_id,p.active,p.terminated_on,
    a.id AS attendance_id,a.entry_time AS attendance_time,a.status AS attendance_status,
    sp.status AS period_status,
    CASE WHEN p.terminated_on IS NOT NULL AND p.terminated_on<=$1::date THEN 'BAJA'
      WHEN sp.status IS NOT NULL THEN sp.status
      WHEN p.active=FALSE THEN 'INACTIVO'
      WHEN a.id IS NOT NULL THEN a.status ELSE 'PENDIENTE' END AS status_code
    FROM personnel p
    LEFT JOIN attendance a ON a.personnel_id=p.id AND a.attendance_date=$1::date AND a.deleted_at IS NULL
    LEFT JOIN LATERAL (SELECT status FROM personnel_status_periods x WHERE x.personnel_id=p.id AND x.start_date<=$1::date AND x.end_date>=$1::date ORDER BY x.id DESC LIMIT 1) sp ON TRUE
    WHERE p.project=$2 AND p.deleted_at IS NULL`;
  if(ownerId){args.push(ownerId);sql+=` AND p.responsible_user_id=$${args.length}`;}
  sql+=' ORDER BY CASE WHEN a.id IS NULL THEN 0 ELSE 1 END,p.name';
  const rows=(await pool.query(sql,args)).rows;
  res.json({date,project,people:rows.map(x=>({id:Number(x.id),name:x.name,position:x.position,project:x.project,responsible_user_id:Number(x.responsible_user_id),status_code:x.status_code,checked_in:['ASISTENCIA','RETARDO'].includes(x.attendance_status),entry_time:x.attendance_time?String(x.attendance_time).slice(0,5):null,can_checkin:!!x.active&&!x.terminated_on&&!x.period_status&&!x.attendance_id}))});
}));

app.get('/api/attendance/overview', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const date=String(req.query.date||mexicoTodayISO());
  if(!validISODate(date))return res.status(400).json({error:'Fecha inválida.'});
  const project=String(req.query.project||'').trim();
  const args=[date,project||null,mexicoTodayISO()];
  let sql=`SELECT p.id,p.name,p.project,p.responsible_user_id,u.name AS responsible_name,p.active,p.terminated_on,
    a.id AS attendance_id,a.entry_time,a.status AS attendance_status,
    sp.status AS period_status,sp.start_date AS period_start,sp.end_date AS period_end,
    CASE WHEN p.terminated_on=$1::date THEN 'BAJA'
      WHEN sp.status IS NOT NULL THEN sp.status
      WHEN $2::text IS NOT NULL AND COALESCE(p.project,'')<>$2 THEN 'OTRO_PROYECTO'
      WHEN a.status IS NOT NULL THEN a.status
      WHEN $1::date < $3::date THEN 'FALTA'
      ELSE 'PENDIENTE' END AS status_code
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id
    LEFT JOIN attendance a ON a.personnel_id=p.id AND a.attendance_date=$1::date AND a.deleted_at IS NULL
    LEFT JOIN LATERAL (SELECT status,start_date,end_date FROM personnel_status_periods x WHERE x.personnel_id=p.id AND x.start_date<=$1::date AND x.end_date>=$1::date ORDER BY x.id DESC LIMIT 1) sp ON TRUE
    WHERE p.deleted_at IS NULL AND (p.active=TRUE OR (p.terminated_on IS NOT NULL AND p.terminated_on >= $1::date))`;
  if(req.user.role==='responsable'){args.push(req.user.id);sql+=` AND p.responsible_user_id=$${args.length}`;}
  sql+=' ORDER BY p.project,p.name';
  const r=await pool.query(sql,args);
  res.json(r.rows.map(x=>({...x,id:Number(x.id),responsible_user_id:Number(x.responsible_user_id),attendance_id:x.attendance_id?Number(x.attendance_id):null,
    terminated_on:x.terminated_on?String(x.terminated_on).slice(0,10):null,entry_time:x.entry_time?String(x.entry_time).slice(0,5):null,
    period_start:x.period_start?String(x.period_start).slice(0,10):null,period_end:x.period_end?String(x.period_end).slice(0,10):null})));
}));

// Attendance: no exit time and no GPS fields exist.
async function attendanceRows(user, from, to) {
  let sql = `SELECT a.id,a.personnel_id,p.name AS personnel_name,a.attendance_date,a.entry_time,a.status,a.project,a.note,a.responsible_user_id,u.name AS responsible_name FROM attendance a JOIN personnel p ON p.id=a.personnel_id JOIN users u ON u.id=a.responsible_user_id WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL`;
  const args = [];
  if (user.role === 'responsable') { args.push(user.id); sql += ` AND p.responsible_user_id=$${args.length}`; }
  if (from) { args.push(from); sql += ` AND a.attendance_date >= $${args.length}`; }
  if (to) { args.push(to); sql += ` AND a.attendance_date <= $${args.length}`; }
  sql += ' ORDER BY a.attendance_date DESC,a.entry_time DESC,p.name';
  const r = await pool.query(sql, args);
  return r.rows.map(x => ({ ...x, id: Number(x.id), personnel_id: Number(x.personnel_id), responsible_user_id: Number(x.responsible_user_id), attendance_date: String(x.attendance_date).slice(0, 10), entry_time: x.entry_time ? String(x.entry_time).slice(0, 5) : null }));
}
app.get('/api/attendance', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  res.json(await attendanceRows(req.user, req.query.from, req.query.to));
}));
app.post('/api/attendance', auth, only('admin', 'personal_admin', 'responsable','checador'), asyncRoute(async (req, res) => {
  const b = req.body, pid = Number(b.personnel_id);
  if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Selecciona un estatus válido.' });
  const p = (await pool.query('SELECT * FROM personnel WHERE id=$1 AND active=TRUE AND deleted_at IS NULL', [pid])).rows[0];
  if (!p) return res.status(404).json({ error: 'Trabajador activo no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este trabajador no pertenece a tu equipo.' });
  const date = String(b.attendance_date || '');
  if (!validISODate(date)) return res.status(400).json({ error: 'Fecha inválida.' });
  if (req.user.role === 'checador') {
    if (date !== mexicoTodayISO()) return res.status(400).json({error:'El checador solo puede registrar manualmente la asistencia del día actual.'});
    if (!['ASISTENCIA','RETARDO'].includes(b.status)) return res.status(403).json({error:'Desde el checador solo puedes registrar entrada. Las faltas y permisos se corrigen en Asistencia.'});
    const assigned=(await pool.query('SELECT 1 FROM user_project_assignments WHERE user_id=$1 AND responsible_user_id=$2 AND project_name=$3',[req.user.id,p.responsible_user_id,p.project])).rows[0];
    if(!assigned)return res.status(403).json({error:'Este trabajador pertenece a un proyecto que no está asignado a tu cuenta de checador.'});
  }
  const unavailable=(await pool.query('SELECT status FROM personnel_status_periods WHERE personnel_id=$1 AND start_date<=$2 AND end_date>=$2 LIMIT 1',[pid,date])).rows[0];
  if(unavailable && ['ASISTENCIA','RETARDO','FALTA'].includes(b.status)) return res.status(409).json({error:`El trabajador tiene ${unavailable.status.toLowerCase()} programado para esa fecha.`});
  const time = ['ASISTENCIA', 'RETARDO'].includes(b.status) ? String(b.entry_time || new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Mexico_City'}).format(new Date())) : null;
  try {
    const r = await pool.query(
      'INSERT INTO attendance(personnel_id,attendance_date,entry_time,status,responsible_user_id,project,note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [pid, date, time, b.status, p.responsible_user_id, p.project || '', b.note || '', req.user.id]
    );
    await audit(req.user.id, req.user.role==='checador'?'CHECADOR_MANUAL':'REGISTRAR', 'attendance', r.rows[0].id, b.status);
    if(req.user.role==='checador'){
      await notifyAdmins('ASISTENCIA_CHECADOR','Asistencia manual registrada',`${p.name} registró entrada manual a las ${time} en el proyecto ${p.project||'Sin proyecto'}.`,'attendance',Number(r.rows[0].id),`manual-checkin:${pid}:${date}`);
    }
    res.status(201).json({ ok: true, id: Number(r.rows[0].id),personnel_name:p.name,entry_time:time });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ya existe un registro para este trabajador en esa fecha. Edita el registro existente en lugar de duplicarlo.' });
    throw e;
  }
}));
app.delete('/api/attendance/period', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const from=String(req.body?.from||''),to=String(req.body?.to||''),reason=String(req.body?.reason||'').trim();
  if(!validISODate(from)||!validISODate(to)||to<from)return res.status(400).json({error:'Selecciona un periodo válido.'});
  if(!reason)return res.status(400).json({error:'Indica el motivo de la eliminación.'});
  const args=[req.user.id,reason,from,to];let sql=`UPDATE attendance SET deleted_at=NOW(),deleted_by=$1,delete_reason=$2
    WHERE deleted_at IS NULL AND attendance_date >= $3 AND attendance_date <= $4`;
  if(req.user.role==='responsable'){args.push(req.user.id);sql+=` AND responsible_user_id=$${args.length}`;}
  sql+=' RETURNING id';
  const deleted=await pool.query(sql,args);
  await audit(req.user.id,'ENVIAR_ASISTENCIA_A_PAPELERA','attendance',null,`${from} a ${to}; elementos=${deleted.rowCount}; motivo=${reason}`);
  await notifyAdmins('ASISTENCIA_A_PAPELERA','Asistencias enviadas a Eliminados',`${req.user.name} envió ${deleted.rowCount} registros del ${from} al ${to} a Eliminados. Se conservarán 7 días. Motivo: ${reason}`,'attendance',null,`attendance-trash-period:${req.user.id}:${from}:${to}:${Date.now()}`);
  res.json({ok:true,deleted:deleted.rowCount,expires_in_days:7});
}));

app.delete('/api/attendance/:id', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id),reason=String(req.body?.reason||'').trim();
  const row=(await pool.query('SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!row)return res.status(404).json({error:'Registro de asistencia no encontrado o ya está en Eliminados.'});
  if(req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
  await pool.query('UPDATE attendance SET deleted_at=NOW(),deleted_by=$1,delete_reason=$2 WHERE id=$3',[req.user.id,reason||'Eliminado desde Asistencia',id]);
  await audit(req.user.id,'ENVIAR_ASISTENCIA_A_PAPELERA','attendance',id,reason);
  await notifyAdmins('ASISTENCIA_A_PAPELERA','Registro de asistencia enviado a Eliminados',`${req.user.name} envió una asistencia a Eliminados. Se conservará durante 7 días. ${reason?`Motivo: ${reason}`:''}`,'attendance',id,`attendance-trash:${id}:${Date.now()}`);
  res.json({ok:true,expires_in_days:7});
}));

app.patch('/api/attendance/:id', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const old = (await pool.query('SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
  if (!old) return res.status(404).json({ error: 'Registro de asistencia no encontrado.' });
  if (req.user.role === 'responsable' && Number(old.responsible_user_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Este registro no pertenece a tu equipo.' });
  const b=req.body||{};
  const status = String(b.status || old.status);
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Estatus inválido.' });
  const date=String(b.attendance_date||old.attendance_date).slice(0,10);
  if(!validISODate(date)||date>mexicoTodayISO())return res.status(400).json({error:'La fecha de asistencia no es válida o es futura.'});
  const personId=Number(b.personnel_id||old.personnel_id);
  const person=(await pool.query('SELECT * FROM personnel WHERE id=$1',[personId])).rows[0];
  if(!person)return res.status(404).json({error:'Trabajador seleccionado no encontrado.'});
  if(req.user.role==='responsable'&&Number(person.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Solo puedes reasignar el registro a una persona de tu propio equipo.'});
  const reason=String(b.correction_reason||b.note||'').trim();
  if(!reason)return res.status(400).json({error:'Escribe el motivo de la corrección para dejar constancia y notificar al administrador.'});
  const entryTime=['ASISTENCIA','RETARDO'].includes(status)?String(b.entry_time||old.entry_time||''):null;
  if(entryTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(entryTime))return res.status(400).json({error:'La hora debe tener formato HH:MM.'});
  const duplicate=(await pool.query('SELECT id FROM attendance WHERE personnel_id=$1 AND attendance_date=$2 AND id<>$3 AND deleted_at IS NULL',[personId,date,id])).rows[0];
  if(duplicate)return res.status(409).json({error:'Ya existe otra asistencia de esa persona en la fecha indicada.'});
  await pool.query('UPDATE attendance SET personnel_id=$1,attendance_date=$2,entry_time=$3,status=$4,responsible_user_id=$5,project=$6,note=$7 WHERE id=$8',
    [personId,date,entryTime,status,person.responsible_user_id,person.project||'',reason,id]);
  const detail=`${old.status} -> ${status}; fecha=${String(old.attendance_date).slice(0,10)} -> ${date}; persona=${old.personnel_id} -> ${personId}; hora=${old.entry_time||'—'} -> ${entryTime||'—'}; motivo=${reason}`;
  await audit(req.user.id,'CORREGIR','attendance',id,detail);
  await notifyAdmins('CORRECCION_ASISTENCIA','Registro de asistencia corregido',`${req.user.name} corrigió la asistencia de ${person.name} para el ${date}. Nuevo estatus: ${status}. Motivo: ${reason}`,'attendance',id,`attendance-correction:${id}:${Date.now()}`);
  res.json({ ok: true });
}));
app.post('/api/attendance/face-checkin', auth, only('admin', 'personal_admin', 'responsable', 'checador'), asyncRoute(async (req, res) => {
  const descriptor=req.body.descriptor;
  if(!Array.isArray(descriptor)||descriptor.length!==128||!descriptor.every(x=>Number.isFinite(x)))return res.status(400).json({error:'No se pudo detectar un rostro. Coloca la cara frente a la cámara e inténtalo de nuevo.'});
  const project=String(req.body.project||'').trim();
  let ownerId=null;
  if(req.user.role==='checador'){
    if(!project)return res.status(400).json({error:'Selecciona el proyecto asignado a este checador.'});
    const assignment=(await pool.query(`SELECT responsible_user_id FROM user_project_assignments WHERE user_id=$1 AND project_name=$2`,[req.user.id,project])).rows[0];
    if(!assignment)return res.status(403).json({error:'Este checador no tiene permiso para registrar asistencia en ese proyecto.'});
    ownerId=Number(assignment.responsible_user_id);
  }else if(req.user.role==='responsable'){
    ownerId=Number(req.user.id);
    if(!project)return res.status(400).json({error:'Selecciona uno de tus proyectos antes de abrir el checador.'});
    const exists=(await pool.query(`SELECT 1 FROM personnel WHERE responsible_user_id=$1 AND active=TRUE AND project=$2 LIMIT 1`,[ownerId,project])).rows[0];
    if(!exists)return res.status(403).json({error:'Ese proyecto no está registrado dentro de tu equipo.'});
  }else if(project){
    const exists=(await pool.query(`SELECT 1 FROM personnel WHERE active=TRUE AND project=$1 LIMIT 1`,[project])).rows[0];
    if(!exists)return res.status(404).json({error:'No hay trabajadores activos en ese proyecto.'});
  }
  let sql=`SELECT id,name,responsible_user_id,project,face_descriptor FROM personnel p WHERE active=TRUE AND deleted_at IS NULL AND face_descriptor IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$1::date AND sp.end_date>=$1::date)`;
  const todayISO=mexicoTodayISO(),args=[todayISO];
  if(ownerId){args.push(ownerId);sql+=` AND p.responsible_user_id=$${args.length}`;}
  if(project){args.push(project);sql+=` AND COALESCE(TRIM(p.project),'')=$${args.length}`;}
  const people=(await pool.query(sql,args)).rows;
  let match=null,min=Infinity;
  for(const p of people){
    try{
      const templates=decryptDescriptor(p.face_descriptor),candidates=Array.isArray(templates[0])?templates:[templates];
      for(const t of candidates){if(!Array.isArray(t)||t.length!==128)continue;let sum=0;for(let i=0;i<128;i++){const d=descriptor[i]-t[i];sum+=d*d;}const distance=Math.sqrt(sum);if(distance<min){min=distance;match=p;}}
    }catch(e){console.error(`Plantilla facial inválida para personal ${p.id}:`,e.message);}
  }
  if(!match||min>0.52)return res.status(404).json({error:'No se encontró coincidencia facial en el proyecto seleccionado. Verifica el proyecto o solicita al responsable que registre el rostro.'});
  const now=new Date(),date=String(req.body.date||new Intl.DateTimeFormat('en-CA',{timeZone:'America/Mexico_City'}).format(now));
  if(date!==todayISO)return res.status(400).json({error:'La asistencia facial solo puede registrarse para la fecha actual.'});
  const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Mexico_City'}).format(now);
  try{
    const r=await pool.query(`INSERT INTO attendance(personnel_id,attendance_date,entry_time,status,responsible_user_id,project,note,created_by)
      VALUES($1,$2,$3,'ASISTENCIA',$4,$5,$6,$7) RETURNING id`,
      [match.id,date,time,match.responsible_user_id,match.project||'','Registro por reconocimiento facial',req.user.id]);
    await audit(req.user.id,'CHECADO_FACIAL','attendance',r.rows[0].id,`proyecto=${match.project||''}; distancia=${min.toFixed(3)}`);
    if(req.user.role==='checador'){
      try{await notifyAdmins('ASISTENCIA_CHECADOR','Asistencia registrada desde el checador',
        `${match.name} registró entrada a las ${time} en el proyecto ${match.project||'Sin proyecto'}.`,
        'attendance',Number(r.rows[0].id),`checkin:${match.id}:${date}`
      );}catch(notificationError){console.error('La asistencia se guardó, pero no se pudo crear el aviso administrativo:',notificationError.message);}
    }
    res.status(201).json({ok:true,personnel_name:match.name,entry_time:time,date,project:match.project,responsible_user_id:Number(match.responsible_user_id),distance:Number(min.toFixed(3))});
  }catch(e){if(e.code==='23505')return res.status(409).json({error:`${match.name} ya tiene una asistencia registrada para hoy.`});throw e;}
}));

// Funds shared by a responsible with an authorized checker.
async function responsibleAvailableBalance(client,responsibleId){
  const result=await client.query(`
    SELECT
      COALESCE((SELECT SUM(CASE
        WHEN movement_type='INGRESO' THEN amount
        WHEN movement_type='EGRESO' AND checker_user_id IS NULL THEN -amount
        ELSE 0 END)
        FROM expenses WHERE responsible_user_id=$1 AND deleted_at IS NULL),0)
      - COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE responsible_user_id=$1),0)
      AS available
  `,[responsibleId]);
  return Number(result.rows[0]?.available||0);
}

app.get('/api/checker-funds',auth,asyncRoute(async(req,res)=>{
  if(req.user.role==='responsable'){
    const ownerId=Number(req.user.id);
    const checkerRows=(await pool.query(`
      SELECT u.id,u.name,u.active,u.can_register_expenses,
        COALESCE((SELECT json_agg(a.project_name ORDER BY a.project_name)
          FROM user_project_assignments a
          WHERE a.user_id=u.id AND a.responsible_user_id=$1),'[]'::json) AS projects,
        COALESCE((SELECT SUM(t.amount) FROM checker_fund_transfers t
          WHERE t.checker_user_id=u.id AND t.responsible_user_id=$1),0)::numeric AS total_received,
        COALESCE((SELECT SUM(e.amount) FROM expenses e
          WHERE e.checker_user_id=u.id AND e.responsible_user_id=$1 AND e.deleted_at IS NULL),0)::numeric AS total_spent
      FROM users u
      WHERE u.role='checador' AND u.checker_owner_id=$1 AND u.deleted_at IS NULL
      ORDER BY u.name
    `,[ownerId])).rows;
    const checkers=checkerRows.map(x=>{
      const received=Number(x.total_received||0),spent=Number(x.total_spent||0);
      return {
        id:Number(x.id),name:x.name,active:!!x.active,can_register_expenses:!!x.can_register_expenses,
        projects:Array.isArray(x.projects)?x.projects:[],
        total_received:received,total_spent:spent,available:Number((received-spent).toFixed(2))
      };
    });
    const sums=(await pool.query(`
      SELECT
        COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE responsible_user_id=$1),0)::numeric AS total_assigned,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE responsible_user_id=$1 AND checker_user_id IS NOT NULL AND deleted_at IS NULL),0)::numeric AS total_spent
    `,[ownerId])).rows[0];
    const transfers=(await pool.query(`
      SELECT t.id,t.transfer_date,t.project,t.amount,t.description,u.name AS checker_name
      FROM checker_fund_transfers t
      JOIN users u ON u.id=t.checker_user_id
      WHERE t.responsible_user_id=$1
      ORDER BY t.transfer_date DESC,t.id DESC
      LIMIT 60
    `,[ownerId])).rows.map(x=>({
      id:Number(x.id),transfer_date:String(x.transfer_date).slice(0,10),project:x.project,
      amount:Number(x.amount),description:x.description||'',checker_name:x.checker_name
    }));
    const totalAssigned=Number(sums.total_assigned||0),totalSpent=Number(sums.total_spent||0);
    res.json({
      checkers,transfers,total_assigned:totalAssigned,total_spent:totalSpent,
      total_available:Number((totalAssigned-totalSpent).toFixed(2)),
      responsible_available:Number((await responsibleAvailableBalance(pool,ownerId)).toFixed(2))
    });
    return;
  }
  if(req.user.role==='checador'){
    if(!req.user.can_register_expenses)return res.status(403).json({error:'El administrador no ha autorizado los gastos para esta cuenta.'});
    const checkerId=Number(req.user.id),ownerId=Number(req.user.checker_owner_id||0);
    if(!ownerId)return res.status(403).json({error:'Tu cuenta de checador no tiene un responsable propietario.'});
    const sums=(await pool.query(`
      SELECT
        COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE checker_user_id=$1 AND responsible_user_id=$2),0)::numeric AS total_received,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE checker_user_id=$1 AND responsible_user_id=$2 AND deleted_at IS NULL),0)::numeric AS total_spent
    `,[checkerId,ownerId])).rows[0];
    const transfers=(await pool.query(`
      SELECT id,transfer_date,project,description,amount
      FROM checker_fund_transfers
      WHERE checker_user_id=$1 AND responsible_user_id=$2
      ORDER BY transfer_date DESC,id DESC
      LIMIT 60
    `,[checkerId,ownerId])).rows.map(x=>({
      id:Number(x.id),transfer_date:String(x.transfer_date).slice(0,10),project:x.project,
      description:x.description||'',amount:Number(x.amount)
    }));
    const totalReceived=Number(sums.total_received||0),totalSpent=Number(sums.total_spent||0);
    res.json({
      total_received:totalReceived,total_spent:totalSpent,
      available:Number((totalReceived-totalSpent).toFixed(2)),transfers
    });
    return;
  }
  return res.status(403).json({error:'Este módulo de fondos solo está disponible para responsables y checadores autorizados.'});
}));

app.post('/api/checker-funds/transfers',auth,only('responsable'),asyncRoute(async(req,res)=>{
  const b=req.body||{},checkerId=Number(b.checker_user_id||0),project=String(b.project||'').trim();
  const amount=Number(b.amount),transferDate=String(b.transfer_date||mexicoTodayISO()),description=String(b.description||'').trim();
  if(!Number.isInteger(checkerId)||checkerId<=0)return res.status(400).json({error:'Selecciona un checador válido.'});
  if(!project||project.length>120)return res.status(400).json({error:'Selecciona un proyecto autorizado.'});
  if(!Number.isFinite(amount)||amount<=0)return res.status(400).json({error:'El importe debe ser mayor que cero.'});
  if(!validISODate(transferDate)||transferDate>mexicoTodayISO())return res.status(400).json({error:'La fecha debe ser válida y no puede ser futura.'});
  if(description.length>240)return res.status(400).json({error:'El concepto debe tener máximo 240 caracteres.'});
  const ownerId=Number(req.user.id),client=await pool.connect();
  let row,checkerName,ownerName;
  try{
    await client.query('BEGIN');
    const owner=(await client.query("SELECT id,name FROM users WHERE id=$1 AND role='responsable' AND active=TRUE AND deleted_at IS NULL FOR UPDATE",[ownerId])).rows[0];
    if(!owner)throw Object.assign(new Error('La cuenta del responsable no está activa.'),{status:403});
    ownerName=owner.name;
    const checker=(await client.query("SELECT id,name FROM users WHERE id=$1 AND role='checador' AND checker_owner_id=$2 AND active=TRUE AND deleted_at IS NULL AND can_register_expenses=TRUE FOR UPDATE",[checkerId,ownerId])).rows[0];
    if(!checker)throw Object.assign(new Error('El checador no está activo o no tiene permiso para registrar gastos.'),{status:403});
    checkerName=checker.name;
    const assignment=(await client.query('SELECT 1 FROM user_project_assignments WHERE user_id=$1 AND responsible_user_id=$2 AND project_name=$3',[checkerId,ownerId,project])).rows[0];
    if(!assignment)throw Object.assign(new Error('El proyecto no está autorizado para este checador.'),{status:400});
    const available=await responsibleAvailableBalance(client,ownerId);
    if(amount>available+0.009)throw Object.assign(new Error('Saldo insuficiente. Disponible: $'+Math.max(0,available).toFixed(2)),{status:409});
    row=(await client.query('INSERT INTO checker_fund_transfers(responsible_user_id,checker_user_id,project,transfer_date,amount,description,created_by_user_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,transfer_date,project,amount,description',[ownerId,checkerId,project,transferDate,amount,description,req.user.id])).rows[0];
    const msg=ownerName+' te entregó '+new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(row.amount))+' para el proyecto '+project+'.'+(description?' Concepto: '+description+'.':'');
    await client.query("INSERT INTO notifications(user_id,type,title,message,entity,entity_id,dedupe_key) VALUES($1,'FONDO_RECIBIDO',$2,$3,'checker_fund_transfers',$4,$5)",[checkerId,'Recibiste fondos de tu responsable',msg,Number(row.id),'checker-fund-transfer:'+row.id]);
    await client.query('COMMIT');
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    if(e.status)return res.status(e.status).json({error:e.message});
    throw e;
  }finally{client.release();}
  await audit(req.user.id,'ENTREGAR_FONDOS_CHECADOR','checker_fund_transfers',Number(row.id),'checador='+checkerId+'; proyecto='+project+'; monto='+Number(row.amount).toFixed(2));
  await syncNegativeBalanceNotifications(ownerId);
  try{
    const formatted=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(row.amount));
    await notifyAdmins('FONDO_ENTREGADO_CHECADOR','Fondos entregados a un checador',ownerName+' entregó '+formatted+' a '+checkerName+' para el proyecto '+project+'.','checker_fund_transfers',Number(row.id),'checker-fund-transfer:'+row.id);
  }catch(e){console.error('No se pudo notificar la entrega de fondos:',e.message);}
  res.status(201).json({ok:true,id:Number(row.id),checker_user_id:checkerId,checker_name:checkerName,transfer_date:String(row.transfer_date).slice(0,10),project,amount:Number(row.amount)});
}));

  let sql = "SELECT e.id,e.responsible_user_id,e.project,e.expense_date,e.category,e.description,e.amount,e.payment_method,e.notes,e.receipt_path,e.movement_type,e.checker_user_id,u.name AS responsible_name,c.name AS checker_name FROM expenses e JOIN users u ON u.id=e.responsible_user_id LEFT JOIN users c ON c.id=e.checker_user_id WHERE e.deleted_at IS NULL";
  const args=[];
  if(user.role==='checador'){
    if(!user.can_register_expenses)throw Object.assign(new Error('El administrador no ha autorizado los gastos.'),{status:403});
    args.push(user.id);sql+=' AND e.checker_user_id=$'+args.length;
  }else if(!canViewAllExpenses(user)){
    args.push(user.id);sql+=' AND e.responsible_user_id=$'+args.length;
  }else if(filters.responsible_user_id){
    const rid=Number(filters.responsible_user_id);if(!Number.isInteger(rid)||rid<=0)throw new Error('Responsable inválido.');
    args.push(rid);sql+=' AND e.responsible_user_id=$'+args.length;
  }
  if(filters.from){args.push(filters.from);sql+=' AND e.expense_date >= $'+args.length;}
  if(filters.to){args.push(filters.to);sql+=' AND e.expense_date <= $'+args.length;}
  if(filters.movement_type&&['INGRESO','EGRESO'].includes(filters.movement_type)){args.push(filters.movement_type);sql+=' AND e.movement_type=$'+args.length;}
  sql+=' ORDER BY e.expense_date DESC,e.id DESC';
  const r=await pool.query(sql,args);
  return r.rows.map(x=>({...x,id:Number(x.id),responsible_user_id:Number(x.responsible_user_id),amount:Number(x.amount),checker_user_id:x.checker_user_id==null?null:Number(x.checker_user_id),expense_date:String(x.expense_date).slice(0,10),movement_type:x.movement_type||'EGRESO',receipt_url:x.receipt_path?'/api/receipts/'+x.id:null}));
}
app.get('/api/expenses', auth, asyncRoute(async (req, res) => {
  const rows = await listExpenseMovements(req.user, {
    from: req.query.from, to: req.query.to,
    responsible_user_id: req.query.responsible_user_id,
    movement_type: req.query.movement_type
  });
  res.json(rows);
}));
app.post('/api/expenses',auth,only('admin','responsable','checador'),upload.single('receipt'),asyncRoute(async(req,res)=>{
  const b=req.body||{},isChecker=req.user.role==='checador';
  if(isChecker&&!req.user.can_register_expenses)return res.status(403).json({error:'El administrador no ha autorizado los gastos.'});
  const amount=Number(b.amount),movementType=isChecker?'EGRESO':String(b.movement_type||'EGRESO').toUpperCase();
  if(!['INGRESO','EGRESO'].includes(movementType))return res.status(400).json({error:'Tipo de movimiento inválido.'});
  if(!b.expense_date||!b.category||!b.description||!Number.isFinite(amount)||amount<=0)return res.status(400).json({error:'Completa fecha, categoría, descripción e importe mayor que cero.'});
  let responsibleId=Number(req.user.id);
  if(isChecker){responsibleId=Number(req.user.checker_owner_id||0);if(!responsibleId)return res.status(403).json({error:'Esta cuenta no tiene un responsable asignado.'});}
  else if(req.user.role==='admin'&&b.responsible_user_id){
    responsibleId=Number(b.responsible_user_id);const target=(await pool.query('SELECT id,role,active FROM users WHERE id=$1',[responsibleId])).rows[0];
    if(!target||!target.active||target.role!=='responsable')return res.status(400).json({error:'Selecciona un responsable activo.'});
  }
  const project=String(b.project||'').trim();if(!project)return res.status(400).json({error:'Selecciona un proyecto asignado a tu cuenta.'});
  if(isChecker){
    const ok=(await pool.query('SELECT 1 FROM user_project_assignments WHERE user_id=$1 AND responsible_user_id=$2 AND project_name=$3',[req.user.id,responsibleId,project])).rows[0];
    if(!ok)return res.status(400).json({error:'El proyecto no está autorizado para este checador.'});
  }else{
    const ok=(await pool.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[responsibleId,project])).rows[0];
    if(!ok)return res.status(400).json({error:'Ese proyecto no está asignado al responsable seleccionado.'});
  }
  const client=await pool.connect();let receiptKey=null;
  try{
    await client.query('BEGIN');await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[responsibleId]);
    if(isChecker){
      const received=Number((await client.query('SELECT COALESCE(SUM(amount),0) AS n FROM checker_fund_transfers WHERE checker_user_id=$1',[req.user.id])).rows[0].n);
      const spent=Number((await client.query('SELECT COALESCE(SUM(amount),0) AS n FROM expenses WHERE checker_user_id=$1 AND deleted_at IS NULL',[req.user.id])).rows[0].n);
      const available=received-spent;
      if(amount>available+0.009)throw Object.assign(new Error('Fondos insuficientes. Tienes $'+Math.max(0,available).toFixed(2)+' disponibles.'),{status:409});
    }else if(movementType==='EGRESO'){
      const available=await responsibleAvailableBalance(client,responsibleId);
      if(amount>available+0.009)throw Object.assign(new Error('El saldo disponible del responsable es de $'+Math.max(0,available).toFixed(2)+'. No puedes gastar dinero ya entregado a checadores.'),{status:409});
    }
    if(req.file)receiptKey=await uploadObject(req.file,isChecker?'checker-'+req.user.id:movementType.toLowerCase()+'-'+responsibleId);
    const row=(await client.query("INSERT INTO expenses(responsible_user_id,project,expense_date,category,description,amount,payment_method,notes,receipt_path,movement_type,created_by_user_id,checker_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id",[responsibleId,project,b.expense_date,b.category,String(b.description).trim(),amount,b.payment_method||'',b.notes||'',receiptKey,movementType,req.user.id,isChecker?req.user.id:null])).rows[0];
    await client.query('COMMIT');
    await audit(req.user.id,isChecker?'GASTO_REGISTRADO_POR_CHECADOR':(movementType==='INGRESO'?'REGISTRAR_INGRESO':'REGISTRAR_EGRESO'),'expenses',row.id,'responsable='+responsibleId+'; checador='+(isChecker?req.user.id:'no')+'; monto='+amount);
    await syncNegativeBalanceNotifications(responsibleId);
    if(isChecker){
      try{await notifyAdmins('GASTO_CHECADOR','Gasto registrado por checador',req.user.name+' registró un gasto de $'+amount.toFixed(2)+' en '+project+'. El movimiento aparece en Finanzas de su responsable.','expenses',Number(row.id),'checker-expense:'+row.id);}
      catch(err){console.error('No se pudo notificar el gasto de checador:',err.message);}
    }
    res.status(201).json({ok:true,id:Number(row.id),movement_type:movementType,checker_user_id:isChecker?Number(req.user.id):null});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    if(receiptKey)await deleteObject(receiptKey);
    if(e.status)return res.status(e.status).json({error:e.message});
    throw e;
  }finally{client.release();}
}));
app.delete('/api/expenses/:id', auth, only('admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id),reason=String(req.body?.reason||'').trim();
  const row=(await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!row)return res.status(404).json({error:'Movimiento no encontrado o ya está en Eliminados.'});
  if(req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
  await pool.query('UPDATE expenses SET deleted_at=NOW(),deleted_by=$1,delete_reason=$2 WHERE id=$3',[req.user.id,reason||'Eliminado desde Finanzas',id]);
  await audit(req.user.id,'ENVIAR_MOVIMIENTO_A_PAPELERA','expenses',id,reason);
  await syncNegativeBalanceNotifications(Number(row.responsible_user_id));
  await notifyAdmins('MOVIMIENTO_A_PAPELERA','Movimiento financiero enviado a Eliminados',`${req.user.name} envió un ${row.movement_type==='INGRESO'?'ingreso':'gasto'} de $${Number(row.amount).toFixed(2)} a Eliminados. Se conservará durante 7 días. ${reason?`Motivo: ${reason}`:''}`,'expenses',id,`expense-trash:${id}:${Date.now()}`);
  res.json({ok:true,expires_in_days:7});
}));

function isoDateUTC(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}
function saturdayToFridayRange(dateString) {
  const [y,m,d] = String(dateString).slice(0,10).split('-').map(Number);
  const start = new Date(Date.UTC(y,m-1,d,12));
  const daysAfterSaturday = (start.getUTCDay()+1)%7; // Saturday 0, Sunday 1, Friday 6.
  start.setUTCDate(start.getUTCDate()-daysAfterSaturday);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate()+6);
  return { from: isoDateUTC(start), to: isoDateUTC(end) };
}
function mexicoTodayISO() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Mexico_City', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date());
  const val = Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return `${val.year}-${val.month}-${val.day}`;
}
app.get('/api/expenses/export.xlsx', auth, asyncRoute(async (req, res) => {
  if (!(req.user.role === 'admin' || req.user.role === 'responsable' || canViewAllExpenses(req.user))) {
    return res.status(403).json({ error: 'No tienes permiso para generar reportes de gastos.' });
  }
  const period = String(req.query.period || 'week').toLowerCase();
  if (!['week','all'].includes(period)) return res.status(400).json({ error: 'Selecciona semana actual o todas las semanas.' });
  const currentWeek = saturdayToFridayRange(mexicoTodayISO());
  // Load every movement through the closing Friday. listExpenseMovements applies the authenticated user's scope.
  // Historical rows before the selected week are needed to calculate the opening balance correctly.
  const rows = await listExpenseMovements(req.user, { to: currentWeek.to, responsible_user_id: req.query.responsible_user_id });
  let from = currentWeek.from;
  let to = currentWeek.to;
  let reportLabel = 'SEMANA ACTUAL';
  if (period === 'all') {
    reportLabel = 'TODAS LAS SEMANAS';
    if (rows.length) {
      const firstDate = rows.reduce((min, row) => row.expense_date < min ? row.expense_date : min, rows[0].expense_date);
      from = saturdayToFridayRange(firstDate).from;
    }
  }
  const globalScope = canViewAllExpenses(req.user);
  const globalReport = globalScope && !req.query.responsible_user_id;
  let responsibleSql = `SELECT id,name FROM users WHERE role='responsable' AND active=TRUE`;
  const responsibleArgs = [];
  if (!globalScope) {
    responsibleSql += ' AND id=$1';
    responsibleArgs.push(req.user.id);
  } else if (req.query.responsible_user_id) {
    const rid = Number(req.query.responsible_user_id);
    if (!Number.isInteger(rid) || rid <= 0) return res.status(400).json({ error: 'Responsable inválido.' });
    responsibleSql += ' AND id=$1';
    responsibleArgs.push(rid);
  }
  responsibleSql += ' ORDER BY name';
  const responsibles = (await pool.query(responsibleSql, responsibleArgs)).rows.map(u => ({ id: Number(u.id), name: u.name }));
  const input = JSON.stringify({ period, report_label: reportLabel, from, to, rows, responsibles, is_global: globalReport });
  const script = path.join(__dirname, 'scripts', 'export_expenses.py');
  const run = spawnSync('python3', [script], { input, encoding: 'utf8', env: process.env, maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
  if (run.status !== 0) { console.error(run.stderr || run.stdout); return res.status(500).json({ error: 'No fue posible generar el Excel de gastos.' }); }
  const filename = (run.stdout || '').trim().split('\n').pop();
  if (!filename || !fs.existsSync(filename)) return res.status(500).json({ error: 'No se generó el archivo Excel de gastos.' });
  const suffix = period === 'week' ? `SEMANA_${from}` : 'TODAS_LAS_SEMANAS';
  res.download(filename, `PERSONAL_COBANO_GASTOS_${suffix}.xlsx`, () => { try { fs.unlinkSync(filename); } catch {} });
}));
app.get('/api/receipts/:id', auth, asyncRoute(async (req, res) => {
  const expense = (await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NULL', [Number(req.params.id)])).rows[0];
  if (!expense || !expense.receipt_path) return res.status(404).json({ error: 'Comprobante no encontrado.' });
  const allowed = isAdmin(req.user) || (req.user.role==='checador' && req.user.can_register_expenses && Number(expense.checker_user_id)===Number(req.user.id)) || ((!!canDownloadReceipts(req.user) && canViewAllExpenses(req.user)) || Number(expense.responsible_user_id) === Number(req.user.id));
  if (!allowed) return res.status(403).json({ error: 'No tienes permiso para descargar este comprobante.' });
  const file = await getObject(expense.receipt_path);
  if (!file) return res.status(404).json({ error: 'El archivo ya no está disponible.' });
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', 'inline; filename="comprobante"');
  res.send(file.buffer);
}));
app.get('/api/files/:name', auth, asyncRoute(async (req, res) => {
  const name = path.basename(req.params.name);
  if (!['admin', 'personal_admin', 'responsable'].includes(req.user.role)) return res.status(403).end();
  const p = (await pool.query('SELECT id,responsible_user_id,photo_path FROM personnel WHERE photo_path=$1 AND deleted_at IS NULL', [name])).rows[0];
  if (!p) return res.status(404).json({ error: 'Archivo no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).end();
  const file = await getObject(name);
  if (!file) return res.status(404).end();
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.buffer);
}));

// Eliminados: soft-delete reversible durante siete días, con purga automática.
app.get('/api/trash', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  await purgeExpiredTrash();
  // Each query is independent and therefore uses the same $1 placeholder for a responsible's scope.
  // Reusing an accumulating parameter array here would bind $2/$3 in later queries and fail.
  const scoped = req.user.role === 'responsable';
  const ownerSql = alias => scoped ? ` AND ${alias}.responsible_user_id=$1` : '';
  const params = scoped ? [req.user.id] : [];
  const personnelSql=`SELECT p.id,'personnel' AS type,p.name AS title,COALESCE(p.project,'') AS subtitle,
    u.name AS responsible_name,p.deleted_at,p.delete_reason,p.photo_path AS file_path
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id WHERE p.deleted_at IS NOT NULL${ownerSql('p')}`;
  const attendanceSql=`SELECT a.id,'attendance' AS type,p.name AS title,
    CONCAT(TO_CHAR(a.attendance_date,'DD/MM/YYYY'),' · ',a.status,' · ',COALESCE(a.project,'')) AS subtitle,
    u.name AS responsible_name,a.deleted_at,a.delete_reason,NULL::text AS file_path
    FROM attendance a JOIN personnel p ON p.id=a.personnel_id JOIN users u ON u.id=a.responsible_user_id
    WHERE a.deleted_at IS NOT NULL${ownerSql('a')}`;
  const expenseSql=`SELECT e.id,'expenses' AS type,
    CONCAT(CASE WHEN e.movement_type='INGRESO' THEN 'Ingreso: ' ELSE 'Gasto: ' END,e.description) AS title,
    CONCAT(TO_CHAR(e.expense_date,'DD/MM/YYYY'),' · ',COALESCE(e.project,''),' · $',TO_CHAR(e.amount,'FM999999990.00')) AS subtitle,
    u.name AS responsible_name,e.deleted_at,e.delete_reason,e.receipt_path AS file_path
    FROM expenses e JOIN users u ON u.id=e.responsible_user_id WHERE e.deleted_at IS NOT NULL${ownerSql('e')}`;
  const [people,attendance,expenses]=await Promise.all([
    pool.query(personnelSql,params),pool.query(attendanceSql,params),pool.query(expenseSql,params)
  ]);
  const items=[...people.rows,...attendance.rows,...expenses.rows].map(x=>{
    const deletedAt=new Date(x.deleted_at),expiresAt=new Date(deletedAt.getTime()+TRASH_RETENTION_DAYS*86400000);
    return {...x,id:Number(x.id),deleted_at:deletedAt.toISOString(),expires_at:expiresAt.toISOString(),days_left:Math.max(0,Math.ceil((expiresAt.getTime()-Date.now())/86400000))};
  }).sort((a,b)=>new Date(b.deleted_at)-new Date(a.deleted_at));
  res.json({items,retention_days:TRASH_RETENTION_DAYS});
}));

app.post('/api/trash/:type/:id/restore', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const type=String(req.params.type),id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0||!['personnel','attendance','expenses'].includes(type))return res.status(400).json({error:'Elemento de papelera inválido.'});
  let row;
  if(type==='personnel'){
    const q=await pool.query("SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
    if(row)await pool.query(`UPDATE personnel SET active=COALESCE(deleted_previous_active,TRUE),deleted_previous_active=NULL,deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1`,[id]);
  }else if(type==='attendance'){
    const q=await pool.query("SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
    if(row){
      const person=(await pool.query('SELECT deleted_at FROM personnel WHERE id=$1',[row.personnel_id])).rows[0];
      if(!person||person.deleted_at)return res.status(409).json({error:'Primero restaura al trabajador; su registro permanece en Eliminados.'});
      const activeDuplicate=(await pool.query('SELECT id FROM attendance WHERE personnel_id=$1 AND attendance_date=$2 AND deleted_at IS NULL AND id<>$3',[row.personnel_id,row.attendance_date,id])).rows[0];
      if(activeDuplicate)return res.status(409).json({error:'Ya existe una asistencia activa para esa persona y fecha. Elimina o corrige primero el registro duplicado.'});
      await pool.query('UPDATE attendance SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1',[id]);
    }
  }else{
    const q=await pool.query("SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
    if(row)await pool.query('UPDATE expenses SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1',[id]);
  }
  if(!row)return res.status(404).json({error:'El elemento ya no está en Eliminados o venció el plazo de recuperación.'});
  await audit(req.user.id,'RESTAURAR_DESDE_PAPELERA',type,id);
  if(type==='expenses')await syncNegativeBalanceNotifications(Number(row.responsible_user_id));
  await notifyAdmins('RESTAURAR_DESDE_PAPELERA','Elemento restaurado',`${req.user.name} restauró un elemento de ${type} desde Eliminados.` ,type,id,`trash-restore:${type}:${id}:${Date.now()}`);
  res.json({ok:true});
}));

app.delete('/api/trash/:type/:id', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const type=String(req.params.type),id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0||!['personnel','attendance','expenses'].includes(type))return res.status(400).json({error:'Elemento de papelera inválido.'});
  let row;
  if(type==='personnel'){
    row=(await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
    if(row){
      const client=await pool.connect();
      try{await client.query('BEGIN');await client.query('DELETE FROM attendance WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel_status_periods WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel_transfers WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL',[id]);await client.query('COMMIT');}
      catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
      if(row.photo_path)await deleteObject(row.photo_path);
    }
  }else if(type==='attendance'){
    row=(await pool.query('SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
    if(row)await pool.query('DELETE FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL',[id]);
  }else{
    row=(await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
    if(row){await pool.query('DELETE FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL',[id]);if(row.receipt_path)await deleteObject(row.receipt_path);await syncNegativeBalanceNotifications(Number(row.responsible_user_id));}
  }
  if(!row)return res.status(404).json({error:'El elemento ya no está en Eliminados.'});
  await audit(req.user.id,'ELIMINAR_DEFINITIVAMENTE',type,id);
  await notifyAdmins('ELIMINACION_DEFINITIVA','Elemento eliminado definitivamente',`${req.user.name} eliminó definitivamente un elemento de ${type}.` ,type,id,`trash-hard-delete:${type}:${id}:${Date.now()}`);
  res.json({ok:true});
}));


app.get('/api/push/config', auth, only('admin','personal_admin'), (req,res)=>{
  res.json({ enabled: webPushReady, publicKey: webPushReady ? webPushPublicKey : '' });
});
app.post('/api/push/subscribe', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  if(!webPushReady)return res.status(503).json({error:'Las notificaciones push no están disponibles en este momento.'});
  const sub=req.body||{}, endpoint=String(sub.endpoint||'').trim();
  const p256dh=String(sub.keys?.p256dh||''), authKey=String(sub.keys?.auth||'');
  if(!endpoint.startsWith('https://')||endpoint.length>2048||!p256dh||!authKey||p256dh.length>512||authKey.length>256)
    return res.status(400).json({error:'La suscripción del dispositivo no es válida.'});
  const subscription={endpoint,expirationTime:sub.expirationTime??null,keys:{p256dh,auth:authKey}};
  await pool.query(`INSERT INTO push_subscriptions(user_id,endpoint,subscription,user_agent)
    VALUES($1,$2,$3::jsonb,$4)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=EXCLUDED.user_id,subscription=EXCLUDED.subscription,
      user_agent=EXCLUDED.user_agent,updated_at=NOW()`,
    [req.user.id,endpoint,JSON.stringify(subscription),String(req.get('user-agent')||'').slice(0,500)]);
  res.status(201).json({ok:true});
}));
app.post('/api/push/unsubscribe', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  const endpoint=String(req.body?.endpoint||'').trim();
  if(!endpoint)return res.status(400).json({error:'Falta identificar este dispositivo.'});
  await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2',[req.user.id,endpoint]);
  res.json({ok:true});
}));

app.get('/api/notifications',auth,asyncRoute(async(req,res)=>{
  if(!['admin','personal_admin'].includes(req.user.role)&&!(req.user.role==='checador'&&req.user.can_register_expenses))return res.status(403).json({error:'No tienes permiso para consultar avisos.'});
  const filter=req.user.role==='checador'?" AND type='FONDO_RECIBIDO'":"";
  const r=await pool.query("SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND resolved_at IS NULL"+filter+" ORDER BY created_at DESC LIMIT 50",[req.user.id]);
  res.json(r.rows.map(x=>({...x,id:Number(x.id),entity_id:x.entity_id?Number(x.entity_id):null})));
}));
app.patch('/api/notifications/:id/read',auth,asyncRoute(async(req,res)=>{
  if(['admin','personal_admin'].includes(req.user.role))await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2',[Number(req.params.id),req.user.id]);
  else if(req.user.role==='checador'&&req.user.can_register_expenses)await pool.query("UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2 AND type='FONDO_RECIBIDO'",[Number(req.params.id),req.user.id]);
  else return res.status(403).json({error:'No tienes permiso para marcar este aviso.'});
  res.json({ok:true});
}));
app.patch('/api/notifications/:id/resolve',auth,only('admin','personal_admin'),asyncRoute(async(req,res)=>{
  const id=Number(req.params.id);if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Aviso inválido.'});
  const r=await pool.query("UPDATE notifications SET resolved_at=COALESCE(resolved_at,NOW()),resolved_by=$2,read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2 AND resolved_at IS NULL RETURNING id",[id,req.user.id]);
  if(!r.rowCount)return res.status(404).json({error:'El aviso ya fue atendido o no pertenece a tu cuenta.'});
  await audit(req.user.id,'MARCAR_AVISO_ATENDIDO','notifications',id,'Atendido desde el panel administrativo');
  res.json({ok:true});
}));
app.post('/api/notifications/read-all', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE user_id=$1 AND resolved_at IS NULL',[req.user.id]);
  res.json({ok:true});
}));

// Excel export: filtered to the current user's permitted scope. Temporary files live only in /tmp.
app.get('/api/reports/export.xlsx', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const month = String(req.query.month || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date()).slice(0, 7));
  const period = String(req.query.period || 'month');
  if (!/^\d{4}-\d{2}$/.test(month) || !['month', 'q1', 'q2'].includes(period)) return res.status(400).json({ error: 'Mes o periodo inválido.' });
  const [yyyy, mm] = month.split('-').map(Number);
  if (mm < 1 || mm > 12) return res.status(400).json({ error: 'Mes inválido.' });
  const lastDay = new Date(yyyy, mm, 0).getDate();
  const startDay = period === 'q2' ? 16 : 1;
  const endDay = period === 'q1' ? 15 : lastDay;
  const dateFrom = `${month}-${String(startDay).padStart(2, '0')}`;
  const dateTo = `${month}-${String(endDay).padStart(2, '0')}`;
  let peopleSql = `SELECT p.id,p.name,p.project,p.responsible_user_id,p.active,p.terminated_on,u.name AS responsible_name FROM personnel p JOIN users u ON u.id=p.responsible_user_id WHERE p.deleted_at IS NULL AND (p.active=TRUE OR p.terminated_on BETWEEN $1 AND $2)`;
  const pArgs = [dateFrom,dateTo];
  if (req.user.role === 'responsable') { pArgs.push(req.user.id); peopleSql += ' AND p.responsible_user_id=$3'; }
  const people = (await pool.query(peopleSql + ' ORDER BY p.name', pArgs)).rows.map(p => ({ ...p, id: Number(p.id), responsible_user_id: Number(p.responsible_user_id), terminated_on:p.terminated_on?String(p.terminated_on).slice(0,10):null }));
  const aArgs = [dateFrom, dateTo];
  let attSql = 'SELECT a.personnel_id,a.attendance_date,a.entry_time,a.status,a.project FROM attendance a JOIN personnel p ON p.id=a.personnel_id WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL AND a.attendance_date >= $1 AND a.attendance_date <= $2';
  if (req.user.role === 'responsable') { aArgs.push(req.user.id); attSql += ' AND a.personnel_id IN (SELECT id FROM personnel WHERE responsible_user_id=$3)'; }
  const records = (await pool.query(attSql + ' ORDER BY a.attendance_date', aArgs)).rows.map(a => ({ ...a, personnel_id: Number(a.personnel_id), attendance_date: String(a.attendance_date).slice(0, 10), entry_time: a.entry_time ? String(a.entry_time).slice(0, 5) : null }));
  const perArgs=[dateFrom,dateTo];
  let periodSql=`SELECT sp.personnel_id,sp.status,sp.start_date,sp.end_date FROM personnel_status_periods sp WHERE sp.end_date >= $1 AND sp.start_date <= $2`;
  if(req.user.role==='responsable'){perArgs.push(req.user.id);periodSql+=` AND EXISTS(SELECT 1 FROM personnel p WHERE p.id=sp.personnel_id AND p.responsible_user_id=$3)`;}
  const periods=(await pool.query(periodSql,perArgs)).rows.map(x=>({...x,personnel_id:Number(x.personnel_id),start_date:String(x.start_date).slice(0,10),end_date:String(x.end_date).slice(0,10)}));
  const input = JSON.stringify({ month, period, people, records, periods });
  const script = path.join(__dirname, 'scripts', 'export_excel.py');
  const run = spawnSync('python3', [script], { input, encoding: 'utf8', env: { ...process.env, EXPORT_DIR }, maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
  if (run.status !== 0) { console.error(run.stderr || run.stdout); return res.status(500).json({ error: 'No fue posible generar el Excel.' }); }
  const filename = (run.stdout || '').trim().split('\n').pop();
  if (!filename || !fs.existsSync(filename)) return res.status(500).json({ error: 'No se generó el archivo Excel.' });
  res.download(filename, `PERSONAL_COBANO_ASISTENCIA_${month}_${period.toUpperCase()}.xlsx`, () => { try { fs.unlinkSync(filename); } catch {} });
}));

app.get('/api/dashboard', auth, asyncRoute(async (req, res) => {
  let peopleCount = 0, attendanceToday = 0;
  const today=mexicoTodayISO();
  if (req.user.role === 'responsable') {
    peopleCount = Number((await pool.query(`SELECT COUNT(*) AS c FROM personnel p WHERE p.deleted_at IS NULL AND p.active=TRUE AND p.responsible_user_id=$1
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$2 AND sp.end_date>=$2)`, [req.user.id,today])).rows[0].c);
    attendanceToday = Number((await pool.query("SELECT COUNT(*) AS c FROM attendance WHERE deleted_at IS NULL AND attendance_date=$2::date AND responsible_user_id=$1 AND status IN ('ASISTENCIA','RETARDO')", [req.user.id,today])).rows[0].c);
  } else if (['admin', 'personal_admin'].includes(req.user.role)) {
    peopleCount = Number((await pool.query(`SELECT COUNT(*) AS c FROM personnel p WHERE p.deleted_at IS NULL AND p.active=TRUE
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$1 AND sp.end_date>=$1)`,[today])).rows[0].c);
    attendanceToday = Number((await pool.query("SELECT COUNT(*) AS c FROM attendance WHERE deleted_at IS NULL AND attendance_date=$1::date AND status IN ('ASISTENCIA','RETARDO')", [today])).rows[0].c);
  } else if (req.user.role === 'checador') {
    peopleCount = Number((await pool.query(`SELECT COUNT(DISTINCT p.id) AS c FROM personnel p
      JOIN user_project_assignments upa ON upa.responsible_user_id=p.responsible_user_id AND upa.project_name=p.project
      WHERE upa.user_id=$1 AND p.deleted_at IS NULL AND p.active=TRUE
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$2 AND sp.end_date>=$2)`,[req.user.id,today])).rows[0].c);
    attendanceToday = Number((await pool.query(`SELECT COUNT(*) AS c FROM attendance a
      JOIN user_project_assignments upa ON upa.responsible_user_id=a.responsible_user_id AND upa.project_name=a.project
      WHERE upa.user_id=$1 AND a.deleted_at IS NULL AND a.attendance_date=$2::date AND a.status IN ('ASISTENCIA','RETARDO')`,[req.user.id,today])).rows[0].c);
  }
  const alertsRole=['admin','personal_admin'].includes(req.user.role);
  const checkerFundsRole=req.user.role==='checador'&&!!req.user.can_register_expenses;
  let negativeBalanceAlerts=[];
  if(alertsRole) negativeBalanceAlerts=await syncNegativeBalanceNotifications(null);
  let notifications=[];
  if(alertsRole){
    notifications=(await pool.query(`SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 12`,[req.user.id])).rows.map(x=>({...x,id:Number(x.id)}));
  }else if(checkerFundsRole){
    notifications=(await pool.query(`SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND type='FONDO_RECIBIDO' AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 12`,[req.user.id])).rows.map(x=>({...x,id:Number(x.id)}));
  }
  const unreadNotifications=notifications.filter(x=>!x.read_at).length;
  // The non-alert dashboard may show financial facts only within the user's own authorized scope.
  let expenseSummary=null;
  if(req.user.role==='responsable'){
    const sums=(await pool.query("SELECT COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE 0 END),0)::numeric AS income,COALESCE(SUM(CASE WHEN movement_type='EGRESO' AND checker_user_id IS NULL THEN amount ELSE 0 END),0)::numeric AS direct_egress FROM expenses WHERE responsible_user_id=$1 AND deleted_at IS NULL",[req.user.id])).rows[0];
    const assigned=Number((await pool.query('SELECT COALESCE(SUM(amount),0) AS n FROM checker_fund_transfers WHERE responsible_user_id=$1',[req.user.id])).rows[0].n);
    expenseSummary={income:Number(sums.income),egress:Number(sums.direct_egress)+assigned,balance:Number(sums.income)-Number(sums.direct_egress)-assigned};
  }else if(req.user.role==='checador'&&checkerFundsRole){
    const sums=(await pool.query("SELECT COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE checker_user_id=$1),0)::numeric AS income,COALESCE((SELECT SUM(amount) FROM expenses WHERE checker_user_id=$1 AND deleted_at IS NULL),0)::numeric AS egress",[req.user.id])).rows[0];
    expenseSummary={income:Number(sums.income),egress:Number(sums.egress),balance:Number(sums.income)-Number(sums.egress)};
  }else if(req.user.role==='consulta'&&canViewAllExpenses(req.user)){
    const sums=(await pool.query("SELECT COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE 0 END),0)::numeric AS income,COALESCE(SUM(CASE WHEN movement_type='EGRESO' THEN amount ELSE 0 END),0)::numeric AS egress,COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE -amount END),0)::numeric AS balance FROM expenses WHERE deleted_at IS NULL")).rows[0];
    expenseSummary={income:Number(sums.income),egress:Number(sums.egress),balance:Number(sums.balance)};
  }
  res.json({ peopleCount, attendanceToday, notifications, unreadNotifications, negativeBalanceAlerts, expenseSummary, canSeeAlerts:alertsRole, canSeeCheckerFunds:checkerFundsRole });
}));
app.get('/api/dashboard/active-personnel', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const today=mexicoTodayISO(),args=[today];
  let sql=`SELECT p.id,p.name,p.project,p.position,p.responsible_user_id,u.name AS responsible_name
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id
    WHERE p.deleted_at IS NULL AND p.active=TRUE AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$1 AND sp.end_date>=$1)`;
  if(req.user.role==='responsable'){args.push(req.user.id);sql+=` AND p.responsible_user_id=$${args.length}`;}
  if(req.query.project){args.push(String(req.query.project));sql+=` AND COALESCE(p.project,'')=$${args.length}`;}
  sql+=' ORDER BY p.project,p.name';
  const rows=(await pool.query(sql,args)).rows.map(x=>({...x,id:Number(x.id),responsible_user_id:Number(x.responsible_user_id)}));
  const projects=[...new Set(rows.map(x=>String(x.project||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  res.json({date:today,people:rows,projects});
}));
app.get('/api/audit', auth, only('admin'), asyncRoute(async (req, res) => {
  const r = await pool.query('SELECT a.*,u.name AS user_name FROM audit_log a JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200');
  res.json(r.rows);
}));

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
  res.status(500).json({ error: 'Ocurrió un error en el servidor. Inténtalo nuevamente.' });
});

async function start() {
  console.log('Verificando conexión PostgreSQL con certificado TLS validado...');
  await pool.query('SELECT 1');
  console.log('Conexión PostgreSQL verificada. Aplicando esquema...');
  await pool.query(SCHEMA);
  await initializeWebPush();
  console.log('Notificaciones push listas para Administrador general y Administrador de personal.');
  console.log('Esquema PostgreSQL listo. Revisando elementos vencidos en Eliminados...');
  await purgeExpiredTrash();
  const trashTimer=setInterval(()=>purgeExpiredTrash().catch(err=>console.error('Error al vaciar la papelera:',err.message)),60*60*1000);
  trashTimer.unref?.();
  console.log('Papelera automática configurada: retención de 7 días.');
  console.log('Verificando almacenamiento privado...');
  await ensureStorageBucket();
  console.log('Almacenamiento privado verificado. Preparando administrador...');
  const existing = await pool.query('SELECT id FROM users LIMIT 1');
  if (!existing.rows[0]) {
    const name = process.env.ADMIN_NAME || 'Administrador CÓBANO';
    const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.ADMIN_PASSWORD || '');
    if (!email || password.length < 12) throw new Error('Configura ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 12 caracteres) en las variables de entorno.');
    await pool.query(
      "INSERT INTO users(name,email,password_hash,role,can_view_all_expenses,can_download_receipts,can_approve_expenses) VALUES($1,$2,$3,'admin',TRUE,TRUE,TRUE)",
      [name, email, bcrypt.hashSync(password, 12)]
    );
    console.log(`Administrador inicial creado: ${email}`);
  }
  app.listen(PORT, '0.0.0.0', () => console.log(`PERSONAL CÓBANO disponible en el puerto ${PORT}`));
}
start().catch(err => {
  console.error('No se pudo iniciar PERSONAL CÓBANO:', err.message);
  if (err.code) console.error('Código de error:', err.code);
  if (err.stack) console.error(err.stack);
  process.exit(1);
});
+Math.max(0,available).toFixed(2)+'.'),{status:409});
    transferRow=(await client.query(`
      INSERT INTO checker_fund_transfers(responsible_user_id,checker_user_id,project,transfer_date,amount,description,created_by_user_id)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      RETURNING id,transfer_date,project,amount,description
    `,[ownerId,checkerId,project,transferDate,amount,description,req.user.id])).rows[0];
    const formatted=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(transferRow.amount));
    const notificationMessage=ownerName+' te entregó '+formatted+' para el proyecto '+project+'.'+(description?' Concepto: '+description+'.':'');
    await client.query(`
      INSERT INTO notifications(user_id,type,title,message,entity,entity_id,dedupe_key)
      VALUES($1,'FONDO_RECIBIDO',$2,$3,'checker_fund_transfers',$4,$5)
    `,[checkerId,'Recibiste fondos de tu responsable',notificationMessage,Number(transferRow.id),'checker-fund-transfer:'+transferRow.id]);
    await client.query('COMMIT');
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    if(e.status)return res.status(e.status).json({error:e.message});
    throw e;
  }finally{client.release();}

  await audit(req.user.id,'ENTREGAR_FONDOS_CHECADOR','checker_fund_transfers',Number(transferRow.id),
    'checador='+checkerId+'; proyecto='+project+'; monto='+Number(transferRow.amount).toFixed(2));
  await syncNegativeBalanceNotifications(ownerId);
  try{
    const formatted=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(transferRow.amount));
    await notifyAdmins('FONDO_ENTREGADO_CHECADOR','Fondos entregados a un checador',
      ownerName+' entregó '+formatted+' a '+checkerName+' para el proyecto '+project+'.',
      'checker_fund_transfers',Number(transferRow.id),'checker-fund-transfer:'+transferRow.id);
  }catch(e){console.error('No se pudo crear el aviso administrativo de fondos entregados:',e.message);}
  res.status(201).json({
    ok:true,id:Number(transferRow.id),checker_user_id:checkerId,checker_name:checkerName,
    transfer_date:String(transferRow.transfer_date).slice(0,10),project,amount:Number(transferRow.amount)
  });
}));

// Cash movements: incomes and expenses share a ledger. Authorization is always enforced server-side.
async function listExpenseMovements(user, filters = {}) {
  let sql = "SELECT e.id,e.responsible_user_id,e.project,e.expense_date,e.category,e.description,e.amount,e.payment_method,e.notes,e.receipt_path,e.movement_type,e.checker_user_id,u.name AS responsible_name,c.name AS checker_name FROM expenses e JOIN users u ON u.id=e.responsible_user_id LEFT JOIN users c ON c.id=e.checker_user_id WHERE e.deleted_at IS NULL";
  const args=[];
  if(user.role==='checador'){
    if(!user.can_register_expenses)throw Object.assign(new Error('El administrador no ha autorizado los gastos.'),{status:403});
    args.push(user.id);sql+=' AND e.checker_user_id=$'+args.length;
  }else if(!canViewAllExpenses(user)){
    args.push(user.id);sql+=' AND e.responsible_user_id=$'+args.length;
  }else if(filters.responsible_user_id){
    const rid=Number(filters.responsible_user_id);if(!Number.isInteger(rid)||rid<=0)throw new Error('Responsable inválido.');
    args.push(rid);sql+=' AND e.responsible_user_id=$'+args.length;
  }
  if(filters.from){args.push(filters.from);sql+=' AND e.expense_date >= $'+args.length;}
  if(filters.to){args.push(filters.to);sql+=' AND e.expense_date <= $'+args.length;}
  if(filters.movement_type&&['INGRESO','EGRESO'].includes(filters.movement_type)){args.push(filters.movement_type);sql+=' AND e.movement_type=$'+args.length;}
  sql+=' ORDER BY e.expense_date DESC,e.id DESC';
  const r=await pool.query(sql,args);
  return r.rows.map(x=>({...x,id:Number(x.id),responsible_user_id:Number(x.responsible_user_id),amount:Number(x.amount),checker_user_id:x.checker_user_id==null?null:Number(x.checker_user_id),expense_date:String(x.expense_date).slice(0,10),movement_type:x.movement_type||'EGRESO',receipt_url:x.receipt_path?'/api/receipts/'+x.id:null}));
}
app.get('/api/expenses', auth, asyncRoute(async (req, res) => {
  const rows = await listExpenseMovements(req.user, {
    from: req.query.from, to: req.query.to,
    responsible_user_id: req.query.responsible_user_id,
    movement_type: req.query.movement_type
  });
  res.json(rows);
}));
app.post('/api/expenses',auth,only('admin','responsable','checador'),upload.single('receipt'),asyncRoute(async(req,res)=>{
  const b=req.body||{},isChecker=req.user.role==='checador';
  if(isChecker&&!req.user.can_register_expenses)return res.status(403).json({error:'El administrador no ha autorizado los gastos.'});
  const amount=Number(b.amount),movementType=isChecker?'EGRESO':String(b.movement_type||'EGRESO').toUpperCase();
  if(!['INGRESO','EGRESO'].includes(movementType))return res.status(400).json({error:'Tipo de movimiento inválido.'});
  if(!b.expense_date||!b.category||!b.description||!Number.isFinite(amount)||amount<=0)return res.status(400).json({error:'Completa fecha, categoría, descripción e importe mayor que cero.'});
  let responsibleId=Number(req.user.id);
  if(isChecker){responsibleId=Number(req.user.checker_owner_id||0);if(!responsibleId)return res.status(403).json({error:'Esta cuenta no tiene un responsable asignado.'});}
  else if(req.user.role==='admin'&&b.responsible_user_id){
    responsibleId=Number(b.responsible_user_id);const target=(await pool.query('SELECT id,role,active FROM users WHERE id=$1',[responsibleId])).rows[0];
    if(!target||!target.active||target.role!=='responsable')return res.status(400).json({error:'Selecciona un responsable activo.'});
  }
  const project=String(b.project||'').trim();if(!project)return res.status(400).json({error:'Selecciona un proyecto asignado a tu cuenta.'});
  if(isChecker){
    const ok=(await pool.query('SELECT 1 FROM user_project_assignments WHERE user_id=$1 AND responsible_user_id=$2 AND project_name=$3',[req.user.id,responsibleId,project])).rows[0];
    if(!ok)return res.status(400).json({error:'El proyecto no está autorizado para este checador.'});
  }else{
    const ok=(await pool.query('SELECT 1 FROM responsible_projects WHERE responsible_user_id=$1 AND project_name=$2 AND active=TRUE',[responsibleId,project])).rows[0];
    if(!ok)return res.status(400).json({error:'Ese proyecto no está asignado al responsable seleccionado.'});
  }
  const client=await pool.connect();let receiptKey=null;
  try{
    await client.query('BEGIN');await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[responsibleId]);
    if(isChecker){
      const received=Number((await client.query('SELECT COALESCE(SUM(amount),0) AS n FROM checker_fund_transfers WHERE checker_user_id=$1',[req.user.id])).rows[0].n);
      const spent=Number((await client.query('SELECT COALESCE(SUM(amount),0) AS n FROM expenses WHERE checker_user_id=$1 AND deleted_at IS NULL',[req.user.id])).rows[0].n);
      const available=received-spent;
      if(amount>available+0.009)throw Object.assign(new Error('Fondos insuficientes. Tienes $'+Math.max(0,available).toFixed(2)+' disponibles.'),{status:409});
    }else if(movementType==='EGRESO'){
      const available=await responsibleAvailableBalance(client,responsibleId);
      if(amount>available+0.009)throw Object.assign(new Error('El saldo disponible del responsable es de $'+Math.max(0,available).toFixed(2)+'. No puedes gastar dinero ya entregado a checadores.'),{status:409});
    }
    if(req.file)receiptKey=await uploadObject(req.file,isChecker?'checker-'+req.user.id:movementType.toLowerCase()+'-'+responsibleId);
    const row=(await client.query("INSERT INTO expenses(responsible_user_id,project,expense_date,category,description,amount,payment_method,notes,receipt_path,movement_type,created_by_user_id,checker_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id",[responsibleId,project,b.expense_date,b.category,String(b.description).trim(),amount,b.payment_method||'',b.notes||'',receiptKey,movementType,req.user.id,isChecker?req.user.id:null])).rows[0];
    await client.query('COMMIT');
    await audit(req.user.id,isChecker?'GASTO_REGISTRADO_POR_CHECADOR':(movementType==='INGRESO'?'REGISTRAR_INGRESO':'REGISTRAR_EGRESO'),'expenses',row.id,'responsable='+responsibleId+'; checador='+(isChecker?req.user.id:'no')+'; monto='+amount);
    await syncNegativeBalanceNotifications(responsibleId);
    if(isChecker){
      try{await notifyAdmins('GASTO_CHECADOR','Gasto registrado por checador',req.user.name+' registró un gasto de $'+amount.toFixed(2)+' en '+project+'. El movimiento aparece en Finanzas de su responsable.','expenses',Number(row.id),'checker-expense:'+row.id);}
      catch(err){console.error('No se pudo notificar el gasto de checador:',err.message);}
    }
    res.status(201).json({ok:true,id:Number(row.id),movement_type:movementType,checker_user_id:isChecker?Number(req.user.id):null});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    if(receiptKey)await deleteObject(receiptKey);
    if(e.status)return res.status(e.status).json({error:e.message});
    throw e;
  }finally{client.release();}
}));
app.delete('/api/expenses/:id', auth, only('admin','responsable'), asyncRoute(async(req,res)=>{
  const id=Number(req.params.id),reason=String(req.body?.reason||'').trim();
  const row=(await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!row)return res.status(404).json({error:'Movimiento no encontrado o ya está en Eliminados.'});
  if(req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
  await pool.query('UPDATE expenses SET deleted_at=NOW(),deleted_by=$1,delete_reason=$2 WHERE id=$3',[req.user.id,reason||'Eliminado desde Finanzas',id]);
  await audit(req.user.id,'ENVIAR_MOVIMIENTO_A_PAPELERA','expenses',id,reason);
  await syncNegativeBalanceNotifications(Number(row.responsible_user_id));
  await notifyAdmins('MOVIMIENTO_A_PAPELERA','Movimiento financiero enviado a Eliminados',`${req.user.name} envió un ${row.movement_type==='INGRESO'?'ingreso':'gasto'} de $${Number(row.amount).toFixed(2)} a Eliminados. Se conservará durante 7 días. ${reason?`Motivo: ${reason}`:''}`,'expenses',id,`expense-trash:${id}:${Date.now()}`);
  res.json({ok:true,expires_in_days:7});
}));

function isoDateUTC(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
}
function saturdayToFridayRange(dateString) {
  const [y,m,d] = String(dateString).slice(0,10).split('-').map(Number);
  const start = new Date(Date.UTC(y,m-1,d,12));
  const daysAfterSaturday = (start.getUTCDay()+1)%7; // Saturday 0, Sunday 1, Friday 6.
  start.setUTCDate(start.getUTCDate()-daysAfterSaturday);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate()+6);
  return { from: isoDateUTC(start), to: isoDateUTC(end) };
}
function mexicoTodayISO() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Mexico_City', year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date());
  const val = Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return `${val.year}-${val.month}-${val.day}`;
}
app.get('/api/expenses/export.xlsx', auth, asyncRoute(async (req, res) => {
  if (!(req.user.role === 'admin' || req.user.role === 'responsable' || canViewAllExpenses(req.user))) {
    return res.status(403).json({ error: 'No tienes permiso para generar reportes de gastos.' });
  }
  const period = String(req.query.period || 'week').toLowerCase();
  if (!['week','all'].includes(period)) return res.status(400).json({ error: 'Selecciona semana actual o todas las semanas.' });
  const currentWeek = saturdayToFridayRange(mexicoTodayISO());
  // Load every movement through the closing Friday. listExpenseMovements applies the authenticated user's scope.
  // Historical rows before the selected week are needed to calculate the opening balance correctly.
  const rows = await listExpenseMovements(req.user, { to: currentWeek.to, responsible_user_id: req.query.responsible_user_id });
  let from = currentWeek.from;
  let to = currentWeek.to;
  let reportLabel = 'SEMANA ACTUAL';
  if (period === 'all') {
    reportLabel = 'TODAS LAS SEMANAS';
    if (rows.length) {
      const firstDate = rows.reduce((min, row) => row.expense_date < min ? row.expense_date : min, rows[0].expense_date);
      from = saturdayToFridayRange(firstDate).from;
    }
  }
  const globalScope = canViewAllExpenses(req.user);
  const globalReport = globalScope && !req.query.responsible_user_id;
  let responsibleSql = `SELECT id,name FROM users WHERE role='responsable' AND active=TRUE`;
  const responsibleArgs = [];
  if (!globalScope) {
    responsibleSql += ' AND id=$1';
    responsibleArgs.push(req.user.id);
  } else if (req.query.responsible_user_id) {
    const rid = Number(req.query.responsible_user_id);
    if (!Number.isInteger(rid) || rid <= 0) return res.status(400).json({ error: 'Responsable inválido.' });
    responsibleSql += ' AND id=$1';
    responsibleArgs.push(rid);
  }
  responsibleSql += ' ORDER BY name';
  const responsibles = (await pool.query(responsibleSql, responsibleArgs)).rows.map(u => ({ id: Number(u.id), name: u.name }));
  const input = JSON.stringify({ period, report_label: reportLabel, from, to, rows, responsibles, is_global: globalReport });
  const script = path.join(__dirname, 'scripts', 'export_expenses.py');
  const run = spawnSync('python3', [script], { input, encoding: 'utf8', env: process.env, maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
  if (run.status !== 0) { console.error(run.stderr || run.stdout); return res.status(500).json({ error: 'No fue posible generar el Excel de gastos.' }); }
  const filename = (run.stdout || '').trim().split('\n').pop();
  if (!filename || !fs.existsSync(filename)) return res.status(500).json({ error: 'No se generó el archivo Excel de gastos.' });
  const suffix = period === 'week' ? `SEMANA_${from}` : 'TODAS_LAS_SEMANAS';
  res.download(filename, `PERSONAL_COBANO_GASTOS_${suffix}.xlsx`, () => { try { fs.unlinkSync(filename); } catch {} });
}));
app.get('/api/receipts/:id', auth, asyncRoute(async (req, res) => {
  const expense = (await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NULL', [Number(req.params.id)])).rows[0];
  if (!expense || !expense.receipt_path) return res.status(404).json({ error: 'Comprobante no encontrado.' });
  const allowed = isAdmin(req.user) || (req.user.role==='checador' && req.user.can_register_expenses && Number(expense.checker_user_id)===Number(req.user.id)) || ((!!canDownloadReceipts(req.user) && canViewAllExpenses(req.user)) || Number(expense.responsible_user_id) === Number(req.user.id));
  if (!allowed) return res.status(403).json({ error: 'No tienes permiso para descargar este comprobante.' });
  const file = await getObject(expense.receipt_path);
  if (!file) return res.status(404).json({ error: 'El archivo ya no está disponible.' });
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', 'inline; filename="comprobante"');
  res.send(file.buffer);
}));
app.get('/api/files/:name', auth, asyncRoute(async (req, res) => {
  const name = path.basename(req.params.name);
  if (!['admin', 'personal_admin', 'responsable'].includes(req.user.role)) return res.status(403).end();
  const p = (await pool.query('SELECT id,responsible_user_id,photo_path FROM personnel WHERE photo_path=$1 AND deleted_at IS NULL', [name])).rows[0];
  if (!p) return res.status(404).json({ error: 'Archivo no encontrado.' });
  if (req.user.role === 'responsable' && Number(p.responsible_user_id) !== Number(req.user.id)) return res.status(403).end();
  const file = await getObject(name);
  if (!file) return res.status(404).end();
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.buffer);
}));

// Eliminados: soft-delete reversible durante siete días, con purga automática.
app.get('/api/trash', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  await purgeExpiredTrash();
  // Each query is independent and therefore uses the same $1 placeholder for a responsible's scope.
  // Reusing an accumulating parameter array here would bind $2/$3 in later queries and fail.
  const scoped = req.user.role === 'responsable';
  const ownerSql = alias => scoped ? ` AND ${alias}.responsible_user_id=$1` : '';
  const params = scoped ? [req.user.id] : [];
  const personnelSql=`SELECT p.id,'personnel' AS type,p.name AS title,COALESCE(p.project,'') AS subtitle,
    u.name AS responsible_name,p.deleted_at,p.delete_reason,p.photo_path AS file_path
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id WHERE p.deleted_at IS NOT NULL${ownerSql('p')}`;
  const attendanceSql=`SELECT a.id,'attendance' AS type,p.name AS title,
    CONCAT(TO_CHAR(a.attendance_date,'DD/MM/YYYY'),' · ',a.status,' · ',COALESCE(a.project,'')) AS subtitle,
    u.name AS responsible_name,a.deleted_at,a.delete_reason,NULL::text AS file_path
    FROM attendance a JOIN personnel p ON p.id=a.personnel_id JOIN users u ON u.id=a.responsible_user_id
    WHERE a.deleted_at IS NOT NULL${ownerSql('a')}`;
  const expenseSql=`SELECT e.id,'expenses' AS type,
    CONCAT(CASE WHEN e.movement_type='INGRESO' THEN 'Ingreso: ' ELSE 'Gasto: ' END,e.description) AS title,
    CONCAT(TO_CHAR(e.expense_date,'DD/MM/YYYY'),' · ',COALESCE(e.project,''),' · $',TO_CHAR(e.amount,'FM999999990.00')) AS subtitle,
    u.name AS responsible_name,e.deleted_at,e.delete_reason,e.receipt_path AS file_path
    FROM expenses e JOIN users u ON u.id=e.responsible_user_id WHERE e.deleted_at IS NOT NULL${ownerSql('e')}`;
  const [people,attendance,expenses]=await Promise.all([
    pool.query(personnelSql,params),pool.query(attendanceSql,params),pool.query(expenseSql,params)
  ]);
  const items=[...people.rows,...attendance.rows,...expenses.rows].map(x=>{
    const deletedAt=new Date(x.deleted_at),expiresAt=new Date(deletedAt.getTime()+TRASH_RETENTION_DAYS*86400000);
    return {...x,id:Number(x.id),deleted_at:deletedAt.toISOString(),expires_at:expiresAt.toISOString(),days_left:Math.max(0,Math.ceil((expiresAt.getTime()-Date.now())/86400000))};
  }).sort((a,b)=>new Date(b.deleted_at)-new Date(a.deleted_at));
  res.json({items,retention_days:TRASH_RETENTION_DAYS});
}));

app.post('/api/trash/:type/:id/restore', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const type=String(req.params.type),id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0||!['personnel','attendance','expenses'].includes(type))return res.status(400).json({error:'Elemento de papelera inválido.'});
  let row;
  if(type==='personnel'){
    const q=await pool.query("SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
    if(row)await pool.query(`UPDATE personnel SET active=COALESCE(deleted_previous_active,TRUE),deleted_previous_active=NULL,deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1`,[id]);
  }else if(type==='attendance'){
    const q=await pool.query("SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
    if(row){
      const person=(await pool.query('SELECT deleted_at FROM personnel WHERE id=$1',[row.personnel_id])).rows[0];
      if(!person||person.deleted_at)return res.status(409).json({error:'Primero restaura al trabajador; su registro permanece en Eliminados.'});
      const activeDuplicate=(await pool.query('SELECT id FROM attendance WHERE personnel_id=$1 AND attendance_date=$2 AND deleted_at IS NULL AND id<>$3',[row.personnel_id,row.attendance_date,id])).rows[0];
      if(activeDuplicate)return res.status(409).json({error:'Ya existe una asistencia activa para esa persona y fecha. Elimina o corrige primero el registro duplicado.'});
      await pool.query('UPDATE attendance SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1',[id]);
    }
  }else{
    const q=await pool.query("SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL AND deleted_at > NOW() - INTERVAL '7 days'",[id]);row=q.rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
    if(row)await pool.query('UPDATE expenses SET deleted_at=NULL,deleted_by=NULL,delete_reason=NULL WHERE id=$1',[id]);
  }
  if(!row)return res.status(404).json({error:'El elemento ya no está en Eliminados o venció el plazo de recuperación.'});
  await audit(req.user.id,'RESTAURAR_DESDE_PAPELERA',type,id);
  if(type==='expenses')await syncNegativeBalanceNotifications(Number(row.responsible_user_id));
  await notifyAdmins('RESTAURAR_DESDE_PAPELERA','Elemento restaurado',`${req.user.name} restauró un elemento de ${type} desde Eliminados.` ,type,id,`trash-restore:${type}:${id}:${Date.now()}`);
  res.json({ok:true});
}));

app.delete('/api/trash/:type/:id', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const type=String(req.params.type),id=Number(req.params.id);
  if(!Number.isInteger(id)||id<=0||!['personnel','attendance','expenses'].includes(type))return res.status(400).json({error:'Elemento de papelera inválido.'});
  let row;
  if(type==='personnel'){
    row=(await pool.query('SELECT * FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este trabajador no pertenece a tu equipo.'});
    if(row){
      const client=await pool.connect();
      try{await client.query('BEGIN');await client.query('DELETE FROM attendance WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel_status_periods WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel_transfers WHERE personnel_id=$1',[id]);await client.query('DELETE FROM personnel WHERE id=$1 AND deleted_at IS NOT NULL',[id]);await client.query('COMMIT');}
      catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
      if(row.photo_path)await deleteObject(row.photo_path);
    }
  }else if(type==='attendance'){
    row=(await pool.query('SELECT * FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este registro no pertenece a tu equipo.'});
    if(row)await pool.query('DELETE FROM attendance WHERE id=$1 AND deleted_at IS NOT NULL',[id]);
  }else{
    row=(await pool.query('SELECT * FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL',[id])).rows[0];
    if(row&&req.user.role==='responsable'&&Number(row.responsible_user_id)!==Number(req.user.id))return res.status(403).json({error:'Este movimiento no pertenece a tu cuenta.'});
    if(row){await pool.query('DELETE FROM expenses WHERE id=$1 AND deleted_at IS NOT NULL',[id]);if(row.receipt_path)await deleteObject(row.receipt_path);await syncNegativeBalanceNotifications(Number(row.responsible_user_id));}
  }
  if(!row)return res.status(404).json({error:'El elemento ya no está en Eliminados.'});
  await audit(req.user.id,'ELIMINAR_DEFINITIVAMENTE',type,id);
  await notifyAdmins('ELIMINACION_DEFINITIVA','Elemento eliminado definitivamente',`${req.user.name} eliminó definitivamente un elemento de ${type}.` ,type,id,`trash-hard-delete:${type}:${id}:${Date.now()}`);
  res.json({ok:true});
}));


app.get('/api/push/config', auth, only('admin','personal_admin'), (req,res)=>{
  res.json({ enabled: webPushReady, publicKey: webPushReady ? webPushPublicKey : '' });
});
app.post('/api/push/subscribe', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  if(!webPushReady)return res.status(503).json({error:'Las notificaciones push no están disponibles en este momento.'});
  const sub=req.body||{}, endpoint=String(sub.endpoint||'').trim();
  const p256dh=String(sub.keys?.p256dh||''), authKey=String(sub.keys?.auth||'');
  if(!endpoint.startsWith('https://')||endpoint.length>2048||!p256dh||!authKey||p256dh.length>512||authKey.length>256)
    return res.status(400).json({error:'La suscripción del dispositivo no es válida.'});
  const subscription={endpoint,expirationTime:sub.expirationTime??null,keys:{p256dh,auth:authKey}};
  await pool.query(`INSERT INTO push_subscriptions(user_id,endpoint,subscription,user_agent)
    VALUES($1,$2,$3::jsonb,$4)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=EXCLUDED.user_id,subscription=EXCLUDED.subscription,
      user_agent=EXCLUDED.user_agent,updated_at=NOW()`,
    [req.user.id,endpoint,JSON.stringify(subscription),String(req.get('user-agent')||'').slice(0,500)]);
  res.status(201).json({ok:true});
}));
app.post('/api/push/unsubscribe', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  const endpoint=String(req.body?.endpoint||'').trim();
  if(!endpoint)return res.status(400).json({error:'Falta identificar este dispositivo.'});
  await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2',[req.user.id,endpoint]);
  res.json({ok:true});
}));

app.get('/api/notifications',auth,asyncRoute(async(req,res)=>{
  if(!['admin','personal_admin'].includes(req.user.role)&&!(req.user.role==='checador'&&req.user.can_register_expenses))return res.status(403).json({error:'No tienes permiso para consultar avisos.'});
  const filter=req.user.role==='checador'?" AND type='FONDO_RECIBIDO'":"";
  const r=await pool.query("SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND resolved_at IS NULL"+filter+" ORDER BY created_at DESC LIMIT 50",[req.user.id]);
  res.json(r.rows.map(x=>({...x,id:Number(x.id),entity_id:x.entity_id?Number(x.entity_id):null})));
}));
app.patch('/api/notifications/:id/read',auth,asyncRoute(async(req,res)=>{
  if(['admin','personal_admin'].includes(req.user.role))await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2',[Number(req.params.id),req.user.id]);
  else if(req.user.role==='checador'&&req.user.can_register_expenses)await pool.query("UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2 AND type='FONDO_RECIBIDO'",[Number(req.params.id),req.user.id]);
  else return res.status(403).json({error:'No tienes permiso para marcar este aviso.'});
  res.json({ok:true});
}));
app.patch('/api/notifications/:id/resolve',auth,only('admin','personal_admin'),asyncRoute(async(req,res)=>{
  const id=Number(req.params.id);if(!Number.isInteger(id)||id<=0)return res.status(400).json({error:'Aviso inválido.'});
  const r=await pool.query("UPDATE notifications SET resolved_at=COALESCE(resolved_at,NOW()),resolved_by=$2,read_at=COALESCE(read_at,NOW()) WHERE id=$1 AND user_id=$2 AND resolved_at IS NULL RETURNING id",[id,req.user.id]);
  if(!r.rowCount)return res.status(404).json({error:'El aviso ya fue atendido o no pertenece a tu cuenta.'});
  await audit(req.user.id,'MARCAR_AVISO_ATENDIDO','notifications',id,'Atendido desde el panel administrativo');
  res.json({ok:true});
}));
app.post('/api/notifications/read-all', auth, only('admin','personal_admin'), asyncRoute(async(req,res)=>{
  await pool.query('UPDATE notifications SET read_at=COALESCE(read_at,NOW()) WHERE user_id=$1 AND resolved_at IS NULL',[req.user.id]);
  res.json({ok:true});
}));

// Excel export: filtered to the current user's permitted scope. Temporary files live only in /tmp.
app.get('/api/reports/export.xlsx', auth, only('admin', 'personal_admin', 'responsable'), asyncRoute(async (req, res) => {
  const month = String(req.query.month || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date()).slice(0, 7));
  const period = String(req.query.period || 'month');
  if (!/^\d{4}-\d{2}$/.test(month) || !['month', 'q1', 'q2'].includes(period)) return res.status(400).json({ error: 'Mes o periodo inválido.' });
  const [yyyy, mm] = month.split('-').map(Number);
  if (mm < 1 || mm > 12) return res.status(400).json({ error: 'Mes inválido.' });
  const lastDay = new Date(yyyy, mm, 0).getDate();
  const startDay = period === 'q2' ? 16 : 1;
  const endDay = period === 'q1' ? 15 : lastDay;
  const dateFrom = `${month}-${String(startDay).padStart(2, '0')}`;
  const dateTo = `${month}-${String(endDay).padStart(2, '0')}`;
  let peopleSql = `SELECT p.id,p.name,p.project,p.responsible_user_id,p.active,p.terminated_on,u.name AS responsible_name FROM personnel p JOIN users u ON u.id=p.responsible_user_id WHERE p.deleted_at IS NULL AND (p.active=TRUE OR p.terminated_on BETWEEN $1 AND $2)`;
  const pArgs = [dateFrom,dateTo];
  if (req.user.role === 'responsable') { pArgs.push(req.user.id); peopleSql += ' AND p.responsible_user_id=$3'; }
  const people = (await pool.query(peopleSql + ' ORDER BY p.name', pArgs)).rows.map(p => ({ ...p, id: Number(p.id), responsible_user_id: Number(p.responsible_user_id), terminated_on:p.terminated_on?String(p.terminated_on).slice(0,10):null }));
  const aArgs = [dateFrom, dateTo];
  let attSql = 'SELECT a.personnel_id,a.attendance_date,a.entry_time,a.status,a.project FROM attendance a JOIN personnel p ON p.id=a.personnel_id WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL AND a.attendance_date >= $1 AND a.attendance_date <= $2';
  if (req.user.role === 'responsable') { aArgs.push(req.user.id); attSql += ' AND a.personnel_id IN (SELECT id FROM personnel WHERE responsible_user_id=$3)'; }
  const records = (await pool.query(attSql + ' ORDER BY a.attendance_date', aArgs)).rows.map(a => ({ ...a, personnel_id: Number(a.personnel_id), attendance_date: String(a.attendance_date).slice(0, 10), entry_time: a.entry_time ? String(a.entry_time).slice(0, 5) : null }));
  const perArgs=[dateFrom,dateTo];
  let periodSql=`SELECT sp.personnel_id,sp.status,sp.start_date,sp.end_date FROM personnel_status_periods sp WHERE sp.end_date >= $1 AND sp.start_date <= $2`;
  if(req.user.role==='responsable'){perArgs.push(req.user.id);periodSql+=` AND EXISTS(SELECT 1 FROM personnel p WHERE p.id=sp.personnel_id AND p.responsible_user_id=$3)`;}
  const periods=(await pool.query(periodSql,perArgs)).rows.map(x=>({...x,personnel_id:Number(x.personnel_id),start_date:String(x.start_date).slice(0,10),end_date:String(x.end_date).slice(0,10)}));
  const input = JSON.stringify({ month, period, people, records, periods });
  const script = path.join(__dirname, 'scripts', 'export_excel.py');
  const run = spawnSync('python3', [script], { input, encoding: 'utf8', env: { ...process.env, EXPORT_DIR }, maxBuffer: 15 * 1024 * 1024, timeout: 30000 });
  if (run.status !== 0) { console.error(run.stderr || run.stdout); return res.status(500).json({ error: 'No fue posible generar el Excel.' }); }
  const filename = (run.stdout || '').trim().split('\n').pop();
  if (!filename || !fs.existsSync(filename)) return res.status(500).json({ error: 'No se generó el archivo Excel.' });
  res.download(filename, `PERSONAL_COBANO_ASISTENCIA_${month}_${period.toUpperCase()}.xlsx`, () => { try { fs.unlinkSync(filename); } catch {} });
}));

app.get('/api/dashboard', auth, asyncRoute(async (req, res) => {
  let peopleCount = 0, attendanceToday = 0;
  const today=mexicoTodayISO();
  if (req.user.role === 'responsable') {
    peopleCount = Number((await pool.query(`SELECT COUNT(*) AS c FROM personnel p WHERE p.deleted_at IS NULL AND p.active=TRUE AND p.responsible_user_id=$1
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$2 AND sp.end_date>=$2)`, [req.user.id,today])).rows[0].c);
    attendanceToday = Number((await pool.query("SELECT COUNT(*) AS c FROM attendance WHERE deleted_at IS NULL AND attendance_date=$2::date AND responsible_user_id=$1 AND status IN ('ASISTENCIA','RETARDO')", [req.user.id,today])).rows[0].c);
  } else if (['admin', 'personal_admin'].includes(req.user.role)) {
    peopleCount = Number((await pool.query(`SELECT COUNT(*) AS c FROM personnel p WHERE p.deleted_at IS NULL AND p.active=TRUE
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$1 AND sp.end_date>=$1)`,[today])).rows[0].c);
    attendanceToday = Number((await pool.query("SELECT COUNT(*) AS c FROM attendance WHERE deleted_at IS NULL AND attendance_date=$1::date AND status IN ('ASISTENCIA','RETARDO')", [today])).rows[0].c);
  } else if (req.user.role === 'checador') {
    peopleCount = Number((await pool.query(`SELECT COUNT(DISTINCT p.id) AS c FROM personnel p
      JOIN user_project_assignments upa ON upa.responsible_user_id=p.responsible_user_id AND upa.project_name=p.project
      WHERE upa.user_id=$1 AND p.deleted_at IS NULL AND p.active=TRUE
      AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$2 AND sp.end_date>=$2)`,[req.user.id,today])).rows[0].c);
    attendanceToday = Number((await pool.query(`SELECT COUNT(*) AS c FROM attendance a
      JOIN user_project_assignments upa ON upa.responsible_user_id=a.responsible_user_id AND upa.project_name=a.project
      WHERE upa.user_id=$1 AND a.deleted_at IS NULL AND a.attendance_date=$2::date AND a.status IN ('ASISTENCIA','RETARDO')`,[req.user.id,today])).rows[0].c);
  }
  const alertsRole=['admin','personal_admin'].includes(req.user.role);
  const checkerFundsRole=req.user.role==='checador'&&!!req.user.can_register_expenses;
  let negativeBalanceAlerts=[];
  if(alertsRole) negativeBalanceAlerts=await syncNegativeBalanceNotifications(null);
  let notifications=[];
  if(alertsRole){
    notifications=(await pool.query(`SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 12`,[req.user.id])).rows.map(x=>({...x,id:Number(x.id)}));
  }else if(checkerFundsRole){
    notifications=(await pool.query(`SELECT id,type,title,message,entity,entity_id,created_at,read_at FROM notifications WHERE user_id=$1 AND type='FONDO_RECIBIDO' AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 12`,[req.user.id])).rows.map(x=>({...x,id:Number(x.id)}));
  }
  const unreadNotifications=notifications.filter(x=>!x.read_at).length;
  // The non-alert dashboard may show financial facts only within the user's own authorized scope.
  let expenseSummary=null;
  if(req.user.role==='responsable'){
    const sums=(await pool.query("SELECT COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE 0 END),0)::numeric AS income,COALESCE(SUM(CASE WHEN movement_type='EGRESO' AND checker_user_id IS NULL THEN amount ELSE 0 END),0)::numeric AS direct_egress FROM expenses WHERE responsible_user_id=$1 AND deleted_at IS NULL",[req.user.id])).rows[0];
    const assigned=Number((await pool.query('SELECT COALESCE(SUM(amount),0) AS n FROM checker_fund_transfers WHERE responsible_user_id=$1',[req.user.id])).rows[0].n);
    expenseSummary={income:Number(sums.income),egress:Number(sums.direct_egress)+assigned,balance:Number(sums.income)-Number(sums.direct_egress)-assigned};
  }else if(req.user.role==='checador'&&checkerFundsRole){
    const sums=(await pool.query("SELECT COALESCE((SELECT SUM(amount) FROM checker_fund_transfers WHERE checker_user_id=$1),0)::numeric AS income,COALESCE((SELECT SUM(amount) FROM expenses WHERE checker_user_id=$1 AND deleted_at IS NULL),0)::numeric AS egress",[req.user.id])).rows[0];
    expenseSummary={income:Number(sums.income),egress:Number(sums.egress),balance:Number(sums.income)-Number(sums.egress)};
  }else if(req.user.role==='consulta'&&canViewAllExpenses(req.user)){
    const sums=(await pool.query("SELECT COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE 0 END),0)::numeric AS income,COALESCE(SUM(CASE WHEN movement_type='EGRESO' THEN amount ELSE 0 END),0)::numeric AS egress,COALESCE(SUM(CASE WHEN movement_type='INGRESO' THEN amount ELSE -amount END),0)::numeric AS balance FROM expenses WHERE deleted_at IS NULL")).rows[0];
    expenseSummary={income:Number(sums.income),egress:Number(sums.egress),balance:Number(sums.balance)};
  }
  res.json({ peopleCount, attendanceToday, notifications, unreadNotifications, negativeBalanceAlerts, expenseSummary, canSeeAlerts:alertsRole, canSeeCheckerFunds:checkerFundsRole });
}));
app.get('/api/dashboard/active-personnel', auth, only('admin','personal_admin','responsable'), asyncRoute(async(req,res)=>{
  const today=mexicoTodayISO(),args=[today];
  let sql=`SELECT p.id,p.name,p.project,p.position,p.responsible_user_id,u.name AS responsible_name
    FROM personnel p JOIN users u ON u.id=p.responsible_user_id
    WHERE p.deleted_at IS NULL AND p.active=TRUE AND NOT EXISTS(SELECT 1 FROM personnel_status_periods sp WHERE sp.personnel_id=p.id AND sp.start_date<=$1 AND sp.end_date>=$1)`;
  if(req.user.role==='responsable'){args.push(req.user.id);sql+=` AND p.responsible_user_id=$${args.length}`;}
  if(req.query.project){args.push(String(req.query.project));sql+=` AND COALESCE(p.project,'')=$${args.length}`;}
  sql+=' ORDER BY p.project,p.name';
  const rows=(await pool.query(sql,args)).rows.map(x=>({...x,id:Number(x.id),responsible_user_id:Number(x.responsible_user_id)}));
  const projects=[...new Set(rows.map(x=>String(x.project||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  res.json({date:today,people:rows,projects});
}));
app.get('/api/audit', auth, only('admin'), asyncRoute(async (req, res) => {
  const r = await pool.query('SELECT a.*,u.name AS user_name FROM audit_log a JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200');
  res.json(r.rows);
}));

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
  res.status(500).json({ error: 'Ocurrió un error en el servidor. Inténtalo nuevamente.' });
});

async function start() {
  console.log('Verificando conexión PostgreSQL con certificado TLS validado...');
  await pool.query('SELECT 1');
  console.log('Conexión PostgreSQL verificada. Aplicando esquema...');
  await pool.query(SCHEMA);
  await initializeWebPush();
  console.log('Notificaciones push listas para Administrador general y Administrador de personal.');
  console.log('Esquema PostgreSQL listo. Revisando elementos vencidos en Eliminados...');
  await purgeExpiredTrash();
  const trashTimer=setInterval(()=>purgeExpiredTrash().catch(err=>console.error('Error al vaciar la papelera:',err.message)),60*60*1000);
  trashTimer.unref?.();
  console.log('Papelera automática configurada: retención de 7 días.');
  console.log('Verificando almacenamiento privado...');
  await ensureStorageBucket();
  console.log('Almacenamiento privado verificado. Preparando administrador...');
  const existing = await pool.query('SELECT id FROM users LIMIT 1');
  if (!existing.rows[0]) {
    const name = process.env.ADMIN_NAME || 'Administrador CÓBANO';
    const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.ADMIN_PASSWORD || '');
    if (!email || password.length < 12) throw new Error('Configura ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 12 caracteres) en las variables de entorno.');
    await pool.query(
      "INSERT INTO users(name,email,password_hash,role,can_view_all_expenses,can_download_receipts,can_approve_expenses) VALUES($1,$2,$3,'admin',TRUE,TRUE,TRUE)",
      [name, email, bcrypt.hashSync(password, 12)]
    );
    console.log(`Administrador inicial creado: ${email}`);
  }
  app.listen(PORT, '0.0.0.0', () => console.log(`PERSONAL CÓBANO disponible en el puerto ${PORT}`));
}
start().catch(err => {
  console.error('No se pudo iniciar PERSONAL CÓBANO:', err.message);
  if (err.code) console.error('Código de error:', err.code);
  if (err.stack) console.error(err.stack);
  process.exit(1);
});
