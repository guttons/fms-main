/**
 * Accurate geofence & operational zone definitions for Velana International Airport (MLE / VRMM),
 * Hulhulé Island, derived from OpenStreetMap aerodrome & island boundaries and MACL site layout.
 *
 * Strictly encloses Hulhulé / Velana airside + terminals + New Fuel Farm (NFF) +
 * Marine Fuel Jetty + East Apron + Seaplane Fuel Farm + Seaplane Terminal,
 * while excluding Hulhumalé Phase 1 and excess open sea.
 *
 * Vertices are [lat, lng], ordered around the perimeter.
 */
export const VELANA_GEOFENCE: ReadonlyArray<[number, number]> = [
  [4.2190, 73.5314], // North tip (west)
  [4.2188, 73.5324], // North tip (east)
  [4.2135, 73.5327], // NE runway edge
  [4.1980, 73.5337], // East coast north of seaplane docks (excludes Hulhumalé Phase 1)
  [4.1945, 73.5337], // Step-in north of Seaplane Terminal docks
  [4.1943, 73.5365], // Seaplane floating docks NE
  [4.1889, 73.5375], // Airport-side edge of Midhili Magu (Seaplane corner)
  [4.1870, 73.53679], // Airport-side edge of Midhili Magu
  [4.1858, 73.53644], // Airport-side edge of Midhili Magu
  [4.1848, 73.53599], // Airport-side edge of Midhili Magu
  [4.1838, 73.53545], // Airport-side edge of Midhili Magu
  [4.1828, 73.53490], // Airport-side edge of Midhili Magu
  [4.1818, 73.53426], // Airport-side edge of Midhili Magu
  [4.1807, 73.53349], // Airport-side edge of Midhili Magu
  [4.1797, 73.53268], // Airport-side edge of Midhili Magu
  [4.1785, 73.53173], // Airport-side edge of Midhili Magu
  [4.1779, 73.53118], // Airport-side edge of Midhili Magu
  [4.1765, 73.52971], // Airport-side edge of Midhili Magu / south junction
  [4.1756, 73.52834], // South tip (edge of Sinamalé Bridge ramp)
  [4.1774, 73.5268], // SW seawall
  [4.1822, 73.5257], // SW Terminal 1 approach
  [4.1855, 73.5251], // VIA Terminal 1 west seawall
  [4.1885, 73.5258], // International Terminal west
  [4.1922, 73.5251], // Hulhulé ferry jetties
  [4.1956, 73.5252], // Hulhulé Island Hotel / west shore
  [4.1995, 73.5256], // NFF Marine Fuel Jetty south
  [4.2036, 73.5262], // New Fuel Farm (NFF) NW
  [4.2066, 73.5271], // NW shoreline taper
  [4.2162, 73.5304], // NW runway edge
];

/** Center of main Velana operational footprint (between Terminal 1 and NFF) */
export const VELANA_CENTER = { lat: 4.1945, lng: 73.5302 };

/** Runway 18/36 centerline endpoints [lat, lng] */
export const VELANA_RUNWAY: ReadonlyArray<[number, number]> = [
  [4.2126, 73.5310], // RWY 18 threshold
  [4.1819, 73.5310], // RWY 36 threshold
];

/** Key airfield landmarks for map overlays */
export const VELANA_LANDMARKS: ReadonlyArray<{
  id: string;
  label: string;
  shortLabel: string;
  lat: number;
  lng: number;
  hideOnZoom?: boolean;
  zoomedLabel?: string;
}> = [
  { id: 'nff', label: 'NFF', shortLabel: 'NFF', lat: 4.2011, lng: 73.5270 },
  { id: 'north_apron', label: 'NORTH APRON', shortLabel: 'N. APRON', lat: 4.1972, lng: 73.5278 },
  { id: 'off', label: 'OFF', shortLabel: 'OFF', lat: 4.1940, lng: 73.5274 },
  { id: 'beach', label: 'BEACH', shortLabel: 'BEACH', lat: 4.19278, lng: 73.52709 },
  { id: 't2', label: 'T2', shortLabel: 'T2', lat: 4.18890, lng: 73.52720 },
  { id: 'main_apron', label: 'MAIN APRON', shortLabel: 'MAIN APRON', lat: 4.1848, lng: 73.5282, hideOnZoom: true },
  { id: 't1', label: 'T1', shortLabel: 'T1', lat: 4.1847, lng: 73.5268 },
  { id: 'east_apron', label: 'EAST APRON', shortLabel: 'EAST APRON', lat: 4.1863, lng: 73.5333 },
  { id: 'seaplane_fuel', label: 'SEAPLANE FUEL', zoomedLabel: 'SPF', shortLabel: 'SPF', lat: 4.18860, lng: 73.53532 },
  { id: 'seaplane_term', label: 'SEAPLANE TERMINAL', shortLabel: 'SEAPLANE', lat: 4.1910, lng: 73.5345 },
];

