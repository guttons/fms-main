/**
 * Geofence for Velana International Airport (MLE), Hulhulé island.
 * NOTE: polygon is an approximate perimeter (incl. ~300m buffer). Refine the
 * vertices with a site survey / airport GIS data for production accuracy.
 * Vertices are [lat, lng], ordered around the perimeter.
 */
export const VELANA_GEOFENCE: ReadonlyArray<[number, number]> = [
  [4.2230, 73.5230],
  [4.2230, 73.5400],
  [4.2090, 73.5440],
  [4.1800, 73.5420],
  [4.1680, 73.5380],
  [4.1650, 73.5290],
  [4.1700, 73.5200],
  [4.1950, 73.5170],
  [4.2150, 73.5180],
];

export const VELANA_CENTER = { lat: 4.1918, lng: 73.5291 };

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
