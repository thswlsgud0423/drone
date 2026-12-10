"""Observation/action contract shared by the fast training sim and the PX4 environment.

The policy never touches motors. It outputs a *velocity setpoint* and PX4's own
controllers fly the vehicle, exactly as they would on a real PX4 drone. That is
what lets a policy trained in the fast sim run unchanged on PX4 SITL and later
on hardware (MAVSDK offboard velocity commands).

Frame: NED (north, east, down), metres and m/s, same as PX4/MAVSDK.
"""
import numpy as np

DT = 0.1                      # control period in simulated seconds (10 Hz)
V_MAX = np.array([2.0, 2.0, 1.0])   # max |velocity setpoint| north, east, down (m/s)
POS_SCALE = 5.0               # metres -> observation units
VEL_SCALE = 3.0               # m/s -> observation units
ERR_CLIP = 10.0               # metres; farther errors are clipped
FAIL_DIST = 12.0              # episode ends if farther than this from the target
OBS_DIM = 9                   # [position error(3), velocity(3), previous action(3)]
ACT_DIM = 3                   # velocity setpoint, each in [-1, 1]


def make_obs(pos_err_ned, vel_ned, prev_action):
    """pos_err = target - position (NED)."""
    err = np.clip(np.asarray(pos_err_ned, dtype=np.float64), -ERR_CLIP, ERR_CLIP) / POS_SCALE
    vel = np.clip(np.asarray(vel_ned, dtype=np.float64), -3 * VEL_SCALE, 3 * VEL_SCALE) / VEL_SCALE
    return np.concatenate([err, vel, np.asarray(prev_action, dtype=np.float64)]).astype(np.float32)


def action_to_velocity(action):
    """Policy output in [-1, 1]^3 -> NED velocity setpoint in m/s."""
    return np.clip(np.asarray(action, dtype=np.float64), -1.0, 1.0) * V_MAX


def reward(pos_err_ned, vel_ned, action, prev_action):
    dist = float(np.linalg.norm(pos_err_ned))
    r = -dist                                              # get to the target
    r -= 0.05 * float(np.linalg.norm(vel_ned))             # arrive gently
    r -= 0.1 * float(np.sum((np.asarray(action) - np.asarray(prev_action)) ** 2))  # smooth commands
    if dist < 0.3:
        r += 0.5                                           # bonus for holding position
    return r


def baseline_policy(obs, kp=0.8, kd=0.2):
    """Hand-written PD controller with the same inputs/outputs as the RL policy.

    Used to check the PX4 pipeline before any training, and as the score to beat.
    """
    err = np.asarray(obs[0:3]) * POS_SCALE
    vel = np.asarray(obs[3:6]) * VEL_SCALE
    v_cmd = kp * err - kd * vel
    return np.clip(v_cmd / V_MAX, -1.0, 1.0).astype(np.float32)
