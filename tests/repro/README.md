# Real photos for reproducing detection problems

Put photos here (JPEG / PNG; everything here is git-ignored except this file – they are private
documents), then:

```sh
tests/run.sh repro                         # every photo in this folder
tests/run.sh repro tests/repro/desk.jpg    # one photo (a path outside tests/ is copied here first)
tests/run.sh repro --maps …                # also the detector's intermediate maps
```

For each photo `tests/output/repro-<name>.png` shows the 8 best candidates (dashed: cyan = edge
contours, magenta = brightness, yellow = saturation, green-yellow = texture, orange = Hough lines;
rank and score), the chosen quad (thick green) and the annotated truth (dotted red); the console
prints scores, per-side edge support and contrast (`bright/busy/sat`), and corners (photo pixels,
TL TR BR BL). With `--maps`, `repro-<name>-maps.png` shows every intermediate map.

## Measuring: `truth.json`

```json
{
  "IMG_1234.jpg": [[0.10, 0.12], [0.88, 0.10], [0.90, 0.85], [0.08, 0.87]],
  "neg-wood.jpg": null
}
```

Normalized corners (TL TR BR BL) of the photo as displayed (EXIF applied); `null` = no sheet in the
photo (choosing anything is wrong – crops of the background make good negatives). The summary then
shows the IoU of the chosen and of the top-ranked candidate, the best IoU among all candidates (is
the right outline generated at all?), the sharpness (`energy / anisotropy`, motion blur check) and
the mean IoU. Keep it above the previous value when tuning (D26 in docs/SPEC.md).

## Filters: `tests/run.sh filter`

Put already cropped pages (e.g. pages taken out of an exported PDF) into `tests/repro/filter/`, then
`tests/run.sh filter [page…]` writes `tests/output/filter-<name>.jpg`: original | Enhanced | Grey |
B&W side by side, and prints the time per filter.
