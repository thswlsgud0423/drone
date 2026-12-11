// Flight deck: the PX4 + Gazebo drone drawn photo-realistically on this PC's graphics,
// with keyboard / gamepad sticks sent back to PX4 (MAVLink MANUAL_CONTROL via the server).
//
// Frames: PX4 sends NED (north, east, down). Three.js uses x = east, y = up, z = south:
//   three = (e, -d, -n).  World objects (sim/world.json) are Gazebo ENU: three = (x, z, -y).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buildSky, buildWorld } from "./world3d.js";
import { createDrone, BASE_HEIGHT } from "./drone3d.js";
import { MotorSound } from "./audio.js";

// ---------------------------------------------------------------- settings
const RISE = 6.0, RETURN = 10.0, PRECISION = 0.4, DEADZONE = 0.08, SEND_HZ = 30;
const INTERP_DELAY = 100;                          // ms; draw slightly in the past so motion is smooth
const PILOT_POS = new THREE.Vector3(0, 1.7, 9);    // pilot standing 9 m south of the pad, eye height
const HOVER_RPM = 7200, IDLE_RPM = 2600;           // Gazebo x500 motor model: ~757 rad/s at hover
const MANUAL_MODES = new Set(["STABILIZED", "ACRO", "MANUAL"]);   // throttle stick does not centre

// ---------------------------------------------------------------- renderer + scene
const canvas = document.getElementById("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
let pixelRatio = Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const sun = new THREE.DirectionalLight(0xfff4e2, 3.2);
sun.userData.dir = new THREE.Vector3(-0.45, 0.72, 0.3).normalize();
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 400 });
sun.shadow.bias = -0.00025;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
window.__deck = { THREE, scene, renderer, sun };   // for checking the scene from the browser console

const drone = createDrone(scene, (t) => log(t));
drone.root.position.set(0, BASE_HEIGHT, 0);

let world = null;
buildSky(scene, sun, (t) => log(t)).then(() => buildWorld(scene, sun, { log })).then((w) => { world = w; showWind(); })
  .catch((e) => { console.error(e); log("비행장 불러오기 실패: " + e.message); });

// ---------------------------------------------------------------- pose stream, interpolation, thrust estimate
const buffer = [];   // {t, pos, q}
let armed = false, inAir = false, mode = "-";
const home = new THREE.Vector3();
const accel = new THREE.Vector3();   // NED acceleration, low-passed
let lastVel = null, lastT = 0;

function onPose(m) {
  const pos = new THREE.Vector3(m.e, -m.d + BASE_HEIGHT, -m.n);
  const q = new THREE.Quaternion(m.qy, -m.qz, -m.qx, m.qw).normalize();   // body FRD->NED as three
  buffer.push({ t: performance.now(), pos, q });
  while (buffer.length > 40) buffer.shift();
  armed = m.armed;
  if (m.vn !== undefined) {
    const v = new THREE.Vector3(m.vn, m.ve, m.vd);
    if (lastVel && m.t > lastT) {
      const dt = m.t - lastT;
      const a = v.clone().sub(lastVel).divideScalar(dt);
      accel.lerp(a, 1 - Math.exp(-dt / 0.15));
    }
    lastVel = v; lastT = m.t;
  }
}

function sampleDrone(now) {
  if (buffer.length === 0) return;
  const t = now - INTERP_DELAY;
  let a = buffer[0], b = buffer[buffer.length - 1];
  for (let i = buffer.length - 1; i > 0; i--) {
    if (buffer[i - 1].t <= t) { a = buffer[i - 1]; b = buffer[i]; break; }
  }
  const k = THREE.MathUtils.clamp((t - a.t) / Math.max(1, b.t - a.t), 0, 1);
  drone.root.position.lerpVectors(a.pos, b.pos, k);
  drone.root.quaternion.slerpQuaternions(a.q, b.q, k);
}

