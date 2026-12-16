# Changelog

## 2026-12-13 (night) — Hip arthroplasty templating; palette out of the way

### Hip templating
- Generic hemispherical cups (40–70 mm by 2, liners for 28–40 mm heads) and two generic femoral stems (cementless tapered
  wedge, 12 sizes; cemented polished taper, 8 sizes) with standard/high offset, four neck lengths and four head sizes.
- Place cup: sphere fit on the picked round surface (socket or femoral head), restricted to the connected surface facing
  the same way so concentric layers (inner cortex, the socket across the joint space, pelvic cortex) are ignored. Centre of
  rotation at the fit centre, size rounded up to the next even size (head + ~6 mm when picked on the head), 40°/15°
  radiographic inclination/anteversion by default on the side the socket faces.
- Place stem: head pick (native centre and diameter) + shaft pick (canal axis and inner diameter from cross-sections of
  the mesh, which do not depend on how coarsely it was simplified). Largest stem that fits the canal; offset closest to native;
  +0 head at native height. Leg-length and offset change against native, and head-to-cup-centre distance, are shown.
- Adjust from the Mac panel or the VR Hip tab: cup inclination/anteversion/size/head/depth/re-centre/side; stem
  version/sink/raise/size/offset/neck/head/type/auto size. See-through bone on both. Cups and stems are validated by the
  server and saved with the model.

### VR palette no longer blocks the model
- The palette sits beside the left hand on its outer side, folds to a faint *Tools* tab when you look away (after 0.6 s),
  and opens when you look at your hand or point the laser at it. Pin leaves it open where it is in the room; Unpin returns
  it to the hand. Hide / Y still fold it until reopened. New Hip tab; the header is Edit · Measure · Implant · Hip · Scan · Files · Pin · Hide.

### Fixes
- A status reply that was already on its way when an implant was placed, moved or deleted could briefly put back the
  old implant list (the implant vanished until the next poll). Such replies are now ignored and fetched again.

### Verification
- Unit tests: 23 passed (new: cup/stem validation, clamping and save/load round trip).
- Headless Chrome with simulated controllers: 43 checks on the knee demo (6 new: palette beside the hand, folds when
  looking away, opens on look or laser, pin/unpin) and 27 on a test-only synthetic right hip (socket r 26, head r 23,
  neck-shaft 130°, offset 40, canal 16 mm): cup centre 0.35 mm from the true centre, 54 mm cup from the 47 mm fitted
  head; stem axis within 1° of the shaft, canal 15.2 mm, leg ±0.0 mm, offset −0.7 mm, head 0.7 mm from the cup centre.
- Not yet tried on the Quest 3S itself, and not on a patient CT.

## 2026-12-13 (evening) — VR palette, threshold in VR, saved models, measuring, implant templates

### VR
- Laser pointer on the right controller, always visible: stops at the palette with a cursor dot, turns mint with a light
  haptic tick over a button, snaps to the nearest button within 8 mm (gaps count) and holds the current button against
  hand shake. A trigger pull started on the palette is consumed and never edits the model.
