import { calculateDistanceMeters, type Coordinates } from "./distance";

export type GeofenceResult = {
  inside: boolean;
  distanceMeters: number;
};

export const MAX_ATTENDANCE_RADIUS_METERS = 50;
export const GREEN_ATTENDANCE_DISTANCE_METERS = 40;
export const GPS_ACCURACY_THRESHOLD_METERS = 30;

export function getEffectiveAttendanceRadius(configuredRadiusMeters?: number): number {
  if (!Number.isFinite(configuredRadiusMeters) || (configuredRadiusMeters ?? 0) <= 0) {
    return MAX_ATTENDANCE_RADIUS_METERS;
  }
  return Math.min(configuredRadiusMeters as number, MAX_ATTENDANCE_RADIUS_METERS);
}

/**
 * Determines whether a user is within a permitted attendance radius.
 */
export function checkGeofence(
  userCoordinates: Coordinates,
  labCoordinates: Coordinates,
  radiusMeters: number,
): GeofenceResult {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error("Geofence radius must be a positive number.");
  }

  const distanceMeters = calculateDistanceMeters(
    userCoordinates,
    labCoordinates,
  );

  return {
    inside: distanceMeters <= radiusMeters,
    distanceMeters,
  };
}
