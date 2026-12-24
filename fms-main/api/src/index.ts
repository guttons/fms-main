import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import { BigQuery, TableSchema } from '@google-cloud/bigquery';
import crypto from 'crypto';
import zlib from 'zlib';
import authRouter from './auth';
import { pushService, StoredSubscription, PushNotificationPayload } from './pushService';
import tanksRouter from './routes/tanks';
import flightJobsRouter from './routes/flightJobs';
import equipmentRouter from './routes/equipment';
import staffRouter from './routes/staff';
import alertsRouter from './routes/alerts';
import vesselsRouter from './routes/vessels';
import masterDataRouter from './routes/masterData';
import schedulesRouter from './routes/schedules';
import shiftBriefingRouter from './routes/shiftBriefing';
import delayLogsRouter from './routes/delayLogs';
import financeRouter from './routes/finance';
import appSettingsRouter from './routes/appSettings';
import activityLogsRouter from './routes/activityLogs';
import { requireAuth, requireRole, createRateLimiter } from './middleware/auth';

// ─── Web Push VAPID initialization ───────────────────────────────────────────
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@macl.aero';

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  pushService.initVapid(VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT);
} else {
  console.warn('[Push] VAPID_PRIVATE_KEY not set in environment; Web Push notifications will remain disabled until configured.');
}

// ─── BigQuery client ─────────────────────────────────────────────────────────
const bigquery = new BigQuery({ projectId: 'macl-fms-496808' });

const DATASET_ID  = 'fms_data';
const TABLE_ID    = 'operations_log';
const FILLING_STATION_TABLE_ID = 'filling_station_log';
const REFUELER_LOADING_TABLE_ID = 'refueler_loading_log';

const PROJECT_ID  = 'macl-fms-496808';
const TABLE_REF   = `\`${PROJECT_ID}.${DATASET_ID}.${TABLE_ID}\``;
const FILLING_STATION_TABLE_REF = `\`${PROJECT_ID}.${DATASET_ID}.${FILLING_STATION_TABLE_ID}\``;
const REFUELER_LOADING_TABLE_REF = `\`${PROJECT_ID}.${DATASET_ID}.${REFUELER_LOADING_TABLE_ID}\``;

// ─── filling_station_log schema ──────────────────────────────────────────────
const FILLING_STATION_SCHEMA: TableSchema = {
  fields: [
    { name: 'id',             type: 'STRING',    mode: 'REQUIRED' },
    { name: 'station',        type: 'STRING',    mode: 'REQUIRED' }, // 'LFS' | 'AFS'
    { name: 'fuel_type',      type: 'STRING',    mode: 'REQUIRED' }, // 'Diesel' | 'Petrol' | 'Lube Oil' | 'Internal'
    { name: 'date',           type: 'DATE',      mode: 'REQUIRED' },
    { name: 'invoice_number', type: 'STRING',    mode: 'NULLABLE' },
    { name: 'vehicle_reg',    type: 'STRING',    mode: 'REQUIRED' },
    { name: 'driver_name',    type: 'STRING',    mode: 'NULLABLE' },
    { name: 'volume',         type: 'FLOAT64',   mode: 'REQUIRED' },
    { name: 'payment_mode',   type: 'STRING',    mode: 'NULLABLE' },
    { name: 'received_by',    type: 'STRING',    mode: 'NULLABLE' },
    { name: 'equipment_name', type: 'STRING',    mode: 'NULLABLE' },
    { name: 'operator_id',    type: 'STRING',    mode: 'NULLABLE' },
    { name: 'remarks',        type: 'STRING',    mode: 'NULLABLE' },
    { name: 'is_deleted',     type: 'BOOL',      mode: 'NULLABLE' },
    { name: 'created_at',     type: 'TIMESTAMP', mode: 'NULLABLE' },
    { name: 'updated_at',     type: 'TIMESTAMP', mode: 'NULLABLE' },
  ],
};

// ─── refueler_loading_log schema ─────────────────────────────────────────────
const REFUELER_LOADING_SCHEMA: TableSchema = {
  fields: [
    { name: 'id',                  type: 'STRING',    mode: 'REQUIRED' },
    { name: 'source_tank_id',      type: 'STRING',    mode: 'REQUIRED' },
    { name: 'vehicle_id',          type: 'STRING',    mode: 'REQUIRED' },
    { name: 'volume',              type: 'FLOAT64',   mode: 'REQUIRED' },
    { name: 'start_time',          type: 'STRING',    mode: 'NULLABLE' },
    { name: 'end_time',            type: 'STRING',    mode: 'NULLABLE' },
    { name: 'date',                type: 'DATE',      mode: 'REQUIRED' },
    { name: 'visual_check_passed', type: 'BOOL',      mode: 'REQUIRED' },
    { name: 'cwd_check_passed',    type: 'BOOL',      mode: 'REQUIRED' },
    { name: 'density',             type: 'FLOAT64',   mode: 'NULLABLE' },
    { name: 'temperature',         type: 'FLOAT64',   mode: 'NULLABLE' },
    { name: 'operator_name',       type: 'STRING',    mode: 'NULLABLE' },
    { name: 'supervisor_name',     type: 'STRING',    mode: 'NULLABLE' },
    { name: 'is_deleted',          type: 'BOOL',      mode: 'NULLABLE' },
    { name: 'created_at',          type: 'TIMESTAMP', mode: 'NULLABLE' },
    { name: 'updated_at',          type: 'TIMESTAMP', mode: 'NULLABLE' },
  ],
};

// ─── operations_log schema ───────────────────────────────────────────────────
const OPERATIONS_LOG_SCHEMA: TableSchema = {
  fields: [
    { name: 'id',                   type: 'STRING',    mode: 'REQUIRED' },
    { name: 'log_type',             type: 'STRING',    mode: 'REQUIRED'  }, // 'FLIGHT' | 'SEAPLANE'
    { name: 'flight_number',        type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'aircraft_reg',         type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'aircraft_type',        type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'stand',                type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'operator_id',          type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'vehicle_id',           type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'status',               type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'delivery_number',      type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'meter_open',           type: 'FLOAT64',   mode: 'NULLABLE'  },
    { name: 'meter_close',          type: 'FLOAT64',   mode: 'NULLABLE'  },
    { name: 'volume',               type: 'FLOAT64',   mode: 'NULLABLE'  },
    { name: 'panel_check',          type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'walk_around_check',    type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'appearance_check',     type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'water_check',          type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'timestamp_arrived',    type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_position',   type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_start',      type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_initial_end',type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_final_start',type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_final_end',  type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'timestamp_clearance',  type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'std',                  type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'tobt',                 type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'frt_airline',          type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'frt_aocc',             type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'frt_for',              type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'remarks',              type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'tactical_operator',    type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'route',                type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'co',                   type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'is_domestic',          type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'int_dom',              type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'airline',              type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'operational_date',     type: 'DATE',      mode: 'NULLABLE'  },
    { name: 'pit_number',           type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'is_adhoc',             type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'psi',                  type: 'FLOAT64',   mode: 'NULLABLE'  },
    { name: 'lpm',                  type: 'FLOAT64',   mode: 'NULLABLE'  },
    { name: 'officer',              type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'operator_name',        type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'destination',          type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'payment_type',         type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'signature_data_url',   type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'signer_name',          type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'signer_designation',   type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'signer_email',         type: 'STRING',    mode: 'NULLABLE'  },
    { name: 'signed_at',            type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'is_deleted',           type: 'BOOL',      mode: 'NULLABLE'  },
    { name: 'created_at',           type: 'TIMESTAMP', mode: 'NULLABLE'  },
    { name: 'updated_at',           type: 'TIMESTAMP', mode: 'NULLABLE'  },
  ],
};

// ─── Ensure dataset + table exist ────────────────────────────────────────────
async function ensureSchema(): Promise<void> {
  // Dataset
  const dataset = bigquery.dataset(DATASET_ID);
  const [datasetExists] = await dataset.exists();
  if (!datasetExists) {
    await dataset.create({ location: 'US' });
    console.log(`[BigQuery] Created dataset: ${DATASET_ID}`);
  }

  // Table
  const table = dataset.table(TABLE_ID);
  const [tableExists] = await table.exists();
  if (!tableExists) {
    await dataset.createTable(TABLE_ID, { schema: OPERATIONS_LOG_SCHEMA });
    console.log(`[BigQuery] Created table: ${DATASET_ID}.${TABLE_ID}`);
  } else {
    try {
      await bigquery.query({
        query: `ALTER TABLE \`${DATASET_ID}.${TABLE_ID}\`
          ADD COLUMN IF NOT EXISTS std STRING,
          ADD COLUMN IF NOT EXISTS tobt STRING,
          ADD COLUMN IF NOT EXISTS frt_airline STRING,
          ADD COLUMN IF NOT EXISTS frt_aocc STRING,
          ADD COLUMN IF NOT EXISTS frt_for STRING,
          ADD COLUMN IF NOT EXISTS signature_data_url STRING,
          ADD COLUMN IF NOT EXISTS signer_name STRING,
          ADD COLUMN IF NOT EXISTS signer_designation STRING,
          ADD COLUMN IF NOT EXISTS signer_email STRING,
          ADD COLUMN IF NOT EXISTS signed_at TIMESTAMP`,
        location: 'US'
      });
      console.log(`[BigQuery] Ensured STD, FRT, and Signature columns exist on ${DATASET_ID}.${TABLE_ID}`);
    } catch (colErr: any) {
      console.warn(`[BigQuery] Column schema update check: ${colErr.message}`);
    }
  }

  // New Table: filling_station_log
  const fsTable = dataset.table(FILLING_STATION_TABLE_ID);
  const [fsTableExists] = await fsTable.exists();
  if (!fsTableExists) {
    await dataset.createTable(FILLING_STATION_TABLE_ID, { schema: FILLING_STATION_SCHEMA });
    console.log(`[BigQuery] Created table: ${DATASET_ID}.${FILLING_STATION_TABLE_ID}`);
  }

  // New Table: refueler_loading_log
  const rlTable = dataset.table(REFUELER_LOADING_TABLE_ID);
  const [rlTableExists] = await rlTable.exists();
  if (!rlTableExists) {
    await dataset.createTable(REFUELER_LOADING_TABLE_ID, { schema: REFUELER_LOADING_SCHEMA });
    console.log(`[BigQuery] Created table: ${DATASET_ID}.${REFUELER_LOADING_TABLE_ID}`);
  }
}

// ─── Row mappers ─────────────────────────────────────────────────────────────
function cleanBigQueryRow(row: Record<string, any>): Record<string, any> {
  if (!row) return row;
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(row)) {
    if (val && typeof val === 'object' && 'value' in val) {
      cleaned[key] = val.value;
    } else {
      cleaned[key] = val;
    }
  }
  return cleaned;
}

function rowToLog(row: Record<string, any>) {
  const ts = (v: any) => v?.value ?? v ?? null;
  const dt = (v: any) => v?.value ?? v ?? null;
  return {
    id:                  row.id,
    logType:             row.log_type,
    flightNumber:        row.flight_number,
    aircraftReg:         row.aircraft_reg,
    aircraftType:        row.aircraft_type,
    stand:               row.stand,
    operatorId:          row.operator_id,
    vehicleId:           row.vehicle_id,
    status:              row.status,
    deliveryNumber:      row.delivery_number,
    meterOpen:           row.meter_open,
    meterClose:          row.meter_close,
    volume:              row.volume,
    panelCheck:          row.panel_check,
    walkAroundCheck:     row.walk_around_check,
    appearanceCheck:     row.appearance_check,
    waterCheck:          row.water_check,
    timestampArrived:    ts(row.timestamp_arrived),
    timestampPosition:   ts(row.timestamp_position),
    timestampStart:      ts(row.timestamp_start),
    timestampInitialEnd: ts(row.timestamp_initial_end),
    timestampFinalStart: ts(row.timestamp_final_start),
    timestampFinalEnd:   ts(row.timestamp_final_end),
    timestampClearance:  ts(row.timestamp_clearance),
    std:                 row.std ?? null,
    tobt:                row.tobt ?? null,
    frtAirline:          row.frt_airline ?? null,
    frtAocc:             row.frt_aocc ?? null,
    frtFor:              row.frt_for ?? null,
    remarks:             row.remarks,
    tacticalOperator:    row.tactical_operator,
    route:               row.route,
    co:                  row.co,
    isDomestic:          (row.is_domestic === true || String(row.flight_number || '').startsWith('SEAPLANE-') || String(row.flight_number || '').startsWith('VESSEL-') || String(row.aircraft_type || '').toUpperCase() === 'MARINE VESSEL' || String(row.aircraft_type || '').toUpperCase() === 'DHC-6') ? true : row.is_domestic,
    intDom:              (String(row.airline || row.co || row.remarks || '').toUpperCase().includes('CANCELLED DELIVERY') || String(row.INT_DOM || row.int_dom || '').toUpperCase() === 'VOID') ? 'VOID' : (row.INT_DOM || row.int_dom || null),
    airline:             row.airline,
    operationalDate:     dt(row.operational_date),
    pitNumber:           row.pit_number,
    isAdhoc:             row.is_adhoc,
    psi:                 row.psi,
    lpm:                 row.lpm,
    officer:             row.officer,
    operatorName:        row.operator_name,
    destination:         row.destination,
    paymentType:         row.payment_type,
    signatureDataUrl:    row.signature_data_url ?? null,
    signerName:          row.signer_name ?? null,
    signerDesignation:   row.signer_designation ?? null,
    signerEmail:         row.signer_email ?? null,
    signedAt:            ts(row.signed_at),
  };
}

function logToRow(log: Record<string, any>, id: string): Record<string, any> {
  const now = new Date().toISOString();
  const isSeaplane = (log.flightNumber ?? '').startsWith('SEAPLANE');
  const isCancelled = String(log.airline || log.co || log.remarks || '').toUpperCase().includes('CANCELLED DELIVERY') || log.intDom === 'VOID';
  return {
    id,
    log_type:              log.logType ?? (isSeaplane ? 'SEAPLANE' : 'FLIGHT'),
    flight_number:         log.flightNumber   ?? null,
    aircraft_reg:          log.aircraftReg    ?? null,
    aircraft_type:         log.aircraftType   ?? null,
    stand:                 log.stand          ?? null,
    operator_id:           log.operatorId     ?? null,
    vehicle_id:            log.vehicleId      ?? null,
    status:                log.status         ?? 'COMPLETED',
    delivery_number:       log.deliveryNumber ?? null,
    meter_open:            log.meterOpen      ?? null,
    meter_close:           log.meterClose     ?? null,
    volume:                log.volume         ?? null,
    panel_check:           log.panelCheck     ?? null,
    walk_around_check:     log.walkAroundCheck    ?? null,
    appearance_check:      log.appearanceCheck    ?? null,
    water_check:           log.waterCheck         ?? null,
    timestamp_arrived:     log.timestampArrived   ?? null,
    timestamp_position:    log.timestampPosition  ?? null,
    timestamp_start:       log.timestampStart     ?? null,
    timestamp_initial_end: log.timestampInitialEnd ?? null,
    timestamp_final_start: log.timestampFinalStart ?? null,
    timestamp_final_end:   log.timestampFinalEnd  ?? null,
    timestamp_clearance:   log.timestampClearance ?? null,
    std:                   log.std                 ?? null,
    tobt:                  log.tobt                ?? null,
    frt_airline:           log.frtAirline          ?? null,
    frt_aocc:              log.frtAocc             ?? null,
    frt_for:               log.frtFor              ?? null,
    remarks:               log.remarks             ?? null,
    tactical_operator:     log.tacticalOperator    ?? null,
    route:                 log.route               ?? null,
    co:                    log.co                  ?? null,
    is_domestic:           (log.logType === 'SEAPLANE' || log.logType === 'MARINE' || (log.flightNumber || '').startsWith('SEAPLANE-') || (log.flightNumber || '').startsWith('VESSEL-')) ? true : (log.isDomestic ?? null),
    int_dom:               isCancelled ? 'VOID' : (log.intDom || (log.logType === 'SEAPLANE' ? 'SEA' : (log.logType === 'MARINE' ? 'DOM' : (log.isDomestic ? 'DOM' : 'INT')))),
    airline:               log.airline             ?? null,
    operational_date:      log.operationalDate     ?? null,
    pit_number:            log.pitNumber           ?? null,
    is_adhoc:              log.isAdhoc             ?? null,
    psi:                   log.psi                 ?? null,
    lpm:                   log.lpm                 ?? null,
    officer:               log.officer             ?? null,
    operator_name:         log.operatorName        ?? null,
    destination:           log.destination         ?? null,
    payment_type:          log.paymentType         ?? null,
    signature_data_url:    (typeof log.signatureDataUrl === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(log.signatureDataUrl)) ? log.signatureDataUrl : null,
    signer_name:           log.signerName          ?? null,
    signer_designation:    log.signerDesignation   ?? null,
    signer_email:          log.signerEmail         ?? null,
    signed_at:             log.signedAt            ?? null,
    is_deleted:            false,
    created_at:            now,
    updated_at:            now,
  };
}

// ─── Express app ─────────────────────────────────────────────────────────────
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const MALDIVES_OFFSET_MS = 5 * 3600 * 1000;
const getMaldivesTimePayload = () => {
  const now = new Date();
  const epochMs = now.getTime();
  const mvt = new Date(epochMs + MALDIVES_OFFSET_MS);
  const mvtIso = mvt.toISOString();
  return {
    serverTime: now.toISOString(),
    epochMs,
    mvtDate: mvtIso.slice(0, 10),
    mvtTime: mvtIso.slice(11, 19),
    mvtOffsetMinutes: 300,
    timezone: 'Indian/Maldives',
    serverTimestamp: now.toISOString(),
  };
};

