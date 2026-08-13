import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  AU, EARTH_RADIUS, MOON_RADIUS, SUN_RADIUS, OBLIQUITY,
  dateToJD, jdToDate, earthPosition, moonPosition, moonGeocentric,
  earthRotationAngle, analyzeEclipses, phaseName, findEclipse,
  sub, add, scale, len, normalize, angleBetween,
} from './physics.js';

// ---------------------------------------------------------------------------
// Constants / visual scale
// ---------------------------------------------------------------------------
const VIS_EARTH = 8;          // visual Earth radius units
const VIS_MOON = VIS_EARTH * (MOON_RADIUS / EARTH_RADIUS) * 1.4; // slightly exaggerate Moon
const VIS_SUN = VIS_EARTH * 4.5; // Sun exaggerated for visibility
const PHYS_TO_VIS = VIS_EARTH / EARTH_RADIUS; // km -> visual units for positions when exaggerated
const TRUE_SCALE_FACTOR = 1; // true scale uses real km / some base

// Dual scale: when exaggerated, positions scaled so Earth-Moon is readable
const EXAG_DIST_SCALE = 0.00012; // km -> scene units (Earth-Moon ~46 units)
const TRUE_DIST_SCALE = 0.000004; // true scale (bodies tiny)

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  jd: dateToJD(new Date()),
  playing: false,
  timeScale: 0.5,
  trueScale: false,
  showOrbits: true,
  showEcliptic: true,
  showMoonPlane: true,
  showNodes: true,
  showShadows: true,
  showPath: false,
  showData: true,
  cameraMode: 'free',
  lat: 28.6,
  lon: 77.2,
};

// Time scale mapping: slider 0..20 -> days/sec
function sliderToScale(v) {
  // 0 = paused effectively slow, 5 ≈ 1 day/sec, 10 ≈ weeks, 15 months, 20 years
  if (v < 0.05) return 0;
  return Math.pow(10, (v - 5) * 0.35) * 0.5; // ~0.5 day/s at 5
}

// ---------------------------------------------------------------------------
// Three.js setup
// ---------------------------------------------------------------------------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03060f);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1e9);
camera.position.set(0, 80, 200);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2;
controls.maxDistance = 80000;
let cameraInitialized = false;

// Starfield
function makeStars() {
  const geo = new THREE.BufferGeometry();
  const n = 6000;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = 25000 + Math.random() * 60000;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
    pos[i * 3 + 2] = r * Math.cos(ph);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 18, sizeAttenuation: true, transparent: true, opacity: 0.9 });
  return new THREE.Points(geo, mat);
}
scene.add(makeStars());

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------
function makeBody(radius, color, emissive = 0) {
  const geo = new THREE.SphereGeometry(radius, 64, 48);
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: emissive ? new THREE.Color(emissive) : new THREE.Color(0x000000),
    emissiveIntensity: emissive ? 1 : 0,
    roughness: 0.85,
    metalness: 0.05,
  });
  return new THREE.Mesh(geo, mat);
}

const sunMesh = makeBody(VIS_SUN, 0xffcc66, 0xffaa33);
sunMesh.material.emissiveIntensity = 1.2;
sunMesh.material.roughness = 1;
scene.add(sunMesh);

// Sun glow sprite
const glowTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,220,120,0.9)');
  grd.addColorStop(0.3, 'rgba(255,180,60,0.35)');
  grd.addColorStop(1, 'rgba(255,140,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
}));
sunGlow.scale.set(VIS_SUN * 6, VIS_SUN * 6, 1);
scene.add(sunGlow);

const earthMesh = makeBody(VIS_EARTH, 0x2a6bd6);
earthMesh.material.roughness = 0.7;
scene.add(earthMesh);

// Simple Earth atmosphere
const atmos = new THREE.Mesh(
  new THREE.SphereGeometry(VIS_EARTH * 1.04, 48, 32),
  new THREE.MeshBasicMaterial({
    color: 0x4a9eff, transparent: true, opacity: 0.12, side: THREE.BackSide,
  })
);
earthMesh.add(atmos);

