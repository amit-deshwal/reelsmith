// RS-1284: stage 1's line about where the clips were filmed, so the agent knows when the map graphics fit.
import type { PlacesSummary } from '../../../shared/reelsmith/geoMap';

export function placesNote(p: PlacesSummary | null | undefined): string | undefined {
  if (!p || !p.withGps) return undefined;
  const where = p.stops <= 1 ? 'all at one place' : `${p.stops} stops over ${p.spreadKm} km${p.days > 1 ? ` across ${p.days} days` : ''}`;
  const climb = p.climbM !== undefined && p.climbM >= 80 ? `; the phones' heights differ by ${p.climbM} m` : '';
  const fits = p.stops <= 1 ? 'map-intro fits (a zoom down to the place)' : 'map-intro and trip-route fit, and trek-route for a hike (its climb from elevation data)';
  return `${p.withGps} clip${p.withGps === 1 ? ' has' : 's have'} GPS: ${where}${climb}. ${fits}; the user's GPX file (params.gpx) traces a whole trail.`;
}