// In-memory TTL cache helper for expensive BigQuery & upstream proxy calls
const responseCache = new Map<string, { data: any; expiresAt: number }>();
function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.data as T;
}
function setCached(key: string, data: any, ttlMs: number): void {
  responseCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

const allowedOrigins = [
  'https://macl-fms.web.app',
  'https://macl-fms.firebaseapp.com',
  'https://macl-fms.netlify.app',
  ...(process.env.NODE_ENV !== 'production' ? [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:5175',
  ] : []),
  ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean) : [])
];

const isAllowedLocalOrigin = (origin?: string): boolean => {
  if (!origin) return true;
  if (process.env.NODE_ENV === 'production') return false;
  try {
    const parsed = new URL(origin);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
};

// Security Headers + Authoritative Server Time Header on every response
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('X-Server-Time-Ms', String(Date.now()));
  next();
});

// Single clean CORS middleware (avoids wildcard + credentials spec violation)
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || isAllowedLocalOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Origin ${origin} not allowed by CORS policy`));
    }
  },
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'apikey', 'Cache-Control', 'X-Webhook-Secret'],
  exposedHeaders: ['X-Server-Time-Ms', 'Retry-After', 'X-Search-Engine'],
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  credentials: true,
}));

// Lightweight gzip compression for JSON responses > 1KB (reduces mobile/tablet bandwidth)
app.use((req: Request, res: Response, next: NextFunction) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) {
    next();
    return;
  }
  const origJson = res.json.bind(res);
  res.json = ((body: any) => {
    const jsonStr = JSON.stringify(body);
    if (!jsonStr || jsonStr.length < 1024) {
      return origJson(body);
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    zlib.gzip(Buffer.from(jsonStr, 'utf8'), (err, compressed) => {
      if (err) {
        res.removeHeader('Content-Encoding');
        origJson(body);
      } else {
        res.end(compressed);
      }
    });
    return res;
  }) as any;
  next();
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

const publicRateLimiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 60, keyPrefix: 'public' });
const BQ_DELETE_ROLES = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'ITP_SUPERVISOR', 'FUEL_MANAGEMENT', 'FUEL_ADMINISTRATION'];
const PUSH_SEND_ROLES = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'ITP_SUPERVISOR', 'FUEL_MANAGEMENT', 'FUEL_ADMINISTRATION', 'SERVICE_ROLE'];

// ─── Authoritative Server Time Endpoint (for synchronized client operations) ─
app.get('/server-time', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.json(getMaldivesTimePayload());
});

// ─── Health check (no auth) ───────────────────────────────────────────────────
app.get('/', (_req: Request, res: Response) => {
  res.json({ service: 'MACL FMS BigQuery API', status: 'OK', version: '2.0.0', epochMs: Date.now() });
});

// ─── Schema Migration Endpoint (Strictly ADMIN only) ─────────────────────────
app.get('/migrate-schema', requireAuth, requireRole('ADMIN'), async (_req: Request, res: Response) => {
  try {
    await bigquery.query({
      query: `ALTER TABLE \`${DATASET_ID}.${TABLE_ID}\`
        ADD COLUMN IF NOT EXISTS std STRING,
        ADD COLUMN IF NOT EXISTS tobt STRING,
        ADD COLUMN IF NOT EXISTS frt_airline STRING,
        ADD COLUMN IF NOT EXISTS frt_aocc STRING,
        ADD COLUMN IF NOT EXISTS frt_for STRING`,
      location: 'US'
    });
    res.json({ status: 'OK', message: 'Schema migration complete: STD & FRT columns verified on BigQuery operations_log.' });
  } catch (err: any) {
    console.error('[BigQuery] /migrate-schema error:', err.message);
    res.status(500).json({ error: 'Schema migration failed' });
  }
});

// ─── Auth Routes ──────────────────────────────────────────────────────────────
app.use('/auth', authRouter);

// ─── Unified Application Database API Routes ─────────────────────────────────
app.use('/tanks', tanksRouter);
app.use('/flight-jobs', flightJobsRouter);
app.use('/equipment', equipmentRouter);
app.use('/staff', staffRouter);
app.use('/alerts', alertsRouter);
app.use('/vessels', vesselsRouter);
app.use('/master', masterDataRouter);
app.use('/schedules', schedulesRouter);
app.use('/shift-briefing', shiftBriefingRouter);
app.use('/delay-logs', delayLogsRouter);
app.use('/finance', financeRouter);
app.use('/settings', appSettingsRouter);
app.use('/activity-logs', activityLogsRouter);

// ─── External flights proxy (60s server-side cache + rate limit) ─────────────
app.get('/external-flights', publicRateLimiter, async (req: Request, res: Response) => {
  try {
    const forceRefresh = req.query.force === 'true';
    const cached = !forceRefresh ? getCached<any>('external_flights') : null;
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      res.json(cached);
      return;
    }
    console.log('[Proxy] Fetching external flights from www.fis.com.mv...');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const response = await fetch('https://www.fis.com.mv/api/flights', { signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`Upstream status ${response.status}`);
    }
    const data = await response.json();
    setCached('external_flights', data, 60 * 1000); // 60s TTL cache
    res.setHeader('X-Cache', 'MISS');
    res.json(data);
  } catch (err: any) {
    // Serve stale cache if upstream fails
    const stale = responseCache.get('external_flights')?.data;
    if (stale) {
      res.setHeader('X-Cache', 'STALE');
      res.json(stale);
      return;
    }
    console.error('[Proxy] Error fetching external flights:', err.message);
    res.status(502).json({ error: 'Unable to reach external FIDS feed' });
  }
});