const moonMesh = makeBody(VIS_MOON, 0xb0b0b0);
moonMesh.material.roughness = 0.95;
scene.add(moonMesh);

// Lighting
const sunLight = new THREE.DirectionalLight(0xfff5e0, 2.2);
sunLight.position.set(0, 0, 0);
scene.add(sunLight);
scene.add(new THREE.AmbientLight(0x1a2030, 0.25));

// ---------------------------------------------------------------------------
// Orbits, planes, nodes
// ---------------------------------------------------------------------------
function makeOrbitLine(points, color, opacity = 0.5) {
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  return new THREE.Line(geo, mat);
}

const earthOrbitPts = [];
for (let i = 0; i <= 128; i++) {
  const a = (i / 128) * Math.PI * 2;
  // approximate circular for display
  const r = AU * EXAG_DIST_SCALE;
  earthOrbitPts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
}
const earthOrbitLine = makeOrbitLine(earthOrbitPts, 0x4a7ab0, 0.35);
scene.add(earthOrbitLine);

// Moon orbit will be updated dynamically (tilted ellipse around Earth)
const moonOrbitLine = new THREE.Line(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xc0c0d0, transparent: true, opacity: 0.55 })
);
scene.add(moonOrbitLine);

// Ecliptic plane
const eclipticGeo = new THREE.CircleGeometry(AU * EXAG_DIST_SCALE * 1.15, 64);
const eclipticMat = new THREE.MeshBasicMaterial({
  color: 0x3a5a8a, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false,
});
const eclipticPlane = new THREE.Mesh(eclipticGeo, eclipticMat);
eclipticPlane.rotation.x = -Math.PI / 2;
scene.add(eclipticPlane);

// Grid on ecliptic
const grid = new THREE.GridHelper(AU * EXAG_DIST_SCALE * 2, 20, 0x2a4060, 0x1a2838);
grid.material.transparent = true;
grid.material.opacity = 0.25;
scene.add(grid);

// Moon orbital plane (disc, tilted ~5.14°)
const moonPlaneGeo = new THREE.CircleGeometry(60, 48);
const moonPlaneMat = new THREE.MeshBasicMaterial({
  color: 0xa09070, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false,
});
const moonPlane = new THREE.Mesh(moonPlaneGeo, moonPlaneMat);
scene.add(moonPlane);

// Node markers
const nodeGeo = new THREE.SphereGeometry(1.2, 16, 12);
const ascNode = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color: 0x4ade80 }));
const descNode = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color: 0xf472b6 }));
scene.add(ascNode, descNode);

// ---------------------------------------------------------------------------
// Shadow cones
// ---------------------------------------------------------------------------
function makeConeMesh(color, opacity) {
  // Custom cone along +Z, we'll orient later
  const geo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true);
  // Reorient so axis is +Z
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.5);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
  });
  return new THREE.Mesh(geo, mat);
}

const umbraCone = makeConeMesh(0x1a1020, 0.45);
const penumbraCone = makeConeMesh(0x403050, 0.18);
scene.add(umbraCone, penumbraCone);

// ---------------------------------------------------------------------------
// Helpers: km position -> scene
// ---------------------------------------------------------------------------
function distScale() {
  return state.trueScale ? TRUE_DIST_SCALE : EXAG_DIST_SCALE;
}
function bodyScale() {
  // In true scale, shrink visual radii proportionally so geometry stays honest
  if (state.trueScale) {
    return (TRUE_DIST_SCALE / EXAG_DIST_SCALE);
  }
  return 1;
}

function toScene(p) {
  const s = distScale();
  return new THREE.Vector3(p.x * s, p.z * s, -p.y * s); // Y-up, ecliptic XY -> XZ with Y=z
}