// thrust relative to hover, from the measured acceleration (specific force = a - g)
let rpm = 0;
function motorState(dt) {
  const f = Math.hypot(accel.x, accel.y, accel.z - 9.81);
  const load = armed && inAir ? THREE.MathUtils.clamp(f / 9.81, 0.15, 2.2) : armed ? 0.12 : 0;
  const want = !armed ? 0 : inAir ? Math.max(IDLE_RPM, HOVER_RPM * Math.sqrt(load)) : IDLE_RPM;
  rpm += (want - rpm) * (1 - Math.exp(-dt / (want < rpm && !armed ? 0.9 : 0.12)));
  return { load, wash: (rpm / HOVER_RPM) ** 2 };
}

// ---------------------------------------------------------------- cameras
const cam = new THREE.PerspectiveCamera(50, 1, 0.05, 5000);
const fpvCam = new THREE.PerspectiveCamera(52, 16 / 9, 0.03, 5000);
const orbit = new OrbitControls(cam, canvas);
orbit.enabled = false; orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI * 0.495;

const VIEW_NAMES = { pilot: "조종사 시점", chase: "추적 시점", fpv: "드론 카메라", orbit: "자유 시점" };
const VIEW_ORDER = ["pilot", "chase", "fpv", "orbit"];
let view = "pilot", pip = true, gimbal = true;
const chasePos = new THREE.Vector3(0, 3, 8), lookTarget = new THREE.Vector3();
const gimbalQ = new THREE.Quaternion();

function setView(v) {
  view = v;
  orbit.enabled = v === "orbit";
  if (v === "orbit") { orbit.target.copy(drone.root.position); cam.position.copy(drone.root.position).add(new THREE.Vector3(6, 4, 8)); }
  if (v === "chase") chasePos.copy(drone.root.position).add(new THREE.Vector3(0, 2, 6));
  $("viewname").textContent = VIEW_NAMES[v] + (v === "fpv" ? (gimbal ? " · 짐벌" : " · FPV") : "");
  document.querySelectorAll("button[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  document.body.classList.toggle("fpv", v === "fpv");
}

// Two real camera types: a 3-axis gimbal camera (smooth, level, normal lens) and a
// fixed FPV camera (wide lens with barrel distortion, tilted up 20 deg, feels every vibration).
const tmpE = new THREE.Euler(), tmpQ = new THREE.Quaternion();
function updateFpv(dt, load) {
  drone.fpvMount.updateWorldMatrix(true, false);
  drone.fpvMount.getWorldPosition(fpvCam.position);
  tmpE.setFromQuaternion(drone.root.quaternion, "YXZ");
  if (gimbal) {
    tmpQ.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-12), tmpE.y, 0, "YXZ"));
    gimbalQ.slerp(tmpQ, 1 - Math.exp(-dt / 0.12));
    fpvCam.quaternion.copy(gimbalQ);
    fpvCam.fov = 52;
  } else {
    const shake = armed ? 0.0012 + 0.0016 * load : 0;
    fpvCam.quaternion.copy(drone.root.quaternion)
      .multiply(tmpQ.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(20) + (Math.random() - 0.5) * shake,
        (Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake)));
    fpvCam.fov = 86;
  }
  fpvCam.updateProjectionMatrix();
}

