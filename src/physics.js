/**
 * Earth-Sun-Moon physics in Sun-centered ecliptic J2000 frame.
 * Units: km, days (TT), radians unless noted.
 */

export const AU = 149597870.7; // km
export const EARTH_RADIUS = 6371;
export const MOON_RADIUS = 1737.4;
export const SUN_RADIUS = 695700;

// Orbital elements (approximate mean, J2000)
const EARTH = {
  a: 1.00000261 * AU,      // semi-major axis km
  e: 0.01671123,
  I: 0,                    // ecliptic by definition
  L0: 100.46457166 * Math.PI / 180, // mean longitude at J2000
  varpi: 102.93768193 * Math.PI / 180, // longitude of perihelion
  n: 0.98560912 * Math.PI / 180, // deg/day -> rad/day mean motion
};

// Axial tilt
export const OBLIQUITY = 23.4392911 * Math.PI / 180;

// J2000 epoch: 2000-01-01 12:00 TT = JD 2451545.0
const J2000_JD = 2451545.0;

/** Julian Date from JS Date (approximate TT ≈ UTC for viz) */
export function dateToJD(date) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate()
    + (date.getUTCHours()
      + (date.getUTCMinutes()
        + date.getUTCSeconds() / 60) / 60) / 24;
  let A = Math.floor((14 - m) / 12);
  let Y = y + 4800 - A;
  let M = m + 12 * A - 3;
  let JD = d + Math.floor((153 * M + 2) / 5) + 365 * Y
    + Math.floor(Y / 4) - Math.floor(Y / 100) + Math.floor(Y / 400) - 32045;
  return JD - 0.5; // noon-based adjustment for continuous
}

/** Days since J2000.0 */
export function daysSinceJ2000(jd) {
  return jd - J2000_JD;
}

/** Solve Kepler's equation M = E - e sin E via Newton-Raphson */
function solveKepler(M, e, tol = 1e-10) {
  let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
  for (let i = 0; i < 12; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < tol) break;
  }
  return E;
}

