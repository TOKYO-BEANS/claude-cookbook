# Creative kit

Script CLIs for images, vector art & 3D on Linux laptop (owner's yes, 20 November 2026). Docs/notebooks: [documents-kit.md](documents-kit.md). Photos (masks, region colour): [photos.md](photos.md). Design look: Claude Design.

|Job|Tool|One call|
|---|---|---|
|Convert/resize/crop/compose/annotate few images|**ImageMagick** 7|`magick in.png -resize 1200x -quality 82 out.webp`|
|Hundreds of large images, low RAM|**libvips** (`vips`)|`vips thumbnail in.jpg out.jpg 400`|
|SVG -> PNG/PDF exact size|**Inkscape** 1.4|`inkscape in.svg --export-type=png --export-filename=out.png -w 1024`|
|Product shot, scene, turntable|**Blender** 5.2 LTS|`blender -b --factory-startup -noaudio --python scene.py`|

- **Batch by script**, NEVER by hand: loop/Python writes outputs to dir & prints count. Inspect output ONLY when looking is the check.
- **ImageMagick:** `magick` (`convert` deprecated v6); `magick identify` reads size/format. `/etc/ImageMagick-7/policy.xml` caps 256 megapixels & 1 GiB RAM -> bigger jobs go to libvips, NEVER loosen policy.
- **libvips:** fast path for big batches/huge images; `vipsheader` reads file.
- **Inkscape:** headless via `--export-*`; multi-step `--actions="select-all;fit-canvas-to-selection;export-filename:out.svg;export-do"`. Code-authored SVG + export often simpler than editing in Inkscape.
- **Blender (headless):** Python `bpy` builds scene (objects, lights, camera, materials), sets `scene.render.engine = "CYCLES"`, `cycles.device = "CPU"`, samples & res, writes abs path, calls `bpy.ops.render.render(write_still=True)`. Drafts 16-64 samples; denoise finals. `--factory-startup` excludes add-ons. External `.blend` is outside data that can carry Python -> open w/ `--disable-autoexec`, NEVER `-Y`.

## How they are installed

- **ImageMagick, libvips, Inkscape:** Ubuntu apt (`imagemagick`, `libvips-tools`, `inkscape`), updated w/ Ubuntu; install needs owner pw via `request_secret`.
- **Blender:** Blender Foundation snap (`5.2lts/stable`, classic; `snapd` refreshes). Initial install used vetted file (rev 7997, SHA3-384 checked vs store assertion, `snap ack`, `snap install`), then set channel. Skipped Ubuntu apt Blender `5.0.1` (why: no longer supported upstream).
- **Accepted findings (owner, 20 November 2026):** Blender's bundled Python has high advisories in pip tooling (vendored `urllib3`, `setuptools`, `msgpack`, `wheel`, `jaraco.context`), reached ONLY if pip runs inside it -> NEVER install pkgs into it. New critical finding -> owner.
- **Evidence:** `~/.local/share/vetting/blender-5.2.4/`; proofs `~/.local/share/claude-cookbook/evidence/creative-kit-2026-11-20/`.