// ---------------------------------------------------------------------------
// Update shadow cones
// ---------------------------------------------------------------------------
function updateShadows(info) {
  if (!state.showShadows) {
    umbraCone.visible = penumbraCone.visible = false;
    return;
  }
  umbraCone.visible = penumbraCone.visible = true;

  const earthS = toScene(info.earth);
  const moonS = toScene(info.moon);
  const sunS = new THREE.Vector3(0, 0, 0);

  // Solar shadow: from Moon away from Sun (toward Earth when aligned)
  const sunToMoon = moonS.clone().sub(sunS).normalize();
  const moonToEarth = earthS.clone().sub(moonS);
  const distME = moonToEarth.length();

  // Umbra length in scene units (approx)
  const umbraLenKm = (MOON_RADIUS * len(info.moon)) / (SUN_RADIUS - MOON_RADIUS);
  const umbraLen = umbraLenKm * distScale();
  const penumbraLen = Math.max(distME * 1.5, umbraLen * 2);

  // Radius at Moon = Moon radius (scene)
  const rMoon = VIS_MOON * bodyScale();
  // Umbra converges to 0 at apex
  const umbraFarR = 0.01;
  // Penumbra expands
  const penumbraFarR = rMoon * 3 + distME * 0.02;

  umbraCone.position.copy(moonS);
  umbraCone.scale.set(rMoon, rMoon, Math.max(umbraLen, 1));
  umbraCone.lookAt(moonS.clone().add(sunToMoon));

  penumbraCone.position.copy(moonS);
  penumbraCone.scale.set(rMoon * 1.5, rMoon * 1.5, penumbraLen);
  penumbraCone.lookAt(moonS.clone().add(sunToMoon));
}

// ---------------------------------------------------------------------------
// Update moon orbit line & plane & nodes
// ---------------------------------------------------------------------------
function updateMoonOrbitVisual(info) {
  const earthS = toScene(info.earth);
  const { lon, lat, dist } = moonGeocentric(state.jd);
  // Sample orbit relative to Earth using current distance & inclination
  // Approximate: circular at current dist, inclination 5.14°, node from lon-lat geometry
  const incl = 5.145 * Math.PI / 180;
  // Estimate ascending node longitude from current position
  // Moon lat ≈ i * sin(lon - Ω) roughly
  let Omega = lon - Math.asin(Math.max(-1, Math.min(1, lat / incl)));
  if (isNaN(Omega)) Omega = lon;

  const pts = [];
  const n = 96;
  const r = dist * distScale();
  for (let i = 0; i <= n; i++) {
    const u = (i / n) * Math.PI * 2; // argument of latitude
    // Position in orbital plane
    const x = r * Math.cos(u);
    const y = r * Math.sin(u);
    // Rotate by inclination around x, then by Ω around z
    const y2 = y * Math.cos(incl);
    const z2 = y * Math.sin(incl);
    const cosO = Math.cos(Omega);
    const sinO = Math.sin(Omega);
    const X = x * cosO - y2 * sinO;
    const Y = x * sinO + y2 * cosO;
    const Z = z2;
    // physics (X,Y,Z) -> scene
    pts.push(new THREE.Vector3(
      earthS.x + X,
      earthS.y + Z,
      earthS.z - Y
    ));
  }
  moonOrbitLine.geometry.dispose();
  moonOrbitLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);

  // Moon plane disc centered on Earth, oriented with inclination
  moonPlane.position.copy(earthS);
  moonPlane.scale.setScalar(1);
  // Orient: normal of moon plane
  const normal = new THREE.Vector3(
    Math.sin(incl) * Math.sin(Omega),
    Math.cos(incl),
    -Math.sin(incl) * Math.cos(Omega)
  );
  moonPlane.lookAt(earthS.clone().add(normal));

  // Nodes: ascending at Ω, descending at Ω+π, at Earth distance scale
  const nodeR = dist * distScale();
  const asc = new THREE.Vector3(
    earthS.x + nodeR * Math.cos(Omega),
    earthS.y,
    earthS.z - nodeR * Math.sin(Omega)
  );
  const desc = new THREE.Vector3(
    earthS.x + nodeR * Math.cos(Omega + Math.PI),
    earthS.y,
    earthS.z - nodeR * Math.sin(Omega + Math.PI)
  );
  ascNode.position.copy(asc);
  descNode.position.copy(desc);
  const ns = bodyScale();
  ascNode.scale.setScalar(ns);
  descNode.scale.setScalar(ns);
}