/** Earth position in ecliptic J2000 (km), heliocentric */
export function earthPosition(jd) {
  const t = daysSinceJ2000(jd);
  const M = EARTH.L0 - EARTH.varpi + EARTH.n * t;
  const E = solveKepler(M, EARTH.e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const xOrb = EARTH.a * (cosE - EARTH.e);
  const yOrb = EARTH.a * Math.sqrt(1 - EARTH.e * EARTH.e) * sinE;
  // Rotate by longitude of perihelion (varpi) around Z
  const cosw = Math.cos(EARTH.varpi);
  const sinw = Math.sin(EARTH.varpi);
  return {
    x: xOrb * cosw - yOrb * sinw,
    y: xOrb * sinw + yOrb * cosw,
    z: 0,
  };
}

/**
 * Simplified lunar theory (Meeus-inspired truncated series).
 * Returns geocentric ecliptic longitude, latitude, distance (km).
 * Accuracy ~arcminutes — good for education.
 */
export function moonGeocentric(jd) {
  const T = daysSinceJ2000(jd) / 36525; // centuries from J2000

  // Mean elements (degrees)
  let Lp = 218.3164477 + 481267.88123421 * T
    - 0.0015786 * T * T + T * T * T / 538841 - T * T * T * T / 65194000;
  let D = 297.8501921 + 445267.1114034 * T
    - 0.0018819 * T * T + T * T * T / 545868 - T * T * T * T / 113065000;
  let M = 357.5291092 + 35999.0502909 * T
    - 0.0001536 * T * T + T * T * T / 24490000;
  let Mp = 134.9633964 + 477198.8675055 * T
    + 0.0087414 * T * T + T * T * T / 69699 - T * T * T * T / 14712000;
  let F = 93.2720950 + 483202.0175233 * T
    - 0.0036539 * T * T - T * T * T / 3526000 + T * T * T * T / 863310000;

  // Normalize
  const norm = (x) => ((x % 360) + 360) % 360;
  Lp = norm(Lp); D = norm(D); M = norm(M); Mp = norm(Mp); F = norm(F);

  const toRad = Math.PI / 180;
  const D_ = D * toRad, M_ = M * toRad, Mp_ = Mp * toRad, F_ = F * toRad;

  // Longitude periodic terms (leading)
  let sumL = 0;
  sumL += 6.288774 * Math.sin(Mp_);
  sumL += 1.274027 * Math.sin(2 * D_ - Mp_);
  sumL += 0.658314 * Math.sin(2 * D_);
  sumL += 0.213618 * Math.sin(2 * Mp_);
  sumL -= 0.185116 * Math.sin(M_);
  sumL -= 0.114332 * Math.sin(2 * F_);
  sumL += 0.058793 * Math.sin(2 * D_ - 2 * Mp_);
  sumL += 0.057066 * Math.sin(2 * D_ - M_ - Mp_);
  sumL += 0.053322 * Math.sin(2 * D_ + Mp_);
  sumL += 0.045758 * Math.sin(2 * D_ - M_);
  sumL -= 0.040923 * Math.sin(M_ - Mp_);
  sumL -= 0.034720 * Math.sin(D_);
  sumL -= 0.030383 * Math.sin(M_ + Mp_);
  sumL += 0.015327 * Math.sin(2 * D_ - 2 * F_);
  sumL -= 0.012528 * Math.sin(Mp_ + 2 * F_);
  sumL += 0.010980 * Math.sin(Mp_ - 2 * F_);

  // Latitude
  let sumB = 0;
  sumB += 5.128122 * Math.sin(F_);
  sumB += 0.280507 * Math.sin(Mp_ + F_);
  sumB += 0.277693 * Math.sin(Mp_ - F_);
  sumB += 0.173236 * Math.sin(2 * D_ - F_);
  sumB += 0.055413 * Math.sin(2 * D_ + F_ - Mp_);
  sumB += 0.046271 * Math.sin(2 * D_ - F_ - Mp_);
  sumB += 0.032573 * Math.sin(2 * D_ + F_);
  sumB += 0.017198 * Math.sin(2 * Mp_ + F_);
  sumB += 0.009266 * Math.sin(2 * D_ + Mp_ - F_);
  sumB += 0.008822 * Math.sin(2 * Mp_ - F_);

  // Distance (km), base 385000.56
  let sumR = 0;
  sumR += -20905.355 * Math.cos(Mp_);
  sumR += -3699.111 * Math.cos(2 * D_ - Mp_);
  sumR += -2955.968 * Math.cos(2 * D_);
  sumR += -569.925 * Math.cos(2 * Mp_);
  sumR += 48.888 * Math.cos(M_);
  sumR += -3.149 * Math.cos(2 * F_);
  sumR += 246.158 * Math.cos(2 * D_ - 2 * Mp_);
  sumR += -152.138 * Math.cos(2 * D_ - M_ - Mp_);
  sumR += -170.733 * Math.cos(2 * D_ + Mp_);
  sumR += -204.586 * Math.cos(2 * D_ - M_);
  sumR += -129.620 * Math.cos(M_ - Mp_);
  sumR += 108.743 * Math.cos(D_);
  sumR += 104.755 * Math.cos(M_ + Mp_);

  const lon = (Lp + sumL) * toRad;
  const lat = sumB * toRad;
  const dist = 385000.56 + sumR;

  return { lon, lat, dist };
}

/** Moon heliocentric position (km) */
export function moonPosition(jd) {
  const earth = earthPosition(jd);
  const { lon, lat, dist } = moonGeocentric(jd);
  const cosLat = Math.cos(lat);
  return {
    x: earth.x + dist * cosLat * Math.cos(lon),
    y: earth.y + dist * cosLat * Math.sin(lon),
    z: earth.z + dist * Math.sin(lat),
  };
}

/** Earth rotation angle (sidereal) at JD — for surface cameras */
export function earthRotationAngle(jd) {
  // Approximate GMST
  const T = daysSinceJ2000(jd) / 36525;
  let gmst = 280.46061837 + 360.98564736629 * daysSinceJ2000(jd)
    + 0.000387933 * T * T - T * T * T / 38710000;
  gmst = ((gmst % 360) + 360) % 360;
  return gmst * Math.PI / 180;
}

/** Vector helpers */
export function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}
export function scale(v, s) {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}
export function len(v) {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}
export function normalize(v) {
  const L = len(v) || 1;
  return { x: v.x / L, y: v.y / L, z: v.z / L };
}
export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
export function angleBetween(a, b) {
  const d = Math.max(-1, Math.min(1, dot(normalize(a), normalize(b))));
  return Math.acos(d);
}

