const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { BigQuery } = require('@google-cloud/bigquery');

const PROJECT_ID = 'macl-fms-496808';
const DATASET_ID = 'fms_data';
const TABLE_ID = 'operations_log';
const KEY_FILE = path.join(__dirname, 'macl-fms-496808-5809d185855e.json');
const DEFAULT_CSV = 'C:\\Users\\a-6600\\Downloads\\JETA1-Sales - DATA (1).csv';
const SCRATCH_NDJSON = 'C:\\Users\\a-6600\\.gemini\\antigravity\\brain\\227081ff-36da-4dad-baa9-99a2c1fed9c6\\scratch\\operations_log_load.ndjson';

const bigquery = new BigQuery({
  projectId: PROJECT_ID,
  keyFilename: KEY_FILE,
});

function parseCSVLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      inQuotes = !inQuotes;
    } else if (c === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

function parseCSVDate(dateStr) {
  if (!dateStr) return null;
  const clean = dateStr.trim();
  if (clean.includes('-')) {
    const parts = clean.split('-');
    if (parts.length === 3) {
      const day = parts[0].padStart(2, '0');
      const monthStr = parts[1].toLowerCase();
      let year = parts[2];
      if (year.length === 2) {
        year = '20' + year;
      }

      const months = {
        jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
        jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
      };
      const month = months[monthStr.substring(0, 3)];
      if (month) {
        return `${year}-${month}-${day}`;
      }
    }
  }
  return clean.split('T')[0];
}

function parseTime(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const cleanTime = timeStr.trim();
  if (!cleanTime || cleanTime === '-' || cleanTime.toUpperCase() === 'N/A' || cleanTime === '0:00' || cleanTime === '00:00') {
    return null;
  }
  const match = cleanTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;

  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const s = match[3] ? parseInt(match[3], 10) : 0;

  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) {
    return null;
  }

  const hh = String(h).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:${ss}.000+05:00`).toISOString();
}

function parseVolume(val) {
  if (!val || val === '-' || val.toUpperCase() === 'VOID') return null;
  const clean = val.replace(/,/g, '').trim();
  const num = parseFloat(clean);
  return isNaN(num) ? null : num;
}

function parseNumber(val) {
  if (!val || val === '-' || val.toUpperCase() === 'N/A') return null;
  const clean = val.replace(/,/g, '').trim();
  const num = parseFloat(clean);
  return isNaN(num) ? null : num;
}

async function run() {
  const csvPath = process.argv[2] || DEFAULT_CSV;
  console.log(`Preparing atomic BigQuery load from CSV: ${csvPath}`);

  if (!fs.existsSync(csvPath)) {
    throw new Error(`CSV file not found: ${csvPath}`);
  }

  fs.mkdirSync(path.dirname(SCRATCH_NDJSON), { recursive: true });
  const writeStream = fs.createWriteStream(SCRATCH_NDJSON, { encoding: 'utf8' });

  const rl = readline.createInterface({
    input: fs.createReadStream(csvPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let headers = null;
  let lineCount = 0;
  const counts = {};
  const now = new Date().toISOString();

  try {
    for await (const line of rl) {
      if (!line.trim()) continue;

      if (!headers) {
        headers = parseCSVLine(line).map((h) => h.trim());
        console.log('CSV Headers:', headers);
        continue;
      }

      lineCount++;
      const cols = parseCSVLine(line);
      const rec = {};
      headers.forEach((h, idx) => {
        rec[h] = cols[idx] ? cols[idx].trim() : '';
      });

      const rowId = rec[''] || `gen-${lineCount}-${Math.random().toString(36).slice(2, 7)}`;
      const id = `hist-${rowId}`;
      const dateStr = parseCSVDate(rec.DATE);

      const customerName = String(rec['CUSTOMER NAME'] || rec.CUSTOMER_NAME || '').trim();
      const custUpper = customerName.toUpperCase();
      const intDomRaw = String(rec.INT_DOM || rec.OR_DOMESTIC || '').toUpperCase();
      const paymentRaw = String(rec['OR CREDIT'] || rec.OR_CREDIT || '').trim();
      const isCancelled = custUpper === 'CANCELLED DELIVERY' || intDomRaw === 'VOID' || paymentRaw.toUpperCase() === 'VOID';
      const isMarine = !isCancelled && (custUpper.includes('LOCAL SALES') || custUpper.includes('OTHERS'));
      const isSeaplane = !isCancelled && !isMarine && (intDomRaw === 'SEA' || custUpper.includes('SEAPLANE') || custUpper.includes('TRANS MALDIVIAN'));
      const logType = isMarine ? 'MARINE' : (isSeaplane ? 'SEAPLANE' : 'FLIGHT');
      const isDomestic = isCancelled
        ? false
        : (isSeaplane
          ? true
          : (isMarine
            ? !intDomRaw.includes('INT')
            : (intDomRaw === 'DOM' || intDomRaw.includes('DOMESTIC'))));
      const finalIntDom = isCancelled ? 'VOID' : (intDomRaw || (isDomestic ? 'DOM' : 'INT'));

      const key = `${logType}::${finalIntDom}`;
      counts[key] = (counts[key] || 0) + 1;

      let arrivedIso = parseTime(dateStr, rec.ARRIVED);
      let startIso = parseTime(dateStr, rec.STARTED);
      let endIso = parseTime(dateStr, rec.ENDED);
      if (arrivedIso && startIso && Date.parse(startIso) < Date.parse(arrivedIso) - 6 * 3600000) {
        startIso = new Date(Date.parse(startIso) + 86400000).toISOString();
      }
      const refStartIso = startIso || arrivedIso;
      if (refStartIso && endIso && Date.parse(endIso) < Date.parse(refStartIso) - 6 * 3600000) {
        endIso = new Date(Date.parse(endIso) + 86400000).toISOString();
      }

      const row = {
        id,
        log_type:              logType,
        flight_number:         rec.FLIGHT || null,
        aircraft_reg:          rec['AIRCRAFT REG'] || rec.AIRCRAFT_REG || null,
        aircraft_type:         rec['AIRCRAFT TYPE'] || rec.AIRCRAFT_TYPE || null,
        stand:                 rec.STAND || null,
        operator_id:           null,
        vehicle_id:            rec.RF_NO || null,
        status:                'COMPLETED',
        delivery_number:       rowId || null,
        meter_open:            null,
        meter_close:           null,
        volume:                parseVolume(rec.VOLUME),
        panel_check:           true,
        walk_around_check:     true,
        appearance_check:      true,
        water_check:           true,
        timestamp_arrived:     arrivedIso,
        timestamp_position:    arrivedIso,
        timestamp_start:       startIso,
        timestamp_initial_end: null,
        timestamp_final_start: null,
        timestamp_final_end:   endIso,
        timestamp_clearance:   endIso,
        remarks:               customerName ? `Customer: ${customerName}` : null,
        tactical_operator:     rec['RF OPERATOR'] || rec.RF_OPERATOR || null,
        route:                 null,
        co:                    customerName || null,
        is_domestic:           isDomestic,
        int_dom:               finalIntDom,
        airline:               customerName || null,
        operational_date:      dateStr,
        pit_number:            rec['PIT NO'] || rec.PIT_NO || null,
        is_adhoc:              false,
        psi:                   parseNumber(rec.Psi),
        lpm:                   parseNumber(rec.LPM),
        officer:               rec.OFFICER || null,
        operator_name:         rec['OPERATOR NAME'] || rec.OPERATOR_NAME || null,
        destination:           null,
        payment_type:          paymentRaw || null,
        is_deleted:            false,
        created_at:            arrivedIso || startIso || endIso || (dateStr ? new Date(`${dateStr}T00:00:00.000+05:00`).toISOString() : now),
        updated_at:            now,
      };

      if (!writeStream.write(JSON.stringify(row) + '\n')) {
        await new Promise((resolve) => writeStream.once('drain', resolve));
      }
    }

    await new Promise((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });

    console.log(`Generated NDJSON with ${lineCount} rows at ${SCRATCH_NDJSON}`);
    console.table(Object.entries(counts).sort().map(([k, v]) => ({ key: k, count: v })));

    console.log(`Loading atomically into ${PROJECT_ID}.${DATASET_ID}.${TABLE_ID} (WRITE_TRUNCATE)...`);
    const table = bigquery.dataset(DATASET_ID).table(TABLE_ID);
    const [job] = await table.load(SCRATCH_NDJSON, {
      sourceFormat: 'NEWLINE_DELIMITED_JSON',
      writeDisposition: 'WRITE_TRUNCATE',
      ignoreUnknownValues: true,
      location: 'US',
    });

    if (job.status && job.status.errors && job.status.errors.length > 0) {
      throw new Error(`BigQuery load job failed: ${JSON.stringify(job.status.errors)}`);
    }

    console.log(`==================================================`);
    console.log(`ATOMIC LOAD COMPLETED!`);
    console.log(`Job ID: ${job.id}`);
    console.log(`Total CSV rows loaded: ${lineCount}`);
    console.log(`==================================================`);
  } finally {
    if (fs.existsSync(SCRATCH_NDJSON)) {
      fs.unlinkSync(SCRATCH_NDJSON);
      console.log(`Cleaned up temp NDJSON: ${SCRATCH_NDJSON}`);
    }
  }
}

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