/** Exact aircraft stand coordinates for nearest-stand resolution & zoomed-in map labels */
export const VELANA_STANDS: ReadonlyArray<{
  stand: string;
  apron: string;
  lat: number;
  lng: number;
  showLabel?: boolean;
}> = [
  // A1 to A9 Stands (North -> South / Left -> Right in horizontal view)
  { stand: 'A1', apron: 'Main Apron', lat: 4.19067, lng: 73.52800, showLabel: true },
  { stand: 'A2', apron: 'Main Apron', lat: 4.19030, lng: 73.52800, showLabel: true },
  { stand: 'A3', apron: 'Main Apron', lat: 4.18994, lng: 73.52800, showLabel: true },
  { stand: 'A4', apron: 'Main Apron', lat: 4.18956, lng: 73.52800, showLabel: true },
  { stand: 'A5', apron: 'Main Apron', lat: 4.18920, lng: 73.52800, showLabel: true },
  { stand: 'A6', apron: 'Main Apron', lat: 4.18873, lng: 73.52800, showLabel: true },
  { stand: 'A7', apron: 'Main Apron', lat: 4.18835, lng: 73.52800, showLabel: true },
  { stand: 'A8', apron: 'Main Apron', lat: 4.18797, lng: 73.52800, showLabel: true },
  { stand: 'A9', apron: 'Main Apron', lat: 4.18761, lng: 73.52800, showLabel: true },
  // Terminal 1 Jet-Bridge Stands (ST1 – ST6, pixel-aligned to the 6 jet-bridge bays)
  { stand: 'ST1', apron: 'Terminal 1 Apron', lat: 4.18681, lng: 73.52790, showLabel: true },
  { stand: 'ST2', apron: 'Terminal 1 Apron', lat: 4.18613, lng: 73.52790, showLabel: true },
  { stand: 'ST3', apron: 'Terminal 1 Apron', lat: 4.18528, lng: 73.52790, showLabel: true },
  { stand: 'ST4', apron: 'Terminal 1 Apron', lat: 4.18451, lng: 73.52790, showLabel: true },
  { stand: 'ST5', apron: 'Terminal 1 Apron', lat: 4.18377, lng: 73.52790, showLabel: true },
  { stand: 'ST6', apron: 'Terminal 1 Apron', lat: 4.18303, lng: 73.52790, showLabel: true },
  // Open Wide-Body Stands ST7 – ST9
  { stand: 'ST7', apron: 'South Apron', lat: 4.18216, lng: 73.52800, showLabel: true },
  { stand: '7L', apron: 'South Apron', lat: 4.18201, lng: 73.52805 },
  { stand: 'ST8', apron: 'South Apron', lat: 4.18139, lng: 73.52800, showLabel: true },
  { stand: '8R', apron: 'South Apron', lat: 4.18125, lng: 73.52805 },
  { stand: 'ST9', apron: 'South Apron', lat: 4.18062, lng: 73.52800, showLabel: true },
  { stand: '9L', apron: 'South Apron', lat: 4.18048, lng: 73.52805 },
  // South Remote Stands A10, A11, A12
  { stand: 'A10', apron: 'South Apron', lat: 4.17976, lng: 73.52800, showLabel: true },
  { stand: 'A11', apron: 'South Apron', lat: 4.17910, lng: 73.52800, showLabel: true },
  { stand: 'A12', apron: 'South Apron', lat: 4.17858, lng: 73.52810, showLabel: true },
  // East Apron (East of Runway 18/36)
  { stand: 'F1L', apron: 'East Apron', lat: 4.18768, lng: 73.53330 },
  { stand: 'F1', apron: 'East Apron', lat: 4.18749, lng: 73.53330, showLabel: true },
  { stand: 'F1R', apron: 'East Apron', lat: 4.18730, lng: 73.53330 },
  { stand: 'F2L', apron: 'East Apron', lat: 4.18689, lng: 73.53330 },
  { stand: 'F2', apron: 'East Apron', lat: 4.18670, lng: 73.53330, showLabel: true },
  { stand: 'F2R', apron: 'East Apron', lat: 4.18650, lng: 73.53330 },
  { stand: 'F3L', apron: 'East Apron', lat: 4.18610, lng: 73.53330 },
  { stand: 'F3', apron: 'East Apron', lat: 4.18590, lng: 73.53330, showLabel: true },
  { stand: 'F3R', apron: 'East Apron', lat: 4.18570, lng: 73.53330 },
  { stand: 'F4L', apron: 'East Apron', lat: 4.18531, lng: 73.53330 },
  { stand: 'F4', apron: 'East Apron', lat: 4.18511, lng: 73.53330, showLabel: true },
  { stand: 'F4R', apron: 'East Apron', lat: 4.18492, lng: 73.53330 },
];

/** Fixes worse than this (metres) are never trusted for zone / geofence decisions */
export const MAX_TRUSTED_ACCURACY_M = 50;