/**
 * Shadow cone analysis.
 * Returns eclipse info for both solar and lunar.
 */
export function analyzeEclipses(jd) {
  const sun = { x: 0, y: 0, z: 0 };
  const earth = earthPosition(jd);
  const moon = moonPosition(jd);

  const se = sub(earth, sun);
  const sm = sub(moon, sun);
  const em = sub(moon, earth);
  const me = sub(earth, moon);

  const dSE = len(se);
  const dSM = len(sm);
  const dEM = len(em);

  // Moon ecliptic latitude (geocentric)
  const { lat: moonLat } = moonGeocentric(jd);

  // Sun-Earth-Moon angle (elongation-ish for phase)
  const semAngle = angleBetween(scale(se, -1), em); // Earth-centered Sun vs Moon
  const phaseAngle = angleBetween(scale(em, -1), se); // Moon-centered

  // Solar eclipse: Moon between Sun and Earth
  // Check if Moon is near the Sun-Earth line from Earth's perspective (new moon + low lat)
  const sunDirFromEarth = normalize(scale(se, -1));
  const moonDirFromEarth = normalize(em);
  const angularSep = angleBetween(sunDirFromEarth, moonDirFromEarth);

  // Angular radii
  const sunAng = Math.asin(SUN_RADIUS / dSE);
  const moonAng = Math.asin(MOON_RADIUS / dEM);
  const earthAngFromMoon = Math.asin(EARTH_RADIUS / dEM);

  // Umbra half-angle approx for solar (cone from Sun past Moon)
  // For solar: umbra converges
  const solarUmbraHalf = Math.atan((SUN_RADIUS - MOON_RADIUS) / dSM);
  // Distance from Moon to umbra apex
  const umbraLen = (MOON_RADIUS * dSM) / (SUN_RADIUS - MOON_RADIUS);

  // Does umbra reach Earth?
  const moonToEarthAlong = -dot(normalize(sm), em); // projection
  const distMoonToEarth = dEM;

  let solarType = null;
  let lunarType = null;

  // Solar: new moon when angular separation of Sun and Moon from Earth is small
  // and Moon is roughly between
  const isNewish = angularSep < 0.05; // ~3 deg
  const isFullish = Math.abs(angularSep - Math.PI) < 0.05;

  if (isNewish && Math.abs(moonLat) < 1.5 * Math.PI / 180) {
    // Potential solar eclipse
    const sep = angularSep;
    if (sep < Math.abs(moonAng - sunAng)) {
      // total or annular depending on sizes
      if (moonAng > sunAng) solarType = 'total';
      else solarType = 'annular';
    } else if (sep < moonAng + sunAng) {
      solarType = 'partial';
    }
  }

  // Lunar: full moon + Moon in Earth's shadow
  // Earth's umbra half-angle at Moon distance
  const earthUmbraHalfAtMoon = Math.atan((SUN_RADIUS - EARTH_RADIUS) / dSE)
    * (dSE / (dSE + dEM)); // rough
  // Better: angular radius of Earth's umbra at Moon
  const u = (EARTH_RADIUS - (SUN_RADIUS - EARTH_RADIUS) * (dEM / dSE)) / dEM;
  const umbraAng = Math.asin(Math.max(0, Math.min(1, u)));
  const penumbraAng = Math.asin(
    Math.min(1, (EARTH_RADIUS + (SUN_RADIUS + EARTH_RADIUS) * (dEM / dSE)) / dEM)
  );

  // Angle between Moon and anti-Sun direction from Earth
  const antiSun = normalize(se);
  const moonFromEarth = normalize(em);
  const moonSepFromAntiSun = angleBetween(antiSun, moonFromEarth);

  if (isFullish && Math.abs(moonLat) < 1.5 * Math.PI / 180) {
    if (moonSepFromAntiSun < umbraAng - moonAng) {
      lunarType = 'total';
    } else if (moonSepFromAntiSun < umbraAng + moonAng) {
      lunarType = 'partial';
    } else if (moonSepFromAntiSun < penumbraAng + moonAng) {
      lunarType = 'penumbral';
    }
  }

  // Eclipse likelihood 0-1 based on |moon lat| near new/full
  const nearSyzygy = Math.min(angularSep, Math.abs(angularSep - Math.PI));
  const latFactor = Math.max(0, 1 - Math.abs(moonLat) / (5.14 * Math.PI / 180));
  const syzFactor = Math.max(0, 1 - nearSyzygy / (15 * Math.PI / 180));
  const likelihood = latFactor * syzFactor;

  return {
    earth,
    moon,
    dSE,
    dEM,
    moonLat,
    angularSep,
    phaseAngle,
    solarType,
    lunarType,
    likelihood,
    isNewish,
    isFullish,
  };
}