function updateMainCam(dt) {
  const p = drone.root.position;
  if (view === "pilot") {
    cam.position.copy(PILOT_POS);
    lookTarget.lerp(p, 1 - Math.exp(-dt * 6));   // a person's head follows with a little lag
    cam.lookAt(lookTarget);
    cam.fov = 50;
  } else if (view === "chase") {
    const yaw = tmpE.setFromQuaternion(drone.root.quaternion, "YXZ").y;
    const want = p.clone().add(new THREE.Vector3(0, 1.1, 3.6).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
    want.y = Math.max(want.y, 0.35);
    chasePos.lerp(want, 1 - Math.exp(-dt * 3.5));
    cam.position.copy(chasePos);
    lookTarget.lerp(p.clone().add(new THREE.Vector3(0, 0.25, 0)), 1 - Math.exp(-dt * 10));
    cam.lookAt(lookTarget);
    cam.fov = 62;
  } else if (view === "orbit") {
    orbit.target.lerp(p, 1 - Math.exp(-dt * 6));
    orbit.update();
    cam.fov = 50;
  }
  cam.updateProjectionMatrix();
}

// lens: distortion, chromatic aberration, vignette and sensor noise, applied to the drone camera image
const lens = new THREE.ShaderMaterial({
  uniforms: { tDiffuse: { value: null }, uK: { value: 0 }, uCA: { value: 0 }, uVig: { value: 0 }, uNoise: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 16 / 9 } },
  depthTest: false, depthWrite: false,
  vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uK, uCA, uVig, uNoise, uTime, uAspect; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec2 distort(vec2 uv, float k) {
      vec2 p = (uv - 0.5) * 2.0; p.x *= uAspect;
      float r2 = dot(p, p), rmax = uAspect * uAspect + 1.0;
      p *= (1.0 + k * r2) / (1.0 + k * rmax); p.x /= uAspect;
      return p * 0.5 + 0.5;
    }
    void main() {
      vec3 c = vec3(texture2D(tDiffuse, distort(vUv, uK * (1.0 + uCA))).r,
                    texture2D(tDiffuse, distort(vUv, uK)).g,
                    texture2D(tDiffuse, distort(vUv, uK * (1.0 - uCA))).b);
      vec2 p = vUv - 0.5; p.x *= uAspect;
      c *= mix(1.0, smoothstep(1.15, 0.3, length(p)), uVig);
      c *= 1.0 + (hash(vUv * 731.0 + fract(uTime) * 91.0) - 0.5) * uNoise;
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const quadScene = new THREE.Scene(), quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lens));
const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });

function renderDroneCam(x, y, w, h, t) {
  const W = Math.round(w * pixelRatio), H = Math.round(h * pixelRatio);
  if (rt.width !== W || rt.height !== H) rt.setSize(W, H);
  fpvCam.aspect = w / h; fpvCam.updateProjectionMatrix();
  renderer.setRenderTarget(rt);
  renderer.render(scene, fpvCam);
  renderer.setRenderTarget(null);
  lens.uniforms.tDiffuse.value = rt.texture;
  lens.uniforms.uK.value = gimbal ? 0.03 : 0.2;
  lens.uniforms.uCA.value = gimbal ? 0.004 : 0.05;
  lens.uniforms.uVig.value = gimbal ? 0.18 : 0.5;
  lens.uniforms.uNoise.value = gimbal ? 0.02 : 0.07;
  lens.uniforms.uTime.value = t;
  lens.uniforms.uAspect.value = w / h;
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.setScissorTest(true);
  renderer.render(quadScene, quadCam);
  renderer.setScissorTest(false);
}

// ---------------------------------------------------------------- sticks: keyboard + gamepad
const keys = new Set();
const stick = { x: 0, y: 0, thr: 0, r: 0 };
let source = "keyboard", latchedThr = 0;   // 0..1, used in Stabilized/Acro (real throttle stays where you leave it)
const CMD_KEYS = { KeyT: "takeoff", KeyP: "position", KeyO: "altitude", KeyU: "stabilized", KeyY: "acro", KeyL: "land", KeyR: "rtl" };
const STICK_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"]);
const sound = new MotorSound();

