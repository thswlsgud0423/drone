#!/usr/bin/env python3
"""Minimal MAVSDK example: take off -> hover -> land on the PX4 simulator.

Run (with the simulator started by scripts/run_sim.sh start):
    source .venv/bin/activate
    python rl/hover_demo.py --alt 3 --hover 10

Prints PASS and exits 0 when the drone took off, held altitude and landed.
Based on MAVSDK-Python examples/takeoff_and_land.py.
"""
import argparse
import asyncio
import sys

from mavsdk_grpc import System


async def wait_for(stream, check, timeout, what):
    async def _wait():
        async for item in stream:
            if check(item):
                return item
    try:
        return await asyncio.wait_for(_wait(), timeout)
    except asyncio.TimeoutError:
        raise SystemExit(f"FAIL: timed out after {timeout}s waiting for {what}")


async def main(url, alt, hover_s):
    drone = System()
    await drone.connect(system_address=url)

    print("Waiting for PX4 ...")
    await wait_for(drone.core.connection_state(), lambda s: s.is_connected, 30, "connection")
    print("-- Connected")
    await wait_for(drone.telemetry.health(),
                   lambda h: h.is_global_position_ok and h.is_home_position_ok, 60,
                   "a GPS position estimate")
    print("-- Position estimate OK")

    await drone.action.set_takeoff_altitude(alt)
    print("-- Arming")
    await drone.action.arm()
    print(f"-- Taking off to {alt} m")
    await drone.action.takeoff()
    await wait_for(drone.telemetry.position(), lambda p: p.relative_altitude_m > alt * 0.9, 40,
                   "takeoff altitude")

    print(f"-- Hovering {hover_s} s")
    alts = []
    async def sample():
        async for p in drone.telemetry.position():
            alts.append(p.relative_altitude_m)
    task = asyncio.ensure_future(sample())
    for s in range(hover_s):
        await asyncio.sleep(1)
        if alts:
            print(f"   t={s + 1:2d}s  altitude {alts[-1]:5.2f} m")
    task.cancel()
    hold = alts[len(alts) // 3:] or [0.0]   # skip the first third (still settling)
    spread = max(hold) - min(hold)

    print("-- Landing")
    await drone.action.land()
    await wait_for(drone.telemetry.in_air(), lambda a: not a, 60, "touchdown")
    await wait_for(drone.telemetry.armed(), lambda a: not a, 30, "auto-disarm")
    print("-- Landed and disarmed")

    if spread < 0.5:
        print(f"PASS: hover altitude stayed within {spread:.2f} m")
        return 0
    print(f"FAIL: hover altitude varied by {spread:.2f} m")
    return 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="udpin://0.0.0.0:14540", help="MAVLink address (PX4 SITL API port)")
    ap.add_argument("--alt", type=float, default=3.0, help="takeoff altitude in metres")
    ap.add_argument("--hover", type=int, default=10, help="hover time in seconds")
    a = ap.parse_args()
    sys.exit(asyncio.run(main(a.url, a.alt, a.hover)))
