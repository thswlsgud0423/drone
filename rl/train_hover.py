#!/usr/bin/env python3
"""Train a PPO hover/position-hold policy in the fast sim (CPU is enough).

    python rl/train_hover.py                     # ~300k steps, a few minutes on 4 cores
    python rl/train_hover.py --steps 1000000     # longer (Colab or Codespace)

Saves rl/models/hover_ppo.zip and compares it with the hand-written controller.
Next: python rl/eval_px4.py --model rl/models/hover_ppo.zip   (on PX4 SITL)
"""
import argparse
import os
import time

import numpy as np
from stable_baselines3 import PPO
from stable_baselines3.common.env_util import make_vec_env

from common import baseline_policy
from vel_env import HoverVelEnv

HERE = os.path.dirname(os.path.abspath(__file__))


def evaluate(policy_fn, episodes=50, seed=1000):
    """Mean distance to target over the last 5 s of each episode, and success rate (< 0.3 m)."""
    env = HoverVelEnv()
    finals = []
    for ep in range(episodes):
        obs, _ = env.reset(seed=seed + ep)
        dists = []
        done = False
        while not done:
            obs, _, term, trunc, info = env.step(policy_fn(obs))
            dists.append(info["dist"])
            done = term or trunc
        finals.append(np.mean(dists[-50:]))
    finals = np.array(finals)
    return float(finals.mean()), float((finals < 0.3).mean())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=300_000)
    ap.add_argument("--envs", type=int, default=8)
    ap.add_argument("--out", default=os.path.join(HERE, "models", "hover_ppo"))
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    env = make_vec_env(HoverVelEnv, n_envs=a.envs, seed=a.seed)
    model = PPO("MlpPolicy", env, n_steps=1024, batch_size=256, learning_rate=3e-4,
                gamma=0.99, gae_lambda=0.95, ent_coef=0.0, seed=a.seed, verbose=1, device="cpu")
    t0 = time.time()
    model.learn(total_timesteps=a.steps)
    print(f"training took {time.time() - t0:.0f} s")
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    model.save(a.out)
    print(f"saved {a.out}.zip")

    ppo_dist, ppo_ok = evaluate(lambda o: model.predict(o, deterministic=True)[0])
    base_dist, base_ok = evaluate(baseline_policy)
    print(f"PPO       : mean hold error {ppo_dist:.3f} m, success {ppo_ok:.0%}")
    print(f"PD control: mean hold error {base_dist:.3f} m, success {base_ok:.0%}")
    print("PASS" if ppo_ok >= 0.8 else "Not there yet: train longer (--steps 1000000)")


if __name__ == "__main__":
    main()