// ─── Live Forecast Historical Baseline Analytics (5-minute cached BigQuery aggregation) ──
app.get('/analytics/forecast-baseline', requireAuth, async (req: Request, res: Response) => {
  const days = Math.min(Math.max(7, parseInt(String(req.query.days || '90'), 10) || 90), 365);
  const cacheKey = `forecast_baseline_${days}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const mvtToday = getMaldivesTimePayload().mvtDate;

    const opsSummarySql = `
      WITH dedup AS (
        SELECT
          COALESCE(operational_date, DATE(TIMESTAMP_ADD(created_at, INTERVAL 5 HOUR))) AS op_date,
          EXTRACT(HOUR FROM TIMESTAMP_ADD(COALESCE(timestamp_final_end, timestamp_start, created_at), INTERVAL 5 HOUR)) AS mvt_hour,
          UPPER(COALESCE(log_type, 'FLIGHT')) AS log_type,
          UPPER(TRIM(COALESCE(flight_number, ''))) AS flight_number,
          UPPER(COALESCE(int_dom, '')) AS int_dom,
          is_domestic,
          is_adhoc,
          COALESCE(volume, 0) AS volume,
          is_deleted,
          ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
        FROM ${TABLE_REF}
      ),
      clean AS (
        SELECT * FROM dedup
        WHERE rn = 1
          AND (is_deleted IS NULL OR is_deleted = FALSE)
          AND int_dom != 'VOID'
          AND op_date >= DATE_SUB(DATE(@mvtToday), INTERVAL @days DAY)
          AND op_date <= DATE(@mvtToday)
          AND volume > 0
      )
      SELECT
        op_date,
        mvt_hour,
        CASE
          WHEN log_type = 'SEAPLANE' OR STARTS_WITH(flight_number, 'SEAPLANE-') OR int_dom = 'SEA' THEN 'SEAPLANE'
          WHEN log_type = 'MARINE' OR STARTS_WITH(flight_number, 'VESSEL-') THEN 'MARINE'
          WHEN log_type = 'BRIDGING' THEN 'BRIDGING'
          WHEN is_adhoc = TRUE OR flight_number IN ('', 'N/A', '-') THEN 'ADHOC'
          WHEN is_domestic = TRUE OR int_dom = 'DOM' THEN 'DOM'
          ELSE 'INT'
        END AS channel,
        SUM(volume) AS total_liters,
        COUNT(1) AS ops_count
      FROM clean
      GROUP BY op_date, mvt_hour, channel
    `;

    // Live 180-day per-flight & per-(carrier+aircraft) historical uplift averages from BigQuery
    const flightHistorySql = `
      WITH dedup AS (
        SELECT
          COALESCE(operational_date, DATE(TIMESTAMP_ADD(created_at, INTERVAL 5 HOUR))) AS op_date,
          UPPER(COALESCE(log_type, 'FLIGHT')) AS log_type,
          REGEXP_REPLACE(UPPER(COALESCE(flight_number, '')), r'[\\s\\-/]', '') AS clean_flt,
          UPPER(COALESCE(aircraft_type, '')) AS aircraft_type,
          UPPER(COALESCE(int_dom, '')) AS int_dom,
          COALESCE(volume, 0) AS volume,
          is_deleted,
          ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
        FROM ${TABLE_REF}
      )
      SELECT
        clean_flt,
        ROUND(AVG(volume)) AS avg_liters,
        COUNT(1) AS sample_count
      FROM dedup
      WHERE rn = 1
        AND (is_deleted IS NULL OR is_deleted = FALSE)
        AND int_dom != 'VOID'
        AND log_type NOT IN ('SEAPLANE', 'MARINE', 'BRIDGING', 'FILLING_STATION')
        AND clean_flt NOT IN ('', 'NA', 'N/A')
        AND op_date >= DATE_SUB(DATE(@mvtToday), INTERVAL 180 DAY)
        AND op_date <= DATE(@mvtToday)
        AND volume > 100
      GROUP BY clean_flt
      HAVING COUNT(1) >= 2
      LIMIT 800
    `;

    const stationSummarySql = `
      WITH dedup AS (
        SELECT
          date AS op_date,
          UPPER(COALESCE(station, 'LFS')) AS station,
          UPPER(COALESCE(fuel_type, 'DIESEL')) AS fuel_type,
          COALESCE(volume, 0) AS volume,
          is_deleted,
          ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
        FROM ${FILLING_STATION_TABLE_REF}
      )
      SELECT
        op_date,
        station,
        fuel_type,
        SUM(volume) AS total_liters,
        COUNT(1) AS ops_count
      FROM dedup
      WHERE rn = 1
        AND (is_deleted IS NULL OR is_deleted = FALSE)
        AND op_date >= DATE_SUB(DATE(@mvtToday), INTERVAL @days DAY)
        AND op_date <= DATE(@mvtToday)
        AND volume > 0
      GROUP BY op_date, station, fuel_type
    `;

    const [[opsRows], [stationRows], [flightHistRows]] = await Promise.all([
      bigquery.query({ query: opsSummarySql, params: { mvtToday, days }, location: 'US' }),
      bigquery.query({ query: stationSummarySql, params: { mvtToday, days }, location: 'US' }).catch(() => [[] as any[]]),
      bigquery.query({ query: flightHistorySql, params: { mvtToday }, location: 'US' }).catch(() => [[] as any[]]),
    ]);

    const flightAverages180d: Record<string, number> = {};
    for (const raw of (flightHistRows || [])) {
      const r = cleanBigQueryRow(raw);
      const flt = String(r.clean_flt || '').trim();
      const avg = Math.round(Number(r.avg_liters || 0));
      if (flt && avg > 0) flightAverages180d[flt] = avg;
    }

    const todayDateMs = new Date(`${mvtToday}T00:00:00Z`).getTime();
    const dailyJetA1 = new Map<string, number>();
    const dailyDiesel = new Map<string, number>();
    const dailyPetrol = new Map<string, number>();
    const channelTotals30d: Record<string, number> = { INT: 0, DOM: 0, SEAPLANE: 0, MARINE: 0, ADHOC: 0, BRIDGING: 0, DIESEL_STATION: 0, PETROL_STATION: 0 };
    const hourlyJetA1 = Array.from({ length: 24 }, (_, h) => ({ hour: h, totalLiters: 0, opsCount: 0 }));

    const activeDays7 = new Set<string>();
    const activeDays30 = new Set<string>();
    let jet7 = 0, jet30 = 0, jetAll = 0;

    for (const raw of (opsRows || [])) {
      const r = cleanBigQueryRow(raw);
      const d = String(r.op_date || '');
      const ch = String(r.channel || 'INT');
      const vol = Number(r.total_liters || 0);
      const cnt = Number(r.ops_count || 0);
      const hr = Number(r.mvt_hour);
      const ageDays = Math.floor((todayDateMs - new Date(`${d}T00:00:00Z`).getTime()) / 86400000);

      if (ch === 'BRIDGING') {
        if (ageDays >= 0 && ageDays < 30) channelTotals30d.BRIDGING += vol;
        continue;
      }

      dailyJetA1.set(d, (dailyJetA1.get(d) || 0) + vol);
      jetAll += vol;
      if (ageDays >= 0 && ageDays < 7) {
        jet7 += vol;
        activeDays7.add(d);
      }
      if (ageDays >= 0 && ageDays < 30) {
        jet30 += vol;
        activeDays30.add(d);
        if (ch in channelTotals30d) channelTotals30d[ch] += vol;
      }
      if (hr >= 0 && hr < 24) {
        hourlyJetA1[hr].totalLiters += vol;
        hourlyJetA1[hr].opsCount += cnt;
      }
    }

    let diesel30 = 0, petrol30 = 0;
    const dieselDays30 = new Set<string>();
    const petrolDays30 = new Set<string>();
    for (const raw of (stationRows || [])) {
      const r = cleanBigQueryRow(raw);
      const d = String(r.op_date || '');
      const ft = String(r.fuel_type || '');
      const vol = Number(r.total_liters || 0);
      const ageDays = Math.floor((todayDateMs - new Date(`${d}T00:00:00Z`).getTime()) / 86400000);

      if (ft.includes('DIESEL')) {
        dailyDiesel.set(d, (dailyDiesel.get(d) || 0) + vol);
        if (ageDays >= 0 && ageDays < 30) {
          diesel30 += vol;
          dieselDays30.add(d);
          channelTotals30d.DIESEL_STATION += vol;
        }
      } else if (ft.includes('PETROL')) {
        dailyPetrol.set(d, (dailyPetrol.get(d) || 0) + vol);
        if (ageDays >= 0 && ageDays < 30) {
          petrol30 += vol;
          petrolDays30.add(d);
          channelTotals30d.PETROL_STATION += vol;
        }
      }
    }

    const totalJetDays = Math.max(1, dailyJetA1.size);
    const activeJetDays30 = Math.max(1, activeDays30.size);
    const avg7dJet = activeDays7.size > 0 ? Math.round(jet7 / activeDays7.size) : 0;
    const avg30dJet = activeDays30.size > 0 ? Math.round(jet30 / activeDays30.size) : 0;
    const avgWindowJet = dailyJetA1.size > 0 ? Math.round(jetAll / totalJetDays) : 0;

    // Compute 30-day standard deviation & day-of-week seasonality multipliers (Mon=0..Sun=6) for aviation P10/P50/P90 bands
    const jetByDaySorted = Array.from(dailyJetA1.entries())
      .map(([date, liters]) => ({ date, liters: Math.round(liters), flights: 0 }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const recent30JetVals = jetByDaySorted
      .filter(row => {
        const age = Math.floor((todayDateMs - new Date(`${row.date}T00:00:00Z`).getTime()) / 86400000);
        return age >= 0 && age < 30 && row.liters > 0;
      })
      .map(row => row.liters);

    const computeStdDev = (vals: number[], mean: number) => {
      if (vals.length < 3 || mean <= 0) return Math.round(mean * 0.11);
      const variance = vals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / vals.length;
      return Math.round(Math.sqrt(variance));
    };

    const dowSums = new Array(7).fill(0);
    const dowCounts = new Array(7).fill(0);
    for (const row of jetByDaySorted) {
      if (row.liters <= 0) continue;
      const jsDay = new Date(`${row.date}T12:00:00Z`).getUTCDay();
      const monIdx = jsDay === 0 ? 6 : jsDay - 1;
      dowSums[monIdx] += row.liters;
      dowCounts[monIdx] += 1;
    }
    const dowFactors = dowSums.map((sum, idx) => {
      if (dowCounts[idx] === 0 || avgWindowJet <= 0) return 1;
      const rawFactor = (sum / dowCounts[idx]) / avgWindowJet;
      return Math.round(Math.min(1.35, Math.max(0.7, rawFactor)) * 1000) / 1000;
    });

    const dieselAvg30 = dieselDays30.size > 0 ? Math.round(diesel30 / dieselDays30.size) : 0;
    const petrolAvg30 = petrolDays30.size > 0 ? Math.round(petrol30 / petrolDays30.size) : 0;

    const hourlyProfileArr = hourlyJetA1.map(h => Math.round(h.totalLiters / totalJetDays));
    const channelDailyAvg30d = {
      INT: Math.round(channelTotals30d.INT / activeJetDays30),
      DOM: Math.round(channelTotals30d.DOM / activeJetDays30),
      SEAPLANE: Math.round(channelTotals30d.SEAPLANE / activeJetDays30),
      MARINE: Math.round(channelTotals30d.MARINE / activeJetDays30),
      ADHOC: Math.round((channelTotals30d.ADHOC || 0) / activeJetDays30),
      BRIDGING: Math.round(channelTotals30d.BRIDGING / activeJetDays30),
      DIESEL_STATION: dieselAvg30,
      PETROL_STATION: petrolAvg30,
    };

    const payload = {
      generatedAt: new Date().toISOString(),
      mvtDate: mvtToday,
      windowDays: days,
      flightAverages180d,
      jetA1: {
        dailyAverage: avg30dJet || avgWindowJet,
        avg7d: avg7dJet,
        avg30d: avg30dJet,
        avgWindow: avgWindowJet,
        daysObserved: activeDays30.size || dailyJetA1.size,
        activeDays30d: activeDays30.size,
        stdDev30d: computeStdDev(recent30JetVals, avg30dJet || avgWindowJet),
        dowFactors,
        hourlyProfile: hourlyProfileArr,
        byDay: jetByDaySorted.slice(-30),
      },
      diesel: {
        dailyAverage: dieselAvg30,
        avg30d: dieselAvg30,
        daysObserved: dieselDays30.size,
        activeDays30d: dieselDays30.size,
        byDay: Array.from(dailyDiesel.entries()).map(([date, liters]) => ({ date, liters: Math.round(liters) })).sort((a, b) => a.date.localeCompare(b.date)).slice(-30),
      },
      petrol: {
        dailyAverage: petrolAvg30,
        avg30d: petrolAvg30,
        daysObserved: petrolDays30.size,
        activeDays30d: petrolDays30.size,
        byDay: Array.from(dailyPetrol.entries()).map(([date, liters]) => ({ date, liters: Math.round(liters) })).sort((a, b) => a.date.localeCompare(b.date)).slice(-30),
      },
      bridging: {
        dailyAverage: channelDailyAvg30d.BRIDGING,
        avgDailyTrips: 0,
      },
      channelTotals30d,
      channelDailyAvg30d,
      hourlyProfileJetA1: hourlyJetA1.map(h => ({
        hour: h.hour,
        label: `${String(h.hour).padStart(2, '0')}:00`,
        avgLiters: Math.round(h.totalLiters / totalJetDays),
        avgOps: Math.round((h.opsCount / totalJetDays) * 10) / 10,
      })),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000); // 5-minute TTL
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/forecast-baseline error:', err.message);
    res.status(500).json({ error: 'Failed to compute forecast baseline analytics' });
  }
});

// ─── Multi-Year Daily Jet A-1 Sales Totals (Exact Log History Aggregation) ──
app.get('/analytics/daily-jet-sales', requireAuth, async (req: Request, res: Response) => {
  const rawDates = String(req.query.dates || '').split(',').map(s => s.trim()).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s));
  const uniqueDates = Array.from(new Set(rawDates)).slice(0, 420).sort();

  if (uniqueDates.length === 0) {
    res.json({ dailyTotals: {}, dailyCounts: {} });
    return;
  }

  const cacheKey = `daily_jet_sales_${uniqueDates[0]}_${uniqueDates[uniqueDates.length - 1]}_${uniqueDates.length}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const sql = `
      WITH dedup AS (
        SELECT
          COALESCE(operational_date, DATE(TIMESTAMP_ADD(created_at, INTERVAL 5 HOUR))) AS op_date,
          UPPER(COALESCE(log_type, 'FLIGHT')) AS log_type,
          UPPER(TRIM(COALESCE(flight_number, ''))) AS flight_number,
          UPPER(COALESCE(int_dom, '')) AS int_dom,
          COALESCE(volume, 0) AS volume,
          is_deleted,
          ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
        FROM ${TABLE_REF}
      )
      SELECT
        FORMAT_DATE('%Y-%m-%d', op_date) AS op_date_str,
        SUM(volume) AS total_liters,
        COUNT(1) AS ops_count
      FROM dedup
      WHERE rn = 1
        AND (is_deleted IS NULL OR is_deleted = FALSE)
        AND int_dom != 'VOID'
        AND log_type NOT IN ('BRIDGING', 'FILLING_STATION')
        AND NOT STARTS_WITH(flight_number, 'LOAD-')
        AND NOT STARTS_WITH(flight_number, 'GROUND-')
        AND volume > 0
        AND FORMAT_DATE('%Y-%m-%d', op_date) IN UNNEST(@targetDates)
      GROUP BY op_date_str
    `;

    const [rows] = await bigquery.query({
      query: sql,
      params: { targetDates: uniqueDates },
      types: { targetDates: ['STRING'] },
      location: 'US',
    });

    const dailyTotals: Record<string, number> = {};
    const dailyCounts: Record<string, number> = {};
    for (const raw of (rows || [])) {
      const r = cleanBigQueryRow(raw);
      const d = String(r.op_date_str || '');
      if (d) {
        dailyTotals[d] = Math.round(Number(r.total_liters || 0));
        dailyCounts[d] = Math.round(Number(r.ops_count || 0));
      }
    }

    const payload = { dailyTotals, dailyCounts };
    setCached(cacheKey, payload, 2 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/daily-jet-sales error:', err.message);
    res.status(500).json({ error: 'Failed to aggregate daily Jet A-1 sales' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Jet A-1 Fuel Sales Analytics Suite Endpoints
// ═══════════════════════════════════════════════════════════════════════════
const JET_SALES_CLEAN_CTE = `
  WITH dedup AS (
    SELECT
      id,
      COALESCE(operational_date, DATE(TIMESTAMP_ADD(created_at, INTERVAL 5 HOUR))) AS op_date,
      UPPER(COALESCE(log_type, 'FLIGHT')) AS log_type,
      TRIM(COALESCE(NULLIF(TRIM(co), ''), NULLIF(TRIM(airline), ''), 'Unknown')) AS customer_name,
      UPPER(TRIM(COALESCE(flight_number, 'N/A'))) AS flight_number,
      TRIM(COALESCE(NULLIF(TRIM(aircraft_type), ''), 'N/A')) AS aircraft_type,
      TRIM(COALESCE(NULLIF(TRIM(stand), ''), '-')) AS stand,
      TRIM(COALESCE(NULLIF(TRIM(pit_number), ''), '')) AS pit_number,
      TRIM(COALESCE(NULLIF(TRIM(vehicle_id), ''), 'Unknown')) AS equipment_id,
      UPPER(COALESCE(int_dom, '')) AS int_dom,
      is_domestic,
      is_adhoc,
      COALESCE(volume, 0) AS volume,
      COALESCE(psi, 0) AS psi,
      COALESCE(lpm, 0) AS lpm,
      timestamp_arrived,
      timestamp_start,
      timestamp_initial_end,
      timestamp_final_end,
      timestamp_clearance,
      is_deleted,
      ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
    FROM ${TABLE_REF}
  ),
  jet_clean AS (
    SELECT
      *,
      CASE
        WHEN log_type = 'SEAPLANE' OR STARTS_WITH(flight_number, 'SEAPLANE') OR int_dom = 'SEA' THEN 'Seaplane'
        WHEN LOWER(customer_name) LIKE '%local sales%' OR LOWER(customer_name) LIKE '%local sale%' THEN 'Local Sales'
        WHEN is_adhoc = TRUE OR LOWER(customer_name) LIKE '%extra%' OR LOWER(customer_name) LIKE '%ad-hoc%' OR LOWER(customer_name) LIKE '%adhoc%' THEN
          CASE WHEN is_domestic = TRUE OR int_dom = 'DOM' THEN 'Ad-hoc Dom' ELSE 'Ad-hoc Int' END
        WHEN is_domestic = TRUE OR int_dom = 'DOM' THEN 'Domestic'
        ELSE 'International'
      END AS flight_category,
      FORMAT_TIMESTAMP('%H:%M', TIMESTAMP_ADD(COALESCE(timestamp_arrived, timestamp_start), INTERVAL 5 HOUR)) AS arrived_time_mvt,
      CASE
        WHEN timestamp_arrived IS NOT NULL AND COALESCE(timestamp_clearance, timestamp_final_end, timestamp_initial_end) IS NOT NULL
             AND TIMESTAMP_DIFF(COALESCE(timestamp_clearance, timestamp_final_end, timestamp_initial_end), timestamp_arrived, MINUTE) BETWEEN 1 AND 360
        THEN TIMESTAMP_DIFF(COALESCE(timestamp_clearance, timestamp_final_end, timestamp_initial_end), timestamp_arrived, MINUTE)
        ELSE 0
      END AS occupied_mins,
      CASE
        WHEN timestamp_start IS NOT NULL AND COALESCE(timestamp_final_end, timestamp_initial_end) IS NOT NULL
             AND TIMESTAMP_DIFF(COALESCE(timestamp_final_end, timestamp_initial_end), timestamp_start, MINUTE) BETWEEN 1 AND 300
        THEN TIMESTAMP_DIFF(COALESCE(timestamp_final_end, timestamp_initial_end), timestamp_start, MINUTE)
        ELSE 0
      END AS refueling_mins
    FROM dedup
    WHERE rn = 1
      AND (is_deleted IS NULL OR is_deleted = FALSE)
      AND int_dom != 'VOID'
      AND log_type NOT IN ('BRIDGING', 'FILLING_STATION', 'MARINE')
      AND NOT STARTS_WITH(flight_number, 'LOAD-')
      AND NOT STARTS_WITH(flight_number, 'GROUND-')
      AND NOT STARTS_WITH(flight_number, 'VESSEL-')
      AND LOWER(customer_name) NOT LIKE '%cancelled%'
      AND LOWER(customer_name) NOT LIKE '%maldives airports company%'
      AND volume > 0
  )
`;

const shiftIsoYear = (iso: string, yearsBack: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const targetY = y - yearsBack;
  // Handle Feb 29 on non-leap years safely
  const dt = new Date(Date.UTC(targetY, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) {
    return `${targetY}-02-28`;
  }
  return `${targetY}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

// 1. Metadata (distinct airlines, flights, equipment IDs)
app.get('/analytics/jet-sales/metadata', requireAuth, async (req: Request, res: Response) => {
  const cacheKey = 'jet_sales_metadata_v1';
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const sql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        ARRAY(
          SELECT DISTINCT customer_name FROM jet_clean
          WHERE flight_category NOT IN ('Seaplane', 'Local Sales') AND customer_name != '' AND customer_name != 'Unknown'
          ORDER BY customer_name LIMIT 500
        ) AS airlines,
        ARRAY(
          SELECT DISTINCT flight_number FROM jet_clean
          WHERE flight_number NOT IN ('', 'N/A', '-') AND NOT STARTS_WITH(flight_number, 'SEAPLANE')
          ORDER BY flight_number LIMIT 1500
        ) AS flights,
        ARRAY(
          SELECT DISTINCT equipment_id FROM jet_clean
          WHERE equipment_id NOT IN ('', 'Unknown', 'N/A', 'SCADA', '-')
          ORDER BY equipment_id LIMIT 150
        ) AS equipment_ids
    `;
    const [rows] = await bigquery.query({ query: sql, location: 'US' });
    const row = rows?.[0] ? cleanBigQueryRow(rows[0]) : {};
    const payload = {
      airlines: Array.isArray(row.airlines) ? row.airlines : [],
      flights: Array.isArray(row.flights) ? row.flights : [],
      equipmentIds: Array.isArray(row.equipment_ids) ? row.equipment_ids : [],
    };
    setCached(cacheKey, payload, 10 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/metadata error:', err.message);
    res.status(500).json({ error: 'Failed to load Jet A-1 analytics metadata' });
  }
});

// 2. Lightweight Jet A-1 operational records for Main Dashboard (no 500-row cap)
app.get('/analytics/jet-sales/records', requireAuth, async (req: Request, res: Response) => {
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    res.status(400).json({ error: 'Valid startDate and endDate (YYYY-MM-DD) are required' });
    return;
  }

  const cacheKey = `jet_sales_records_${startDate}_${endDate}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const sql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        customer_name AS airline,
        flight_number,
        aircraft_type,
        volume,
        flight_category,
        arrived_time_mvt AS arrived_time,
        occupied_mins,
        refueling_mins,
        equipment_id,
        pit_number,
        stand,
        psi,
        lpm
      FROM jet_clean
      WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
      ORDER BY op_date ASC, arrived_time_mvt ASC
      LIMIT 45000
    `;
    const [rows] = await bigquery.query({
      query: sql,
      params: { startDate, endDate },
      location: 'US',
    });
    const records = (rows || []).map((raw: any) => {
      const r = cleanBigQueryRow(raw);
      return {
        txDate: String(r.tx_date || ''),
        airline: String(r.airline || 'Unknown'),
        flightNumber: String(r.flight_number || 'N/A'),
        aircraftType: String(r.aircraft_type || 'N/A'),
        volume: Number(r.volume || 0),
        category: String(r.flight_category || 'International'),
        arrivedTime: r.arrived_time ? String(r.arrived_time) : '',
        occupiedMins: Number(r.occupied_mins || 0),
        refuelingMins: Number(r.refueling_mins || 0),
        equipmentId: String(r.equipment_id || 'Unknown'),
        pitNumber: String(r.pit_number || ''),
        stand: String(r.stand || '-'),
        psi: Number(r.psi || 0),
        lpm: Number(r.lpm || 0),
      };
    });

    const payload = { records, count: records.length, startDate, endDate };
    setCached(cacheKey, payload, 2 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/records error:', err.message);
    res.status(500).json({ error: 'Failed to load Jet A-1 sales records' });
  }
});

// 3. Weekly Summary (completed Sunday-to-Saturday weeks)
app.get('/analytics/jet-sales/weekly-summary', requireAuth, async (req: Request, res: Response) => {
  const numWeeks = Math.min(Math.max(2, parseInt(String(req.query.weeks || '4'), 10) || 4), 24);
  const fetchWeeks = numWeeks + 1; // +1 for WoW baseline on earliest shown week
  const cacheKey = `jet_sales_weekly_${numWeeks}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const mvtToday = getMaldivesTimePayload().mvtDate;
    const sql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        FORMAT_DATE('%Y-%m-%d', DATE_TRUNC(op_date, WEEK(SUNDAY))) AS week_start,
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        CASE
          WHEN flight_category IN ('Ad-hoc Int', 'Ad-hoc Dom') THEN 'Ad-hoc & Extra'
          ELSE flight_category
        END AS category,
        customer_name AS customer,
        SUM(volume) AS vol,
        COUNT(DISTINCT CONCAT(FORMAT_DATE('%Y-%m-%d', op_date), '_', IF(flight_number NOT IN ('', 'N/A', '-'), flight_number, id))) AS flights,
        STRING_AGG(CONCAT(flight_number, '::', CAST(ROUND(volume) AS STRING)), '||') AS details
      FROM jet_clean
      WHERE op_date >= DATE_TRUNC(DATE_SUB(DATE(@mvtToday), INTERVAL @fetchWeeks WEEK), WEEK(SUNDAY))
        AND DATE_TRUNC(op_date, WEEK(SUNDAY)) < DATE_TRUNC(DATE(@mvtToday), WEEK(SUNDAY))
      GROUP BY week_start, tx_date, category, customer
      ORDER BY week_start DESC, tx_date DESC, category, customer
    `;
    const [rows] = await bigquery.query({
      query: sql,
      params: { mvtToday, fetchWeeks },
      location: 'US',
    });
    const data = (rows || []).map((raw: any) => {
      const r = cleanBigQueryRow(raw);
      return {
        weekStart: String(r.week_start || ''),
        date: String(r.tx_date || ''),
        category: String(r.category || 'International'),
        customer: String(r.customer || 'Unknown'),
        vol: Number(r.vol || 0),
        flights: parseInt(String(r.flights || '0'), 10) || 0,
        details: r.details ? String(r.details) : '',
      };
    });

    const payload = { rows: data, numWeeks, generatedAt: new Date().toISOString() };
    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/weekly-summary error:', err.message);
    res.status(500).json({ error: 'Failed to compute Weekly Summary analytics' });
  }
});

// 4. YoY Spike Analysis (Dynamic 4-year calendar-aligned window)
app.get('/analytics/jet-sales/yoy-spike', requireAuth, async (req: Request, res: Response) => {
  const startDate = String(req.query.startDate || '').trim();
  const endDate = String(req.query.endDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    res.status(400).json({ error: 'Valid startDate and endDate (YYYY-MM-DD) are required' });
    return;
  }

  const cacheKey = `jet_sales_spike_${startDate}_${endDate}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const s0 = startDate, e0 = endDate;
    const s1 = shiftIsoYear(startDate, 1), e1 = shiftIsoYear(endDate, 1);
    const s2 = shiftIsoYear(startDate, 2), e2 = shiftIsoYear(endDate, 2);
    const s3 = shiftIsoYear(startDate, 3), e3 = shiftIsoYear(endDate, 3);

    const sql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        EXTRACT(YEAR FROM op_date) AS yr,
        FORMAT_DATE('%m-%d', op_date) AS day_key,
        customer_name AS customer,
        flight_category AS category,
        flight_number,
        SUM(volume) AS volume,
        COUNT(1) AS refuelings
      FROM jet_clean
      WHERE (op_date BETWEEN DATE(@s0) AND DATE(@e0))
         OR (op_date BETWEEN DATE(@s1) AND DATE(@e1))
         OR (op_date BETWEEN DATE(@s2) AND DATE(@e2))
         OR (op_date BETWEEN DATE(@s3) AND DATE(@e3))
      GROUP BY tx_date, yr, day_key, customer, category, flight_number
      ORDER BY tx_date ASC, customer ASC
    `;
    const [rows] = await bigquery.query({
      query: sql,
      params: { s0, e0, s1, e1, s2, e2, s3, e3 },
      location: 'US',
    });

    const data = (rows || []).map((raw: any) => {
      const r = cleanBigQueryRow(raw);
      return {
        txDate: String(r.tx_date || ''),
        yr: parseInt(String(r.yr || '0'), 10) || 0,
        dayKey: String(r.day_key || ''),
        customer: String(r.customer || 'Unknown'),
        category: String(r.category || 'International'),
        flightNumber: String(r.flight_number || 'N/A'),
        volume: Number(r.volume || 0),
        refuelings: parseInt(String(r.refuelings || '0'), 10) || 0,
      };
    });

    const payload = { rows: data, startDate, endDate };
    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/yoy-spike error:', err.message);
    res.status(500).json({ error: 'Failed to compute YoY Spike analytics' });
  }
});

// 5. Equipment Comparison (Period A vs Period B)
app.get('/analytics/jet-sales/equipment-compare', requireAuth, async (req: Request, res: Response) => {
  const startA = String(req.query.startA || '').trim();
  const endA = String(req.query.endA || '').trim();
  const startB = String(req.query.startB || '').trim();
  const endB = String(req.query.endB || '').trim();
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (![startA, endA, startB, endB].every(d => isoRe.test(d))) {
    res.status(400).json({ error: 'Valid startA, endA, startB, endB (YYYY-MM-DD) are required' });
    return;
  }

  const cacheKey = `jet_sales_eq_${startA}_${endA}_${startB}_${endB}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const eqBase = `
      ${JET_SALES_CLEAN_CTE},
      eq_period AS (
        SELECT
          CASE WHEN op_date BETWEEN DATE(@startA) AND DATE(@endA) THEN 'A' ELSE 'B' END AS period,
          equipment_id,
          FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
          flight_category AS category,
          customer_name AS customer,
          flight_number AS flight,
          volume,
          occupied_mins,
          refueling_mins
        FROM jet_clean
        WHERE (op_date BETWEEN DATE(@startA) AND DATE(@endA) OR op_date BETWEEN DATE(@startB) AND DATE(@endB))
          AND equipment_id NOT IN ('', 'Unknown', 'N/A', 'SCADA', '-')
      )
    `;

    const dailySql = `${eqBase}
      SELECT
        period, equipment_id, tx_date, category,
        SUM(volume) AS vol,
        COUNT(1) AS refs,
        SUM(occupied_mins) AS occ_mins,
        SUM(refueling_mins) AS ref_mins,
        SUM(IF(refueling_mins > 0, volume, 0)) AS flow_vol
      FROM eq_period
      GROUP BY period, equipment_id, tx_date, category
      ORDER BY tx_date ASC
    `;

    const custSql = `${eqBase}
      SELECT period, equipment_id, category, customer AS name, SUM(volume) AS vol, COUNT(1) AS refs
      FROM eq_period
      GROUP BY period, equipment_id, category, customer
    `;

    const flightSql = `${eqBase},
      top_flights AS (
        SELECT flight FROM eq_period WHERE flight NOT IN ('N/A', '', '-') GROUP BY flight ORDER BY SUM(volume) DESC LIMIT 200
      )
      SELECT period, equipment_id, category, flight AS name, SUM(volume) AS vol, COUNT(1) AS refs
      FROM eq_period
      WHERE flight IN (SELECT flight FROM top_flights)
      GROUP BY period, equipment_id, category, flight
    `;

    const params = { startA, endA, startB, endB };
    const [[dailyRows], [custRows], [flightRows]] = await Promise.all([
      bigquery.query({ query: dailySql, params, location: 'US' }),
      bigquery.query({ query: custSql, params, location: 'US' }),
      bigquery.query({ query: flightSql, params, location: 'US' }),
    ]);

    const payload = {
      daily: (dailyRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          period: String(r.period) as 'A' | 'B',
          equipmentId: String(r.equipment_id || ''),
          txDate: String(r.tx_date || ''),
          category: String(r.category || 'International'),
          vol: Number(r.vol || 0),
          refs: parseInt(String(r.refs || '0'), 10) || 0,
          occMins: Number(r.occ_mins || 0),
          refMins: Number(r.ref_mins || 0),
          flowVol: Number(r.flow_vol || 0),
        };
      }),
      customers: (custRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          period: String(r.period) as 'A' | 'B',
          equipmentId: String(r.equipment_id || ''),
          category: String(r.category || 'International'),
          name: String(r.name || 'Unknown'),
          vol: Number(r.vol || 0),
          refs: parseInt(String(r.refs || '0'), 10) || 0,
        };
      }),
      flights: (flightRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          period: String(r.period) as 'A' | 'B',
          equipmentId: String(r.equipment_id || ''),
          category: String(r.category || 'International'),
          name: String(r.name || 'N/A'),
          vol: Number(r.vol || 0),
          refs: parseInt(String(r.refs || '0'), 10) || 0,
        };
      }),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/equipment-compare error:', err.message);
    res.status(500).json({ error: 'Failed to compute Equipment Comparison analytics' });
  }
});

// 6. Sales Pattern & Volatility Analysis
app.get('/analytics/jet-sales/pattern-volatility', requireAuth, async (req: Request, res: Response) => {
  const lookbackDays = Math.min(Math.max(14, parseInt(String(req.query.lookbackDays || '30'), 10) || 30), 365);
  const cacheKey = `jet_sales_pattern_${lookbackDays}`;
  const cached = getCached<any>(cacheKey);
  if (cached && req.query.force !== 'true') {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    const mvtToday = getMaldivesTimePayload().mvtDate;
    const windowClause = `WHERE op_date >= DATE_SUB(DATE(@mvtToday), INTERVAL @lookbackDays DAY) AND op_date < DATE(@mvtToday)`;

    const dailySql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        SUM(volume) AS daily_volume,
        COUNT(DISTINCT IF(flight_number NOT IN ('', 'N/A', '-'), flight_number, NULL)) AS flight_count,
        COUNT(1) AS refueling_count,
        AVG(volume) AS avg_uplift
      FROM jet_clean
      ${windowClause}
      GROUP BY tx_date
      ORDER BY tx_date ASC
    `;

    const customerSql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        CASE
          WHEN flight_category IN ('Ad-hoc Int', 'Ad-hoc Dom') THEN 'EXTRA / ADHOC FLIGHTS'
          ELSE customer_name
        END AS customer,
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        flight_category AS category,
        SUM(volume) AS daily_volume,
        COUNT(1) AS refueling_count
      FROM jet_clean
      ${windowClause}
      GROUP BY customer, tx_date, category
      ORDER BY customer, tx_date ASC
    `;

    const flightSql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        CASE
          WHEN flight_category IN ('Ad-hoc Int', 'Ad-hoc Dom') THEN 'EXTRA / ADHOC FLIGHTS'
          ELSE customer_name
        END AS customer,
        flight_number,
        FORMAT_DATE('%Y-%m-%d', op_date) AS tx_date,
        flight_category AS category,
        aircraft_type,
        SUM(volume) AS volume,
        COUNT(1) AS refuelings
      FROM jet_clean
      ${windowClause}
        AND flight_number NOT IN ('', 'N/A', '-')
      GROUP BY customer, flight_number, tx_date, category, aircraft_type
      ORDER BY customer, flight_number, tx_date ASC
    `;

    const aircraftSql = `
      ${JET_SALES_CLEAN_CTE}
      SELECT
        aircraft_type,
        SUM(volume) AS total_volume,
        COUNT(1) AS refueling_count,
        AVG(volume) AS avg_uplift,
        COALESCE(STDDEV(volume), 0) AS uplift_std
      FROM jet_clean
      ${windowClause}
      GROUP BY aircraft_type
      HAVING total_volume > 0
      ORDER BY total_volume DESC
    `;

    const params = { mvtToday, lookbackDays };
    const [[dailyRows], [custRows], [flightRows], [acRows]] = await Promise.all([
      bigquery.query({ query: dailySql, params, location: 'US' }),
      bigquery.query({ query: customerSql, params, location: 'US' }),
      bigquery.query({ query: flightSql, params, location: 'US' }),
      bigquery.query({ query: aircraftSql, params, location: 'US' }),
    ]);

    const payload = {
      daily: (dailyRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          txDate: String(r.tx_date || ''),
          dailyVolume: Number(r.daily_volume || 0),
          flightCount: parseInt(String(r.flight_count || '0'), 10) || 0,
          refuelingCount: parseInt(String(r.refueling_count || '0'), 10) || 0,
          avgUplift: Number(r.avg_uplift || 0),
        };
      }),
      customers: (custRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        const dailyVol = Number(r.daily_volume || 0);
        const refs = parseInt(String(r.refueling_count || '0'), 10) || 0;
        return {
          customer: String(r.customer || 'Unknown'),
          txDate: String(r.tx_date || ''),
          category: String(r.category || 'International'),
          dailyVolume: dailyVol,
          refuelingCount: refs,
          avgUplift: refs > 0 ? dailyVol / refs : 0,
        };
      }),
      flights: (flightRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          customer: String(r.customer || 'Unknown'),
          flightNumber: String(r.flight_number || 'N/A'),
          txDate: String(r.tx_date || ''),
          category: String(r.category || 'International'),
          aircraftType: String(r.aircraft_type || 'N/A'),
          volume: Number(r.volume || 0),
          refuelings: parseInt(String(r.refuelings || '0'), 10) || 0,
        };
      }),
      aircraftTypes: (acRows || []).map((raw: any) => {
        const r = cleanBigQueryRow(raw);
        return {
          aircraftType: String(r.aircraft_type || 'N/A'),
          totalVolume: Number(r.total_volume || 0),
          refuelingCount: parseInt(String(r.refueling_count || '0'), 10) || 0,
          avgUplift: Number(r.avg_uplift || 0),
          upliftStd: Number(r.uplift_std || 0),
        };
      }),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] GET /analytics/jet-sales/pattern-volatility error:', err.message);
    res.status(500).json({ error: 'Failed to compute Pattern & Volatility analytics' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Unified All-Column Parameterized BigQuery Archive Search Builder
// ═══════════════════════════════════════════════════════════════════════════
type ArchiveTableKind = 'operations_log' | 'filling_station_log' | 'refueler_loading_log';

const BQ_MONTH_MAP: Record<string, string> = {
  jan: 'jan', january: 'jan',
  feb: 'feb', february: 'feb',
  mar: 'mar', march: 'mar',
  apr: 'apr', april: 'apr',
  may: 'may',
  jun: 'jun', june: 'jun',
  jul: 'jul', july: 'jul',
  aug: 'aug', august: 'aug',
  sep: 'sep', sept: 'sep', september: 'sep',
  oct: 'oct', october: 'oct',
  nov: 'nov', november: 'nov',
  dec: 'dec', december: 'dec',
};

const BQ_MONTH_SHORT = ['', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function safeBqDateExpr(dateCol: string): string {
  return `IF(${dateCol} IS NULL, '', CONCAT(
    COALESCE(FORMAT_DATE('%Y-%m-%d', ${dateCol}), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%d-%b-%y', ${dateCol})), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%d-%b-%Y', ${dateCol})), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%d-%b', ${dateCol})), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%b-%Y', ${dateCol})), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%d %B %Y', ${dateCol})), ''), ' ',
    COALESCE(LOWER(FORMAT_DATE('%B', ${dateCol})), ''), ' ',
    COALESCE(FORMAT_DATE('%d/%m/%Y', ${dateCol}), '')
  ))`;
}

function getAllColumnsExpr(tableKind: ArchiveTableKind): string {
  if (tableKind === 'filling_station_log') {
    return `LOWER(CONCAT(
      COALESCE(CAST(id AS STRING), ''), ' ',
      COALESCE(station, ''), ' ',
      CASE WHEN UPPER(COALESCE(station, '')) = 'LFS' THEN 'landside lfs' WHEN UPPER(COALESCE(station, '')) = 'AFS' THEN 'airside afs' ELSE '' END, ' ',
      COALESCE(fuel_type, ''), ' ',
      COALESCE(vehicle_reg, ''), ' ',
      REGEXP_REPLACE(COALESCE(vehicle_reg, ''), r'[\\s\\-_]', ''), ' ',
      COALESCE(driver_name, ''), ' ',
      COALESCE(invoice_number, ''), ' ',
      CONCAT('mle-', COALESCE(invoice_number, '')), ' ',
      REGEXP_REPLACE(COALESCE(invoice_number, ''), r'[\\s\\-_]', ''), ' ',
      COALESCE(payment_mode, ''), ' ',
      COALESCE(received_by, ''), ' ',
      COALESCE(equipment_name, ''), ' ',
      COALESCE(operator_id, ''), ' ',
      COALESCE(remarks, ''), ' ',
      COALESCE(CAST(volume AS STRING), ''), ' ',
      ${safeBqDateExpr('date')}
    ))`;
  }
  if (tableKind === 'refueler_loading_log') {
    return `LOWER(CONCAT(
      COALESCE(CAST(id AS STRING), ''), ' ',
      COALESCE(source_tank_id, ''), ' ',
      REGEXP_REPLACE(COALESCE(source_tank_id, ''), r'[\\s\\-_]', ''), ' ',
      COALESCE(vehicle_id, ''), ' ',
      REGEXP_REPLACE(COALESCE(vehicle_id, ''), r'[\\s\\-_]', ''), ' ',
      COALESCE(operator_name, ''), ' ',
      COALESCE(supervisor_name, ''), ' ',
      COALESCE(start_time, ''), ' ',
      COALESCE(end_time, ''), ' ',
      COALESCE(CAST(volume AS STRING), ''), ' ',
      COALESCE(CAST(density AS STRING), ''), ' ',
      COALESCE(CAST(temperature AS STRING), ''), ' ',
      CASE WHEN visual_check_passed = TRUE THEN 'visual pass' ELSE 'visual fail' END, ' ',
      CASE WHEN cwd_check_passed = TRUE THEN 'cwd pass' ELSE 'cwd fail' END, ' ',
      ${safeBqDateExpr('date')}
    ))`;
  }
  // operations_log
  return `LOWER(CONCAT(
    COALESCE(CAST(id AS STRING), ''), ' ',
    COALESCE(log_type, ''), ' ',
    COALESCE(flight_number, ''), ' ',
    REGEXP_REPLACE(COALESCE(flight_number, ''), r'[\\s\\-_]', ''), ' ',
    COALESCE(airline, ''), ' ',
    COALESCE(co, ''), ' ',
    COALESCE(aircraft_reg, ''), ' ',
    REGEXP_REPLACE(COALESCE(aircraft_reg, ''), r'[\\s\\-_]', ''), ' ',
    COALESCE(aircraft_type, ''), ' ',
    COALESCE(stand, ''), ' ',
    COALESCE(pit_number, ''), ' ',
    COALESCE(vehicle_id, ''), ' ',
    REGEXP_REPLACE(COALESCE(vehicle_id, ''), r'[\\s\\-_]', ''), ' ',
    COALESCE(delivery_number, ''), ' ',
    REGEXP_REPLACE(COALESCE(delivery_number, ''), r'[\\s\\-_]', ''), ' ',
    COALESCE(int_dom, ''), ' ',
    CASE WHEN is_domestic = TRUE THEN 'dom domestic' ELSE 'int international' END, ' ',
    CASE WHEN is_adhoc = TRUE THEN 'adhoc extra' ELSE '' END, ' ',
    COALESCE(route, ''), ' ',
    COALESCE(destination, ''), ' ',
    COALESCE(status, ''), ' ',
    COALESCE(operator_id, ''), ' ',
    COALESCE(operator_name, ''), ' ',
    COALESCE(tactical_operator, ''), ' ',
    COALESCE(officer, ''), ' ',
    COALESCE(payment_type, ''), ' ',
    COALESCE(remarks, ''), ' ',
    COALESCE(std, ''), ' ',
    COALESCE(tobt, ''), ' ',
    COALESCE(frt_airline, ''), ' ',
    COALESCE(frt_aocc, ''), ' ',
    COALESCE(frt_for, ''), ' ',
    COALESCE(signer_name, ''), ' ',
    COALESCE(signer_designation, ''), ' ',
    COALESCE(signer_email, ''), ' ',
    COALESCE(CAST(volume AS STRING), ''), ' ',
    COALESCE(CAST(meter_open AS STRING), ''), ' ',
    COALESCE(CAST(meter_close AS STRING), ''), ' ',
    COALESCE(CAST(psi AS STRING), ''), ' ',
    COALESCE(CAST(lpm AS STRING), ''), ' ',
    ${safeBqDateExpr('COALESCE(operational_date, DATE(created_at))')}
  ))`;
}

function getFieldColumnExpr(field: string, tableKind: ArchiveTableKind): string | null {
  if (tableKind === 'operations_log') {
    const map: Record<string, string> = {
      flight: "LOWER(CONCAT(COALESCE(flight_number,''), ' ', REGEXP_REPLACE(COALESCE(flight_number,''), r'[\\s\\-_]', '')))",
      flt: "LOWER(CONCAT(COALESCE(flight_number,''), ' ', REGEXP_REPLACE(COALESCE(flight_number,''), r'[\\s\\-_]', '')))",
      airline: "LOWER(CONCAT(COALESCE(airline,''), ' ', COALESCE(co,'')))",
      co: "LOWER(CONCAT(COALESCE(airline,''), ' ', COALESCE(co,'')))",
      cust: "LOWER(CONCAT(COALESCE(airline,''), ' ', COALESCE(co,'')))",
      customer: "LOWER(CONCAT(COALESCE(airline,''), ' ', COALESCE(co,'')))",
      reg: "LOWER(CONCAT(COALESCE(aircraft_reg,''), ' ', REGEXP_REPLACE(COALESCE(aircraft_reg,''), r'[\\s\\-_]', '')))",
      type: "LOWER(COALESCE(aircraft_type,''))",
      ac: "LOWER(COALESCE(aircraft_type,''))",
      eq: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
      equip: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
      rf: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
      hd: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
      veh: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
      stand: "LOWER(COALESCE(stand,''))",
      pit: "LOWER(COALESCE(pit_number,''))",
      ticket: "LOWER(CONCAT(COALESCE(delivery_number,''), ' ', REGEXP_REPLACE(COALESCE(delivery_number,''), r'[\\s\\-_]', '')))",
      tkt: "LOWER(CONCAT(COALESCE(delivery_number,''), ' ', REGEXP_REPLACE(COALESCE(delivery_number,''), r'[\\s\\-_]', '')))",
      inv: "LOWER(CONCAT(COALESCE(delivery_number,''), ' ', REGEXP_REPLACE(COALESCE(delivery_number,''), r'[\\s\\-_]', '')))",
      cat: "LOWER(CONCAT(COALESCE(int_dom,''), ' ', CASE WHEN is_domestic = TRUE THEN 'dom domestic' ELSE 'int international' END, ' ', COALESCE(log_type,'')))",
      operator: "LOWER(CONCAT(COALESCE(operator_id,''), ' ', COALESCE(operator_name,''), ' ', COALESCE(tactical_operator,'')))",
      op: "LOWER(CONCAT(COALESCE(operator_id,''), ' ', COALESCE(operator_name,''), ' ', COALESCE(tactical_operator,'')))",
      officer: "LOWER(COALESCE(officer,''))",
      route: "LOWER(CONCAT(COALESCE(route,''), ' ', COALESCE(destination,'')))",
      remarks: "LOWER(COALESCE(remarks,''))",
      payment: "LOWER(COALESCE(payment_type,''))",
      signer: "LOWER(CONCAT(COALESCE(signer_name,''), ' ', COALESCE(signer_email,'')))",
    };
    return map[field] || null;
  }
  if (tableKind === 'filling_station_log') {
    const map: Record<string, string> = {
      station: "LOWER(CONCAT(COALESCE(station,''), ' ', CASE WHEN UPPER(COALESCE(station,''))='LFS' THEN 'landside' WHEN UPPER(COALESCE(station,''))='AFS' THEN 'airside' ELSE '' END))",
      fuel: "LOWER(COALESCE(fuel_type,''))",
      reg: "LOWER(CONCAT(COALESCE(vehicle_reg,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_reg,''), r'[\\s\\-_]', '')))",
      eq: "LOWER(CONCAT(COALESCE(vehicle_reg,''), ' ', COALESCE(equipment_name,'')))",
      ticket: "LOWER(CONCAT(COALESCE(invoice_number,''), ' mle-', COALESCE(invoice_number,'')))",
      inv: "LOWER(CONCAT(COALESCE(invoice_number,''), ' mle-', COALESCE(invoice_number,'')))",
      operator: "LOWER(CONCAT(COALESCE(operator_id,''), ' ', COALESCE(driver_name,''), ' ', COALESCE(received_by,'')))",
      remarks: "LOWER(COALESCE(remarks,''))",
      payment: "LOWER(COALESCE(payment_mode,''))",
    };
    return map[field] || null;
  }
  // refueler_loading_log
  const map: Record<string, string> = {
    tank: "LOWER(COALESCE(source_tank_id,''))",
    eq: "LOWER(CONCAT(COALESCE(vehicle_id,''), ' ', REGEXP_REPLACE(COALESCE(vehicle_id,''), r'[\\s\\-_]', '')))",
    operator: "LOWER(COALESCE(operator_name,''))",
    officer: "LOWER(COALESCE(supervisor_name,''))",
  };
  return map[field] || null;
}

function buildBigQueryArchiveSearch(
  rawSearch: string,
  tableKind: ArchiveTableKind,
  queryParams: Record<string, any>
): string[] {
  const trimmed = String(rawSearch || '').trim();
  if (!trimmed) return [];

  const allColsExpr = getAllColumnsExpr(tableKind);
  const dateCol = tableKind === 'operations_log' ? 'COALESCE(operational_date, DATE(created_at))' : 'date';
  const clauses: string[] = [];
  let pIdx = 0;
  const nextParam = (val: any) => {
    const key = `st_${pIdx++}`;
    queryParams[key] = val;
    return `@${key}`;
  };

  // Tokenize keeping quoted phrases intact
  const segments: string[] = [];
  const tokRegex = /(-?[a-z]+:"[^"]+"|"[^"]+"|\S+)/gi;
  let m: RegExpExecArray | null;
  while ((m = tokRegex.exec(trimmed)) !== null) {
    segments.push(m[1]);
  }

  const monthNamesPat = Object.keys(BQ_MONTH_MAP).join('|');

  for (const seg of segments) {
    // 1. Negation: -VOID
    if (seg.startsWith('-') && seg.length > 1) {
      const val = seg.slice(1).replace(/^"|"$/g, '').toLowerCase().trim();
      if (val) {
        const p = nextParam(`%${val}%`);
        clauses.push(`NOT (${allColsExpr} LIKE ${p})`);
      }
      continue;
    }

    // 2. Quoted phrase
    if (seg.startsWith('"') && seg.endsWith('"') && seg.length > 2) {
      const val = seg.slice(1, -1).toLowerCase().trim();
      if (val) {
        const p = nextParam(`%${val}%`);
        clauses.push(`(${allColsExpr} LIKE ${p})`);
      }
      continue;
    }

    // 3. key:value structured operator
    const kv = seg.match(/^([a-z]+):(.+)$/i);
    if (kv) {
      const key = kv[1].toLowerCase();
      const val = kv[2].replace(/^"|"$/g, '').trim();
      if (['vol', 'volume', 'qty', 'ltr', 'liters'].includes(key)) {
        const cleanVal = val.replace(/[,l]/gi, '');
        const rangeM = cleanVal.match(/^(\d+(?:\.\d+)?)\.\.(\d+(?:\.\d+)?)$/);
        if (rangeM) {
          const pMin = nextParam(parseFloat(rangeM[1]));
          const pMax = nextParam(parseFloat(rangeM[2]));
          clauses.push(`(COALESCE(volume, 0) >= ${pMin} AND COALESCE(volume, 0) <= ${pMax})`);
          continue;
        }
        const cmpM = cleanVal.match(/^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)$/);
        if (cmpM) {
          const op = cmpM[1] || '=';
          const pNum = nextParam(parseFloat(cmpM[2]));
          clauses.push(`(COALESCE(volume, 0) ${op} ${pNum})`);
          continue;
        }
      }
      if (['date', 'dt', 'on'].includes(key)) {
        const dm = val.toLowerCase().match(new RegExp(`^(\\d{1,2})[-/](${monthNamesPat})(?:[-/](\\d{2}|\\d{4}))?$`));
        if (dm) {
          const dd = String(parseInt(dm[1], 10)).padStart(2, '0');
          const mon = BQ_MONTH_MAP[dm[2]];
          if (dm[3]) {
            const yr = dm[3].length === 2 ? `20${dm[3]}` : dm[3];
            const moIdx = String(BQ_MONTH_SHORT.indexOf(mon)).padStart(2, '0');
            const p = nextParam(`${yr}-${moIdx}-${dd}`);
            clauses.push(`(FORMAT_DATE('%Y-%m-%d', ${dateCol}) = ${p})`);
          } else {
            const p = nextParam(`%${dd}-${mon}%`);
            clauses.push(`(LOWER(FORMAT_DATE('%d-%b', ${dateCol})) LIKE ${p})`);
          }
          continue;
        }
        const p = nextParam(`%${val.toLowerCase()}%`);
        clauses.push(`(LOWER(${safeBqDateExpr(dateCol)}) LIKE ${p})`);
        continue;
      }
      const fieldExpr = getFieldColumnExpr(key, tableKind);
      if (fieldExpr && val) {
        const p = nextParam(`%${val.toLowerCase()}%`);
        clauses.push(`(${fieldExpr} LIKE ${p})`);
        continue;
      }
    }

    // 4. Smart implicit date tokens (e.g. 13-dec, 13-dec-25, 2025-12-13)
    const low = seg.toLowerCase();
    const ddMmm = low.match(new RegExp(`^(\\d{1,2})[-/](${monthNamesPat})(?:[-/](\\d{2}|\\d{4}))?$`));
    if (ddMmm) {
      const dd = String(parseInt(ddMmm[1], 10)).padStart(2, '0');
      const mon = BQ_MONTH_MAP[ddMmm[2]];
      if (ddMmm[3]) {
        const yr = ddMmm[3].length === 2 ? `20${ddMmm[3]}` : ddMmm[3];
        const moIdx = String(BQ_MONTH_SHORT.indexOf(mon)).padStart(2, '0');
        const p = nextParam(`${yr}-${moIdx}-${dd}`);
        clauses.push(`(FORMAT_DATE('%Y-%m-%d', ${dateCol}) = ${p})`);
      } else {
        const p = nextParam(`${dd}-${mon}`);
        clauses.push(`(LOWER(FORMAT_DATE('%d-%b', ${dateCol})) = ${p})`);
      }
      continue;
    }

    // 5. Standalone volume comparison e.g. >30000
    const bareCmp = low.replace(/,/g, '').match(/^(>=|<=|>|<)(\d+(?:\.\d+)?)$/);
    if (bareCmp) {
      const pNum = nextParam(parseFloat(bareCmp[2]));
      clauses.push(`(COALESCE(volume, 0) ${bareCmp[1]} ${pNum})`);
      continue;
    }

    // 6. Standard all-column LIKE match (also matches compact code with spaces/hyphens removed)
    const pLike = nextParam(`%${low}%`);
    clauses.push(`(${allColsExpr} LIKE ${pLike})`);
  }

  return clauses;
}

// ═══════════════════════════════════════════════════════════════════════════
// filling_station_log Endpoints
// ═══════════════════════════════════════════════════════════════════════════
app.get('/filling-station-log', requireAuth, async (req: Request, res: Response) => {
  const { startDate, endDate, searchTerm, page, limit } = req.query;

  let filterClauses: string[] = [];
  const queryParams: Record<string, any> = {};

  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
    filterClauses.push("date >= @startDate");
    queryParams.startDate = String(startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
    filterClauses.push("date <= @endDate");
    queryParams.endDate = String(endDate);
  }
  if (searchTerm) {
    filterClauses.push(...buildBigQueryArchiveSearch(String(searchTerm), 'filling_station_log', queryParams));
  }

  const whereClause = filterClauses.length > 0
    ? `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND ${filterClauses.join(' AND ')}`
    : `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)`;

  const limitCount = Math.min(Math.max(1, parseInt(limit as string) || 50), 500);
  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const offset = (pageNum - 1) * limitCount;
  queryParams.limitCount = limitCount;
  queryParams.offset = offset;

  const countSql = `
    SELECT COUNT(1) AS total, SUM(volume) AS total_volume
    FROM (
      SELECT *,
             ROW_NUMBER() OVER (
               PARTITION BY id
               ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
             ) AS rn
      FROM ${FILLING_STATION_TABLE_REF}
    )
    ${whereClause}
  `;

  const dataSql = `
    SELECT * EXCEPT(rn)
    FROM (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY id
        ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
      ) AS rn
      FROM ${FILLING_STATION_TABLE_REF}
    )
    ${whereClause}
    ORDER BY date DESC, created_at DESC
    LIMIT @limitCount OFFSET @offset
  `;

  try {
    const [[countResult], [rows]] = await Promise.all([
      bigquery.query({ query: countSql, params: queryParams, location: 'US' }),
      bigquery.query({ query: dataSql, params: queryParams, location: 'US' })
    ]);
    const totalCount = countResult ? parseInt(countResult[0]?.total || '0') : 0;
    const totalVolume = countResult ? parseFloat(countResult[0]?.total_volume || '0') : 0;
    res.setHeader('X-Search-Engine', 'fms-all-col-v2');
    res.json({ logs: rows.map(cleanBigQueryRow), totalCount, totalVolume });
  } catch (err: any) {
    console.error('[BigQuery] GET filling-station-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/filling-station-log', requireAuth, async (req: Request, res: Response) => {
  const newId = `fs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const row = {
    id: newId,
    station: req.body.station,
    fuel_type: req.body.fuelType,
    date: req.body.date,
    invoice_number: req.body.invoiceNumber || null,
    vehicle_reg: req.body.vehicleReg,
    driver_name: req.body.driverName || null,
    volume: parseFloat(req.body.volume) || 0,
    payment_mode: req.body.paymentMode || null,
    received_by: req.body.receivedBy || null,
    equipment_name: req.body.equipmentName || null,
    operator_id: req.body.operatorId || null,
    remarks: req.body.remarks || null,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  };
  const activeEntries = Object.entries(row).filter(([_, val]) => val !== null && val !== undefined);
  const columns = activeEntries.map(([k]) => k);
  const paramRefs = columns.map(c => `@${c}`).join(', ');
  const columnList = columns.join(', ');
  const params = Object.fromEntries(activeEntries);
  const sql = `INSERT INTO ${FILLING_STATION_TABLE_REF} (${columnList}) VALUES (${paramRefs})`;
  try {
    await bigquery.query({ query: sql, params, location: 'US' });
    res.status(201).json({ id: newId, message: 'Filling station log entry created.' });
  } catch (err: any) {
    console.error('[BigQuery] POST filling-station-log error:', err.message, err.errors);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/filling-station-log/:id', requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params;
  const updates = req.body as Record<string, any>;
  const fieldMap: Record<string, string> = {
    station: 'station',
    fuelType: 'fuel_type',
    date: 'date',
    invoiceNumber: 'invoice_number',
    vehicleReg: 'vehicle_reg',
    driverName: 'driver_name',
    volume: 'volume',
    paymentMode: 'payment_mode',
    receivedBy: 'received_by',
    equipmentName: 'equipment_name',
    operatorId: 'operator_id',
    remarks: 'remarks',
  };
  const setClauses: string[] = ['updated_at = CURRENT_TIMESTAMP()'];
  const params: Record<string, any> = { record_id: id };
  for (const [js, bq] of Object.entries(fieldMap)) {
    if (js in updates) {
      setClauses.push(`${bq} = @${js}`);
      params[js] = updates[js] ?? null;
    }
  }
  if (setClauses.length === 1) {
    res.status(400).json({ error: 'No valid fields to update.' });
    return;
  }
  const sql = `UPDATE ${FILLING_STATION_TABLE_REF} SET ${setClauses.join(', ')} WHERE id = @record_id`;
  try {
    await bigquery.query({ query: sql, params, location: 'US' });
    res.json({ message: 'Filling station log updated.' });
  } catch (err: any) {
    console.error('[BigQuery] PATCH filling-station-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/filling-station-log/:id', requireAuth, requireRole(...BQ_DELETE_ROLES), async (req: Request, res: Response) => {
  const { id } = req.params;
  const sql = `UPDATE ${FILLING_STATION_TABLE_REF} SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP() WHERE id = @record_id`;
  try {
    await bigquery.query({ query: sql, params: { record_id: id }, location: 'US' });
    res.json({ message: 'Filling station log deleted.' });
  } catch (err: any) {
    console.error('[BigQuery] DELETE filling-station-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// refueler_loading_log Endpoints
// ═══════════════════════════════════════════════════════════════════════════
app.get('/refueler-loading-log', requireAuth, async (req: Request, res: Response) => {
  const { startDate, endDate, searchTerm, page, limit } = req.query;

  let filterClauses: string[] = [];
  const queryParams: Record<string, any> = {};

  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
    filterClauses.push("date >= @startDate");
    queryParams.startDate = String(startDate);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
    filterClauses.push("date <= @endDate");
    queryParams.endDate = String(endDate);
  }
  if (searchTerm) {
    filterClauses.push(...buildBigQueryArchiveSearch(String(searchTerm), 'refueler_loading_log', queryParams));
  }

  const whereClause = filterClauses.length > 0
    ? `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND ${filterClauses.join(' AND ')}`
    : `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)`;

  const limitCount = Math.min(Math.max(1, parseInt(limit as string) || 50), 500);
  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const offset = (pageNum - 1) * limitCount;
  queryParams.limitCount = limitCount;
  queryParams.offset = offset;

  const countSql = `
    SELECT COUNT(1) AS total, SUM(volume) AS total_volume
    FROM (
      SELECT *,
             ROW_NUMBER() OVER (
               PARTITION BY id
               ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
             ) AS rn
      FROM ${REFUELER_LOADING_TABLE_REF}
    )
    ${whereClause}
  `;

  const dataSql = `
    SELECT * EXCEPT(rn)
    FROM (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY id
        ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
      ) AS rn
      FROM ${REFUELER_LOADING_TABLE_REF}
    )
    ${whereClause}
    ORDER BY date DESC, created_at DESC
    LIMIT @limitCount OFFSET @offset
  `;
  try {
    const [[countResult], [rows]] = await Promise.all([
      bigquery.query({ query: countSql, params: queryParams, location: 'US' }),
      bigquery.query({ query: dataSql, params: queryParams, location: 'US' })
    ]);
    const totalCount = countResult ? parseInt(countResult[0]?.total || '0') : 0;
    const totalVolume = countResult ? parseFloat(countResult[0]?.total_volume || '0') : 0;
    res.setHeader('X-Search-Engine', 'fms-all-col-v2');
    res.json({ logs: rows.map(cleanBigQueryRow), totalCount, totalVolume });
  } catch (err: any) {
    console.error('[BigQuery] GET refueler-loading-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/refueler-loading-log', requireAuth, async (req: Request, res: Response) => {
  const newId = `rl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const row = {
    id: newId,
    source_tank_id: req.body.sourceTankId,
    vehicle_id: req.body.vehicleId,
    volume: parseFloat(req.body.volume) || 0,
    start_time: req.body.startTime || null,
    end_time: req.body.endTime || null,
    date: req.body.date,
    visual_check_passed: !!req.body.visualCheckPassed,
    cwd_check_passed: !!req.body.cwdCheckPassed,
    density: req.body.density ? parseFloat(req.body.density) : null,
    temperature: req.body.temperature ? parseFloat(req.body.temperature) : null,
    operator_name: req.body.operatorName || null,
    supervisor_name: req.body.supervisorName || null,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  };
  const activeEntries = Object.entries(row).filter(([_, val]) => val !== null && val !== undefined);
  const columns = activeEntries.map(([k]) => k);
  const paramRefs = columns.map(c => `@${c}`).join(', ');
  const columnList = columns.join(', ');
  const params = Object.fromEntries(activeEntries);
  const sql = `INSERT INTO ${REFUELER_LOADING_TABLE_REF} (${columnList}) VALUES (${paramRefs})`;
  try {
    await bigquery.query({ query: sql, params, location: 'US' });
    res.status(201).json({ id: newId, message: 'Refueler loading log entry created.' });
  } catch (err: any) {
    console.error('[BigQuery] POST refueler-loading-log error:', err.message, err.errors);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/refueler-loading-log/:id', requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params;
  const updates = req.body as Record<string, any>;
  const fieldMap: Record<string, string> = {
    sourceTankId: 'source_tank_id',
    vehicleId: 'vehicle_id',
    volume: 'volume',
    startTime: 'start_time',
    endTime: 'end_time',
    date: 'date',
    visualCheckPassed: 'visual_check_passed',
    cwdCheckPassed: 'cwd_check_passed',
    density: 'density',
    temperature: 'temperature',
    operatorName: 'operator_name',
    supervisorName: 'supervisor_name',
  };
  const setClauses: string[] = ['updated_at = CURRENT_TIMESTAMP()'];
  const params: Record<string, any> = { record_id: id };
  for (const [js, bq] of Object.entries(fieldMap)) {
    if (js in updates) {
      setClauses.push(`${bq} = @${js}`);
      params[js] = updates[js] ?? null;
    }
  }
  if (setClauses.length === 1) {
    res.status(400).json({ error: 'No valid fields to update.' });
    return;
  }
  const sql = `UPDATE ${REFUELER_LOADING_TABLE_REF} SET ${setClauses.join(', ')} WHERE id = @record_id`;
  try {
    await bigquery.query({ query: sql, params, location: 'US' });
    res.json({ message: 'Refueler loading log updated.' });
  } catch (err: any) {
    console.error('[BigQuery] PATCH refueler-loading-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/refueler-loading-log/:id', requireAuth, requireRole(...BQ_DELETE_ROLES), async (req: Request, res: Response) => {
  const { id } = req.params;
  const sql = `UPDATE ${REFUELER_LOADING_TABLE_REF} SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP() WHERE id = @record_id`;
  try {
    await bigquery.query({ query: sql, params: { record_id: id }, location: 'US' });
    res.json({ message: 'Refueler loading log deleted.' });
  } catch (err: any) {
    console.error('[BigQuery] DELETE refueler-loading-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// GET /operations-log   — list all (non-deleted) entries
// ═══════════════════════════════════════════════════════════════════════════
app.get('/operations-log', requireAuth, async (req: Request, res: Response) => {
  const { startDate, endDate, searchTerm, logType, flightCategory, equipmentId, page, limit, sortField, sortOrder } = req.query;

  let filterClauses = [];
  const queryParams: Record<string, any> = {};

  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
    filterClauses.push(`COALESCE(operational_date, DATE(created_at)) >= DATE('${String(startDate)}')`);
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
    filterClauses.push(`COALESCE(operational_date, DATE(created_at)) <= DATE('${String(endDate)}')`);
  }
  if (searchTerm) {
    filterClauses.push(...buildBigQueryArchiveSearch(String(searchTerm), 'operations_log', queryParams));
  }

  // Handle logType filter in database
  if (logType === 'FLIGHT') {
    filterClauses.push(`( 
      (log_type = 'FLIGHT' OR log_type IS NULL) 
      AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'SEAPLANE') 
      AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'GROUND-') 
      AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'VESSEL-') 
      AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'LOAD-') 
      AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%SEAPLANE%' 
      AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%LOCAL SALES%' 
      AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%OTHERS%' 
      AND NOT UPPER(COALESCE(route, '')) = 'SEA'
      AND NOT UPPER(COALESCE(int_dom, '')) = 'SEA'
    )`);
  } else if (logType === 'SEAPLANE') {
    filterClauses.push(`( 
      log_type = 'SEAPLANE' 
      OR STARTS_WITH(COALESCE(flight_number, ''), 'SEAPLANE-') 
      OR UPPER(COALESCE(airline, co, '')) LIKE '%SEAPLANE%' 
      OR UPPER(COALESCE(route, '')) = 'SEA'
      OR UPPER(COALESCE(int_dom, '')) = 'SEA'
    )`);
  } else if (logType === 'MARINE') {
    filterClauses.push(`( 
      log_type = 'MARINE' 
      OR STARTS_WITH(COALESCE(flight_number, ''), 'VESSEL-') 
      OR UPPER(COALESCE(airline, co, '')) LIKE '%LOCAL SALES%' 
      OR UPPER(COALESCE(airline, co, '')) LIKE '%OTHERS%' 
    )`);
  } else if (logType === 'TOTALIZER_READINGS') {
    filterClauses.push(`(
      NOT STARTS_WITH(COALESCE(flight_number, ''), 'SEAPLANE') 
      AND vehicle_id IS NOT NULL 
      AND vehicle_id != 'N/A' 
      AND UPPER(vehicle_id) != 'N/A'
      AND NOT UPPER(vehicle_id) LIKE '%SCADA%' 
      AND NOT vehicle_id LIKE '%/%'
      AND (STARTS_WITH(UPPER(vehicle_id), 'RF') OR STARTS_WITH(UPPER(vehicle_id), 'HD'))
      AND meter_open IS NOT NULL
    )`);
    if (equipmentId && equipmentId !== 'ALL') {
      filterClauses.push("(vehicle_id = @equipmentId OR REPLACE(vehicle_id, '-', '') = REPLACE(@equipmentId, '-', ''))");
      queryParams.equipmentId = equipmentId;
    }
  }

  // Handle flightCategory filter for flights
  if (logType === 'FLIGHT' && flightCategory && flightCategory !== 'ALL') {
    if (flightCategory === 'DOM') {
      filterClauses.push("(is_domestic = TRUE OR UPPER(COALESCE(int_dom, '')) = 'DOM')");
    } else if (flightCategory === 'INT') {
      filterClauses.push("(is_domestic = FALSE AND UPPER(COALESCE(int_dom, '')) = 'INT')");
    } else if (flightCategory === 'VOID') {
      filterClauses.push("UPPER(COALESCE(int_dom, '')) = 'VOID'");
    }
  }

  const whereClause = filterClauses.length > 0
    ? `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND ${filterClauses.join(' AND ')}`
    : `WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)`;

  // Pagination parameters (strictly clamped & parameterized)
  const limitCount = Math.min(Math.max(1, parseInt(limit as string) || 50), 500);
  const pageNum = Math.max(1, parseInt(page as string) || 1);
  const offset = (pageNum - 1) * limitCount;
  queryParams.limitCount = limitCount;
  queryParams.offset = offset;

  // Sorting
  let orderBy = "COALESCE(operational_date, date(created_at)) DESC, created_at DESC";
  if (sortField === 'ticket') {
    orderBy = `delivery_number ${sortOrder === 'asc' ? 'ASC' : 'DESC'}, COALESCE(operational_date, date(created_at)) DESC`;
  } else if (sortField === 'meterOpen') {
    orderBy = `COALESCE(meter_open, 0) ${sortOrder === 'asc' ? 'ASC' : 'DESC'}`;
  } else if (sortField === 'meterClose') {
    orderBy = `COALESCE(meter_close, COALESCE(meter_open, 0) + COALESCE(volume, 0)) ${sortOrder === 'asc' ? 'ASC' : 'DESC'}`;
  } else if (sortField === 'date') {
    orderBy = `COALESCE(operational_date, date(created_at)) ${sortOrder === 'asc' ? 'ASC' : 'DESC'}, created_at ${sortOrder === 'asc' ? 'ASC' : 'DESC'}`;
  }

  // Count Query
  const countSql = `
    SELECT COUNT(1) AS total, SUM(volume) AS total_volume
    FROM (
      SELECT *,
             ROW_NUMBER() OVER (
               PARTITION BY id
               ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
             ) AS rn
      FROM ${TABLE_REF}
    )
    ${whereClause}
  `;

  // Data Query
  const dataSql = `
    SELECT * EXCEPT(rn)
    FROM (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY id
        ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
      ) AS rn
      FROM ${TABLE_REF}
    )
    ${whereClause}
    ORDER BY ${orderBy}
    LIMIT @limitCount OFFSET @offset
  `;

  console.log(`[BigQuery SQL]\n${dataSql.trim()}`);
  try {
    const [[countResult], [rows]] = await Promise.all([
      bigquery.query({ query: countSql, params: queryParams, location: 'US' }),
      bigquery.query({ query: dataSql, params: queryParams, location: 'US' })
    ]);
    const totalCount = countResult ? parseInt(countResult[0]?.total || '0') : 0;
    const totalVolume = countResult ? parseFloat(countResult[0]?.total_volume || '0') : 0;
    res.setHeader('X-Search-Engine', 'fms-all-col-v2');
    res.json({ logs: rows.map(rowToLog), totalCount, totalVolume });
  } catch (err: any) {
    console.error('[BigQuery] GET operations-log error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// POST /operations-log  — insert new log entry
// ═══════════════════════════════════════════════════════════════════════════
app.post('/operations-log', requireAuth, async (req: Request, res: Response) => {
  const newId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const row = logToRow(req.body, newId);
  console.log(`[BigQuery SQL] INSERT → id=${newId}, delivery_number=${row.delivery_number}`);

  // Backend duplicate ticket check across all Jet A-1 operations (FLIGHT, SEAPLANE, MARINE)
  if (row.delivery_number) {
    const rawDelivery = String(row.delivery_number).trim();
    const digitsOnly = rawDelivery.replace(/\D/g, '');
    if (digitsOnly.length >= 4) {
      try {
        const checkSql = `
          SELECT id, flight_number, delivery_number, log_type 
          FROM ${TABLE_REF} 
          WHERE is_deleted IS NOT TRUE 
            AND (
              delivery_number = @rawDelivery 
              OR delivery_number = @mleFormatted
              OR REGEXP_REPLACE(delivery_number, r'\\D', '') = @digitsOnly
            )
          LIMIT 1
        `;
        const [existing] = await bigquery.query({
          query: checkSql,
          params: {
            rawDelivery,
            mleFormatted: `MLE-${digitsOnly}`,
            digitsOnly
          },
          location: 'US'
        });
        if (existing && existing.length > 0) {
          const matched = existing[0];
          return res.status(409).json({
            error: `Delivery ticket number ${rawDelivery} is already used in ${matched.log_type || 'Operations'} (${matched.flight_number || matched.delivery_number}). Each ticket number must be unique.`,
            duplicateLog: matched
          });
        }
      } catch (checkErr: any) {
        console.warn('[BigQuery] Duplicate ticket check skipped on error:', checkErr.message);
      }
    }
  }

  // Build column list and parameter map from the row object, filtering out null/undefined values
  const activeEntries = Object.entries(row).filter(([_, val]) => val !== null && val !== undefined);
  const columns = activeEntries.map(([k]) => k);
  const paramRefs = columns.map(c => `@${c}`).join(', ');
  const columnList = columns.join(', ');

  // Build typed params for BigQuery parameterized query (only non-null fields)
  const params = Object.fromEntries(activeEntries);

  const sql = `INSERT INTO ${TABLE_REF} (${columnList}) VALUES (${paramRefs})`;

  try {
    await bigquery.query({ query: sql, params, location: 'US' });
    res.status(201).json({ id: newId, message: 'Log entry created.' });
  } catch (err: any) {
    console.error('[BigQuery] POST error:', err.message, err.errors);
    if (err.message && err.message.includes('is not present in table')) {
      try {
        console.log('[BigQuery] Missing column detected during INSERT. Running auto-alter and retrying...');
        await bigquery.query({
          query: `ALTER TABLE \`${DATASET_ID}.${TABLE_ID}\`
            ADD COLUMN IF NOT EXISTS std STRING,
            ADD COLUMN IF NOT EXISTS tobt STRING,
            ADD COLUMN IF NOT EXISTS frt_airline STRING,
            ADD COLUMN IF NOT EXISTS frt_aocc STRING,
            ADD COLUMN IF NOT EXISTS frt_for STRING`,
          location: 'US'
        });
        await bigquery.query({ query: sql, params, location: 'US' });
        return res.status(201).json({ id: newId, message: 'Log entry created after schema update.' });
      } catch (retryErr: any) {
        console.warn('[BigQuery] Auto-alter retry failed, falling back to safe columns:', retryErr.message);
        try {
          const safeActiveEntries = activeEntries.filter(([k]) => !['std', 'tobt', 'frt_airline', 'frt_aocc', 'frt_for'].includes(k));
          const safeColumns = safeActiveEntries.map(([k]) => k).join(', ');
          const safeParamRefs = safeActiveEntries.map(([k]) => `@${k}`).join(', ');
          const safeParams = Object.fromEntries(safeActiveEntries);
          const safeSql = `INSERT INTO ${TABLE_REF} (${safeColumns}) VALUES (${safeParamRefs})`;
          await bigquery.query({ query: safeSql, params: safeParams, location: 'US' });
          return res.status(201).json({ id: newId, message: 'Log entry created (safe fallback).' });
        } catch (fallbackErr: any) {
          console.error('[BigQuery] Fallback insert error:', fallbackErr.message);
        }
      }
    }
    res.status(500).json({ error: err.message, details: err.errors });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// PATCH /operations-log/:id  — update fields of an existing entry
// ═══════════════════════════════════════════════════════════════════════════
const PARAM_TYPES: Record<string, string> = {
  record_id: 'STRING',
  flightNumber: 'STRING',
  aircraftReg: 'STRING',
  aircraftType: 'STRING',
  stand: 'STRING',
  operatorId: 'STRING',
  vehicleId: 'STRING',
  status: 'STRING',
  deliveryNumber: 'STRING',
  meterOpen: 'FLOAT64',
  meterClose: 'FLOAT64',
  volume: 'FLOAT64',
  panelCheck: 'BOOL',
  walkAroundCheck: 'BOOL',
  appearanceCheck: 'BOOL',
  waterCheck: 'BOOL',
  timestampArrived: 'TIMESTAMP',
  timestampPosition: 'TIMESTAMP',
  timestampStart: 'TIMESTAMP',
  timestampInitialEnd: 'TIMESTAMP',
  timestampFinalStart: 'TIMESTAMP',
  timestampFinalEnd: 'TIMESTAMP',
  timestampClearance: 'TIMESTAMP',
  remarks: 'STRING',
  tacticalOperator: 'STRING',
  logType: 'STRING',
  route: 'STRING',
  co: 'STRING',
  isDomestic: 'BOOL',
  airline: 'STRING',
  operationalDate: 'STRING',
  pitNumber: 'STRING',
  isAdhoc: 'BOOL',
  psi: 'FLOAT64',
  lpm: 'FLOAT64',
  officer: 'STRING',
  operatorName: 'STRING',
  destination: 'STRING',
  paymentType: 'STRING',
  std: 'STRING',
  tobt: 'STRING',
  frtAirline: 'STRING',
  frtAocc: 'STRING',
  frtFor: 'STRING',
};

app.patch('/operations-log/:id', requireAuth, async (req: Request, res: Response) => {
  const { id } = req.params;
  const body = req.body as Record<string, any>;
  const updates: Record<string, any> = { ...body };
  delete updates._existingDeliveryNumber;

  // Map camelCase → snake_case columns
  const fieldMap: Record<string, string> = {
    flightNumber:        'flight_number',
    aircraftReg:         'aircraft_reg',
    aircraftType:        'aircraft_type',
    stand:               'stand',
    operatorId:          'operator_id',
    vehicleId:           'vehicle_id',
    status:              'status',
    deliveryNumber:      'delivery_number',
    meterOpen:           'meter_open',
    meterClose:          'meter_close',
    volume:              'volume',
    panelCheck:          'panel_check',
    walkAroundCheck:     'walk_around_check',
    appearanceCheck:     'appearance_check',
    waterCheck:          'water_check',
    timestampArrived:    'timestamp_arrived',
    timestampPosition:   'timestamp_position',
    timestampStart:      'timestamp_start',
    timestampInitialEnd: 'timestamp_initial_end',
    timestampFinalStart: 'timestamp_final_start',
    timestampFinalEnd:   'timestamp_final_end',
    timestampClearance:  'timestamp_clearance',
    remarks:             'remarks',
    tacticalOperator:    'tactical_operator',
    logType:             'log_type',
    route:               'route',
    co:                  'co',
    isDomestic:          'is_domestic',
    airline:             'airline',
    operationalDate:     'operational_date',
    pitNumber:           'pit_number',
    isAdhoc:             'is_adhoc',
    psi:                 'psi',
    lpm:                 'lpm',
    officer:             'officer',
    operatorName:        'operator_name',
    destination:         'destination',
    paymentType:         'payment_type',
    std:                 'std',
    tobt:                'tobt',
    frtAirline:          'frt_airline',
    frtAocc:             'frt_aocc',
    frtFor:              'frt_for',
  };

  // Always enforce server-side duplicate delivery ticket uniqueness whenever deliveryNumber is submitted (never trust client bypass flags)
  if (updates.deliveryNumber) {
    const rawDelivery = String(updates.deliveryNumber).trim();
    const digitsOnly = rawDelivery.replace(/\D/g, '');

    if (digitsOnly.length >= 4) {
      try {
        const checkSql = `
          SELECT id, flight_number, delivery_number, log_type 
          FROM ${TABLE_REF} 
          WHERE is_deleted IS NOT TRUE 
            AND id != @record_id
            AND (
              delivery_number = @rawDelivery 
              OR delivery_number = @mleFormatted
              OR REGEXP_REPLACE(delivery_number, r'\\D', '') = @digitsOnly
            )
          LIMIT 1
        `;
        const [existing] = await bigquery.query({
          query: checkSql,
          params: {
            record_id: id,
            rawDelivery,
            mleFormatted: `MLE-${digitsOnly}`,
            digitsOnly
          },
          location: 'US'
        });
        if (existing && existing.length > 0) {
          const matched = existing[0];
          return res.status(409).json({
            error: `Delivery ticket number ${rawDelivery} is already used in ${matched.log_type || 'Operations'} (${matched.flight_number || matched.delivery_number}). Each ticket number must be unique.`,
            duplicateLog: matched
          });
        }
      } catch (checkErr: any) {
        console.warn('[BigQuery] Duplicate ticket check on PATCH skipped on error:', checkErr.message);
      }
    }
  }

  const setClauses: string[] = ['updated_at = CURRENT_TIMESTAMP()'];
  const params: Record<string, any> = { record_id: id };

  for (const [js, bq] of Object.entries(fieldMap)) {
    if (js in updates) {
      setClauses.push(`${bq} = @${js}`);
      params[js] = (updates[js] === '' || updates[js] === undefined) ? null : updates[js];
    }
  }

  if (setClauses.length === 1) {
    res.status(400).json({ error: 'No valid fields to update.' });
    return;
  }

  const sql = `
    UPDATE ${TABLE_REF}
    SET ${setClauses.join(', ')}
    WHERE id = @record_id
  `;
  console.log(`[BigQuery SQL] UPDATE id=${id} SET ${setClauses.join(', ')}`);

  // Build the parameter types mapping to handle null values in BigQuery query execution
  const types: Record<string, string> = {};
  for (const key of Object.keys(params)) {
    if (PARAM_TYPES[key]) {
      types[key] = PARAM_TYPES[key];
    }
  }

  try {
    await bigquery.query({ query: sql, params, location: 'US', types });
    res.json({ message: 'Log entry updated.' });
  } catch (err: any) {
    console.error('[BigQuery] PATCH error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// DELETE /operations-log/:id  — soft-delete (is_deleted = TRUE, Managers/Admin only)
// ═══════════════════════════════════════════════════════════════════════════
app.delete('/operations-log/:id', requireAuth, requireRole(...BQ_DELETE_ROLES), async (req: Request, res: Response) => {
  const { id } = req.params;
  const updateSql = `
    UPDATE ${TABLE_REF}
    SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP()
    WHERE id = @record_id
  `;
  console.log(`[BigQuery SQL] SOFT DELETE id=${id}`);
  try {
    await bigquery.query({ query: updateSql, params: { record_id: id }, location: 'US' });
    res.json({ message: 'Log entry deleted.' });
  } catch (err: any) {
    // If the row is in the streaming buffer, fall back to inserting a tombstone row.
    // The GET query deduplicates by id (latest updated_at wins), so this tombstone
    // will mask the original buffered row.
    if (err.message && err.message.includes('streaming buffer')) {
      console.warn(`[BigQuery] Row ${id} is in streaming buffer — inserting tombstone row`);
      const tombstoneSql = `
        INSERT INTO ${TABLE_REF} (id, log_type, is_deleted, created_at, updated_at)
        VALUES (@record_id, 'TOMBSTONE', TRUE, CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP())
      `;
      try {
        await bigquery.query({ query: tombstoneSql, params: { record_id: id }, location: 'US' });
        res.json({ message: 'Log entry deleted.' });
      } catch (tombstoneErr: any) {
        console.error('[BigQuery] Tombstone INSERT error:', tombstoneErr.message);
        res.status(500).json({ error: tombstoneErr.message });
      }
    } else {
      console.error('[BigQuery] DELETE error:', err.message);
      res.status(500).json({ error: err.message });
    }
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// POST /migrate-legacy-data — import batch of legacy flight records (ADMIN only)
// ═══════════════════════════════════════════════════════════════════════════
app.post('/migrate-legacy-data', requireAuth, requireRole('ADMIN'), async (req: Request, res: Response) => {
  const records = req.body?.records;
  if (!Array.isArray(records) || records.length === 0) {
    res.status(400).json({ error: 'Payload must contain a non-empty "records" array.' });
    return;
  }

  console.log(`[Migration] Starting import for ${records.length} legacy records...`);

  const parseTime = (dateStr?: string | null, timeStr?: string | null): string | null => {
    if (!dateStr || !timeStr || !timeStr.trim() || timeStr.trim() === '-') return null;
    const cleanTime = timeStr.trim();
    const match = cleanTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return null;
    const h = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    const s = match[3] ? parseInt(match[3], 10) : 0;
    if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return null;
    const hh = String(h).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return `${dateStr}T${hh}:${mm}:${ss}.000Z`;
  };

  const rowsToInsert = records.map((rec: any) => {
    const deliveryNo = rec.DELIVERY_NO !== undefined && rec.DELIVERY_NO !== null ? String(rec.DELIVERY_NO) : '';
    const id = deliveryNo ? `hist-${deliveryNo}` : `hist-gen-${Math.random().toString(36).slice(2, 10)}`;
    const dateStr = rec.DATE ? String(rec.DATE).split('T')[0] : null;
    const intDomRaw = String(rec.INT_DOM || '').toUpperCase();
    const isDomestic = intDomRaw.includes('DOM');

    return {
      id,
      log_type:              'FLIGHT',
      flight_number:         rec.FLIGHT || null,
      aircraft_reg:          rec.AIRCRAFT_REG || null,
      aircraft_type:         rec.AIRCRAFT_TYPE || null,
      stand:                 rec.STAND || null,
      operator_id:           null,
      vehicle_id:            rec.RF_NO || null,
      status:                'COMPLETED',
      delivery_number:       deliveryNo || null,
      meter_open:            null,
      meter_close:           null,
      volume:                rec.VOLUME !== null && rec.VOLUME !== undefined ? parseFloat(rec.VOLUME) : null,
      panel_check:           true,
      walk_around_check:     true,
      appearance_check:      true,
      water_check:           true,
      timestamp_arrived:     parseTime(dateStr, rec.ARRIVED),
      timestamp_position:    parseTime(dateStr, rec.ARRIVED),
      timestamp_start:       parseTime(dateStr, rec.STARTED),
      timestamp_initial_end: null,
      timestamp_final_start: null,
      timestamp_final_end:   parseTime(dateStr, rec.ENDED),
      timestamp_clearance:   parseTime(dateStr, rec.ENDED),
      remarks:               rec.CUSTOMER_NAME ? `Customer: ${rec.CUSTOMER_NAME}` : null,
      tactical_operator:     rec.RF_OPERATOR || null,
      route:                 null,
      co:                    rec.CUSTOMER_NAME || null,
      is_domestic:           isDomestic,
      airline:               rec.CUSTOMER_NAME || null,
      operational_date:      dateStr,
      pit_number:            rec.PIT_NO || null,
      is_adhoc:              false,
      psi:                   rec.Psi !== null && rec.Psi !== undefined ? parseFloat(rec.Psi) : null,
      lpm:                   rec.LPM !== null && rec.LPM !== undefined ? parseFloat(rec.LPM) : null,
      officer:               rec.OFFICER || null,
      operator_name:         rec.OPERATOR_NAME || null,
      destination:           null,
      payment_type:          rec.OR_CREDIT || null,
      is_deleted:            false,
      created_at:            dateStr ? `${dateStr}T00:00:00.000Z` : new Date().toISOString(),
      updated_at:            new Date().toISOString(),
    };
  });

  // Batch insert into BigQuery (chunks of 500)
  const BATCH_SIZE = 500;
  let insertedCount = 0;
  let errorCount = 0;

  try {
    for (let i = 0; i < rowsToInsert.length; i += BATCH_SIZE) {
      const chunk = rowsToInsert.slice(i, i + BATCH_SIZE);
      const dataset = bigquery.dataset(DATASET_ID);
      const table = dataset.table(TABLE_ID);
      
      try {
        await table.insert(chunk, { skipInvalidRows: true, ignoreUnknownValues: true });
        insertedCount += chunk.length;
        console.log(`[Migration] Inserted chunk ${i / BATCH_SIZE + 1} (${insertedCount}/${rowsToInsert.length})`);
      } catch (err: any) {
        console.error(`[Migration] Chunk ${i / BATCH_SIZE + 1} insert error:`, err.message, err.errors);
        errorCount += chunk.length;
      }
    }
    res.json({ message: `Migration complete. Inserted: ${insertedCount}, Errors: ${errorCount}` });
  } catch (err: any) {
    console.error('[Migration] Fatal error:', err.message);
    res.status(500).json({ error: err.message, insertedCount, errorCount });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// GET /master-db-records — query distinct historical airlines, flight numbers, regs & types (15m cached)
// ═══════════════════════════════════════════════════════════════════════════
app.get('/master-db-records', requireAuth, async (req: Request, res: Response) => {
  try {
    const force = req.query.force === 'true';
    const summaryOnly = req.query.summaryOnly === 'true';
    const rawStartDate = String(req.query.startDate || '2025-01-01').trim();
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStartDate) ? rawStartDate : '2025-01-01';
    const cacheKey = `${summaryOnly ? 'master_db_summary' : 'master_db_records'}:${startDate}`;
    const cached = !force ? getCached<any>(cacheKey) : null;
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      res.json(cached);
      return;
    }

    const baseFlightCte = `
      WITH deduped_flights AS (
        SELECT * EXCEPT(rn)
        FROM (
          SELECT *,
                 ROW_NUMBER() OVER (
                   PARTITION BY id
                   ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC
                 ) AS rn
          FROM ${TABLE_REF}
        )
        WHERE rn = 1
          AND COALESCE(is_deleted, FALSE) = FALSE
          AND COALESCE(operational_date, DATE(created_at)) >= DATE('${startDate}')
          AND (log_type = 'FLIGHT' OR log_type IS NULL)
          AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'SEAPLANE')
          AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'GROUND-')
          AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'VESSEL-')
          AND NOT STARTS_WITH(COALESCE(flight_number, ''), 'LOAD-')
          AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%SEAPLANE%'
          AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%LOCAL SALES%'
          AND NOT UPPER(COALESCE(airline, co, '')) LIKE '%OTHERS%'
          AND NOT UPPER(COALESCE(route, '')) = 'SEA'
          AND NOT UPPER(COALESCE(int_dom, '')) = 'SEA'
      )
    `;

    const summaryQuery = `
      ${baseFlightCte}
      SELECT
        COUNT(1) AS total_flight_rows,
        COUNTIF(UPPER(TRIM(COALESCE(int_dom, ''))) IN ('INT', 'DOM')) AS total_log_records,
        COUNTIF(UPPER(TRIM(COALESCE(int_dom, ''))) = 'INT') AS int_log_records,
        COUNTIF(UPPER(TRIM(COALESCE(int_dom, ''))) = 'DOM') AS dom_log_records
      FROM deduped_flights
    `;

    if (summaryOnly) {
      const [summaryRows] = await bigquery.query({ query: summaryQuery, location: 'US' });
      const s = summaryRows?.[0] || {};
      const payload = {
        startDate,
        totalFlightRows: Number(s.total_flight_rows || 0),
        totalLogRecords: Number(s.total_log_records || 0),
        intLogRecords: Number(s.int_log_records || 0),
        domLogRecords: Number(s.dom_log_records || 0),
      };
      setCached(cacheKey, payload, 15 * 60 * 1000);
      res.setHeader('X-Cache', 'MISS');
      res.json(payload);
      return;
    }

    const recordsQuery = `
      ${baseFlightCte}
      SELECT
        UPPER(TRIM(int_dom)) AS int_dom,
        TRIM(airline) AS airline_name,
        UPPER(TRIM(flight_number)) AS flight_number,
        UPPER(TRIM(aircraft_reg)) AS aircraft_reg,
        TRIM(ANY_VALUE(aircraft_type)) AS aircraft_type,
        COUNT(*) AS record_count
      FROM deduped_flights
      WHERE UPPER(TRIM(COALESCE(int_dom, ''))) IN ('INT', 'DOM')
        AND airline IS NOT NULL AND TRIM(airline) != ''
        AND flight_number IS NOT NULL AND TRIM(flight_number) != ''
        AND aircraft_reg IS NOT NULL AND TRIM(aircraft_reg) != ''
      GROUP BY 1, 2, 3, 4
      ORDER BY airline_name, flight_number, aircraft_reg
    `;

    const [[summaryRows], [rows]] = await Promise.all([
      bigquery.query({ query: summaryQuery, location: 'US' }),
      bigquery.query({ query: recordsQuery, location: 'US' }),
    ]);

    const s = summaryRows?.[0] || {};
    const payload = {
      startDate,
      count: rows.length,
      totalFlightRows: Number(s.total_flight_rows || 0),
      totalLogRecords: Number(s.total_log_records || 0),
      intLogRecords: Number(s.int_log_records || 0),
      domLogRecords: Number(s.dom_log_records || 0),
      records: rows.map((r: any) => ({
        int_dom: r.int_dom,
        airline_name: r.airline_name,
        flight_number: r.flight_number,
        aircraft_reg: r.aircraft_reg,
        aircraft_type: r.aircraft_type,
        record_count: Number(r.record_count || 0),
      })),
    };
    setCached(cacheKey, payload, 15 * 60 * 1000);
    setCached(`master_db_summary:${startDate}`, {
      startDate,
      totalFlightRows: payload.totalFlightRows,
      totalLogRecords: payload.totalLogRecords,
      intLogRecords: payload.intLogRecords,
      domLogRecords: payload.domLogRecords,
    }, 15 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery Master DB] Query error:', err.message);
    res.status(500).json({ error: 'Failed to retrieve master DB records' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// Web Push Notifications API
// ═══════════════════════════════════════════════════════════════════════════
app.get('/api/push/status', requireAuth, (req: Request, res: Response) => {
  res.json({
    initialized: pushService.isReady(),
    publicKey: VAPID_PUBLIC_KEY
  });
});

app.post('/api/push/config', requireAuth, requireRole('ADMIN'), (req: Request, res: Response) => {
  const { publicKey, privateKey, subject } = req.body;
  if (!publicKey || !privateKey) {
    return res.status(400).json({ error: 'publicKey and privateKey are required' });
  }
  pushService.initVapid(publicKey, privateKey, subject || VAPID_SUBJECT);
  res.json({ success: true, message: 'VAPID configuration updated' });
});

app.post('/api/push/send', requireAuth, requireRole(...PUSH_SEND_ROLES), async (req: Request, res: Response) => {
  try {
    const { subscriptions, payload } = req.body;
    if (!subscriptions || !Array.isArray(subscriptions) || subscriptions.length === 0 || subscriptions.length > 200) {
      return res.status(400).json({ error: 'subscriptions array (1..200) is required' });
    }
    if (!payload || !payload.title || !payload.body) {
      return res.status(400).json({ error: 'payload with title and body is required' });
    }

    const result = await pushService.sendBatch(subscriptions as StoredSubscription[], payload as PushNotificationPayload);
    res.json(result);
  } catch (err: any) {
    console.error('[Push API] Error sending push notifications:', err);
    res.status(500).json({ error: 'Failed to dispatch push notifications' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// AI Assistant Exact BigQuery Aggregation & Optional LLM Synthesis Endpoints
// ═══════════════════════════════════════════════════════════════════════════
app.post('/ai/aggregate', requireAuth, async (req: Request, res: Response) => {
  const {
    queryType,
    startDate,
    endDate,
    flightNumber,
    airline,
    vehicleId,
    ticketNumber,
    aircraftReg,
    stand,
    limit,
  } = req.body || {};

  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  const safeStart = isoRe.test(String(startDate || '')) ? String(startDate) : new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const safeEnd = isoRe.test(String(endDate || '')) ? String(endDate) : new Date().toISOString().slice(0, 10);
  const safeLimit = Math.min(Math.max(1, parseInt(String(limit || '10'), 10) || 10), 50);

  const cacheKey = `ai_agg_${queryType}_${safeStart}_${safeEnd}_${flightNumber || ''}_${airline || ''}_${vehicleId || ''}_${ticketNumber || ''}_${aircraftReg || ''}_${stand || ''}_${safeLimit}`;
  const cached = getCached<any>(cacheKey);
  if (cached) {
    res.setHeader('X-Cache', 'HIT');
    res.json(cached);
    return;
  }

  try {
    let payload: any = null;

    if (queryType === 'sales_summary') {
      const summarySql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT
          COALESCE(SUM(volume), 0) AS total_volume,
          COUNT(1) AS flight_count,
          COUNT(DISTINCT op_date) AS active_days
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
      `;
      const catSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT flight_category AS category, SUM(volume) AS volume, COUNT(1) AS count
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
        GROUP BY category
        ORDER BY volume DESC
      `;
      const dailySql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT FORMAT_DATE('%Y-%m-%d', op_date) AS date, SUM(volume) AS volume, COUNT(1) AS count
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
        GROUP BY date
        ORDER BY date ASC
      `;
      const topFlightsSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT flight_number, SUM(volume) AS total_volume, AVG(volume) AS avg_volume, COUNT(1) AS count
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND flight_number NOT IN ('', 'N/A', '-')
        GROUP BY flight_number
        ORDER BY total_volume DESC
        LIMIT @safeLimit
      `;
      const topAirlinesSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT customer_name AS airline, SUM(volume) AS total_volume, AVG(volume) AS avg_volume, COUNT(1) AS count
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND customer_name NOT IN ('', 'Unknown')
        GROUP BY airline
        ORDER BY total_volume DESC
        LIMIT @safeLimit
      `;
      const params = { startDate: safeStart, endDate: safeEnd, safeLimit };
      const [[sumRows], [catRows], [dailyRows], [tfRows], [taRows]] = await Promise.all([
        bigquery.query({ query: summarySql, params, location: 'US' }),
        bigquery.query({ query: catSql, params, location: 'US' }),
        bigquery.query({ query: dailySql, params, location: 'US' }),
        bigquery.query({ query: topFlightsSql, params, location: 'US' }),
        bigquery.query({ query: topAirlinesSql, params, location: 'US' }),
      ]);
      const sr = sumRows?.[0] ? cleanBigQueryRow(sumRows[0]) : {};
      payload = {
        queryType,
        totalVolume: Math.round(Number(sr.total_volume || 0)),
        flightCount: Number(sr.flight_count || 0),
        activeDays: Number(sr.active_days || 0),
        categories: (catRows || []).map(r => {
          const c = cleanBigQueryRow(r);
          return { category: String(c.category || 'International'), volume: Math.round(Number(c.volume || 0)), count: Number(c.count || 0) };
        }),
        daily: (dailyRows || []).map(r => {
          const d = cleanBigQueryRow(r);
          return { date: String(d.date || ''), volume: Math.round(Number(d.volume || 0)), count: Number(d.count || 0) };
        }),
        topFlights: (tfRows || []).map(r => {
          const f = cleanBigQueryRow(r);
          return { flightNumber: String(f.flight_number || ''), totalVolume: Math.round(Number(f.total_volume || 0)), avgVolume: Math.round(Number(f.avg_volume || 0)), count: Number(f.count || 0) };
        }),
        topAirlines: (taRows || []).map(r => {
          const a = cleanBigQueryRow(r);
          return { airline: String(a.airline || ''), totalVolume: Math.round(Number(a.total_volume || 0)), avgVolume: Math.round(Number(a.avg_volume || 0)), count: Number(a.count || 0) };
        }),
      };
    } else if (queryType === 'flight_stats' && flightNumber) {
      const cleanFlt = String(flightNumber).toUpperCase().replace(/[\s\-]/g, '');
      const statsSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT
          COUNT(1) AS sample_size,
          COALESCE(SUM(volume), 0) AS total_volume,
          COALESCE(AVG(volume), 0) AS avg_volume,
          COALESCE(STDDEV(volume), 0) AS std_dev,
          COALESCE(MIN(volume), 0) AS min_volume,
          COALESCE(MAX(volume), 0) AS max_volume,
          APPROX_QUANTILES(volume, 100) AS quantiles,
          COALESCE(AVG(NULLIF(refueling_mins, 0)), 0) AS avg_refuel_mins,
          COALESCE(AVG(NULLIF(lpm, 0)), 0) AS avg_lpm,
          COALESCE(AVG(NULLIF(psi, 0)), 0) AS avg_psi,
          ARRAY_AGG(DISTINCT aircraft_type IGNORE NULLS LIMIT 5) AS aircraft_types
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND REGEXP_REPLACE(flight_number, r'[\\s\\-]', '') = @cleanFlt
      `;
      const recentSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT FORMAT_DATE('%Y-%m-%d', op_date) AS date, volume, equipment_id AS vehicle, aircraft_type, refueling_mins, lpm
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND REGEXP_REPLACE(flight_number, r'[\\s\\-]', '') = @cleanFlt
        ORDER BY op_date DESC
        LIMIT 25
      `;
      const params = { startDate: safeStart, endDate: safeEnd, cleanFlt };
      const [[sRows], [rRows]] = await Promise.all([
        bigquery.query({ query: statsSql, params, location: 'US' }),
        bigquery.query({ query: recentSql, params, location: 'US' }),
      ]);
      const sr = sRows?.[0] ? cleanBigQueryRow(sRows[0]) : {};
      const q = Array.isArray(sr.quantiles) ? sr.quantiles : [];
      payload = {
        queryType,
        flightNumber: cleanFlt,
        sampleSize: Number(sr.sample_size || 0),
        totalVolume: Math.round(Number(sr.total_volume || 0)),
        avgVolume: Math.round(Number(sr.avg_volume || 0)),
        stdDev: Math.round(Number(sr.std_dev || 0)),
        minVolume: Math.round(Number(sr.min_volume || 0)),
        maxVolume: Math.round(Number(sr.max_volume || 0)),
        p10: Math.round(Number(q[10] || 0)),
        p25: Math.round(Number(q[25] || 0)),
        p50: Math.round(Number(q[50] || 0)),
        p75: Math.round(Number(q[75] || 0)),
        p90: Math.round(Number(q[90] || 0)),
        avgRefuelMins: Math.round(Number(sr.avg_refuel_mins || 0) * 10) / 10,
        avgLpm: Math.round(Number(sr.avg_lpm || 0)),
        avgPsi: Math.round(Number(sr.avg_psi || 0)),
        aircraftTypes: Array.isArray(sr.aircraft_types) ? sr.aircraft_types : [],
        recentLogs: (rRows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return { date: String(x.date || ''), volume: Math.round(Number(x.volume || 0)), vehicle: String(x.vehicle || 'N/A'), aircraftType: String(x.aircraft_type || ''), refuelingMins: Number(x.refueling_mins || 0), lpm: Number(x.lpm || 0) };
        }),
      };
    } else if (queryType === 'airline_stats') {
      const cleanPrefix = String(req.body?.airlinePrefix || '').toUpperCase().trim();
      const cleanName = String(airline || '').toLowerCase().trim();
      const sql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT
          flight_number,
          SUM(volume) AS total_volume,
          AVG(volume) AS avg_volume,
          MIN(volume) AS min_volume,
          MAX(volume) AS max_volume,
          COUNT(1) AS count,
          ARRAY_AGG(DISTINCT aircraft_type IGNORE NULLS LIMIT 3) AS aircraft_types
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND (
            (@cleanPrefix != '' AND STARTS_WITH(REGEXP_REPLACE(flight_number, r'[\\s\\-]', ''), @cleanPrefix))
            OR (@cleanName != '' AND LOWER(customer_name) LIKE @nameLike)
          )
        GROUP BY flight_number
        ORDER BY total_volume DESC
        LIMIT 30
      `;
      const [[rows], [totalRows]] = await Promise.all([
        bigquery.query({
          query: sql,
          params: { startDate: safeStart, endDate: safeEnd, cleanPrefix, cleanName, nameLike: `%${cleanName}%` },
          location: 'US',
        }),
        bigquery.query({
          query: `${JET_SALES_CLEAN_CTE} SELECT SUM(volume) AS airport_total FROM jet_clean WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)`,
          params: { startDate: safeStart, endDate: safeEnd },
          location: 'US',
        }),
      ]);
      const distinctFlights = (rows || []).map(r => {
        const x = cleanBigQueryRow(r);
        return {
          flightNumber: String(x.flight_number || ''),
          totalVolume: Math.round(Number(x.total_volume || 0)),
          avgVolume: Math.round(Number(x.avg_volume || 0)),
          minVolume: Math.round(Number(x.min_volume || 0)),
          maxVolume: Math.round(Number(x.max_volume || 0)),
          count: Number(x.count || 0),
          aircraftTypes: Array.isArray(x.aircraft_types) ? x.aircraft_types : [],
        };
      });
      const totalVolume = distinctFlights.reduce((s, f) => s + f.totalVolume, 0);
      const flightCount = distinctFlights.reduce((s, f) => s + f.count, 0);
      const airportTotal = Number(cleanBigQueryRow(totalRows?.[0] || {}).airport_total || 0);
      payload = {
        queryType,
        totalVolume,
        flightCount,
        airportSharePct: airportTotal > 0 ? Math.round((totalVolume / airportTotal) * 1000) / 10 : 0,
        distinctFlights,
      };
    } else if (queryType === 'equipment_usage') {
      const cleanVeh = vehicleId ? String(vehicleId).toUpperCase().replace(/[\s\-]/g, '') : '';
      const eqSql = `
        ${JET_SALES_CLEAN_CTE}
        SELECT
          equipment_id,
          SUM(volume) AS total_volume,
          COUNT(1) AS ops_count,
          AVG(NULLIF(lpm, 0)) AS avg_lpm,
          AVG(NULLIF(psi, 0)) AS avg_psi,
          AVG(NULLIF(refueling_mins, 0)) AS avg_mins
        FROM jet_clean
        WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND equipment_id NOT IN ('', 'Unknown', 'N/A', 'SCADA', '-')
          ${cleanVeh ? "AND REGEXP_REPLACE(UPPER(equipment_id), r'[\\s\\-]', '') = @cleanVeh" : ''}
        GROUP BY equipment_id
        ORDER BY total_volume DESC
        LIMIT 20
      `;
      const brSql = `
        WITH dedup AS (
          SELECT vehicle_id, volume, date, is_deleted,
                 ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
          FROM ${REFUELER_LOADING_TABLE_REF}
        )
        SELECT vehicle_id, SUM(volume) AS total_volume, COUNT(1) AS count
        FROM dedup
        WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)
          AND date BETWEEN DATE(@startDate) AND DATE(@endDate)
          ${cleanVeh ? "AND REGEXP_REPLACE(UPPER(vehicle_id), r'[\\s\\-]', '') = @cleanVeh" : ''}
        GROUP BY vehicle_id
      `;
      const params: Record<string, any> = { startDate: safeStart, endDate: safeEnd, ...(cleanVeh ? { cleanVeh } : {}) };
      const [[eqRows], [brRows]] = await Promise.all([
        bigquery.query({ query: eqSql, params, location: 'US' }),
        bigquery.query({ query: brSql, params, location: 'US' }).catch(() => [[] as any[]]),
      ]);
      payload = {
        queryType,
        equipment: (eqRows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return {
            equipmentId: String(x.equipment_id || ''),
            totalVolume: Math.round(Number(x.total_volume || 0)),
            opsCount: Number(x.ops_count || 0),
            avgLpm: Math.round(Number(x.avg_lpm || 0)),
            avgPsi: Math.round(Number(x.avg_psi || 0)),
            avgMins: Math.round(Number(x.avg_mins || 0) * 10) / 10,
          };
        }),
        bridging: (brRows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return { vehicleId: String(x.vehicle_id || ''), totalVolume: Math.round(Number(x.total_volume || 0)), count: Number(x.count || 0) };
        }),
      };
    } else if (queryType === 'operator_ranking') {
      const sql = `
        WITH dedup AS (
          SELECT
            COALESCE(operational_date, DATE(TIMESTAMP_ADD(created_at, INTERVAL 5 HOUR))) AS op_date,
            COALESCE(NULLIF(TRIM(operator_name), ''), NULLIF(TRIM(tactical_operator), ''), NULLIF(TRIM(officer), ''), 'Unknown') AS op_name,
            COALESCE(volume, 0) AS volume,
            is_deleted,
            UPPER(COALESCE(int_dom, '')) AS int_dom,
            ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
          FROM ${TABLE_REF}
        )
        SELECT op_name, SUM(volume) AS total_volume, COUNT(1) AS ops_count
        FROM dedup
        WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND int_dom != 'VOID'
          AND op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          AND op_name != 'Unknown'
        GROUP BY op_name
        ORDER BY ops_count DESC, total_volume DESC
        LIMIT @safeLimit
      `;
      const [rows] = await bigquery.query({ query: sql, params: { startDate: safeStart, endDate: safeEnd, safeLimit }, location: 'US' });
      payload = {
        queryType,
        operators: (rows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return { name: String(x.op_name || ''), totalVolume: Math.round(Number(x.total_volume || 0)), opsCount: Number(x.ops_count || 0) };
        }),
      };
    } else if (queryType === 'ticket_or_reg_lookup') {
      const term = String(ticketNumber || aircraftReg || stand || '').trim().toLowerCase();
      if (!term) {
        return res.status(400).json({ error: 'ticketNumber, aircraftReg, or stand is required' });
      }
      const queryParams: Record<string, any> = { likeTerm: `%${term}%`, compactTerm: `%${term.replace(/[\s\-]/g, '')}%` };
      const whereParts: string[] = [];
      if (ticketNumber) {
        whereParts.push("LOWER(COALESCE(delivery_number,'')) LIKE @likeTerm OR LOWER(REGEXP_REPLACE(COALESCE(delivery_number,''), r'[\\s\\-]', '')) LIKE @compactTerm");
      } else if (aircraftReg) {
        whereParts.push("LOWER(COALESCE(aircraft_reg,'')) LIKE @likeTerm OR LOWER(REGEXP_REPLACE(COALESCE(aircraft_reg,''), r'[\\s\\-]', '')) LIKE @compactTerm");
      } else if (stand) {
        whereParts.push("LOWER(COALESCE(stand,'')) = @exactStand OR LOWER(COALESCE(pit_number,'')) = @exactStand");
        queryParams.exactStand = term;
      }
      const sql = `
        SELECT * EXCEPT(rn)
        FROM (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
          FROM ${TABLE_REF}
        )
        WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE) AND (${whereParts.join(' OR ')})
        ORDER BY COALESCE(operational_date, DATE(created_at)) DESC
        LIMIT 25
      `;
      const [rows] = await bigquery.query({ query: sql, params: queryParams, location: 'US' });
      payload = { queryType, logs: (rows || []).map(rowToLog) };
    } else if (queryType === 'filling_station_summary') {
      const sql = `
        WITH dedup AS (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
          FROM ${FILLING_STATION_TABLE_REF}
        )
        SELECT UPPER(station) AS station, UPPER(fuel_type) AS fuel_type, SUM(volume) AS total_volume, COUNT(1) AS ops_count
        FROM dedup
        WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)
          AND date BETWEEN DATE(@startDate) AND DATE(@endDate)
        GROUP BY station, fuel_type
        ORDER BY total_volume DESC
      `;
      const [rows] = await bigquery.query({ query: sql, params: { startDate: safeStart, endDate: safeEnd }, location: 'US' });
      payload = {
        queryType,
        breakdown: (rows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return { station: String(x.station || ''), fuelType: String(x.fuel_type || ''), totalVolume: Math.round(Number(x.total_volume || 0)), opsCount: Number(x.ops_count || 0) };
        }),
      };
    } else if (queryType === 'bridging_summary') {
      const sql = `
        WITH dedup AS (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY COALESCE(updated_at, created_at, TIMESTAMP('1970-01-01')) DESC) AS rn
          FROM ${REFUELER_LOADING_TABLE_REF}
        )
        SELECT source_tank_id, vehicle_id, SUM(volume) AS total_volume, COUNT(1) AS count
        FROM dedup
        WHERE rn = 1 AND (is_deleted IS NULL OR is_deleted = FALSE)
          AND date BETWEEN DATE(@startDate) AND DATE(@endDate)
        GROUP BY source_tank_id, vehicle_id
        ORDER BY total_volume DESC
        LIMIT 30
      `;
      const [rows] = await bigquery.query({ query: sql, params: { startDate: safeStart, endDate: safeEnd }, location: 'US' });
      payload = {
        queryType,
        rows: (rows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return { sourceTankId: String(x.source_tank_id || ''), vehicleId: String(x.vehicle_id || ''), totalVolume: Math.round(Number(x.total_volume || 0)), count: Number(x.count || 0) };
        }),
      };
    } else if (queryType === 'anomalies') {
      const cleanFlt = flightNumber ? String(flightNumber).toUpperCase().replace(/[\s\-]/g, '') : '';
      const sql = `
        ${JET_SALES_CLEAN_CTE},
        stats AS (
          SELECT
            REGEXP_REPLACE(flight_number, r'[\\s\\-]', '') AS fn,
            AVG(volume) AS mean_vol,
            STDDEV(volume) AS std_vol,
            COUNT(1) AS cnt
          FROM jet_clean
          WHERE op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
            AND flight_number NOT IN ('', 'N/A', '-')
          GROUP BY fn
          HAVING cnt >= 4 AND std_vol > 0
        )
        SELECT
          FORMAT_DATE('%Y-%m-%d', j.op_date) AS date,
          j.flight_number,
          j.customer_name AS airline,
          j.aircraft_type,
          j.equipment_id,
          j.volume,
          ROUND(s.mean_vol) AS mean_vol,
          ROUND((j.volume - s.mean_vol) / s.std_vol, 2) AS z_score
        FROM jet_clean j
        JOIN stats s ON REGEXP_REPLACE(j.flight_number, r'[\\s\\-]', '') = s.fn
        WHERE j.op_date BETWEEN DATE(@startDate) AND DATE(@endDate)
          ${cleanFlt ? "AND REGEXP_REPLACE(j.flight_number, r'[\\s\\-]', '') = @cleanFlt" : ''}
          AND ABS((j.volume - s.mean_vol) / s.std_vol) >= 2.2
        ORDER BY ABS((j.volume - s.mean_vol) / s.std_vol) DESC
        LIMIT 15
      `;
      const [rows] = await bigquery.query({
        query: sql,
        params: { startDate: safeStart, endDate: safeEnd, ...(cleanFlt ? { cleanFlt } : {}) },
        location: 'US',
      });
      payload = {
        queryType,
        anomalies: (rows || []).map(r => {
          const x = cleanBigQueryRow(r);
          return {
            date: String(x.date || ''),
            flightNumber: String(x.flight_number || ''),
            airline: String(x.airline || ''),
            aircraftType: String(x.aircraft_type || ''),
            equipmentId: String(x.equipment_id || ''),
            volume: Math.round(Number(x.volume || 0)),
            meanVol: Math.round(Number(x.mean_vol || 0)),
            zScore: Number(x.z_score || 0),
          };
        }),
      };
    } else {
      return res.status(400).json({ error: `Unsupported queryType: ${String(queryType || '')}` });
    }

    setCached(cacheKey, payload, 2 * 60 * 1000);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (err: any) {
    console.error('[BigQuery] POST /ai/aggregate error:', err.message);
    res.status(500).json({ error: 'Failed to run AI aggregation query' });
  }
});

app.post('/ai/ask', requireAuth, async (req: Request, res: Response) => {
  const geminiKey = process.env.GEMINI_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  if (!geminiKey && !openaiKey) {
    res.json({ llmAvailable: false });
    return;
  }

  const { question, structuredFacts } = req.body || {};
  if (!question || !structuredFacts) {
    res.status(400).json({ error: 'question and structuredFacts are required' });
    return;
  }

  const systemPrompt =
    'You are the MACL Fuel Management System (FMS) Operations Analyst for Velana International Airport (MLE). ' +
    'Answer concisely in plain text (no markdown asterisks or bold symbols) using ONLY the verified JSON facts provided. ' +
    'Never invent numbers, dates, flight numbers, or names that are not in the facts. Highlight key figures and actionable insights.';
  const userContent = `Question: ${String(question).slice(0, 500)}\n\nVerified Operational Facts:\n${JSON.stringify(structuredFacts).slice(0, 8000)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let answer = '';

    if (geminiKey) {
      const apiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 500 },
          }),
        }
      );
      clearTimeout(timer);
      if (apiRes.ok) {
        const json = (await apiRes.json()) as any;
        answer = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      }
    } else if (openaiKey) {
      const apiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.2,
          max_tokens: 500,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      clearTimeout(timer);
      if (apiRes.ok) {
        const json = (await apiRes.json()) as any;
        answer = json?.choices?.[0]?.message?.content || '';
      }
    }

    if (!answer.trim()) {
      res.json({ llmAvailable: false });
      return;
    }
    res.json({ llmAvailable: true, answer: answer.trim(), provider: geminiKey ? 'gemini' : 'openai' });
  } catch (err: any) {
    console.warn('[AI Ask] Optional LLM synthesis unavailable:', err.message);
    res.json({ llmAvailable: false });
  }
});

// ─── Start server ─────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT ?? '8080', 10);

// Start listening FIRST so Cloud Run health checks pass immediately,
// then run the slow BigQuery schema migration in the background.
app.listen(PORT, () => {
  console.log(`[Server] MACL FMS BigQuery API listening on port ${PORT}`);

  // Run schema check in background — non-blocking, non-fatal
  ensureSchema()
    .then(() => console.log(`[Bootstrap] Schema OK — ${DATASET_ID}.${TABLE_ID} ready.`))
    .catch((err) => console.error('[Bootstrap] Schema check failed (non-fatal):', err));
});
