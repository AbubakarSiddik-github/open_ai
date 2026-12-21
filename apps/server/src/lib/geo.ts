const EARTH_RADIUS_KM = 6371;
const AVG_CITY_SPEED_KMH = 22;
const MIN_TRAVEL_MINUTES = 4;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle distance in kilometers between two lat/lng points (Haversine formula).
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Estimated travel time in minutes based on Haversine distance.
 */
export function estimateTravelMinutes(distanceKm: number): number {
  return Math.max(MIN_TRAVEL_MINUTES, Math.ceil((distanceKm / AVG_CITY_SPEED_KMH) * 60));
}

/**
 * Delivery ETA = dish prep time + distance-based travel time.
 */
export function estimateEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.max(0, Math.round(prepMinutes)) + estimateTravelMinutes(distanceKm);
}