// ---------------------------------------------------------------------------
// Camera modes
// ---------------------------------------------------------------------------
function updateCamera(info) {
  const earthS = toScene(info.earth);
  const moonS = toScene(info.moon);
  const bs = bodyScale();

  // First frame: place camera near Earth so user isn't stuck inside the Sun
  if (!cameraInitialized) {
    camera.position.set(earthS.x + 80, earthS.y + 50, earthS.z + 120);
    controls.target.copy(earthS);
    cameraInitialized = true;
  }

  if (state.cameraMode === 'overview') {
    controls.enabled = true;
    controls.target.lerp(earthS, 0.08);
    // Softly keep camera at a readable distance from Earth
    const offset = camera.position.clone().sub(controls.target);
    if (offset.length() < 30 || offset.length() > 400) {
      offset.set(80, 50, 120).setLength(Math.max(60, Math.min(250, offset.length() || 150)));
      camera.position.lerp(earthS.clone().add(offset), 0.05);
    }
  } else if (state.cameraMode === 'free') {
    controls.enabled = true;
    // Lock camera offset to Earth so the system stays in view as orbits move
    const delta = earthS.clone().sub(controls.target);
    controls.target.copy(earthS);
    camera.position.add(delta);
  } else if (state.cameraMode === 'earth') {
    controls.enabled = false;
    // Surface camera
    const rot = earthRotationAngle(state.jd);
    const lat = state.lat * Math.PI / 180;
    const lon = state.lon * Math.PI / 180;
    // Earth-centered inertial: apply axial tilt then rotation
    // Simplified: position on sphere
    const r = VIS_EARTH * bs * 1.15;
    // Local spherical
    const cl = Math.cos(lat);
    let x = r * cl * Math.cos(lon + rot);
    let y = r * Math.sin(lat);
    let z = r * cl * Math.sin(lon + rot);
    // Apply obliquity (tilt X around X? — rotate Y/Z)
    const co = Math.cos(OBLIQUITY);
    const so = Math.sin(OBLIQUITY);
    const y2 = y * co - z * so;
    const z2 = y * so + z * co;
    // Scene mapping
    const local = new THREE.Vector3(x, y2, -z2);
    camera.position.copy(earthS.clone().add(local));
    // Look toward a point slightly above horizon toward Sun or outward
    const outward = local.clone().normalize();
    const look = camera.position.clone().add(outward.multiplyScalar(20));
    // Prefer looking at Moon if visible, else Sun direction
    camera.up.set(0, 1, 0);
    camera.lookAt(moonS);
  } else if (state.cameraMode === 'moon') {
    controls.enabled = false;
    const outward = moonS.clone().sub(earthS).normalize();
    const r = VIS_MOON * bs * 1.4;
    camera.position.copy(moonS.clone().add(outward.multiplyScalar(r)));
    camera.up.set(0, 1, 0);
    camera.lookAt(earthS);
  } else if (state.cameraMode === 'shadow') {
    controls.enabled = false;
    const moonS2 = moonS.clone();
    const sunDir = moonS2.clone().normalize();
    // Ride along shadow axis behind Moon looking at Earth
    const along = sunDir.clone();
    camera.position.copy(moonS2.clone().add(along.multiplyScalar(VIS_MOON * bs * 8)));
    camera.lookAt(earthS);
  } else {
    // free
    controls.enabled = true;
  }
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

$('btn-play').addEventListener('click', () => {
  state.playing = !state.playing;
  $('btn-play').textContent = state.playing ? '⏸' : '▶';
});

$('btn-now').addEventListener('click', () => {
  state.jd = dateToJD(new Date());
});

$('time-scale').addEventListener('input', (e) => {
  const v = parseFloat(e.target.value);
  state.timeScale = sliderToScale(v);
  const label = state.timeScale < 0.01 ? 'paused'
    : state.timeScale < 1 ? `${(state.timeScale * 24).toFixed(1)} h/s`
    : state.timeScale < 30 ? `${state.timeScale.toFixed(1)} d/s`
    : state.timeScale < 365 ? `${(state.timeScale / 30).toFixed(1)} mo/s`
    : `${(state.timeScale / 365).toFixed(1)} yr/s`;
  $('speed-val').textContent = label;
});
// init label
$('time-scale').dispatchEvent(new Event('input'));

$('date-picker').addEventListener('change', (e) => {
  const d = new Date(e.target.value);
  if (!isNaN(d)) state.jd = dateToJD(d);
});

$('btn-next-eclipse').addEventListener('click', () => {
  const r = findEclipse(state.jd, 1, 'any');
  if (r) state.jd = r.jd;
});
$('btn-prev-eclipse').addEventListener('click', () => {
  const r = findEclipse(state.jd, -1, 'any');
  if (r) state.jd = r.jd;
});

$('camera-mode').addEventListener('change', (e) => {
  state.cameraMode = e.target.value;
  $('earth-loc').classList.toggle('hidden', state.cameraMode !== 'earth');
  if (state.cameraMode === 'overview' || state.cameraMode === 'free') {
    // Will snap relative to Earth on next frame via cameraInitialized path
    cameraInitialized = false;
  }
});
$('lat').addEventListener('change', (e) => { state.lat = parseFloat(e.target.value) || 0; });
$('lon').addEventListener('change', (e) => { state.lon = parseFloat(e.target.value) || 0; });
$('city-preset').addEventListener('change', (e) => {
  if (!e.target.value) return;
  const [la, lo] = e.target.value.split(',').map(Number);
  state.lat = la; state.lon = lo;
  $('lat').value = la; $('lon').value = lo;
});

const toggles = {
  'tog-orbits': (v) => { state.showOrbits = v; earthOrbitLine.visible = moonOrbitLine.visible = v; },
  'tog-ecliptic': (v) => { state.showEcliptic = v; eclipticPlane.visible = grid.visible = v; },
  'tog-moonplane': (v) => { state.showMoonPlane = v; moonPlane.visible = v; },
  'tog-nodes': (v) => { state.showNodes = v; ascNode.visible = descNode.visible = v; },
  'tog-shadows': (v) => { state.showShadows = v; },
  'tog-path': (v) => { state.showPath = v; },
  'tog-data': (v) => { state.showData = v; $('data-overlay').style.opacity = v ? 1 : 0.3; },
  'tog-truescale': (v) => {
    state.trueScale = v;
    // Rebuild earth orbit for scale
    const s = distScale();
    const pts = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * AU * s, 0, -Math.sin(a) * AU * s));
    }
    earthOrbitLine.geometry.dispose();
    earthOrbitLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    eclipticPlane.geometry.dispose();
    eclipticPlane.geometry = new THREE.CircleGeometry(AU * s * 1.15, 64);
    eclipticPlane.rotation.x = -Math.PI / 2;
  },
};
Object.entries(toggles).forEach(([id, fn]) => {
  $(id).addEventListener('change', (e) => fn(e.target.checked));
});

