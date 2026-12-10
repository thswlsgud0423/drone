// The flying field in 3D: HDR sky and sunlight, photo-textured ground and buildings
// (Poly Haven CC0 textures in /static/assets, fetched by sim/get_assets.py), procedural
// trees, grass that bends in the wind and in the drone's downwash, a windsock and dust.
// Everything solid here is also a collision shape in Gazebo (sim/world.json).
//
// Frames: three.js x = east, y = up, z = south.  world.json is Gazebo ENU: three = (x, z, -y).
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const A = "/static/assets/";
const texLoader = new THREE.TextureLoader();
export const enu = (p) => new THREE.Vector3(p[0], p[2], -p[1]);

// ------------------------------------------------------------------ small helpers
function rng(seed) {   // deterministic random, so every visit draws the same field
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function loadTex(url, srgb) {
  return new Promise((res) => texLoader.load(url, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    res(t);
  }, undefined, () => res(null)));
}

// PBR material from assets/tex/<key>_diff|nor|arm|rough.jpg. Until (or unless) the photos load,
// the plain `color` is used, so the page always works.
const texCache = {};
function texSet(key) {
  texCache[key] ??= Promise.all([
    loadTex(`${A}tex/${key}_diff.jpg`, true), loadTex(`${A}tex/${key}_nor.jpg`),
    loadTex(`${A}tex/${key}_arm.jpg`), loadTex(`${A}tex/${key}_rough.jpg`)]);
  return texCache[key];
}
export function pbr(key, { color = 0x888888, tint = 0xffffff, repeat = [1, 1], rough = 1, metal = 0, normalScale = 1, side } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: side ?? THREE.FrontSide });
  texSet(key).then(([d, n, arm, r]) => {
    if (!d) return;
    const rep = (t) => { if (!t) return null; t = t.clone(); t.repeat.set(repeat[0], repeat[1]); t.needsUpdate = true; return t; };
    m.map = rep(d);
    m.color.set(tint);
    if (n) { m.normalMap = rep(n); m.normalScale.set(normalScale, normalScale); }
    if (arm) { const t = rep(arm); m.roughnessMap = t; m.aoMap = t; m.metalnessMap = t; m.metalness = metal > 0 ? 1 : 0; }
    else if (r) m.roughnessMap = rep(r);
    m.needsUpdate = true;
  });
  return m;
}

// Box with UVs in metres / tile, so textures keep their real size on every face.
function boxGeo(sx, sy, sz, tile = 1) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.attributes.uv;
  const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];   // +x -x +y -y +z -z
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
  }
  return g;
}
const shadowed = (m, cast = true) => { m.castShadow = cast; m.receiveShadow = true; return m; };

// Smooth tileable value noise in a canvas: r and g are two independent fields.
function noiseTexture(size = 256, seed = 1) {
  const R = rng(seed), c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d"), img = g.createImageData(size, size);
  const fields = [0, 1].map(() => {
    const out = new Float32Array(size * size);
    for (const [freq, amp] of [[4, 0.5], [8, 0.28], [16, 0.14], [32, 0.08]]) {
      const grid = Array.from({ length: freq * freq }, R);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const fx = x / size * freq, fy = y / size * freq, ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const v = (a, b) => grid[((b % freq) * freq) + (a % freq)];
        const top = v(ix, iy) * (1 - sx) + v(ix + 1, iy) * sx, bot = v(ix, iy + 1) * (1 - sx) + v(ix + 1, iy + 1) * sx;
        out[y * size + x] += (top * (1 - sy) + bot * sy) * amp;
      }
    }
    return out;
  });
  for (let i = 0; i < size * size; i++) {
    img.data[i * 4] = fields[0][i] * 255; img.data[i * 4 + 1] = fields[1][i] * 255; img.data[i * 4 + 2] = 128; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------------ sky, sun, fog
export async function buildSky(scene, sun, log) {
  const fallback = () => {
    scene.background = canvasTex(2, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, "#5f95d6"); gr.addColorStop(0.55, "#a9c8ea"); gr.addColorStop(1, "#dfe8ef");
      g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
    });
    scene.add(new THREE.HemisphereLight(0xdbe9ff, 0x4a5a3a, 1.0));
    scene.fog = new THREE.FogExp2(0xcfdbe6, 0.0022);
  };
  let hdr;
  try {
    const { RGBELoader } = await import("three/addons/loaders/RGBELoader.js");
    hdr = await new RGBELoader().loadAsync(A + "sky.hdr");
  } catch (e) {
    log && log("하늘 사진(sky.hdr)을 못 불러와서 단순 하늘을 씁니다");
    fallback();
    return;
  }
  hdr.mapping = THREE.EquirectangularReflectionMapping;

  // Put the sun light exactly where the sun is in the photo, and match the haze to its horizon.
  const { data, width: W, height: H } = hdr.image;
  const half = data instanceof Uint16Array;
  const px = (i) => (half ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]);
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < H / 2; y += 2) for (let x = 0; x < W; x += 2) {
    const i = (y * W + x) * 4, l = px(i) * 0.2126 + px(i + 1) * 0.7152 + px(i + 2) * 0.0722;
    if (l > best) { best = l; bx = x; by = y; }
  }
  const lon = ((bx + 0.5) / W - 0.5) * 2 * Math.PI, lat = (1 - (by + 0.5) / H - 0.5) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
  if (best > 20 && dir.y > 0.05) sun.userData.dir.copy(dir).normalize();

  // The photo's sun disc is far brighter than half floats hold (65504). Used as lighting it would
  // flood every surface white; the DirectionalLight already is the sun, so clip the disc here.
  const CAP = 12, capH = THREE.DataUtils.toHalfFloat(CAP);
  const top = half ? capH : CAP;   // positive half floats sort the same as their raw 16-bit codes
  for (let i = 0; i < data.length; i++) if ((i & 3) !== 3 && data[i] > top) data[i] = top;
  hdr.needsUpdate = true;
  scene.background = hdr;
  scene.environment = hdr;
  scene.environmentIntensity = 0.85;
  const hz = [0, 0, 0];
  const row = Math.floor(H * 0.47);
  for (let x = 0; x < W; x += 4) { const i = (row * W + x) * 4; hz[0] += px(i); hz[1] += px(i + 1); hz[2] += px(i + 2); }
  const n = W / 4, col = new THREE.Color(hz[0] / n, hz[1] / n, hz[2] / n);
  const m = Math.max(col.r, col.g, col.b);
  col.multiplyScalar(0.92 / Math.max(m, 1e-3));
  scene.fog = new THREE.FogExp2(col, 0.0021);
}

