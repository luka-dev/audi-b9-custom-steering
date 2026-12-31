# Audi B9 EPS Studio (`8W0909144J / 0411`)

100% client-side steering calibration editor and ODIS-E dataset packager for **Audi B9 ZF EPS** (`EV_EPSZFAU49X`, ECU address `0044`). Runs entirely in the browser with no backend or telemetry.

> [!CAUTION]
> **Off-Road / Own-Risk Safety Disclaimer**
> Modifying Electric Power Steering (EPS / J500) calibration changes a safety-critical vehicle system. This software is provided **"AS IS"** without warranty of any kind, for educational, research, and off-road/track use strictly at your own risk. Always back up your ECU coding and stock dataset before flashing, verify steering behavior at standstill and low speed before road driving, and ensure compliance with local road regulations.

---

## Supported Hardware & Software

| ECU / SW | Status | Notes |
|---|---|---|
| **`8W0909144J` (SW `0411`)** | **Supported (Primary Target)** | Bundled ODIS-E `X0411` `.zip` packages (`7101 + 7102 + 1.xml`) are built and live-car verified for `J/0411`. |
| `8W0909144H` (SW `0410`) | Layout compatible | Shares the exact `7102` memory layout (`curve14 @ 0x1224`, `curve10 @ 0x0690`), though updating to `FL_8W0909144J_0411.frf` is recommended before writing `X0411` ODIS-E packages. |
| `8W0909144G` (SW `0409`) | **Update to `J/0411` first** | Has an incompatible SW ID and a `-4 B` table shift (`curve14 @ 0x1220`). ODIS-E rejects `X0411` containers on `0409`; flash `FL_8W0909144J_0411.frf` first (compatible with HW `8W0909144B H08`). |
| `0405` / `0407` / `1181` (FDS) | **Incompatible** | Different map layout or FDS-signed generation. Do not flash. |

### Non-RS5 vs. Real RS5 (`7101` Rack Kinematics)

Always select the exact chassis target before exporting:
- **Non-RS5 (`0842` shell — `8W0909852R`)**: Audi A4 / S4 / A5 / S5 / RS4 (`7101` ratio `1593`, steering stops `4750..5200`).
- **Real RS5 (`0888` shell — `8W2909852R`)**: Genuine Audi RS5 (`7101` ratio `1342` / `0.842×`, steering stops `3950..4400`).

Choosing the wrong chassis flashes the wrong `7101` kinematics block and miscalibrates steering end-stops.

*(Hardware note: exported `7102` payloads are built on the clean `0853` master boilerplate inside the `0842` / `0888` ODIS-E `X0411` containers; this structure has been empirically verified on live B9 `8W0909144J / 0411` hardware via ODIS-E `Write data set`.)*

---

## Flashing & Recovery Procedure (ODIS-E)

1. **Back up your ECU long coding first:** Connect to `0044 – Power Steering` in ODIS-E / VCDS / OBDeleven and record the full hex coding string (e.g. 7 bytes in `006 Coding`). Flashing `042 Flashing` or `Write data set` can clear coding.
2. **Verify firmware version:** Confirm ECU SW is `8W0909144J / 0411`. If on `G/0409`, flash the official `FL_8W0909144J_0411.frf` via **042 Flashing** first.
3. **Write dataset:** In ODIS-E select `0044 – Power Steering` → **010.01 Write data set** and choose the downloaded `.zip` directly (**do not unzip**).
4. **Restore coding & clear DTCs:** Verify coding matches your backup, perform steering end-stop calibration if prompted (full lock left → full lock right → center), and clear fault memory.
5. **Rollback / Recovery:** To return completely to stock, either export the unmodified **A/S Stock** (or **RS Stock**) preset for your chassis target and write it via ODIS-E, or flash your original OEM dataset backup.

---

## Key Features

- **Simple & Pro Modes:** Quick presets (`A/S Stock`, `RS Stock`, plus 11 calibrated profiles), per-Drive-Select (`Comfort / Auto / Dynamic`) editing, Parking/Highway weight sliders, global rack feel (road LPF, T3/T4 damping, R2 return), and interactive 2D heatmap with brush tools (`Sculpt`, `Smooth`, `Ramp`).
- **Live Explorer:** Side-by-side curve comparison against OEM `A/S (0853)` and `RS5 (0848)` using firmware-accurate `sub_3EDCC` X-axis `modeGain` scaling.
- **ASIL-D Safety Diagnostics:** Validates `7102` trailer CRC32 (`0x1FFC`), ODX CRC32, `sub_40516` monotonicity, `X0 = 0`, `curve10 @ 0 km/h = 0`, LPF float32 mirror sync (`0x0090 ↔ 0x0262`), `R2` return floor, critical ASIL/clamp integrity, and stock `0x03CC` speed-torque envelope headroom.
- **ODIS-E `.zip` Round-Trip:** Export self-contained ODIS-E packages (`1.xml` + `7101` + custom `7102`) and restore any previously exported `.zip` via **Import .zip**.

---

## Development

Requires **Node.js >= 20**.

```bash
npm install
npm run dev        # local dev server
npm run typecheck  # TypeScript check
npm test           # Vitest unit & round-trip suite
npm run build      # production build -> dist/
npm run preview    # serve dist/ locally
```

---

## License

[MIT](./LICENSE) — see `LICENSE` for full terms and warranty disclaimer.
