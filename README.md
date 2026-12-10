# PX4 드론 시뮬레이터 + 조종 연습 + RL

GitHub Codespace(클라우드 리눅스)에서 **PX4 실제 비행 소프트웨어 + Gazebo 물리 엔진**을 돌리고,
브라우저 한 탭에서 **3D로 보면서 키보드/게임패드로 조종**합니다. 내 PC에는 아무것도 설치하지 않습니다.

```
[Codespace]  Gazebo (x500 강체 물리, 충돌) ⇄ PX4 v1.18 (실제 비행 제어 SW) ⇄ MAVSDK
                                                              ⇅ (웹소켓)
[내 PC 브라우저]  3D 비행장 화면 (내 PC 그래픽으로 렌더링) + 키보드/게임패드 입력
```

## 1. 한 장 요약

| 하고 싶은 것 | 명령 (Codespace 터미널, `/workspaces/drone`) |
|---|---|
| **비행 연습 시작** | `bash scripts/start.sh` → 포트 탭의 **8765** → 지구본 아이콘 |
| 전부 끄기 | `bash scripts/start.sh stop` |
| 추락 후 다시 시작 | `bash scripts/run_sim.sh restart` |
| PX4 콘솔 (`pxh>`) | `bash scripts/run_sim.sh attach` (나오기: `Ctrl+b` 다음 `d`) |
| 이륙→호버링→착륙 자동 테스트 | `.venv/bin/python rl/hover_demo.py` |
| RL 학습 (CPU 몇 분) | `.venv/bin/python rl/train_hover.py` |
| 학습한 정책을 PX4에서 비행 | `.venv/bin/python rl/eval_px4.py --model rl/models/hover_ppo.zip` |
| 전체 자동 점검 | `bash scripts/05_verify_flight.sh` |

처음 한 번만 설치 (이미 이 Codespace에는 끝나 있음):
`00_check_env.sh` → `01_install_px4.sh` (20~40분) → `02_build_sim.sh` → `04_install_python.sh` → `05_verify_flight.sh`.
각 스크립트는 끝에 `[ OK ]` / `[FAIL]` 로 정상 여부를 알려 줍니다.

> Codespace는 30분 동안 아무 입력이 없으면 자동으로 멈춥니다. 다시 열면 파일은 그대로이고, `bash scripts/start.sh`만 다시 실행하면 됩니다.
> 무료 사용량: 월 120 코어시간 (지금 2코어 머신 = 월 60시간). 안 쓸 때는 github.com/codespaces 에서 **Stop** 하세요.

## 2. 비행장 화면 (조종 연습)

- **시점** (`1`~`4`, 게임패드 LB/RB)
  - `1` **조종사 시점**: 이륙장 9 m 뒤에 서서 올려다보는 시점. 실제 육안 비행과 같습니다 (드론이 나를 향하면 좌우가 반대).
  - `2` **추적 시점**: 드론 뒤를 따라가는 3인칭 카메라.
  - `3` **드론 카메라**: 기체 앞에 달린 카메라 (FPV). `G`로 짐벌(수평 유지) 켜기/끄기.
  - `4` **자유 시점**: 마우스로 돌려 보기.
  - `V`: 오른쪽 아래 작은 드론 카메라 창.
- **비행 순서**: `T` 이륙 (3 m까지 자동 상승 → 위치 유지 모드로 자동 전환) → 스틱으로 비행 → `L` 착륙 또는 `R` 귀환.
- **모드**: 위치 유지(`P`, 손 떼면 정지) → 익숙해지면 고도 유지(`O`, 손 떼도 미끄러짐, 실제 조종에 가까움).
- **장애물**: 격납고, 탑, 창고, 기둥, 나무, 게이트 A/B는 Gazebo 물리에도 들어 있어서 부딪히면 실제로 추락합니다.
  배치는 `sim/world.json` 하나만 고치면 물리와 화면에 동시에 반영됩니다.

물리는 Gazebo(실제 강체 동역학, 모터·프로펠러 모델, 충돌)이고 비행 제어는 실기체와 같은 PX4 펌웨어입니다.
3D 화면은 브라우저가 그리며, 드론의 위치/자세는 PX4가 추정한 값을 초당 30회 받아 부드럽게 보간합니다.

## 3. 조종기 연결

**키보드 (지금)** — Mode 2 배치 (RC 조종기와 같은 손 위치)

| 왼손 | | 오른손 | |
|---|---|---|---|
| `W` / `S` | 상승 / 하강 (스로틀) | `↑` / `↓` | 앞 / 뒤 (피치) |
| `A` / `D` | 왼쪽 / 오른쪽 회전 (요) | `←` / `→` | 왼쪽 / 오른쪽 (롤) |

키는 누르는 동안 부드럽게 커지고 떼면 가운데로 돌아갑니다 (스프링 스틱처럼). `Shift`를 누르면 40%로 정밀 조종.

**게임패드 (나중)** — Xbox/PS 호환 패드를 PC USB에 꽂고, 비행장 페이지에서 아무 버튼이나 누르면 자동 전환됩니다.
브라우저 Gamepad API로 읽기 때문에 드라이버나 프로그램 설치가 필요 없습니다.
- 왼쪽 스틱 = 스로틀·요, 오른쪽 스틱 = 피치·롤 (Mode 2)
- Start = 이륙, Back = 착륙, Y = 위치 유지, B = 귀환, LB/RB = 시점 전환
- 인식이 안 되면: 페이지를 클릭한 뒤 버튼을 눌러야 브라우저가 패드를 보여 줍니다. 군 PC는 USB 장치 정책으로 막힐 수 있습니다.