// Guided scenarios
document.querySelectorAll('.scenario-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const sc = btn.dataset.scenario;
    if (sc === 'total-solar') {
      const r = findEclipse(state.jd, 1, 'total-solar') || findEclipse(state.jd, 1, 'solar');
      if (r) state.jd = r.jd;
      state.cameraMode = 'overview';
      $('camera-mode').value = 'overview';
      state.showShadows = true; $('tog-shadows').checked = true;
      state.showMoonPlane = true; $('tog-moonplane').checked = true;
    } else if (sc === 'why-miss') {
      // Jump to a recent new moon that is NOT an eclipse
      let jd = state.jd;
      for (let i = 0; i < 60; i++) {
        jd -= 1;
        const info = analyzeEclipses(jd);
        if (info.isNewish && !info.solarType) {
          state.jd = jd;
          break;
        }
      }
      state.showShadows = true; $('tog-shadows').checked = true;
      state.showMoonPlane = true; $('tog-moonplane').checked = true;
      state.showNodes = true; $('tog-nodes').checked = true;
      state.cameraMode = 'overview';
      $('camera-mode').value = 'overview';
    } else if (sc === 'lunar') {
      const r = findEclipse(state.jd, 1, 'lunar');
      if (r) state.jd = r.jd;
      state.showShadows = true; $('tog-shadows').checked = true;
    } else if (sc === 'annular') {
      const r = findEclipse(state.jd, 1, 'annular') || findEclipse(state.jd, 1, 'solar');
      if (r) state.jd = r.jd;
    } else if (sc === 'season') {
      const r = findEclipse(state.jd, 1, 'any');
      if (r) state.jd = r.jd;
      state.timeScale = sliderToScale(8);
      $('time-scale').value = 8;
      $('time-scale').dispatchEvent(new Event('input'));
      state.playing = true;
      $('btn-play').textContent = '⏸';
    } else if (sc === 'saros') {
      state.jd += 18 * 365.25 + 11; // ~Saros
    }
  });
});