// ------------------------------------------------------------------ ground, taxiway, pad
function antiTile(mat, macro, macroScale) {
  mat.customProgramCacheKey = () => "antitile";
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.macroMap = { value: macro };
    sh.uniforms.macroScale = { value: macroScale };
    sh.fragmentShader = "uniform sampler2D macroMap;\nuniform float macroScale;\n" + sh.fragmentShader.replace("#include <map_fragment>", `
#ifdef USE_MAP
  vec4 c1 = texture2D( map, vMapUv );
  vec4 c2 = texture2D( map, vMapUv * 0.193 + vec2( 0.37, 0.71 ) );
  vec4 mm = texture2D( macroMap, vMapUv * macroScale );
  vec4 sampledDiffuseColor = mix( c1, c2, smoothstep( 0.4, 0.6, mm.r ) );
  sampledDiffuseColor.rgb *= mix( 0.72, 1.18, mm.g );
  diffuseColor *= sampledDiffuseColor;
#endif`);
  };
}

function buildGround(scene) {
  const SIZE = 3000, TILE = 7;
  const macro = noiseTexture(256, 7);
  const mat = pbr("lawn", { color: 0x5d7a3e, tint: 0xd8e6c8, repeat: [SIZE / TILE, SIZE / TILE], normalScale: 0.8 });
  antiTile(mat, macro, TILE / 90);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), mat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // taxiway: asphalt strip north of the pad, with painted edge and centre lines
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(8, 70),
    pbr("asphalt", { color: 0x55575a, repeat: [8 / 4, 70 / 4], normalScale: 0.6 }));
  strip.material.polygonOffset = true; strip.material.polygonOffsetFactor = -2;
  strip.rotation.x = -Math.PI / 2;
  strip.position.set(0, 0.012, -20);
  strip.receiveShadow = true;
  scene.add(strip);
  const paint = new THREE.MeshStandardMaterial({ color: 0xe9e4d2, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4 });
  for (const x of [-3.7, 3.7]) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 70), paint);
    l.rotation.x = -Math.PI / 2; l.position.set(x, 0.014, -20); l.receiveShadow = true; scene.add(l);
  }
  for (let z = -52; z < 12; z += 4) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 2), paint);
    d.rotation.x = -Math.PI / 2; d.position.set(0, 0.014, z); d.receiveShadow = true; scene.add(d);
  }
}