**RC 조종기 (실기체용, 선택)** — EdgeTX 조종기(RadioMaster 등)는 USB로 꽂으면 "USB Joystick (HID)"로 잡히고 게임패드와 똑같이 동작합니다.
축 순서가 다르면 `control/static/app.js`의 `gamepadSticks()` 안 `ax[0..3]` 매핑만 바꾸면 됩니다.

내부 동작: 페이지 → 웹소켓 → `control/teleop_server.py` → MAVSDK `manual_control` → PX4 (`MANUAL_CONTROL` MAVLink, `COM_RC_IN_MODE=1`).
페이지가 0.5초 이상 조용하면 스틱이 가운데로 돌아가 드론이 그 자리에 멈춥니다.

## 4. RL 코드

| 파일 | 역할 |
|---|---|
| `rl/hover_demo.py` | **최소 MAVSDK 예제**: 연결 → 시동 → 이륙 → 10초 호버링 → 착륙, PASS/FAIL 출력 |
| `rl/common.py` | 관측/행동 규약 (두 시뮬레이터 공통). 행동 = **속도 목표값**(NED, m/s) → 실기체 PX4 offboard에 그대로 사용 가능 |
| `rl/vel_env.py` + `rl/dynamics.py` | **학습용 빠른 환경** (numpy). PX4 속도 제어 응답을 지연·가속 제한·바람·센서 잡음으로 모델링하고 매 에피소드 무작위화 |
| `rl/train_hover.py` | PPO(stable-baselines3) 학습, 손으로 만든 PD 제어기와 성능 비교 |
| `rl/px4_env.py` | **같은 관측/행동의 Gymnasium 환경을 PX4 SITL 위에** (MAVSDK offboard) |
| `rl/eval_px4.py` | 학습한 정책(또는 PD 제어기)을 PX4+Gazebo에서 비행. `--square`는 웨이포인트 사각형 비행 |
| `rl/selftest.py` | 시뮬레이터 없이 하는 점검 |
| `colab/train_hover_colab.ipynb` | 같은 학습을 Google Colab에서 |

두 단계 구조인 이유: PX4+Gazebo는 실제와 같지만 한 대씩 실시간에 가깝게만 돌아서 RL 학습(수십만~수백만 스텝)에는 느립니다.
그래서 **빠른 환경에서 학습 → PX4+Gazebo에서 검증 → 실기체** 순서로 갑니다. 정책이 모터가 아닌 속도 목표를 내기 때문에 세 단계 모두 같은 정책 코드가 그대로 돕니다.

RL이 비행하는 모습을 3D로 보려면: `bash scripts/start.sh`로 비행장 페이지를 띄운 상태에서 다른 터미널로 `eval_px4.py`를 실행하세요
(비행장은 지상국 포트 14550, RL은 API 포트 14540을 써서 동시에 됩니다).

## 5. 다음 단계

1. **고도 유지 모드 연습 → 장애물 사이 비행 → 게이트 통과**: 고도 유지 모드에서 게이트 A(북쪽 15 m)를 통과해 보세요.
2. **바람 넣기**: Gazebo 월드에 `WindEffects` 플러그인을 추가하면 실제처럼 바람에 밀립니다 (`sim/make_world.py`에 한 블록 추가).
3. **카메라 기반 RL**: PX4에는 카메라 달린 기체(`GZ_MODEL=gz_x500_depth` 등)가 있습니다. 다만 Gazebo 카메라 렌더링은 GPU가 없으면 매우 느리므로
   - 학습은 Colab의 무료 GPU에서 (예: 렌더링이 되는 시뮬레이터 + 저해상도 카메라 관측),
   - 검증은 Codespace에서 저해상도·저주사율 카메라로 하는 구성을 권합니다.
   GPU(NVIDIA)를 추가할 수 있게 되면 Isaac 계열(Aerial Gym, OmniDrones)로 수천 대 병렬 학습이 가능해집니다.
4. **실기체로**: PX4 기체(예: Holybro X500 + Pixhawk)를 고르면 이 환경에서 익힌 모드·파라미터·MAVSDK 코드가 그대로 이어집니다.
   offboard 정책을 실기체에 올릴 때는 반드시 위치 유지 모드로 즉시 되돌릴 수 있는 스위치를 조종기에 배정하세요.

## 문제 해결

| 증상 | 원인 / 해결 |
|---|---|
| 페이지에 "PX4 기다리는 중" | 시뮬레이터가 안 켜짐 → `bash scripts/run_sim.sh status`, `restart` |
| 드론이 지면에서 안 뜸, "거부됨" 로그 | 시동 조건 미충족 (GPS 고정 전). 시작 후 10~20초 기다렸다가 `T` |
| 화면이 끊김 | 브라우저 탭이 백그라운드에 있으면 느려집니다. Codespace가 2코어라 물리가 실시간보다 느릴 수 있음 → 4코어 머신 권장 |
| 포트 8765가 안 보임 | VS Code 아래쪽 **포트** 탭 → "포트 추가" → 8765 |
| 추락 후 이상함 | `bash scripts/run_sim.sh restart` 후 페이지 새로고침 |
| 로그 | `logs/px4.log`, `logs/deck.log` |