// ---------------------------------------------------------------------------
// Schematic 2D
// ---------------------------------------------------------------------------
const schem = $('schematic');
const sctx = schem.getContext('2d');

function drawSchematic(info) {
  const w = schem.width, h = schem.height;
  sctx.clearRect(0, 0, w, h);
  // Background
  sctx.fillStyle = '#0a0e18';
  sctx.fillRect(0, 0, w, h);

  const cy = h / 2;
  // Sun
  sctx.beginPath();
  sctx.arc(36, cy, 14, 0, Math.PI * 2);
  sctx.fillStyle = '#ffb347';
  sctx.fill();

  // Earth
  const ex = w * 0.55;
  sctx.beginPath();
  sctx.arc(ex, cy, 10, 0, Math.PI * 2);
  sctx.fillStyle = '#3b82f6';
  sctx.fill();

  // Moon position from angle
  const ang = info.angularSep; // 0 = new, π = full
  // Place Moon on circle around Earth; 0 to the left (toward Sun)
  const mr = 42;
  const mx = ex - Math.cos(ang) * mr;
  const my = cy - Math.sin(info.moonLat * 8) * 28 - Math.sin(ang) * mr * 0.15;
  sctx.beginPath();
  sctx.arc(mx, my, 5, 0, Math.PI * 2);
  sctx.fillStyle = '#d0d0d0';
  sctx.fill();

  // Lines
  sctx.strokeStyle = 'rgba(150,180,255,0.35)';
  sctx.beginPath();
  sctx.moveTo(50, cy);
  sctx.lineTo(ex - 10, cy);
  sctx.stroke();
  sctx.beginPath();
  sctx.moveTo(ex, cy);
  sctx.lineTo(mx, my);
  sctx.stroke();

  // Labels
  sctx.fillStyle = '#8a9bb8';
  sctx.font = '10px system-ui';
  sctx.fillText('Sun', 24, cy + 28);
  sctx.fillText('Earth', ex - 12, cy + 26);
  sctx.fillText('Moon', mx - 12, my + 16);

  // Alignment indicator
  const aligned = info.likelihood > 0.55;
  sctx.fillStyle = aligned ? '#4ade80' : '#f87171';
  sctx.fillText(aligned ? 'Near alignment' : 'Not aligned', w - 88, 14);
}

