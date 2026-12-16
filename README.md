# BoneView

**Turn a CT scan into a 3D bone model you can hold, cut, measure and template implants on, in VR on a Meta Quest.**

BoneView is a local, privacy-first prototype. A Mac reads a DICOM CT series and builds a bone surface. A Meta Quest 3/3S, connected by USB cable, shows that surface life-sized in your hands through WebXR. You can erase parts, take measurements, and try generic plates, screws, cups and stems on the bone. Every tool works from inside the headset. Nothing goes to the cloud.

> ⚠️ **Not a medical device.** BoneView has no clinical validation. Measurements and implant templates are approximate, for visualization, research and teaching only. Do not use it for diagnosis, implant sizing, navigation or surgical planning. Only process de-identified scans you have permission to use.

---

## What it does

| | |
|---|---|
| **CT → 3D surface** | Loads a DICOM folder, sorts slices by patient coordinates, applies HU rescaling and extracts a bone surface at an adjustable Hounsfield threshold. |
| **Automatic clean-up** | Removes noise specks, fills pores, drops tiny islands and deletes the scanner table before meshing. |
| **VR on Quest** | Hold, turn, resize and section the bone with controllers or bare hands, in VR or in passthrough so the bone sits in your real room. |
| **Edit** | Remove a piece, keep only one piece, erase with a brush, or apply a section cut. Every edit can be undone, because edits are replayed from the original surface. |
| **Measure** | Distance, geodesic surface path, angle, line angle, painted area, part volume and HU probe. Values are computed on the full-resolution mesh. |
| **Trauma templates** | Generic 3.5/4.5 plates bend to the bone surface. Screws are placed in the holes, and their length is measured to the far cortex automatically. |
| **Hip templates** | A cup is placed by fitting a sphere to the acetabulum. A stem is sized to the femoral canal. Leg-length and offset changes are shown live. |
| **Save / reopen** | Saves the model with its edits, measurements and implants, from the Mac or from the headset. |

## How it works

```
┌──────────────────────── Mac (Python) ─────────────────────────┐        ┌──── Quest 3S (WebXR) ────┐
│                                                               │        │                          │
│  DICOM folder ─► load & sort ─► HU volume ─► clean-up         │        │  Quest Browser           │
│                                               │               │  USB   │  http://localhost:8766   │
│                    VTK Flying Edges ◄─────────┘               │ (adb   │                          │
│                           │                                   │reverse)│  Three.js + WebXR        │
│              smooth ─► decimate ─► two meshes                 │◄──────►│  • renders the light mesh│
│              (Mac ≤3 M tris, Quest 90k–450k tris)             │        │  • hand / controller     │
│                           │                                   │        │    input, left-hand      │
│  HTTP API on 127.0.0.1 ◄──┴─► edit queue, measurements,       │        │    tool palette          │
│  (8765 desktop, 8766 headset)  implant fitting, saving        │        │  • sends edits/picks back│
└───────────────────────────────────────────────────────────────┘        └──────────────────────────┘
```

### 1. Reconstruction ([reconstruction.py](reconstruction.py))

1. **Load.** `pydicom` reads every single-frame CT image. Localizers and non-CT objects are skipped. Slices are ordered by their position along the stack normal, and each slice gets its own `RescaleSlope/Intercept` so the voxels are true Hounsfield units. The code checks for uniform spacing and consistent orientation, and refuses input it can't handle rather than guessing.
2. **Clean up.** The volume is thresholded (350 HU by default). `scipy.ndimage` labels connected bone with 26-connectivity, removes fragments under 3/10/30 mm³ and fills enclosed pores. 26-connectivity matters here: on a sharp-kernel CT, 6-connectivity was measured to remove about 7 % of real bone. A heuristic then finds thin, wide plates near the front or back of the field of view and deletes them as the scanner table.
3. **Surface.** VTK's **Flying Edges** extracts the iso-surface. A windowed-sinc filter smooths it, and **quadric decimation** reduces it while keeping it closed. Two budgets are produced: a detailed mesh for the Mac and a lighter one for the headset GPU.
4. **Shading.** A per-vertex density term darkens cavities and canals so depth reads well in VR without expensive lighting.

### 2. Server and sync ([app.py](app.py))

