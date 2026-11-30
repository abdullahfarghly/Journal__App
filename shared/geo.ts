// The atlas map: a Mercator crop of Natural Earth (public domain) drawn 1000 units wide.
// It covers longitude -105..130 and latitude -14..64, which holds Egypt, the Middle East,
// Europe, Africa's north, most of Asia and the eastern Americas.

export const MAP_W = 1000;
export const MAP_H = 417.6;
const LON_MIN = -105;
const LON_MAX = 130;
const LAT_MIN = -14;
const LAT_MAX = 64;
const UNITS_PER_DEGREE = MAP_W / (LON_MAX - LON_MIN);
const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const TOP = mercator(LAT_MAX);

/** True when the point can be drawn on this map. */
export function onMap(lat: number, lon: number): boolean {
  return lat >= LAT_MIN && lat <= LAT_MAX && lon >= LON_MIN && lon <= LON_MAX;
}

/** Latitude/longitude to map units [x, y], with y growing downwards. */
export function project(lat: number, lon: number): [number, number] {
  return [(lon - LON_MIN) * UNITS_PER_DEGREE, (TOP - mercator(lat)) * UNITS_PER_DEGREE * (180 / Math.PI)];
}

/** "٥١٫٥١° ش · ٠٫١٣° غ" */
export function formatLatLon(lat: number, lon: number): string {
  const f = (v: number) => Math.abs(v).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${f(lat)}° ${lat >= 0 ? 'ش' : 'ج'} · ${f(lon)}° ${lon >= 0 ? 'ق' : 'غ'}`;
}
