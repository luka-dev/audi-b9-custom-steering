> [!CAUTION]
> **USE STRICTLY AT YOUR OWN RISK**
> Electric Power Steering (EPS / J500, address `0044`) is a **safety-critical vehicle system**. Flashing modified steering calibration datasets can alter vehicle handling, trigger ECU faults, or cause loss of power assist if misconfigured or flashed to incompatible hardware/software. This tool is provided **"AS IS"** without warranty of any kind, for educational, research, and off-road/track use strictly **at your own risk**. Always back up your original `0044` long coding and OEM dataset before flashing, consult vehicle-specific service documentation for updates/adaptations, and verify steering behavior at standstill and low speed in a safe, closed area before any higher-speed operation.

<div align="center">

# Audi B9 EPS Studio

**Edit Comfort, Auto, and Dynamic steering maps for Audi B9 ZF Electric Power Steering (`8W0909144J / SW 0411`) directly in your browser.**

Compare against OEM maps, run firmware-derived calibration checks, and export an ODIS-E `.zip` package (`7101` + custom `7102` + `1.xml`). Writing to the vehicle requires separate diagnostic hardware and ODIS-E software.

<br />

<a href="https://luka-dev.github.io/audi-b9-custom-steering/">
  <img src="https://img.shields.io/badge/%E2%96%B6%20%20OPEN%20LIVE%20UI%20%E2%80%94%20Launch%20Audi%20B9%20EPS%20Studio-f59e0b?style=for-the-badge&logo=googlechrome&logoColor=18181b" alt="Open Live UI — Launch Audi B9 EPS Studio" height="44" />
</a>

<br /><br />