- A small standard-library HTTP server binds **only to `127.0.0.1`**. Port 8765 serves the Mac workspace and 8766 serves the headset.
- The headset reaches the Mac **only over USB**. BoneView polls `adb` every 3 s and runs `adb reverse tcp:8766 tcp:8766`, so the Quest browser opens `http://localhost:8766` and the traffic goes through the cable. Nothing listens on Wi-Fi.
- Access control: a random per-run key for the Mac, an optional 6-digit pairing code for the headset, Host/Origin checks against browser cross-site requests, and expiry of inactive guests.
- **Edits are queued and replayed.** An edit from the headset or the Mac (erase stroke, cut, remove part) is applied immediately to the light meshes, so it shows up in about a second. A background worker then replays the *whole* edit list on the full-resolution surface and decimates again. The triangle budget freed by removed parts therefore goes to what remains: remove half the model and the Quest mesh gets about twice the detail.

### 3. Measurement and templating

- Points picked on either device snap to the detailed Mac mesh. A KD-tree handles snapping, and a sparse edge graph is used for shortest paths. The Mac and the headset therefore always show the same numbers.
- **Surface path** runs Dijkstra on the mesh edge graph, then relaxes the path onto the surface.
- **Part size** uses connected components and signed tetrahedral volume, so cavities are included.
- **Plates** ([web/implants.js](web/implants.js)) are parametric. They are aligned with the local bone axis, then bent to the bone by casting rays every 2 mm along their length. Screw length is measured along the screw axis until it leaves the far cortex (marrow gaps under 25 mm are crossed), plus 1.5 mm, rounded up to the next standard size.
- **Hip cup**: a sphere is fitted by least squares to the connected, same-facing surface around the picked point. The cup is sized to the next even diameter and set to 40° inclination and 15° anteversion.
- **Hip stem**: cross-sections of the femoral shaft give the canal axis and inner diameter. The largest stem that fits is chosen, with the offset closest to the native femoral head.
- All templates are **generic shapes built from published typical dimensions, not any manufacturer's design**. You can drop your own licensed STL files into `Implant models/`.

### 4. The VR client ([web/viewer.js](web/viewer.js))

- Plain ES modules and Three.js r180 (bundled), with no build step.
- `immersive-vr` and `immersive-ar` (passthrough) sessions. Controllers and hand tracking both work: pinch to grab, two-handed pinch to scale.
- A tabbed **tool palette on the left hand** (*Edit · Measure · Implant · Hip · Scan · Files*) folds away when you look at the model and opens when you look at your hand. The right controller's laser picks the nearest button within 8 mm. Status and errors are drawn on the palette, because the page itself is invisible in VR.

## Quick start

Requirements: a Mac (Apple Silicon recommended), Python 3.11 or 3.12 and a WebGL 2 browser. For VR you also need a Meta Quest in Developer Mode and Android Platform-Tools (`adb`).

```sh
git clone https://github.com/asdbksltnv/boneview.git
cd boneview
brew install python@3.12 && brew install --cask android-platform-tools   # if needed
bash Start.command
```

The first run creates a private `.venv` and installs `numpy`, `scipy`, `vtk`, `pydicom` and `Pillow`. The workspace then opens with a **synthetic knee phantom**, so you can try everything without a scan.

**On the Quest:** plug in the USB cable, allow USB debugging, and open **`http://localhost:8766`** in Quest Browser. Then choose **Enter VR** or **Passthrough**.

The full manual (controls, every tool, implant dimension tables with sources, privacy notes, troubleshooting) is in **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)**.

## Tests

```sh
.venv/bin/python -m unittest -v
```

There are 23 offline tests. They generate synthetic DICOM data and volumes, then check slice geometry and rescaling, clean-up, mesh editing and the edit queue, save/load, measurements against analytic values on a synthetic ellipsoid, implant and hip template validation, STL import, and the connection and access rules. **No patient data is included in this repository.**

## Project layout

```
app.py              HTTP server, session state, edit queue, saving, USB/adb handling
reconstruction.py   DICOM loading, clean-up, surface extraction, editing, measurement
web/index.html      Mac workspace UI
web/viewer.js       Three.js / WebXR viewer, VR palette, input handling
web/implants.js     Parametric plate, screw, cup and stem geometry
test_boneview.py    Offline test suite
Start.command       One-step launcher (venv + dependencies + server)
docs/USER_GUIDE.md  Full user manual
```

## Privacy

Everything runs locally. There is no telemetry and no cloud upload. The original DICOM files stay on the Mac. BoneView does **not** anonymize data, and surface geometry (especially of the face) can identify a person. Follow your institution's policy.

## License

[MIT](LICENSE). Three.js is bundled under its own MIT license ([web/vendor/THREE-LICENSE.txt](web/vendor/THREE-LICENSE.txt)).

Contributions and feedback are welcome, especially from clinicians, radiologists and XR developers.