addEventListener("keydown", (e) => {
  sound.start();
  if (STICK_KEYS.has(e.code)) { e.preventDefault(); keys.add(e.code); setSource("keyboard"); return; }
  if (e.repeat) return;
  if (CMD_KEYS[e.code]) command(CMD_KEYS[e.code]);
  else if (e.code.startsWith("Digit") && VIEW_ORDER[+e.code.slice(5) - 1]) setView(VIEW_ORDER[+e.code.slice(5) - 1]);
  else if (e.code === "KeyV") togglePip();
  else if (e.code === "KeyG") toggleGimbal();
  else if (e.code === "KeyH") toggleHelp();
  else if (e.code === "KeyN") toggleSound();
  else if (e.code === "KeyQ") cycleQuality();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
addEventListener("pointerdown", () => sound.start());

const manualThrottle = () => MANUAL_MODES.has(mode);
function approach(cur, target, dt) {
  const rate = target === 0 || Math.sign(target) !== Math.sign(cur) ? RETURN : RISE;
  const step = rate * dt;
  return Math.abs(target - cur) <= step ? target : cur + Math.sign(target - cur) * step;
}
function keyboardSticks(dt) {
  const k = (c) => (keys.has(c) ? 1 : 0);
  const s = keys.has("ShiftLeft") || keys.has("ShiftRight") ? PRECISION : 1;
  const want = { r: (k("KeyD") - k("KeyA")) * s, x: (k("ArrowUp") - k("ArrowDown")) * s, y: (k("ArrowRight") - k("ArrowLeft")) * s };
  for (const a of Object.keys(want)) stick[a] = approach(stick[a], want[a], dt);
  if (manualThrottle()) {
    latchedThr = THREE.MathUtils.clamp(latchedThr + (k("KeyW") * 0.45 - k("KeyS") * 0.6) * s * dt, 0, 1);
    stick.thr = latchedThr * 2 - 1;
  } else {
    stick.thr = approach(stick.thr, (k("KeyW") - k("KeyS")) * s, dt);
  }
}

const PAD_CMDS = { 9: "takeoff", 8: "land", 3: "position", 1: "rtl", 2: "altitude", 0: "stabilized" };   // Start Back Y B X A
const padPrev = {};
const dz = (v) => (Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE));
function gamepadSticks() {
  const p = Array.from(navigator.getGamepads ? navigator.getGamepads() : []).find((g) => g && g.connected);
  if (!p) return false;
  const ax = p.axes.map(dz), pressed = p.buttons.map((b) => b.pressed);
  if (ax.some((v) => v !== 0) || pressed.some(Boolean)) setSource("gamepad");
  const edge = (i) => pressed[i] && !padPrev[i];
  for (const [i, name] of Object.entries(PAD_CMDS)) if (edge(i)) command(name);
  if (edge(4) || edge(5)) setView(VIEW_ORDER[(VIEW_ORDER.indexOf(view) + (edge(5) ? 1 : 3)) % 4]);   // LB / RB
  pressed.forEach((v, i) => { padPrev[i] = v; });
  if (source !== "gamepad") return false;
  stick.r = ax[0] || 0; stick.thr = -(ax[1] || 0); stick.y = ax[2] || 0; stick.x = -(ax[3] || 0);
  return true;
}

// ---------------------------------------------------------------- server link
let ws = null;
function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => setConn(true, "서버 연결됨");
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "pose") onPose(m);
    else if (m.type === "telem") showTelem(m);
    else if (m.type === "log") log(m.text);
  };
  ws.onclose = () => { setConn(false, "서버 끊김 (다시 연결 중)"); setTimeout(connect, 1500); };
}
const send = (o) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); };
function command(name) { send({ type: "cmd", name }); log(`> ${name}`); }

