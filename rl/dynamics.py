"""Fast stand-in for "PX4 flying a quadcopter in offboard velocity mode".

Not a rigid-body simulation: it models what the vehicle does in response to
velocity setpoints (lagged, rate-limited tracking, command delay, wind, sensor
noise). Every episode draws different values for these (domain randomisation),
so the policy cannot overfit one exact response and transfers to PX4 SIH,
whose real response sits inside the randomised range.
Only needs numpy: thousands of steps per second on one CPU core.
"""
import numpy as np

from common import DT

SUBSTEPS = 5   # integrate at DT/5 = 20 ms


class VelocityTrackingSim:
    def __init__(self, rng: np.random.Generator, randomize: bool = True):
        self.rng = rng
        self.randomize = randomize
        self.reset(np.zeros(3))

    def _sample_params(self):
        u = self.rng.uniform if self.randomize else (lambda lo, hi: (lo + hi) / 2)
        self.tau = np.array([u(0.25, 0.6), u(0.25, 0.6), u(0.2, 0.5)])   # velocity lag (s)
        self.acc_max = np.array([u(3.0, 6.0)] * 2 + [u(2.0, 4.0)])      # m/s^2 limit
        self.delay = int(self.rng.integers(0, 3)) if self.randomize else 1  # steps of command delay
        wind = self.rng.normal(0, 0.3, 3) if self.randomize else np.zeros(3)
        wind[2] *= 0.3
        self.wind_acc = wind      # m/s^2 left over after PX4's own wind correction
        self.gust = 0.4 if self.randomize else 0.0                      # m/s^2 random gusts
        self.noise_pos = 0.03 if self.randomize else 0.0                # m
        self.noise_vel = 0.05 if self.randomize else 0.0                # m/s

    def reset(self, start_pos):
        self._sample_params()
        self.pos = np.asarray(start_pos, dtype=np.float64).copy()
        self.vel = np.zeros(3)
        self.cmd_queue = [np.zeros(3)] * (self.delay + 1)
        return self.observe()

    def step(self, v_cmd):
        self.cmd_queue.append(np.asarray(v_cmd, dtype=np.float64))
        cmd = self.cmd_queue.pop(0)
        h = DT / SUBSTEPS
        for _ in range(SUBSTEPS):
            acc = (cmd - self.vel) / self.tau
            acc = np.clip(acc, -self.acc_max, self.acc_max)
            acc += self.wind_acc + self.rng.normal(0, self.gust, 3)
            self.vel += acc * h
            self.pos += self.vel * h
        return self.observe()

    def observe(self):
        """Noisy position and velocity, like EKF output."""
        pos = self.pos + self.rng.normal(0, self.noise_pos, 3)
        vel = self.vel + self.rng.normal(0, self.noise_vel, 3)
        return pos, vel
