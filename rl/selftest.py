#!/usr/bin/env python3
"""Offline checks that need no simulator: python rl/selftest.py

1. The fast sim responds to velocity commands as expected.
2. The hand-written controller reaches and holds the target (proves the task is solvable).
3. If gymnasium / stable-baselines3 are installed: env API check and a short PPO run.
"""
import importlib.util
import sys

import numpy as np

from common import DT, action_to_velocity, baseline_policy, make_obs
from dynamics import VelocityTrackingSim


def check(cond, msg):
    print(("  ok   " if cond else "  FAIL ") + msg)
    return bool(cond)


def run_baseline(seed, randomize=True, steps=200):
    rng = np.random.default_rng(seed)
    sim = VelocityTrackingSim(rng, randomize)
    pos, vel = sim.reset(rng.uniform(-3, 3, 3))
    prev = np.zeros(3)
    dists = []
    for _ in range(steps):
        obs = make_obs(-pos, vel, prev)
        prev = baseline_policy(obs)
        pos, vel = sim.step(action_to_velocity(prev))
        dists.append(np.linalg.norm(sim.pos))
    return np.array(dists)


def main():
    ok = True
    print("1. velocity tracking")
    sim = VelocityTrackingSim(np.random.default_rng(0), randomize=False)
    sim.reset(np.zeros(3))
    for _ in range(int(3.0 / DT)):
        sim.step(np.array([1.0, 0.0, 0.0]))
    ok &= check(abs(sim.vel[0] - 1.0) < 0.05, f"1 m/s north command -> {sim.vel[0]:.2f} m/s after 3 s")
    ok &= check(2.0 < sim.pos[0] < 3.0, f"moved {sim.pos[0]:.2f} m north in 3 s (lag + delay)")

    print("2. hand-written controller")
    holds = [run_baseline(s)[-50:].mean() for s in range(30)]
    ok &= check(max(holds) < 0.4, f"holds target within {max(holds):.2f} m (worst of 30 randomised episodes)")
    ideal = run_baseline(0, randomize=False)
    ok &= check(ideal[-1] < 0.05, f"no-noise episode ends {ideal[-1]:.3f} m from target")

    if importlib.util.find_spec("gymnasium"):
        print("3. gymnasium env")
        from gymnasium.utils.env_checker import check_env
        from vel_env import HoverVelEnv
        check_env(HoverVelEnv(), skip_render_check=True)
        ok &= check(True, "HoverVelEnv passes gymnasium check_env")
        if importlib.util.find_spec("stable_baselines3"):
            from stable_baselines3 import PPO
            model = PPO("MlpPolicy", HoverVelEnv(), n_steps=256, batch_size=64, verbose=0, device="cpu")
            model.learn(2048)
            ok &= check(True, "PPO runs (2k steps smoke test)")
    else:
        print("3. skipped (gymnasium not installed)")

    print("ALL OK" if ok else "SOME CHECKS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