// ---------------------------------------------------------------- HUD + FPV on-screen display
const $ = (id) => document.getElementById(id);
function setSource(s) { if (s !== source) { source = s; $("input").textContent = s === "gamepad" ? "입력: 게임패드" : "입력: 키보드"; } }
function setConn(ok, text) { $("conn").textContent = text; $("conn").className = "pill " + (ok ? "ok" : "bad"); }
let flightStart = 0, telem = null;
function showTelem(t) {
  telem = t;
  if (!t.connected) setConn(false, "PX4 기다리는 중"); else setConn(true, "PX4 연결됨");
  if (t.mode !== mode) {
    if (MANUAL_MODES.has(t.mode) && !MANUAL_MODES.has(mode)) latchedThr = t.in_air ? 0.5 : 0;   // no jump when switching in the air
    mode = t.mode;
  }
  if (t.armed && !armed) flightStart = performance.now();
  inAir = t.in_air;
  if (!t.armed) latchedThr = 0;
  $("t-mode").textContent = modeName(t.mode);
  $("t-armed").textContent = t.armed ? "시동 ON" : "시동 OFF";
  $("t-armed").className = "pill " + (t.armed ? "ok" : "");
  $("t-alt").textContent = t.alt.toFixed(1);
  $("t-speed").textContent = t.speed.toFixed(1);
  $("t-vz").textContent = t.vz.toFixed(1);
  $("t-batt").textContent = t.battery == null ? "-" : t.battery;
  $("t-dist").textContent = Math.hypot(drone.root.position.x - home.x, drone.root.position.z - home.z).toFixed(0);
}
function modeName(m) {
  return ({ POSCTL: "위치 유지", ALTCTL: "고도 유지", STABILIZED: "자세 안정", ACRO: "곡예(Acro)", TAKEOFF: "이륙 중", LAND: "착륙 중",
            RETURN_TO_LAUNCH: "귀환 중", HOLD: "정지 비행", OFFBOARD: "외부 제어(RL)", MANUAL: "수동", READY: "대기", MISSION: "미션" })[m] || m;
}
function updateOsd() {
  if (view !== "fpv" || !telem) return;
  const tsec = armed ? (performance.now() - flightStart) / 1000 : 0;
  const e = tmpE.setFromQuaternion(drone.root.quaternion, "YXZ");
  let hdg = Math.round((-THREE.MathUtils.radToDeg(e.y) + 360) % 360);
  $("osd-tl").textContent = `${modeName(mode)}  ${armed ? "ARMED" : "DISARMED"}`;
  $("osd-tr").textContent = `BAT ${telem.battery ?? "-"}%`;
  $("osd-bl").textContent = `ALT ${telem.alt.toFixed(1)} m   VS ${telem.vz.toFixed(1)}`;
  $("osd-br").textContent = `SPD ${(telem.speed * 3.6).toFixed(0)} km/h   HDG ${hdg}°`;
  $("osd-bc").textContent = `${String(Math.floor(tsec / 60)).padStart(2, "0")}:${String(Math.floor(tsec % 60)).padStart(2, "0")}   HOME ${$("t-dist").textContent} m`;
}
function showWind() {
  if (!world) return;
  const w = world.wind;
  const dirs = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"];
  $("wind").textContent = w.speed > 0.1 ? `바람 ${w.speed.toFixed(1)} m/s · ${dirs[Math.round(((w.fromDeg % 360) + 360) % 360 / 45) % 8]}풍` : "바람 없음";
}
function log(text) {
  const el = $("log"), line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  el.appendChild(line);
  while (el.children.length > 6) el.firstChild.remove();
}
const place = (dot, h, v) => { dot.style.left = `${50 + h * 42}%`; dot.style.top = `${50 - v * 42}%`; };
function togglePip() { pip = !pip; $("btn-pip").classList.toggle("on", pip); }
function toggleGimbal() { gimbal = !gimbal; $("btn-gimbal").classList.toggle("on", gimbal); setView(view); log(gimbal ? "짐벌 카메라: 수평 유지, 부드러움" : "FPV 카메라: 기체에 고정, 광각, 20° 위로"); }
function toggleHelp() { $("help").classList.toggle("hidden"); }
function toggleSound() { sound.start(); sound.setMuted(!sound.muted); $("btn-sound").classList.toggle("on", !sound.muted); log(sound.muted ? "소리 끔" : "소리 켬"); }
const QUALITY = [[1.5, "높음"], [1.0, "보통"], [0.7, "낮음"]];
let qIndex = 0;
function setPixelRatio(r) { pixelRatio = Math.min(r, devicePixelRatio); renderer.setPixelRatio(pixelRatio); resize(); }
function cycleQuality() { qIndex = (qIndex + 1) % QUALITY.length; setPixelRatio(QUALITY[qIndex][0]); log(`그래픽 품질: ${QUALITY[qIndex][1]}`); }