// ---------------------------------------------------------------------------
// Data overlay
// ---------------------------------------------------------------------------
function updateUI(info) {
  const d = jdToDate(state.jd);
  $('date-str').textContent = d.toLocaleDateString('en-GB', {
    weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  }) + ' UTC';
  $('time-str').textContent = d.toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false });

  $('d-se').textContent = `${(info.dSE / AU).toFixed(4)} AU`;
  $('d-em').textContent = `${(info.dEM / 1000).toFixed(0)} ×10³ km`;
  $('d-mlat').textContent = `${(info.moonLat * 180 / Math.PI).toFixed(2)}°`;
  $('d-sem').textContent = `${(info.angularSep * 180 / Math.PI).toFixed(1)}°`;
  $('d-phase').textContent = phaseName(info.phaseAngle);

  let ecl = 'None';
  if (info.solarType) ecl = `Solar · ${info.solarType}`;
  if (info.lunarType) ecl = `Lunar · ${info.lunarType}`;
  $('d-ecl').textContent = ecl;
  $('d-ecl').classList.toggle('eclipse', !!(info.solarType || info.lunarType));

  const badge = $('status-badge');
  if (info.solarType || info.lunarType) {
    badge.textContent = ecl;
    badge.classList.add('eclipse');
  } else {
    badge.textContent = 'Exploring';
    badge.classList.remove('eclipse');
  }

  $('likelihood-bar').style.width = `${Math.round(info.likelihood * 100)}%`;

  // Educational tip
  const latDeg = Math.abs(info.moonLat * 180 / Math.PI);
  if (info.solarType || info.lunarType) {
    $('edu-text').innerHTML = `<strong>Eclipse in progress!</strong> The Moon is near a node (lat ${latDeg.toFixed(2)}°) and aligned with the Sun–Earth line. This is the geometry that makes eclipses rare and precious.`;
  } else if (info.isNewish) {
    $('edu-text').innerHTML = `New Moon, but the Moon’s ecliptic latitude is <strong>${latDeg.toFixed(2)}°</strong>. The shadow cone passes ${info.moonLat > 0 ? 'north' : 'south'} of Earth — no solar eclipse.`;
  } else if (info.isFullish) {
    $('edu-text').innerHTML = `Full Moon, latitude <strong>${latDeg.toFixed(2)}°</strong>. Earth’s shadow ${latDeg > 1.2 ? 'misses' : 'nearly hits'} the Moon.`;
  } else {
    $('edu-text').innerHTML = `The Moon’s orbit is tilted <strong>5.14°</strong> to the ecliptic. Most months the Moon is above or below the Sun–Earth line, so shadows miss. Eclipses happen only near the <em>nodes</em>.`;
  }

  drawSchematic(info);
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
let lastT = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;

  if (state.playing && state.timeScale > 0) {
    state.jd += state.timeScale * dt;
  }

  const info = analyzeEclipses(state.jd);

  // Positions
  const earthS = toScene(info.earth);
  const moonS = toScene(info.moon);
  const bs = bodyScale();

  earthMesh.position.copy(earthS);
  moonMesh.position.copy(moonS);
  earthMesh.scale.setScalar(bs);
  moonMesh.scale.setScalar(bs);
  sunMesh.scale.setScalar(bs);
  sunGlow.scale.set(VIS_SUN * 6 * bs, VIS_SUN * 6 * bs, 1);

  // Earth rotation visual
  earthMesh.rotation.y = earthRotationAngle(state.jd);

  // Light from Sun toward Earth
  sunLight.position.set(0, 0, 0);
  sunLight.target.position.copy(earthS);
  sunLight.target.updateMatrixWorld();

  updateMoonOrbitVisual(info);
  updateShadows(info);
  updateCamera(info);

  // Visibility flags
  moonPlane.visible = state.showMoonPlane;
  ascNode.visible = descNode.visible = state.showNodes;
  earthOrbitLine.visible = moonOrbitLine.visible = state.showOrbits;
  eclipticPlane.visible = grid.visible = state.showEcliptic;

  controls.update();
  renderer.render(scene, camera);

  // UI at ~10 Hz
  if (!frame._uiAcc) frame._uiAcc = 0;
  frame._uiAcc += dt;
  if (frame._uiAcc > 0.1) {
    frame._uiAcc = 0;
    updateUI(info);
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Initial visibility
toggles['tog-orbits'](true);
toggles['tog-ecliptic'](true);
toggles['tog-moonplane'](true);
toggles['tog-nodes'](true);

requestAnimationFrame(frame);