function buildPad(g, s) {
  const slab = shadowed(new THREE.Mesh(boxGeo(s[0] + 0.6, 0.06, s[1] + 0.6, 2),
    pbr("concrete", { color: 0x8d8d88, normalScale: 0.7 })), false);
  slab.position.y = 0.0;
  g.add(slab);
  const marks = canvasTex(1024, 1024, (c, w) => {
    c.clearRect(0, 0, w, w);
    c.strokeStyle = "rgba(236,190,40,0.92)"; c.lineWidth = 34;
    c.beginPath(); c.arc(w / 2, w / 2, w * 0.36, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "rgba(240,240,236,0.93)";
    c.fillRect(w * 0.34, w * 0.3, w * 0.07, w * 0.4); c.fillRect(w * 0.59, w * 0.3, w * 0.07, w * 0.4); c.fillRect(w * 0.34, w * 0.465, w * 0.32, w * 0.07);
    c.strokeStyle = "rgba(240,240,236,0.85)"; c.lineWidth = 16; c.strokeRect(14, 14, w - 28, w - 28);
    // wear: random scuffs so the paint is not perfect
    const R = rng(3);
    for (let i = 0; i < 900; i++) { c.clearRect(R() * w, R() * w, 2 + R() * 7, 1 + R() * 3); }
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(s[0], s[1]),
    new THREE.MeshStandardMaterial({ map: marks, transparent: true, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -4 }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.031; m.receiveShadow = true;
  g.add(m);
}

// ------------------------------------------------------------------ buildings and field objects
function buildBox(g, o, toPad) {
  const [sx, sy, sz] = [o.size[0], o.size[2], o.size[1]];   // three: width (x), height (y), depth (z)
  const name = (o.name || "").toLowerCase();
  if (name.includes("hangar")) {
    const walls = shadowed(new THREE.Mesh(boxGeo(sx, sy, sz, 2.2), pbr("metal", { color: 0xb5b1a6, tint: 0xe8e4da, rough: 0.7, metal: 1 })));
    walls.position.y = sy / 2; g.add(walls);
    const trim = new THREE.MeshStandardMaterial({ color: 0x3c4148, roughness: 0.5, metalness: 0.6 });
    const cap = shadowed(new THREE.Mesh(new THREE.BoxGeometry(sx + 0.3, 0.35, sz + 0.3), trim)); cap.position.y = sy - 0.1; g.add(cap);
    // big sliding door on the side facing the pad
    const dw = Math.min(sx, sz) * 0.75, dh = sy * 0.7;
    const door = shadowed(new THREE.Mesh(boxGeo(dw, dh, 0.12, 2.2), pbr("metal", { color: 0x6f7a86, tint: 0x9fb0c2, rough: 0.6, metal: 1 })));
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.25), new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff1cc, emissiveIntensity: 1.5 }));
    const face = Math.abs(toPad.x) > Math.abs(toPad.z) ? (toPad.x > 0 ? "+x" : "-x") : (toPad.z > 0 ? "+z" : "-z");
    const out = { "+x": [sx / 2 + 0.07, 0, Math.PI / 2], "-x": [-sx / 2 - 0.07, 0, Math.PI / 2], "+z": [0, sz / 2 + 0.07, 0], "-z": [0, -sz / 2 - 0.07, 0] }[face];
    door.position.set(out[0], dh / 2, out[1]); door.rotation.y = out[2]; g.add(door);
    lamp.position.set(out[0] * 1.02, dh + 0.5, out[1] * 1.02); lamp.rotation.y = out[2]; g.add(lamp);
  } else if (name.includes("tower")) {
    const body = shadowed(new THREE.Mesh(boxGeo(sx, sy, sz, 1.6), pbr("blocks", { color: 0xa3a7ab, tint: 0xf0f0f0, normalScale: 1 })));
    body.position.y = sy / 2; g.add(body);
    const glass = new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.2 });
    for (let y = 2.2; y < sy - 1; y += 3) {
      for (const [w, d] of [[sx * 0.8, sz + 0.04], [sx + 0.04, sz * 0.8]]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(w, 1.1, d), glass);
        band.position.y = y; g.add(band);
      }
    }
    const roof = shadowed(new THREE.Mesh(new THREE.BoxGeometry(sx + 0.2, 0.3, sz + 0.2), new THREE.MeshStandardMaterial({ color: 0x5b5f63, roughness: 0.8 })));
    roof.position.y = sy + 0.05; g.add(roof);
    const ant = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 3, 8), new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.3 })));
    ant.position.set(sx * 0.3, sy + 1.6, -sz * 0.3); g.add(ant);
    const red = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2010, emissiveIntensity: 3 }));
    red.position.set(sx * 0.3, sy + 3.15, -sz * 0.3); red.userData.blink = 1.0; g.add(red);
  } else if (name.includes("shed")) {
    const walls = shadowed(new THREE.Mesh(boxGeo(sx, sy, sz, 2), pbr("planks", { color: 0x7a5236, tint: 0xd9c2a8 })));
    walls.position.y = sy / 2; g.add(walls);
    const roof = shadowed(new THREE.Mesh(boxGeo(sx + 0.4, 0.15, sz + 0.4, 2), pbr("metal", { color: 0x5c6066, tint: 0x8a8f96, metal: 1, rough: 0.6 })));
    roof.position.y = sy + 0.02; g.add(roof);
  } else {   // crate stack: 2 x 2 x 2 wooden crates
    const n = 2, cx = sx / n, cy = sy / n, cz = sz / n;
    const wood = pbr("planks", { color: 0x9a7650, tint: 0xf0dcc0 });
    const frame = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.9 });
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
      const c = shadowed(new THREE.Mesh(boxGeo(cx - 0.02, cy - 0.02, cz - 0.02, 1.2), wood));
      c.position.set(-sx / 2 + cx * (i + 0.5), cy * (j + 0.5), -sz / 2 + cz * (k + 0.5));
      g.add(c);
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(cx, cy, cz)), new THREE.LineBasicMaterial({ color: 0x3a281a }));
      edge.position.copy(c.position); g.add(edge);
    }
    void frame;
  }
}

