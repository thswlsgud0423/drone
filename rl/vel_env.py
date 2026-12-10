"""Gymnasium environment for training: fly to a target point and hold it there.

Training uses this fast numpy sim; px4_env.Px4VelocityEnv has the same
observation and action spaces for checking a trained policy on real PX4 SITL.
Because the observation is "target minus position", the same policy also
follows waypoints: move the target and it flies there.
"""
import gymnasium as gym
import numpy as np

from common import ACT_DIM, FAIL_DIST, OBS_DIM, action_to_velocity, make_obs, reward
from dynamics import VelocityTrackingSim

START_RANGE = np.array([3.0, 3.0, 1.5])   # random start offset from the target (m), NED


class HoverVelEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, max_steps: int = 200, randomize: bool = True):
        self.max_steps = max_steps                 # 200 x 0.1 s = 20 s
        self.randomize = randomize
        self.observation_space = gym.spaces.Box(-np.inf, np.inf, (OBS_DIM,), np.float32)
        self.action_space = gym.spaces.Box(-1.0, 1.0, (ACT_DIM,), np.float32)
        self.sim = None

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        if self.sim is None:
            self.sim = VelocityTrackingSim(self.np_random, self.randomize)
        self.sim.rng = self.np_random   # reseeding replaces np_random; keep the sim on the same generator
        self.target = np.zeros(3)
        start = self.np_random.uniform(-START_RANGE, START_RANGE)
        pos, vel = self.sim.reset(start)
        self.prev_action = np.zeros(ACT_DIM, dtype=np.float32)
        self.t = 0
        return make_obs(self.target - pos, vel, self.prev_action), {}

    def step(self, action):
        action = np.clip(np.asarray(action, dtype=np.float32), -1.0, 1.0)
        pos, vel = self.sim.step(action_to_velocity(action))
        err = self.target - pos
        r = reward(err, vel, action, self.prev_action)
        self.prev_action = action
        self.t += 1
        dist = float(np.linalg.norm(err))
        terminated = dist > FAIL_DIST
        if terminated:
            r -= 50.0
        truncated = self.t >= self.max_steps
        return make_obs(err, vel, self.prev_action), r, terminated, truncated, {"dist": dist}
