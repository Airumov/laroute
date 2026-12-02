// Real road routing via public OSRM (OpenStreetMap) API with in-memory cache

const osrmCache = new Map();

export async function fetchRoadRoute(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return null;

  const coordStr = waypoints.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  if (osrmCache.has(coordStr)) {
    return osrmCache.get(coordStr);
  }

  const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const route = data.routes?.[0];
    if (!route || !route.geometry?.coordinates) return null;

    const result = {
      // GeoJSON is [lng, lat], Leaflet expects [lat, lng]
      coords: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      distanceKm: route.distance / 1000,
      durationMin: Math.round(route.duration / 60)
    };
    osrmCache.set(coordStr, result);
    return result;
  } catch {
    return null;
  }
}