function buildMast(g, o) {
  const [r, h] = o.size;
  const steel = pbr("steel", { color: 0xc4c8cc, tint: 0xffffff, metal: 1, rough: 0.5, repeat: [3, 6] });
  const paint = new THREE.MeshStandardMaterial({ color: 0xc8301f, roughness: 0.6 });
  const bands = 6, bh = h / bands;
  for (let i = 0; i < bands; i++) {   // aviation obstruction marking: alternating red / white
    const seg = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r * (1 - 0.06 * (i + 1) / bands), r * (1 - 0.06 * i / bands), bh, 28), i % 2 ? steel : paint));
    seg.position.y = bh * (i + 0.5); g.add(seg);
  }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10), new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2010, emissiveIntensity: 3 }));
  lamp.position.y = h + 0.25; lamp.userData.blink = 1.5; g.add(lamp);
}

function buildGate(g, o) {
  const [w, d, h] = o.size, p = 0.15;
  const stripes = canvasTex(256, 256, (c, s) => {
    c.fillStyle = "#ff5a1f"; c.fillRect(0, 0, s, s);
    c.fillStyle = "#141414";
    for (let i = -s; i < s * 2; i += 64) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 32, 0); c.lineTo(i + 32 - s, s); c.lineTo(i - s, s); c.fill(); }
  });
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping;
  const pad = new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.75 });
  const post = (x) => { const m = shadowed(new THREE.Mesh(boxGeo(p * 2, h, d, 0.6), pad)); m.position.set(x, h / 2, 0); g.add(m); };
  post(-w / 2); post(w / 2);
  const top = shadowed(new THREE.Mesh(boxGeo(w + p * 2, p * 2, d, 0.6), pad)); top.position.set(0, h, 0); g.add(top);
  const foot = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 });
  for (const x of [-w / 2, w / 2]) {
    const f = shadowed(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.9), foot)); f.position.set(x, 0.03, 0); g.add(f);
  }
}

// ------------------------------------------------------------------ trees
const needleTex = () => canvasTex(256, 128, (c, w, h) => {
  const R = rng(11);
  c.clearRect(0, 0, w, h);
  c.lineCap = "round";
  c.strokeStyle = "#3b2a1c"; c.lineWidth = 3;
  c.beginPath(); c.moveTo(2, h / 2); c.lineTo(w - 6, h / 2); c.stroke();
  for (let i = 0; i < 1400; i++) {
    const t = R(), x = 4 + t * (w - 12), spread = (1 - t * 0.55) * h * 0.46;
    const side = R() < 0.5 ? -1 : 1, len = 8 + R() * 18 * (1 - t * 0.4);
    const y0 = h / 2 + (R() - 0.5) * 6, ang = side * (0.6 + R() * 0.7);
    const g = 52 + R() * 50, r = 22 + R() * 22, b = 18 + R() * 18;
    c.strokeStyle = `rgb(${r | 0},${g | 0},${b | 0})`; c.lineWidth = 1.2 + R() * 1.3;
    c.beginPath(); c.moveTo(x, y0);
    c.lineTo(x + Math.cos(ang) * len * 0.5 + len * 0.4, y0 + Math.sin(ang) * Math.min(len, spread)); c.stroke();
  }
});
const leafTex = () => canvasTex(256, 256, (c, w, h) => {
  const R = rng(23);
  c.clearRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const x = w / 2 + (R() - 0.5) * w * 0.85, y = h / 2 + (R() - 0.5) * h * 0.85;
    if (Math.hypot(x - w / 2, y - h / 2) > w * 0.44) continue;
    const g = 70 + R() * 60, r = 40 + R() * 40, b = 20 + R() * 25;
    c.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    c.save(); c.translate(x, y); c.rotate(R() * Math.PI * 2);
    c.beginPath(); c.ellipse(0, 0, 9 + R() * 6, 4 + R() * 3, 0, 0, Math.PI * 2); c.fill(); c.restore();
  }
});

// Bend foliage in the wind (vertex shader); uniforms shared by every tree.
export const swayUniforms = { uTime: { value: 0 }, uSway: { value: 0.015 } };
function addSway(mat, base = 0.3) {
  mat.customProgramCacheKey = () => "sway" + base;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, swayUniforms);
    sh.vertexShader = "uniform float uTime;\nuniform float uSway;\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 tPos = instanceMatrix[3].xyz;
#else
  vec3 tPos = modelMatrix[3].xyz;
