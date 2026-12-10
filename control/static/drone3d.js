// The Holybro X500 exactly as Gazebo simulates it: PX4's own meshes and poses
// (Tools/simulation/gz/models/x500_base/model.sdf), copied to /static/assets/x500
// by sim/get_assets.py. A simple stand-in is shown until (or unless) they load.
import * as THREE from "three";

const X = "/static/assets/x500/";
// Gazebo body frame is FLU (x forward, y left, z up). three: forward = -z, left = -x, up = +y.
const FLU = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)));
const sdfPose = (obj, [x, y, z, r = 0, p = 0, yw = 0]) => { obj.position.set(x, y, z); obj.rotation.set(r, p, yw, "ZYX"); return obj; };

// rotor link poses and spin direction from model.sdf (motor order = PX4 quad X: FR, RL, FL, RR)
const ROTORS = [
  { pose: [0.174, -0.174, 0.06], ccw: true },
  { pose: [-0.174, 0.174, 0.06], ccw: true },
  { pose: [0.174, 0.174, 0.06], ccw: false },
  { pose: [-0.174, -0.174, 0.06], ccw: false },
];
export const BASE_HEIGHT = 0.24;   // base_link above the ground when the drone sits on its legs
const PROP_R = 0.165;              // 13 inch propellers

function blurTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createRadialGradient(128, 128, 14, 128, 128, 128);
  gr.addColorStop(0, "rgba(30,30,32,0.0)"); gr.addColorStop(0.15, "rgba(30,30,32,0.55)");
  gr.addColorStop(0.75, "rgba(30,30,32,0.35)"); gr.addColorStop(0.97, "rgba(30,30,32,0.15)"); gr.addColorStop(1, "rgba(30,30,32,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  for (let r = 30; r < 126; r += 7) { g.strokeStyle = `rgba(255,255,255,${0.03 + Math.random() * 0.04})`; g.lineWidth = 2; g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function toStandard(root) {
  root.traverse((m) => {
    if (!m.isMesh) return;
    const list = Array.isArray(m.material) ? m.material : [m.material];
    const conv = list.map((o) => {
      const n = new THREE.MeshStandardMaterial({
        color: o.color ? o.color.clone() : new THREE.Color(0x222222), map: o.map || null,
        roughness: o.map ? 0.35 : 0.5, metalness: o.map ? 0.15 : 0.4, side: o.side,
      });
      if (n.map) n.map.colorSpace = THREE.SRGBColorSpace;
      return n;
    });
    m.material = Array.isArray(m.material) ? conv : conv[0];
    m.castShadow = true; m.receiveShadow = true;
  });
}

export function createDrone(scene, log) {
  const root = new THREE.Group();     // = base_link; pose from PX4
  const body = new THREE.Group();     // FLU frame
  body.quaternion.copy(FLU);
  root.add(body);
  scene.add(root);

  // camera mount at the front (FLU), used by the drone camera views
  const fpvMount = new THREE.Object3D();
  sdfPose(fpvMount, [0.13, 0, 0.035]);
  body.add(fpvMount);

  const rotors = ROTORS.map((r) => {
    const link = sdfPose(new THREE.Group(), r.pose);
    const spin = new THREE.Group();
    link.add(spin);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(PROP_R, 48),
      new THREE.MeshBasicMaterial({ map: blurTexture(), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    disc.position.z = 0.0;
    link.add(disc);
    body.add(link);
    return { link, spin, disc, dir: r.ccw ? 1 : -1, blades: [] };
  });

  // stand-in, replaced by the real meshes
  const simple = new THREE.Group();
  {
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.5 });
    simple.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.05), dark));
    for (const r of ROTORS) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.25, 6), dark);
      arm.position.set(r.pose[0] / 2, r.pose[1] / 2, 0.02);
      arm.rotation.z = Math.atan2(r.pose[1], r.pose[0]) - Math.PI / 2;
      simple.add(arm);
    }
    simple.traverse((m) => { m.castShadow = true; });
    body.add(simple);
  }

  const ready = (async () => {
    try {
      const [{ ColladaLoader }, { STLLoader }] = await Promise.all([
        import("three/addons/loaders/ColladaLoader.js"), import("three/addons/loaders/STLLoader.js")]);
      const dae = new ColladaLoader(), stl = new STLLoader();
      const loadDae = async (f) => { const c = await dae.loadAsync(X + f); const s = c.scene; s.quaternion.identity(); toStandard(s);
        // the x500 .dae files carry their own Blender lights: drop them or they wash the scene out white
        const extra = []; s.traverse((o) => { if (o.isLight || o.isCamera) extra.push(o); });
        extra.forEach((o) => o.removeFromParent()); return s; };
      const [frame, motorBase, bell, propCcw, propCw] = await Promise.all([
        loadDae("NXP-HGD-CF.dae"), loadDae("5010Base.dae"), loadDae("5010Bell.dae"),
        stl.loadAsync(X + "1345_prop_ccw.stl"), stl.loadAsync(X + "1345_prop_cw.stl")]);
      body.add(sdfPose(frame, [0, 0, 0.025, 0, 0, Math.PI]));
      for (const [x, y] of [[0.174, 0.174], [-0.174, 0.174], [0.174, -0.174], [-0.174, -0.174]]) {
        body.add(sdfPose(motorBase.clone(), [x, y, 0.032, 0, 0, -0.45]));
      }
      const propMat = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.38, metalness: 0.05, transparent: true });
      rotors.forEach((r) => {
        const geo = r.dir > 0 ? propCcw : propCw;
        geo.computeVertexNormals();
        const blade = new THREE.Mesh(geo, propMat.clone());
        sdfPose(blade, [-0.022, -0.14638461538461536, -0.016]);
        blade.scale.setScalar(0.8461538461538461);
        blade.castShadow = true;
        r.spin.add(blade);
        r.spin.add(sdfPose(bell.clone(), [0, 0, -0.032]));
        r.blades.push(blade);
      });
      body.remove(simple);
      return true;
    } catch (e) {
      console.warn("x500 meshes not loaded", e);
      log && log("X500 3D 모델을 못 불러와 단순 모델을 씁니다 (bash scripts/run_deck.sh start 로 자료 받기)");
      return false;
    }
  })();

  let angle = 0;
  return {
    root, fpvMount, ready,
    // rpm: motor speed (rev/min) estimated from thrust; armed: props idle-spin when armed
    update(dt, rpm) {
      const w = rpm / 60 * Math.PI * 2;
      angle += w * dt;
      const blur = THREE.MathUtils.clamp((rpm - 600) / 2500, 0, 1);
      rotors.forEach((r, i) => {
        // what a camera sees: blades slowly "walking" plus a faint disc (the real blur shows aliasing too)
        r.spin.rotation.z = r.dir * (angle + i * 0.7) * (blur > 0.5 ? 0.031 : 1);
        r.disc.material.opacity = blur * 0.55;
        for (const b of r.blades) b.material.opacity = 1 - blur * 0.8;
      });
    },
  };
}