document.querySelectorAll("button[data-cmd]").forEach((b) => b.addEventListener("click", () => { command(b.dataset.cmd); b.blur(); }));
document.querySelectorAll("button[data-view]").forEach((b) => b.addEventListener("click", () => { setView(b.dataset.view); b.blur(); }));
for (const [id, fn] of [["btn-pip", togglePip], ["btn-gimbal", toggleGimbal], ["btn-help", toggleHelp], ["btn-sound", toggleSound], ["btn-quality", cycleQuality]]) {
  $(id).addEventListener("click", (e) => { fn(); e.currentTarget.blur(); });
}
$("help-close").addEventListener("click", toggleHelp);
addEventListener("gamepadconnected", (e) => log(`게임패드 연결: ${e.gamepad.id}`));
$("btn-pip").classList.add("on"); $("btn-gimbal").classList.add("on"); $("btn-sound").classList.add("on");

// ---------------------------------------------------------------- main loop
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();
setView("pilot");

let last = performance.now(), lastSend = 0, slow = 0;
const t0 = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t = (now - t0) / 1000;

  // automatic quality: if this PC cannot keep ~30 fps, draw fewer pixels
  slow = dt > 0.036 ? slow + dt : Math.max(0, slow - dt * 0.5);
  if (slow > 3 && qIndex < QUALITY.length - 1) { slow = 0; qIndex++; setPixelRatio(QUALITY[qIndex][0]); log(`그래픽 품질 자동 조정: ${QUALITY[qIndex][1]}`); }

  if (!gamepadSticks()) keyboardSticks(dt);
  place($("dot-l"), stick.r, stick.thr);
  place($("dot-r"), stick.y, stick.x);
  if (now - lastSend > 1000 / SEND_HZ) {
    lastSend = now;
    // MAVSDK manual control: x = pitch, y = roll, z = throttle 0..1 (0.5 = centre), r = yaw
    send({ type: "sticks", x: stick.x, y: stick.y, z: 0.5 + 0.5 * stick.thr, r: stick.r });
  }

  sampleDrone(now);
  const ms = motorState(dt);
  drone.update(dt, rpm);
  if (world) world.update(t, dt, { pos: drone.root.position, wash: ms.wash });
  updateFpv(dt, ms.load);
  updateOsd();

  // the sun's shadow box follows the action
  const focus = drone.root.position.clone();
  if (view === "pilot") focus.lerp(PILOT_POS, 0.3);
  focus.y = 0;
  sun.target.position.copy(focus);
  sun.position.copy(focus).addScaledVector(sun.userData.dir, 150);

  const w = innerWidth, h = innerHeight;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
  let listener = cam.position;
  if (view === "fpv") {
    renderDroneCam(0, 0, w, h, t);
    listener = fpvCam.position;
  } else {
    updateMainCam(dt);
    renderer.render(scene, cam);
    if (pip) {
      const pw = Math.round(Math.min(380, w * 0.28)), ph = Math.round(pw * 9 / 16);
      renderDroneCam(w - pw - 12, 130, pw, ph, t);
    }
  }
  sound.update(rpm, ms.load, listener.distanceTo(drone.root.position));
  requestAnimationFrame(frame);
}

connect();
requestAnimationFrame(frame);
log("H를 누르면 도움말이 열립니다 · 키를 한 번 누르면 소리가 켜집니다");