#endif
  float ph = tPos.x * 0.21 + tPos.z * 0.17;
  float sw = uSway * pow(max(position.y - ${base.toFixed(2)}, 0.0), 1.5);
  transformed.x += sw * (sin(uTime * 1.1 + ph) + 0.45 * sin(uTime * 2.9 + ph * 1.7));
  transformed.z += sw * 0.6 * sin(uTime * 1.6 + ph * 0.7);`);
  };
  return mat;
}

function foliageMat(map, color) {
  const m = addSway(new THREE.MeshStandardMaterial({ map, color, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }));
  m.userData.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.45 });
  return m;
}

// fake round normals make flat foliage cards shade like a full crown
function roundNormals(geo, cx, cy, cz, upBias) {
  const p = geo.attributes.position, n = geo.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - cx, (p.getY(i) - cy) * 0.6 + upBias, p.getZ(i) - cz).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

// Unit trees (height 1); scaled per placement. Returns geometries for trunk, inner crown and cards.
function conifer(seed) {
  const R = rng(seed), y0 = 0.28, Rb = 0.25;
  const cards = [];
  const layers = 26;
  for (let l = 0; l < layers; l++) {
    const t = l / layers, y = y0 + t * (0.97 - y0) + (R() - 0.5) * 0.01;
    const rl = Rb * Math.pow(1 - t, 0.95) + 0.012;
    const k = 6 + Math.floor(R() * 3);
    for (let j = 0; j < k; j++) {
      const len = rl * (0.95 + R() * 0.2), wid = Math.max(0.025, rl * 0.6);
      const c = new THREE.PlaneGeometry(len, wid);
      c.translate(len / 2, 0, 0);
      c.rotateX(-Math.PI / 2 + (R() - 0.5) * 1.1);
      c.rotateZ(-(0.12 + R() * 0.35));
      c.rotateY((j / k) * Math.PI * 2 + R() * 0.8);
      c.translate(0, y, 0);
      cards.push(roundNormals(c, 0, y, 0, 0.35));
    }
  }
  const trunk = new THREE.CylinderGeometry(0.008, 0.02, 1, 7); trunk.translate(0, 0.5, 0);
  const inner = new THREE.ConeGeometry(Rb * 0.62, 0.97 - y0, 9); inner.translate(0, y0 + (0.97 - y0) / 2, 0);
  return { trunk, inner, cards: mergeGeometries(cards), Rb };
}
function broadleaf(seed) {
  const R = rng(seed), cy = 0.63, rx = 0.34, ry = 0.3;
  const cards = [], wood = [];
  const trunk = new THREE.CylinderGeometry(0.018, 0.03, 0.62, 7); trunk.translate(0, 0.31, 0); wood.push(trunk);
  for (let i = 0; i < 5; i++) {
    const b = new THREE.CylinderGeometry(0.006, 0.012, 0.3, 5); b.translate(0, 0.15, 0);
    b.rotateZ(0.6 + R() * 0.4); b.rotateY(R() * Math.PI * 2); b.translate(0, 0.45 + R() * 0.15, 0); wood.push(b);
  }
  for (let i = 0; i < 170; i++) {
    const u = R() * Math.PI * 2, v = Math.acos(2 * R() - 1), rr = 0.65 + 0.35 * Math.cbrt(R());
    const x = Math.sin(v) * Math.cos(u) * rx * rr, y = cy + Math.cos(v) * ry * rr, z = Math.sin(v) * Math.sin(u) * rx * rr;
    const s = 0.13 + R() * 0.08, c = new THREE.PlaneGeometry(s, s);
    c.rotateX(R() * Math.PI); c.rotateY(R() * Math.PI); c.translate(x, y, z);
    cards.push(roundNormals(c, 0, cy, 0, 0.2));
  }
  const inner = new THREE.SphereGeometry(1, 10, 8); inner.scale(rx * 0.75, ry * 0.75, rx * 0.75); inner.translate(0, cy, 0);
  return { trunk: mergeGeometries(wood), inner, cards: mergeGeometries(cards), Rb: rx };
}

function treeMaterials() {
  const bark = pbr("bark", { color: 0x5a4330, tint: 0xd0c0b0, repeat: [1, 4] });
  return {
    bark,
    needles: foliageMat(needleTex(), 0xc4d6b0),
    leaves: foliageMat(leafTex(), 0xd8e4c0),
    innerDark: addSway(new THREE.MeshStandardMaterial({ color: 0x1d2f1a, roughness: 1 })),
    innerLeaf: addSway(new THREE.MeshStandardMaterial({ color: 0x2c4422, roughness: 1 })),
  };
}

function placeTree(scene, kind, mats, x, z, r, h, rotY, cast) {
  const g = new THREE.Group();
  const s = r / kind.Rb;
  g.position.set(x, 0, z); g.scale.set(s, h, s); g.rotation.y = rotY;
  const isCon = kind === TREES.conA || kind === TREES.conB;
  const parts = [[kind.trunk, mats.bark], [kind.inner, isCon ? mats.innerDark : mats.innerLeaf], [kind.cards, isCon ? mats.needles : mats.leaves]];
  for (const [geo, m] of parts) {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = cast; mesh.receiveShadow = true;
    if (m.userData.depth) mesh.customDepthMaterial = m.userData.depth;
    g.add(mesh);
  }
  scene.add(g);
}

let TREES;
function forest(scene, mats, avoid) {
  // a belt of woodland around the field, drawn with instancing (one draw per part per tree type)
  const R = rng(99), spots = { conA: [], conB: [], leaf: [] };
  const noise = (x, z) => Math.sin(x * 0.031 + 1.3) * Math.cos(z * 0.027 - 0.7) + 0.6 * Math.sin((x + z) * 0.013 + 2.1);
  for (let i = 0; i < 2600 && spots.conA.length + spots.conB.length + spots.leaf.length < 520; i++) {
    const a = R() * Math.PI * 2, d = 70 + Math.pow(R(), 0.7) * 230;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (noise(x, z) < 0.15 || avoid(x, z)) continue;
    const k = R(), key = k < 0.35 ? "conA" : k < 0.6 ? "conB" : "leaf";
    spots[key].push([x, z, 7 + R() * 13, R() * Math.PI * 2]);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const [key, list] of Object.entries(spots)) {
    const kind = TREES[key], isCon = key !== "leaf";
    const parts = [[kind.trunk, mats.bark], [kind.inner, isCon ? mats.innerDark : mats.innerLeaf], [kind.cards, isCon ? mats.needles : mats.leaves]];
    for (const [geo, m] of parts) {
      const im = new THREE.InstancedMesh(geo, m, list.length);
      list.forEach(([x, z, h, ry], i) => {
        const r = isCon ? h * (0.2 + (i % 5) * 0.015) : h * 0.42;
        const s = r / kind.Rb;
        q.setFromAxisAngle(up, ry);
        m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(s, h, s));
        im.setMatrixAt(i, m4);
      });
      im.receiveShadow = true;
      scene.add(im);
    }
  }
}

// ------------------------------------------------------------------ grass blades (instanced, GPU-animated)
function buildGrass(scene, free, count) {
  const blade = [], idx = [];
  const R = rng(5);
  for (let b = 0; b < 3; b++) {
    const a = b * 2.09 + R() * 0.6, ox = (R() - 0.5) * 0.06, oz = (R() - 0.5) * 0.06, lean = (R() - 0.5) * 0.25;
    const ca = Math.cos(a), sa = Math.sin(a), base = blade.length / 3;
    const pts = [[-0.011, 0], [0.011, 0], [-0.007, 0.45], [0.007, 0.45], [0, 1]];
    for (const [w, y] of pts) blade.push(ox + ca * w + lean * y * sa, y, oz - sa * w + lean * y * ca);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(blade, 3));
  geo.setIndex(idx);

  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) }, uWindAmp: { value: 0.2 },
    uDrone: { value: new THREE.Vector3(0, 10, 0) }, uWash: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uSun: { value: new THREE.Color(1, 0.95, 0.85) },
    uAmb: { value: new THREE.Color(0.35, 0.42, 0.5) },
  }]);
  const mat = new THREE.ShaderMaterial({
    uniforms, fog: true, side: THREE.DoubleSide,
    vertexShader: `
      uniform float uTime; uniform vec2 uWind; uniform float uWindAmp; uniform vec3 uDrone; uniform float uWash;
      varying vec3 vCol; varying float vH; varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        mat4 M = modelMatrix * instanceMatrix;
        vec3 base = (M * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float bh = length(vec3(instanceMatrix[1]));
        vec4 wp = M * vec4(position, 1.0);
        float h = position.y;
        float ph = dot(base.xz, vec2(0.37, 0.61));
        float gust = 0.55 + 0.45 * sin(uTime * 1.3 + ph * 0.21) * sin(uTime * 0.37 + ph * 0.05) + 0.12 * sin(uTime * 6.0 + ph * 3.0);
        vec2 bend = uWind * uWindAmp * gust;
        vec2 d = base.xz - uDrone.xz; float dist = length(d) + 0.001;
        float hAbove = max(uDrone.y, 0.0);
        float r0 = 0.7 + hAbove * 0.45;
        float wash = uWash * exp(-dist * dist / (2.0 * r0 * r0)) * exp(-hAbove / 3.5);
        bend += d / dist * wash * (1.6 + 0.5 * sin(uTime * 23.0 + ph * 7.0));
        float k = h * h;
        float bl = min(length(bend), 1.3);
        bend = bl > 0.0 ? normalize(bend) * bl : bend;
        wp.xz += bend * k * bh;
        wp.y -= bl * bl * k * 0.35 * bh;
        vCol = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #endif
        vH = h; vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 uSunDir; uniform vec3 uSun; uniform vec3 uAmb;
      varying vec3 vCol; varying float vH; varying vec3 vWorld;
      #include <fog_pars_fragment>
      void main() {
        float ao = mix(0.32, 1.0, vH);
        vec3 V = normalize(cameraPosition - vWorld);
        float back = pow(max(dot(-V, uSunDir), 0.0), 3.0) * 0.35 * vH;   // light through the blades
        vec3 col = vCol * ao * (uAmb + uSun * (0.55 * max(uSunDir.y, 0.15) + back));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const im = new THREE.InstancedMesh(geo, mat, count);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const RAD = 34;
  let n = 0;
  for (let tries = 0; tries < count * 3 && n < count; tries++) {
    const a = R() * Math.PI * 2, d = RAD * Math.sqrt(R());
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!free(x, z)) continue;
    const edge = THREE.MathUtils.smoothstep(RAD - d, 0, 7);
    const hgt = (0.09 + R() * 0.12) * (0.35 + 0.65 * edge);
    q.setFromAxisAngle(up, R() * Math.PI * 2);
    m4.compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(1 + R() * 0.6, hgt, 1 + R() * 0.6));
    im.setMatrixAt(n, m4);
    col.setRGB(0.16 + R() * 0.08, 0.26 + R() * 0.1, 0.07 + R() * 0.04);   // linear colours of living grass
    if (R() < 0.08) col.setRGB(0.32, 0.3, 0.12);                           // some dry blades
    im.setColorAt(n, col);
    n++;
  }
  im.count = n;
  im.frustumCulled = false;
  scene.add(im);
  return uniforms;
}