const toRad = (d: number) => (d * Math.PI) / 180;

export const haversineMeters = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

/** Ray-casting point-in-polygon */
export const isInsideVelana = (lat: number, lng: number): boolean => {
  const poly = VELANA_GEOFENCE;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i];
    const [yj, xj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export const distanceFromVelanaCenter = (lat: number, lng: number) =>
  Math.round(haversineMeters(lat, lng, VELANA_CENTER.lat, VELANA_CENTER.lng));

/**
 * Accurate operational zone & stand detection for Velana International Airport (MLE).
 */
export const detectAirportZone = (lat: number, lng: number): string => {
  if (!isInsideVelana(lat, lng)) {
    return 'Outside Velana Airport';
  }

  // 1. New Fuel Farm (NFF) & Marine Fuel Jetty (West side, North-Central: TK-101/102/103 + offices/racks)
  if (lat >= 4.1993 && lat <= 4.2039 && lng >= 73.5254 && lng < 73.5265) {
    return 'NFF — Marine Fuel Jetty';
  }
  if (lat >= 4.1993 && lat <= 4.2039 && lng >= 73.5265 && lng <= 73.52795) {
    return 'New Fuel Farm (NFF)';
  }

  // 2. OFF (Old Fuel Farm)
  if (lat >= 4.1932 && lat <= 4.1948 && lng >= 73.5268 && lng <= 73.5280) {
    return 'OFF';
  }

  // 3. SPF (Seaplane Fuel Farm), ATS / Control Tower & Seaplane Terminal (EAST side)
  if (lat >= 4.18835 && lat <= 4.18895 && lng >= 73.53490 && lng <= 73.53568) {
    return 'SPF';
  }
  if (lat >= 4.1896 && lat <= 4.1904 && lng >= 73.5338 && lng <= 73.5349) {
    return 'ATS / Control Tower';
  }
  if (lat >= 4.1892 && lat <= 4.1946 && lng >= 73.5335) {
    return 'Seaplane Terminal';
  }
  if (lat >= 4.1881 && lat < 4.1892 && lng > 73.53568) {
    return 'Maldivian Seaplane Terminal';
  }

  // 4. Nearest Exact Stand on West/Main/T1/South Aprons or East Apron
  const onWestApron = lat >= 4.1780 && lat <= 4.1914 && lng >= 73.52735 && lng <= 73.5289;
  const onEastApron = lat >= 4.1844 && lat <= 4.1881 && lng >= 73.5326 && lng <= 73.5342;
  if (onWestApron || onEastApron) {
    let best: { stand: string; apron: string; dist: number } | null = null;
    for (const s of VELANA_STANDS) {
      const d = haversineMeters(lat, lng, s.lat, s.lng);
      if (!best || d < best.dist) best = { stand: s.stand, apron: s.apron, dist: d };
    }
    if (best && best.dist <= 55) {
      return `${best.apron} — Stand ${best.stand}`;
    }
    if (onEastApron) return 'East Apron';
    if (lat >= 4.1874) return 'Main Apron (Stands A1–A9)';
    if (lat >= 4.1825) return 'Terminal 1 Apron (ST1–ST6)';
    if (lat >= 4.1802) return 'South Apron (ST7–ST9)';
    return 'South Apron (A10–A12)';
  }

  // 5. North Apron (between NFF & OFF, and apron east of NFF)
  if (lat >= 4.1950 && lat <= 4.2072 && lng >= 73.5266 && lng <= 73.5295) {
    return 'North Apron';
  }

  // 6. West-Side Terminals & Landside Facilities
  if (lat >= 4.1921 && lat <= 4.1932 && lng >= 73.5264 && lng <= 73.5276) {
    return 'Beach';
  }
  if (lat >= 4.1882 && lat <= 4.1900 && lng >= 73.5262 && lng < 73.5276) {
    return 'Terminal 2 (T2)';
  }
  if (lat >= 4.1873 && lat < 4.1882 && lng >= 73.5258 && lng < 73.5276) {
    return 'International Terminal';
  }
  if (lat >= 4.1825 && lat < 4.1873 && lng >= 73.5258 && lng < 73.52735) {
    return 'VIA Terminal 1';
  }
  if (lat >= 4.1932 && lat <= 4.1956 && lng >= 73.5250 && lng < 73.5268) {
    return 'Hulhulé Hotel / West Shore';
  }
  if (lat >= 4.1896 && lat <= 4.1932 && lng >= 73.5250 && lng < 73.5268) {
    return 'Airport Ferry Jetties';
  }

  // 7. Runway 18/36 & Airside Taxiways
  if (lat >= 4.1815 && lat <= 4.2130 && lng >= 73.5305 && lng <= 73.5316) {
    return 'Runway 18/36';
  }
  if (lat >= 4.1775 && lat <= 4.2125 && lng > 73.5288 && lng < 73.5305) {
    return 'Airside Taxiway';
  }

  return 'Velana Airfield (MLE)';
};