![100% Client-Side](https://img.shields.io/badge/Runtime-100%25%20Client--Side-10b981?style=flat-square)
![Target ECU](https://img.shields.io/badge/ECU-8W0909144J%20%7C%20SW%200411-f59e0b?style=flat-square)
![ODIS-E Ready](https://img.shields.io/badge/Export-ODIS--E%20.zip%20(7101%20%2B%207102)-38bdf8?style=flat-square)
![Author-Tested](https://img.shields.io/badge/Author--Tested-B9%20S5%20%26%20A4-22c55e?style=flat-square)
[![Share Your Setup](https://img.shields.io/badge/Community-Share%20Your%20Setup%20(%231)-a855f7?style=flat-square)](https://github.com/luka-dev/audi-b9-custom-steering/issues/1)
![License: MIT](https://img.shields.io/badge/License-MIT-71717a?style=flat-square)

<br />

<a href="https://luka-dev.github.io/audi-b9-custom-steering/">
  <img src="./docs/screenshots/01-simple-cockpit.png" alt="Audi B9 EPS Studio — Simple Feel Cockpit and Live Explorer" width="100%" />
</a>

</div>

---

## Launch or Run Locally

- **Instant Browser App (GitHub Pages):** **[https://luka-dev.github.io/audi-b9-custom-steering/](https://luka-dev.github.io/audi-b9-custom-steering/)** — zero install, 100% client-side, no backend or telemetry.
- **Local Development** (requires **Node.js `^20.19.0` or `>=22.12.0`**):

```bash
git clone https://github.com/luka-dev/audi-b9-custom-steering.git
cd audi-b9-custom-steering
npm install
npm run dev
```

---

## Why Audi B9 EPS Studio?

Most steering "mods" blindly scale a single table or copy an RS dataset onto a non-RS rack without accounting for how the ZF RH850 firmware actually processes Drive Select, steering stops, or ASIL-D monitors.

**Audi B9 EPS Studio** is built directly from reverse-engineering `8W0909144J / 0411` (`EV_EPSZFAU49X`) firmware:

- **True Per-Drive-Select Tuning (`Comfort / Auto / Dynamic`)** — Give each Drive Select slot its own distinct steering personality, torque curve, active-return strength, and snap speed.
- **Dual-Layer Calibration (`curve14` + `curve10`)** — Tune both the primary steering weight (`curve14`, `0..250 km/h`) and the velocity/return loop (`curve10`, `0..220 km/h`) with firmware-derived `sub_3EDCC` X-axis `modeGain` modeling.
- **Real Rack Feel Physics (`LPF`, `T3`, `T4`, `R2`)** — Dial in road-texture filtering, highway speed damping, quick-input damping, and self-centering caster — while keeping the hidden ASIL-D `float32` LPF mirror (`0x0090 ↔ 0x0262`) automatically synchronized.
- **ODIS-E `.zip` Packaging** — Generates double-CRC-validated (`7102` trailer `0x1FFC` + ODX `<FW-CHECKSUM>` + inner TAR + `1.xml`) packages with the matching `7101` rack kinematics for **Non-RS5 (`0842`)** or **Real RS5 (`0888`)**.
- **Offline, Browser-Local & Inspectable** — Runs completely offline with zero backend. Re-import any exported `.zip` via **Import .zip** to inspect curves or iterate on a previous tune.

---

## Feature Tour

### 1. Simple Mode — Pick a Character, Dial In Weight, Export in Minutes

Start with **2 bundled OEM baselines** (`A4/S4/A5/S5 Stock` and `RS4/RS5 Stock`) or **11 engineered custom presets**, apply them to a single Drive Select mode or all three, and fine-tune **Parking Effort**, **Highway Weight**, **Road Feel**, and **Return to Center** while watching the **Live Explorer** curves update against OEM stock in real time.

*(Shown above: `Rolls Barge (C) ↔ Track Monster (D)` active in Dynamic with Live Explorer comparing against A/S `0853` stock.)*

### 2. Pro Feel — Direct Control Over Every Rack Physics Table

Switch to **Pro → Feel** to unlock all 6 individual chassis & return levers (`LPF 0x0262/0x0090`, `T3 0x0B08`, `T4 0x0B1C`, `R2 0x0B4C`, `Return Strength 0x01E8`, `Return Snap Speed 0x01E2`) with exact hardware values and recommended corridors shown inline.

<img src="./docs/screenshots/02-pro-feel-chassis.png" alt="Pro Mode — Rack Texture, Damping, and Drive Select Return Levers" width="100%" />

### 3. Pro Matrices — Interactive 2D Heatmap & Brush Sculpting

Switch to **Pro → Matrices** for full cell-level control over both `curve14` (`8 speeds × 14 torque points`) and `curve10` (`8 speeds × 10 rate points`):

- **Paint directly on the heatmap** with **`Sculpt`** (drag up/down with configurable feather radius `1×1`, `r=1`, `r=2`), **`Smooth`** (blend transitions), and **`Ramp`** (linear interpolation across real physical X breakpoints).
- **Shift-drag** for fine `0.1×` precision, **`Esc`** mid-stroke to cancel, **`Cmd/Ctrl+Z`** to undo and **`Cmd/Ctrl+Shift+Z`** to redo (120 history entries), and **`1 / 2 / 3`** hotkeys to flip between Comfort, Auto, and Dynamic.
- Toggle **`Fixed Compare (km/h×X)`** to overlay your tune cell-by-cell against OEM `A/S 0853` or `RS5 0848`.

<img src="./docs/screenshots/03-pro-matrix-brush.png" alt="Pro Mode — Interactive 2D Heatmap and Sculpt Brush Editor" width="100%" />

### 4. Firmware-Derived ASIL-D Calibration Checks & Diff

Before you touch ODIS-E, **Limits & Diff** checks your `7102` binary against firmware-derived boundaries from `J/0411` disassembly (`sub_489C8`, `sub_40516`, `sub_471D0`). *(Note: these are static heuristic/calibration checks, not functional-safety certification.)*

- Per-speed headroom table against the stock ASIL-D `0x03CC` speed-torque envelope
- `sub_40516` check: `curve14` X and Y must be non-decreasing, with zero assist at the first point (`Y[0] = 0`)
- `curve10 @ 0 km/h = 0` anti-shudder check
- ASIL-D `float32 ↔ Q8` LPF mirror sync (`0x0090 ↔ 0x0262`)
- Tamper detection for critical safety thresholds/clamps (`0x003C`, `0x0044`, `0x00CC..0x00D9`, `0x03CC..0x03EB`) and unrecognized out-of-map bytes

<img src="./docs/screenshots/04-asil-safety-limits.png" alt="Pro Mode — ASIL-D Calibration Diagnostics and Speed-Band Headroom" width="100%" />

---

## Community Setups & Profiles

Want to see what other B9 owners (A4 / S4 / A5 / S5 / RS4 / RS5) are actually running, or share the custom steering profile you built?

👉 **[Join Issue #1: Community Steering Setups — Share Your Profile, Car & Driving Impressions](https://github.com/luka-dev/audi-b9-custom-steering/issues/1)**

Post your car, wheels/tires, Comfort/Auto/Dynamic combo, and optionally attach your exported `.zip` — others can load it via **Import .zip** to inspect the curves and run calibration diagnostics before deciding whether to flash.

---

## Built-In Preset Library

Apply presets to **Current Drive Select mode** (mix & match Comfort, Auto, and Dynamic freely) or **All 3 DS modes**.

- **Scope note:** **`Rolls Barge (C) ↔ Track Monster (D)`** always replaces all 3 Drive Select modes **and** shared global chassis settings. All other presets applied in **Current DS** mode preserve shared global chassis settings.
- **Percentage note:** Listed `%` values represent map assist adjustments relative to the OEM `0853` baseline (not dyno-measured steering-wheel torque).

| Preset | Character (Map Adjustments vs. `0853`) | Best For |
|---|---|---|
| **A4 / S4 / A5 / S5 Stock (`OEM`)** | Clean factory `0853` comfort baseline | Stock Comfort slot or bundled OEM baseline |
| **RS4 / RS5 Stock (`OEM`)** | Genuine `0848` RS map, halved T3 damping & rapid return | Factory RS steering feel |
| **Alpine A110 Featherlight** | `+18%` city assist, near-zero drag damping, lively rate | Effortless nimble daily driving |
| **Feather Silk (Valet Luxury)** | `+20%` parking, calm light highway, maximum bump isolation | Rough city roads & relaxed cruising |
| **GT Autobahn Cruiser** | Near-stock in town, firm `-19%` high-speed center poise | Long highway trips & high-speed stability |
| **Nordic Grip-Reader** | Direct firm center (`-18%`), lighter loaded lock, minimal synthetic return | Snow, ice, and low-grip slip feedback |
| **Porsche 911 Balanced** | Stock-easy parking building linearly to `-19%` in corners + live tire grain | All-round sporty street setup |
| **Hydraulic Classic** | Even linear mechanical weight (`-8%` park → `-17%` hwy) & viscous feel | Fans of classic hydraulic racks |
| **Rolls-Royce Limousine** | `+22%` light parking, `-18%` calm highway center, max isolation | Plush Comfort slot |
| **Rally Stage Quick-Hands** | Heavy pothole/kickback filter (`-70`) + zero drag (`+100`) + fastest snap | Bumpy backroads & quick steering transitions |
| **Track Motorsport** | Heavy standard-corridor load (`-21%`), raw `0.88` LPF, max natural caster | Spirited canyon / track driving inside green corridor |
| **RS++ Track Monster (`-48%`)** | Heavy mechanical progression across all 3 DS modes (`-48%` in Dynamic) | Drivers who want serious steering weight |
| **Rolls Barge (C) ↔ Track Monster (D)** | **All-3-DS split:** Rolls Comfort · Sport Touring Auto · `-48%` Track Dynamic | Maximum contrast from a single Drive Select button |

---

## Tuning Guide: How Audi B9 ZF EPS Works

Understanding which parameters are **per Drive Select mode** and which are **shared globally across the rack** saves hours of guesswork:

| Control | Scope | What It Changes |
|---|---|---|
| **Main Steering Weight (`curve14` + `0x02CE` gain)** | **Per Drive Select** (`C / A / D`) | Primary assist curve from `0 km/h` (parking) to `250 km/h`. Lower Y or lower `0x02CE` gain = firmer steering. |
| **Active Return Rate (`curve10` + `0x02CB` gain)** | **Per Drive Select** (`C / A / D`) | Velocity/return shaping from `6..220 km/h` (`0 km/h` is locked to `0` to avoid idle shudder). |
| **Return Strength (`0x01E8`) & Snap Speed (`0x01E2`)** | **Per Drive Select** (`C / A / D`) | How strongly and quickly the EPS motor centers the wheel exiting turns vs. letting natural tire caster work. |
| **Road Feel LPF (`0x0262` + ASIL `0x0090`)** | **Global Rack** (all 3 DS) | Higher `α` (up to `0.88`) passes crisp tarmac texture; lower `α` (`0.28`) filters potholes & expansion joints. |
| **Speed & Quick-Input Damping (`T3 0x0B08`, `T4 0x0B1C`)** | **Global Rack** (all 3 DS) | Viscous stabilization on the highway (`T3`) and resistance to sudden inputs (`T4`). Lower damping = livelier turn-in. |
| **Active Return Speed Map (`R2 0x0B4C`)** | **Global Rack** (all 3 DS) | Global baseline scaling of active centering across vehicle speed (recommended floor `≥ 256 Q10`: warns `< 256`, danger `< 128`). |

> [!TIP]
> **Mixing Modes (e.g., OEM Stock Comfort + Heavy Dynamic):**
> 1. Start from **A/S Stock** (or apply a global chassis bias first).
> 2. Switch **Apply To → Current DS**, select **Dynamic** (key `3`), and apply **Porsche 911**, **Track Motorsport**, or **RS++ Track Monster** (preserving shared global chassis settings).
> 3. Use **Copy from Comfort / Auto / Dynamic** to clone a tuned slot into another Drive Select mode and refine from there.

---

## Hardware & Firmware Compatibility

| ECU / SW Revision | Status | Details |
|---|---|---|
| **`8W0909144J` (SW `0411`)** | **Primary Supported Target** | Exported ODIS-E `X0411` `.zip` packages target `J/0411` (author-reported road testing on multiple B9 **S5** and **A4** vehicles). |
| `8W0909144H` (SW `0410`) | Layout Compatible Only | Shares the `7102` table layout (`curve14 @ 0x1224`, `curve10 @ 0x0690`), but shared layout alone does not guarantee `X0411` container acceptance. Consult service documentation / update to `J/0411` first. |
| `8W0909144G` (SW `0409`) | **Update to `J/0411` First** | Incompatible SW ID and `-4 B` table offset (`curve14 @ 0x1220`). ODIS-E rejects `X0411` datasets on `0409`. Update via ODIS-E **042 Flashing** using `FL_8W0909144J_0411.frf` per service procedure (supported on HW `8W0909144B H08`). |
| `0405` / `0407` / `1181` (FDS) | **Incompatible** | Older table layout (`0405/0407`) or FDS-signed generation (`1181`). Do not flash. |

### Critical: Non-RS5 (`0842`) vs. Real RS5 (`0888`) Chassis Selection

Before clicking **Download**, select whether the vehicle is a **Non-RS5** or a **Real RS5**. Each exports a different factory `7101` rack kinematics block inside the `.zip`:

| Target Option | Vehicles | Bundled `7101` Container | Rack Ratio / End-Stops |
|---|---|---|---|
| **No — Non-RS5** | Audi A4 / S4 / A5 / S5 / RS4 | `8W0909852R` (`0842`) | Ratio `1593` · Stops `4750..5200` |
| **Yes — Real RS5** | Genuine Audi RS5 (`F5`) | `8W2909852R` (`0888`) | Ratio `1342` (`0.842×`) · Stops `3950..4400` |

> [!WARNING]
> Selecting the wrong chassis flashes the wrong `7101` block and **miscalibrates steering end-stops**. On **Import .zip**, the app infers the target strictly from internal ZIP entry names (ignoring outer renamed filenames) and clears the selection if markers are missing or conflicting.

*(Technical note: exported `7102` payloads use the bundled `0853` master boilerplate inside the `0842` / `0888` `X0411` containers; author-reported flashing and driving verification completed on multiple B9 **S5** and **A4** vehicles running `8W0909144J / 0411` via ODIS-E `Write data set`.)*

---

## Step-by-Step ODIS-E Flashing & Recovery Guide

### Before You Flash
1. **Back up your ECU Long Coding & original dataset:** Connect to **`0044 – Power Steering`** in ODIS-E, VCDS, or OBDeleven and record your exact hex coding string (e.g., 7 bytes in **`006 Coding`**) and original dataset identification. Flashing `042 Flashing` or `Write data set` can reset coding.
2. **Check SW Version:** Confirm your ECU is running **`8W0909144J (0411)`**. If it is on **`8W0909144G (0409)`**, follow OEM service procedures to flash **`FL_8W0909144J_0411.frf`** (available in the Export panel) via ODIS-E **`042 Flashing`** first.

### Writing Your Custom Steering Profile
3. **Export your `.zip`:** Choose **Non-RS5** or **Real RS5** in the Export panel and click **Download ODIS Package (.zip)**.
4. **Flash in ODIS-E:** Open **`0044 – Power Steering`** → **`010.01 Write data set`** and select the downloaded `.zip` **directly — do not unzip it**.
5. **Verify Coding & End-Stops:** Confirm `006 Coding` matches your backup, perform steering end-stop basic setting/adaptation per vehicle service documentation if requested, and clear DTCs.

<p align="center">
  <img src="./docs/screenshots/05-odis-export-dock.png" alt="ODIS-E Export Card — Chassis Target Selector, Coding Backup Disclaimer, and Official J/0411 FRF Download" width="380" />
</p>

### Inspecting a Previous Tune or Loading a Bundled OEM Baseline
- **Inspect / edit a `.zip`:** Click **Import .zip** in the top bar. Import verifies the ODX CRC32, `SOURCE-START-ADDRESS` (when present), `7102` table structure, and `7102` trailer CRC32 (`0x1FFC`), then loads the block and runs calibration diagnostics across all 3 Drive Select modes. *(Import does not authenticate or certify third-party community `.zip` files — always review Limits & Diff before exporting.)*
- **Load a Bundled OEM Baseline:** Click **Audi A4 / S4 / A5 / S5 Stock** (or **Audi RS4 / RS5 Stock**) with **All DS** selected, choose your chassis target, export `.zip`, and write it via ODIS-E. Note that this flashes the bundled donor OEM baseline (`0853`/`0848` in the `0842`/`0888` shell) — it cannot restore an individual car's original VIN-specific dataset, coding, or firmware, so always keep your own backup.

---

## Development & Verification

Requires **Node.js `^20.19.0 || >=22.12.0`**.

```bash
npm install
npm run dev        # Start local Vite dev server
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm test           # Run Vitest suite (7 files, 34 tests)
npm run build      # Production build -> dist/ (relative base './' for static hosting)
npm run preview    # Preview production bundle locally
```

### Architecture Overview

```text
src/
├── assets/stock/       # Raw binary stock assets (.bin, .odx, .zip) loaded via Vite ?bytes plugin
├── core/               # Pure TypeScript binary/codec/safety engine (0 DOM dependencies)
│   ├── catalog/        # Hardware profile (B9 8W0909144 J/0411 & H/0410)
│   ├── crc32.ts        # IEEE CRC32 & 7102 trailer validation/recalculation
│   ├── lzss10.ts       # Pure TS VAG LZSS10 (Method A0) compressor & decompressor
│   ├── frf.ts          # Symmetric FRF XOR stream cipher
│   ├── odx.ts          # ODX XML parser & payload/checksum patcher
│   ├── odisPackage.ts  # ODIS-E ZIP + inner base64 TAR ParametrizeData builder/parser
│   ├── mapCodec.ts     # curve14 / curve10 / modeGain / diff codec
│   ├── chassisFeel.ts  # Global LPF (with ASIL float32 mirror), T3, T4, R2 & per-DS return
│   ├── safetyLimits.ts # Firmware-derived headroom, tamper detection, monotonicity & clamps
│   ├── presets.ts      # 2 OEM baselines + 11 calibrated custom steering recipes
│   ├── brushTools.ts   # Sculpt / Smooth / Ramp heatmap brush math
│   └── oemReferences.ts# Read-only OEM 0853 / RS5 0848 sampling & comparison
├── components/         # React UI (HeaderBar, FeelCockpitTab, MatrixEditor, LiveExplorerCard, ExportDock, DiffSafetyTab)
└── tests/              # Vitest suite (7 files, 34 tests)
```

---

## License

Released under the **[MIT License](./LICENSE)** with an automotive safety no-warranty disclaimer.
