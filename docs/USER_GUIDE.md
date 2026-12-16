# BoneView for Mac + Quest 3S

This is a local WebXR prototype for exploring CT-derived surfaces. Start with the built-in synthetic knee. It is a test object, not an anatomical reference. Use only de-identified scans you have permission to process. This software has no clinical validation. Its measurement and implant-template tools are approximate, for visualization and teaching. Do not use it for diagnosis, clinical measurements, implant sizing, navigation or surgical planning.

## Start on a Mac

1. Unzip the folder and keep its contents together. A recent Apple Silicon Mac, Python 3.12 and a WebGL 2 browser are recommended. Python 3.11 is also supported by the launcher. A headset is optional for the desktop viewer.
2. Install Python and Android Platform-Tools if needed. With [Homebrew](https://brew.sh/) installed, open Terminal and run the following commands.

```sh
brew install python@3.12
brew install --cask android-platform-tools
```

Alternatively install Python 3.12 from [Python.org](https://www.python.org/downloads/macos/) and download [Android Platform-Tools for Mac](https://developer.android.com/tools/releases/platform-tools). The extracted platform-tools folder can be placed beside Start.command.

3. In Terminal type `cd ` with a trailing space, drag the unzipped BoneView folder into the window, and press Return. Run the following command.

```sh
bash Start.command
```

The launcher installs Python packages into a private .venv folder on first run. Internet is required for this step. It then opens the workspace in the default browser. Keep Terminal open. If the browser does not launch, open the private URL printed in Terminal on the Mac. Do not share that URL. The numeric headset code is separate. After setup, the app can run offline.

## Connect the Quest over USB

1. Follow [Meta’s device setup](https://developers.meta.com/vr/documentation/native/android/mobile-device-setup/) to meet the developer account requirements and enable Developer Mode. Use a USB-C data cable, keep the headset awake, and allow USB debugging only for your trusted Mac (tick *Always allow from this computer*). Disconnect other Android devices.
2. Plug in the headset. BoneView checks USB every three seconds and runs `adb reverse tcp:8766 tcp:8766` by itself. The Mac dialog **Connect Quest** shows the USB state. A copy of Google's signed Android Platform-Tools can live in the `platform-tools` folder beside Start.command; BoneView uses it first.
3. In Meta Quest Browser, type the full address **http://localhost:8766** (with `http://`, otherwise the browser runs a web search). The headset connects automatically once the model is ready and reconnects after rebuilds, edits and Mac restarts. Only one headset tab is active; an older tab pauses and offers to take over.
4. Choose **Enter VR** for immersive viewing, **Passthrough** to see the room and your real hands around the model, or **Mac render** for a flat Mac-rendered view. Use the Quest system menu to exit.
5. **Stop sharing** on the Mac disconnects the headset and turns automatic connection off; a six-digit one-time code is then required (Connect Quest → untick *Connect automatically*). Press Control+C in the Mac Terminal to quit. Run `adb reverse --remove tcp:8766` to remove the mapping manually.

**Security of automatic connection.** Port 8766 listens only on the Mac's loopback interface and reaches the headset only through the USB forward, so nothing on Wi-Fi or the internet can connect. Browser pages cannot read it (Host, Origin and custom-header checks). Without a code, however, any app on the headset or any program on the Mac that opens that port can view the model. Turn automatic connection off when that matters.

## What the Mac does

The Mac loads image pixels, applies per-slice CT rescale values, orders slices by patient coordinates, generates a threshold surface with VTK Flying Edges, smooths it, computes cavity shading and prepares two mesh resolutions. The Mac mesh targets at most 1.2 million triangles. Quest settings target 90k, 230k or 450k triangles. Counts depend on the input and simplification. Higher settings cost more memory and may reduce smoothness.

- **Mac render** uses the Mac browser’s WebGL renderer with the detailed mesh. The USB connection carries JPEG frames of the 3D canvas and sends drag/zoom controls back to the Mac. The Mac tab must be visible and active. Resolution depends on its canvas size. This is a flat, interactive view and can lag during movement.
- **Local 3D / Enter VR** uses the smaller mesh and renders on the headset. In VR the Quest updates both eyes with head motion. There is no Mac-rendered stereoscopic PC VR video stream. The Mac must remain available to maintain pairing.

## Clean-up and editing

Before meshing, the Mac removes noise and equipment from the thresholded volume (Reconstruction panel):

- **Noise clean-up** removes isolated specks, fills enclosed pores and drops surface islands (dots touching bone only at a voxel corner) smaller than 3, 10 or 30 mm³ (default 3 mm³, about a 1.4 mm cube). Bone voxels are labelled with 26-connectivity, so the kept surface is unchanged and bone volume is not eroded (6-connectivity was measured to remove 7 % of bone volume on a sharp-kernel CT and is not used). Fragments of the chosen size or larger are kept. Choose Off to keep every voxel.
- **Remove scanner table** deletes thin plates and rails near the front or back of an axial field of view that are wide or run into the left/right image border. It is skipped for non-axial stacks.

The panel lists what was removed. In **Edit model** on the Mac:

- **Remove part** – click a separate piece (the other limb, a table remnant, a loose fragment) to delete it. Cavity shells inside the piece go with it.
- **Keep only** – click a piece to delete everything else.
- **Eraser** – drag over the surface to erase it with a 2, 5, 10 or 20 mm brush. Right-drag pans and the wheel zooms while erasing; Esc finishes.
- **Apply section cut** – permanently deletes what the current Section plane hides.
- **Undo last edit / Restore all** – edits are replayed from the original surface, so nothing is lost.

Every edit appears within about a second on both the Mac and the headset. The Mac then re-applies all edits to the full-resolution surface and simplifies again in the background ("Sharpening the remaining model…"), so the triangle budget freed by removed parts goes to what remains: after removing half of a model the Quest mesh has up to twice the detail. Bones that touch at the chosen threshold form one piece: raise the threshold, erase or cut between them first.

The Mac mesh keeps up to 3 million triangles (1.2 million on Macs with less than 12 GB RAM) and is simplified with quadric error decimation, which keeps the surface closed. The earlier setting split the surface into cracks (about one open edge per triangle on a real CT).

## Load a CT

Select **Open DICOM folder**, then choose an unzipped folder containing one de-identified study. A macOS folder dialog will open. If the dialog is behind the browser or unavailable, quit and run `bash Start.command --folder "/path/to/CT"` instead. Finder paths and folder names can be sensitive. Avoid identifiable information in shell history.

Select the intended CT series if prompted. Each entry shows the list index, DICOM series number, image dimensions and slice count. Use one series per folder if the entries are hard to distinguish. The program builds a model at 350 HU initially. The mint overlay on the source slice previews voxels at or above the current threshold. Adjust the slider and choose **Rebuild model** to update the surface. The number above the 3D view shows the last successful threshold. If a rebuild fails, the earlier surface may still be visible.

**Supported input** is conventional single-frame CT Image Storage with DICOM file headers, spatial metadata, consistent orientation, uniform spacing and HU calibration. Use uncompressed DICOM for best compatibility. A minimum of three slices is required. The app skips localizers marked LOCALIZER and ignores unsupported object types. Enhanced multi-frame CT, tilted stacks with shear, mixed acquisitions and non-HU data are outside its intended input. Some compressed series require codecs that are not bundled. Ask for an uncompressed export if decoding fails. A 180-million-voxel limit and surface complexity check reduce excessive memory use. Very large or noisy studies may still exhaust memory. Start with a small region.

**Interpretation limits** — The surface includes high-density structures such as metal, contrast and scanner hardware. Thresholding may join neighboring bones or omit thin cortex and low-density structures. An even gap pattern does not prove a series is complete. Smoothing and simplification change geometry. Source slices use the acquisition grid without reorientation and a fixed display window. The 3D surface is centered and resized for viewing. It has no life-size calibration. Section planes cut the surface without filling the opening.

## Controls

| Action | Browser | Quest Touch controllers | Hands (hand tracking) |
| --- | --- | --- | --- |
| Hold and move / turn | Shift-drag or right-drag | Squeeze grip and move | Reach into the model and pinch |
| Resize | Wheel or + / − | Both grips, pull apart; or right stick up / down | Pinch with both hands, pull apart |
| Rotate in place | Drag | Hold trigger and move | — |
| Rotate sideways | Drag | Right stick left / right | — |
| Move | Shift-drag | Left stick | — |
| Section | Section, choose plane, adjust depth or flip | B toggles, left stick up / down moves the cut | — |
| Reset | Circular arrow | A | — |

In VR the headset draws your tracked hands (or controllers) as small spheres and the bone brightens slightly when you touch it. Put the controllers down to switch to hand tracking.

**VR tools.** A tabbed palette floats beside your left hand or controller, on its outer side so it does not sit in front of the model: **Edit · Measure · Implant · Hip · Scan · Files**. It **folds away by itself** to a small, faint *Tools* tab when you look at the model, and opens again as soon as you look at your left hand or point the laser at it (it stays open while the laser is on it or the trigger is held). **Pin** leaves the open palette where it is in the room, always open, so you can put it to one side and work with both hands; **Unpin** brings it back to your hand. Poke a button with your right index finger, or point the right controller's **laser** at it and pull the trigger. The laser is always shown on the right controller; it stops at the palette with a cursor dot, turns mint and gives a light vibration over a button, and picks the nearest button within 8 mm (the gaps between buttons count), so you do not have to aim at the exact centre. A trigger pull that starts on the palette never acts on the model, even if the beam slips off while you hold it. **Hide** (or the left controller's **Y** button) keeps the palette folded until you tap *Tools* or press Y again. The left **X** button switches tabs. Long operations and errors are shown on the palette's status row, since the page itself is not visible in VR.

- **Edit** – Move, Eraser, Brush size, Undo, Remove part, Keep only, Section (off → coronal → sagittal → axial), Apply cut, Depth −/+, Reset view.
- **Measure** – Distance, Surface path, Angle, Line angle, Area, Part size, HU probe, Undo last, Clear all (see *Measure*).
- **Implant** – choose a plate (tap to cycle types) and holes, a screw and length; Place plate, Place screw, Select; Turn ±15°, Fit to bone, Screws in holes, Size ±, Auto length, Delete (see *Implant templates*).
- **Hip** – Place cup, Place stem (tapered or cemented), Size −/+, Head Ø, angle and depth steps that follow the selection (cup: inclination, anteversion, deeper/shallower, re-centre; stem: version, sink/raise, offset, neck length), Auto size, **See-through** bone, Delete (see *Hip arthroplasty*).
- **Scan** – Threshold −50 / −10 / +10 / +50 HU, Clean-up level, Quest detail and **Rebuild**. Edits, measurements and implants are kept when the threshold changes. Not available for a saved model (no CT volume).
- **Files** – **Save model**, and the saved models list (newest first, four per page): tap an entry, then tap again within four seconds to open it.

With a tool selected, the right trigger (or a pinch with hand tracking) applies it: the eraser and the area brush paint while held at the glowing brush; point tools act on the surface the controller points at or that you pinch. Squeezing the grip holds and moves the model; squeezing it next to an implant moves that implant instead (a screw in a plate moves the whole plate with its screws, which are re-measured when you let go). Everything done in the headset appears on the Mac and the reverse.

The orientation compass uses L/R for patient left/right, S/I for superior/inferior and A/P for anterior/posterior. Select a section plane in the headset browser before entering VR to change the default coronal plane. Keep space around the USB cable and stay seated for the first test.

## Measure

Pick points with a click on the Mac, the trigger or a pinch in VR. Points snap to the detailed Mac mesh and values are computed there, so the Mac and the headset show the same numbers. Measurements are listed in the panel, drawn on the model with labels, and saved with the model.

| Tool | Points | Result |
| --- | --- | --- |
| Distance | 2 | Straight distance (mm) |
| Surface path | 2 | Shortest route along the surface (mesh-edge path relaxed on the surface; typically within a few percent). Fails between separate pieces |
| Angle | 3 | Angle at the middle point |
| Line angle | 4 | Acute angle between two lines (two points each), e.g. two axes |
| Area | brush stroke | Area of the painted surface (mm², cm²); brush size from *Edit model* |
| Part size | 1 | Volume (cm³), surface area and size (L–R × A–P × S–I) of the separate piece, cavities included. Marked approximate if the piece is open (cut or erased, or cut by the scan's edge) |
| HU probe | 1 | Hounsfield units at the point and the peak within 3 mm; clicking it in the list shows its source slice. Needs the CT volume |

Values depend on the threshold, smoothing and simplification. The model's millimetres are the scanner's, but no validation of accuracy has been done.

## Implant templates

Place generic plates and screws on the bone to see how they could fit.

- **Place plate** – click (or point and pull the trigger) where the plate should lie. It is aligned with the local bone direction, then **bent to the bone** below it (rays every 2 mm along the plate). **Screws in holes** puts a matching screw in every hole, perpendicular to the plate, with an **auto length**: from the head to where the axis leaves the far cortex (marrow gaps under 25 mm are crossed) plus 1.5 mm, rounded up to the next standard length. Lengths are listed per plate.
- **Place free screw** – a lag or positioning screw on the surface, pointing into the bone, length measured automatically. Tilt it in 5° steps on the Mac or move it freely with the grip in VR.
- Select an implant (click it, or use *Select* in VR) to turn, slide, lift, change holes/length, re-fit or delete it. Moving a plate re-bends it and re-places its screws.
- **Your own implant models** – put STL files (millimetres) into the *Implant models* folder beside BoneView; they appear in the panel and can be placed, moved and saved like the others. Use only files you are licensed to use, such as manufacturer CAD for templating.

The built-in templates are parametric models built from typical published dimensions of common generic implant types. They are not any manufacturer's design. Dimensions vary between manufacturers and product versions, so check the actual implant's technical data. No open-licensed CAD models of these implants with verified dimensions were found (models on Cults3D or Printables carry personal-use or unclear licences), so none are bundled.

| Template | Dimensions used (mm) | Holes |
| --- | --- | --- |
| One-third tubular plate 3.5 | 9 wide, 1 thick, 12 hole spacing, concave to the bone | 2–12 |
| Limited-contact compression plate 3.5 | 11 wide, 4 thick, 13 hole spacing | 2–16 |
| Reconstruction plate 3.5 | 10 wide, 2.8 thick (steel), 12 hole spacing, notched | 4–22 |
| Narrow limited-contact compression plate 4.5 | 13.5 wide, 4.6 thick, 18 hole spacing | 4–16 |
| Cortex screw 3.5 | thread 3.5, core 2.4, head 6.0, pitch 1.25 | 10–60 by 2, 65–110 by 5 |
| Cortex screw 4.5 | thread 4.5, core 3.0, head 8.0, pitch 1.75 | 14–70 by 2, 75–110 by 5 |
| Cancellous screw 4.0, fully threaded | thread 4.0, core 1.9, head 6.0, pitch 1.75 | 10–60 by 2 |
| Cancellous screw 6.5, 16 or 32 mm thread | thread 6.5, core 3.0, shank 4.5, head 8.0, pitch 2.75 | 30/40–120 by 5 |

Sources for typical values: [Wheeless' Textbook – LC-DCP 4.5](https://www.wheelessonline.com/orthopaedics/lc-dcp-4-5-mm-in-pure-titanium/), [Wheeless' Textbook – reconstruction plates 3.5](https://www.wheelessonline.com/bones/humerus/reconstruction-plates-3-5-mm/), [Altimed straight plates](http://www.altimed.by/en/products/trauma/straight_plates/), [OrthoMed one-third tubular plates](https://orthomedinc.com/surgical-instruments/bone-screws-and-plates/bone-plates/one-third-tubular-plates/), [Indian Orthopaedic reconstruction plate 3.5](https://www.indianorthopaedic.com/633C/reconstruction-plate-3-5mm-curved.htm), [Tandry cortex screws](http://www.tandrymed.com/cortex_screws.html), [Bonevia cortical screw guide](http://bonevia-medical.com/blog/how-to-choose-the-right-cortical-screws/). Head heights, thread profile, hole shape and the cancellous screw values are representative, not taken from a drawing. ISO 5835 (bone screw dimensions) was not available to check against. Locking plates and screws are not included because their dimensions could not be confirmed from open sources; add them as STL files.

### Hip arthroplasty

Generic acetabular cups and femoral stems for total hip templating on the 3D model, on the Mac (*Implant templates* panel) and in VR (*Hip* tab).

- **Place cup** – click into the acetabular socket, or on the femoral head when it hides the socket. BoneView fits a sphere to the round surface there (only the surface connected to the picked point and facing the same way, so the inner cortex and the socket wall across the joint space are ignored). The cup's centre of rotation is put at the sphere's centre. Its size is the fitted socket diameter rounded up to the next even size, or the head diameter plus about 6 mm when you picked the head. It is set to 40° inclination and 15° anteversion by default (radiographic definitions, Murray; set other defaults on the Mac), on the side the socket faces. The liner/head size follows the cup (28 mm under 46, 32 under 52, else 36).
- **Place stem** – pick the femoral head, then the shaft below the lesser trochanter. The head gives the native centre of rotation and diameter. Cross-sections of the shaft give the canal axis and the canal's inner diameter, and the largest stem whose width fits the canal at that level is chosen. Standard or high offset is chosen to be closest to the native offset, and the stem is set so the +0 head is at the native head height.
- Select a cup or stem to adjust it. Cup: inclination and anteversion ±5°, size ±2 mm, head, deeper/shallower and move 1 mm, re-centre on the socket, other side. Stem: version ±5°, sink/raise 1 mm, size, standard/high offset, neck length (−3.5, +0, +3.5, +7), head diameter, stem type, auto size. The grip moves either one in VR; a cup's angles are read back from its new orientation.
- The selected stem shows the **leg-length** and **offset** change against the native head, and the distance from its head centre to the nearest cup's centre. **See-through** makes the bone translucent to see the stem in the canal and the cup in the socket.

| Template | Dimensions used (mm) | Sizes |
| --- | --- | --- |
| Hemispherical cup with liner | outer diameter 40–70 by 2; liner for 28, 32, 36 or 40 mm heads | 16 |
| Cementless tapered wedge stem | length 110–160, offset 36–43.5 (high offset +7), neck-shaft angle 132°, distal width 7–14 | 12 |
| Cemented polished taper stem | length 125–160, offset 37.5–44 (high offset +6), neck-shaft angle 130°, distal width 6–9 | 8 |
| Femoral head | 28, 32, 36, 40; neck length −3.5, +0, +3.5, +7 | — |

These are representative shapes interpolated across typical published size ranges, not any manufacturer's implant. Real systems differ in sizes, offsets, angles and shapes. Cup sizing from a CT surface depends on the threshold and on cartilage and osteophytes. The canal fit uses the inner bone surface, which depends on the threshold. Lewinnek's 40° ± 10° / 15° ± 10° is a common starting point, but no orientation is safe for every patient. This is for visualization, not surgical planning. Sources for typical values: cup sizes and liners ([FDA 510(k) K180798](https://fda.innolitics.com/device/K180798), [MedicalExpo acetabular cups](https://www.medicalexpo.com/medical-manufacturer/acetabular-prosthesis-4102.html)); stem lengths and offsets ([Secur-Fit study protocol](https://cdn.clinicaltrials.gov/large-docs/29/NCT01917929/Prot_SAP_000.pdf), [Conformity stem brochure](https://www.unitedorthopedic.com/wp-content/uploads/2024/11/Conformity-Stem-Brochure.pdf), [high offset, Sci Rep 2020](https://www.nature.com/articles/s41598-020-70059-1)); neck-shaft angles ([PMC4972888](https://pmc.ncbi.nlm.nih.gov/articles/PMC4972888/), [HYPE stem technique](https://www.serf.fr/wp-content/uploads/TO_Hype_DOCSTOHYPTEN-1.01.pdf)); cup orientation ([Murray/Lewinnek review, PMC2600979](https://pmc.ncbi.nlm.nih.gov/articles/PMC2600979), [CORR 2015 on safe zones](https://link.springer.com/content/pdf/10.1007/s11999-015-4432-5.pdf)). You can add a manufacturer's cup or stem as an STL file (see above).

## Saved models

**Save** (Mac panel, or *Files → Save model* in VR) waits until every queued edit has been applied and the model has been re-optimized from full resolution, then writes it to its own folder inside **Saved models** beside BoneView: `mac.bin` (detailed mesh), `quest.bin` (headset mesh) and `model.json` (name, date, threshold, settings, measurements and implants). Folders are written under a temporary name and renamed when complete, so an interrupted save never leaves a half-written model. The Mac can name the model (avoid patient names: folder names are visible in Finder); otherwise it is named from the source and the time.

Each saved model opens on its own from the panel or the VR Files page, with its measurements and implants, and can be edited and saved again (as a new model). A saved model has no CT volume, so the threshold, rebuild and HU probe are unavailable for it. Delete (✕) moves the folder to the Trash. The headset can save and open models but not delete them.

**How edits are kept and optimized.** Edits from the headset and the Mac are queued on the Mac and applied in order, so quick strokes are never refused or lost (earlier versions rejected an edit that arrived while another was being applied). Each edit appears quickly on the lighter meshes; the Mac then re-applies the whole edit list to the full-resolution surface, removes open scraps smaller than 10 mm² left by the eraser or a cut (closed fragments are always kept), and simplifies again, so the triangle budget freed by removed parts goes to what remains. Saving uses that result. For saved models the detailed mesh is the source for this step. Rebuilding at another threshold replays the edits on the new surface (*Keep edits when rebuilding*, on by default).

## Privacy, testing and troubleshooting

The Python servers bind only to 127.0.0.1 on 8765 (workstation) and 8766 (paired viewer). The original DICOM files, series list and source slice previews stay on the workstation. Saved models are written only to the Saved models folder on the Mac. The app has no cloud upload or telemetry endpoint. It keeps reconstructions and the most recent streamed frame in memory. The app does not anonymize files. Geometry itself can be identifying, especially facial surfaces. Device recording, screenshots, browser extensions, local processes and operating system behavior are outside the app's control. Use trusted devices under your institution's policy. Revoking access blocks further requests and clears the connected viewer when it next checks in. It cannot erase copies already made.

- **No connection** — check Developer Mode, a data-capable cable and `./platform-tools/adb devices`. *unauthorized* means the headset is waiting for you to allow USB debugging (put it on and accept the prompt; replug if it is not shown). Type `http://localhost:8766` in full inside the headset, not a Wi-Fi address. The private Mac URL is only for the computer.
- **"Port 8765 or 8766 is already in use"** — BoneView is already running in another Terminal window. Close it or press Control+C there.
- **Code expired / disconnected** — return to the Mac, stop sharing and generate another code. The server expires a guest after 35 seconds without requests, including when the headset sleeps.
- **Low frame rate** — choose Light and rebuild. Keep the Mac awake. If a Mac stream stalls, select Local 3D, bring the Mac browser tab to the foreground and retry.
- **No surface** — inspect the slice overlay and select an appropriate threshold. Look for multiple acquisitions or incomplete exports. Check the original scan independently with validated software.

To run the included offline tests after setup, use `.venv/bin/python -m unittest -v` from the BoneView folder. The tests generate temporary synthetic DICOM data and volumes, exercise geometry, rescaling, mesh conversion, noise and table removal, mesh editing and the edit queue, scrap removal, rebuilding with edits kept, saving and loading, measurements (checked against analytic values on a synthetic ellipsoid), implant and hip template validation (cups and stems survive save and load), STL import, automatic connection and access restrictions. No patient scan is supplied. See CHANGELOG.md for what has been verified on a MacBook (Apple M4) and a Quest 3S.

Bundled Three.js r180 is distributed under the MIT license in web/vendor/THREE-LICENSE.txt. Python dependencies are installed separately from their published packages.