- Tabbed palette (Edit · Measure · Implant · Scan · Files) that collapses to a single *Tools* button (Hide, or the left
  controller's Y; X switches tabs). Status, progress and errors are shown on the palette, since the page is not visible in VR.
- Scan tab: threshold −50/−10/+10/+50 HU, clean-up and detail, Rebuild from the headset. The headset stays connected.
- Grip next to an implant moves it; a screw in a plate moves the whole plate, which is re-bent and its screws re-measured.

### Editing that is never lost
- Edits are queued and applied in order on the Mac. Previously an edit arriving while another was being applied was
  refused ("Finish the reconstruction first"), so quick VR eraser strokes could be dropped; the headset now also keeps
  unapplied strokes erased locally until the Mac confirms them.
- Refinement removes open scraps < 10 mm² left by the eraser or cuts (closed fragments always kept).
- Rebuilding at a new threshold replays the edits (display millimetres do not depend on the threshold); measurements and
  implants are kept. Falls back to the unedited surface with a message if the edits no longer apply.

### Saved models
- Save from the Mac or the headset into `Saved models/<name>/` (mac.bin, quest.bin, model.json with settings,
  measurements and implants). Saving waits for all queued edits and the full-resolution refinement. Atomic folder rename.
- Open any saved model on its own from the Mac panel or the VR Files tab; it can be edited and re-saved. Delete moves to Trash (Mac only).

### Measure
- Distance, surface path (geodesic), angle (3 points), line angle (4 points), painted area, part volume/area/size, HU probe.
  Computed on the detailed mesh on the Mac; drawn with labels on both devices; queued like edits.
- Unit-checked on a synthetic ellipsoid: quarter-perimeter path within 2.5 mm of 31.7 mm, angle within 3° of 118°,
  volume within 1.5 cm³ of 31.3 cm³, painted 5 mm disc within 12 mm² of 78.5 mm².

### Implant templates (osteosynthesis)
- Parametric generic plates (one-third tubular 3.5, limited-contact compression 3.5 and narrow 4.5, reconstruction 3.5)
  and screws (cortex 3.5/4.5, cancellous 4.0 and 6.5 with 16/32 mm thread) from typical published dimensions (README).
- Plates align with the local bone direction and bend to the bone; screws in all holes with automatic bicortical length.
- Own STL implant models from the `Implant models` folder.
- No open-licensed CAD models with verified dimensions were found, so none are bundled.

### Verified
- 22 offline unit tests (`.venv/bin/python -W error::RuntimeWarning -m unittest`).
- Desktop Chrome (headless) end to end against the running app, 38 checks: laser pointer (visible, stops at the palette,
  gap clicks, no edit from palette presses), palette collapse/expand/Y button, every
  measurement from simulated VR controllers, plate placement + screws + bending, grip-moving a plate, +50 HU rebuild from
  VR with edits/implants kept, three rapid VR eraser strokes all applied, save from VR, load from VR, Mac mouse
  measurement/placement/screws/holes, no page errors. Not yet verified on the Quest 3S hardware.

## 2026-12-13 — Mac + Quest 3S bring-up, clean-up, editing, hands

Environment: MacBook Air/Pro with Apple M4 (10 cores, 16 GB), macOS 27.2.1, Python 3.12.16 (uv-managed, arm64),
Meta Quest 3S (Android 14, Quest Browser 157 / Chromium 157, Adreno 740).

### Setup
- Created `.venv` from Python 3.12; installed the pinned requirements as native arm64 wheels. System Python untouched.
- Added Google's signed and notarized Android Platform-Tools 37.0.3 in `platform-tools/` (no Homebrew or admin rights needed). `app.py` prefers this copy.

### Fixes
- Apple Accelerate raises spurious divide/overflow floating-point warnings for small matrix products on this macOS.
  Slice ordering, orientation checks and vertex transforms now use an exact BLAS-free product (`mul`), and the tests run with
  runtime warnings treated as errors.
- The surface complexity limit (4 M crossings) rejected a normal 0.6 mm B60s extremity CT. It now scales with installed RAM
  (9.6 M on 16 GB; measured ≈0.35 GB peak per million crossings).
- Starting a second copy prints a clear "port already in use" message instead of a traceback.
- Two headset tabs no longer take the connection from each other every second (found on the Quest); the older tab pauses.

### New
- Noise clean-up before meshing: remove specks and fill enclosed pores below 3/10/30 mm³; kept surfaces are provably unchanged.
- Scanner-table removal for axial stacks; the removal report is shown in the panel.
- Mesh editing on the Mac: Remove part, Keep only, Apply section cut, Undo, Restore all. Edits are replayed from the original
  meshes, include nested cavity shells, and sync to the headset without reconnecting.
- Automatic headset connection without a code (default), with automatic `adb reverse` every 3 s. Stop sharing turns it off;
  the one-time code remains available.
- VR: hand tracking with drawn hand joints, pinch-to-hold near the model, two-hand move/turn/resize, rigid grip-to-hold with
  controllers, touch highlight, haptic pulse, and a Passthrough (immersive-ar) mode to see the room and your real hands.

### Later the same day — eraser, VR tools, sharper edits, mesh quality
- Eraser (2/5/10/20 mm brush) on the Mac and in VR, with immediate local preview. The Mac picks against the lighter
  Quest mesh (brush update ≈40 ms instead of ≈220 ms on a 3 M-triangle model).
- VR tool palette on the left hand/controller (poke or point-and-trigger): Move, Eraser, Brush, Remove part, Keep only,
  Undo, Section/Depth, Apply cut, Reset. The headset may now edit; it still cannot open, rebuild, clear or change sharing.
- Edits are re-applied to the full-resolution surface in the background and re-simplified, so remaining parts get the
  freed triangle budget (knee: Quest mesh 103k → 197k triangles after removing the femur).
- Mesh pipeline: quadric decimation (closed surface) instead of DecimatePro with splitting; Mac budget 3 M triangles;
  surface islands below the speck size are dropped. Real 0.6 mm CT: pieces 110,952 → 638, open edges 1.19 M → 2,094,
  table removed (width 352 → 271 mm). 6-connectivity speck labelling was tried and rejected (removed 7 % of bone volume).
- Headset on the code dialog keeps checking and connects when automatic connection is switched back on; code-less checks
  no longer consume pairing-code attempts.
- Mac picking and eraser use a pick proxy; Mac render of the 3 M-triangle CT model: 8.3 ms median frame (≈120 FPS).

### Measured
- Synthetic knee build: ≈1 s, 1.1 GB peak. 0.6 mm extremity CT (450×512×512): 22 s rebuild with clean-up, 2.3 GB peak;
  cut 0.3 s, remove part 0.8 s on the 1.2 M-triangle mesh. Edits reach the headset page in 1.0–1.8 s.
- Mac Chrome (ANGLE/Metal, M4): 16.7 ms frames (display-capped 60 Hz) rotating the 450k-triangle knee.
- Quest 3S, Quest Browser 2D panel with the knee loaded: 72/72 FPS (VrApi log). Immersive VR frame rate: see the next entry once measured.

### Verified on hardware
- USB authorization, automatic `adb reverse`, page load over USB from inside the headset, automatic connection in Quest Browser,
  WebGL2 on Adreno 740, `immersive-vr` and `immersive-ar` reported as supported.

### Simulated (desktop Chrome, synthetic XR poses driving the real VR code — not hardware)
- Palette selection by controller ray and finger poke, brush cycling, eraser stroke sent and applied, grip-grab moves the
  model 1:1, two-hand pinch doubles the size, Remove part by ray.

### Not yet verified on hardware
- Entering VR/passthrough, controller and hand interactions in an immersive session, and immersive frame rate.
- Mac-render 2D stream: a desktop test delivered only 2 frames in 4 s; under investigation.
