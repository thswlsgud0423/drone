"""Gymnasium environment on PX4 SITL: same spaces as vel_env.HoverVelEnv.

Each action is sent as a MAVSDK offboard velocity setpoint (NED), so the policy
is flown by the real PX4 flight stack. Use it to *check* a policy trained in the
fast sim, not to train (PX4 runs one vehicle, at most a few times real time).

Needs the simulator running: bash scripts/run_sim.sh start
With SPEED=N set there, pass speed=N here so control timing matches.
"""
import asyncio
import threading
import time

import gymnasium as gym
import numpy as np
from mavsdk_grpc import System
from mavsdk_grpc.offboard import OffboardError, PositionNedYaw, VelocityNedYaw

from common import ACT_DIM, DT, FAIL_DIST, OBS_DIM, action_to_velocity, make_obs, reward
from vel_env import START_RANGE

MIN_ALT = 1.5   # metres above home; lower than this ends the episode (ground safety)


class Px4VelocityEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, url="udpin://0.0.0.0:14540", speed=1.0, takeoff_alt=5.0,
                 max_steps=200, verbose=True):
        self.url, self.speed, self.takeoff_alt = url, float(speed), takeoff_alt
        self.max_steps, self.verbose = max_steps, verbose
        self.observation_space = gym.spaces.Box(-np.inf, np.inf, (OBS_DIM,), np.float32)
        self.action_space = gym.spaces.Box(-1.0, 1.0, (ACT_DIM,), np.float32)
        self.pos = np.zeros(3)
        self.vel = np.zeros(3)
        self.yaw = 0.0
        self.hover = None          # hover point (NED) chosen after takeoff
        self.target = None
        self._flying = False
        # MAVSDK is asyncio-based; run its event loop in a background thread.
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.drone = System()
        self._run(self._connect(), 90)

    # ---- helpers -----------------------------------------------------------
    def _log(self, *a):
        if self.verbose:
            print("[px4_env]", *a, flush=True)

    def _run(self, coro, timeout=30):
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(timeout)

    def _sleep(self, sim_seconds):
        time.sleep(sim_seconds / self.speed)

    async def _connect(self):
        await self.drone.connect(system_address=self.url)
        async for s in self.drone.core.connection_state():
            if s.is_connected:
                break
        async for h in self.drone.telemetry.health():
            if h.is_global_position_ok and h.is_home_position_ok:
                break
        await self.drone.telemetry.set_rate_position_velocity_ned(50.0)
        asyncio.ensure_future(self._track_state())
        asyncio.ensure_future(self._track_heading())
        self._log("connected")

    async def _track_state(self):
        async for pv in self.drone.telemetry.position_velocity_ned():
            p, v = pv.position, pv.velocity
            self.pos = np.array([p.north_m, p.east_m, p.down_m])
            self.vel = np.array([v.north_m_s, v.east_m_s, v.down_m_s])

    async def _track_heading(self):
        async for h in self.drone.telemetry.heading():
            self.yaw = h.heading_deg

    async def _takeoff(self):
        await self.drone.action.set_takeoff_altitude(self.takeoff_alt)
        await self.drone.action.arm()
        await self.drone.action.takeoff()
        async for p in self.drone.telemetry.position():
            if p.relative_altitude_m > self.takeoff_alt * 0.9:
                break
        await asyncio.sleep(3)
        # Offboard needs a setpoint stream before it starts.
        await self.drone.offboard.set_velocity_ned(VelocityNedYaw(0, 0, 0, self.yaw))
        try:
            await self.drone.offboard.start()
        except OffboardError as e:
            raise RuntimeError(f"Offboard start refused: {e._result.result}") from e

    # ---- gym API -------------------------------------------------------------
    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        if not self._flying:
            self._log("arming and taking off ...")
            self._run(self._takeoff(), 90)
            self._flying = True
            self.hover = self.pos.copy()
            self.home_down = self.hover[2] + self.takeoff_alt
        # Fly to a random start point (like training), then make the hover point the target.
        start = self.hover + self.np_random.uniform(-START_RANGE, START_RANGE)
        start[2] = min(start[2], self.home_down - MIN_ALT - 1.0)
        self._goto(start)
        self.target = self.hover.copy()
        self.prev_action = np.zeros(ACT_DIM, dtype=np.float32)
        self.t = 0
        return make_obs(self.target - self.pos, self.vel, self.prev_action), {}

    def set_target(self, target_ned):
        """Move the goal point (waypoint following)."""
        self.target = np.asarray(target_ned, dtype=np.float64)

    def step(self, action):
        action = np.clip(np.asarray(action, dtype=np.float32), -1.0, 1.0)
        vn, ve, vd = action_to_velocity(action)
        self._run(self.drone.offboard.set_velocity_ned(VelocityNedYaw(vn, ve, vd, self.yaw)))
        self._sleep(DT)
        err = self.target - self.pos
        r = reward(err, self.vel, action, self.prev_action)
        self.prev_action = action
        self.t += 1
        dist = float(np.linalg.norm(err))
        too_low = self.pos[2] > self.home_down - MIN_ALT
        terminated = dist > FAIL_DIST or too_low
        if terminated:
            self._log("episode stopped:", "too low" if too_low else "too far")
            self._goto(self.hover)
        truncated = self.t >= self.max_steps
        return make_obs(err, self.vel, self.prev_action), r, terminated, truncated, {"dist": dist}

    def _goto(self, point, tol=0.3, timeout=25.0):
        n, e, d = (float(x) for x in point)
        self._run(self.drone.offboard.set_position_ned(PositionNedYaw(n, e, d, self.yaw)))
        t0 = time.time()
        while time.time() - t0 < timeout / self.speed:
            if np.linalg.norm(self.pos - point) < tol and np.linalg.norm(self.vel) < 0.3:
                return
            time.sleep(0.05)
        self._log(f"did not reach {np.round(point, 1)} in time; continuing")

    def close(self):
        if not self._flying:
            return
        self._log("landing ...")

        async def _land():
            try:
                await self.drone.offboard.stop()
            except OffboardError:
                pass
            await self.drone.action.land()
            async for a in self.drone.telemetry.in_air():
                if not a:
                    break
        self._run(_land(), 90)
        self._flying = False
        self._log("landed")


if __name__ == "__main__":
    # Smoke test with the hand-written controller: python rl/px4_env.py
    from common import baseline_policy
    env = Px4VelocityEnv()
    obs, _ = env.reset(seed=0)
    for _ in range(100):
        obs, r, term, trunc, info = env.step(baseline_policy(obs))
        if term or trunc:
            break
    print(f"final distance to target: {info['dist']:.2f} m  ->", "PASS" if info["dist"] < 0.5 else "FAIL")
    env.close()
