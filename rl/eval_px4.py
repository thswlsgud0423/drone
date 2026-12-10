#!/usr/bin/env python3
"""Fly a policy on PX4 SITL through MAVSDK offboard velocity commands.

    python rl/eval_px4.py                                   # hand-written controller (pipeline check)
    python rl/eval_px4.py --model rl/models/hover_ppo.zip   # trained policy
    python rl/eval_px4.py --model rl/models/hover_ppo.zip --square   # follow a 3 m square of waypoints
    python rl/eval_px4.py --speed 5    # if the sim was started with SPEED=5

Takes off, runs the episodes, lands. Watch it in QGroundControl.
"""
import argparse

import numpy as np

from common import baseline_policy
from px4_env import Px4VelocityEnv


def load_policy(path):
    if not path:
        print("Policy: hand-written PD controller")
        return baseline_policy
    from stable_baselines3 import PPO
    model = PPO.load(path, device="cpu")
    print(f"Policy: {path}")
    return lambda obs: model.predict(obs, deterministic=True)[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=None, help="SB3 PPO .zip (default: PD controller)")
    ap.add_argument("--episodes", type=int, default=3)
    ap.add_argument("--speed", type=float, default=1.0, help="same as SPEED used for run_sim.sh")
    ap.add_argument("--square", action="store_true", help="waypoint demo instead of hover episodes")
    ap.add_argument("--url", default="udpin://0.0.0.0:14540")
    a = ap.parse_args()

    policy = load_policy(a.model)
    env = Px4VelocityEnv(url=a.url, speed=a.speed, max_steps=200)
    results = []
    try:
        if a.square:
            obs, _ = env.reset(seed=0)
            # Legs stay within the 3 m start range seen in training.
            corners = [(3, 0, 0), (3, 3, 0), (0, 3, 0), (0, 0, 0)]
            for c in corners:
                env.set_target(env.hover + np.array(c, dtype=float))
                for _ in range(100):                       # 10 s per waypoint
                    obs, _, term, _, info = env.step(policy(obs))
                    if term:
                        break
                print(f"waypoint {c}: error {info['dist']:.2f} m")
                results.append(info["dist"])
        else:
            for ep in range(a.episodes):
                obs, _ = env.reset(seed=ep)
                dists, done = [], False
                while not done:
                    obs, _, term, trunc, info = env.step(policy(obs))
                    dists.append(info["dist"])
                    done = term or trunc
                hold = float(np.mean(dists[-50:]))
                print(f"episode {ep + 1}: start error {dists[0]:.2f} m -> hold error {hold:.2f} m")
                results.append(hold)
    finally:
        env.close()

    worst = max(results) if results else float("inf")
    print("PASS" if worst < 0.5 else "FAIL", f"(worst error {worst:.2f} m, limit 0.5 m)")


if __name__ == "__main__":
    main()