/** Phase name from phase angle */
export function phaseName(phaseAngleRad) {
  const deg = phaseAngleRad * 180 / Math.PI;
  if (deg < 10) return 'New';
  if (deg < 80) return 'Waxing crescent';
  if (deg < 100) return 'First quarter';
  if (deg < 170) return 'Waxing gibbous';
  if (deg < 190) return 'Full';
  if (deg < 260) return 'Waning gibbous';
  if (deg < 280) return 'Last quarter';
  if (deg < 350) return 'Waning crescent';
  return 'New';
}

/**
 * Search for next/prev eclipse by stepping days.
 * type: 'any' | 'solar' | 'lunar'
 */
export function findEclipse(jdStart, direction = 1, type = 'any', maxDays = 400) {
  const step = 0.25; // day
  let jd = jdStart + direction * 0.5;
  for (let i = 0; i < maxDays / step; i++) {
    const info = analyzeEclipses(jd);
    const hit =
      (type === 'any' && (info.solarType || info.lunarType)) ||
      (type === 'solar' && info.solarType) ||
      (type === 'lunar' && info.lunarType) ||
      (type === 'total-solar' && info.solarType === 'total') ||
      (type === 'annular' && info.solarType === 'annular');
    if (hit) return { jd, info };
    jd += direction * step;
  }
  return null;
}

/** JD to Date */
export function jdToDate(jd) {
  const z = Math.floor(jd + 0.5);
  const f = jd + 0.5 - z;
  let A = z;
  if (z >= 2299161) {
    const alpha = Math.floor((z - 1867216.25) / 36524.25);
    A = z + 1 + alpha - Math.floor(alpha / 4);
  }
  const B = A + 1524;
  const C = Math.floor((B - 122.1) / 365.25);
  const D = Math.floor(365.25 * C);
  const E = Math.floor((B - D) / 30.6001);
  const day = B - D - Math.floor(30.6001 * E) + f;
  const month = E < 14 ? E - 1 : E - 13;
  const year = month > 2 ? C - 4716 : C - 4715;
  const dayInt = Math.floor(day);
  const frac = day - dayInt;
  const hours = frac * 24;
  const h = Math.floor(hours);
  const mins = (hours - h) * 60;
  const m = Math.floor(mins);
  const s = Math.floor((mins - m) * 60);
  return new Date(Date.UTC(year, month - 1, dayInt, h, m, s));
}