// ------------------------------------------------------------------ windsock
function buildWindsock(g, o) {
  const [r, h] = o.size;
  const pole = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.4, h, 10), new THREE.MeshStandardMaterial({ color: 0xd8dade, metalness: 0.7, roughness: 0.35 })));
  pole.position.y = h / 2; g.add(pole);
  const tex = canvasTex(256, 64, (c, w, hh) => {
    for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? "#f2f2f2" : "#ff5a1a"; c.fillRect(i * w / 5, 0, w / 5, hh); }
  });
  const sockGeo = new THREE.CylinderGeometry(0.28, 0.12, 1.6, 20, 8, true);
  sockGeo.rotateZ(-Math.PI / 2); sockGeo.translate(0.8, 0, 0);   // along +x from the ring
  // UVs: stripes run around the sock, so turn u/v
  const uv = sockGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, 1 - uv.getY(i), uv.getX(i));
  const sock = new THREE.Mesh(sockGeo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
  sock.castShadow = true;
  const pivot = new THREE.Group(); pivot.position.y = h - 0.05; pivot.add(sock); g.add(pivot);
  return { pivot, sock, base: sockGeo.attributes.position.array.slice() };
}

// ------------------------------------------------------------------ dust kicked up by the props
function buildDust(scene) {
  const N = 500;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N), alpha = new Float32Array(N), size = new Float32Array(N);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
  geo.setAttribute("size", new THREE.BufferAttribute(size, 1));
  const sprite = canvasTex(64, 64, (c, w) => {
    const gr = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gr; c.fillRect(0, 0, w, w);
  }, false);
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: sprite }, color: { value: new THREE.Color(0.55, 0.5, 0.42) }, scale: { value: 600 } },
    transparent: true, depthWrite: false,
    vertexShader: `attribute float alpha; attribute float size; varying float vA; uniform float scale;
      void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 color; varying float vA;
      void main() { float a = texture2D(map, gl_PointCoord).a * vA; if (a < 0.01) discard; gl_FragColor = vec4(color, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  let next = 0, carry = 0;
  return {
    mat,
    update(dt, dronePos, wash, wind) {
      carry += dt * 260 * wash;
      while (carry > 1) {
        carry -= 1;
        const i = next; next = (next + 1) % N;
        const a = Math.random() * Math.PI * 2, r = 0.25 + Math.random() * 0.6, sp = 2 + Math.random() * 4 * wash;
        pos[i * 3] = dronePos.x + Math.cos(a) * r; pos[i * 3 + 1] = 0.05; pos[i * 3 + 2] = dronePos.z + Math.sin(a) * r;
        vel[i * 3] = Math.cos(a) * sp; vel[i * 3 + 1] = 0.3 + Math.random() * 0.9; vel[i * 3 + 2] = Math.sin(a) * sp;
        life[i] = 1; size[i] = 0.15 + Math.random() * 0.2;
      }
      for (let i = 0; i < N; i++) {
        if (life[i] <= 0) { alpha[i] = 0; continue; }
        life[i] -= dt / 1.6;
        const k = Math.exp(-dt * 1.6);
        vel[i * 3] = vel[i * 3] * k + wind.x * (1 - k); vel[i * 3 + 2] = vel[i * 3 + 2] * k + wind.y * (1 - k);
        vel[i * 3 + 1] = vel[i * 3 + 1] * k - 0.15 * dt;
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] = Math.max(0.02, pos[i * 3 + 1] + vel[i * 3 + 1] * dt); pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        size[i] += dt * 0.9;
        alpha[i] = Math.max(0, life[i]) * 0.22;
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.alpha.needsUpdate = true; geo.attributes.size.needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------ the whole field
export async function buildWorld(scene, sun, { log, quality = 1 } = {}) {
  TREES = { conA: conifer(31), conB: conifer(57), leaf: broadleaf(77) };
  const world = await (await fetch("/world.json")).json();
  let windCfg = world.wind || { speed: 0, from_deg: 0, gust: 0 };
  try { windCfg = await (await fetch("/wind.json")).json(); } catch { /* keep world.json value */ }

  buildGround(scene);
  const mats = treeMaterials();
  const blocked = [];   // footprints where no grass grows (x0, z0, x1, z1) in three coords
  const blinkers = [];
  let sock = null;
  for (const o of world.objects) {
    const g = new THREE.Group();
    const p = enu(o.pos);
    g.position.copy(p);
    g.rotation.y = THREE.MathUtils.degToRad(o.yaw || 0);
    const s = o.size;
    if (o.type === "pad") { buildPad(g, s); blocked.push([p.x - 2, p.z - 2, p.x + 2, p.z + 2]); }
    else if (o.type === "box") {
      buildBox(g, o, new THREE.Vector3(-p.x, 0, -p.z).normalize());
      const yaw = THREE.MathUtils.degToRad(o.yaw || 0), hx = (Math.abs(Math.cos(yaw)) * s[0] + Math.abs(Math.sin(yaw)) * s[1]) / 2 + 0.3, hz = (Math.abs(Math.sin(yaw)) * s[0] + Math.abs(Math.cos(yaw)) * s[1]) / 2 + 0.3;
      blocked.push([p.x - hx, p.z - hz, p.x + hx, p.z + hz]);
    } else if (o.type === "cylinder") { buildMast(g, o); blocked.push([p.x - s[0] - 0.3, p.z - s[0] - 0.3, p.x + s[0] + 0.3, p.z + s[0] + 0.3]); }
    else if (o.type === "gate") buildGate(g, o);
    else if (o.type === "windsock") sock = buildWindsock(g, o);
    else if (o.type === "tree") {
      const kind = TREES[(o.pos[0] + o.pos[1]) % 2 ? "conA" : "conB"];
      placeTree(scene, kind, mats, p.x, p.z, s[0], s[1], (o.pos[0] * 7 + o.pos[1]) % 6, true);
      continue;
    }
    g.traverse((m) => { if (m.userData.blink) blinkers.push(m); });
    scene.add(g);
  }
  // taxiway is not grass
  blocked.push([-4.3, -55, 4.3, 15]);
  const free = (x, z) => !blocked.some(([x0, z0, x1, z1]) => x > x0 && x < x1 && z > z0 && z < z1);

  forest(scene, mats, (x, z) => Math.abs(x) < 8 && z < -40 && z > -120);
  const grass = buildGrass(scene, free, Math.round(22000 * quality));
  const dust = buildDust(scene);

  // bushes (real scanned shrubs) along the field edge
  try {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const gl = new GLTFLoader();
    const shrubs = await Promise.all(["shrub_02", "shrub_04"].map((m) => gl.loadAsync(`${A}models/${m}/${m}.gltf`).catch(() => null)));
    const R = rng(41);
    let placed = 0;
    for (let i = 0; i < 300 && placed < 22; i++) {
      const src = shrubs[i % 2];
      if (!src) continue;
      const a = R() * Math.PI * 2, d = 36 + R() * 24, x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (!free(x, z)) continue;
      const b = src.scene.clone();
      b.position.set(x, 0, z); b.rotation.y = R() * 6.3; b.scale.setScalar(1.2 + R() * 1.5);
      b.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      scene.add(b); placed++;
    }
  } catch { /* no bushes */ }

  // wind as the pilot would see it (same mean, gust size and swing period as Gazebo's)
  const toRad = THREE.MathUtils.degToRad(windCfg.from_deg + 180);
  const windTo = new THREE.Vector2(Math.sin(toRad), -Math.cos(toRad));   // three xz
  const wind = { speed: windCfg.speed, fromDeg: windCfg.from_deg, gust: windCfg.gust, now: new THREE.Vector2(), strength: 0 };

  return {
    wind,
    update(t, dt, drone) {
      const g = 1 + windCfg.gust * (0.6 * Math.sin(t * 2 * Math.PI / 23) + 0.4 * Math.sin(t * 1.7 + Math.sin(t * 0.43) * 2));
      const swing = THREE.MathUtils.degToRad(12 * Math.sin(t * 2 * Math.PI / 47) + 6 * Math.sin(t * 0.9));
      const dir = windTo.clone().rotateAround(new THREE.Vector2(), swing);
      const sp = Math.max(0, windCfg.speed * g);
      wind.now.copy(dir).multiplyScalar(sp);
      wind.strength = sp;
      swayUniforms.uTime.value = t;
      swayUniforms.uSway.value = 0.004 + sp * 0.0035;
      grass.uTime.value = t;
      grass.uWind.value.copy(dir);
      grass.uWindAmp.value = Math.min(0.9, 0.05 + sp * 0.07);
      grass.uDrone.value.copy(drone.pos);
      grass.uWash.value = drone.wash;
      grass.uSunDir.value.copy(sun.userData.dir);
      for (const b of blinkers) b.material.emissiveIntensity = (t % b.userData.blink) < 0.25 ? 4 : 0.05;
      if (sock) {   // limp at calm, straight out at ~8 m/s, fluttering in gusts
        const lift = THREE.MathUtils.clamp(sp / 8, 0, 1);
        const droop = (1 - lift) * 1.35 + 0.04 * Math.sin(t * 9 + Math.sin(t * 3));
        sock.pivot.rotation.set(0, Math.atan2(-dir.y, dir.x) + 0.08 * Math.sin(t * 4.3) * lift, 0);
        sock.sock.rotation.z = -droop;
      }
      const height = Math.max(0, drone.pos.y);
      dust.update(dt, drone.pos, height < 2.5 ? drone.wash * (1 - height / 2.5) : 0, wind.now);
    },
  };
}
